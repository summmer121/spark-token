import { useQuery } from '@tanstack/react-query'
import { createContext, useContext } from 'react'
import { useTranslation } from 'react-i18next'

import { fetchTokenPlanStatus, type PlanStatus } from '@/features/plans/api'
import { formatM } from '@/features/plans/format'
import { formatQuotaWithCurrency } from '@/lib/currency'

function compact(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  return String(value)
}

export const TokenBillingStatusContext = createContext<
  Record<string, PlanStatus>
>({})

/** 列表级一次性拉取所有密钥的计费状态，避免逐行轮询导致接口限流。 */
export function useTokenBillingStatuses(ids: number[]) {
  const sortedIds = [...new Set(ids)].sort((a, b) => a - b)
  return useQuery({
    queryKey: ['token-plan-status', 'batch', sortedIds.join(',')],
    enabled: sortedIds.length > 0,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
    queryFn: () => fetchTokenPlanStatus(sortedIds),
    staleTime: 0,
    retry: false,
    meta: { errorToast: false },
  })
}

/** 令牌列表里的计费模式列：套餐窗口 / 一次性 Token 包 / 钱包余额 */
export function ApiKeyPlanCell(props: { tokenId: number }) {
  const { t } = useTranslation()
  const statuses = useContext(TokenBillingStatusContext)
  const status = statuses?.[String(props.tokenId)]
  if (!status) {
    return <span className='text-muted-foreground text-xs'>—</span>
  }

  const mode = status.billing_mode ?? 'plan'

  if (mode === 'token_pack') {
    const total = Number(status.token_pack_total ?? 0)
    const used = Number(status.token_pack_used ?? 0)
    const ratio = total > 0 ? Math.min(1, used / total) : 1
    const cacheRatio = Number(status.token_pack_cache_ratio ?? 1)
    const remaining = Math.max(0, total - used)
    const tooltip = [
      '用户级一次性 Token 包（用户名下所有密钥共享）',
      `已用 ${compact(used)} / ${compact(total)}`,
      `剩余 ${compact(remaining)}`,
      `缓存按 ${Math.round(cacheRatio * 100)}% 计入`,
    ].join('\n')
    return (
      <div className='min-w-0 space-y-1' title={tooltip}>
        <div className='flex items-center gap-1.5'>
          <span className='truncate text-xs font-medium'>一次性 Token 包</span>
          {status.blocked && (
            <span className='text-destructive text-[10px] font-medium'>
              {t('Exhausted')}
            </span>
          )}
        </div>
        <div className='bg-muted h-1.5 w-24 overflow-hidden rounded-full'>
          <div
            className={`h-full rounded-full ${
              ratio >= 0.9 ? 'bg-destructive' : ratio >= 0.7 ? 'bg-amber-500' : 'bg-primary'
            }`}
            style={{ width: `${total > 0 ? Math.max(2, ratio * 100) : 100}%` }}
          />
        </div>
        <div className='text-muted-foreground text-[10px] tabular-nums'>
          {formatM(used)}/{formatM(total)}
        </div>
      </div>
    )
  }

  if (mode === 'wallet') {
    const balance = Number(status.wallet_balance ?? 0)
    const usd = Number(status.wallet_balance_usd ?? 0)
    const tooltip = [
      '用户级钱包余额（用户名下所有密钥共享）',
      `当前余额 ${formatQuotaWithCurrency(balance)}`,
      `约 $${usd.toFixed(4)}`,
      '按模型输入/输出/缓存价格实时扣减',
    ].join('\n')
    return (
      <div className='min-w-0 space-y-1' title={tooltip}>
        <div className='flex items-center gap-1.5'>
          <span className='truncate text-xs font-medium'>钱包余额</span>
          {status.blocked && (
            <span className='text-destructive text-[10px] font-medium'>
              {t('Insufficient balance')}
            </span>
          )}
        </div>
        <div
          className={`text-[11px] font-medium tabular-nums ${
            balance <= 0 ? 'text-destructive' : ''
          }`}
        >
          {formatQuotaWithCurrency(balance)}
        </div>
      </div>
    )
  }

  if (status.billing_type === 'wallet') {
    const used = Number(status.wallet_used ?? 0)
    const limit = Number(status.wallet_quota ?? 0)
    const ratio = limit > 0 ? Math.min(1, used / limit) : 0
    const tooltip = [
      status.plan_title || '钱包余额套餐',
      `已用 $${(used / 500000).toFixed(2)} / 额度 $${(limit / 500000).toFixed(2)}`,
      '套餐按钱包余额额度计费',
    ].join('\n')
    return (
      <div className='min-w-0 space-y-1' title={tooltip}>
        <div className='flex items-center gap-1.5'>
          <span className='truncate text-xs font-medium'>
            {status.plan_title || '钱包余额套餐'}
          </span>
          {status.blocked && (
            <span className='text-destructive text-[10px] font-medium'>
              {t('Exhausted')}
            </span>
          )}
        </div>
        <div className='bg-muted h-1.5 w-24 overflow-hidden rounded-full'>
          <div
            className={`h-full rounded-full ${
              ratio >= 0.9 ? 'bg-destructive' : ratio >= 0.7 ? 'bg-amber-500' : 'bg-primary'
            }`}
            style={{ width: `${limit > 0 ? Math.max(2, ratio * 100) : 100}%` }}
          />
        </div>
        <div className='text-muted-foreground text-[10px] tabular-nums'>
          ${(used / 500000).toFixed(2)}/${(limit / 500000).toFixed(2)}
        </div>
      </div>
    )
  }

  const limited = (status.windows ?? []).filter((window) => window.limit > 0)
  // 默认展示 5 小时窗口（最直观），若 5h 不限则回退到最紧张的那个
  const focus =
    limited.find((window) => window.kind === '5h') ??
    limited.sort((a, b) => b.used / b.limit - a.used / a.limit)[0]
  const ratio = focus ? Math.min(1, focus.used / focus.limit) : 0

  const tooltip = (status.windows ?? [])
    .map((window) => {
      if (!window.limit) return `${window.kind}: 不限`
      const start = window.start_at
        ? new Date(window.start_at * 1000).toLocaleString('zh-CN', {
            month: 'numeric',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })
        : ''
      const end = window.end_at
        ? new Date(window.end_at * 1000).toLocaleString('zh-CN', {
            month: 'numeric',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })
        : ''
      return `${window.kind}: ${compact(window.used)} / ${compact(window.limit)}${
        start ? `（${start} → ${end}）` : ''
      }`
    })
    .join('\n')

  if (!status.plan_title) {
    return (
      <div className='min-w-0 space-y-1' title='当前为套餐模式，但未分配生效套餐'>
        <div className='flex items-center gap-1.5'>
          <span className='truncate text-xs font-medium'>套餐窗口</span>
        </div>
        <div className='text-muted-foreground text-[10px]'>未分配套餐</div>
      </div>
    )
  }

  return (
    <div className='min-w-0 space-y-1' title={tooltip}>
      <div className='flex items-center gap-1.5'>
        <span className='truncate text-xs font-medium'>{status.plan_title}</span>
        {status.blocked && (
          <span className='text-destructive text-[10px] font-medium'>
            {t('Exhausted')}
          </span>
        )}
      </div>
      {focus && (
        <>
          <div className='bg-muted h-1.5 w-24 overflow-hidden rounded-full'>
            <div
              className={`h-full rounded-full ${
                ratio >= 0.9 ? 'bg-destructive' : ratio >= 0.7 ? 'bg-amber-500' : 'bg-primary'
              }`}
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
