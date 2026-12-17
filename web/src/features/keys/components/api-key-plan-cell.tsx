import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { fetchTokenPlanStatus } from '@/features/plans/api'

function compact(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1_000) return `${(value / 1_000_000).toFixed(3)}M`
  return String(value)
}

/** 令牌列表里的套餐列：套餐名 + 最紧张的那个窗口用量 */
export function ApiKeyPlanCell(props: { tokenId: number }) {
  const { t } = useTranslation()
  const { data } = useQuery({
    queryKey: ['token-plan-status', props.tokenId],
    refetchInterval: 5_000,
    refetchOnWindowFocus: true,
    queryFn: () => fetchTokenPlanStatus([props.tokenId]),
    staleTime: 0,
  })
  const status = data?.[String(props.tokenId)]
  if (!status) {
    return <span className='text-muted-foreground text-xs'>—</span>
  }

  const limited = status.windows.filter((window) => window.limit > 0)
  // 默认展示 5 小时窗口（最直观），若 5h 不限则回退到最紧张的那个
  const focus =
    limited.find((window) => window.kind === '5h') ??
    limited.sort((a, b) => b.used / b.limit - a.used / a.limit)[0]
  const ratio = focus ? Math.min(1, focus.used / focus.limit) : 0

  const tooltip = status.windows
    .map((window) => {
      if (!window.limit) return `${window.kind}: 不限`
      const start = window.start_at
        ? new Date(window.start_at * 1000).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
        : ''
      const end = window.end_at
        ? new Date(window.end_at * 1000).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
        : ''
      return `${window.kind}: ${compact(window.used)} / ${compact(window.limit)}${start ? `（${start} → ${end}）` : ''}`
    })
    .join('\n')

  return (
    <div className='min-w-0 space-y-1' title={tooltip}>
      <div className='flex items-center gap-1.5'>
        <span className='truncate text-xs font-medium'>{status.plan_title}</span>
        {status.blocked && (
          <span className='text-destructive text-[10px] font-medium'>{t('Exhausted')}</span>
        )}
      </div>
      {focus && (
        <>
          <div className='bg-muted h-1.5 w-24 overflow-hidden rounded-full'>
            <div
              className={`h-full rounded-full ${ratio >= 0.9 ? 'bg-destructive' : ratio >= 0.7 ? 'bg-amber-500' : 'bg-primary'}`}
              style={{ width: `${Math.max(2, ratio * 100)}%` }}
            />
          </div>
          <div className='text-muted-foreground text-[10px] tabular-nums'>
            {focus.kind} {compact(focus.used)}/{compact(focus.limit)}
          </div>
        </>
      )}
    </div>
  )
}
