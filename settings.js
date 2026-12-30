export const SETTINGS_DEFAULTS = Object.freeze({
  percentMode: 'remaining',
  showCountdown: true,
  showAbsolute: true,
  refreshSeconds: 60,
})

export const REFRESH_SECONDS_CHOICES = Object.freeze([30, 60, 300, 600])

const PERCENT_MODES = new Set(['remaining', 'used'])
const BOOLEAN_KEYS = new Set(['showCountdown', 'showAbsolute'])
const ALLOWED_KEYS = new Set(['percentMode', 'showCountdown', 'showAbsolute', 'refreshSeconds'])

export function normalizeSettings(input) {
  const value = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  return {
    percentMode: PERCENT_MODES.has(value.percentMode) ? value.percentMode : SETTINGS_DEFAULTS.percentMode,
    showCountdown: typeof value.showCountdown === 'boolean' ? value.showCountdown : SETTINGS_DEFAULTS.showCountdown,
    showAbsolute: typeof value.showAbsolute === 'boolean' ? value.showAbsolute : SETTINGS_DEFAULTS.showAbsolute,
    refreshSeconds: REFRESH_SECONDS_CHOICES.includes(value.refreshSeconds)
      ? value.refreshSeconds
      : SETTINGS_DEFAULTS.refreshSeconds,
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
    }
  }
  return errors
}
