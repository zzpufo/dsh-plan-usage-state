/**
 * dsh-plan-usage-state — host half.
 *
 * Loopback-only endpoints under /api/dsh-plan-usage-state:
 *   GET /snapshot?provider=deepseek|ark|qwen[&force=1]
 *   GET/PATCH /settings
 *
 * Data sources:
 *   deepseek — DSH built-in DeepSeek account service (getBalance) + DeepSeek official pricing page
 *   ark      — local `arkcli usage plan --product agent-plan --format json`
 *   qwen     — local `qianwen subscription tokenplan status --format json`
 *
 * No API keys are read or stored here. CLI credentials stay inside their own tools.
 */
import { exec } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { SETTINGS_DEFAULTS, normalizeSettings, validateSettingsPatch } from './settings.js'
import { DeepSeekSpendTracker } from './spend.js'

export const name = 'plan-usage-state'

const API = '/api/dsh-plan-usage-state'
const DEFAULT_TTL_MS = 60 * 1000
const MIN_FORCE_GAP_MS = 3000
const CLI_TIMEOUT_MS = 45000
const PRICE_TTL_MS = 24 * 60 * 60 * 1000
const PRICE_RETRY_MS = 5 * 60 * 1000
const PRICING_URL = 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing'
const PROVIDER_ALIASES = new Map([
  ['deepseek', 'deepseek'],
  ['ark', 'ark'],
  ['volcengine', 'ark'],
  ['volc', 'ark'],
  ['agent-plan', 'ark'],
  ['qwen', 'qwen'],
  ['qianwen', 'qwen'],
  ['qianwen-token-plan', 'qwen'],
])

function settingsPath() {
  if (process.env.DSH_PLAN_USAGE_STATE_SETTINGS) {
    return path.resolve(process.env.DSH_PLAN_USAGE_STATE_SETTINGS)
  }
  return path.join(os.homedir(), '.dsh', 'dsh-plan-usage-state', 'settings.json')
}

function loadSettings(file) {
  try {
    return normalizeSettings(JSON.parse(readFileSync(file, 'utf8')))
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      // A malformed file must not stop usage queries. The next successful save
      // replaces it with a complete, validated settings object.
      console.warn(`[dsh-plan-usage-state] 设置文件无法读取，已使用默认值：${friendlyError(error)}`)
    }
    return { ...SETTINGS_DEFAULTS }
  }
}

async function saveSettings(file, value) {
  await mkdir(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    await rename(temporary, file)
  } catch (error) {
    await unlink(temporary).catch(() => {})
    throw error
  }
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error ?? '未知错误')
}

function cleanCliError(text) {
  return String(text ?? '')
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-6)
    .join(' ')
    .slice(0, 500)
}

function friendlyError(error) {
  if (error && error.name === 'TimeoutError') return '请求超时'
  if (error && error.code === 'ETIMEDOUT') return '命令执行超时'
  if (error && error.code === 'ENOENT') return '找不到本地命令，请确认已安装并登录对应 CLI'
  const message = errorMessage(error).trim()
  return message || '未知错误'
}

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : null
}

function clampPct(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return null
  return Math.min(100, Math.max(0, n))
}

function round(value, digits = 6) {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

/* --------------------------------------------------------------- CLI helpers */

function cliCommand(name, argsLine) {
  if (process.platform === 'win32') {
    const candidates = []
    if (process.env.APPDATA) candidates.push(path.join(process.env.APPDATA, 'npm', `${name}.cmd`))
    candidates.push(path.join(os.homedir(), 'AppData', 'Roaming', 'npm', `${name}.cmd`))
    for (const candidate of candidates) {
      if (existsSync(candidate)) return `"${candidate}" ${argsLine}`
    }
  }
  return `${name} ${argsLine}`
}

function runCli(command, timeoutMs = CLI_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    exec(
      command,
      {
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
        encoding: 'utf8',
        env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', CLICOLOR: '0' },
      },
      (error, stdout, stderr) => {
        if (error) {
          const detail = cleanCliError(stderr) || cleanCliError(stdout) || cleanCliError(error.message)
          const wrapped = new Error(detail || '本地命令执行失败')
          wrapped.code = error.code
          wrapped.killed = error.killed
          reject(wrapped)
          return
        }
        resolve(String(stdout ?? ''))
      },
    )
  })
}

