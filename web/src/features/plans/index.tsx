import { Link } from '@tanstack/react-router'
import { confirmDialog } from '@/components/confirm-dialog-service'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { SectionPageLayout } from '@/components/layout'
import { DataTableBulkActions, DataTablePage, useDataTable } from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  deletePlan,
  fetchPlans,
  savePlan,
  type Plan,
} from './api'

import { fromM, formatM, toM } from './format'
import { SubscriptionsContent } from './subscriptions'
import { useSystemConfigStore } from '@/stores/system-config-store'

function fmtTokens(value: number): string {
  return value ? formatM(value) : '不限'
}

const EMPTY: Partial<Plan> = {
  title: '',
  billing_type: 'token',
  wallet_quota: 0,
  window_5h: 0,
  window_1d: 0,
  window_7d: 0,
  window_30d: 0,
  cache_ratio: 1,
  model_scope: '',
  group_scope: '',
  status: 1,
}

/** 管理端套餐模板管理 */
export function PlansPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [tab, setTab] = useState<'plans' | 'subs'>(() =>
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('tab') === 'subs'
      ? 'subs'
      : 'plans'
  )
  const switchTab = (next: 'plans' | 'subs') => {
    setTab(next)
    const url = new URL(window.location.href)
    if (next === 'subs') url.searchParams.set('tab', 'subs')
    else url.searchParams.delete('tab')
    window.history.replaceState({}, '', url.toString())
  }
  const [editing, setEditing] = useState<Partial<Plan> | null>(null)
  // 窗口额度用文本编辑，允许清空后重新输入（数字受控时删 0 会被重置，无法自定义）
  const quotaPerUnit = useSystemConfigStore(
    (state) => state.config.currency?.quotaPerUnit || 500000
  )
  const [walletUsdText, setWalletUsdText] = useState('')
  const [columnFilters, setColumnFilters] = useState<{ id: string; value: unknown }[]>([])
  const [windowText, setWindowText] = useState<Record<string, string>>({})
  const initWindowText = (plan?: Partial<Plan>) => {
    const next: Record<string, string> = {}
    for (const key of ['window_5h', 'window_1d', 'window_7d', 'window_30d']) {
      const value = Number((plan as Record<string, unknown> | undefined)?.[key] ?? 0)
      next[key] = value ? String(toM(value)) : ''
    }
    setWindowText(next)
    const walletQuota = Number(plan?.wallet_quota ?? 0)
    setWalletUsdText(walletQuota > 0 ? String(Number((walletQuota / quotaPerUnit).toFixed(4))) : '')
  }
  const [saving, setSaving] = useState(false)

  const { data: plans = [], isLoading } = useQuery({
    queryKey: ['plans'],
    queryFn: fetchPlans,
  })

  const submit = async () => {
    if (!editing?.title?.trim()) {
      toast.error(t('Plan name is required'))
      return
    }
    setSaving(true)
    try {
      const payload: Partial<Plan> & { wallet_balance_usd?: number } = {
        ...editing,
        wallet_balance_usd: Number(walletUsdText) || 0,
      }
      await savePlan(payload)
      toast.success(t('Saved'))
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['plans'] }),
        queryClient.invalidateQueries({ queryKey: ['token-plan-status'] }),
        queryClient.invalidateQueries({ queryKey: ['plan-quota-overview'] }),
        queryClient.invalidateQueries({ queryKey: ['billing-overview'] }),
      ])
      setEditing(null)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (plan: Plan) => {
    try {
      await deletePlan(plan.id)
      toast.success(t('Deleted'))
      await queryClient.invalidateQueries({ queryKey: ['plans'] })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <>
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Plans')}</SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        {tab === 'plans' && (
          <>
            <Button size='sm' variant='outline' render={<Link to='/plans/report' />}>
              {t('Usage report')}
            </Button>
            <Button size='sm' onClick={() => {
              setEditing({ ...EMPTY })
              initWindowText()
            }}>
              <Plus className='mr-1 size-4' />
              {t('New plan')}
            </Button>
          </>
        )}
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <div className='bg-muted/70 mb-3 inline-flex rounded-lg p-0.5'>
          {([
            ['plans', t('Plan templates')],
            ['subs', t('Subscription details')],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type='button'
              onClick={() => switchTab(key)}
              className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition ${
                tab === key
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'subs' ? (
          <SubscriptionsContent />
        ) : (
        <PlansTable
          plans={plans}
          isLoading={isLoading}
          quotaPerUnit={quotaPerUnit}
          columnFilters={columnFilters}
          onColumnFiltersChange={setColumnFilters}
          onEdit={(plan) => {
            setEditing(plan)
            initWindowText(plan)
          }}
          onDelete={(plan) => void remove(plan)}
        />
        )}
      </SectionPageLayout.Content>
    </SectionPageLayout>

      <Dialog
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        title={editing?.id ? t('Edit plan') : t('New plan')}
        description={'按 Token 量使用滚动窗口限额；按钱包余额按实际消费扣减至用完'}
        footer={
          <Button onClick={() => void submit()} disabled={saving}>
            {t('Save')}
          </Button>
        }
      >
        {editing && (
          <div className='grid gap-3'>
            <label className='grid gap-1.5'>
              <span className='text-sm font-medium'>{t('Name')}</span>
              <input
                value={editing.title ?? ''}
                onChange={(event) => setEditing({ ...editing, title: event.target.value })}
                className='border-border bg-background h-8 rounded-md border px-2 text-sm'
              />
            </label>
            <label className='grid gap-1.5'>
              <span className='text-sm font-medium'>{'计费方式'}</span>
              <select
                value={editing.billing_type ?? 'token'}
                onChange={(event) =>
                  setEditing({ ...editing, billing_type: event.target.value as 'token' | 'wallet' })
                }
                className='border-border bg-background h-8 rounded-md border px-2 text-sm'
              >
                <option value='token'>{'按 Token 量'}</option>
                <option value='wallet'>{'钱包余额'}</option>
              </select>
            </label>
            {(editing.billing_type ?? 'token') === 'wallet' && (
              <label className='grid gap-1.5'>
                <span className='text-sm font-medium'>{'钱包余额（USD）'}</span>
                <input
                  type='text'
                  inputMode='decimal'
                  placeholder='0.00'
                  value={walletUsdText}
                  onChange={(event) => {
                    const raw = event.target.value.replace(/[^\d.]/g, '')
                    setWalletUsdText(raw)
                    const usd = raw === '' ? 0 : Number(raw)
                    setEditing({
                      ...editing,
                      wallet_quota: Math.round((Number.isFinite(usd) ? usd : 0) * quotaPerUnit),
                    })
                  }}
                  className='border-border bg-background h-8 w-full rounded-md border px-2 text-sm tabular-nums'
                />
                <span className='text-muted-foreground text-[11px]'>
                  {'钱包余额套餐按实际消费扣减，用完为止，不按滚动窗口计算'}
                </span>
              </label>
            )}
            {(editing.billing_type ?? 'token') === 'token' && (
            <div className='grid grid-cols-2 gap-3'>
              {[
                ['window_5h', '5h'],
                ['window_1d', '1d'],
                ['window_7d', '7d'],
                ['window_30d', '30d'],
              ].map(([key, label]) => (
                <label key={key} className='grid gap-1.5'>
                  <span className='text-sm font-medium'>{label} Token (M)</span>
                  <div className='relative'>
                    <input
                      type='text'
                      inputMode='decimal'
                      placeholder='0'
                      value={windowText[key] ?? ''}
                      onChange={(event) => {
                        let raw = event.target.value.replace(/[^\d.]/g, '')
                        raw = raw.replace(/^0+(?=\d)/, '')
                        setWindowText((prev) => ({ ...prev, [key]: raw }))
                        const num = raw === '' || raw === '.' ? 0 : Number(raw)
                        setEditing({
                          ...editing,
                          [key]: fromM(Number.isFinite(num) ? num : 0),
                        })
                      }}
                      className='border-border bg-background h-8 w-full rounded-md border px-2 pr-8 text-sm tabular-nums'
                    />
                    <span className='text-muted-foreground pointer-events-none absolute inset-y-0 right-2 flex items-center text-xs'>
                      M
                    </span>
                  </div>
                </label>
              ))}
            </div>
            )}
            <div className='grid grid-cols-2 gap-3'>
              <label className='grid gap-1.5'>
                <span className='text-sm font-medium'>{t('Cache ratio')}</span>
                <input
                  type='number'
                  min={0}
                  max={1}
                  step={0.1}
                  value={Number(editing.cache_ratio ?? 1)}
                  onChange={(event) =>
                    setEditing({
                      ...editing,
                      cache_ratio: Math.max(0, Math.min(1, Number(event.target.value) || 0)),
                    })
                  }
                  className='border-border bg-background h-8 rounded-md border px-2 text-sm tabular-nums'
                />
                <span className='text-muted-foreground text-[11px]'>
                  {t('1 = cache tokens fully counted, 0.1 = 10%')}
                </span>
              </label>
              <label className='grid gap-1.5'>
                <span className='text-sm font-medium'>{t('Enabled')}</span>
                <select
                  value={editing.status ?? 1}
                  onChange={(event) => setEditing({ ...editing, status: Number(event.target.value) })}
                  className='border-border bg-background h-8 rounded-md border px-2 text-sm'
                >
                  <option value={1}>{t('Enabled')}</option>
                  <option value={0}>{t('Disabled')}</option>
                </select>
              </label>
            </div>
          </div>
        )}
      </Dialog>
    </>
  )
}


function PlansTable(props: {
  plans: Plan[]
  isLoading: boolean
  quotaPerUnit: number
  columnFilters: { id: string; value: unknown }[]
  onColumnFiltersChange: (filters: { id: string; value: unknown }[]) => void
  onEdit: (plan: Plan) => void
  onDelete: (plan: Plan) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState(false)

  const columns = useMemo<ColumnDef<Plan>[]>(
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
        accessorKey: 'title',
        header: t('Name'),
        size: 220,
        meta: { label: t('Name'), mobileTitle: true },
        cell: ({ row }) => <span className='font-medium'>{row.original.title}</span>,
      },
      {
        id: 'billing_type',
        accessorFn: (plan) => ((plan.billing_type ?? 'token') === 'wallet' ? 'wallet' : 'token'),
        header: () => '计费方式',
        size: 110,
        filterFn: (row, id, value) => String(row.getValue(id)) === String(value),
        meta: { label: '计费方式' },
        cell: ({ row }) => {
          const isWallet = (row.original.billing_type ?? 'token') === 'wallet'
          return <Badge variant={isWallet ? 'default' : 'secondary'}>{isWallet ? '钱包余额' : '按 Token 量'}</Badge>
        },
      },
      {
        id: 'window_5h',
        accessorKey: 'window_5h',
        header: () => <span className='block text-right'>5h</span>,
        size: 100,
        meta: { label: '5h' },
        cell: ({ row }) => {
          const isWallet = (row.original.billing_type ?? 'token') === 'wallet'
          return <span className='block text-right tabular-nums'>{isWallet ? '—' : fmtTokens(row.original.window_5h)}</span>
        },
      },
      {
        id: 'window_1d',
        accessorKey: 'window_1d',
        header: () => <span className='block text-right'>1d</span>,
        size: 100,
        meta: { label: '1d' },
        cell: ({ row }) => {
          const isWallet = (row.original.billing_type ?? 'token') === 'wallet'
          return <span className='block text-right tabular-nums'>{isWallet ? '—' : fmtTokens(row.original.window_1d)}</span>
        },
      },
      {
        id: 'window_7d',
        accessorKey: 'window_7d',
        header: () => <span className='block text-right'>7d</span>,
        size: 100,
        meta: { label: '7d' },
        cell: ({ row }) => {
          const isWallet = (row.original.billing_type ?? 'token') === 'wallet'
          return <span className='block text-right tabular-nums'>{isWallet ? '—' : fmtTokens(row.original.window_7d)}</span>
        },
      },
      {
        id: 'window_30d',
        accessorKey: 'window_30d',
        header: () => <span className='block text-right'>30d</span>,
        size: 100,
        meta: { label: '30d' },
        cell: ({ row }) => {
          const isWallet = (row.original.billing_type ?? 'token') === 'wallet'
          return <span className='block text-right tabular-nums'>{isWallet ? '—' : fmtTokens(row.original.window_30d)}</span>
        },
      },
      {
        id: 'wallet',
        header: () => <span className='block text-right'>钱包余额</span>,
        size: 110,
        meta: { label: '钱包余额' },
        cell: ({ row }) => {
          const isWallet = (row.original.billing_type ?? 'token') === 'wallet'
          const usd = Number(row.original.wallet_quota ?? 0) / (props.quotaPerUnit || 500000)
          return <span className='block text-right tabular-nums'>{isWallet ? `$${usd.toFixed(2)}` : '—'}</span>
        },
      },
      {
        id: 'cache_ratio',
        accessorKey: 'cache_ratio',
        header: () => <span className='block text-right'>{t('Cache ratio')}</span>,
        size: 100,
        meta: { label: t('Cache ratio') },
        cell: ({ row }) => (
          <span className='block text-right tabular-nums'>{Math.round((row.original.cache_ratio ?? 1) * 100)}%</span>
        ),
      },
      {
        id: 'status',
        accessorFn: (plan) => (plan.status === 1 ? 'enabled' : 'disabled'),
        header: t('Status'),
        size: 90,
        filterFn: (row, id, value) => String(row.getValue(id)) === String(value),
        meta: { label: t('Status') },
        cell: ({ row }) => (
          <Badge variant={row.original.status === 1 ? 'secondary' : 'outline'}>
            {row.original.status === 1 ? t('Enabled') : t('Disabled')}
          </Badge>
        ),
      },
      {
        id: 'actions',
        header: () => <span className='block text-right'>{t('Actions')}</span>,
        size: 100,
        enableSorting: false,
        enableHiding: false,
        meta: { label: t('Actions'), mobileHidden: true, pinned: 'right' as const },
        cell: ({ row }) => (
          <div className='flex justify-end gap-1'>
            <Button
              size='icon'
              variant='ghost'
              onClick={() => props.onEdit(row.original)}
              aria-label={t('Edit plan')}
              title={t('Edit plan')}
            >
              <Pencil className='size-4' />
            </Button>
            <Button
              size='icon'
              variant='ghost'
              className='text-destructive'
              onClick={() => props.onDelete(row.original)}
              aria-label={t('Delete')}
              title={t('Delete')}
            >
              <Trash2 className='size-4' />
            </Button>
          </div>
        ),
      },
    ],
    [props, t]
  )

  const { table } = useDataTable({
    data: props.plans,
    columns,
    getRowId: (plan) => String(plan.id),
    enableRowSelection: true,
    enableColumnResizing: true,
    columnVisibilityStorageKey: 'plans:templates:column-visibility',
    columnSizingStorageKey: 'plans:templates:column-sizing',
    columnFilters: props.columnFilters as never,
    onColumnFiltersChange: props.onColumnFiltersChange as never,
    initialPagination: { pageIndex: 0, pageSize: 20 },
  })

  const runBulk = async (action: 'enable' | 'disable' | 'delete') => {
    const rows = table.getSelectedRowModel().rows.map((row) => row.original)
    if (rows.length === 0) return
    if (action === 'delete') {
      const ok = await confirmDialog({
        title: '确认删除',
        desc: `确认删除所选 ${rows.length} 个套餐？仍有生效订阅的套餐会被跳过。`,
        confirmText: '删除',
        destructive: true,
      })
      if (!ok) return
    }
    setBusy(true)
    let ok = 0
    const errors: string[] = []
    try {
      for (const plan of rows) {
        try {
          if (action === 'delete') await deletePlan(plan.id)
          else await savePlan({ ...plan, status: action === 'enable' ? 1 : 0 })
          ok++
        } catch (error) {
          errors.push(`${plan.title}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      if (ok > 0) toast.success(`已处理 ${ok} 个套餐`)
      if (errors.length > 0) toast.error(errors[0])
      table.resetRowSelection()
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['plans'] }),
        queryClient.invalidateQueries({ queryKey: ['token-plan-status'] }),
        queryClient.invalidateQueries({ queryKey: ['plan-quota-overview'] }),
        queryClient.invalidateQueries({ queryKey: ['billing-overview'] }),
      ])
    } finally {
      setBusy(false)
    }
  }

  return (
    <DataTablePage
      table={table}
      columns={columns}
      isLoading={props.isLoading}
      emptyTitle={t('No plans yet')}
      applyHeaderSize
      fixedHeight={false}
      paginationInFooter={false}
      toolbarProps={{
        searchPlaceholder: '搜索套餐名称…',
        searchKey: 'title',
        filters: [
          {
            columnId: 'billing_type',
            title: '计费方式',
            singleSelect: true,
            options: [
              { label: '按 Token 量', value: 'token' },
              { label: '钱包余额', value: 'wallet' },
            ],
          },
          {
            columnId: 'status',
            title: t('Status'),
            singleSelect: true,
            options: [
              { label: t('Enabled'), value: 'enabled' },
              { label: t('Disabled'), value: 'disabled' },
            ],
          },
        ],
        onReset: () => props.onColumnFiltersChange([]),
      }}
      bulkActions={
        <DataTableBulkActions table={table} entityName='plan'>
          <Button size='sm' variant='outline' disabled={busy} onClick={() => void runBulk('enable')}>
            批量启用
          </Button>
          <Button size='sm' variant='outline' disabled={busy} onClick={() => void runBulk('disable')}>
            批量禁用
          </Button>
          <Button size='sm' variant='destructive' disabled={busy} onClick={() => void runBulk('delete')}>
            批量删除
          </Button>
        </DataTableBulkActions>
      }
    />
  )
}
