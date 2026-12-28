import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Skeleton } from '@/components/ui/skeleton'
import { useChartFadeKey } from '../../hooks/use-chart-motion'

import type { ModelMetric, QuotaDataItem } from '../../types'

const COLORS = [
  '#4E79A7',
  '#F28E2B',
  '#E15759',
  '#76B7B2',
  '#59A14F',
  '#EDC948',
  '#B07AA1',
  '#FF9DA7',
  '#9C755F',
  '#86BCB6',
  '#D37295',
  '#BAB0AC',
]

function compact(value: number): string {
  const abs = Math.abs(value)
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`
  if (abs >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(abs >= 10_000_000 ? 1 : 2)}M`
  }
  if (abs >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  if (abs > 0 && abs < 1) return abs.toFixed(3)
  return String(Math.round(value))
}

function donutSlice(
  cx: number,
  cy: number,
  outer: number,
  inner: number,
  start: number,
  end: number
) {
  const x1 = cx + outer * Math.cos(start)
  const y1 = cy + outer * Math.sin(start)
  const x2 = cx + outer * Math.cos(end)
  const y2 = cy + outer * Math.sin(end)
  const x3 = cx + inner * Math.cos(end)
  const y3 = cy + inner * Math.sin(end)
  const x4 = cx + inner * Math.cos(start)
  const y4 = cy + inner * Math.sin(start)
  const large = end - start > Math.PI ? 1 : 0
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${outer} ${outer} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} L ${x3.toFixed(2)} ${y3.toFixed(2)} A ${inner} ${inner} 0 ${large} 0 ${x4.toFixed(2)} ${y4.toFixed(2)} Z`
}

interface ModelShareDonutProps {
  data: QuotaDataItem[]
  metric: ModelMetric
  loading?: boolean
  selectedModel?: string | null
  onSelectModel?: (model: string) => void
}

/** 按实际模型的消耗占比环形图；数据直接复用看板的 quota_data 汇总。 */
export function ModelShareDonut({
  data,
  metric,
  loading = false,
  selectedModel,
  onSelectModel,
}: ModelShareDonutProps) {
  const { t } = useTranslation()
  const [hovered, setHovered] = useState<number | null>(null)

  const { slices, total } = useMemo(() => {
    const map = new Map<string, number>()
    for (const row of data) {
      const model = row.model_name || 'unknown'
      const value =
        metric === 'tokens'
          ? Number(row.token_used ?? 0)
          : metric === 'quota'
            ? Number(row.quota ?? 0)
            : Number(row.count ?? 0)
      if (value <= 0) continue
      map.set(model, (map.get(model) ?? 0) + value)
    }
    const ranked = [...map.entries()].sort((a, b) => b[1] - a[1])
    const sum = ranked.reduce((acc, [, v]) => acc + v, 0)
    let angle = -Math.PI / 2
    const items = ranked.map(([name, value], index) => {
      const ratio = sum > 0 ? value / sum : 0
      const start = angle
      const end = angle + ratio * Math.PI * 2
      angle = end
      return {
        name,
        value,
        ratio,
        start,
        end,
        color: COLORS[index % COLORS.length],
      }
    })
    return { slices: items, total: sum }
  }, [data, metric])

  const selectedIndex = selectedModel
    ? slices.findIndex((slice) => slice.name === selectedModel)
    : -1
  const candidateIndex =
    hovered !== null ? hovered : selectedIndex >= 0 ? selectedIndex : null
  const activeIndex =
    candidateIndex !== null && candidateIndex < slices.length
      ? candidateIndex
      : null
  const sliceSignature = useMemo(
    () => slices.map((slice) => `${slice.name}:${Math.round(slice.value * 1000)}`).join('|'),
    [slices]
  )
  const fadeKey = useChartFadeKey(sliceSignature)

  const metricLabel =
    metric === 'tokens'
      ? t('Tokens')
      : metric === 'quota'
        ? t('Cost')
        : t('Requests')

  return (
    <div className='flex h-full flex-col rounded-lg border p-4'>
      <div className='mb-3 flex flex-wrap items-baseline justify-between gap-2'>
        <div>
          <h3 className='text-sm font-semibold'>{t('Model usage share')}</h3>
          <p className='text-muted-foreground text-xs'>
            {t('By actual model')} · {metricLabel}
          </p>
        </div>
        <span className='text-muted-foreground text-xs tabular-nums'>
          {compact(total)}
        </span>
      </div>

      {loading && slices.length === 0 ? (
        <Skeleton className='h-[230px] w-full' />
      ) : slices.length === 0 ? (
        <div className='text-muted-foreground flex flex-1 items-center justify-center py-10 text-sm'>
          {t('No data')}
        </div>
      ) : (
        <div
          key={fadeKey}
          className='dashboard-chart-fade grid flex-1 grid-cols-1 items-center gap-3 sm:grid-cols-[180px_minmax(0,1fr)]'
        >
          <div className='relative mx-auto h-[180px] w-[180px]'>
            <svg
              viewBox='0 0 200 200'
              role='img'
              aria-label={t('Model usage share')}
              className='block h-full w-full'
            >
              {slices.length === 1 ? (
                <circle
                  cx='100'
                  cy='100'
                  r='66'
                  fill='none'
                  stroke={slices[0].color}
                  strokeWidth={36}
                  className='cursor-pointer transition-opacity'
                  opacity={activeIndex === null || activeIndex === 0 ? 1 : 0.35}
                  onClick={() => onSelectModel?.(slices[0].name)}
                  onMouseEnter={() => setHovered(0)}
                  onMouseLeave={() => setHovered(null)}
                />
              ) : (
                slices.map((slice, index) => (
                  <path
                    key={slice.name}
                    d={donutSlice(100, 100, 84, 50, slice.start, slice.end)}
                    fill={slice.color}
                    stroke='var(--background)'
                    strokeWidth={1.5}
                    className='cursor-pointer transition-opacity'
                    opacity={activeIndex === null || activeIndex === index ? 1 : 0.35}
                    onClick={() => onSelectModel?.(slice.name)}
                    onMouseEnter={() => setHovered(index)}
                    onMouseLeave={() => setHovered(null)}
                  />
                ))
              )}
              <text
                x='100'
                y='96'
                textAnchor='middle'
                style={{
                  fontSize: 16,
                  fontWeight: 700,
                  fill: 'var(--foreground)',
                }}
              >
                {compact(activeIndex !== null ? slices[activeIndex].value : total)}
              </text>
              <text
                x='100'
                y='114'
                textAnchor='middle'
                style={{ fontSize: 10, fill: 'var(--muted-foreground)' }}
              >
                {activeIndex !== null ? slices[activeIndex].name : metricLabel}
              </text>
            </svg>
          </div>

          <div className='max-h-[220px] min-w-0 space-y-1.5 overflow-auto pr-1'>
            {slices.map((slice, index) => (
              <div
                key={slice.name}
                role={onSelectModel ? 'button' : undefined}
                tabIndex={onSelectModel ? 0 : undefined}
                className={`flex items-center justify-between gap-2 rounded px-1.5 py-0.5 text-[11px] transition-colors ${
                  onSelectModel ? 'hover:bg-muted/60 cursor-pointer' : ''
                } ${activeIndex === index ? 'bg-muted' : ''} ${
                  selectedModel === slice.name ? 'ring-primary/40 ring-1' : ''
                }`}
                onClick={() => onSelectModel?.(slice.name)}
                onKeyDown={(event) => {
                  if (onSelectModel && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault()
                    onSelectModel(slice.name)
                  }
                }}
                onMouseEnter={() => setHovered(index)}
                onMouseLeave={() => setHovered(null)}
              >
                <span className='flex min-w-0 items-center gap-1.5'>
                  <span
                    className='inline-block size-2.5 shrink-0 rounded-sm'
                    style={{ background: slice.color }}
                  />
                  <span className='truncate font-mono' title={slice.name}>
                    {slice.name}
                  </span>
                </span>
                <span className='text-muted-foreground shrink-0 tabular-nums'>
                  {compact(slice.value)} · {(slice.ratio * 100).toFixed(1)}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
