import { Link } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/dialog'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  deletePlan,
  fetchPlans,
  savePlan,
  type Plan,
} from './api'

import { fromM, formatM, toM } from './format'
import { SubscriptionsContent } from './subscriptions'
import { ColumnResizer, useColumnResize } from '@/hooks/use-column-resize'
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
  const planColumns = ['name', 'type', 'w5h', 'w1d', 'w7d', 'w30d', 'wallet', 'cache', 'status', 'actions']
  const quotaPerUnit = useSystemConfigStore(
    (state) => state.config.currency?.quotaPerUnit || 500000
  )
  const [walletUsdText, setWalletUsdText] = useState('')
  const { ColGroup, resizerProps, tableStyle } = useColumnResize('plan-templates', planColumns)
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
        <div className='overflow-x-auto rounded-lg border'>
          <Table style={tableStyle}>
            <ColGroup />
            <TableHeader>
              <TableRow>
                <TableHead className='relative'>{t('Name')}<ColumnResizer {...resizerProps('name')} /></TableHead>
                <TableHead className='relative'>{t('Billing type')}<ColumnResizer {...resizerProps('type')} /></TableHead>
                <TableHead className='relative text-right'>5h<ColumnResizer {...resizerProps('w5h')} /></TableHead>
                <TableHead className='relative text-right'>1d<ColumnResizer {...resizerProps('w1d')} /></TableHead>
                <TableHead className='relative text-right'>7d<ColumnResizer {...resizerProps('w7d')} /></TableHead>
                <TableHead className='relative text-right'>30d<ColumnResizer {...resizerProps('w30d')} /></TableHead>
                <TableHead className='relative text-right'>{t('Wallet balance')}<ColumnResizer {...resizerProps('wallet')} /></TableHead>
                <TableHead className='relative text-right'>{t('Cache ratio')}<ColumnResizer {...resizerProps('cache')} /></TableHead>
                <TableHead className='relative'>{t('Status')}<ColumnResizer {...resizerProps('status')} /></TableHead>
                <TableHead className='relative text-right'>{t('Actions')}<ColumnResizer {...resizerProps('actions')} /></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow>
                  <TableCell colSpan={10} className='text-muted-foreground py-6 text-center text-sm'>
                    {t('Loading')}
                  </TableCell>
                </TableRow>
              ) : plans.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} className='text-muted-foreground py-6 text-center text-sm'>
                    {t('No plans yet')}
                  </TableCell>
                </TableRow>
              ) : (
                plans.map((plan) => {
                  const isWallet = (plan.billing_type ?? 'token') === 'wallet'
                  const walletUsd = Number(plan.wallet_quota ?? 0) / quotaPerUnit
                  return (
                  <TableRow key={plan.id}>
                    <TableCell className='font-medium'>{plan.title}</TableCell>
                    <TableCell>
                      <Badge variant={isWallet ? 'default' : 'secondary'}>
                        {isWallet ? t('Wallet balance') : t('Token quota')}
                      </Badge>
                    </TableCell>
                    <TableCell className='text-right tabular-nums'>{isWallet ? '—' : fmtTokens(plan.window_5h)}</TableCell>
                    <TableCell className='text-right tabular-nums'>{isWallet ? '—' : fmtTokens(plan.window_1d)}</TableCell>
                    <TableCell className='text-right tabular-nums'>{isWallet ? '—' : fmtTokens(plan.window_7d)}</TableCell>
                    <TableCell className='text-right tabular-nums'>{isWallet ? '—' : fmtTokens(plan.window_30d)}</TableCell>
                    <TableCell className='text-right tabular-nums'>
                      {isWallet ? `$${walletUsd.toFixed(2)}` : '—'}
                    </TableCell>
                    <TableCell className='text-right tabular-nums'>
                      {Math.round((plan.cache_ratio ?? 1) * 100)}%
                    </TableCell>
                    <TableCell>
                      <Badge variant={plan.status === 1 ? 'secondary' : 'outline'}>
                        {plan.status === 1 ? t('Enabled') : t('Disabled')}
                      </Badge>
                    </TableCell>
                    <TableCell className='text-right'>
                      <div className='flex justify-end gap-1'>
                        <Button size='icon' variant='ghost' onClick={() => {
                          setEditing(plan)
                          initWindowText(plan)
                        }}>
                          <Pencil className='size-4' />
                        </Button>
                        <Button
                          size='icon'
                          variant='ghost'
                          className='text-destructive'
                          onClick={() => void remove(plan)}
                        >
                          <Trash2 className='size-4' />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                  )
                })
              )}
            </TableBody>
          </Table>
        </div>
        )}
      </SectionPageLayout.Content>
    </SectionPageLayout>

      <Dialog
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        title={editing?.id ? t('Edit plan') : t('New plan')}
        description={t('Token quota uses rolling windows; wallet balance counts actual spend')}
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
              <span className='text-sm font-medium'>{t('Billing type')}</span>
              <select
                value={editing.billing_type ?? 'token'}
                onChange={(event) =>
                  setEditing({ ...editing, billing_type: event.target.value as 'token' | 'wallet' })
                }
                className='border-border bg-background h-8 rounded-md border px-2 text-sm'
              >
                <option value='token'>{t('Token quota')}</option>
                <option value='wallet'>{t('Wallet balance')}</option>
              </select>
            </label>
            {(editing.billing_type ?? 'token') === 'wallet' && (
              <label className='grid gap-1.5'>
                <span className='text-sm font-medium'>{t('Wallet balance (USD)')}</span>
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
                  {t('Wallet balance plan deducts actual spend until the balance runs out; no rolling windows')}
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
