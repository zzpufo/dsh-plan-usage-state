/**
 * Local smoke test for the host half of dsh-plan-usage-state.
 *
 * Usage (Node 20+):
 *   node test/smoke.mjs
 *
 * Loads the real host plugin with fake DSH contexts, exercises the loopback
 * guards, the DeepSeek wallet merge + pricing parser, and the live arkcli /
 * qianwen CLI snapshots. No secret values are read or printed.
 */
import path from 'node:path'
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'

const pluginDir = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'))
const { apply } = await import(`${pathToFileURL(path.join(pluginDir, 'index.js')).href}?test=${Date.now()}`)
const {
  DeepSeekSpendTracker,
  findPriceModel,
  isPeakTime,
  parseSessionText,
  startOfBeijingMonth,
  startOfBeijingWeek,
} = await import(`${pathToFileURL(path.join(pluginDir, 'spend.js')).href}?test=${Date.now()}`)
const { normalizeSettings: normalizeSettingsForTest } = await import(
  `${pathToFileURL(path.join(pluginDir, 'settings.js')).href}?test=${Date.now()}`
)

const API = '/api/dsh-plan-usage-state/snapshot'
const SETTINGS_API = '/api/dsh-plan-usage-state/settings'
const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'pvb-smoke-'))
process.env.DSH_PLAN_USAGE_STATE_SETTINGS = path.join(tempRoot, 'settings.json')

function createHarness({ deepseekAccount } = {}) {
  const routes = new Map()
  const ctx = {
    get(name) {
      if (name === 'webServer') return webServer
      if (name === 'deepseekAccount') return deepseekAccount
      return undefined
    },
    effect(fn) {
      return fn()
    },
    inject(names, fn) {
      if (names.includes('webServer')) fn(ctx)
    },
    logger: { warn: (...args) => console.warn(...args) },
  }
  const webServer = {
    register(route) {
      routes.set(route.path, route)
      return () => routes.delete(route.path)
    },
  }
  apply(ctx)
  return { routes, ctx }
}