function extractJson(text) {
  const source = String(text ?? '').trim()
  const start = source.indexOf('{')
  const end = source.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('命令没有返回 JSON')
  try {
    return JSON.parse(source.slice(start, end + 1))
  } catch {
    throw new Error('命令返回的 JSON 无法解析')
  }
}

/* ------------------------------------------------------- Volcengine ARK Agent */

function arkPeriodKey(label) {
  const key = String(label ?? '').toLowerCase().replace(/[\s_-]/g, '')
  if (key === '5h' || key === '5hour' || key === '5hours' || key === 'fivehour') return '5h'
  if (key === 'weekly' || key === 'week' || key === '7d' || key === '7days') return '7d'
  if (key === 'monthly' || key === 'month' || key === '30d') return 'month'
  return key
}

const PERIOD_LABELS = { '5h': '5 小时', '7d': '7 天', month: '1 个月' }

async function fetchArk() {
  const stdout = await runCli(cliCommand('arkcli', 'usage plan --product agent-plan --format json'))
  const payload = extractJson(stdout)
  const items = Array.isArray(payload.items) ? payload.items : []
  const item = items.find((entry) => entry && entry.product === 'agent-plan') ?? null
  if (!item) throw new Error('未找到 Agent Plan 套餐信息（请确认当前 arkcli 登录账号已订阅 Agent Plan）')
  if (item.subscribed === false) throw new Error('当前账号未订阅火山方舟 Agent Plan')
  const rawPeriods = Array.isArray(item.periods) ? item.periods : []
  const periods = []
  for (const period of rawPeriods) {
    if (!period) continue
    const key = arkPeriodKey(period.label)
    const used = toNumber(period.used)
    const total = toNumber(period.total)
    const usedPct = clampPct(period.percent) ?? (used !== null && total !== null && total > 0 ? (used / total) * 100 : null)
    if (usedPct === null) continue
    const remainingPct = total !== null && total > 0 && used !== null ? clampPct(((total - used) / total) * 100) : clampPct(100 - usedPct)
    periods.push({
      key,
      label: PERIOD_LABELS[key] ?? String(period.label ?? ''),
      used,
      total,
      remaining: used !== null && total !== null ? round(total - used, 4) : null,
      usedPct: round(usedPct, 4),
      remainingPct: round(remainingPct, 4),
      resetAt: period.reset_at ?? null,
      resetKind: 'reset',
    })
  }
  const order = { '5h': 0, '7d': 1, month: 2 }
  periods.sort((a, b) => (order[a.key] ?? 9) - (order[b.key] ?? 9))
  if (periods.length === 0) throw new Error('Agent Plan 没有返回可用用量周期')
  return {
    product: 'agent-plan',
    edition: item.edition ?? null,
    tier: item.tier ?? null,
    subscribed: item.subscribed !== false,
    periods,
  }
}

/* ---------------------------------------------------------- Qianwen Token Plan */

function qwenWindowKey(type) {
  const key = String(type ?? '').toLowerCase()
  if (key === 'monthly' || key === 'month' || key === '30d') return 'month'
  if (key === 'weekly' || key === 'week' || key === '7d') return '7d'
  if (key === '5h' || key === 'fivehour' || key === 'fivehourcredits') return '5h'
  return key || 'month'
}

const QWEN_WINDOW_LABELS = { '5h': '5 小时', '7d': '7 天', month: '月度' }

