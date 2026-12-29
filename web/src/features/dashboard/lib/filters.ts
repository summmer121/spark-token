/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import {
  DASHBOARD_CHART_PREFERENCES_STORAGE_KEY,
  DEFAULT_DASHBOARD_ANIMATION_DURATION_MS,
  DEFAULT_DASHBOARD_CHART_PREFERENCES,
  DEFAULT_TIME_GRANULARITY,
  MAX_DASHBOARD_ANIMATION_DURATION_MS,
  MIN_DASHBOARD_ANIMATION_DURATION_MS,
  EMPTY_DASHBOARD_FILTERS,
  TIME_GRANULARITY_STORAGE_KEY,
  TIME_RANGE_PRESETS,
  TIME_RANGE_BY_GRANULARITY,
} from '@/features/dashboard/constants'
import type {
  ConsumptionDistributionChartType,
  DashboardAnimationMode,
  DashboardChartPreferences,
  DashboardFilters,
  ModelAnalyticsChartTab,
} from '@/features/dashboard/types'
import { getRollingDateRange, type TimeGranularity } from '@/lib/time'

function isTimeGranularity(value: unknown): value is TimeGranularity {
  return value === 'hour' || value === 'day' || value === 'week'
}

function getLegacySavedGranularity(): TimeGranularity {
  if (typeof window === 'undefined') return DEFAULT_TIME_GRANULARITY
  const saved = localStorage.getItem(TIME_GRANULARITY_STORAGE_KEY)
  return isTimeGranularity(saved) ? saved : DEFAULT_TIME_GRANULARITY
}

function isConsumptionDistributionChartType(
  value: unknown
): value is ConsumptionDistributionChartType {
  return value === 'bar' || value === 'area'
}

function isModelAnalyticsChartTab(
  value: unknown
): value is ModelAnalyticsChartTab {
  return value === 'trend' || value === 'proportion' || value === 'top'
}

function isTimeRangePresetDays(value: unknown): value is number {
  return TIME_RANGE_PRESETS.some((preset) => preset.days === value)
}

function isAnimationMode(value: unknown): value is DashboardAnimationMode {
  return (
    value === 'off' ||
    value === 'subtle' ||
    value === 'standard' ||
    value === 'rich'
  )
}

function normalizeAnimationDuration(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_DASHBOARD_ANIMATION_DURATION_MS
  }
  return Math.min(
    MAX_DASHBOARD_ANIMATION_DURATION_MS,
    Math.max(MIN_DASHBOARD_ANIMATION_DURATION_MS, Math.round(value / 20) * 20)
  )
}

export function cleanFilters<T extends Record<string, unknown>>(
  filters: T
): Partial<T> {
  const cleaned: Partial<T> = {}
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === null) continue
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if (trimmed) cleaned[key as keyof T] = trimmed as T[keyof T]
      continue
    }
    cleaned[key as keyof T] = value as T[keyof T]
  }
  return cleaned
}

export function getSavedGranularity(
  override?: TimeGranularity
): TimeGranularity {
  if (override) return override
  return getSavedChartPreferences().defaultTimeGranularity
}

export function saveGranularity(granularity: TimeGranularity): void {
  if (typeof window === 'undefined') return
  saveChartPreferences({
    ...getSavedChartPreferences(),
    defaultTimeGranularity: granularity,
  })
  localStorage.setItem(TIME_GRANULARITY_STORAGE_KEY, granularity)
}

