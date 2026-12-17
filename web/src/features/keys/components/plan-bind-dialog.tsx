import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { formatM, fromM } from '@/features/plans/format'
import { Dialog } from '@/components/dialog'
import { assignPlan, fetchPlans, savePlan } from '@/features/plans/api'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  tokenIds: number[]
  tokenLabel?: string
}

/** 管理员给密钥分配套餐：选套餐 + 有效天数 */
export function PlanBindDialog(props: Props) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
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

  const { data: plans = [] } = useQuery({
    queryKey: ['plans'],
    queryFn: fetchPlans,
    enabled: props.open,
  })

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
    if (!planId) {
      toast.error(t('Please choose a plan'))
      return
    }
    setSaving(true)
    try {
      await assignPlan({ token_ids: props.tokenIds, plan_id: planId, days })
      toast.success(t('Plan assigned'))
      await queryClient.invalidateQueries({ queryKey: ['token-plan-status'] })
      await queryClient.invalidateQueries({ queryKey: ['keys'] })
      props.onOpenChange(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Assign plan')}
      description={
        props.tokenLabel
          ? `${props.tokenLabel} · ${props.tokenIds.length} ${t('keys')}`
          : undefined
      }
      footer={
        <Button onClick={() => void submit()} disabled={saving}>
          {t('Save')}
        </Button>
      }
    >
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
                    setDraft({ ...draft, cache_ratio: Math.max(0, Math.min(1, Number(event.target.value) || 0)) })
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
                    planId === plan.id
                      ? 'border-primary bg-primary/5'
                      : 'hover:bg-muted/50'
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
              className={`border-border bg-background h-8 rounded-md border px-2 text-sm ${forever ? 'flex-1' : ''}`}
            >
              <option value='day'>{t('Day(s)')}</option>
              <option value='month'>{t('Month(s)')}</option>
              <option value='year'>{t('Year(s)')}</option>
              <option value='forever'>{t('Unlimited (never expires)')}</option>
            </select>
          </div>
        </label>
      </div>
    </Dialog>
  )
}
