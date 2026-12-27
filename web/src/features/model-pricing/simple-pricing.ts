import type { PricingValues } from './pricing'

export type SimplePricing = {
  input: string
  output: string
  cache: string
}

const EMPTY_SIMPLE_PRICING: SimplePricing = {
  input: '',
  output: '',
  cache: '',
}

export const DEFAULT_SIMPLE_PRICING: SimplePricing = {
  input: '2',
  output: '8',
  cache: '0.004',
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return ''
  return String(Number(value.toFixed(6)))
}

function readCoefficient(expr: string, variable: string): string {
  const match = new RegExp(
    `(?:^|[^A-Za-z0-9_])${variable}\\s*\\*\\s*([0-9]+(?:\\.[0-9]+)?)`
  ).exec(expr)
  return match ? match[1] : ''
}

function readLegacyNumber(value: unknown): number | null {
  if (value === '' || value === null || value === undefined) return null
  const num = Number(value)
  return Number.isFinite(num) ? num : null
}

/** 从计费表达式或旧比例字段里读取 输入/输出/缓存 三项单价（RMB / 1M tokens）。 */
export function parseSimplePricing(
  values: PricingValues | undefined | null
): SimplePricing {
  if (!values) return { ...EMPTY_SIMPLE_PRICING }

  const expr =
    typeof values['billing_setting.billing_expr'] === 'string'
      ? values['billing_setting.billing_expr']
      : ''

  const fromExpr: SimplePricing = {
    input: readCoefficient(expr, 'p'),
    output: readCoefficient(expr, 'c'),
    cache: readCoefficient(expr, 'cr'),
  }
  if (fromExpr.input || fromExpr.output || fromExpr.cache) {
    return fromExpr
  }

  const ratio = readLegacyNumber(values.ModelRatio)
  if (ratio === null) return { ...EMPTY_SIMPLE_PRICING }

  const input = ratio * 2
  const completionRatio = readLegacyNumber(values.CompletionRatio)
  const cacheRatio = readLegacyNumber(values.CacheRatio)
  return {
    input: formatNumber(input),
    output:
      completionRatio === null ? '' : formatNumber(input * completionRatio),
    cache: cacheRatio === null ? '' : formatNumber(input * cacheRatio),
  }
}

function normalizeAmount(value: string): string | null {
  const trimmed = value.trim()
  if (trimmed === '') return null
  const num = Number(trimmed)
  if (!Number.isFinite(num) || num < 0) return null
  return formatNumber(num)
}

export function validateSimplePricing(pricing: SimplePricing): {
  values: { input: string; output: string; cache: string } | null
  error?: string
} {
  const input = normalizeAmount(pricing.input)
  if (input === null) return { values: null, error: '请输入有效的输入价格' }
  const output = normalizeAmount(pricing.output)
  if (output === null) return { values: null, error: '请输入有效的输出价格' }
  const cache = pricing.cache.trim() === '' ? '0' : normalizeAmount(pricing.cache)
  if (cache === null) return { values: null, error: '请输入有效的缓存价格' }
  return { values: { input, output, cache } }
}

export function buildSimplePricingExpression(pricing: {
  input: string
  output: string
  cache: string
}): string {
  return `tier("base", p * ${pricing.input} + c * ${pricing.output} + cr * ${pricing.cache})`
}

export function buildSimplePricingValues(pricing: SimplePricing): PricingValues {
  const result = validateSimplePricing(pricing)
  if (!result.values) {
    throw new Error(result.error || '请输入有效的价格')
  }
  return {
    'billing_setting.billing_mode': 'tiered_expr',
    'billing_setting.billing_expr': buildSimplePricingExpression(result.values),
  }
}
