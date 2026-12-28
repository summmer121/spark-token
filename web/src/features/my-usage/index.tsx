import { useQuery } from '@tanstack/react-query'
import { AlertTriangle } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { ColumnDef } from '@tanstack/react-table'

import { SectionPageLayout } from '@/components/layout'
import {
  DataTableBulkActions,
  DataTablePage,
  useDataTable,
} from '@/components/data-table'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  ComboUsageChart,
  type ComboBar,
  type ComboLine,
} from '@/features/dashboard/components/models/combo-usage-chart'
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

type Bucket = {
  tokens: number
  prompt_tokens: number
  completion_tokens: number
  requests: number
}

type UsageStats = {
  today: Bucket
  week: Bucket
  month: Bucket
  models: { model_name: string; tokens: number; requests: number }[]
}

type PlanWindow = {
  kind: string
  used: number
  limit: number
  reset_at: number
}

type TokenSnapshot = {
  subscription_id: number
  plan_id: number
  plan_title: string
  end_at: number
  blocked: boolean
  billing_mode: string
  token_pack_total: number
  token_pack_used: number
  wallet_balance: number
  wallet_balance_usd?: number
  windows: PlanWindow[]
}

type MyStatus = {
  items: {
    token_id: number
    token_name: string
    token_status: number
    group: string
    snapshot: TokenSnapshot | null
  }[]
  billing?: TokenSnapshot | null
  pack_total: number
  pack_used: number
  pack_remaining: number
}

type DailyRow = {
  date: string
  ts: number
  tokens: number
  prompt_tokens: number
  completion_tokens: number
  cache_tokens: number
  requests: number
  avg_ttft_ms: number
  avg_latency_ms: number
}

type ContextBucket = {
  label: string
  min: number
  max: number
  count: number
  tokens: number
}

type ModelInsight = {
  model_name: string
  tokens: number
  prompt_tokens: number
  completion_tokens: number
  cache_tokens: number
  requests: number
  avg_ttft_ms: number
  avg_latency_ms: number
}

type UsageInsights = {
  days: number
  total_tokens: number
  prompt_tokens: number
  completion_tokens: number
  cache_tokens: number
  requests: number
  avg_ttft_ms: number
  avg_latency_ms: number
  cache_hit_rate: number
  daily: DailyRow[]
  context: ContextBucket[]
  models: ModelInsight[]
}

const PALETTE = [
  '#4E79A7',
  '#F28E2B',
  '#E15759',
  '#76B7B2',
  '#59A14F',
  '#EDC948',
  '#B07AA1',
  '#FF9DA7',
  '#9C755F',
  '#BAB0AC',
]

function fmtTokens(value: number): string {
  if (!value) return '0'
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  return String(value)
}

