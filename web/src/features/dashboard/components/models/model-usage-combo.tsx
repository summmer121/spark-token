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
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import dayjs from '@/lib/dayjs'
import { formatChartTime, type TimeGranularity } from '@/lib/time'

import type { ModelMetric, QuotaDataItem } from '../../types'
import { ComboUsageChart, type ComboBar } from './combo-usage-chart'

interface ModelUsageComboProps {
  data: QuotaDataItem[]
  metric: ModelMetric
  granularity: TimeGranularity
  loading?: boolean
  selectedDayKey?: string | null
  onSelectDay?: (selection: { key: string; start: number; end: number }) => void
  selectedModel?: string | null
  onSelectModel?: (model: string) => void
}

/**
 * 模型维度：每天一根堆叠柱（按模型），折线是当天的调用次数。
 */
export function ModelUsageCombo({
  data,
  metric,
  granularity,
  loading = false,
  selectedDayKey,
  onSelectDay,
  selectedModel,
  onSelectModel,
}: ModelUsageComboProps) {
  const { t } = useTranslation()

  const { bars, line, ranges } = useMemo(() => {
    const barMap = new Map<string, ComboBar>()
    const lineMap = new Map<string, number>()
    const timeOrder = new Map<string, number>()
    const bucketStamps = new Map<string, { min: number; max: number }>()
    let sum = 0

    for (const row of data) {
      const ts = Number(row.created_at)
      const x = formatChartTime(ts, granularity)
      const model = row.model_name || 'unknown'
      const value =
        metric === 'tokens'
          ? Number(row.token_used ?? 0)
          : metric === 'quota'
            ? Number(row.quota ?? 0)
            : Number(row.count ?? 0)

      const key = `${x}\u0000${model}`
      const existing = barMap.get(key)
      if (existing) {
        existing.value += value
      } else {
        barMap.set(key, { x, series: model, value })
      }
      lineMap.set(x, (lineMap.get(x) ?? 0) + Number(row.count ?? 0))
      const existingOrder = timeOrder.get(x)
      if (existingOrder === undefined || ts < existingOrder) timeOrder.set(x, ts)
      const stamp = bucketStamps.get(x)
      if (stamp) {
        stamp.min = Math.min(stamp.min, ts)
        stamp.max = Math.max(stamp.max, ts)
      } else {
        bucketStamps.set(x, { min: ts, max: ts })
      }
      sum += value
    }

    // 按真实时间戳排序，避免后端返回顺序导致横轴乱序（跨年时不能按字符串排）
    const order = [...lineMap.keys()].sort(
      (a, b) => (timeOrder.get(a) ?? 0) - (timeOrder.get(b) ?? 0)
    )
    const orderIndex = new Map(order.map((x, i) => [x, i]))
    const bars = [...barMap.values()].sort(
      (a, b) => (orderIndex.get(a.x) ?? 0) - (orderIndex.get(b.x) ?? 0)
    )
    const line = order.map((x) => ({ x, value: lineMap.get(x) ?? 0 }))
    const ranges = new Map<string, { start: number; end: number }>()
    for (const x of order) {
      const raw = bucketStamps.get(x)?.min ?? timeOrder.get(x) ?? 0
      if (!raw) continue
      if (granularity === 'hour') {
        const start = Math.floor(raw / 3600) * 3600
        ranges.set(x, { start, end: start + 3599 })
      } else if (granularity === 'week') {
        const d = dayjs(raw * 1000)
        const start = d.subtract((d.day() + 6) % 7, 'day').startOf('day').unix()
        ranges.set(x, { start, end: start + 7 * 86400 - 1 })
      } else {
        const start = dayjs(raw * 1000).startOf('day').unix()
        ranges.set(x, { start, end: start + 86400 - 1 })
      }
    }
    return { bars, line, ranges }
  }, [data, metric, granularity])

  const barLabel =
    metric === 'tokens'
      ? t('Tokens')
      : metric === 'quota'
        ? t('Cost')
        : t('Requests')

  return (
    <ComboUsageChart
      title={t('Usage distribution')}
      subtitle={t('Bars: {{bar}} · Line: {{line}}', {
        bar: barLabel,
        line: t('Calls'),
      })}
      bars={bars}
      line={line}
      barLabel={barLabel}
      lineLabel={t('Calls')}
      loading={loading}
      height={320}
      selectedX={selectedDayKey}
      selectedSeries={selectedModel}
      onSeriesClick={onSelectModel}
      onSelectX={(x) => {
        const range = ranges.get(x)
        if (range) onSelectDay?.({ key: x, ...range })
      }}
    />
  )
}
