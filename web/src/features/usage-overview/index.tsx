import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatLogQuota } from '@/lib/format'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import {
  fetchUsageOverview,
  type UsageOverviewData,
  type UsageOverviewMetric,
} from './api'

const RANGES = [
  { days: 1, label: '1 day' },
  { days: 7, label: '7 days' },
  { days: 14, label: '14 days' },
  { days: 29, label: '29 days' },
] as const

const numberFormat = new Intl.NumberFormat()

/** token 数自适应单位：<1K 原值，1K 起 K，1M 起 M，1B 起 B */
function formatTokens(value: number): string {
  const n = Math.round(value ?? 0)
  if (n < 1_000) return String(n)
  if (n < 1_000_000) return `${(n / 1_000).toFixed(n < 10_000 ? 1 : 0)}K`
  if (n < 1_000_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  return `${(n / 1_000_000_000).toFixed(2)}B`
}

/** 请求数等计数保持千分位 */
function formatCount(value: number): string {
  return numberFormat.format(Math.round(value ?? 0))
}

function formatRate(rate: number): string {
  return `${((rate ?? 0) * 100).toFixed(1)}%`
}

function formatDay(seconds: number): string {
  if (!seconds) return '-'
  return new Date(seconds * 1000).toLocaleDateString()
}

/** One grouping table: label column plus the shared metric columns. */
function UsageTable(props: {
  title: string
  rows: UsageOverviewMetric[]
  firstColumn: string
  showLastUsed?: boolean
}) {
  const { t } = useTranslation()
  const columns = props.showLastUsed ? 8 : 7
  return (
    <Card className='mt-4'>
      <CardHeader>
        <CardTitle className='text-sm font-medium'>{props.title}</CardTitle>
      </CardHeader>
      <CardContent className='overflow-x-auto'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{props.firstColumn}</TableHead>
              <TableHead className='text-right'>{t('Requests')}</TableHead>
              <TableHead className='text-right'>{t('Input tokens')}</TableHead>
              <TableHead className='text-right'>{t('Output tokens')}</TableHead>
              <TableHead className='text-right'>{t('Cache tokens')}</TableHead>
              <TableHead className='text-right'>{t('Total tokens')}</TableHead>
              <TableHead className='text-right'>{t('Cost')}</TableHead>
              {props.showLastUsed ? (
                <TableHead className='text-right'>{t('Last active')}</TableHead>
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {props.rows.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={columns}
                  className='text-muted-foreground py-6 text-center text-sm'
                >
                  {t('No usage in this range')}
                </TableCell>
              </TableRow>
            ) : (
              props.rows.map((row) => (
                <TableRow key={row.label}>
                  <TableCell className='max-w-[16rem] truncate font-medium'>
                    {row.label}
                  </TableCell>
                  <TableCell className='text-right tabular-nums'>
                    {formatCount(row.requests)}
                  </TableCell>
                  <TableCell className='text-right tabular-nums'>
                    {formatTokens(row.prompt_tokens)}
                  </TableCell>
                  <TableCell className='text-right tabular-nums'>
                    {formatTokens(row.completion_tokens)}
                  </TableCell>
                  <TableCell className='text-right tabular-nums'>
                    {formatTokens(row.cache_tokens)}
                    <span className='text-muted-foreground ml-1 text-xs'>
                      {formatRate(row.cache_hit_rate)}
                    </span>
                  </TableCell>
                  <TableCell className='text-right tabular-nums'>
                    {formatTokens(row.total_tokens)}
                  </TableCell>
                  <TableCell className='text-right tabular-nums'>
                    {formatLogQuota(row.quota)}
                  </TableCell>
                  {props.showLastUsed ? (
                    <TableCell className='text-muted-foreground text-right text-xs'>
                      {formatDay(row.last_used_at)}
                    </TableCell>
                  ) : null}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}

/** 表格 + 指标卡本体；数据看板的「Token 数据」sheet 直接复用它。 */
export function UsageOverviewContent() {
  const { t } = useTranslation()
  const role = useAuthStore((s) => s.auth.user?.role ?? 0)
  const isAdmin = role >= ROLE.ADMIN
  const [rangeDays, setRangeDays] = useState<number>(7)
  const [data, setData] = useState<UsageOverviewData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (days: number) => {
    setLoading(true)
    setError(null)
    try {
      const end = Math.floor(Date.now() / 1000)
      const start = end - days * 24 * 60 * 60
      // 管理员看全量（按用户维度汇总）；普通用户只看自己名下的密钥。
      setData(await fetchUsageOverview(start, end, !isAdmin))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [isAdmin])

  useEffect(() => {
    void load(rangeDays)
  }, [load, rangeDays])

  const totals = data?.totals
  const cards = useMemo(
    () => [
      { label: t('Active users'), value: formatTokens(totals?.users ?? 0) },
      { label: t('Requests'), value: formatCount(totals?.requests ?? 0) },
      { label: t('Input tokens'), value: formatTokens(totals?.prompt_tokens ?? 0) },
      {
        label: t('Output tokens'),
        value: formatTokens(totals?.completion_tokens ?? 0),
      },
      {
        label: t('Cache tokens'),
        value: `${formatTokens(totals?.cache_tokens ?? 0)} · ${formatRate(totals?.cache_hit_rate ?? 0)}`,
      },
      { label: t('Total cost'), value: formatLogQuota(totals?.quota ?? 0) },
    ],
    [t, totals]
  )

  return (
    <div className='space-y-3'>
      <div className='flex flex-wrap items-center gap-2'>
        <Badge variant={loading ? 'outline' : 'secondary'}>
          {loading ? t('Loading') : t('Live data')}
        </Badge>
          {RANGES.map((range) => (
            <Button
              key={range.days}
              size='sm'
              variant={rangeDays === range.days ? 'secondary' : 'ghost'}
              onClick={() => setRangeDays(range.days)}
            >
              {t(range.label)}
            </Button>
          ))}
        </div>

        {error ? (
          <div className='text-destructive mt-3 text-sm'>{error}</div>
        ) : null}

        <div className='mt-3 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6'>
          {cards.map((card) => (
            <Card key={card.label}>
              <CardHeader className='pb-2'>
                <CardTitle className='text-muted-foreground text-xs font-normal'>
                  {card.label}
                </CardTitle>
              </CardHeader>
              <CardContent className='text-xl font-semibold tabular-nums'>
                {card.value}
              </CardContent>
            </Card>
          ))}
        </div>

        <UsageTable
          title={t('By user')}
          rows={data?.by_user ?? []}
          firstColumn={t('User')}
          showLastUsed
        />
        <UsageTable
          title={t('By model')}
          rows={data?.by_model ?? []}
          firstColumn={t('Model')}
        />
        <UsageTable
          title={t('By channel')}
          rows={data?.by_channel ?? []}
          firstColumn={t('Channel')}
        />
    </div>
  )
}

/** 独立页面版（旧入口），复用同一份内容 */
export function UsageOverview() {
  const { t } = useTranslation()
  return (
    <SectionPageLayout fixedContent>
      <SectionPageLayout.Title>
        <span className='flex items-center gap-2'>{t('User Token Overview')}</span>
      </SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <UsageOverviewContent />
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