export function getSavedChartPreferences(): DashboardChartPreferences {
  if (typeof window === 'undefined') return DEFAULT_DASHBOARD_CHART_PREFERENCES

  const fallbackPreferences = {
    ...DEFAULT_DASHBOARD_CHART_PREFERENCES,
    defaultTimeGranularity: getLegacySavedGranularity(),
  }

  try {
    const raw = localStorage.getItem(DASHBOARD_CHART_PREFERENCES_STORAGE_KEY)
    if (!raw) return fallbackPreferences

    const parsed = JSON.parse(raw) as Partial<DashboardChartPreferences>
    return {
      consumptionDistributionChart: isConsumptionDistributionChartType(
        parsed.consumptionDistributionChart
      )
        ? parsed.consumptionDistributionChart
        : fallbackPreferences.consumptionDistributionChart,
      modelAnalyticsChart: isModelAnalyticsChartTab(parsed.modelAnalyticsChart)
        ? parsed.modelAnalyticsChart
        : fallbackPreferences.modelAnalyticsChart,
      defaultTimeRangeDays: isTimeRangePresetDays(parsed.defaultTimeRangeDays)
        ? parsed.defaultTimeRangeDays
        : fallbackPreferences.defaultTimeRangeDays,
      defaultTimeGranularity: isTimeGranularity(parsed.defaultTimeGranularity)
        ? parsed.defaultTimeGranularity
        : fallbackPreferences.defaultTimeGranularity,
      rangeMode:
        parsed.rangeMode === 'day' ||
        parsed.rangeMode === 'week' ||
        parsed.rangeMode === 'month' ||
        parsed.rangeMode === 'custom'
          ? parsed.rangeMode
          : undefined,
      customStart:
        typeof parsed.customStart === 'number' && parsed.customStart > 0
          ? parsed.customStart
          : undefined,
      customEnd:
        typeof parsed.customEnd === 'number' && parsed.customEnd > 0
          ? parsed.customEnd
          : undefined,
      animationMode: isAnimationMode(parsed.animationMode)
        ? parsed.animationMode
        : fallbackPreferences.animationMode,
      animationDurationMs: normalizeAnimationDuration(
        parsed.animationDurationMs ?? fallbackPreferences.animationDurationMs
      ),
    }
  } catch {
    return fallbackPreferences
  }
}

export function saveChartPreferences(
  preferences: DashboardChartPreferences
): void {
  if (typeof window === 'undefined') return
  localStorage.setItem(
    DASHBOARD_CHART_PREFERENCES_STORAGE_KEY,
    JSON.stringify(preferences)
  )
}

export function getDefaultDays(granularity?: TimeGranularity): number {
  if (!granularity) return getSavedChartPreferences().defaultTimeRangeDays
  return TIME_RANGE_BY_GRANULARITY[getSavedGranularity(granularity)]
}

/**
 * 日 / 周 / 月按自然边界算（今天 00:00、本周一 00:00、本月 1 号 00:00 到现在），
 * 自定义直接用存下来的起止时间，保证页面上显示的时间就是实际筛选的时间。
 */
export function resolvePreferenceRange(
  preferences: DashboardChartPreferences,
  now: Date = new Date()
): { start: Date; end: Date } {
  const mode = preferences.rangeMode
  if (!mode) {
    // 旧数据没有 rangeMode，沿用原来的滚动天数
    return getRollingDateRange(preferences.defaultTimeRangeDays || 1, now)
  }
  if (mode === 'custom') {
    const start = new Date((preferences.customStart ?? 0) * 1000)
    const end = new Date((preferences.customEnd ?? 0) * 1000)
    if (start.getTime() > 0 && end.getTime() > start.getTime()) {
      return { start, end }
    }
    return getRollingDateRange(1, now)
  }
  const end = new Date(now)
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  if (mode === 'week') {
    const weekday = (start.getDay() + 6) % 7 // 周一为一周起点
    start.setDate(start.getDate() - weekday)
  } else if (mode === 'month') {
    start.setDate(1)
  }
  return { start, end }
}

export function buildDefaultDashboardFilters(
  preferences: DashboardChartPreferences = getSavedChartPreferences()
): DashboardFilters {
  const range = resolvePreferenceRange(preferences)
  return {
    ...EMPTY_DASHBOARD_FILTERS,
    start_timestamp: range.start,
    end_timestamp: range.end,
    time_granularity: preferences.defaultTimeGranularity,
  }
}

export function buildQueryParams(
  timeRange: { start_timestamp: number; end_timestamp: number },
  filters?: { time_granularity?: TimeGranularity; username?: string }
): {
  start_timestamp: number
  end_timestamp: number
  default_time: string
  username?: string
} {
  return {
    ...timeRange,
    default_time: getSavedGranularity(filters?.time_granularity),
    ...(filters?.username && { username: filters.username }),
  }
}
