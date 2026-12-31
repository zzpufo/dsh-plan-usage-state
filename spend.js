/**
 * DeepSeek estimated spend — local session usage × DeepSeek official list price.
 *
 * This is an estimate, not an official bill. It reads only DeepSeek-provider
 * assistant usage records from DSH's local session logs. Messages from other
 * providers are ignored even when their model name contains "deepseek".
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000
const SESSION_FILE_RE = /^session\.v\d+\.jsonl(?:\.zstd)?$/
const DEEPSEEK_PROVIDER_RE = /deepseek|深度求索/i

// Full 2026 schedule from the State Council General Office notice.
const HOLIDAYS_2026 = [
  '2026-01-01', '2026-01-02', '2026-01-03',
  '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23',
  '2026-04-04', '2026-04-05', '2026-04-06',
  '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05',
  '2026-06-19', '2026-06-20', '2026-06-21',
  '2026-09-25', '2026-09-26', '2026-09-27',
  '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07',
]
const HOLIDAY_SET = new Set(HOLIDAYS_2026)
// Statutory days that are holidays every year; other years fall back to these plus weekends.
const FIXED_HOLIDAY_MMDD = new Set(['01-01', '05-01', '10-01', '10-02', '10-03'])
const MAX_FAILED_FILE_SAMPLES = 5

function pad2(value) {
  return String(value).padStart(2, '0')
}

function round6(value) {
  return Math.round(value * 1e6) / 1e6
}

function beijingParts(ms) {
  const date = new Date(ms + BEIJING_OFFSET_MS)
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    weekday: date.getUTCDay(),
    hour: date.getUTCHours(),
  }
}

function dayKey(year, month, day) {
  return `${year}-${pad2(month)}-${pad2(day)}`
}

function monthKey(ms) {
  const p = beijingParts(ms)
  return `${p.year}-${pad2(p.month)}`
}

/** Start of today (00:00 Asia/Shanghai) as epoch ms. */
export function startOfBeijingDay(now) {
  const p = beijingParts(now)
  return Date.UTC(p.year, p.month - 1, p.day) - BEIJING_OFFSET_MS
}

/** Start of the current week, Monday 00:00 Asia/Shanghai, as epoch ms. */
export function startOfBeijingWeek(now) {
  const p = beijingParts(now)
  const offset = (p.weekday + 6) % 7
  return Date.UTC(p.year, p.month - 1, p.day - offset) - BEIJING_OFFSET_MS
}

function normalizeMonthStartDay(value) {
  const n = Number(value)
  return Number.isInteger(n) && n >= 1 && n <= 31 ? n : 1
}

/**
 * Start of the current DeepSeek spend cycle, at monthStartDay 00:00 Asia/Shanghai,
 * as epoch ms. Day 1 is the natural calendar month. Other start days use the
 * real length of each calendar month; in a shorter month the start clamps to
 * that month's last day instead of using a fixed 30/31-day rolling window.
 * For example, start day 31 begins on Feb 28 (or 29 in a leap year).
 */
export function startOfBeijingMonth(now, monthStartDay = 1) {
  const p = beijingParts(now)
  const day = normalizeMonthStartDay(monthStartDay)
  const boundaryFor = (year, month) => {
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
    return Date.UTC(year, month - 1, Math.min(day, lastDay)) - BEIJING_OFFSET_MS
  }
  const current = boundaryFor(p.year, p.month)
  if (now >= current) return current
  const previousYear = p.month === 1 ? p.year - 1 : p.year
  const previousMonth = p.month === 1 ? 12 : p.month - 1
  return boundaryFor(previousYear, previousMonth)
}

/**
 * DeepSeek peak hours: Beijing time, Monday–Friday excluding statutory holidays,
 * 09:00–12:00 and 14:00–18:00. Everything else is off-peak.
 */
export function isPeakTime(ms) {
  const p = beijingParts(ms)
  if (p.weekday === 0 || p.weekday === 6) return false
  const key = dayKey(p.year, p.month, p.day)
  const mmdd = key.slice(5)
  if (HOLIDAY_SET.has(key) || FIXED_HOLIDAY_MMDD.has(mmdd)) return false
  return (p.hour >= 9 && p.hour < 12) || (p.hour >= 14 && p.hour < 18)
}

