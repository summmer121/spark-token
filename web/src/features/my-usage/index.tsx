import { useQuery } from '@tanstack/react-query'

import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { api } from '@/lib/api'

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
  pack_total: number
  pack_used: number
  pack_remaining: number
}

function fmtTokens(value: number): string {
  if (!value) return '0'
  if (value >= 1_000_000_000) return (value / 1_000_000_000).toFixed(2) + 'B'
  if (value >= 1_000_000) return (value / 1_000_000).toFixed(2) + 'M'
  if (value >= 1_000) return (value / 1_000).toFixed(1) + 'K'
  return String(value)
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

/** 普通用户面板：我的用量 / 套餐状态 */
export function MyUsagePage() {

  const { data: stats, isLoading: statsLoading } = useQuery<UsageStats>({
    queryKey: ['my-usage-stats'],
    queryFn: async () => {
      const res = await api.get('/api/user/stats')
      return res.data?.data ?? { today: {}, week: {}, month: {}, models: [] }
    },
  })

  const { data: status, isLoading: statusLoading } = useQuery<MyStatus>({
    queryKey: ['my-plan-status'],
    queryFn: async () => {
      const res = await api.get('/api/plan/my-status')
      return res.data?.data ?? { items: [], pack_total: 0, pack_used: 0, pack_remaining: 0 }
    },
  })

  const buckets: { key: string; label: string; value?: Bucket }[] = [
    { key: 'today', label: '今日', value: stats?.today },
    { key: 'week', label: '最近 7 天', value: stats?.week },
    { key: 'month', label: '最近 30 天', value: stats?.month },
  ]

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>我的用量</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='space-y-6'>
          {/* 用量汇总 */}
          <div className='grid gap-3 sm:grid-cols-3'>
            {buckets.map((b) => (
              <div key={b.key} className='rounded-lg border p-4'>
                <div className='text-muted-foreground text-xs'>{b.label}</div>
                <div className='mt-1 text-2xl font-semibold tabular-nums'>
                  {fmtTokens(b.value?.tokens ?? 0)}
                  <span className='text-muted-foreground ml-1 text-xs font-normal'>tokens</span>
                </div>
                <div className='text-muted-foreground mt-1 text-xs'>
                  请求 {b.value?.requests ?? 0} 次
                </div>
              </div>
            ))}
          </div>

          {/* 套餐/计费状态 */}
          <div>
            <h3 className='mb-2 text-sm font-semibold'>套餐与额度</h3>
            {statusLoading ? (
              <div className='text-muted-foreground text-sm'>加载中…</div>
            ) : (
              <div className='space-y-2'>
                {(status?.items ?? []).map((item) => (
                  <div key={item.token_id} className='rounded-lg border p-3'>
                    <div className='flex flex-wrap items-center gap-2'>
                      <span className='font-medium'>{item.token_name || `#${item.token_id}`}</span>
                      <Badge variant='outline'>{item.group || 'default'}</Badge>
                      {item.snapshot?.billing_mode && (
                        <Badge variant='outline'>{item.snapshot.billing_mode}</Badge>
                      )}
                      {item.snapshot?.blocked && (
                        <Badge variant='destructive'>额度已用尽</Badge>
                      )}
                    </div>
                    <div className='text-muted-foreground mt-1 text-xs'>
                      {item.snapshot?.plan_title
                        ? `套餐：${item.snapshot.plan_title}（到期 ${fmtTime(item.snapshot.end_at)}）`
                        : '未绑定套餐'}
                    </div>
                    {item.snapshot?.windows?.length ? (
                      <div className='mt-2 flex flex-wrap gap-3'>
                        {item.snapshot.windows.map((w) => (
                          <div key={w.kind} className='text-xs'>
                            <span className='text-muted-foreground'>
                              {WINDOW_LABEL[w.kind] ?? w.kind}：
                            </span>
                            <span className='tabular-nums'>
                              {fmtTokens(w.used)} / {fmtTokens(w.limit)}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ))}
                {(status?.items ?? []).length === 0 && (
                  <div className='text-muted-foreground text-sm'>暂无密钥</div>
                )}
              </div>
            )}
            {(status?.pack_total ?? 0) > 0 && (
              <div className='mt-2 text-sm'>
                <span className='text-muted-foreground'>叠加包额度：</span>
                <span className='tabular-nums'>
                  {fmtTokens(status?.pack_used ?? 0)} / {fmtTokens(status?.pack_total ?? 0)}
                </span>
                <span className='text-muted-foreground ml-2'>
                  （剩余 {fmtTokens(status?.pack_remaining ?? 0)}）
                </span>
              </div>
            )}
          </div>

          {/* 模型分布 */}
          <div>
            <h3 className='mb-2 text-sm font-semibold'>近 30 天模型用量</h3>
            <div className='overflow-x-auto rounded-lg border'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>模型</TableHead>
                    <TableHead className='text-right'>Tokens</TableHead>
                    <TableHead className='text-right'>请求数</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {statsLoading ? (
                    <TableRow>
                      <TableCell colSpan={3} className='text-muted-foreground py-6 text-center text-sm'>
                        加载中…
                      </TableCell>
                    </TableRow>
                  ) : (stats?.models ?? []).length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={3} className='text-muted-foreground py-6 text-center text-sm'>
                        暂无数据
                      </TableCell>
                    </TableRow>
                  ) : (
                    (stats?.models ?? []).map((m) => (
                      <TableRow key={m.model_name}>
                        <TableCell className='font-medium'>{m.model_name}</TableCell>
                        <TableCell className='text-right tabular-nums'>
                          {fmtTokens(m.tokens)}
                        </TableCell>
                        <TableCell className='text-right tabular-nums'>{m.requests}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </div>
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
