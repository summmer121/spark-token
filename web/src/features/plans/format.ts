/** 统一用 M（百万 token）展示，避免 K/M 混用 */
export function formatM(value: number): string {
  if (!value) return '0M'
  const m = value / 1_000_000
  if (m >= 10) return `${m.toFixed(1)}M`
  if (m >= 1) return `${m.toFixed(2)}M`
  if (m >= 0.01) return `${m.toFixed(3)}M`
  return `${m.toFixed(4)}M`
}

/** M 输入框：token → 以 M 为单位的数字 */
export function toM(value: number): number {
  return Math.round((value / 1_000_000) * 1000) / 1000
}

/** M 输入框：以 M 为单位的数字 → token */
export function fromM(value: number): number {
  return Math.round(value * 1_000_000)
}