function fmtMs(ms: number): string {
  if (!ms || ms <= 0) return '—'
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`
  return `${Math.round(ms)} ms`
}

function fmtTime(ts: number): string {
  if (!ts) return '-'
  return new Date(ts * 1000).toLocaleString()
}

const WINDOW_LABEL: Record<string, string> = {
  '5h': '5 小时',
  '1d': '1 天',
  '7d': '7 天',
  '30d': '30 天',
}

function UsageProgress({ pct, tone }: { pct: number; tone: 'ok' | 'warn' | 'danger' }) {
  const width = Math.min(100, Math.max(0, pct * 100))
  const bar =
    tone === 'danger'
      ? 'bg-destructive'
      : tone === 'warn'
        ? 'bg-amber-500'
        : 'bg-emerald-500'
  return (
    <div className='bg-muted mt-1 h-2 w-full overflow-hidden rounded-full'>
      <div className={`h-full rounded-full ${bar}`} style={{ width: `${width}%` }} />
    </div>
  )
}

/** 用户进入面板时的重点提醒：当前套餐 / Token 包 / 钱包余额使用情况 */
function PlanUsageReminder({
  billing,
  packTotal,
  packUsed,
  packRemaining,
  loading,
}: {
  billing?: TokenSnapshot | null
  packTotal: number
  packUsed: number
  packRemaining: number
  loading: boolean
}) {
  if (loading) {
    return (
      <div className='rounded-xl border-2 border-dashed p-4 text-sm'>
        <span className='text-muted-foreground'>正在读取套餐使用情况…</span>
      </div>
    )
  }

  const mode = billing?.billing_mode ?? 'plan'
  const windows = (billing?.windows ?? []).filter((w) => w.limit > 0)
  const maxWindowPct = windows.reduce(
    (m, w) => Math.max(m, w.limit > 0 ? w.used / w.limit : 0),
    0
  )
  const packPct =
    billing && billing.token_pack_total > 0
      ? billing.token_pack_used / billing.token_pack_total
      : 0
  const addonPct = packTotal > 0 ? Math.min(1, Math.max(0, packUsed / packTotal)) : 0
  const walletUsd =
    billing?.wallet_balance_usd ??
    (billing ? billing.wallet_balance / 500000 : 0)
  const hasPlan = Boolean(billing?.plan_title && billing.subscription_id > 0)
  const planExhausted = windows.some((w) => w.used >= w.limit)
  const planUsingPack = mode === 'plan' && hasPlan && planExhausted && packRemaining > 0
  let tone: 'ok' | 'warn' | 'danger' = 'ok'
  if (
    !billing ||
    billing.blocked ||
    (mode === 'plan' && (!hasPlan || (planExhausted && packRemaining <= 0))) ||
    (mode === 'token_pack' && packPct >= 1) ||
    (mode === 'wallet' && billing.wallet_balance <= 0)
  ) {
    tone = 'danger'
  } else if (
    planUsingPack ||
    (mode === 'plan' && maxWindowPct >= 0.8) ||
    (mode === 'token_pack' && packPct >= 0.8) ||
    (mode === 'wallet' && walletUsd <= 1)
  ) {
    tone = 'warn'
  }

  const boxClass =
    tone === 'danger'
      ? 'border-destructive/70 bg-destructive/5'
      : tone === 'warn'
        ? 'border-amber-500/70 bg-amber-50/70 dark:bg-amber-950/20'
        : 'border-emerald-500/60 bg-emerald-50/50 dark:bg-emerald-950/20'
  const iconClass =
    tone === 'danger'
      ? 'text-destructive'
      : tone === 'warn'
        ? 'text-amber-600'
        : 'text-emerald-600'

  const headline =
    tone === 'danger'
      ? '额度已用尽或被拦截，调用会被拒绝！'
      : planUsingPack
        ? `套餐窗口已用尽，当前正在消耗 Token 叠加包（剩余 ${fmtTokens(packRemaining)}）`
        : tone === 'warn'
          ? '额度即将用尽，请及时申请或联系管理员'
          : '当前额度充足，请留意剩余用量'

  return (
    <section className={`rounded-xl border-2 p-4 ${boxClass}`}>
      <div className='flex flex-wrap items-start justify-between gap-3'>
        <div className='flex min-w-0 items-start gap-3'>
          <AlertTriangle className={`mt-0.5 size-5 shrink-0 ${iconClass}`} />
          <div className='min-w-0'>
            <div className='flex flex-wrap items-center gap-2'>
              <span className='font-semibold'>套餐使用提醒</span>
              <Badge variant={tone === 'danger' ? 'destructive' : 'outline'}>
                {tone === 'danger' ? '已用尽' : planUsingPack ? '使用叠加包中' : tone === 'warn' ? '即将用尽' : '正常'}
              </Badge>
              <Badge variant='outline'>
                {mode === 'token_pack'
                  ? 'Token 包'
                  : mode === 'wallet'
                    ? '钱包余额'
                    : '套餐窗口'}
              </Badge>
            </div>
            <div className='mt-1 text-sm font-medium'>{headline}</div>
            {billing?.blocked ? (
              <div className='text-destructive mt-0.5 text-xs'>
                当前存在已耗尽的窗口或余额，新的请求会被直接拒绝。
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <div className='mt-4 space-y-3'>
        {mode === 'plan' ? (
          !hasPlan ? (
            <div className='text-destructive text-sm'>
              当前未分配生效套餐，请进入「Token 叠加包」提交申请或联系管理员分配套餐。
            </div>
          ) : (
            <>
              <div className='text-sm'>
                <span className='font-medium'>{billing?.plan_title}</span>
                {billing?.end_at ? (
                  <span className='text-muted-foreground ml-2 text-xs'>
                    到期时间：{fmtTime(billing.end_at)}
                  </span>
                ) : (
                  <span className='text-muted-foreground ml-2 text-xs'>永不过期</span>
                )}
              </div>
              {windows.length === 0 ? (
                <div className='text-muted-foreground text-xs'>当前套餐未配置窗口限额。</div>
              ) : null}
              <div className='grid gap-3 sm:grid-cols-2'>
                {windows.map((w) => {
                  const pct = w.limit > 0 ? w.used / w.limit : 0
                  const wTone = pct >= 1 ? 'danger' : pct >= 0.8 ? 'warn' : 'ok'
                  const remaining = Math.max(0, w.limit - w.used)
                  return (
                    <div key={w.kind} className='bg-background/70 rounded-lg border px-3 py-2'>
                      <div className='flex items-center justify-between gap-2 text-xs'>
                        <span className='font-medium'>
                          {WINDOW_LABEL[w.kind] ?? w.kind}
                        </span>
                        <span className={wTone === 'danger' ? 'text-destructive font-semibold' : wTone === 'warn' ? 'font-semibold text-amber-600' : 'text-muted-foreground'}>
                          {(pct * 100).toFixed(0)}%
                        </span>
                      </div>
                      <UsageProgress pct={pct} tone={wTone} />
                      <div className='text-muted-foreground mt-1 flex flex-wrap justify-between gap-x-2 text-[11px]'>
                        <span className='tabular-nums'>
                          已用 {fmtTokens(w.used)} / {fmtTokens(w.limit)}（剩余{' '}
                          {fmtTokens(remaining)}）
                        </span>
                        <span>重置：{fmtTime(w.reset_at)}</span>
                      </div>
                    </div>
                  )
                })}
                <div
                  className={`rounded-lg border px-3 py-2 ${
                    packRemaining > 0 && planExhausted
                      ? 'border-amber-500/70 bg-amber-50/60 dark:bg-amber-950/20'
                      : packTotal > 0
                        ? 'bg-background/70'
                        : 'border-dashed'
                  }`}
                >
                  <div className='flex items-center justify-between gap-2 text-xs'>
                    <span className='flex items-center gap-1.5 font-medium'>
                      Token 叠加包
                      {packRemaining > 0 && planExhausted ? (
                        <Badge variant='outline' className='border-amber-500/70 text-amber-700 dark:text-amber-400'>
                          使用中
                        </Badge>
                      ) : null}
                    </span>
                    {packTotal > 0 ? (
                      <span
                        className={
                          addonPct >= 1
                            ? 'text-destructive font-semibold'
                            : addonPct >= 0.8
                              ? 'font-semibold text-amber-600'
                              : 'text-muted-foreground'
                        }
                      >
                        {(addonPct * 100).toFixed(0)}%
                      </span>
                    ) : null}
                  </div>
                  {packTotal > 0 ? (
                    <>
                      <UsageProgress
                        pct={addonPct}
                        tone={addonPct >= 1 ? 'danger' : addonPct >= 0.8 ? 'warn' : 'ok'}
                      />
                      <div className='text-muted-foreground mt-1 text-[11px] tabular-nums'>
                        已用 {fmtTokens(packUsed)} / {fmtTokens(packTotal)}（剩余{' '}
                        {fmtTokens(packRemaining)}）
                      </div>
                    </>
                  ) : (
                    <div className='text-muted-foreground mt-2 text-xs'>暂无可用叠加包</div>
                  )}
                  <div className='text-muted-foreground mt-1.5 text-[11px]'>
                    {packRemaining > 0 && planExhausted
                      ? '套餐余额已用完，当前优先扣除 Token 叠加包。'
                      : packTotal > 0
                        ? '默认优先使用套餐余额，套餐余额用完后自动使用叠加包。'
                        : '默认优先使用套餐余额；暂无叠加包，套餐用完后可在「Token 叠加包」申请。'}
                  </div>
                </div>
              </div>
            </>
          )
        ) : mode === 'token_pack' ? (
          <>
            <div className='text-sm'>
              <span className='font-medium'>Token 包</span>
              <span className='text-muted-foreground ml-2 text-xs'>
                已用 {fmtTokens(billing?.token_pack_used ?? 0)} /{' '}
                {fmtTokens(billing?.token_pack_total ?? 0)}，剩余{' '}
                {fmtTokens(Math.max(0, (billing?.token_pack_total ?? 0) - (billing?.token_pack_used ?? 0)))}
              </span>
            </div>
            <UsageProgress pct={packPct} tone={tone === 'ok' ? 'ok' : tone === 'warn' ? 'warn' : 'danger'} />
            <div className='text-muted-foreground text-xs'>
              可在「Token 叠加包」提交申请补充额度。
            </div>
          </>
        ) : (
          <>
            <div className='text-sm'>
              <span className='font-medium'>钱包余额</span>
              <span className='text-muted-foreground ml-2 text-xs tabular-nums'>
                当前余额：${walletUsd.toFixed(4)}
              </span>
            </div>
            <div className='text-muted-foreground text-xs'>
              按模型价格实时扣减余额；余额不足时调用会被拒绝，请联系管理员充值。
            </div>
          </>
        )}
      </div>
    </section>
  )
}

/** 普通用户面板：我的用量 / 套餐状态 / 用量图表 */
export function MyUsagePage() {
  const [rangeDays, setRangeDays] = useState(30)

  const { data: stats } = useQuery<UsageStats>({
    queryKey: ['my-usage-stats'],
    queryFn: async () => {
      const res = await api.get('/api/user/stats')
      requireServerSuccess(res.data)
      return res.data?.data ?? { today: {}, week: {}, month: {}, models: [] }
    },
  })

  const { data: status, isLoading: statusLoading } = useQuery<MyStatus>({
    queryKey: ['my-plan-status'],
    queryFn: async () => {
      const res = await api.get('/api/plan/my-status')
      requireServerSuccess(res.data)
      return (
        res.data?.data ?? {
          items: [],
          pack_total: 0,
          pack_used: 0,
          pack_remaining: 0,
        }
      )
    },
  })

  const { data: insights, isLoading: insightsLoading } = useQuery<UsageInsights>({
    queryKey: ['my-usage-insights', rangeDays],
    queryFn: async () => {
      const res = await api.get('/api/user/usage-insights', {
        params: { days: rangeDays },
      })
      requireServerSuccess(res.data)
      return (
        res.data?.data ?? {
          days: rangeDays,
          total_tokens: 0,
          prompt_tokens: 0,
          completion_tokens: 0,
          cache_tokens: 0,
          requests: 0,
          avg_ttft_ms: 0,
          avg_latency_ms: 0,
          cache_hit_rate: 0,
          daily: [],
          context: [],
          models: [],
        }
      )
    },
    staleTime: 30_000,
  })

  const buckets: { key: string; label: string; value?: Bucket }[] = [
    { key: 'today', label: '今日', value: stats?.today },
    { key: 'week', label: '最近 7 天', value: stats?.week },
    { key: 'month', label: '最近 30 天', value: stats?.month },
  ]

  const daily = insights?.daily ?? []
  const dailyBars: ComboBar[] = []
  const dailyLine: ComboLine[] = []
  const ttftBars: ComboBar[] = []
  const latencyLine: ComboLine[] = []
  for (const row of daily) {
    const x = row.date.slice(5)
    const cached = Math.min(row.cache_tokens, row.prompt_tokens)
    const nonCache = Math.max(row.prompt_tokens - cached, 0)
    if (nonCache > 0) dailyBars.push({ x, series: '输入', value: nonCache })
    if (cached > 0) dailyBars.push({ x, series: '缓存命中', value: cached })
    if (row.completion_tokens > 0) {
      dailyBars.push({ x, series: '输出', value: row.completion_tokens })
    }
    dailyLine.push({ x, value: row.requests })
    if (row.avg_ttft_ms > 0) {
      ttftBars.push({ x, series: '平均 TTFT', value: row.avg_ttft_ms / 1000 })
    }
    if (row.avg_latency_ms > 0) {
      latencyLine.push({ x, value: row.avg_latency_ms / 1000 })
    }
  }

  const contextRows = (insights?.context ?? []).filter((b) => b.count > 0)
  const contextMax = contextRows.reduce((m, b) => Math.max(m, b.count), 0)
  const contextTotal = contextRows.reduce((sum, b) => sum + b.count, 0)

  const modelRows = insights?.models ?? []
  const modelMax = modelRows.reduce((m, r) => Math.max(m, r.tokens), 0)
  const modelTotal = modelRows.reduce((sum, r) => sum + r.tokens, 0)

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>我的用量</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='space-y-6'>
          {/* 进入页面重点提醒套餐使用情况 */}
          <PlanUsageReminder
            billing={status?.billing ?? status?.items?.[0]?.snapshot}
            packTotal={status?.pack_total ?? 0}
            packUsed={status?.pack_used ?? 0}
            packRemaining={status?.pack_remaining ?? 0}
            loading={statusLoading}
          />

          {/* 用量汇总 */}
          <div className='grid gap-3 sm:grid-cols-3'>
            {buckets.map((b) => (
              <div key={b.key} className='rounded-lg border p-4'>
                <div className='text-muted-foreground text-xs'>{b.label}</div>
                <div className='mt-1 text-2xl font-semibold tabular-nums'>
                  {fmtTokens(b.value?.tokens ?? 0)}
                  <span className='text-muted-foreground ml-1 text-xs font-normal'>
                    tokens
                  </span>
                </div>
                <div className='text-muted-foreground mt-1 text-xs'>
                  请求 {b.value?.requests ?? 0} 次
                </div>
              </div>
            ))}
          </div>

          {/* 用量分析图表 */}
          <div>
            <div className='mb-2 flex flex-wrap items-center justify-between gap-2'>
              <h3 className='text-sm font-semibold'>用量分析</h3>
              <div className='border-border flex overflow-hidden rounded-md border text-xs'>
                {[7, 30, 90].map((d) => (
                  <button
                    key={d}
                    type='button'
                    onClick={() => setRangeDays(d)}
                    className={`px-2.5 py-1 transition-colors ${
                      rangeDays === d
                        ? 'bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:bg-muted'
                    }`}
                  >
                    最近 {d} 天
                  </button>
                ))}
              </div>
            </div>

            <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-4'>
              <div className='rounded-lg border p-4'>
                <div className='text-muted-foreground text-xs'>区间消耗</div>
                <div className='mt-1 text-xl font-semibold tabular-nums'>
                  {fmtTokens(insights?.total_tokens ?? 0)}
                </div>
                <div className='text-muted-foreground mt-1 text-xs'>
                  请求 {insights?.requests ?? 0} 次
                </div>
              </div>
              <div className='rounded-lg border p-4'>
                <div className='text-muted-foreground text-xs'>平均首字耗时 TTFT</div>
                <div className='mt-1 text-xl font-semibold tabular-nums'>
                  {insightsLoading ? '…' : fmtMs(insights?.avg_ttft_ms ?? 0)}
                </div>
                <div className='text-muted-foreground mt-1 text-xs'>
                  输入 {fmtTokens(insights?.prompt_tokens ?? 0)} · 输出{' '}
                  {fmtTokens(insights?.completion_tokens ?? 0)}
                </div>
              </div>
              <div className='rounded-lg border p-4'>
                <div className='text-muted-foreground text-xs'>平均总耗时</div>
                <div className='mt-1 text-xl font-semibold tabular-nums'>
                  {insightsLoading ? '…' : fmtMs(insights?.avg_latency_ms ?? 0)}
                </div>
                <div className='text-muted-foreground mt-1 text-xs'>
                  按请求总耗时统计
                </div>
              </div>
              <div className='rounded-lg border p-4'>
                <div className='text-muted-foreground text-xs'>缓存命中率</div>
                <div className='mt-1 text-xl font-semibold tabular-nums'>
                  {(insights?.cache_hit_rate ?? 0).toFixed(1)}%
                </div>
                <div className='text-muted-foreground mt-1 text-xs'>
                  缓存 Token {fmtTokens(insights?.cache_tokens ?? 0)}
                </div>
              </div>
            </div>

            <div className='mt-3 grid gap-3 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]'>
              <ComboUsageChart
                title='按天 Token 用量'
                subtitle='柱：输入 / 缓存命中 / 输出 · 折线：请求次数'
                bars={dailyBars}
                line={dailyLine}
                barLabel='Tokens'
                lineLabel='请求数'
                loading={insightsLoading}
                height={300}
                valueFormatter={(v) => fmtTokens(v)}
              />

              {/* 上下文长度分布 */}
              <div className='flex h-full flex-col rounded-lg border p-4'>
                <div className='mb-1 flex items-baseline justify-between gap-2'>
                  <h3 className='text-sm font-semibold'>上下文长度分布</h3>
                  <span className='text-muted-foreground text-xs'>
                    调用 {contextTotal} 次
                  </span>
                </div>
                <p className='text-muted-foreground mb-3 text-xs'>
                  按单次请求输入 Token 分档
                </p>
                {contextRows.length === 0 ? (
                  <div className='text-muted-foreground flex flex-1 items-center justify-center py-10 text-sm'>
                    暂无数据
                  </div>
                ) : (
                  <div className='flex flex-1 flex-col justify-center gap-2'>
                    {contextRows.map((bucket, idx) => {
                      const pct =
                        contextMax > 0 ? (bucket.count / contextMax) * 100 : 0
                      const share =
                        contextTotal > 0
                          ? (bucket.count / contextTotal) * 100
                          : 0
                      return (
                        <div
                          key={bucket.label}
                          title={`${bucket.label}: ${bucket.count} 次 (${share.toFixed(1)}%)，输入 ${fmtTokens(bucket.tokens)} tokens`}
                          className={`grid grid-cols-[64px_minmax(0,1fr)_96px] items-center gap-2 rounded-md px-1.5 py-1 text-xs transition-all duration-200 hover:translate-x-0.5 ${
                            idx < 3 ? 'bg-muted/50' : ''
                          }`}
                        >
                          <span className='text-muted-foreground truncate font-mono text-[11px]'>
                            {bucket.label}
                          </span>
                          <div className='bg-muted/50 h-3 overflow-hidden rounded-sm'>
                            <div
                              className='h-full rounded-sm transition-all duration-300'
                              style={{
                                width: `${pct}%`,
                                background: PALETTE[idx % PALETTE.length],
                              }}
                            />
                          </div>
                          <span className='text-right tabular-nums'>
                            {bucket.count} 次 · {share.toFixed(0)}%
                          </span>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className='mt-3 grid gap-3 lg:grid-cols-2'>
              <ComboUsageChart
                title='TTFT 与延迟趋势'
                subtitle='柱：平均首字耗时 TTFT · 折线：平均总耗时'
                bars={ttftBars}
                line={latencyLine}
                barLabel='TTFT (s)'
                lineLabel='总耗时 (s)'
                loading={insightsLoading}
                height={280}
                valueFormatter={(v) => `${v.toFixed(2)} s`}
              />

              {/* 模型 Token 占比 */}
              <div className='flex h-full flex-col rounded-lg border p-4'>
                <div className='mb-3 flex items-baseline justify-between gap-2'>
                  <h3 className='text-sm font-semibold'>模型 Token 占比</h3>
                  <span className='text-muted-foreground text-xs'>
                    共 {fmtTokens(modelTotal)}
                  </span>
                </div>
                {modelRows.length === 0 ? (
                  <div className='text-muted-foreground flex flex-1 items-center justify-center py-10 text-sm'>
                    暂无数据
                  </div>
                ) : (
                  <div className='flex flex-1 flex-col justify-center gap-2'>
                    {modelRows.slice(0, 8).map((m, idx) => {
                      const pct =
                        modelMax > 0 ? (m.tokens / modelMax) * 100 : 0
                      const share =
                        modelTotal > 0 ? (m.tokens / modelTotal) * 100 : 0
                      return (
                        <div
                          key={m.model_name}
                          title={`${m.model_name}: ${fmtTokens(m.tokens)} tokens / ${m.requests} 次 / TTFT ${fmtMs(m.avg_ttft_ms)} / 总耗时 ${fmtMs(m.avg_latency_ms)}`}
                          className={`grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_112px] items-center gap-2 rounded-md px-1.5 py-1 text-xs transition-all duration-200 hover:translate-x-0.5 ${
                            idx < 3 ? 'bg-muted/50' : ''
                          }`}
                        >
                          <span className='truncate font-medium'>
                            {m.model_name}
                          </span>
                          <div className='bg-muted/50 h-3 overflow-hidden rounded-sm'>
                            <div
                              className='h-full rounded-sm transition-all duration-300'
                              style={{
                                width: `${pct}%`,
                                background: PALETTE[idx % PALETTE.length],
                              }}
                            />
                          </div>
                          <span className='text-right tabular-nums'>
                            {fmtTokens(m.tokens)} · {share.toFixed(0)}%
                          </span>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 模型用量明细 */}
          <div>
            <h3 className='mb-2 text-sm font-semibold'>
              最近 {rangeDays} 天模型用量
            </h3>
            <ModelUsageTable rows={modelRows} loading={insightsLoading} />
          </div>
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}


function ModelUsageTable(props: { rows: ModelInsight[]; loading: boolean }) {
  const columns = useMemo<ColumnDef<ModelInsight>[]>(
    () => [
      {
        id: 'select',
        header: ({ table }) => (
          <Checkbox
            checked={table.getIsAllPageRowsSelected()}
            indeterminate={table.getIsSomePageRowsSelected()}
            onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
            aria-label='全选'
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(!!value)}
            aria-label='选择行'
          />
        ),
        size: 40,
        enableSorting: false,
        enableHiding: false,
        enableResizing: false,
      },
      {
        accessorKey: 'model_name',
        header: '模型',
        size: 240,
        meta: { label: '模型', mobileTitle: true },
        cell: ({ row }) => <span className='font-medium'>{row.original.model_name}</span>,
      },
      {
        accessorKey: 'tokens',
        header: () => <span className='block text-right'>Tokens</span>,
        size: 110,
        meta: { label: 'Tokens' },
        cell: ({ row }) => <span className='block text-right tabular-nums'>{fmtTokens(row.original.tokens)}</span>,
      },
      {
        accessorKey: 'prompt_tokens',
        header: () => <span className='block text-right'>输入</span>,
        size: 110,
        meta: { label: '输入' },
        cell: ({ row }) => <span className='block text-right tabular-nums'>{fmtTokens(row.original.prompt_tokens)}</span>,
      },
      {
        accessorKey: 'completion_tokens',
        header: () => <span className='block text-right'>输出</span>,
        size: 110,
        meta: { label: '输出' },
        cell: ({ row }) => <span className='block text-right tabular-nums'>{fmtTokens(row.original.completion_tokens)}</span>,
      },
      {
        accessorKey: 'cache_tokens',
        header: () => <span className='block text-right'>缓存</span>,
        size: 110,
        meta: { label: '缓存' },
        cell: ({ row }) => <span className='block text-right tabular-nums'>{fmtTokens(row.original.cache_tokens)}</span>,
      },
      {
        accessorKey: 'requests',
        header: () => <span className='block text-right'>请求数</span>,
        size: 90,
        meta: { label: '请求数' },
        cell: ({ row }) => <span className='block text-right tabular-nums'>{row.original.requests}</span>,
      },
      {
        accessorKey: 'avg_ttft_ms',
        header: () => <span className='block text-right'>平均 TTFT</span>,
        size: 110,
        meta: { label: '平均 TTFT' },
        cell: ({ row }) => <span className='block text-right tabular-nums'>{fmtMs(row.original.avg_ttft_ms)}</span>,
      },
      {
        accessorKey: 'avg_latency_ms',
        header: () => <span className='block text-right'>平均耗时</span>,
        size: 110,
        meta: { label: '平均耗时' },
        cell: ({ row }) => <span className='block text-right tabular-nums'>{fmtMs(row.original.avg_latency_ms)}</span>,
      },
    ],
    []
  )

  const { table } = useDataTable({
    data: props.rows,
    columns,
    getRowId: (row) => row.model_name,
    enableRowSelection: true,
    enableColumnResizing: true,
    columnVisibilityStorageKey: 'my-usage:models:visibility',
    columnSizingStorageKey: 'my-usage:models:sizing',
    initialPagination: { pageIndex: 0, pageSize: 20 },
  })

  const exportSelected = () => {
    const rows = table.getSelectedRowModel().rows.map((row) => row.original)
    if (rows.length === 0) return
    const blob = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `my-usage-models-${rows.length}.json`
    a.click()
    URL.revokeObjectURL(url)
    table.resetRowSelection()
  }

  return (
    <DataTablePage
      table={table}
      columns={columns}
      isLoading={props.loading}
      emptyTitle='暂无数据'
      applyHeaderSize
      fixedHeight={false}
      paginationInFooter={false}
      toolbarProps={{
        searchPlaceholder: '搜索模型名称…',
        searchKey: 'model_name',
      }}
      bulkActions={
        <DataTableBulkActions table={table} entityName='model-usage'>
          <Button size='sm' variant='outline' onClick={exportSelected}>
            批量导出所选 JSON
          </Button>
        </DataTableBulkActions>
      }
    />
  )
}