function normalizeQwenWindow(raw, account, fallbackExpiry) {
  if (!raw) return null
  const key = qwenWindowKey(raw.windowType)
  // Preserve over-quota used percentages so pace bars can show the true figure;
  // existing window bars clamp their drawn width on the client.
  let usedPct = toNumber(raw.usedPct)
  if (usedPct !== null) usedPct = Math.max(0, usedPct)
  let remainingPct = clampPct(raw.remainingPct)
  let used = toNumber(raw.used)
  let total = toNumber(raw.total ?? raw.limit)
  let remaining = toNumber(raw.remaining)
  if (remaining === null && total !== null && used !== null) remaining = total - used
  if (usedPct === null && total !== null && total > 0 && used !== null) usedPct = (used / total) * 100
  if (remainingPct === null && total !== null && total > 0 && remaining !== null) remainingPct = (remaining / total) * 100
  if (usedPct === null && remainingPct !== null) usedPct = 100 - remainingPct
  if (remainingPct === null && usedPct !== null) remainingPct = clampPct(100 - usedPct)
  if (remainingPct === null) return null
  const resetAt = raw.resetAt ?? raw.resetTime ?? (key === 'month' ? account?.monthlyCredits?.resetTime : null) ?? (fallbackExpiry ? account?.period?.end : null)
  return {
    key,
    label: key === 'month' && fallbackExpiry ? '订阅周期' : QWEN_WINDOW_LABELS[key] ?? String(raw.windowType ?? '用量'),
    used,
    total,
    remaining,
    usedPct: round(usedPct, 4),
    remainingPct: round(remainingPct, 4),
    resetAt: resetAt ?? null,
    resetKind: fallbackExpiry && !(raw.resetAt ?? raw.resetTime) && key === 'month' ? 'expiry' : 'reset',
  }
}

function pickQwenAccount(payload) {
  const individual = payload.individual && typeof payload.individual === 'object' ? payload.individual : null
  const team = payload.team && typeof payload.team === 'object' ? payload.team : null
  if (individual && individual.status === 'active') return individual
  if (team && team.status === 'active') return team
  if (individual && individual.status && individual.status !== 'not_subscribed') return individual
  if (team && team.status && team.status !== 'not_subscribed') return team
  return null
}

function stringifyDiagnostic(diagnostic) {
  if (diagnostic === null || diagnostic === undefined) return ''
  if (typeof diagnostic === 'string') return diagnostic.trim()
  if (typeof diagnostic === 'object') {
    const parts = []
    for (const key of ['code', 'message', 'detail', 'reason', 'severity']) {
      if (diagnostic[key] !== undefined && diagnostic[key] !== null && String(diagnostic[key]).trim()) parts.push(String(diagnostic[key]).trim())
    }
    if (parts.length > 0) return parts.join(' · ')
    try {
      return JSON.stringify(diagnostic)
    } catch {
      return ''
    }
  }
  return String(diagnostic)
}

async function fetchQwen() {
  const stdout = await runCli(cliCommand('qianwen', 'subscription tokenplan status --format json'))
  const payload = extractJson(stdout)
  const account = pickQwenAccount(payload)
  if (!account) throw new Error('未订阅千问 Token Plan，或当前账号状态不可用')
  const rawTiers = Array.isArray(account.tiers) ? account.tiers.filter(Boolean) : []
  const period = account.period && typeof account.period === 'object' ? account.period : null
  const periods = []
  for (const tier of rawTiers) {
    const window = normalizeQwenWindow(tier, account, false)
    if (window) periods.push(window)
  }
  if (periods.length === 0 && account.monthlyCredits && typeof account.monthlyCredits === 'object') {
    const window = normalizeQwenWindow({ windowType: 'monthly', ...account.monthlyCredits }, account, false)
    if (window) periods.push(window)
  }
  for (const [field, type] of [['fiveHourCredits', '5h'], ['weeklyCredits', 'weekly']]) {
    if (account[field] && typeof account[field] === 'object') {
      const window = normalizeQwenWindow({ windowType: type, ...account[field] }, account, false)
      if (window && !periods.some((p) => p.key === window.key)) periods.push(window)
    }
  }
  if (periods.length === 0 && period && period.end) {
    const window = normalizeQwenWindow({ windowType: 'monthly' }, account, true)
    if (window) periods.push(window)
  }
  if (periods.length === 0) throw new Error('Token Plan 没有返回可用用量周期')
  const order = { '5h': 0, '7d': 1, month: 2 }
  periods.sort((a, b) => (order[a.key] ?? 9) - (order[b.key] ?? 9))
  const diagnostics = []
  for (const source of [account.diagnostics, payload.diagnostics]) {
    if (!Array.isArray(source)) continue
    for (const entry of source) {
      const text = stringifyDiagnostic(entry)
      if (text && !diagnostics.includes(text)) diagnostics.push(text)
    }
  }
  const rawAutoRenew = account.autoRenew
  const autoRenew = rawAutoRenew && typeof rawAutoRenew === 'object' ? Boolean(rawAutoRenew.enabled) : typeof rawAutoRenew === 'boolean' ? rawAutoRenew : null
  return {
    product: 'token-plan',
    edition: account.edition ?? null,
    planName: account.name ?? account.specCode ?? account.type ?? null,
    specCode: account.specCode ?? null,
    status: account.status ?? null,
    autoRenew,
    periodEnd: period?.end ?? account.endAt ?? null,
    remainingDays: toNumber(period?.remainingDays ?? account.remainingDays),
    periods,
    diagnostics,
  }
}