function finiteNonNegative(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function newPeriod(key, label, start, now) {
  return {
    key,
    label,
    startAt: new Date(start).toISOString(),
    endAt: new Date(now).toISOString(),
    cost: 0,
    calls: 0,
    pricedCalls: 0,
    unpricedCalls: 0,
    cacheHitTokens: 0,
    cacheMissTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    peakCost: 0,
    offPeakCost: 0,
  }
}

/**
 * Pick the matching model from the parsed official pricing table.
 * Exact names win; otherwise flash/pro suffixes select the matching priced model.
 */
export function findPriceModel(models, modelName) {
  if (!Array.isArray(models) || models.length === 0) return null
  const wanted = String(modelName ?? '').trim().toLowerCase()
  if (!wanted) return null
  const exact = models.find((model) => String(model?.name ?? '').toLowerCase() === wanted)
  if (exact) return exact
  if (wanted.includes('flash')) {
    return models.find((model) => `${model?.name ?? ''} ${model?.version ?? ''}`.toLowerCase().includes('flash')) ?? null
  }
  if (wanted.includes('pro')) {
    return models.find((model) => `${model?.name ?? ''} ${model?.version ?? ''}`.toLowerCase().includes('pro')) ?? null
  }
  return null
}

function priceTriplet(model) {
  const prices = model?.prices
  if (!prices) return null
  const read = (category, timing) => {
    const value = prices[category]?.[timing]
    return Number.isFinite(value) && value >= 0 ? value : null
  }
  const result = {}
  for (const timing of ['peak', 'offPeak']) {
    const hit = read('cacheHit', timing)
    const miss = read('cacheMiss', timing)
    const output = read('output', timing)
    if (hit === null || miss === null || output === null) return null
    result[timing] = { cacheHit: hit, cacheMiss: miss, output }
  }
  return result
}

/** Parse only DeepSeek usage events from one session file's JSONL text. */
export function parseSessionText(text, fromMs, toMs) {
  const events = []
  for (const line of String(text ?? '').split('\n')) {
    if (!line || !line.includes('assistant/message') || !line.includes('"usage"')) continue
    let event
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    if (!event || event.type !== 'assistant/message') continue
    const data = event.data || {}
    const message = data.message || {}
    const usage = data.usage || message.usage
    if (!usage || typeof usage !== 'object') continue
    const source = message.source || {}
    const provider = String(source.provider ?? '')
    if (!DEEPSEEK_PROVIDER_RE.test(provider)) continue
    const time = Number(event.time)
    if (!Number.isFinite(time) || time < fromMs || time > toMs) continue
    events.push({
      time,
      provider,
      model: String(source.model ?? ''),
      inputTokens: finiteNonNegative(usage.inputTokens),
      outputTokens: finiteNonNegative(usage.outputTokens),
      cacheReadTokens: finiteNonNegative(usage.cacheReadTokens),
      cacheWriteTokens: finiteNonNegative(usage.cacheWriteTokens),
    })
  }
  return events
}

function sessionRoot(home) {
  return path.join(home || os.homedir(), '.dsh', 'sessions')
}

async function walkSessionFiles(dir, out) {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      await walkSessionFiles(full, out)
    } else if (entry.isFile() && SESSION_FILE_RE.test(entry.name)) {
      out.push(full)
    }
  }
}

function decodeSessionFile(raw, filePath) {
  if (filePath.endsWith('.zstd')) {
    if (typeof zlib.zstdDecompressSync !== 'function') {
      throw new Error('当前 Node 运行时不支持 zstd 解压会话日志')
    }
    return zlib.zstdDecompressSync(raw).toString('utf8')
  }
  return raw.toString('utf8')
}

/**
 * Stateful scanner with per-file cache. Only files changed since the last scan
 * are decompressed and parsed again; scanning is limited to the current month.
 */
export class DeepSeekSpendTracker {
  constructor(options = {}) {
    this.sessionsRoot = options.sessionsRoot || sessionRoot(options.home)
    this.cache = new Map()
    this.lastNow = 0
  }

