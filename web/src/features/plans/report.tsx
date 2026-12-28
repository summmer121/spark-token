import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { ArrowLeft, Download, RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from '@tanstack/react-router'

import { SectionPageLayout } from '@/components/layout'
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
import { Badge } from '@/components/ui/badge'
import { api } from '@/lib/api'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { requireServerSuccess } from '@/lib/server-error-message'

import { DualAxisChart, StackedDailyChart, TopRankChart, WindowHeatmap } from './charts'
import { formatM } from './format'

type ReportRow = {
  user_id: number
  user_name: string
  plan_id: number
  plan_title: string
  tokens: number
  requests: number
  blocked?: number
  last_at: number
}

type QuotaWindow = { kind: string; used: number; limit: number; start_at?: number; end_at?: number }
type QuotaOverviewRow = {
  subscription_id: number
  user_id: number
  user_name: string
  billing_type?: 'token' | 'wallet'
  wallet_quota?: number
  wallet_used?: number
  plan_title: string
  end_at: number
  blocked: boolean
  windows: QuotaWindow[]
}

type SubscriptionRow = {
  id: number
  user_id: number
  user_name: string
  billing_type?: 'token' | 'wallet'
  wallet_quota?: number
  wallet_used?: number
  plan_id: number
  plan_title: string
  status: number
  start_at: number
  end_at: number
  note: string
  blocked: boolean
  windows: QuotaWindow[]
}

type TokenPackRow = {
  token_id: number
  token_name: string
  total: number
  used: number
  remaining: number
  cache_ratio: number
  blocked: boolean
  enabled: boolean
}

type WalletRow = {
  token_id: number
  token_name: string
  balance: number
  balance_usd: number
  blocked: boolean
  enabled: boolean
}

type BillingOverviewData = {
  subscriptions: SubscriptionRow[]
  token_packs: TokenPackRow[]
  wallets: WalletRow[]
}

type ReportPayload = {
  totals: { tokens: number; requests: number; keys: number; blocked?: number }
  rows: ReportRow[]
  daily: Array<{ day: string; tokens: number; requests: number }>
  daily_by_key?: Array<{ day: string; user_id: number; user_name: string; tokens: number }>
}

const RANGES = [
  { days: 1, label: '1 天' },
  { days: 7, label: '7 天' },
  { days: 30, label: '30 天' },
]

function compact(value: number): string {
  const m = value / 1_000_000
  if (m >= 10) return `${m.toFixed(1)}M`
  if (m >= 1) return `${m.toFixed(2)}M`
  if (m >= 0.01) return `${m.toFixed(3)}M`
  return `${m.toFixed(4)}M`
}

function formatTime(unix: number): string {
  if (!unix) return '—'
  return new Date(unix * 1000).toLocaleString('zh-CN', { hour12: false })
}

function formatDate(unix: number): string {
  if (!unix) return '永久'
  return new Date(unix * 1000).toLocaleDateString('zh-CN')
}

const reportRoute = getRouteApi('/_authenticated/plans/report')

export function PlanUsageReportPage() {
  const { t } = useTranslation()
  const [days, setDays] = useState(7)
  const [planId, setPlanId] = useState(0)
  const reportSearch = reportRoute.useSearch()
  const [keyword, setKeyword] = useState(() => reportSearch.keyword ?? '')

  const range = useMemo(() => {
    const end = Math.floor(Date.now() / 1000)
    return { start: end - days * 86400, end }
  }, [days])

  const { data: plans = [] } = useQuery({
    queryKey: ['plans'],
    queryFn: async () => {
      const res = await api.get<{ success: boolean; data?: any[] }>('/api/plan/plans')
      requireServerSuccess(res.data)
      return res.data.data ?? []
    },
  })

  // 统一计费总览：套餐窗口 / 一次性 Token 包 / 钱包余额
  const {
    data: billingOverview,
    isFetching: quotaLoading,
    refetch: refetchOverview,
  } = useQuery({
    queryKey: ['billing-overview'],
    refetchInterval: 60_000,
    queryFn: async () => {
      const res = await api.get<{ success: boolean; data?: BillingOverviewData }>(
        '/api/plan/billing-overview'
      )
      requireServerSuccess(res.data)
      return (
        res.data.data ?? { subscriptions: [], token_packs: [], wallets: [] }
      )
    },
  })

  const subscriptionRows = billingOverview?.subscriptions ?? []
  const tokenPackRows = billingOverview?.token_packs ?? []
  const walletRows = billingOverview?.wallets ?? []

  const filteredSubscriptions = useMemo(() => {
    const q = keyword.trim().toLowerCase()
    return subscriptionRows.filter(
      (row) =>
        (!planId || row.plan_id === planId) &&
        (!q ||
          (row.user_name ?? '').toLowerCase().includes(q) ||
          row.plan_title.toLowerCase().includes(q))
    )
  }, [subscriptionRows, planId, keyword])

  const filteredTokenPacks = useMemo(() => {
    const q = keyword.trim().toLowerCase()
    return tokenPackRows.filter(
      (row) => !q || row.token_name.toLowerCase().includes(q)
    )
  }, [tokenPackRows, keyword])

  const filteredWallets = useMemo(() => {
    const q = keyword.trim().toLowerCase()
    return walletRows.filter(
      (row) => !q || row.token_name.toLowerCase().includes(q)
    )
  }, [walletRows, keyword])

  const quotaRows: QuotaOverviewRow[] = useMemo(
    () =>
      filteredSubscriptions.map((row) => ({
        subscription_id: row.id,
        user_id: row.user_id,
        user_name: row.user_name,
        billing_type: row.billing_type,
        wallet_quota: row.wallet_quota,
        wallet_used: row.wallet_used,
        plan_title: row.plan_title,
        end_at: row.end_at,
        blocked: row.blocked,
        windows: row.windows,
      })),
    [filteredSubscriptions]
  )

  const { data, isFetching, refetch } = useQuery({
    queryKey: ['plan-report', range.start, range.end, planId, keyword],
    queryFn: async () => {
      const res = await api.get<{ success: boolean; data: ReportPayload }>(
        '/api/plan/report',
        {
          params: {
            start_timestamp: range.start,
            end_timestamp: range.end,
            plan_id: planId || undefined,
            keyword: keyword || undefined,
          },
        }
      )
      requireServerSuccess(res.data)
      return res.data.data
    },
  })

  const rows = data?.rows ?? []
  const totals = data?.totals ?? { tokens: 0, requests: 0, keys: 0, blocked: 0 }
  const daily = data?.daily ?? []
  const dailyByKey = data?.daily_by_key ?? []
  const { data: blockLogs = [] } = useQuery({
    queryKey: ['plan-block-logs'],
    queryFn: async () => {
      const res = await api.get<{
        success: boolean
        data?: Array<{
          id: number
          token_name: string
          plan_title: string
          window: string
          used: number
          limit: number
          model_name: string
          model_route_id?: number
          created_at: number
        }>
      }>('/api/plan/blocked-logs', { params: { limit: 30 } })
      requireServerSuccess(res.data)
      return res.data.data ?? []
    },
    refetchInterval: 30_000,
  })
  const maxDaily = Math.max(1, ...daily.map((item) => item.tokens))

  const exportCsv = () => {
    const header = ['用户', '套餐', '套餐用量(token)', '请求数', '最后使用']
    const lines = rows.map((row) => [
      row.user_name,
      row.plan_title,
      String(row.tokens),
      String(row.requests),
      formatTime(row.last_at),
    ])
    const csv = [header, ...lines]
      .map((cols) => cols.map((col) => `"${col.replace(/"/g, '""')}"`).join(','))
      .join('\n')
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `plan-usage-${new Date().toISOString().slice(0, 10)}.csv`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Plan usage report')}</SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <div className='flex items-center gap-1.5'>
          <Button size='sm' variant='outline' render={<Link to='/plans' />}>
            <ArrowLeft className='mr-1 size-4' />
            {t('Plans')}
          </Button>
          <Button size='sm' variant='outline' onClick={() => void Promise.all([refetch(), refetchOverview()])}>
            <RefreshCw className={`mr-1 size-4 ${isFetching || quotaLoading ? 'animate-spin' : ''}`} />
            {t('Refresh')}
          </Button>
          <Button size='sm' onClick={exportCsv} disabled={rows.length === 0}>
            <Download className='mr-1 size-4' />
            CSV
          </Button>
        </div>
      </SectionPageLayout.Actions>

      <SectionPageLayout.Content>
        <div className='space-y-3'>
          {/* 筛选 */}
          <div className='flex flex-wrap items-center gap-2'>
            <div className='bg-muted/70 inline-flex rounded-lg p-0.5'>
              {RANGES.map((item) => (
                <button
                  key={item.days}
                  type='button'
                  onClick={() => setDays(item.days)}
                  className={`rounded-md px-3 py-1 text-xs transition ${
                    days === item.days
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <select
              value={planId}
              onChange={(event) => setPlanId(Number(event.target.value))}
              className='border-border bg-background h-8 rounded-md border px-2 text-xs'
            >
              <option value={0}>{t('All plans')}</option>
              {plans.map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {plan.title}
                </option>
              ))}
            </select>


            <span className='text-muted-foreground text-[11px] tabular-nums'>
              {new Date(range.start * 1000).toLocaleString('zh-CN', { hour12: false })} →{' '}
              {new Date(range.end * 1000).toLocaleString('zh-CN', { hour12: false })}
            </span>
          </div>

          {/* 统一计费总览：按计费模块分段展示 */}
          <div className='rounded-lg border'>
            <div className='flex items-center gap-2 border-b px-3 py-2'>
              <span className='text-sm font-semibold'>统一计费总览</span>
              <span className='text-muted-foreground text-xs'>
                {filteredSubscriptions.length + filteredTokenPacks.length + filteredWallets.length}{' '}
                {t('keys')}
              </span>
            </div>

            {/* 套餐窗口 */}
            <div className='border-b'>
              <div className='bg-muted/30 flex items-center justify-between px-3 py-2'>
                <span className='text-xs font-semibold'>套餐窗口</span>
                <span className='text-muted-foreground text-[11px]'>
                  {filteredSubscriptions.length} {t('keys')}
                </span>
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>
                      <HeaderFilterInput
                        label={t('Key')}
                        value={keyword}
                        onChange={setKeyword}
                        placeholder={t('Filter by key name')}
                      />
                    </TableHead>
                    <TableHead>{t('Plan')}</TableHead>
                    <TableHead>{t('Status')}</TableHead>
                    {['5h', '1d', '7d', '30d'].map((kind) => (
                      <TableHead key={kind} className='text-right'>
                        {kind === '5h' ? '5 小时' : kind === '1d' ? '1 天' : kind === '7d' ? '7 天' : '30 天'}
                      </TableHead>
                    ))}
                    <TableHead className='text-right'>{'钱包余额'}</TableHead>
                    <TableHead className='text-right'>{t('Start')}</TableHead>
                    <TableHead className='text-right'>{t('Expires')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredSubscriptions.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={10} className='text-muted-foreground py-5 text-center text-sm'>
                        {quotaLoading ? t('Loading') : '暂无套餐窗口用户'}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredSubscriptions.map((row) => {
                      const expired =
                        row.status === 1 && row.end_at > 0 && row.end_at < Date.now() / 1000
                      const active = row.status === 1 && !expired
                      return (
                        <TableRow key={row.id} title={row.note || undefined}>
                          <TableCell className='font-medium'>{row.user_name || `#${row.user_id}`}</TableCell>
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
                                ? `${new Date(window.start_at * 1000).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} → ${new Date(window.end_at * 1000).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`
                                : undefined
                            return (
                              <TableCell key={kind} title={range ? `本周期：${range}` : undefined} className='text-right'>
                                <div className='ml-auto w-24 space-y-1'>
                                  <div className='text-[11px] tabular-nums'>
                                    <span className={ratio >= 0.9 ? 'text-destructive font-medium' : ''}>
                                      {formatM(window.used)}
                                    </span>
                                    <span className='text-muted-foreground'> / {formatM(window.limit)}</span>
                                  </div>
                                  <div className='bg-muted h-1 overflow-hidden rounded-full'>
                                    <div
                                      className={`h-full rounded-full ${
                                        ratio >= 0.9 ? 'bg-destructive' : ratio >= 0.7 ? 'bg-amber-500' : 'bg-primary'
                                      }`}
                                      style={{ width: `${Math.max(2, ratio * 100)}%` }}
                                    />
                                  </div>
                                </div>
                              </TableCell>
                            )
                          })}
                          <TableCell className='text-right text-xs tabular-nums'>
                            {row.billing_type === 'wallet'
                              ? `$${((row.wallet_used ?? 0) / 500000).toFixed(2)} / $${((row.wallet_quota ?? 0) / 500000).toFixed(2)}`
                              : '—'}
                          </TableCell>
                          <TableCell className='text-muted-foreground text-right text-xs tabular-nums'>
                            {formatDate(row.start_at)}
                          </TableCell>
                          <TableCell className='text-muted-foreground text-right text-xs tabular-nums'>
                            {row.end_at ? new Date(row.end_at * 1000).toLocaleDateString('zh-CN') : '—'}
                          </TableCell>
                        </TableRow>
                      )
                    })
                  )}
                </TableBody>
              </Table>
            </div>

            {/* 一次性 Token 包 */}
            <div className='border-b'>
              <div className='bg-muted/30 flex items-center justify-between px-3 py-2'>
                <span className='text-xs font-semibold'>一次性 Token 包</span>
                <span className='text-muted-foreground text-[11px]'>
                  {filteredTokenPacks.length} 位用户
                </span>
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>用户</TableHead>
                    <TableHead>{t('Status')}</TableHead>
                    <TableHead className='text-right'>总额</TableHead>
                    <TableHead className='text-right'>已用</TableHead>
                    <TableHead className='text-right'>剩余</TableHead>
                    <TableHead className='text-right'>缓存计入</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredTokenPacks.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className='text-muted-foreground py-5 text-center text-sm'>
                        {quotaLoading ? t('Loading') : '暂无一次性 Token 包用户'}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredTokenPacks.map((row) => {
                      const ratio = row.total > 0 ? Math.min(1, row.used / row.total) : 1
                      return (
                        <TableRow key={row.token_id}>
                          <TableCell className='font-medium'>{row.token_name || `#${row.token_id}`}</TableCell>
                          <TableCell>
                            {!row.enabled ? (
                              <Badge variant='outline'>已停用</Badge>
                            ) : row.blocked ? (
                              <Badge variant='destructive'>已用完</Badge>
                            ) : (
                              <Badge variant='secondary'>{t('Active')}</Badge>
                            )}
                          </TableCell>
                          <TableCell className='text-right text-xs tabular-nums'>{formatM(row.total)}</TableCell>
                          <TableCell className='text-right text-xs tabular-nums'>{formatM(row.used)}</TableCell>
                          <TableCell className='text-right text-xs tabular-nums'>
                            <div className='ml-auto w-24 space-y-1'>
                              <div className={row.blocked ? 'text-destructive font-medium' : ''}>
                                {formatM(row.remaining)}
                              </div>
                              <div className='bg-muted h-1 overflow-hidden rounded-full'>
                                <div
                                  className={`h-full rounded-full ${
                                    ratio >= 0.9 ? 'bg-destructive' : ratio >= 0.7 ? 'bg-amber-500' : 'bg-primary'
                                  }`}
                                  style={{ width: `${Math.max(2, ratio * 100)}%` }}
                                />
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className='text-right text-xs tabular-nums'>
                            {Math.round((row.cache_ratio ?? 1) * 100)}%
                          </TableCell>
                        </TableRow>
                      )
                    })
                  )}
                </TableBody>
              </Table>
            </div>

            {/* 钱包余额 */}
            <div>
              <div className='bg-muted/30 flex items-center justify-between px-3 py-2'>
                <span className='text-xs font-semibold'>钱包余额</span>
                <span className='text-muted-foreground text-[11px]'>
                  {filteredWallets.length} 位用户
                </span>
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>用户</TableHead>
                    <TableHead>{t('Status')}</TableHead>
                    <TableHead className='text-right'>当前余额</TableHead>
                    <TableHead className='text-right'>约 USD</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredWallets.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={4} className='text-muted-foreground py-5 text-center text-sm'>
                        {quotaLoading ? t('Loading') : '暂无钱包余额用户'}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredWallets.map((row) => (
                      <TableRow key={row.token_id}>
                        <TableCell className='font-medium'>{row.token_name || `#${row.token_id}`}</TableCell>
                        <TableCell>
                          {!row.enabled ? (
                            <Badge variant='outline'>已停用</Badge>
                          ) : row.blocked ? (
                            <Badge variant='destructive'>余额不足</Badge>
                          ) : (
                            <Badge variant='secondary'>{t('Active')}</Badge>
                          )}
                        </TableCell>
                        <TableCell className='text-right text-xs tabular-nums'>
                          {formatQuotaWithCurrency(row.balance)}
                        </TableCell>
                        <TableCell className='text-muted-foreground text-right text-xs tabular-nums'>
                          ${Number(row.balance_usd ?? 0).toFixed(4)}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </div>

          {/* 区间报表 */}
          <div className='text-muted-foreground pt-2 text-xs'>{t('Range usage')}</div>

          {/* 各窗口占用率热力图 */}
          <Card title='各窗口占用率'>
            <WindowHeatmap rows={quotaRows} />
          </Card>

          {/* 按天堆叠趋势 */}
          <Card title='套餐用量趋势（按用户堆叠）'>
            <StackedDailyChart data={dailyByKey} />
          </Card>

          <div className='grid gap-3 lg:grid-cols-2'>
            <Card title='Top 消耗排行'>
              <TopRankChart rows={quotaRows} />
            </Card>
            <Card title='用量 vs 请求数'>
              <DualAxisChart daily={daily} />
            </Card>
          </div>

          {/* 最近拒绝记录 */}
          <Card title='最近拒绝记录（套餐超限）'>
            {blockLogs.length === 0 ? (
              <div className='text-muted-foreground py-4 text-center text-xs'>
                最近没有拒绝记录 —— 说明请求没有被套餐拦截
              </div>
            ) : (
              <div className='max-h-56 overflow-y-auto'>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>时间</TableHead>
                      <TableHead>用户</TableHead>
                      <TableHead>套餐</TableHead>
                      <TableHead>窗口</TableHead>
                      <TableHead className='text-right'>已用 / 上限</TableHead>
                      <TableHead>模型</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {blockLogs.map((log) => (
                      <TableRow key={log.id}>
                        <TableCell className='text-xs tabular-nums'>
                          {new Date(log.created_at * 1000).toLocaleString('zh-CN', {
                            month: '2-digit',
                            day: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </TableCell>
                        <TableCell className='text-xs'>{log.token_name || '—'}</TableCell>
                        <TableCell className='text-xs'>{log.plan_title || '—'}</TableCell>
                        <TableCell className='text-xs'>{log.window}</TableCell>
                        <TableCell className='text-right text-xs tabular-nums'>
                          {compact(log.used)} / {compact(log.limit)}
                        </TableCell>
                        <TableCell className='text-muted-foreground text-xs'>
                          {log.model_name}
                          {(log.model_route_id ?? 0) > 0 && (
                            <span className='ml-1 font-mono text-[11px]'>
                              #{log.model_route_id}
                            </span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </Card>

          {/* 指标卡 */}
          <div className='grid grid-cols-2 gap-3 md:grid-cols-5'>
            {[
              { label: t('Plan tokens'), value: compact(totals.tokens) },
              { label: t('Requests'), value: totals.requests.toLocaleString() },
              { label: t('Blocked by plan'), value: (totals.blocked ?? 0).toLocaleString() },
              { label: t('Keys covered'), value: String(totals.keys) },
              {
                label: t('Avg per key'),
                value: totals.keys > 0 ? compact(Math.round(totals.tokens / totals.keys)) : '0',
              },
            ].map((card) => (
              <div key={card.label} className='rounded-lg border p-3'>
                <div className='text-muted-foreground text-xs'>{card.label}</div>
                <div className='mt-1 text-xl font-semibold tabular-nums'>{card.value}</div>
              </div>
            ))}
          </div>

          {/* 每日趋势 */}
          {daily.length > 0 && (
            <div className='rounded-lg border p-3'>
              <div className='text-muted-foreground mb-2 text-xs'>{t('Daily plan tokens')}</div>
              <div className='flex h-28 items-end justify-start gap-1 border-b border-border/60 pb-1'>
                {daily.map((item) => (
                  <div
                    key={item.day}
                    className='flex w-full max-w-[56px] flex-1 flex-col items-center gap-1'
                    title={`${item.day}: ${item.tokens.toLocaleString()} tokens`}
                  >
                    <span className='text-muted-foreground text-[10px] tabular-nums'>
                      {compact(item.tokens)}
                    </span>
                    <div
                      className='bg-primary/70 w-full rounded-t'
                      style={{ height: `${Math.max(3, (item.tokens / maxDaily) * 72)}px` }}
                    />
                    <span className='text-muted-foreground text-[10px]'>
                      {item.day.slice(5)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 明细表 */}
          <div className='rounded-lg border'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>
                  <HeaderFilterInput
                    label={t('Key')}
                    value={keyword}
                    onChange={setKeyword}
                    placeholder={t('Filter by key name')}
                  />
                </TableHead>
                  <TableHead>{t('Plan')}</TableHead>
                  <TableHead className='text-right'>{t('Plan tokens')}</TableHead>
                  <TableHead className='text-right'>{t('Requests')}</TableHead>
              <TableHead className='text-right'>{t('Blocked by plan')}</TableHead>
                  <TableHead className='text-right'>{t('Last used')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className='text-muted-foreground py-8 text-center text-sm'>
                      {isFetching ? t('Loading') : t('No plan usage in this range')}
                    </TableCell>
                  </TableRow>
                ) : (
                  rows.map((row) => (
                    <TableRow key={`${row.user_id}-${row.plan_id}`}>
                      <TableCell className='font-medium'>{row.user_name || `#${row.user_id}`}</TableCell>
                      <TableCell>{row.plan_title}</TableCell>
                      <TableCell className='text-right tabular-nums'>{row.tokens.toLocaleString()}</TableCell>
                      <TableCell className='text-right tabular-nums'>{row.requests.toLocaleString()}</TableCell>
                      <TableCell className='text-muted-foreground text-right text-xs tabular-nums'>
                        {formatTime(row.last_at)}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}


function Card(props: { title: string; children: React.ReactNode }) {
  return (
    <div className='rounded-lg border'>
      <div className='border-b px-3 py-2 text-sm font-semibold'>{props.title}</div>
      <div className='p-3'>{props.children}</div>
    </div>
  )
}
