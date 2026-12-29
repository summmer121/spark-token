import { useEffect, useRef, useState } from 'react'

const DEFAULT_DURATION_MS = 180
// Large series snap instead of re-rendering the whole SVG every frame.
const MAX_TWEEN_POINTS = 16

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

/**
 * Returns an incrementing key whenever `signature` changes. Keying the chart
 * SVG with it restarts the light fade-in animation without remounting the
 * surrounding card or losing hover/measurement state.
 */
export function useChartFadeKey(signature: string): number {
  const [state, setState] = useState({ signature, key: 0 })
  useEffect(() => {
    setState((prev) =>
      prev.signature === signature ? prev : { signature, key: prev.key + 1 }
    )
  }, [signature])
  return state.key
}

/**
 * Tweens the numeric `value` of chart items over `duration` ms whenever
 * `signature` changes. Items present before keep their previous value as the
 * starting point; newly appearing items grow from zero.
 */
export function useTweenedSeries<T extends { value: number }>(
  target: T[],
  keyOf: (item: T) => string,
  signature: string,
  duration = DEFAULT_DURATION_MS
): T[] {
  const [display, setDisplay] = useState<T[]>(target)
  const displayRef = useRef<T[]>(target)
  const targetRef = useRef<T[]>(target)
  const keyOfRef = useRef(keyOf)
  targetRef.current = target
  keyOfRef.current = keyOf

  useEffect(() => {
    const nextTarget = targetRef.current
    const keyFn = keyOfRef.current
    const hadNoData = displayRef.current.length === 0 && nextTarget.length > 0
    const tooLarge =
      nextTarget.length > MAX_TWEEN_POINTS ||
      displayRef.current.length > MAX_TWEEN_POINTS
    if (prefersReducedMotion() || hadNoData || tooLarge) {
      displayRef.current = nextTarget
      setDisplay(nextTarget)
      return
    }
    const from = new Map<string, number>()
    for (const item of displayRef.current) {
      from.set(keyFn(item), item.value)
    }
    const startedAt = performance.now()
    let frame = 0
    const tick = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / duration)
      const eased = 1 - Math.pow(1 - progress, 3)
      const nextDisplay = nextTarget.map((item) => {
        const startValue = from.get(keyFn(item)) ?? 0
        return {
          ...item,
          value: startValue + (item.value - startValue) * eased,
        }
      })
      displayRef.current = nextDisplay
      setDisplay(nextDisplay)
      if (progress < 1) {
        frame = requestAnimationFrame(tick)
      }
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [signature, duration])

  return display
}

/**
 * Smoothly counts a numeric KPI towards `target` over `duration` ms.
 */
export function useAnimatedNumber(
  target: number,
  duration = DEFAULT_DURATION_MS
): number {
  const [value, setValue] = useState(0)
  const currentRef = useRef(0)

  useEffect(() => {
    if (!Number.isFinite(target)) {
      currentRef.current = 0
      setValue(0)
      return
    }
    if (prefersReducedMotion()) {
      currentRef.current = target
      setValue(target)
      return
    }
    const from = currentRef.current
    if (from === target) return
    const startedAt = performance.now()
    let frame = 0
    const tick = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / duration)
      const eased = 1 - Math.pow(1 - progress, 3)
      const next = from + (target - from) * eased
      currentRef.current = next
      setValue(next)
      if (progress < 1) {
        frame = requestAnimationFrame(tick)
      } else {
        currentRef.current = target
        setValue(target)
      }
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [target, duration])

  return value
}