/* ------------------------------------------------------------- DeepSeek price */

function decodeEntities(text) {
  return String(text ?? '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
}

function cellText(html) {
  return decodeEntities(String(html ?? '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
}

function parsePricingHtml(html) {
  const tableMatch = String(html ?? '').match(/<table[^>]*>([\s\S]*?)<\/table>/i)
  if (!tableMatch) throw new Error('定价页未找到价格表')
  const rowMatches = [...tableMatch[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)]
  const rows = rowMatches.map((row) => [...row[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((cell) => cellText(cell[1])))
  if (rows.length === 0) throw new Error('定价页价格表为空')
  const models = []
  for (const row of rows) {
    const joined = row.join(' ')
    if (!joined.includes('模型') || row.length < 3) continue
    const lastTwo = row.slice(-2)
    if (lastTwo.every((cell) => cell && !/^\d/.test(cell) && !/元/.test(cell)) && row.some((cell) => cell.includes('模型'))) {
      for (const name of lastTwo) {
        models.push({ name: name.replace(/\s*[（(]\s*\d+\s*[)）]\s*/g, '').trim(), version: null, prices: {} })
      }
      break
    }
  }
  if (models.length === 0) throw new Error('定价页未识别到模型列')
  const modelVersions = new Map()
  let priceRowsStarted = false
  let currentCategory = null
  for (const row of rows) {
    const joined = row.join(' ')
    const first = row[0] ?? ''
    if (!priceRowsStarted) {
      if (first.includes('模型版本')) {
        const values = row.slice(-models.length)
        if (values.length === models.length) values.forEach((value, index) => modelVersions.set(models[index].name, value.replace(/\s*[（(]\s*\d+\s*[)）]\s*/g, '').trim()))
      }
      if (!first.includes('价格')) continue
      priceRowsStarted = true
    }
    if (joined.includes('并发限制')) break
    if (row.length < models.length + 1) continue
    const values = row.slice(-models.length)
    // Category cells use rowspan, so later rows inherit the previous category.
    if (joined.includes('缓存未命中')) currentCategory = 'cacheMiss'
    else if (joined.includes('缓存命中')) currentCategory = 'cacheHit'
    else if (joined.includes('输出')) currentCategory = 'output'
    let timing = null
    if (joined.includes('空闲')) timing = 'offPeak'
    else if (joined.includes('高峰')) timing = 'peak'
    if (!currentCategory || !timing) continue
    for (let i = 0; i < models.length; i += 1) {
      const match = String(values[i] ?? '').match(/(\d+(?:\.\d+)?)/)
      if (!match) throw new Error(`定价页无法解析 ${models[i].name} 的价格：${values[i] ?? ''}`)
      const price = Number(match[1])
      if (!Number.isFinite(price)) throw new Error('定价页价格不是数字')
      if (!models[i].prices[currentCategory]) models[i].prices[currentCategory] = {}
      models[i].prices[currentCategory][timing] = price
    }
  }
  for (const model of models) {
    model.version = modelVersions.get(model.name) ?? null
    for (const category of ['cacheHit', 'cacheMiss', 'output']) {
      const entry = model.prices[category]
      if (!entry || !Number.isFinite(entry.offPeak) || !Number.isFinite(entry.peak)) {
        throw new Error(`定价页缺少 ${model.name} 的 ${category} 价格`)
      }
    }
  }
  return models
}

/* ------------------------------------------------------------------ HTTP glue */

function sendJson(res, status, payload) {
  if (res.writableEnded) return
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

function isLoopbackRequest(req) {
  const address = req.socket?.remoteAddress ?? ''
  if (address !== '127.0.0.1' && address !== '::1' && address !== '::ffff:127.0.0.1') return false
  const host = req.headers?.host
  if (typeof host !== 'string') return false
  let hostUrl
  try {
    hostUrl = new URL(`http://${host}`)
  } catch {
    return false
  }
  if (hostUrl.hostname !== '127.0.0.1' && hostUrl.hostname !== 'localhost' && hostUrl.hostname !== '[::1]') return false
  if (req.headers['sec-fetch-site'] === 'cross-site') return false
  const origin = req.headers.origin
  if (origin === undefined) return true
  try {
    return new URL(origin).host === hostUrl.host
  } catch {
    return false
  }
}

export function apply(ctx) {
  const settingsFile = settingsPath()
  let settings = loadSettings(settingsFile)
  let settingsSaveChain = Promise.resolve()
  const snapshotCache = new Map()
  const lastGood = new Map()
  const inflight = new Map()
  const snapshotVersions = new Map()
  const spendTracker = new DeepSeekSpendTracker()

  /* ---- DeepSeek pricing cache (per plugin instance) ---- */
  let pricingCache = null
  let pricingBackoffUntil = 0
  let pricingLastError = null
  let pricingInflight = null

  async function fetchPricing() {
    let response
    try {
      response = await fetch(PRICING_URL, {
        headers: { accept: 'text/html,application/xhtml+xml', 'accept-language': 'zh-CN,zh;q=0.9' },
        signal: AbortSignal.timeout(15000),
      })
    } catch (error) {
      throw new Error(`获取 DeepSeek 定价失败：${friendlyError(error)}`)
    }
    if (!response.ok) throw new Error(`获取 DeepSeek 定价失败：HTTP ${response.status}`)
    const html = await response.text()
    const models = parsePricingHtml(html)
    return {
      ok: true,
      source: PRICING_URL,
      unit: '元 / 百万 tokens',
      fetchedAt: Date.now(),
      models,
    }
  }

  async function getDeepSeekPricing() {
    const now = Date.now()
    if (pricingCache && now - pricingCache.fetchedAt < PRICE_TTL_MS) return pricingCache
    if (now < pricingBackoffUntil) {
      if (pricingCache) return { ...pricingCache, stale: true, error: pricingLastError }
      return { ok: false, source: PRICING_URL, fetchedAt: now, error: pricingLastError || '定价暂不可用' }
    }
    if (pricingInflight) return pricingInflight
    pricingInflight = (async () => {
      try {
        const value = await fetchPricing()
        pricingCache = value
        pricingLastError = null
        return value
      } catch (error) {
        pricingLastError = friendlyError(error)
        pricingBackoffUntil = Date.now() + PRICE_RETRY_MS
        if (pricingCache) return { ...pricingCache, stale: true, error: pricingLastError }
        return { ok: false, source: PRICING_URL, fetchedAt: Date.now(), error: pricingLastError }
      } finally {
        pricingInflight = null
      }
    })()
    return pricingInflight
  }

  function mergeWallets(recharge, bonus) {
    const map = new Map()
    const add = (wallet, field) => {
      if (!wallet || !wallet.currency) return
      const currency = String(wallet.currency).toUpperCase()
      const balance = toNumber(wallet.balance)
      if (balance === null) return
      const entry = map.get(currency) ?? { currency, recharge: 0, bonus: 0 }
      entry[field] += balance
      map.set(currency, entry)
    }
    for (const wallet of Array.isArray(recharge) ? recharge : []) add(wallet, 'recharge')
    for (const wallet of Array.isArray(bonus) ? bonus : []) add(wallet, 'bonus')
    return [...map.values()].map((entry) => ({
      currency: entry.currency,
      recharge: round(entry.recharge, 6),
      bonus: round(entry.bonus, 6),
      total: round(entry.recharge + entry.bonus, 6),
    }))
  }

  async function fetchDeepSeek() {
    const monthStartDay = settings.spendMonthStartDay
    const pricingPromise = getDeepSeekPricing()
    const spendPromise = pricingPromise.then((pricing) => spendTracker.estimate(pricing, Date.now(), { monthStartDay }))
    let wallets = null
    let balanceError = null
    try {
      const account = typeof ctx.get === 'function' ? ctx.get('deepseekAccount') : undefined
      if (!account || typeof account.getBalance !== 'function') throw new Error('DSH 内置 DeepSeek 账号服务不可用')
      const balance = await account.getBalance({
        version: 'dsh-plan-usage-state/0.6.1',
        locale: 'zh-CN',
        timezoneOffsetSeconds: -(new Date().getTimezoneOffset() * 60),
      })
      if (balance === null || balance === undefined) throw new Error('DeepSeek 账号未登录')
      if (balance.status !== 'ready') throw new Error('DeepSeek 余额查询失败')
      wallets = mergeWallets(balance.value, balance.bonusWallets)
    } catch (error) {
      balanceError = friendlyError(error)
    }
    const pricing = await pricingPromise
    let spend
    try {
      spend = await spendPromise
    } catch (error) {
      spend = {
        ok: false,
        estimated: true,
        error: friendlyError(error),
        calculatedAt: Date.now(),
        currency: 'CNY',
      }
    }
    const data = { wallets, balanceError, pricing, spend }
    if (balanceError) {
      const error = new Error(balanceError)
      error.partialData = data
      throw error
    }
    return data
  }

  const fetchers = { deepseek: fetchDeepSeek, ark: fetchArk, qwen: fetchQwen }

  async function getSnapshot(kind, force) {
    const now = Date.now()
    const version = snapshotVersions.get(kind) || 0
    const cached = snapshotCache.get(kind)
    if (cached) {
      const age = now - cached.at
      if (age < DEFAULT_TTL_MS && (!force || age < MIN_FORCE_GAP_MS)) return cached.payload
    }
    const pending = inflight.get(kind)
    if (pending && pending.version === version) return pending.task
    const isCurrent = () => (snapshotVersions.get(kind) || 0) === version
    const task = (async () => {
      try {
        const data = await fetchers[kind]()
        const fetchedAt = Date.now()
        const payload = { ok: true, provider: kind, fetchedAt, data }
        if (isCurrent()) {
          lastGood.set(kind, { data, fetchedAt })
          snapshotCache.set(kind, { at: fetchedAt, payload })
        }
        return payload
      } catch (error) {
        const fetchedAt = Date.now()
        const previous = lastGood.get(kind)
        const partial = error && error.partialData ? error.partialData : null
        let data = previous ? previous.data : partial
        if (partial && previous) {
          // DeepSeek: refresh pricing even when the balance call fails, while
          // keeping the last successfully fetched wallets marked as stale.
          data = { ...partial, wallets: previous.data?.wallets ?? null }
        }
        const payload = {
          ok: false,
          provider: kind,
          fetchedAt,
          error: friendlyError(error),
          stale: Boolean(data),
          data: data ?? null,
          lastSuccessAt: previous ? previous.fetchedAt : null,
        }
        if (isCurrent()) snapshotCache.set(kind, { at: fetchedAt, payload })
        return payload
      }
    })()
    inflight.set(kind, { version, task })
    try {
      return await task
    } finally {
      if (inflight.get(kind) && inflight.get(kind).task === task) inflight.delete(kind)
    }
  }

  async function handleSnapshot(req, res) {
    if (!isLoopbackRequest(req)) {
      sendJson(res, 403, { ok: false, error: '仅允许本机回环地址访问用量接口' })
      return
    }
    if (req.method !== 'GET') {
      sendJson(res, 405, { ok: false, error: 'method not allowed' })
      return
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const requested = String(url.searchParams.get('provider') ?? '').toLowerCase()
    const kind = PROVIDER_ALIASES.get(requested)
    if (!kind) {
      sendJson(res, 400, { ok: false, error: `不支持的用量数据源：${requested || '(空)'}` })
      return
    }
    const force = url.searchParams.get('force') === '1' || url.searchParams.get('force') === 'true'
    sendJson(res, 200, await getSnapshot(kind, force))
  }

  async function handleSettings(req, res) {
    if (!isLoopbackRequest(req)) {
      sendJson(res, 403, { ok: false, error: '仅允许本机回环地址修改插件设置' })
      return
    }
    if (req.method === 'GET') {
      sendJson(res, 200, { ok: true, settings })
      return
    }
    if (req.method !== 'PATCH') {
      sendJson(res, 405, { ok: false, error: 'method not allowed; use GET or PATCH' })
      return
    }
    const contentType = String(req.headers?.['content-type'] ?? '')
    if (!contentType.toLowerCase().startsWith('application/json')) {
      sendJson(res, 415, { ok: false, error: 'Content-Type 必须为 application/json' })
      return
    }
    let body = ''
    let size = 0
    try {
      for await (const chunk of req) {
        size += Buffer.byteLength(chunk)
        if (size > 16 * 1024) {
          sendJson(res, 413, { ok: false, error: '设置请求体过大' })
          return
        }
        body += String(chunk)
      }
    } catch {
      sendJson(res, 400, { ok: false, error: '无法读取请求体' })
      return
    }
    let patch
    try {
      patch = JSON.parse(body || '{}')
    } catch {
      sendJson(res, 400, { ok: false, error: '请求体不是有效 JSON' })
      return
    }
    const errors = validateSettingsPatch(patch)
    if (errors.length > 0) {
      sendJson(res, 400, { ok: false, error: errors.join('；') })
      return
    }
    // Serialize writes so two quick PATCH requests cannot rename temp files
    // over each other, lose another field, or expose an unsaved value.
    const operation = settingsSaveChain.then(async () => {
      const previous = settings
      const next = normalizeSettings({ ...previous, ...patch })
      await saveSettings(settingsFile, next)
      settings = next
      if (next.spendMonthStartDay !== previous.spendMonthStartDay) {
        // The estimated-spend snapshot depends on the configured month start.
        // Bump the DeepSeek version so an in-flight estimate from the old cycle
        // cannot repopulate the cache or keep serving stale data.
        snapshotVersions.set('deepseek', (snapshotVersions.get('deepseek') || 0) + 1)
        snapshotCache.delete('deepseek')
        lastGood.delete('deepseek')
      }
      return next
    })
    settingsSaveChain = operation.catch(() => {})
    try {
      const saved = await operation
      sendJson(res, 200, { ok: true, settings: saved })
    } catch (error) {
      sendJson(res, 500, { ok: false, error: `设置保存失败：${friendlyError(error)}` })
    }
  }

  // webServer 是宿主可选服务：在 apply 时它可能尚未就绪，也可能稍后才被替换。
  // 必须通过 ctx.inject 等待依赖注入，不能在此处一次性 ctx.get('webServer') 后直接放弃注册。
  const mount = (webCtx) => {
    const webServer = webCtx?.webServer ?? (typeof ctx.get === 'function' ? ctx.get('webServer') : undefined)
    if (!webServer || typeof webServer.register !== 'function') {
      ctx.logger?.warn?.('dsh-plan-usage-state: webServer 服务不可用，用量接口未注册')
      return () => {}
    }
    const routes = [
      { kind: 'exact', path: `${API}/snapshot`, handler: handleSnapshot },
      { kind: 'exact', path: `${API}/settings`, handler: handleSettings },
    ]
    const disposers = []
    for (const route of routes) {
      const wrapped = {
        ...route,
        handler: async (req, res) => {
          try {
            await route.handler(req, res)
          } catch (error) {
            if (!res.headersSent && !res.writableEnded) {
              sendJson(res, 500, { ok: false, error: friendlyError(error) })
            } else if (!res.writableEnded) {
              res.end()
            }
          }
        },
      }
      const disposer = webServer.register(wrapped)
      if (disposer) disposers.push(disposer)
    }
    return () => {
      for (const disposer of disposers) {
        try {
          if (typeof disposer === 'function') disposer()
          else if (disposer && typeof disposer.dispose === 'function') disposer.dispose()
        } catch {
          // ignore teardown errors
        }
      }
    }
  }

  const provide = (webCtx) => {
    const lifecycle = webCtx && typeof webCtx.effect === 'function' ? webCtx : ctx
    if (typeof lifecycle.effect === 'function') {
      lifecycle.effect(() => mount(webCtx), 'dsh-plan-usage-state: routes')
    } else {
      mount(webCtx)
    }
  }

  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], provide)
  } else {
    provide(ctx)
  }
}
