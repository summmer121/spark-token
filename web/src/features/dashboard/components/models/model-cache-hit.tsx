import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { Skeleton } from '@/components/ui/skeleton'

import type { QuotaDataItem } from '../../types'

function compact(value: number): string {
  const abs = Math.abs(value)
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`
  if (abs >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(abs >= 10_000_000 ? 1 : 2)}M`
  }
  if (abs >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  return String(Math.round(value))
}

interface ModelCacheHitProps {
  data: QuotaDataItem[]
  loading?: boolean
  selectedModel?: string | null
  onSelectModel?: (model: string) => void
}

/** 按实际模型的缓存命中率排行（缓存 Token / 总 Token）。 */
export function ModelCacheHit({
  data,
  loading = false,
  selectedModel,
  onSelectModel,
}: ModelCacheHitProps) {
  const { t } = useTranslation()
  const rows = useMemo(() => {
    const map = new Map<
      string,
      { tokens: number; cache: number; requests: number }
    >()
    for (const row of data) {
      const model = row.model_name || 'unknown'
      const current = map.get(model) ?? { tokens: 0, cache: 0, requests: 0 }
      current.tokens += Number(row.token_used ?? 0)
      current.cache += Number(row.cache_read_tokens ?? 0)
      current.requests += Number(row.count ?? 0)
      map.set(model, current)
    }
    return [...map.entries()]
      .map(([name, item]) => ({
        name,
        ...item,
        rate:
          item.tokens > 0 ? Math.min(100, (item.cache / item.tokens) * 100) : 0,
      }))
      .filter((item) => item.tokens > 0)
      .sort((a, b) => b.tokens - a.tokens)
  }, [data])

  return (
    <div className='flex h-full flex-col rounded-lg border p-4'>
      <div className='mb-3 flex flex-wrap items-baseline justify-between gap-2'>
        <div>
          <h3 className='text-sm font-semibold'>{t('Cache hit rate')}</h3>
          <p className='text-muted-foreground text-xs'>
            {t('Cached tokens / total tokens')}
          </p>
        </div>
        <span className='text-muted-foreground text-xs'>PCT</span>
      </div>

      {loading && rows.length === 0 ? (
        <Skeleton className='h-[230px] w-full' />
      ) : rows.length === 0 ? (
        <div className='text-muted-foreground flex flex-1 items-center justify-center py-10 text-sm'>
          {t('No data')}
        </div>
      ) : (
        <div className='min-h-0 flex-1 space-y-3 overflow-auto pr-1'>
          {rows.map((row) => {
            const width = Math.max(2, row.rate)
            return (
              <div
                key={row.name}
                role={onSelectModel ? 'button' : undefined}
                tabIndex={onSelectModel ? 0 : undefined}
                onClick={() => onSelectModel?.(row.name)}
                onKeyDown={(event) => {
                  if (onSelectModel && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault()
                    onSelectModel(row.name)
                  }
                }}
                className={`space-y-1 rounded-md px-1.5 py-1 transition-colors ${
                  onSelectModel ? 'hover:bg-muted/60 cursor-pointer' : ''
                } ${
                  selectedModel === row.name
                    ? 'bg-primary/10 ring-primary/40 ring-1'
                    : ''
                }`}
              >
                <div className='flex items-center justify-between gap-2 text-xs'>
                  <span
                    className='min-w-0 truncate font-mono text-[11px]'
                    title={row.name}
                  >
                    {row.name}
                  </span>
                  <span className='text-muted-foreground shrink-0 text-[11px] tabular-nums'>
                    {row.requests.toLocaleString()} {t('Calls')}
                  </span>
                </div>
                <div className='bg-muted flex h-2 overflow-hidden rounded-full'>
                  <div
                    className='h-full rounded-full bg-gradient-to-r from-sky-500 to-emerald-400 transition-[width] duration-200'
                    style={{ width: `${width}%` }}
                  />
                </div>
                <div className='text-muted-foreground flex items-center justify-between text-[10px] tabular-nums'>
                  <span>
                    {compact(row.cache)} / {compact(row.tokens)}
                  </span>
                  <span className='font-mono font-semibold text-foreground'>
                    {row.rate.toFixed(1)}%
                  </span>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
