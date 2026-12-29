import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

import type { DashboardAnimationMode } from '@/features/dashboard/types'

const DEFAULT_DURATION_MS = 180
const MIN_DURATION_MS = 60

export type ChartMotionConfig = {
  mode: DashboardAnimationMode
  durationMs: number
}

export const DEFAULT_CHART_MOTION_CONFIG: ChartMotionConfig = {
  mode: 'standard',
  durationMs: DEFAULT_DURATION_MS,
}

let chartMotionConfig: ChartMotionConfig = DEFAULT_CHART_MOTION_CONFIG
const motionListeners = new Set<() => void>()

function subscribeMotion(listener: () => void) {
  motionListeners.add(listener)
  return () => {
    motionListeners.delete(listener)
  }
}

function getMotionSnapshot() {
  return chartMotionConfig
}

export function setChartMotionConfig(next: ChartMotionConfig) {
  if (
    chartMotionConfig.mode === next.mode &&
    chartMotionConfig.durationMs === next.durationMs
  ) {
    return
  }
  chartMotionConfig = { ...next }
  motionListeners.forEach((listener) => listener())
}

export function useChartMotionConfig(): ChartMotionConfig {
  return useSyncExternalStore(
    subscribeMotion,
    getMotionSnapshot,
    getMotionSnapshot
  )
}

function maxTweenPoints(mode: DashboardAnimationMode): number {
  if (mode === 'subtle') return 8
  if (mode === 'rich') return 32
  return 16
}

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
  const motion = useChartMotionConfig()
  const disabled = motion.mode === 'off' || motion.durationMs <= 0
  const [state, setState] = useState({ signature, key: 0 })
  useEffect(() => {
    if (disabled) return
    setState((prev) =>
      prev.signature === signature ? prev : { signature, key: prev.key + 1 }
    )
  }, [signature, disabled])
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
  duration?: number
): T[] {
  const motion = useChartMotionConfig()
  const resolvedDuration = duration ?? motion.durationMs
  const disabled = motion.mode === 'off' || resolvedDuration <= 0
  const limit = maxTweenPoints(motion.mode)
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
      nextTarget.length > limit || displayRef.current.length > limit
    if (prefersReducedMotion() || disabled || hadNoData || tooLarge) {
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
      const progress = Math.min(1, (now - startedAt) / resolvedDuration)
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
  }, [signature, resolvedDuration, disabled, limit])

  return display
}

/**
 * Smoothly counts a numeric KPI towards `target` over `duration` ms.
 */
export function useAnimatedNumber(
  target: number,
  duration?: number
): number {
  const motion = useChartMotionConfig()
  const resolvedDuration = duration ?? motion.durationMs
  const disabled = motion.mode === 'off' || resolvedDuration <= 0
  const [value, setValue] = useState(0)
  const currentRef = useRef(0)

  useEffect(() => {
    if (!Number.isFinite(target)) {
      currentRef.current = 0
      setValue(0)
      return
    }
    if (disabled || prefersReducedMotion()) {
      currentRef.current = target
      setValue(target)
      return
    }
    const from = currentRef.current
    if (from === target) return
    const safeDuration = Math.max(MIN_DURATION_MS, resolvedDuration)
    const startedAt = performance.now()
    let frame = 0
    const tick = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / safeDuration)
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
  }, [target, resolvedDuration, disabled])

  return value
}
