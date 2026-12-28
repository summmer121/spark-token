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
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Skeleton } from '@/components/ui/skeleton'
import { api } from '@/lib/api'
import { useChartFadeKey } from '../../hooks/use-chart-motion'
import { requireServerSuccess } from '@/lib/server-error-message'

export type ContextBucket = {
  label: string
  min: number
  max: number
  count: number
  tokens: number
}

interface ContextDistributionProps {
  startTimestamp: number
  endTimestamp?: number
  modelName?: string
  selectedUser?: string | null
}

const PIE_COLORS = [
  '#4E79A7',
  '#F28E2B',
  '#E15759',
  '#76B7B2',
  '#59A14F',
  '#EDC948',
  '#B07AA1',
  '#FF9DA7',
]

function arcPath(
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number
) {
  const x1 = cx + r * Math.cos(startAngle)
  const y1 = cy + r * Math.sin(startAngle)
  const x2 = cx + r * Math.cos(endAngle)
  const y2 = cy + r * Math.sin(endAngle)
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0
  return `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`
}

/** 输入上下文长度分布：按 prompt_tokens 分档的调用次数占比，扇形图展示。 */
export function ContextDistribution({
  startTimestamp,
  endTimestamp = 0,
  modelName,
  selectedUser,
}: ContextDistributionProps) {
  const { t } = useTranslation()
  const [hovered, setHovered] = useState<number | null>(null)
  const { data, isLoading } = useQuery({
    queryKey: ['dashboard', 'context-distribution', startTimestamp, endTimestamp, modelName ?? '', selectedUser ?? ''],
    queryFn: async () => {
      const res = await api.get<{ success: boolean; data?: ContextBucket[] }>(
        '/api/data/context-distribution',
        {
          params: {
            start_timestamp: startTimestamp || 0,
            end_timestamp: endTimestamp || 0,
            model_name: modelName ?? '',
            username: selectedUser ?? '',
          },
        }
      )
      requireServerSuccess(res.data)
      return res.data.data ?? []
    },
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  })

  const buckets = useMemo(() => data ?? [], [data])
  // 图例保持原始分档顺序；扇形单独按调用次数从小到大排列
  const originalSlices = useMemo(() => {
    return buckets
      .map((bucket, index) => ({
        ...bucket,
        color: PIE_COLORS[index % PIE_COLORS.length],
      }))
      .filter((bucket) => bucket.count > 0)
  }, [buckets])
  const slices = useMemo(
    () => [...originalSlices].sort((a, b) => a.count - b.count),
    [originalSlices]
  )
  const total = slices.reduce((sum, bucket) => sum + bucket.count, 0)
  const topLabel =
    slices.length > 0
      ? slices.reduce((best, item) => (item.count > best.count ? item : best)).label
      : ''

  const sliceSignature = useMemo(
    () => originalSlices.map((bucket) => `${bucket.label}:${bucket.count}`).join('|'),
    [originalSlices]
  )
  const fadeKey = useChartFadeKey(sliceSignature)

  const topLabels = new Set(
    [...slices]
      .sort((a, b) => b.count - a.count)
      .slice(0, 3)
      .map((bucket) => bucket.label)
  )

  const pieSlices = useMemo(() => {
    let angle = -Math.PI / 2
    return slices.map((bucket) => {
      const ratio = total > 0 ? bucket.count / total : 0
      const start = angle
      const end = angle + ratio * Math.PI * 2
      angle = end
      const mid = (start + end) / 2
      return {
        ...bucket,
        start,
        end,
        ratio,
        dirX: Math.cos(mid),
        dirY: Math.sin(mid),
      }
    })
  }, [slices, total])

  return (
    <div className='flex h-full flex-col rounded-lg border p-4'>
      <div className='mb-3 flex flex-wrap items-baseline justify-between gap-2'>
        <div>
          <h3 className='text-sm font-semibold'>
            {t('Context length distribution')}
          </h3>
          <p className='text-muted-foreground text-xs'>
            {selectedUser
              ? `${selectedUser} · ${t('By input tokens per request')}`
              : t('By input tokens per request')}
          </p>
        </div>
        <span className='text-foreground text-xs font-semibold'>
          {t('Calls')} · {total.toLocaleString()}
        </span>
      </div>

      {isLoading && !data ? (
        <Skeleton className='h-[320px] w-full' />
      ) : slices.length === 0 ? (
        <div className='text-muted-foreground flex flex-1 items-center justify-center py-10 text-sm'>
          {t('No data')}
        </div>
      ) : (
        <div
          key={fadeKey}
          className='dashboard-chart-fade grid flex-1 grid-cols-1 items-center gap-3 sm:grid-cols-[170px_minmax(0,1fr)]'
        >
          <div className='relative mx-auto h-[170px] w-[170px]'>
            <svg
              width={170}
              height={170}
              viewBox='0 0 220 220'
              role='img'
              aria-label={t('Context length distribution')}
              className='block h-full w-full overflow-visible'
            >
              {pieSlices.length === 1 ? (
                <circle
                  cx='110'
                  cy='110'
                  r='95'
                  fill={pieSlices[0].color}
                  opacity={hovered === null || hovered === 0 ? 1 : 0.4}
                  className='cursor-pointer transition-all duration-200'
                  style={{
                    transform:
                      hovered === 0 ? 'translate(0px, -10px)' : undefined,
                    filter:
                      hovered === 0
                        ? 'drop-shadow(0 5px 8px rgba(0,0,0,0.35))'
                        : undefined,
                  }}
                  onMouseEnter={() => setHovered(0)}
                  onMouseLeave={() => setHovered(null)}
                >
                  <title>
                    {`${pieSlices[0].label}: ${pieSlices[0].count.toLocaleString()} (${(pieSlices[0].ratio * 100).toFixed(1)}%)`}
                  </title>
                </circle>
              ) : (
                pieSlices.map((slice, index) => {
                  const isHovered = hovered === index
                  const offset = isHovered ? 10 : 0
                  return (
                    <path
                      key={slice.label}
                      d={arcPath(110, 110, 95, slice.start, slice.end)}
                      fill={slice.color}
                      stroke='var(--background)'
                      strokeWidth={1.5}
                      opacity={hovered === null || isHovered ? 1 : 0.4}
                      className='cursor-pointer transition-all duration-200'
                      style={{
                        transform: isHovered
                          ? `translate(${(slice.dirX * offset).toFixed(2)}px, ${(slice.dirY * offset).toFixed(2)}px)`
                          : undefined,
                        filter: isHovered
                          ? 'drop-shadow(0 5px 8px rgba(0,0,0,0.35))'
                          : undefined,
                      }}
                      onMouseEnter={() => setHovered(index)}
                      onMouseLeave={() => setHovered(null)}
                    >
                      <title>
                        {`${slice.label}: ${slice.count.toLocaleString()} (${(slice.ratio * 100).toFixed(1)}%)`}
                      </title>
                    </path>
                  )
                })
              )}
            </svg>
          </div>

          <div className='min-w-0 space-y-1.5'>
            {originalSlices.map((slice) => {
              const pieIndex = pieSlices.findIndex(
                (item) => item.label === slice.label
              )
              const ratio = total > 0 ? slice.count / total : 0
              return (
                <div
                  key={slice.label}
                  className={`flex items-center justify-between gap-2 rounded px-1.5 py-0.5 text-[11px] will-change-transform transition-all duration-200 ${
                    hovered === pieIndex
                      ? 'bg-primary/10 translate-x-1.5 shadow-[0_2px_8px_rgba(0,0,0,0.18)]'
                      : topLabels.has(slice.label)
                        ? slice.label === topLabel
                          ? 'bg-primary/15'
                          : 'bg-primary/10'
                        : ''
                  } ${slice.label === topLabel ? 'text-foreground font-semibold' : ''}`}
                  onMouseEnter={() => setHovered(pieIndex)}
                  onMouseLeave={() => setHovered(null)}
                >
                  <span className='flex min-w-0 items-center gap-1.5'>
                    <span
                      className='inline-block size-2.5 shrink-0 rounded-sm'
                      style={{ background: slice.color }}
                    />
                    <span className='truncate'>{slice.label}</span>
                  </span>
                  <span className='text-muted-foreground shrink-0 tabular-nums'>
                    {slice.count.toLocaleString()} (
                    {(ratio * 100).toFixed(1)}%)
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
