import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'
import { formatChartTime } from '@/lib/time'

import { ComboUsageChart, type ComboSeriesLine } from './combo-usage-chart'

type TrendPoint = {
  bucket_ts: number
  model_name: string
  avg_latency_ms: number
  avg_ttft_ms: number
  avg_tps: number
  request_count: number
}

type TrendMetric = 'latency' | 'ttft' | 'tps'

interface ModelPerformanceTrendProps {
  startTimestamp: number
  endTimestamp?: number
  modelName?: string
  selectedUser?: string | null
}

/** 延迟与吞吐趋势：按模型展示平均延迟 / 首字延迟 / 吞吐。 */
export function ModelPerformanceTrend({
  startTimestamp,
  endTimestamp = 0,
  modelName,
  selectedUser,
}: ModelPerformanceTrendProps) {
  const { t } = useTranslation()
  const [metric, setMetric] = useState<TrendMetric>('latency')
  const { data, isLoading } = useQuery({
    queryKey: ['dashboard', 'latency-trend', startTimestamp, endTimestamp, modelName ?? ''],
    queryFn: async () => {
      const res = await api.get<{ success: boolean; data?: TrendPoint[] }>(
        '/api/data/latency-trend',
        { params: { start_timestamp: startTimestamp || 0, end_timestamp: endTimestamp || 0, model_name: modelName ?? '' } }
      )
      requireServerSuccess(res.data)
      return res.data.data ?? []
    },
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  })

  const lines = useMemo(() => {
    const allRows = data ?? []
    const rows = modelName
      ? allRows.filter((row) => row.model_name === modelName)
      : allRows
    const byModel = new Map<string, number>()
    for (const row of rows) {
      byModel.set(
        row.model_name,
        (byModel.get(row.model_name) ?? 0) + Number(row.request_count ?? 0)
      )
    }
    const topModels = modelName
      ? [modelName]
      : [...byModel.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 6)
          .map(([name]) => name)
    const allowed = new Set(topModels)
    const inSeconds = metric === 'latency' || metric === 'ttft'
    const valueOf = (row: TrendPoint) =>
      metric === 'latency'
        ? row.avg_latency_ms
        : metric === 'ttft'
          ? row.avg_ttft_ms
          : row.avg_tps
    const points: ComboSeriesLine[] = []
    for (const row of rows) {
      if (!allowed.has(row.model_name) || row.request_count <= 0) continue
      const value = valueOf(row) / (inSeconds ? 1000 : 1)
      points.push({
        x: formatChartTime(Number(row.bucket_ts), 'hour'),
        series: row.model_name,
        value: Number(value.toFixed(3)),
      })
    }
    return points
  }, [data, metric, modelName])

  const inSeconds = metric === 'latency' || metric === 'ttft'
  const metricLabel =
    metric === 'latency'
      ? t('Average latency') + ' (s)'
      : metric === 'ttft'
        ? t('TTFT') + ' (s)'
        : t('Throughput') + ' (t/s)'
  const formatValue = (value: number) =>
    inSeconds ? `${value.toFixed(2)} s` : `${value.toFixed(1)} t/s`

  return (
    <ComboUsageChart
      title={t('Latency & throughput trend')}
      subtitle={
        selectedUser
          ? `${selectedUser} · ${t('Model-level aggregate (all users)')}`
          : modelName || t('By model')
      }
      lines={lines}
      bars={[]}
      line={[]}
      barLabel={metricLabel}
      loading={isLoading}
      height={260}
      valueFormatter={formatValue}
      actions={
        <div className='border-border flex overflow-hidden rounded-md border text-[11px]'>
          {(
            [
              ['latency', t('Latency')],
              ['ttft', 'TTFT'],
              ['tps', t('Throughput')],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type='button'
              onClick={() => setMetric(key)}
              className={`px-2 py-1 transition-colors ${
                metric === key
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-muted'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      }
    />
  )
}
