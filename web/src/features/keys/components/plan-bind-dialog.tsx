import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/dialog'
import { formatM, fromM, toM } from '@/features/plans/format'
import {
  assignBilling,
  assignPlan,
  fetchPlans,
  fetchUserPlanStatus,
  savePlan,
  type BillingMode,
} from '@/features/plans/api'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { useSystemConfigStore } from '@/stores/system-config-store'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  userIds: number[]
  userLabel?: string
}

const MODES: Array<{ value: BillingMode; label: string; hint: string }> = [
  { value: 'plan', label: '套餐窗口', hint: '按 5h / 1d / 7d / 30d 周期限额' },
  { value: 'token_pack', label: '一次性 Token 包', hint: '固定额度，用完为止' },
  { value: 'wallet', label: '钱包余额', hint: '按模型价格实时扣减余额' },
]

/** 管理员设置用户计费模式：套餐窗口 / 一次性 Token 包 / 钱包余额（用户名下所有密钥共享）。 */
export function PlanBindDialog(props: Props) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [mode, setMode] = useState<BillingMode>('plan')
  const [planId, setPlanId] = useState(0)
  const [validValue, setValidValue] = useState(30)
  const [validUnit, setValidUnit] = useState<'day' | 'month' | 'year' | 'forever'>('day')
  const unitDays =
    validUnit === 'day' ? 1 : validUnit === 'month' ? 30 : validUnit === 'year' ? 365 : 0
  const forever = validUnit === 'forever'
  const days = forever ? 0 : Math.max(1, Math.round(validValue * unitDays))
  const [saving, setSaving] = useState(false)
  // 内联新建：分配时发现没有合适套餐可以直接建
  const [creating, setCreating] = useState(false)
  const [winText, setWinText] = useState<Record<string, string>>({})
  const [draft, setDraft] = useState({
    title: '',
    window_5h: 0,
    window_1d: 0,
    window_7d: 0,
    window_30d: 0,
    cache_ratio: 0.1,
  })
  // 一次性 Token 包
  const [packMText, setPackMText] = useState('100')
  const [packCacheRatio, setPackCacheRatio] = useState(1)
  // 钱包余额（输入 USD，内部按 quotaPerUnit 转额度）
  const [walletUsdText, setWalletUsdText] = useState('0')
  const [statusInitialized, setStatusInitialized] = useState(false)
  const quotaPerUnit = useSystemConfigStore(
    (state) => state.config.currency?.quotaPerUnit || 500000
  )

  const { data: plans = [] } = useQuery({
    queryKey: ['plans'],
    queryFn: fetchPlans,
    enabled: props.open,
  })

  const { data: statusData } = useQuery({
    queryKey: ['user-plan-status', props.userIds.join(',')],
    queryFn: () => fetchUserPlanStatus(props.userIds),
    enabled: props.open && props.userIds.length > 0,
    staleTime: 0,
  })

  useEffect(() => {
    if (!props.open) {
      setStatusInitialized(false)
      return
    }
    if (statusInitialized || !statusData) return
    const list = Object.values(statusData)
    if (list.length > 0) {
      const first = list[0]
      const currentMode = (first.billing_mode ?? 'plan') as BillingMode
      setMode(currentMode)
      if (first.plan_id) setPlanId(first.plan_id)
      if (currentMode === 'token_pack') {
        setPackMText(String(toM(first.token_pack_total ?? 0) || 100))
        setPackCacheRatio(Number(first.token_pack_cache_ratio ?? 1))
      }
      if (currentMode === 'wallet') {
        const balance = Number(first.wallet_balance ?? 0)
        const usd = Number(first.wallet_balance_usd ?? balance / quotaPerUnit)
        setWalletUsdText(String(usd))
      }
    }
    setStatusInitialized(true)
  }, [props.open, statusData, statusInitialized, quotaPerUnit])

  const createPlan = async () => {
    if (!draft.title.trim()) {
      toast.error(t('Plan name is required'))
      return
    }
    setSaving(true)
    try {
      const res = await savePlan({ ...draft, status: 1 })
      await queryClient.invalidateQueries({ queryKey: ['plans'] })
      const created = (res as { data?: { id?: number } })?.data
      if (created?.id) setPlanId(created.id)
      setCreating(false)
      setDraft({ title: '', window_5h: 0, window_1d: 0, window_7d: 0, window_30d: 0, cache_ratio: 0.1 })
      toast.success(t('Saved'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  const submit = async () => {
    setSaving(true)
    try {
      if (mode === 'plan') {
        if (!planId) {
          toast.error(t('Please choose a plan'))
          return
        }
        const res = await assignPlan({ user_ids: props.userIds, plan_id: planId, days })
        if (!res.success) {
          toast.error(res.message || '设置失败')
          return
        }
      } else if (mode === 'token_pack') {
        const total = fromM(Number(packMText) || 0)
        if (total <= 0) {
          toast.error('Token 包额度必须大于 0')
          return
        }
        const res = await assignBilling({
          user_ids: props.userIds,
          mode: 'token_pack',
          token_pack_total: total,
          token_pack_cache_ratio: Math.max(0, Math.min(1, packCacheRatio)),
        })
        if (!res.success) {
          toast.error(res.message || '设置失败')
          return
        }
      } else {
        const usd = Number(walletUsdText)
        if (!Number.isFinite(usd) || usd < 0) {
          toast.error('钱包余额不能为负数')
          return
        }
        const res = await assignBilling({
          user_ids: props.userIds,
          mode: 'wallet',
          wallet_balance: Math.round(usd * quotaPerUnit),
          note: '设置钱包余额',
        })
        if (!res.success) {
          toast.error(res.message || '设置失败')
          return
        }
      }
      toast.success('计费模式已保存')
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['token-plan-status'] }),
        queryClient.invalidateQueries({ queryKey: ['user-plan-status'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-users'] }),
        queryClient.invalidateQueries({ queryKey: ['keys'] }),
        queryClient.invalidateQueries({ queryKey: ['api-key'] }),
        queryClient.invalidateQueries({ queryKey: ['subscription-details'] }),
        queryClient.invalidateQueries({ queryKey: ['plan-report'] }),
        queryClient.invalidateQueries({ queryKey: ['plan-quota-overview'] }),
        queryClient.invalidateQueries({ queryKey: ['billing-overview'] }),
      ])
      props.onOpenChange(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  const walletQuota = Math.round((Number(walletUsdText) || 0) * quotaPerUnit)

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title='设置计费模式'
      description={
        props.userLabel
          ? `${props.userLabel} · ${props.userIds.length} 位用户`
          : `已选择 ${props.userIds.length} 位用户`
      }
      footer={
        <Button onClick={() => void submit()} disabled={saving}>
          {t('Save')}
        </Button>
      }
    >
      <div className='grid gap-3'>
        <p className='text-muted-foreground text-xs'>
          计费模式按用户设置：用户名下所有密钥共享同一计费账户，保存后立即生效。
        </p>
        <div className='grid grid-cols-3 gap-2'>
          {MODES.map((item) => (
            <button
              key={item.value}
              type='button'
              onClick={() => setMode(item.value)}
              className={`rounded-md border px-2 py-2 text-left text-xs transition ${
                mode === item.value ? 'border-primary bg-primary/5' : 'hover:bg-muted/50'
              }`}
            >
              <div className='font-medium'>{item.label}</div>
              <div className='text-muted-foreground mt-0.5 text-[10px]'>{item.hint}</div>
            </button>
          ))}
        </div>

        {mode === 'plan' && (
          <div className='grid gap-3'>
            <div className='grid gap-1.5'>
              <div className='flex items-center justify-between'>
                <span className='text-sm font-medium'>{t('Plan')}</span>
                <button
                  type='button'
                  onClick={() => {
                    setCreating((prev) => {
                      if (!prev) setWinText({})
                      return !prev
                    })
                  }}
                  className='text-primary hover:bg-primary/5 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs'
                >
                  <Plus className='size-3.5' />
                  {t('New plan')}
                </button>
              </div>

              {creating && (
                <div className='bg-muted/40 space-y-2 rounded-md border p-2'>
                  <input
                    value={draft.title}
                    onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                    placeholder={t('Plan name')}
                    className='border-border bg-background h-8 w-full rounded-md border px-2 text-xs'
                  />
                  <div className='grid grid-cols-2 gap-2'>
                    {([
                      ['window_5h', '5h'],
                      ['window_1d', '1d'],
                      ['window_7d', '7d'],
                      ['window_30d', '30d'],
                    ] as const).map(([key, label]) => (
                      <label key={key} className='flex items-center gap-1 text-[11px]'>
                        <span className='text-muted-foreground w-8 shrink-0'>{label}</span>
                        <div className='relative min-w-0 flex-1'>
                          <input
                            type='text'
                            inputMode='decimal'
                            placeholder='0'
                            value={winText[key] ?? ''}
                            onChange={(event) => {
                              let raw = event.target.value.replace(/[^\d.]/g, '')
                              raw = raw.replace(/^0+(?=\d)/, '')
                              setWinText((prev) => ({ ...prev, [key]: raw }))
                              const num = raw === '' || raw === '.' ? 0 : Number(raw)
                              setDraft({ ...draft, [key]: fromM(Number.isFinite(num) ? num : 0) })
                            }}
                            className='border-border bg-background h-7 w-full rounded-md border px-1.5 pr-5 text-[11px] tabular-nums'
                          />
                          <span className='text-muted-foreground pointer-events-none absolute inset-y-0 right-1.5 flex items-center text-[10px]'>
                            M
                          </span>
                        </div>
                      </label>
                    ))}
                  </div>
                  <label className='flex items-center gap-1 text-[11px]'>
                    <span className='text-muted-foreground w-16 shrink-0'>{t('Cache ratio')}</span>
                    <input
                      type='number'
                      min={0}
                      max={1}
                      step={0.1}
                      value={draft.cache_ratio}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          cache_ratio: Math.max(0, Math.min(1, Number(event.target.value) || 0)),
                        })
                      }
                      className='border-border bg-background h-7 w-20 rounded-md border px-1.5 text-[11px] tabular-nums'
                    />
                  </label>
                  <div className='flex justify-end gap-1.5'>
                    <Button size='sm' variant='ghost' onClick={() => setCreating(false)}>
                      {t('Cancel')}
                    </Button>
                    <Button size='sm' onClick={() => void createPlan()} disabled={saving}>
                      {t('Save')}
                    </Button>
                  </div>
                </div>
              )}

              <div className='grid gap-1.5'>
                {plans.length === 0 ? (
                  <p className='text-muted-foreground text-xs'>
                    {t('No plans yet, create one in Plans first')}
                  </p>
                ) : (
                  plans.map((plan) => (
                    <button
                      key={plan.id}
                      type='button'
                      onClick={() => setPlanId(plan.id)}
                      className={`rounded-md border px-3 py-2 text-left text-xs transition ${
                        planId === plan.id ? 'border-primary bg-primary/5' : 'hover:bg-muted/50'
                      }`}
                    >
                      <div className='font-medium'>{plan.title}</div>
                      <div className='text-muted-foreground mt-0.5 tabular-nums'>
                        {[
                          plan.window_5h > 0 ? `5h: ${formatM(plan.window_5h)}` : '',
                          plan.window_1d > 0 ? `1d: ${formatM(plan.window_1d)}` : '',
                          plan.window_7d > 0 ? `7d: ${formatM(plan.window_7d)}` : '',
                          plan.window_30d > 0 ? `30d: ${formatM(plan.window_30d)}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
            <label className='grid gap-1.5'>
              <span className='flex items-center justify-between'>
                <span className='text-sm font-medium'>{t('Valid period')}</span>
                <span className='text-muted-foreground text-[11px] tabular-nums'>
                  {forever ? t('Never expires') : `${t('Equals')} ${days} ${t('days')}`}
                </span>
              </span>
              <div className='flex gap-2'>
                {!forever && (
                  <input
                    type='number'
                    min={1}
                    value={validValue}
                    onChange={(event) => setValidValue(Math.max(1, Number(event.target.value) || 1))}
                    className='border-border bg-background h-8 min-w-0 flex-1 rounded-md border px-2 text-sm tabular-nums'
                  />
                )}
                <select
                  value={validUnit}
                  onChange={(event) => {
                    const nextUnit = event.target.value as 'day' | 'month' | 'year' | 'forever'
                    const nextDays =
                      nextUnit === 'day' ? 1 : nextUnit === 'month' ? 30 : nextUnit === 'year' ? 365 : 0
                    if (nextDays > 0 && unitDays > 0) {
                      const currentDays = validValue * unitDays
                      setValidValue(Math.max(1, Math.round(currentDays / nextDays)))
                    }
                    setValidUnit(nextUnit)
                  }}
                  className={`border-border bg-background h-8 rounded-md border px-2 text-sm ${
                    forever ? 'flex-1' : ''
                  }`}
                >
                  <option value='day'>{t('Day(s)')}</option>
                  <option value='month'>{t('Month(s)')}</option>
                  <option value='year'>{t('Year(s)')}</option>
                  <option value='forever'>{t('Unlimited (never expires)')}</option>
                </select>
              </div>
            </label>
          </div>
        )}

        {mode === 'token_pack' && (
          <div className='grid gap-3'>
            <label className='grid gap-1.5'>
              <span className='text-sm font-medium'>Token 包总额</span>
              <div className='relative'>
                <input
                  type='text'
                  inputMode='decimal'
                  value={packMText}
                  onChange={(event) => {
                    let raw = event.target.value.replace(/[^\d.]/g, '')
                    raw = raw.replace(/^0+(?=\d)/, '')
                    setPackMText(raw)
                  }}
                  placeholder='100'
                  className='border-border bg-background h-8 w-full rounded-md border px-2 pr-7 text-sm tabular-nums'
                />
                <span className='text-muted-foreground pointer-events-none absolute inset-y-0 right-2 flex items-center text-xs'>
                  M
                </span>
              </div>
              <span className='text-muted-foreground text-[11px]'>
                固定 Token 额度，不按时间重置，扣完为止；约 {formatM(fromM(Number(packMText) || 0))}
              </span>
            </label>
            <label className='grid gap-1.5'>
              <span className='flex items-center justify-between text-sm font-medium'>
                <span>缓存计入比例</span>
                <span className='text-muted-foreground text-[11px] tabular-nums'>
                  {Math.round((packCacheRatio || 0) * 100)}%
                </span>
              </span>
              <input
                type='number'
                min={0}
                max={1}
                step={0.05}
                value={packCacheRatio}
                onChange={(event) =>
                  setPackCacheRatio(Math.max(0, Math.min(1, Number(event.target.value) || 0)))
                }
                className='border-border bg-background h-8 w-full rounded-md border px-2 text-sm tabular-nums'
              />
              <span className='text-muted-foreground text-[11px]'>
                输入和输出 100% 计入；缓存读取按该比例计入。例：0.05 表示缓存 Token 按 5% 计入。
              </span>
            </label>
          </div>
        )}

        {mode === 'wallet' && (
          <div className='grid gap-3'>
            <label className='grid gap-1.5'>
              <span className='text-sm font-medium'>钱包余额（USD）</span>
              <div className='relative'>
                <span className='text-muted-foreground pointer-events-none absolute inset-y-0 left-2 flex items-center text-xs'>
                  $
                </span>
                <input
                  type='number'
                  min={0}
                  step={0.01}
                  value={walletUsdText}
                  onChange={(event) => setWalletUsdText(event.target.value)}
                  className='border-border bg-background h-8 w-full rounded-md border pl-6 pr-2 text-sm tabular-nums'
                />
              </div>
              <span className='text-muted-foreground text-[11px]'>
                保存后余额设为该金额；按模型输入/输出/缓存价格实时扣减，余额不足时拒绝请求。
                当前显示约 {formatQuotaWithCurrency(walletQuota)}。
              </span>
            </label>
          </div>
        )}
      </div>
    </Dialog>
  )
}