  async estimate(pricing, now = Date.now(), options = {}) {
    this.lastNow = now
    const monthStartDay = normalizeMonthStartDay(options?.monthStartDay)
    const monthStart = startOfBeijingMonth(now, monthStartDay)
    const weekStart = startOfBeijingWeek(now)
    const dayStart = startOfBeijingDay(now)
    const currentMonth = monthKey(now)
    const models = Array.isArray(pricing?.models) ? pricing.models : []
    const pricedModels = models.map((model) => ({ model, prices: priceTriplet(model) })).filter((item) => item.prices)

    if (pricedModels.length === 0) {
      return {
        ok: false,
        estimated: true,
        error: pricing?.error || 'DeepSeek 官方定价暂不可用，无法估算消费额',
        currency: 'CNY',
        calculatedAt: now,
        timezone: 'Asia/Shanghai',
        priceFetchedAt: pricing?.fetchedAt ?? null,
        pricingSource: pricing?.source ?? null,
        monthStartDay,
      }
    }

    const filePaths = []
    await walkSessionFiles(this.sessionsRoot, filePaths)
    const files = []
    for (const filePath of filePaths) {
      let info
      try {
        info = await stat(filePath)
      } catch {
        continue
      }
      // Sessions last modified before this month cannot contain this month's events.
      if (!info.isFile() || info.mtimeMs < monthStart - 2000) continue
      files.push({ path: filePath, mtimeMs: info.mtimeMs, size: info.size })
    }

    const livePaths = new Set(files.map((file) => file.path))
    for (const cachedPath of this.cache.keys()) {
      if (!livePaths.has(cachedPath)) this.cache.delete(cachedPath)
    }

    let filesRead = 0
    let filesCached = 0
    let filesFailed = 0
    const failedSamples = []
    const allEvents = []
    for (const file of files) {
      const signature = `${monthStart}:${file.mtimeMs}:${file.size}`
      const cached = this.cache.get(file.path)
      if (cached && cached.signature === signature) {
        filesCached += 1
        for (const event of cached.events) allEvents.push(event)
        continue
      }
      try {
        const raw = await readFile(file.path)
        const text = decodeSessionFile(raw, file.path)
        const events = parseSessionText(text, monthStart, now)
        this.cache.set(file.path, { signature, events })
        filesRead += 1
        for (const event of events) allEvents.push(event)
      } catch (error) {
        filesFailed += 1
        this.cache.delete(file.path)
        if (failedSamples.length < MAX_FAILED_FILE_SAMPLES) {
          failedSamples.push(error instanceof Error ? error.message : String(error))
        }
      }
      // Yield between files so a first scan cannot monopolise the host event loop.
      await new Promise((resolve) => setImmediate(resolve))
    }

    const periods = {
      today: newPeriod('today', '今日', dayStart, now),
      week: newPeriod('week', '本周', weekStart, now),
      month: newPeriod('month', '本月', monthStart, now),
    }
    const unpricedModels = new Set()

    for (const event of allEvents) {
      if (event.time < monthStart || event.time > now) continue
      const priceEntry = pricedModels.find((item) => findPriceModel([item.model], event.model) === item.model) ?? null
      const timing = isPeakTime(event.time) ? 'peak' : 'offPeak'
      let cost = 0
      let priced = false
      if (priceEntry) {
        const p = priceEntry.prices[timing]
        cost = (
          event.cacheReadTokens * p.cacheHit
          + (event.inputTokens + event.cacheWriteTokens) * p.cacheMiss
          + event.outputTokens * p.output
        ) / 1e6
        priced = true
      } else {
        unpricedModels.add(event.model || '未知模型')
      }
      const targets = [periods.month]
      if (event.time >= weekStart) targets.push(periods.week)
      if (event.time >= dayStart) targets.push(periods.today)
      for (const period of targets) {
        period.calls += 1
        period.cacheHitTokens += event.cacheReadTokens
        period.cacheMissTokens += event.inputTokens + event.cacheWriteTokens
        period.cacheWriteTokens += event.cacheWriteTokens
        period.outputTokens += event.outputTokens
        if (priced) {
          period.pricedCalls += 1
          period.cost += cost
          if (timing === 'peak') period.peakCost += cost
          else period.offPeakCost += cost
        } else {
          period.unpricedCalls += 1
        }
      }
    }

    for (const period of Object.values(periods)) {
      period.cost = round6(period.cost)
      period.peakCost = round6(period.peakCost)
      period.offPeakCost = round6(period.offPeakCost)
      period.totalTokens = period.cacheHitTokens + period.cacheMissTokens + period.outputTokens
    }

    return {
      ok: true,
      estimated: true,
      currency: 'CNY',
      unit: '元',
      calculatedAt: now,
      timezone: 'Asia/Shanghai',
      monthStartDay,
      priceFetchedAt: pricing?.fetchedAt ?? null,
      pricingSource: pricing?.source ?? null,
      periods,
      today: periods.today,
      week: periods.week,
      month: periods.month,
      unpricedModels: [...unpricedModels].sort(),
      coverage: {
        filesScanned: files.length,
        filesRead,
        filesCached,
        filesFailed,
        eventsConsidered: allEvents.length,
        holidaySchedule: '2026 年法定节假日；其他年份按周末与固定法定日（元旦、劳动节、国庆）',
        failedSamples,
      },
      disclaimer: '预估消费额：按本机 DSH 会话用量与 DeepSeek 官方挂牌价估算，不等同于官方账单。',
    }
  }
}

/* --------------------------------------------------------------- standalone */

/**
 * One-off estimate helper for tests and scripts.
 */
export async function estimateDeepSeekSpend({ pricing, now = Date.now(), sessionsRoot, home, monthStartDay = 1 }) {
  const tracker = new DeepSeekSpendTracker({ sessionsRoot, home })
  return tracker.estimate(pricing, now, { monthStartDay })
}

export { monthKey, beijingParts, round6 }
