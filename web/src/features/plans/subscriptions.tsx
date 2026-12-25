import { useQuery, useQueryClient } from '@tanstack/react-query'
import { RefreshCw, XCircle } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { HeaderFilterInput } from '@/components/data-table'
import { api } from '@/lib/api'
import { ColumnResizer, useColumnResize } from '@/hooks/use-column-resize'

import { formatM } from './format'
import { useSystemConfigStore } from '@/stores/system-config-store'

type Window = { kind: string; used: number; limit: number; start_at?: number; end_at?: number; grace?: boolean }
type Row = {
  id: number
  user_id: number
  user_name: string
  plan_title: string
  status: number
  start_at: number
  end_at: number
  note: string
  blocked: boolean
  windows: Window[]
  billing_type?: 'token' | 'wallet'
  wallet_quota?: number
  wallet_used?: number
}

const STATUS_FILTERS = [
  { value: '', label: '全部' },
  { value: '1', label: '生效中' },
  { value: '2', label: '已过期' },
  { value: '0', label: '已撤销' },
]

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** 该用户自己的周期区间文本 */
function formatRange(start: number, end: number, kind: string): string {
  const s = new Date(start * 1000)
  const e = new Date(end * 1000)
  const hm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
  const md = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}`
  if (kind === '5h') return `${hm(s)} - ${hm(e)}`
  if (kind === '1d') return `${md(s)} ${hm(s)} - ${md(e)} ${hm(e)}`
  return `${md(s)} - ${md(e)}`
}

function formatDate(unix: number): string {
  if (!unix) return '永久'
  return new Date(unix * 1000).toLocaleDateString('zh-CN')
}

export function SubscriptionsContent() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const columns = ['key', 'plan', 'status', 'w5h', 'w1d', 'w7d', 'w30d', 'wallet', 'start', 'expires', 'actions']
  const quotaPerUnit = useSystemConfigStore(
    (state) => state.config.currency?.quotaPerUnit || 500000
  )
  const { ColGroup, resizerProps, tableStyle } = useColumnResize('subscriptions', columns)
  // 默认只看生效中的订阅
  const [status, setStatus] = useState('1')
  const [keyword, setKeyword] = useState('')

  const { data: rows = [], isFetching } = useQuery({
    queryKey: ['subscription-details', status],
    refetchInterval: 60_000,
    queryFn: async () => {
      const res = await api.get<{ success: boolean; data?: Row[] }>(
        '/api/plan/subscriptions/detail',
        { params: status ? { status } : {} }
      )
      return res.data.data ?? []
    },
  })

  const filtered = keyword
    ? rows.filter(
        (row) =>
          row.user_name.toLowerCase().includes(keyword.toLowerCase()) ||
          row.plan_title.toLowerCase().includes(keyword.toLowerCase())
      )
    : rows

  const revoke = async (row: Row) => {
    try {
      await api.post('/api/plan/revoke', { id: row.id })
      toast.success(t('Revoked'))
      await queryClient.invalidateQueries({ queryKey: ['subscription-details'] })
      await queryClient.invalidateQueries({ queryKey: ['plan-quota-overview'] })
      await queryClient.invalidateQueries({ queryKey: ['billing-overview'] })
      await queryClient.invalidateQueries({ queryKey: ['token-plan-status'] })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const resetUsage = async (row: Row) => {
    try {
      await api.post('/api/plan/reset', { id: row.id })
      toast.success(t('Traffic reset'))
      await queryClient.invalidateQueries({ queryKey: ['subscription-details'] })
      await queryClient.invalidateQueries({ queryKey: ['plan-quota-overview'] })
      await queryClient.invalidateQueries({ queryKey: ['billing-overview'] })
      await queryClient.invalidateQueries({ queryKey: ['token-plan-status'] })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  return (
        <div className='space-y-3'>
          <div className='flex flex-wrap items-center gap-2'>
            <div className='bg-muted/70 inline-flex rounded-lg p-0.5'>
              {STATUS_FILTERS.map((item) => (
                <button
                  key={item.value}
                  type='button'
                  onClick={() => setStatus(item.value)}
                  className={`rounded-md px-3 py-1 text-xs transition ${
                    status === item.value
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <span className='text-muted-foreground text-xs'>
              {filtered.length} {t('records')}
            </span>
          </div>

          <div className='rounded-lg border'>
            <Table style={tableStyle}>
              <ColGroup />
              <TableHeader>
                <TableRow>
                  <TableHead className='relative'>
                    <HeaderFilterInput
                      label={t('User')}
                      value={keyword}
                      onChange={setKeyword}
                      placeholder={t('Filter by user name')}
                    />
                    <ColumnResizer {...resizerProps('key')} />
                  </TableHead>
                  <TableHead className='relative'>{t('Plan')}<ColumnResizer {...resizerProps('plan')} /></TableHead>
                  <TableHead className='relative'>{t('Status')}<ColumnResizer {...resizerProps('status')} /></TableHead>
                  <TableHead className='relative text-right'>5 小时<ColumnResizer {...resizerProps('w5h')} /></TableHead>
              <TableHead className='relative text-right'>1 天<ColumnResizer {...resizerProps('w1d')} /></TableHead>
              <TableHead className='relative text-right'>7 天<ColumnResizer {...resizerProps('w7d')} /></TableHead>
              <TableHead className='relative text-right'>30 天<ColumnResizer {...resizerProps('w30d')} /></TableHead>
                  <TableHead className='relative text-right'>{t('Wallet balance')}<ColumnResizer {...resizerProps('wallet')} /></TableHead>
                  <TableHead className='relative text-right'>{t('Start')}<ColumnResizer {...resizerProps('start')} /></TableHead>
                  <TableHead className='relative text-right'>{t('Expires')}<ColumnResizer {...resizerProps('expires')} /></TableHead>
                  <TableHead className='relative text-right'>{t('Actions')}<ColumnResizer {...resizerProps('actions')} /></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={11} className='text-muted-foreground py-8 text-center text-sm'>
                      {isFetching ? t('Loading') : t('No subscriptions')}
                    </TableCell>
                  </TableRow>
                ) : (
                  filtered.map((row) => {
                    const expired = row.status === 1 && row.end_at > 0 && row.end_at < Date.now() / 1000
                    const active = row.status === 1 && !expired
                    return (
                      <TableRow key={row.id}>
                        <TableCell className='font-medium'>
                          {row.user_name || `#${row.user_id}`}
                        </TableCell>
                        <TableCell>{row.plan_title}</TableCell>
                        <TableCell>
                          {expired ? (
                            <Badge variant='outline'>{t('Expired')}</Badge>
                          ) : active ? (
                            row.blocked ? (
                              <Badge variant='destructive'>{t('Exhausted')}</Badge>
                            ) : (
                              <Badge variant='secondary'>{t('Active')}</Badge>
                            )
                          ) : (
                            <Badge variant='outline'>{t('Revoked')}</Badge>
                          )}
                        </TableCell>
                        {['5h', '1d', '7d', '30d'].map((kind) => {
                          if (row.billing_type === 'wallet') {
                            return (
                              <TableCell key={kind} className='text-muted-foreground text-right text-xs'>
                                —
                              </TableCell>
                            )
                          }
                          const window = row.windows.find((item) => item.kind === kind)
                          if (!window || window.limit <= 0) {
                            return (
                              <TableCell key={kind} className='text-muted-foreground text-right text-xs'>
                                不限
                              </TableCell>
                            )
                          }
                          const ratio = Math.min(1, window.used / window.limit)
                          const range =
                            window.start_at && window.end_at
                              ? formatRange(window.start_at, window.end_at, kind)
                              : undefined
                          return (
                            <TableCell
                              key={kind}
                              title={range ? `本周期：${range}` : undefined}
                              className='text-right text-[11px] tabular-nums'
                            >
                              <div>
                                <span className={ratio >= 0.9 ? 'text-destructive font-medium' : ''}>
                                  {formatM(window.used)}
                                </span>
                                <span className='text-muted-foreground'> / {formatM(window.limit)}</span>
                              </div>
                              {range && (
                                <div className='text-muted-foreground mt-0.5 text-[9.5px] leading-tight'>
                                  {range}
                                </div>
                              )}
                            </TableCell>
                          )
                        })}
                        <TableCell className='text-right text-[11px] tabular-nums'>
                          {row.billing_type === 'wallet' ? (
                            <span>
                              <span
                                className={
                                  (row.wallet_used ?? 0) >= (row.wallet_quota ?? 0) &&
                                  (row.wallet_quota ?? 0) > 0
                                    ? 'text-destructive font-medium'
                                    : ''
                                }
                              >
                                ${((row.wallet_used ?? 0) / quotaPerUnit).toFixed(2)}
                              </span>
                              <span className='text-muted-foreground'>
                                {' '}
                                / ${((row.wallet_quota ?? 0) / quotaPerUnit).toFixed(2)}
                              </span>
                            </span>
                          ) : (
                            <span className='text-muted-foreground'>—</span>
                          )}
                        </TableCell>
                        <TableCell className='text-muted-foreground text-right text-xs tabular-nums'>
                          {formatDate(row.start_at)}
                        </TableCell>
                        <TableCell className='text-muted-foreground text-right text-xs tabular-nums'>
                          {formatDate(row.end_at)}
                        </TableCell>
                        <TableCell className='text-right'>
                          {active && (
                            <div className='flex items-center justify-end gap-1'>
                              <Button
                                size='sm'
                                variant='ghost'
                                className='h-7 gap-1 px-2 text-xs'
                                onClick={() => void resetUsage(row)}
                                title={t('Reset current cycle usage')}
                              >
                                <RefreshCw className='size-3.5' />
                                {t('Reset')}
                              </Button>
                              <Button
                                size='sm'
                                variant='ghost'
                                className='text-destructive h-7 gap-1 px-2 text-xs'
                                onClick={() => void revoke(row)}
                                title={t('Revoke subscription')}
                              >
                                <XCircle className='size-3.5' />
                                {t('Revoke')}
                              </Button>
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    )
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </div>
  )
}

/** 独立路由版本（保留深链兼容） */
export function SubscriptionsPage() {
  const { t } = useTranslation()
  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Subscription details')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <SubscriptionsContent />
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