function call(routes, routePath, { method = 'GET', url, headers = {}, body, remoteAddress = '127.0.0.1' } = {}) {
  const route = routes.get(routePath)
  if (!route) throw new Error(`route not registered: ${routePath}`)
  return new Promise((resolve, reject) => {
    const req = {
      method,
      url: url ?? routePath,
      headers: { host: '127.0.0.1:9311', ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
      socket: { remoteAddress },
      on() {
        return req
      },
      [Symbol.asyncIterator]() {
        let sent = false
        return {
          async next() {
            if (sent || body === undefined) return { done: true, value: undefined }
            sent = true
            return { done: false, value: Buffer.from(String(body)) }
          },
        }
      },
      destroy() {},
    }
    const res = {
      status: 0,
      responseHeaders: null,
      headersSent: false,
      writableEnded: false,
      text: '',
      writeHead(status, responseHeaders) {
        this.status = status
        this.responseHeaders = responseHeaders
        this.headersSent = true
      },
      end(chunk) {
        if (chunk !== undefined) this.text += String(chunk)
        this.writableEnded = true
        let parsed = null
        try {
          parsed = JSON.parse(this.text)
        } catch {
          parsed = null
        }
        resolve({ status: this.status, headers: this.responseHeaders, text: this.text, json: parsed })
      },
    }
    Promise.resolve(route.handler(req, res)).catch(reject)
  })
}

let failed = 0
function check(condition, label, extra) {
  if (condition) {
    console.log(`PASS  ${label}${extra ? ` — ${extra}` : ''}`)
  } else {
    failed += 1
    console.log(`FAIL  ${label}${extra ? ` — ${extra}` : ''}`)
  }
}

/* ---------------------------------------------------------- fake DeepSeek */
const calls = []
const fakeAccount = {
  async getBalance(meta) {
    calls.push(meta)
    return {
      status: 'ready',
      value: [
        { currency: 'CNY', balance: '12.34' },
        { currency: 'USD', balance: '1.5' },
      ],
      bonusWallets: [
        { currency: 'CNY', balance: '0.66' },
        { currency: 'CNY', balance: '0.04' },
      ],
    }
  },
}

const primary = createHarness({ deepseekAccount: fakeAccount })
const routes = primary.routes
check(routes.size === 2, 'registers snapshot and settings routes', [...routes.keys()].join(', '))

let res = await call(routes, API, { url: `${API}?provider=unknown&force=1` })
check(res.status === 400 && res.json?.ok === false, 'rejects unknown provider', res.json?.error)

res = await call(routes, API, { method: 'POST', url: `${API}?provider=deepseek` })
check(res.status === 405, 'rejects non-GET', `status=${res.status}`)

res = await call(routes, API, { url: `${API}?provider=deepseek`, headers: { host: 'evil.example' } })
check(res.status === 403, 'rejects non-loopback Host header', `status=${res.status}`)

res = await call(routes, API, { url: `${API}?provider=deepseek`, remoteAddress: '10.0.0.9' })
check(res.status === 403, 'rejects non-loopback remote address', `status=${res.status}`)

res = await call(routes, API, { url: `${API}?provider=deepseek`, headers: { origin: 'http://evil.example' } })
check(res.status === 403, 'rejects cross-origin Origin header', `status=${res.status}`)

res = await call(routes, API, { url: `${API}?provider=deepseek`, headers: { 'sec-fetch-site': 'cross-site' } })
check(res.status === 403, 'rejects sec-fetch-site cross-site', `status=${res.status}`)

res = await call(routes, API, { url: `${API}?provider=deepseek&force=1`, headers: { origin: 'http://127.0.0.1:9311' } })
const dsOk = res.json?.ok === true && Array.isArray(res.json.data.wallets)
check(res.status === 200 && dsOk, 'DeepSeek snapshot via built-in account service', res.json?.ok ? res.json.data.wallets.map((w) => `${w.currency}=${w.total}(recharge ${w.recharge}+bonus ${w.bonus})`).join(', ') : res.json?.error)
if (dsOk) {
  const cny = res.json.data.wallets.find((w) => w.currency === 'CNY')
  check(cny && Math.abs(cny.total - 13.04) < 1e-9, 'merges recharge + bonus wallets per currency', cny ? `CNY total=${cny.total}` : 'missing')
  const usd = res.json.data.wallets.find((w) => w.currency === 'USD')
  check(usd && usd.total === 1.5 && usd.bonus === 0, 'keeps zero-bonus currency separate', usd ? `USD total=${usd.total}` : 'missing')
  const pricing = res.json.data.pricing
  if (pricing?.ok) {
    const flash = pricing.models.find((m) => m.name === 'deepseek-flash')
    check(
      pricing.models.length >= 2 && flash && flash.prices.cacheHit.offPeak === 0.02 && flash.prices.output.peak === 8,
      'parses official DeepSeek pricing table',
      pricing.models.map((m) => `${m.name}(${m.version})`).join(', '),
    )
  } else {
    check(false, 'parses official DeepSeek pricing table', pricing?.error)
  }
  const spend = res.json.data.spend
  if (spend?.ok) {
    check(
      spend.estimated === true
        && spend.currency === 'CNY'
        && ['today', 'week', 'month'].every((key) => spend.periods?.[key] && Number.isFinite(spend.periods[key].cost))
        && spend.periods.month.calls >= spend.periods.week.calls
        && spend.periods.week.calls >= spend.periods.today.calls,
      'DeepSeek snapshot carries estimated spend periods',
      `today=¥${spend.periods.today.cost} week=¥${spend.periods.week.cost} month=¥${spend.periods.month.cost}`,
    )
  } else {
    check(false, 'DeepSeek snapshot carries estimated spend periods', spend?.error)
  }
  check(calls.length >= 1 && typeof calls[0].version === 'string' && calls[0].locale === 'zh-CN' && typeof calls[0].timezoneOffsetSeconds === 'number', 'passes account metadata', JSON.stringify(calls[0]))
}

// Second request within the TTL returns the cached snapshot.
res = await call(routes, API, { url: `${API}?provider=deepseek` })
check(res.status === 200 && calls.length === 1, 'serves cached snapshot within TTL', `getBalance calls=${calls.length}`)

/* -------------------------------------------------- missing account service */
const noAccount = createHarness()
res = await call(noAccount.routes, API, { url: `${API}?provider=deepseek&force=1` })
check(
  res.status === 200 && res.json?.ok === false && /DeepSeek 账号服务不可用/.test(res.json?.error ?? '') && res.json.data?.wallets === null,
  'degrades cleanly without the DSH account service',
  res.json?.error,
)
check(Boolean(res.json?.data?.pricing), 'still returns pricing when balance is unavailable', res.json?.data?.pricing?.ok ? 'pricing ok' : res.json?.data?.pricing?.error)

/* --------------------------------------------------------------- settings */
res = await call(routes, SETTINGS_API)
check(
  res.status === 200
    && res.json?.settings?.percentMode === 'remaining'
    && res.json?.settings?.refreshSeconds === 60
    && res.json?.settings?.spendMonthStartDay === 1,
  'returns default display settings',
  JSON.stringify(res.json?.settings),
)

res = await call(routes, SETTINGS_API, { method: 'PATCH', body: JSON.stringify({ percentMode: 'used', refreshSeconds: 30 }) })
check(
  res.status === 200 && res.json?.settings?.percentMode === 'used' && res.json?.settings?.refreshSeconds === 30,
  'saves valid settings patch',
  JSON.stringify(res.json?.settings),
)
const savedFile = JSON.parse(await readFile(process.env.DSH_PLAN_USAGE_STATE_SETTINGS, 'utf8'))
check(savedFile.percentMode === 'used' && savedFile.showCountdown === true, 'persists complete normalized settings to disk', JSON.stringify(savedFile))

res = await call(routes, SETTINGS_API, { method: 'PATCH', body: JSON.stringify({ percentMode: 'bogus' }) })
check(res.status === 400 && /percentMode/.test(res.json?.error ?? ''), 'rejects invalid percent mode without changing settings', res.json?.error)

res = await call(routes, SETTINGS_API, { method: 'PATCH', body: '{not json' })
check(res.status === 400, 'rejects malformed settings JSON', `status=${res.status}`)

res = await call(routes, SETTINGS_API, { method: 'PATCH', body: JSON.stringify({ showCountdown: false }), headers: { 'content-type': 'text/plain' } })
check(res.status === 415, 'requires JSON content type for settings writes', `status=${res.status}`)

res = await call(routes, SETTINGS_API, { method: 'PATCH', body: JSON.stringify({ showCountdown: false }), remoteAddress: '10.0.0.9' })
check(res.status === 403, 'guards settings writes with loopback checks', `status=${res.status}`)

res = await call(routes, SETTINGS_API, {
  method: 'PATCH',
  body: JSON.stringify({
    spendShowWeek: false,
    spendDayPct: 25,
    spendWeekPct: 60,
    spendLimitMonth: 100.5,
    spendMonthStartDay: 26,
    qwenShowDay: false,
    qwenDayPct: 12,
    qwenWeekPct: 45,
  }),
})
check(
  res.status === 200
    && res.json?.settings?.spendShowWeek === false
    && res.json?.settings?.spendDayPct === 25
    && res.json?.settings?.spendWeekPct === 60
    && res.json?.settings?.spendLimitMonth === 100.5
    && res.json?.settings?.spendMonthStartDay === 26
    && res.json?.settings?.qwenShowDay === false
    && res.json?.settings?.qwenDayPct === 12
    && res.json?.settings?.qwenWeekPct === 45,
  'saves monthly recommended limit, day/week ratios, period visibility and Qwen pace ratios',
  JSON.stringify(res.json?.settings),
)

res = await call(routes, SETTINGS_API, { method: 'PATCH', body: JSON.stringify({ spendLimitMonth: 0 }) })
check(res.status === 400 && /spendLimitMonth/.test(res.json?.error ?? ''), 'rejects non-positive monthly recommended limit', res.json?.error)

res = await call(routes, SETTINGS_API, { method: 'PATCH', body: JSON.stringify({ spendDayPct: 0 }) })
check(res.status === 400 && /spendDayPct/.test(res.json?.error ?? ''), 'rejects non-positive DeepSeek day ratio', res.json?.error)

res = await call(routes, SETTINGS_API, { method: 'PATCH', body: JSON.stringify({ spendWeekPct: 101 }) })
check(res.status === 400 && /spendWeekPct/.test(res.json?.error ?? ''), 'rejects DeepSeek week ratio above 100%', res.json?.error)

res = await call(routes, SETTINGS_API, { method: 'PATCH', body: JSON.stringify({ spendLimitToday: 20 }) })
check(res.status === 400 && /spendLimitToday/.test(res.json?.error ?? ''), 'rejects legacy absolute DeepSeek limit keys', res.json?.error)

res = await call(routes, SETTINGS_API, { method: 'PATCH', body: JSON.stringify({ qwenWeekPct: 120 }) })
check(res.status === 400 && /qwenWeekPct/.test(res.json?.error ?? ''), 'rejects Qwen pace ratio above 100%', res.json?.error)

for (const bad of [0, 32, 1.5, '26']) {
  res = await call(routes, SETTINGS_API, { method: 'PATCH', body: JSON.stringify({ spendMonthStartDay: bad }) })
  check(
    res.status === 400 && /spendMonthStartDay/.test(res.json?.error ?? ''),
    `rejects invalid DeepSeek month start day ${JSON.stringify(bad)}`,
    res.json?.error,
  )
}

const reloaded = createHarness({ deepseekAccount: fakeAccount })
res = await call(reloaded.routes, SETTINGS_API)
check(res.json?.settings?.percentMode === 'used' && res.json?.settings?.showCountdown === true, 'new host instance reads settings from disk', JSON.stringify(res.json?.settings))

const migrated = normalizeSettingsForTest({
  percentMode: 'used',
  spendLimitMonth: 100,
  spendLimitToday: 20,
  spendLimitWeek: 60,
})
check(
  migrated.spendLimitMonth === 100
    && migrated.spendDayPct === 20
    && migrated.spendWeekPct === 60
    && !('spendLimitToday' in migrated)
    && !('spendLimitWeek' in migrated),
  'migrates legacy absolute DeepSeek day/week limits into monthly percentages',
  JSON.stringify(migrated),
)
const defaultRatios = normalizeSettingsForTest({})
check(
  defaultRatios.spendLimitMonth === null
    && defaultRatios.spendDayPct === 20
    && defaultRatios.spendWeekPct === 50
    && defaultRatios.qwenDayPct === 15
    && defaultRatios.qwenWeekPct === 35
    && defaultRatios.spendMonthStartDay === 1,
  'default recommended-limit ratios match 20/50 DeepSeek and 15/35 Qwen',
  JSON.stringify(defaultRatios),
)
const normalizedMonthStart = normalizeSettingsForTest({ spendMonthStartDay: 31 })
const invalidMonthStart = normalizeSettingsForTest({ spendMonthStartDay: 1.5 })
check(
  normalizedMonthStart.spendMonthStartDay === 31 && invalidMonthStart.spendMonthStartDay === 1,
  'normalizes valid month start days and falls back to day 1 for non-integers',
  `${normalizedMonthStart.spendMonthStartDay}/${invalidMonthStart.spendMonthStartDay}`,
)

/* ------------------------------------------------- DeepSeek estimated spend */
const spendRoot = path.join(tempRoot, 'sessions')
const spendDirA = path.join(spendRoot, 'ws-a', 'session-1')
const spendDirB = path.join(spendRoot, 'ws-b', 'session-2')
await mkdir(spendDirA, { recursive: true })
await mkdir(spendDirB, { recursive: true })

function makeAssistantLine(time, provider, model, usage, type = 'assistant/message') {
  return JSON.stringify({
    type,
    time: Date.parse(time),
    data: {
      message: { role: 'assistant', source: { kind: 'model', provider, model }, content: 'x' },
      ...(usage ? { usage } : {}),
    },
  })
}

const peakFlashUsage = { inputTokens: 1000, outputTokens: 2000, cacheReadTokens: 100000, cacheWriteTokens: 0 }
const offPeakProUsage = { inputTokens: 2000, outputTokens: 1000, cacheReadTokens: 10000, cacheWriteTokens: 0 }
const offPeakFlashUsage = { inputTokens: 1000, outputTokens: 2000, cacheReadTokens: 100000, cacheWriteTokens: 0 }
const spendFileA = path.join(spendDirA, 'session.v4.jsonl')
const spendFileB = path.join(spendDirB, 'session.v4.jsonl')
await writeFile(
  spendFileA,
  [
    makeAssistantLine('2026-12-31T02:00:00Z', 'deepseek-account', 'deepseek-flash', peakFlashUsage),
    makeAssistantLine('2026-12-31T02:15:00Z', 'qianwen-token-plan', 'deepseek-v4.1-flash-1017', { inputTokens: 999999, outputTokens: 999999, cacheReadTokens: 999999 }),
    makeAssistantLine('2026-12-31T02:20:00Z', 'deepseek-account', 'deepseek-custom', { inputTokens: 100, outputTokens: 100, cacheReadTokens: 0 }),
    makeAssistantLine('2026-12-31T02:25:00Z', 'deepseek-account', 'deepseek-flash', null),
    'this is not json',
  ].join('\n') + '\n',
)
await writeFile(
  spendFileB,
  [
    makeAssistantLine('2026-12-31T04:00:00Z', 'deepseek-account', 'deepseek-v4-pro', offPeakProUsage),
    makeAssistantLine('2026-12-30T02:00:00Z', 'deepseek-account', 'deepseek-flash', peakFlashUsage),
    makeAssistantLine('2026-12-27T02:00:00Z', 'deepseek-account', 'deepseek-flash', offPeakFlashUsage),
    makeAssistantLine('2026-12-01T01:00:00Z', 'deepseek-account', 'deepseek-flash', peakFlashUsage),
    makeAssistantLine('2026-11-30T02:00:00Z', 'deepseek-account', 'deepseek-flash', peakFlashUsage),
  ].join('\n') + '\n',
)

check(
  isPeakTime(Date.parse('2026-12-31T02:00:00Z')) === true
    && isPeakTime(Date.parse('2026-12-31T04:00:00Z')) === false
    && isPeakTime(Date.parse('2026-12-31T06:00:00Z')) === true
    && isPeakTime(Date.parse('2026-12-31T10:00:00Z')) === false
    && isPeakTime(Date.parse('2026-10-01T02:00:00Z')) === false
    && isPeakTime(Date.parse('2026-12-27T02:00:00Z')) === false,
  'peak rules cover weekday windows, lunch break, holidays and weekends',
)
check(
  new Date(startOfBeijingWeek(Date.parse('2026-12-31T05:00:00Z'))).toISOString() === '2026-12-27T16:00:00.000Z',
  'current week starts Monday 00:00 Beijing time',
)
check(
  new Date(startOfBeijingMonth(Date.parse('2026-12-31T05:00:00Z'))).toISOString() === '2026-11-30T16:00:00.000Z'
    && new Date(startOfBeijingMonth(Date.parse('2026-12-31T05:00:00Z'), 26)).toISOString() === '2026-12-25T16:00:00.000Z'
    && new Date(startOfBeijingMonth(Date.parse('2026-12-25T15:59:00Z'), 26)).toISOString() === '2026-11-25T16:00:00.000Z'
    && new Date(startOfBeijingMonth(Date.parse('2026-12-25T16:00:00Z'), 26)).toISOString() === '2026-12-25T16:00:00.000Z',
  'month boundary defaults to calendar month and respects custom start days and exact boundary instants',
)
check(
  new Date(startOfBeijingMonth(Date.parse('2026-02-27T05:00:00Z'), 31)).toISOString() === '2026-01-30T16:00:00.000Z'
    && new Date(startOfBeijingMonth(Date.parse('2026-02-28T05:00:00Z'), 31)).toISOString() === '2026-02-27T16:00:00.000Z'
    && new Date(startOfBeijingMonth(Date.parse('2028-02-28T05:00:00Z'), 31)).toISOString() === '2028-01-30T16:00:00.000Z'
    && new Date(startOfBeijingMonth(Date.parse('2028-02-29T05:00:00Z'), 31)).toISOString() === '2028-02-28T16:00:00.000Z'
    && new Date(startOfBeijingMonth(Date.parse('2026-03-01T05:00:00Z'), 30)).toISOString() === '2026-02-27T16:00:00.000Z'
    && new Date(startOfBeijingMonth(Date.parse('2026-04-15T05:00:00Z'), 31)).toISOString() === '2026-03-30T16:00:00.000Z',
  'month start clamps to short-month end (28/29/30/31) in Beijing time',
)

const spendPricing = {
  ok: true,
  source: 'test-fixture',
  fetchedAt: Date.parse('2026-12-31T00:00:00Z'),
  models: [
    {
      name: 'deepseek-flash',
      version: 'V4.1-Flash-1214',
      prices: {
        cacheHit: { offPeak: 0.02, peak: 0.04 },
        cacheMiss: { offPeak: 1, peak: 2 },
        output: { offPeak: 4, peak: 8 },
      },
    },
    {
      name: 'deepseek-v4-pro',
      version: 'V4-Pro-0813',
      prices: {
        cacheHit: { offPeak: 0.15, peak: 0.3 },
        cacheMiss: { offPeak: 4.5, peak: 9 },
        output: { offPeak: 13.5, peak: 27 },
      },
    },
  ],
}
check(
  findPriceModel(spendPricing.models, 'deepseek-v4.1-flash-1017')?.name === 'deepseek-flash'
    && findPriceModel(spendPricing.models, 'deepseek-v4-pro-0813')?.name === 'deepseek-v4-pro'
    && findPriceModel(spendPricing.models, 'deepseek-unknown') === null,
  'model aliases match official price rows and unknown models stay unpriced',
)

const parsedForFilter = parseSessionText(
  await readFile(spendFileA, 'utf8'),
  Date.parse('2026-12-01T00:00:00Z'),
  Date.parse('2026-12-31T05:00:00Z'),
)
check(
  parsedForFilter.length === 2 && parsedForFilter.every((event) => event.provider === 'deepseek-account'),
  'spend parser ignores other providers even when their model name contains deepseek',
  parsedForFilter.map((event) => event.model).join(','),
)

const spendTracker = new DeepSeekSpendTracker({ sessionsRoot: spendRoot })
const spendNow = Date.parse('2026-12-31T05:00:00Z')
const spend1 = await spendTracker.estimate(spendPricing, spendNow)
check(
  spend1.ok === true && spend1.estimated === true
    && spend1.periods.today.cost === 0.046
    && spend1.periods.week.cost === 0.068
    && spend1.periods.month.cost === 0.101,
  'estimated spend applies peak/off-peak cache-hit/miss/output prices and calendar windows',
  `today=${spend1.periods.today.cost} week=${spend1.periods.week.cost} month=${spend1.periods.month.cost}`,
)
check(
  spend1.periods.today.calls === 3 && spend1.periods.week.calls === 4 && spend1.periods.month.calls === 6
    && spend1.periods.month.unpricedCalls === 1
    && spend1.unpricedModels.includes('deepseek-custom')
    && spend1.periods.month.cacheHitTokens === 410000
    && spend1.periods.month.cacheMissTokens === 6100
    && spend1.periods.month.outputTokens === 9100,
  'estimated spend tracks calls, unpriced models and token buckets per period',
  `calls=${spend1.periods.today.calls}/${spend1.periods.week.calls}/${spend1.periods.month.calls}`,
)
check(
  spend1.coverage.filesScanned === 2 && spend1.coverage.filesRead === 2 && spend1.coverage.filesCached === 0,
  'first spend scan reads both session files',
  JSON.stringify(spend1.coverage),
)

const spend2 = await spendTracker.estimate(spendPricing, spendNow)
check(
  spend2.periods.month.cost === 0.101 && spend2.coverage.filesRead === 0 && spend2.coverage.filesCached === 2,
  'second spend scan reuses cached session parses when files are unchanged',
  JSON.stringify(spend2.coverage),
)

await appendFile(
  spendFileA,
  makeAssistantLine('2026-12-31T04:40:00Z', 'deepseek-account', 'deepseek-flash', { inputTokens: 100, outputTokens: 100, cacheReadTokens: 1000 }) + '\n',
)
const spend3 = await spendTracker.estimate(spendPricing, spendNow)
check(
  spend3.periods.month.cost === 0.10152
    && spend3.periods.today.cost === 0.04652
    && spend3.coverage.filesRead === 1
    && spend3.coverage.filesCached === 1,
  'changed session file is re-read while unchanged files stay cached',
  `today=${spend3.periods.today.cost} month=${spend3.periods.month.cost} read=${spend3.coverage.filesRead}`,
)
const spendCustomMonth = await spendTracker.estimate(spendPricing, spendNow, { monthStartDay: 26 })
check(
  spendCustomMonth.monthStartDay === 26
    && spendCustomMonth.periods.month.calls === 6
    && Math.abs(spendCustomMonth.periods.month.cost - 0.07952) < 1e-9
    && spendCustomMonth.periods.today.cost === 0.04652
    && spendCustomMonth.coverage.filesRead === 2,
  'custom month start day changes the monthly window and cache signature but not today',
  `month=${spendCustomMonth.periods.month.cost} calls=${spendCustomMonth.periods.month.calls} read=${spendCustomMonth.coverage.filesRead}`,
)
const spendCustomMonthAgain = await spendTracker.estimate(spendPricing, spendNow, { monthStartDay: 26 })
check(
  spendCustomMonthAgain.periods.month.cost === 0.07952 && spendCustomMonthAgain.coverage.filesRead === 0,
  'unchanged custom month window reuses cached session parses',
  JSON.stringify(spendCustomMonthAgain.coverage),
)

const spendNoPrice = await spendTracker.estimate({ ok: false, error: '定价暂不可用', models: [] }, spendNow)
check(spendNoPrice.ok === false && spendNoPrice.estimated === true && /定价/.test(spendNoPrice.error ?? ''), 'spend estimate reports unavailable pricing without crashing', spendNoPrice.error)

/* ------------------------------------------------------------- live Ark CLI */
const ark = await call(routes, API, { url: `${API}?provider=ark&force=1` })
if (ark.json?.ok) {
  const periods = ark.json.data.periods.map((p) => `${p.key}:${p.label} remaining=${p.remainingPct}% used=${p.used}/${p.total} reset=${p.resetAt}`).join(' | ')
  check(ark.json.data.periods.length === 3, 'Ark snapshot returns 5h / 7d / month windows', periods)
  check(ark.json.data.periods.map((p) => p.key).join(',') === '5h,7d,month', 'Ark windows are ordered and keyed', ark.json.data.periods.map((p) => p.key).join(','))
  check(Boolean(ark.json.data.tier) && Boolean(ark.json.data.edition), 'Ark snapshot carries tier and edition', `${ark.json.data.edition}/${ark.json.data.tier}`)
} else {
  check(false, 'Ark snapshot returns usage windows', ark.json?.error)
}

/* --------------------------------------------------------- live Qianwen CLI */
const qwen = await call(routes, API, { url: `${API}?provider=qwen&force=1` })
if (qwen.json?.ok) {
  const windows = qwen.json.data.periods.map((p) => `${p.key}:${p.label} remaining=${p.remainingPct}% reset=${p.resetAt}(${p.resetKind})`).join(' | ')
  check(qwen.json.data.periods.length >= 1, 'Qwen snapshot returns usage windows', windows)
  check(qwen.json.data.periods.every((p) => Number.isFinite(p.remainingPct) && typeof p.resetAt === 'string'), 'Qwen windows carry percent and resetAt', qwen.json.data.periods.map((p) => p.key).join(','))
  check(typeof qwen.json.data.planName === 'string' && qwen.json.data.planName.length > 0, 'Qwen snapshot carries plan name', `${qwen.json.data.planName} / ${qwen.json.data.edition}`)
} else {
  check(false, 'Qwen snapshot returns usage windows', qwen.json?.error)
}

/* --------------------------------------------------- client UI invariants */
const clientSrc = await readFile(path.join(pluginDir, 'client.js'), 'utf8')
check(!clientSrc.includes('pvb-badge') && !clientSrc.includes('badge:'), 'sidebar/detail headers use brand logos, no letter badges')
check(clientSrc.includes('function BrandLogo(') && clientSrc.includes('var BRAND_PATHS = {') && clientSrc.includes('#4D6BFE') && clientSrc.includes('#082dff') && clientSrc.includes('#006EFF') && clientSrc.includes('#00E5E5'), 'inline SVG paths for DeepSeek, Qwen and Volcano Engine brands present')
const winBarCss = clientSrc.split('\n').find((line) => line.includes('.pvb-win-bar-fill {')) ?? ''
check(winBarCss.length > 0 && !winBarCss.includes('--pvb-accent'), 'sidebar bar fill color decoupled from provider accent')

const ratioFnStart = clientSrc.indexOf('    function usedRatioOf(period) {')
const ratioFnEnd = clientSrc.indexOf('    function currencySymbol(currency) {')
check(ratioFnStart >= 0 && ratioFnEnd > ratioFnStart && !clientSrc.includes('usageBarClass'), 'locates usedRatioOf/usageBarColor helpers for unit checks')
if (ratioFnStart >= 0 && ratioFnEnd > ratioFnStart) {
  const { usedRatioOf, usageBarColor } = new Function(`${clientSrc.slice(ratioFnStart, ratioFnEnd)}\nreturn { usedRatioOf, usageBarColor };`)()
  check(
    usageBarColor(0) === '#16a34a'
      && usageBarColor(0.4) === '#16a34a'
      && usageBarColor(0.5) === '#80ab29'
      && usageBarColor(0.6) === '#eab308'
      && usageBarColor(0.7) === '#eab308'
      && usageBarColor(0.75) === '#eab308'
      && usageBarColor(0.8) === '#e36d17'
      && usageBarColor(0.85) === '#dc2626'
      && usageBarColor(1) === '#dc2626',
    'continuous bar color hits pure green <=40%, yellow 60-75%, red >=85% and smooth midpoints',
  )
  check(
    usageBarColor(usedRatioOf({ used: 59.6, total: 100, usedPct: 60 })) !== '#eab308'
      && usageBarColor(usedRatioOf({ used: 59.6, total: 100, usedPct: 60 })) !== '#16a34a'
      && usageBarColor(usedRatioOf({ used: null, total: null, usedPct: 60 })) === '#eab308'
      && usageBarColor(usedRatioOf({ usedPct: null })) === '#94a3b8'
      && usageBarColor(null) === '#94a3b8',
    'bar color uses unrounded used/total ratio, falls back to usedPct then neutral',
  )
}
check(clientSrc.includes('h(ProgressBar, { percent: shownPct, mode: settings.percentMode, period: period })') && clientSrc.includes('backgroundColor: usageBarColor('), 'sidebar and detail bars apply continuous backgroundColor from used ratio')

const spendFnStart = clientSrc.indexOf('    function thresholdPercent(')
const spendFnEnd = clientSrc.indexOf('    function formatCredits(')
const spendDefsStart = clientSrc.indexOf('    var SPEND_PERIOD_DEFS = [')
const spendDefsEnd = clientSrc.indexOf('\n', clientSrc.indexOf('    ]', spendDefsStart)) + 1
check(
  spendFnStart >= 0 && spendFnEnd > spendFnStart && spendDefsStart >= 0 && spendDefsEnd > spendDefsStart,
  'locates threshold helpers for unit checks',
)
if (spendFnStart >= 0 && spendFnEnd > spendFnStart && spendDefsStart >= 0 && spendDefsEnd > spendDefsStart) {
  const { thresholdPercent, spendThresholdRows, qwenPaceState } = new Function(
    `${clientSrc.slice(spendDefsStart, spendDefsEnd)}\n${clientSrc.slice(spendFnStart, spendFnEnd)}\nreturn { thresholdPercent, spendThresholdRows, qwenPaceState };`,
  )()
  const fakeSpend = {
    periods: {
      today: { cost: 30, label: '今日' },
      week: { cost: 20, label: '本周' },
      month: { cost: 100, label: '本月' },
    },
  }
  const rows = spendThresholdRows(fakeSpend, {
    spendShowToday: true,
    spendShowWeek: true,
    spendShowMonth: false,
    spendLimitMonth: 100,
    spendDayPct: 20,
    spendWeekPct: 40,
  })
  check(
    rows.length === 2
      && rows[0].key === 'today'
      && rows[0].pct === 150
      && rows[0].limit === 20
      && rows[0].limitLabel === '日推荐限额'
      && rows[1].key === 'week'
      && rows[1].pct === 50
      && rows[1].limit === 40
      && rows[1].limitLabel === '周推荐限额',
    'spend recommended-limit rows derive day/week limits from month × ratio and allow percentages over 100%',
    JSON.stringify(rows),
  )
  const rowsWithoutMonth = spendThresholdRows(fakeSpend, {
    spendShowToday: true,
    spendShowWeek: true,
    spendShowMonth: true,
    spendLimitMonth: null,
    spendDayPct: 20,
    spendWeekPct: 50,
  })
  check(
    rowsWithoutMonth.length === 3
      && rowsWithoutMonth.every((row) => row.limit === null && row.pct === null)
      && rowsWithoutMonth[2].limitLabel === '月推荐限额',
    'spend rows show amounts only when a monthly recommended limit is configured',
    JSON.stringify(rowsWithoutMonth),
  )
  const qwenRanges = {
    qwenShowDay: true,
    qwenShowWeek: true,
    qwenShowMonth: true,
    qwenDayPct: 15,
    qwenWeekPct: 35,
  }
  const pace = qwenPaceState([{ key: 'month', usedPct: 30 }], qwenRanges)
  check(
    pace
      && pace.rows.length === 3
      && pace.rows[0].pct === 200
      && Math.abs(pace.rows[1].pct - (30 / 35) * 100) < 1e-9
      && pace.rows[2].pct === 30
      && pace.rows[0].limitPct === 15
      && pace.rows[1].limitPct === 35
      && pace.rows[2].limitPct === 100,
    'Qwen pace rows derive day/week/month bars from monthly used percentage',
    JSON.stringify(pace?.rows),
  )
  const paceFiltered = qwenPaceState([{ key: 'month', usedPct: 30 }], {
    ...qwenRanges,
    qwenShowDay: false,
    qwenDayPct: 10,
    qwenWeekPct: 50,
  })
  check(
    paceFiltered
      && paceFiltered.rows.map((row) => row.key).join(',') === 'week,month'
      && Math.abs(paceFiltered.rows[0].pct - 60) < 1e-9,
    'Qwen pace visibility and custom reference ratios apply',
    JSON.stringify(paceFiltered?.rows),
  )
}
const thresholdBarSrc = clientSrc.slice(clientSrc.indexOf('function ThresholdBar('), clientSrc.indexOf('function SpendMetrics('))
const paceMetricSrc = clientSrc.slice(clientSrc.indexOf('function PaceMetric('), clientSrc.indexOf('function QwenPaceMetrics('))
check(
  thresholdBarSrc.includes('clampPct(pct)') && thresholdBarSrc.includes('width: width + "%"'),
  'threshold bars cap width at 100% while percentages stay unbounded',
)
check(
  clientSrc.includes('.pvb-progress-fill { display: block; height: 100%;'),
  'threshold bar fill span is block-level so width and height render',
)
check(
  paceMetricSrc.includes('clampPct(row.pct) + "%"') && paceMetricSrc.includes('formatPct(row.pct)'),
  'Qwen pace bars cap width at 100% while percentages stay unbounded',
)
check(
  clientSrc.includes('function SettingNumber(')
    && clientSrc.includes('SPEND_PERIOD_DEFS.forEach(function (def)')
    && clientSrc.includes('onChange(item.key, value)')
    && clientSrc.includes('function DeepSeekSettingsRows(')
    && clientSrc.includes('function QwenSettingsRows(')
    && clientSrc.includes('月推荐限额')
    && clientSrc.includes('日推荐限额占月推荐限额')
    && clientSrc.includes('周推荐限额占月推荐限额')
    && clientSrc.includes('每月起算日（1–31）')
    && clientSrc.includes('spendMonthStartDay')
    && clientSrc.includes('useDataRefresh()')
    && clientSrc.includes('bumpDataRefresh()')
    && clientSrc.includes('monthStartDay + " 日 00:00 起算（短月自动取月末）'),
  'settings UI exposes per-period visibility, monthly recommended limit and adjustable day/week ratios',
)
check(
  clientSrc.includes('plugins.bundle.config')
    && clientSrc.includes('function BundleSettingsPage(')
    && clientSrc.includes('useSharedSettings()')
    && clientSrc.includes('saveSharedSetting(')
    && clientSrc.includes('日推荐限额')
    && clientSrc.includes('周推荐限额')
    && clientSrc.includes('月推荐限额'),
  'dedicated bundle settings page shares state with compact sidebar settings and uses recommended-limit wording',
)
check(
  clientSrc.includes('预估消费')
    && clientSrc.includes('预估消费（非官方账单）')
    && clientSrc.includes('function formatTokens(')
    && clientSrc.includes('pvb-ds-spend-label')
    && clientSrc.includes('不等同于官方账单'),
  'DeepSeek sidebar and detail clearly label estimated spend as non-official',
)
check(
  clientSrc.includes('function openPluginManager()')
    && clientSrc.includes('layout.selectPanel("plugins")')
    && clientSrc.includes('更多设置（打开插件管理）')
    && clientSrc.includes('if (openPluginManager()) setPanelOpen(false)'),
  'sidebar detail settings can open the DSH plugin manager for the full settings page',
)

console.log(failed === 0 ? '\nALL PASSED' : `\n${failed} CHECK(S) FAILED`)
await rm(tempRoot, { recursive: true, force: true })
process.exit(failed === 0 ? 0 : 1)
