import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useChartFadeKey, useTweenedSeries } from '../use-chart-motion'

const keyOf = (item: { x: string; value: number }) => item.x

describe('useTweenedSeries', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('snaps when there was no previous data', () => {
    const { result, rerender } = renderHook(
      ({ items }) => useTweenedSeries(items, keyOf, JSON.stringify(items)),
      { initialProps: { items: [] as { x: string; value: number }[] } }
    )
    rerender({ items: [{ x: 'a', value: 10 }] })
    expect(result.current).toEqual([{ x: 'a', value: 10 }])
  })

  it('tweens existing values from previous to target', () => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      const handle = window.setTimeout(() => cb(performance.now()), 0)
      return handle
    })
    const { result, rerender } = renderHook(
      ({ items }) => useTweenedSeries(items, keyOf, JSON.stringify(items)),
      { initialProps: { items: [{ x: 'a', value: 10 }] } }
    )
    rerender({ items: [{ x: 'a', value: 30 }] })
    const value = result.current[0]?.value ?? 0
    expect(value).toBeGreaterThanOrEqual(10)
    expect(value).toBeLessThanOrEqual(30)
  })
})

describe('useChartFadeKey', () => {
  it('increments only when the signature changes', () => {
    const { result, rerender } = renderHook(
      ({ signature }) => useChartFadeKey(signature),
      { initialProps: { signature: 'a' } }
    )
    expect(result.current).toBe(0)
    rerender({ signature: 'a' })
    expect(result.current).toBe(0)
    rerender({ signature: 'b' })
    expect(result.current).toBe(1)
  })
})
