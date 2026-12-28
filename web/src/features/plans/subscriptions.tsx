import { useQuery, useQueryClient } from '@tanstack/react-query'
import { confirmDialog } from '@/components/confirm-dialog-service'
import { getRouteApi } from '@tanstack/react-router'
import type { ColumnDef } from '@tanstack/react-table'
import { RefreshCw, XCircle } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  DataTableBulkActions,
  DataTablePage,
  DataTableViewOptions,
  HeaderFilterInput,
  useDataTable,
} from '@/components/data-table'
import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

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

function isRowActive(row: Row): boolean {
  const expired = row.status === 1 && row.end_at > 0 && row.end_at < Date.now() / 1000
  return row.status === 1 && !expired
}

export function SubscriptionsContent(props: { initialKeyword?: string } = {}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const quotaPerUnit = useSystemConfigStore(
    (state) => state.config.currency?.quotaPerUnit || 500000
  )
  // 默认只看生效中的订阅
  const [status, setStatus] = useState('1')
  const [keyword, setKeyword] = useState(() => props.initialKeyword ?? '')
  const [planKeyword, setPlanKeyword] = useState('')
  const [busy, setBusy] = useState(false)

  const { data: rows = [], isFetching } = useQuery({
    queryKey: ['subscription-details', status],
    refetchInterval: 60_000,
    queryFn: async () => {
      const res = await api.get<{ success: boolean; data?: Row[] }>(
        '/api/plan/subscriptions/detail',
        { params: status ? { status } : {} }
      )
      requireServerSuccess(res.data)
      return res.data.data ?? []
    },
  })

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['subscription-details'] }),
      queryClient.invalidateQueries({ queryKey: ['plan-quota-overview'] }),
      queryClient.invalidateQueries({ queryKey: ['billing-overview'] }),
      queryClient.invalidateQueries({ queryKey: ['token-plan-status'] }),
    ])
  }

  const revoke = async (row: Row) => {
    const ok = await confirmDialog({
      title: '确认撤销套餐',
      desc: `确认撤销用户「${row.user_name || `#${row.user_id}`}」的当前生效套餐？撤销后该用户将无可用套餐。`,
      confirmText: '撤销',
      destructive: true,
    })
    if (!ok) return
    try {
      const res = await api.post('/api/plan/revoke', { id: row.id })
      requireServerSuccess(res.data)
      toast.success(t('Revoked'))
      await invalidate()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const resetUsage = async (row: Row) => {
    const ok = await confirmDialog({
      title: '确认重置用量',
      desc: `确认重置用户「${row.user_name || `#${row.user_id}`}」当前周期的套餐用量？`,
      confirmText: '重置',
      destructive: true,
    })
    if (!ok) return
    try {
      const res = await api.post('/api/plan/reset', { id: row.id })
      requireServerSuccess(res.data)
      toast.success(t('Traffic reset'))
      await invalidate()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const columns = useMemo<ColumnDef<Row>[]>(
    () => [
      {
        id: 'select',
        header: ({ table }) => (
          <Checkbox
            checked={table.getIsAllPageRowsSelected()}
            indeterminate={table.getIsSomePageRowsSelected()}
            onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
            aria-label={t('Select all')}
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            disabled={!isRowActive(row.original)}
            onCheckedChange={(value) => row.toggleSelected(!!value)}
            aria-label={t('Select row')}
          />
        ),
        size: 40,
        enableSorting: false,
        enableHiding: false,
        enableResizing: false,
      },
      {
        accessorKey: 'user_name',
        header: () => (
          <HeaderFilterInput
            label={t('User')}
            value={keyword}
            onChange={setKeyword}
            placeholder='按用户名筛选'
          />
        ),
        size: 150,
        meta: { label: t('User'), mobileTitle: true },
        cell: ({ row }) => (
          <span className='font-medium'>{row.original.user_name || `#${row.original.user_id}`}</span>
        ),
      },
      {
        accessorKey: 'plan_title',
        header: () => (
          <HeaderFilterInput
            label={t('Plan')}
            value={planKeyword}
            onChange={setPlanKeyword}
            placeholder='按套餐名筛选'
          />
        ),
        size: 180,
        meta: { label: t('Plan') },
      },
      {
        id: 'status',
        accessorKey: 'status',
        header: t('Status'),
        size: 90,
        meta: { label: t('Status') },
        cell: ({ row }) => {
          const expired = row.original.status === 1 && row.original.end_at > 0 && row.original.end_at < Date.now() / 1000
          const active = row.original.status === 1 && !expired
          return expired ? (
            <Badge variant='outline'>{t('Expired')}</Badge>
          ) : active ? (
            row.original.blocked ? (
              <Badge variant='destructive'>{t('Exhausted')}</Badge>
            ) : (
              <Badge variant='secondary'>{t('Active')}</Badge>
            )
          ) : (
            <Badge variant='outline'>{t('Revoked')}</Badge>
          )
        },
      },
      ...(['5h', '1d', '7d', '30d'] as const).map<ColumnDef<Row>>((kind) => ({
        id: `window_${kind}`,
        header: () => <span className='block text-right'>{kind}</span>,
        size: 140,
        meta: { label: `${kind} 窗口` },
        cell: ({ row }) => {
          if (row.original.billing_type === 'wallet') {
            return <span className='text-muted-foreground block text-right text-xs'>—</span>
          }
          const window = row.original.windows.find((item) => item.kind === kind)
          if (!window || window.limit <= 0) {
            return <span className='text-muted-foreground block text-right text-xs'>不限</span>
          }
          const ratio = Math.min(1, window.used / window.limit)
          const range =
            window.start_at && window.end_at
              ? formatRange(window.start_at, window.end_at, kind)
              : undefined
          return (
            <div className='text-right text-[11px] tabular-nums' title={range ? `本周期：${range}` : undefined}>
              <div>
                <span className={ratio >= 0.9 ? 'text-destructive font-medium' : ''}>
                  {formatM(window.used)}
                </span>
                <span className='text-muted-foreground'> / {formatM(window.limit)}</span>
              </div>
              {range && (
                <div className='text-muted-foreground mt-0.5 text-[9.5px] leading-tight'>{range}</div>
              )}
            </div>
          )
        },
      })),
      {
        id: 'wallet',
        header: () => <span className='block text-right'>钱包余额</span>,
        size: 130,
        meta: { label: '钱包余额' },
        cell: ({ row }) => (
          <div className='text-right text-[11px] tabular-nums'>
            {row.original.billing_type === 'wallet' ? (
              <>
                <span
                  className={
                    (row.original.wallet_used ?? 0) >= (row.original.wallet_quota ?? 0) &&
                    (row.original.wallet_quota ?? 0) > 0
                      ? 'text-destructive font-medium'
                      : ''
                  }
                >
                  ${((row.original.wallet_used ?? 0) / quotaPerUnit).toFixed(2)}
                </span>
                <span className='text-muted-foreground'>
                  {' '}/ ${((row.original.wallet_quota ?? 0) / quotaPerUnit).toFixed(2)}
                </span>
              </>
            ) : (
              <span className='text-muted-foreground'>—</span>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'start_at',
        header: () => <span className='block text-right'>{t('Start')}</span>,
        size: 110,
        meta: { label: t('Start') },
        cell: ({ row }) => (
          <span className='text-muted-foreground block text-right text-xs tabular-nums'>
            {formatDate(row.original.start_at)}
          </span>
        ),
      },
      {
        accessorKey: 'end_at',
        header: () => <span className='block text-right'>{t('Expires')}</span>,
        size: 110,
        meta: { label: t('Expires') },
        cell: ({ row }) => (
          <span className='text-muted-foreground block text-right text-xs tabular-nums'>
            {formatDate(row.original.end_at)}
          </span>
        ),
      },
      {
        id: 'actions',
        header: () => <span className='block text-right'>{t('Actions')}</span>,
        size: 150,
        enableSorting: false,
        enableHiding: false,
        meta: { label: t('Actions'), mobileHidden: true, pinned: 'right' as const },
        cell: ({ row }) =>
          isRowActive(row.original) ? (
            <div className='flex items-center justify-end gap-1'>
              <Button
                size='sm'
                variant='ghost'
                className='h-7 gap-1 px-2 text-xs'
                onClick={() => void resetUsage(row.original)}
                title={t('Reset current cycle usage')}
                aria-label={t('Reset current cycle usage')}
              >
                <RefreshCw className='size-3.5' />
                {t('Reset')}
              </Button>
              <Button
                size='sm'
                variant='ghost'
                className='text-destructive h-7 gap-1 px-2 text-xs'
                onClick={() => void revoke(row.original)}
                title={t('Revoke subscription')}
                aria-label={t('Revoke subscription')}
              >
                <XCircle className='size-3.5' />
                {t('Revoke')}
              </Button>
            </div>
          ) : (
            <span className='text-muted-foreground block text-right text-xs'>—</span>
          ),
      },
    ],
    [keyword, planKeyword, quotaPerUnit, t]
  )

  const filteredRows = useMemo(
    () =>
      rows.filter(
        (row) =>
          (!keyword || row.user_name.toLowerCase().includes(keyword.toLowerCase())) &&
          (!planKeyword || row.plan_title.toLowerCase().includes(planKeyword.toLowerCase()))
      ),
    [rows, keyword, planKeyword]
  )

  const { table } = useDataTable({
    data: filteredRows,
    columns,
    getRowId: (row) => String(row.id),
    enableRowSelection: (row) => row.original.status === 1,
    enableColumnResizing: true,
    columnVisibilityStorageKey: 'plans:subscriptions:column-visibility',
    columnSizingStorageKey: 'plans:subscriptions:column-sizing',
    initialPagination: { pageIndex: 0, pageSize: 20 },
  })

  const filteredCount = table.getFilteredRowModel().rows.length

  const runBulk = async (action: 'reset' | 'revoke') => {
    const selected = table
      .getSelectedRowModel()
      .rows.map((row) => row.original)
      .filter(isRowActive)
    if (selected.length === 0) return
    if (action === 'revoke') {
      const ok = await confirmDialog({
        title: '确认撤销套餐',
        desc: `确认撤销所选的 ${selected.length} 份生效套餐？撤销后对应用户将无可用套餐。`,
        confirmText: '撤销',
        destructive: true,
      })
      if (!ok) return
    }
    setBusy(true)
    let ok = 0
    const errors: string[] = []
    try {
      for (const row of selected) {
        try {
          const res = await api.post(action === 'reset' ? '/api/plan/reset' : '/api/plan/revoke', { id: row.id })
          requireServerSuccess(res.data)
          ok++
        } catch (error) {
          errors.push(`${row.user_name || `#${row.user_id}`}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      if (ok > 0) {
        toast.success(action === 'reset' ? `已重置 ${ok} 份套餐流量` : `已撤销 ${ok} 份套餐`)
      }
      if (errors.length > 0) toast.error(errors[0])
      table.resetRowSelection()
      await invalidate()
    } finally {
      setBusy(false)
    }
  }

  const toolbar = (
    <div className='flex flex-wrap items-center gap-2'>
      <div className='bg-muted/70 inline-flex rounded-lg p-0.5'>
        {STATUS_FILTERS.map((item) => (
          <button
            key={item.value}
            type='button'
            onClick={() => {
              setStatus(item.value)
              table.resetRowSelection()
            }}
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
        {filteredCount} {t('records')}
      </span>
      <div className='ms-auto'>
        <DataTableViewOptions table={table} />
      </div>
    </div>
  )

  return (
    <>
      <DataTablePage
        table={table}
        columns={columns}
        isLoading={isFetching && rows.length === 0}
        isFetching={isFetching}
        emptyTitle={t('No subscriptions')}
        applyHeaderSize
        fixedHeight={false}
        paginationInFooter={false}
        toolbar={toolbar}
        bulkActions={
          <DataTableBulkActions table={table} entityName='subscription'>
            <Button size='sm' variant='outline' disabled={busy} onClick={() => void runBulk('reset')}>
              批量重置流量
            </Button>
            <Button size='sm' variant='destructive' disabled={busy} onClick={() => void runBulk('revoke')}>
              批量撤销套餐
            </Button>
          </DataTableBulkActions>
        }
      />
    </>
  )
}

/** 独立路由版本（保留深链兼容） */
const subscriptionsRoute = getRouteApi('/_authenticated/subscriptions')

export function SubscriptionsPage() {
  const search = subscriptionsRoute.useSearch()
  const { t } = useTranslation()
  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Subscription details')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <SubscriptionsContent initialKeyword={search.keyword} />
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
