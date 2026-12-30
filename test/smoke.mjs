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
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'

const pluginDir = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'))
const { apply } = await import(`${pathToFileURL(path.join(pluginDir, 'index.js')).href}?test=${Date.now()}`)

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
  res.status === 200 && res.json?.settings?.percentMode === 'remaining' && res.json?.settings?.refreshSeconds === 60,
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

const reloaded = createHarness({ deepseekAccount: fakeAccount })
res = await call(reloaded.routes, SETTINGS_API)
check(res.json?.settings?.percentMode === 'used' && res.json?.settings?.showCountdown === true, 'new host instance reads settings from disk', JSON.stringify(res.json?.settings))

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
      && usageBarColor(0.5) === '#16a34a'
      && usageBarColor(0.55) === '#80ab29'
      && usageBarColor(0.6) === '#eab308'
      && usageBarColor(0.75) === '#eab308'
      && usageBarColor(0.8) === '#eab308'
      && usageBarColor(0.825) === '#e36d17'
      && usageBarColor(0.85) === '#dc2626'
      && usageBarColor(1) === '#dc2626',
    'continuous bar color hits pure green <=50%, yellow 60-80%, red >=85% and smooth midpoints',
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

console.log(failed === 0 ? '\nALL PASSED' : `\n${failed} CHECK(S) FAILED`)
await rm(tempRoot, { recursive: true, force: true })
process.exit(failed === 0 ? 0 : 1)
