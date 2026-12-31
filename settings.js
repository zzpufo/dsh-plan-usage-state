export const SETTINGS_DEFAULTS = Object.freeze({
  percentMode: 'remaining',
  showCountdown: true,
  showAbsolute: true,
  refreshSeconds: 60,
  spendShowToday: true,
  spendShowWeek: true,
  spendShowMonth: true,
  spendMonthStartDay: 1,
  spendLimitMonth: null,
  spendDayPct: 20,
  spendWeekPct: 50,
  qwenShowDay: true,
  qwenShowWeek: true,
  qwenShowMonth: true,
  qwenDayPct: 15,
  qwenWeekPct: 35,
})

export const REFRESH_SECONDS_CHOICES = Object.freeze([30, 60, 300, 600])

const PERCENT_MODES = new Set(['remaining', 'used'])
const BOOLEAN_KEYS = new Set([
  'showCountdown',
  'showAbsolute',
  'spendShowToday',
  'spendShowWeek',
  'spendShowMonth',
  'qwenShowDay',
  'qwenShowWeek',
  'qwenShowMonth',
])
const SPEND_LIMIT_KEYS = new Set(['spendLimitMonth'])
const SPEND_RATIO_KEYS = new Set(['spendDayPct', 'spendWeekPct'])
const QWEN_RATIO_KEYS = new Set(['qwenDayPct', 'qwenWeekPct'])
const SPEND_MONTH_START_KEYS = new Set(['spendMonthStartDay'])
const ALLOWED_KEYS = new Set([
  'percentMode',
  'showCountdown',
  'showAbsolute',
  'refreshSeconds',
  ...BOOLEAN_KEYS,
  ...SPEND_LIMIT_KEYS,
  ...SPEND_RATIO_KEYS,
  ...QWEN_RATIO_KEYS,
  ...SPEND_MONTH_START_KEYS,
])

function normalizeLimit(value) {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

function normalizeRatio(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback
  const n = Number(value)
  return Number.isFinite(n) && n > 0 && n <= 100 ? n : fallback
}

function normalizeMonthStartDay(value) {
  if (value === null || value === undefined || value === '') return SETTINGS_DEFAULTS.spendMonthStartDay
  const n = Number(value)
  return Number.isInteger(n) && n >= 1 && n <= 31 ? n : SETTINGS_DEFAULTS.spendMonthStartDay
}

function legacySpendRatio(monthLimit, oldLimit) {
  const amount = normalizeLimit(oldLimit)
  if (monthLimit === null || amount === null) return undefined
  // Migration path for 0.5 settings: old day/week limits were absolute
  // amounts alongside the old month limit. Preserve their proportions.
  return Math.min(100, (amount / monthLimit) * 100)
}

export function normalizeSettings(input) {
  const value = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const spendLimitMonth = normalizeLimit(value.spendLimitMonth)
  const dayRatio = value.spendDayPct === undefined || value.spendDayPct === null || value.spendDayPct === ''
    ? legacySpendRatio(spendLimitMonth, value.spendLimitToday)
    : value.spendDayPct
  const weekRatio = value.spendWeekPct === undefined || value.spendWeekPct === null || value.spendWeekPct === ''
    ? legacySpendRatio(spendLimitMonth, value.spendLimitWeek)
    : value.spendWeekPct
  return {
    percentMode: PERCENT_MODES.has(value.percentMode) ? value.percentMode : SETTINGS_DEFAULTS.percentMode,
    showCountdown: typeof value.showCountdown === 'boolean' ? value.showCountdown : SETTINGS_DEFAULTS.showCountdown,
    showAbsolute: typeof value.showAbsolute === 'boolean' ? value.showAbsolute : SETTINGS_DEFAULTS.showAbsolute,
    refreshSeconds: REFRESH_SECONDS_CHOICES.includes(value.refreshSeconds)
      ? value.refreshSeconds
      : SETTINGS_DEFAULTS.refreshSeconds,
    spendShowToday: typeof value.spendShowToday === 'boolean' ? value.spendShowToday : SETTINGS_DEFAULTS.spendShowToday,
    spendShowWeek: typeof value.spendShowWeek === 'boolean' ? value.spendShowWeek : SETTINGS_DEFAULTS.spendShowWeek,
    spendShowMonth: typeof value.spendShowMonth === 'boolean' ? value.spendShowMonth : SETTINGS_DEFAULTS.spendShowMonth,
    spendMonthStartDay: normalizeMonthStartDay(value.spendMonthStartDay),
    spendLimitMonth,
    spendDayPct: normalizeRatio(dayRatio, SETTINGS_DEFAULTS.spendDayPct),
    spendWeekPct: normalizeRatio(weekRatio, SETTINGS_DEFAULTS.spendWeekPct),
    qwenShowDay: typeof value.qwenShowDay === 'boolean' ? value.qwenShowDay : SETTINGS_DEFAULTS.qwenShowDay,
    qwenShowWeek: typeof value.qwenShowWeek === 'boolean' ? value.qwenShowWeek : SETTINGS_DEFAULTS.qwenShowWeek,
    qwenShowMonth: typeof value.qwenShowMonth === 'boolean' ? value.qwenShowMonth : SETTINGS_DEFAULTS.qwenShowMonth,
    qwenDayPct: normalizeRatio(value.qwenDayPct, SETTINGS_DEFAULTS.qwenDayPct),
    qwenWeekPct: normalizeRatio(value.qwenWeekPct, SETTINGS_DEFAULTS.qwenWeekPct),
  }
}

export function validateSettingsPatch(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return ['设置请求体必须是 JSON 对象']
  }
  const errors = []
  const keys = Object.keys(input)
  if (keys.length === 0) errors.push('至少提供一项要保存的设置')
  for (const key of keys) {
    if (!ALLOWED_KEYS.has(key)) {
      errors.push(`未知设置项：${key}`)
      continue
    }
    if (key === 'percentMode' && !PERCENT_MODES.has(input[key])) {
      errors.push('percentMode 只能是 remaining 或 used')
    } else if (BOOLEAN_KEYS.has(key) && typeof input[key] !== 'boolean') {
      errors.push(`${key} 必须是布尔值`)
    } else if (key === 'refreshSeconds' && !REFRESH_SECONDS_CHOICES.includes(input[key])) {
      errors.push(`refreshSeconds 只能是 ${REFRESH_SECONDS_CHOICES.join(' / ')}`)
    } else if (SPEND_MONTH_START_KEYS.has(key)) {
      const value = input[key]
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 31) {
        errors.push('spendMonthStartDay 必须是 1–31 的整数')
      }
    } else if (SPEND_LIMIT_KEYS.has(key)) {
      const value = input[key]
      if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)) {
        errors.push(`${key} 必须是正数或 null`)
      }
    } else if (SPEND_RATIO_KEYS.has(key) || QWEN_RATIO_KEYS.has(key)) {
      const value = input[key]
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 100) {
        errors.push(`${key} 必须是 0–100 之间的正数`)
      }
    }
  }
  return errors
}
