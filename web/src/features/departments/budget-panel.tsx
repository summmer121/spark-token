import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import type { Department } from './api'

type Grant = { id: number; source_type: string; amount: number; used: number; note: string; created_at: number }
type Member = {
  user_id: number
  username: string
  display_name: string
  allocation_type: string
  capped: boolean
  cap: number
  used: number
  remaining: number
}
type TransferRule = {
  id: number
  child_dept_id: number
  transfer_type: string
  amount: number
  active: boolean
  note: string
}
type BudgetSummary = {
  dept_id: number
  dept_name: string
  period: string
  period_start: number
  period_end: number
  mode: 'shared' | 'equal' | 'custom'
  monthly_amount: number
  total_budget: number
  total_used: number
  remaining: number
  shared_remaining: number
  custom_reserved_remaining: number
  grants: Grant[]
  members: Member[]
  direct_member_count?: number
  subtree_member_count?: number
  transfer_rules: TransferRule[]
  deduction_order: string
}

function fmtTokens(v: number) {
  if (!v) return '0'
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)}B`
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`
  return String(v)
}

const inputClass = 'border-border bg-background mt-1 h-8 w-full rounded-md border px-2 text-xs'

const MODE_OPTIONS: { value: BudgetSummary['mode']; label: string; desc: string }[] = [
  { value: 'shared', label: '全员共享', desc: '所有成员共用部门额度，不设个人上限' },
  { value: 'equal', label: '全员均分', desc: '按部门成员均分，月中加入按天折算' },
  { value: 'custom', label: '自定义', desc: '给部分成员设个人上限，其余成员共享剩余额度' },
]

function sourceLabel(source: string) {
  switch (source) {
    case 'monthly':
      return '包月发放'
    case 'one_time':
      return '单次发放'
    case 'parent_monthly':
      return '上级包月下发'
    case 'parent_one_time':
      return '上级单次下发'
    case 'transfer_out':
      return '下发给子部门'
    case 'adjustment':
      return '包月调整'
    default:
      return source
  }
}

export function DepartmentBudgetPanel({
  deptId,
  deptName,
  depts,
  isAdmin,
}: {
  deptId: number
  deptName: string
  depts: Department[]
  isAdmin: boolean
}) {
  const [summary, setSummary] = useState<BudgetSummary | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)

  const [monthly, setMonthly] = useState('')
  const [mode, setMode] = useState<BudgetSummary['mode']>('shared')
  const [caps, setCaps] = useState<Record<number, string>>({})

  const [grantAmount, setGrantAmount] = useState('')
  const [grantNote, setGrantNote] = useState('')

  const [childId, setChildId] = useState(0)
  const [transferType, setTransferType] = useState<'one_time' | 'monthly'>('one_time')
  const [transferAmount, setTransferAmount] = useState('')
  const [transferNote, setTransferNote] = useState('')

  const children = useMemo(() => depts.filter((d) => d.parent_id === deptId), [depts, deptId])
  const childrenNames = useMemo(() => {
    const map: Record<number, string> = {}
    for (const d of depts) map[d.id] = d.name
    return map
  }, [depts])

  const fillForm = (s: BudgetSummary) => {
    setMonthly(String(s.monthly_amount || 0))
    setMode(s.mode || 'shared')
    const next: Record<number, string> = {}
    for (const m of s.members) {
      next[m.user_id] = m.allocation_type === 'custom' ? String(m.cap) : ''
    }
    setCaps(next)
  }

  const load = useCallback(async () => {
    if (!deptId) return
    setLoading(true)
    try {
      const res = await api.get<{ success: boolean; data?: BudgetSummary; message?: string }>(
        `/api/department/budget?dept_id=${deptId}`
      )
      if (!res.data?.success || !res.data.data) throw new Error(res.data?.message || '加载失败')
      setSummary(res.data.data)
      fillForm(res.data.data)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [deptId])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (children.some((c) => c.id === childId)) return
    setChildId(children[0]?.id ?? 0)
  }, [children, childId])

  const refreshAfter = async (data?: BudgetSummary) => {
    if (data) {
      setSummary(data)
      fillForm(data)
    }
    await load()
  }

  const post = async (url: string, body: unknown): Promise<BudgetSummary | undefined> => {
    const res = await api.post<{ success: boolean; data?: BudgetSummary; message?: string }>(url, body)
    if (!res.data?.success) throw new Error(res.data?.message || '操作失败')
    return res.data.data
  }

  const saveSettings = async () => {
    if (!summary) return
    const monthlyAmount = isAdmin ? Math.max(0, Number(monthly) || 0) : summary.monthly_amount
    if (!Number.isFinite(monthlyAmount) || monthlyAmount < 0) {
      toast.error('请输入有效的每月额度')
      return
    }
    const customItems = (summary.members || [])
      .map((m) => ({ user_id: m.user_id, cap: Math.max(0, Number(caps[m.user_id] || 0)) }))
      .filter((x) => x.cap > 0)
    if (mode === 'custom') {
      const sumCaps = customItems.reduce((acc, x) => acc + x.cap, 0)
      if (sumCaps > summary.total_budget) {
        toast.error(`成员个人上限合计 ${fmtTokens(sumCaps)} 超过本月总额度 ${fmtTokens(summary.total_budget)}`)
        return
      }
    }
    setBusy(true)
    try {
      let data = await post('/api/department/budget/config', {
        dept_id: deptId,
        monthly_amount: monthlyAmount,
        mode,
      })
      if (mode === 'custom') {
        data = await post('/api/department/budget/member-caps', { dept_id: deptId, caps: customItems })
      }
      await refreshAfter(data)
      toast.success('部门额度设置已保存')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const recalculateEqual = async () => {
    setBusy(true)
    try {
      const data = await post('/api/department/budget/recalculate', { dept_id: deptId })
      await refreshAfter(data)
      toast.success('已按最新成员重算均分额度')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const addGrant = async () => {
    const amount = Number(grantAmount)
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error('请输入大于 0 的追加额度')
      return
    }
    setBusy(true)
    try {
      const data = await post('/api/department/budget/grant', { dept_id: deptId, amount, note: grantNote })
      await refreshAfter(data)
      setGrantAmount('')
      setGrantNote('')
      toast.success('单次额度已追加')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const transfer = async () => {
    const amount = Number(transferAmount)
    if (!childId || !Number.isFinite(amount) || amount <= 0) {
      toast.error('请选择子部门并填写额度')
      return
    }
    setBusy(true)
    try {
      const data = await post('/api/department/budget/transfer', {
        parent_dept_id: deptId,
        child_dept_id: childId,
        amount,
        transfer_type: transferType,
        note: transferNote,
      })
      await refreshAfter(data)
      setTransferAmount('')
      setTransferNote('')
      toast.success(transferType === 'monthly' ? '包月下发规则已保存（下月起自动执行）' : '已下发给子部门')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  if (loading && !summary) {
    return <div className='text-muted-foreground py-8 text-center text-xs'>加载额度信息…</div>
  }
  if (!summary) {
    return <div className='text-muted-foreground py-8 text-center text-xs'>无法加载额度信息</div>
  }

  return (
    <div className='space-y-3 text-xs'>
      {/* 概览 */}
      <div className='bg-muted/30 rounded-md border p-3'>
        <div className='text-sm font-semibold'>{deptName} · {summary.period}</div>
        <div className='text-muted-foreground mt-0.5'>每月 1 日 00:00 重置，不结转；部门额度用完自动降级个人余额</div>
        <div className='mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4'>
          <div>本月额度：<b className='text-sm'>{fmtTokens(summary.total_budget)}</b></div>
          <div>已用：<b>{fmtTokens(summary.total_used)}</b></div>
          <div>剩余：<b className='text-primary'>{fmtTokens(summary.remaining)}</b></div>
          <div>共享池可用：<b>{fmtTokens(summary.shared_remaining)}</b></div>
        </div>
        <div className='text-muted-foreground mt-2 border-t pt-2'>
          扣减顺序：{summary.deduction_order}
        </div>
      </div>

      {/* 基础配置 + 额度操作全部展开 */}
      <div className='grid gap-3 lg:grid-cols-2'>
        <div className='rounded-md border p-3'>
          <div className='mb-2 text-sm font-semibold'>包月额度与分配模式</div>
          <label className='block'>
            每月额度（tokens）
            <input
              className={inputClass}
              type='number'
              value={monthly}
              disabled={!isAdmin}
              placeholder='如 10000000000'
              onChange={(e) => setMonthly(e.target.value)}
            />
          </label>
          <div className='text-muted-foreground mt-1'>
            {isAdmin ? '每月 1 日 00:00 自动发放并重置，不结转' : '包月额度仅平台管理员可修改'}
            {Number(monthly) > 0 ? ` · ${fmtTokens(Number(monthly))} tokens/月` : ''}
          </div>

          <div className='mt-3 font-medium'>成员分配方式</div>
          <div className='mt-1 space-y-1.5'>
            {MODE_OPTIONS.map((opt) => (
              <label
                key={opt.value}
                className={`flex cursor-pointer items-start gap-2 rounded-md border p-2 ${mode === opt.value ? 'border-primary bg-primary/5' : ''}`}
              >
                <input
                  type='radio'
                  className='mt-0.5'
                  checked={mode === opt.value}
                  onChange={() => setMode(opt.value)}
                />
                <span>
                  <b>{opt.label}</b>
                  <span className='text-muted-foreground block'>{opt.desc}</span>
                </span>
              </label>
            ))}
          </div>
          <div className='mt-3 flex gap-2'>
            <Button size='sm' disabled={busy} onClick={() => void saveSettings()}>
              {busy ? '保存中…' : '保存设置'}
            </Button>
            {mode === 'equal' && (
              <Button size='sm' variant='outline' disabled={busy} onClick={() => void recalculateEqual()}>
                按最新成员重算
              </Button>
            )}
          </div>
        </div>

        <div className='space-y-3'>
          {isAdmin && (
            <div className='rounded-md border p-3'>
              <div className='mb-2 text-sm font-semibold'>追加单次额度</div>
              <div className='grid gap-2 sm:grid-cols-2'>
                <label className='block'>
                  追加额度（tokens）
                  <input className={inputClass} type='number' value={grantAmount} onChange={(e) => setGrantAmount(e.target.value)} />
                </label>
                <label className='block'>
                  备注
                  <input className={inputClass} value={grantNote} onChange={(e) => setGrantNote(e.target.value)} placeholder='可选' />
                </label>
              </div>
              <Button size='sm' className='mt-2' disabled={busy} onClick={() => void addGrant()}>
                确认追加
              </Button>
            </div>
          )}

          {children.length > 0 && (
            <div className='rounded-md border p-3'>
              <div className='mb-2 text-sm font-semibold'>下发给子部门</div>
              <div className='grid gap-2 sm:grid-cols-2'>
                <label className='block'>
                  子部门
                  <select className={inputClass} value={childId} onChange={(e) => setChildId(Number(e.target.value))}>
                    {children.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
                <label className='block'>
                  下发方式
                  <select className={inputClass} value={transferType} onChange={(e) => setTransferType(e.target.value as 'one_time' | 'monthly')}>
                    <option value='one_time'>单次下发（立即生效）</option>
                    <option value='monthly'>包月下发（下月起自动）</option>
                  </select>
                </label>
                <label className='block'>
                  额度（tokens）
                  <input className={inputClass} type='number' value={transferAmount} onChange={(e) => setTransferAmount(e.target.value)} />
                </label>
                <label className='block'>
                  备注
                  <input className={inputClass} value={transferNote} onChange={(e) => setTransferNote(e.target.value)} placeholder='可选' />
                </label>
              </div>
              <Button size='sm' className='mt-2' disabled={busy} onClick={() => void transfer()}>
                确认下发
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* 成员分配表始终展示 */}
      <div className='rounded-md border p-3'>
        <div className='mb-2 flex flex-wrap items-center justify-between gap-2'>
          <div>
            <div className='text-sm font-semibold'>
              成员分配与用量（直属 {summary.members.length} 人）
              {(summary.subtree_member_count ?? summary.members.length) > summary.members.length
                ? ` · 含下级部门共 ${summary.subtree_member_count} 人`
                : ''}
            </div>
            <div className='text-muted-foreground mt-0.5'>
              {((summary.subtree_member_count ?? summary.members.length) > summary.members.length)
                ? '部门额度只作用于本部门直属成员；下级部门成员由各自部门额度管理（可通过上方“下发给子部门”分配额度）。'
                : ''}
            </div>
            <div className='text-muted-foreground mt-0.5'>
              {mode === 'custom'
                ? '填写个人上限即为单独封顶，留空成员共享剩余额度；修改后点保存设置。'
                : mode === 'equal'
                  ? '当前为全员均分，月中加入成员按天折算。'
                  : '当前为全员共享，所有成员共用部门额度。'}
            </div>
          </div>
          <Button size='sm' variant='outline' disabled={busy} onClick={() => void saveSettings()}>
            保存设置
          </Button>
        </div>
        <div className='overflow-x-auto'>
          <table className='w-full text-xs'>
            <thead>
              <tr className='text-muted-foreground border-b text-left'>
                <th className='py-1.5'>成员</th>
                <th>分配方式</th>
                <th className='text-right'>个人上限</th>
                <th className='text-right'>已用</th>
                <th className='text-right'>剩余</th>
              </tr>
            </thead>
            <tbody>
              {summary.members.map((m) => {
                const isCustom = mode === 'custom' && m.allocation_type === 'custom'
                const isEqual = mode === 'equal'
                return (
                  <tr key={m.user_id} className='border-b last:border-0'>
                    <td className='py-1.5'>
                      {m.display_name || m.username}
                      <span className='text-muted-foreground ml-1'>({m.username})</span>
                    </td>
                    <td>
                      {mode === 'shared' ? '全员共享' : isEqual ? '均分' : isCustom ? '单独封顶' : '共享池'}
                    </td>
                    <td className='text-right'>
                      {mode === 'custom' ? (
                        <input
                          className='border-border bg-background h-7 w-32 rounded border px-1.5 text-right text-xs'
                          type='number'
                          placeholder='留空共享'
                          value={caps[m.user_id] ?? ''}
                          onChange={(e) => setCaps((prev) => ({ ...prev, [m.user_id]: e.target.value }))}
                        />
                      ) : isEqual ? (
                        fmtTokens(m.cap)
                      ) : (
                        '-'
                      )}
                    </td>
                    <td className='text-right tabular-nums'>{fmtTokens(m.used)}</td>
                    <td className='text-right tabular-nums'>
                      {mode === 'shared' || (mode === 'custom' && !isCustom)
                        ? `共享池 ${fmtTokens(summary.shared_remaining)}`
                        : fmtTokens(m.remaining)}
                    </td>
                  </tr>
                )
              })}
              {summary.members.length === 0 && (
                <tr><td colSpan={5} className='text-muted-foreground py-4 text-center'>暂无成员</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 发放明细始终展示 */}
      <div className='rounded-md border p-3'>
        <div className='mb-2 text-sm font-semibold'>额度发放明细</div>
        <div className='space-y-1'>
          {summary.grants.length === 0 && <div className='text-muted-foreground'>暂无发放记录</div>}
          {summary.grants.map((g) => (
            <div key={g.id} className='flex flex-wrap justify-between gap-2 border-b py-1 last:border-0'>
              <span>{sourceLabel(g.source_type)}{g.note ? ` · ${g.note}` : ''}</span>
              <span className={g.amount < 0 ? 'text-destructive' : ''}>
                {g.amount < 0 ? '-' : '+'}{fmtTokens(Math.abs(g.amount))} · 已用 {fmtTokens(g.used)}
              </span>
            </div>
          ))}
          {summary.transfer_rules.map((r) => (
            <div key={`rule-${r.id}`} className='text-muted-foreground'>
              包月下发规则 → {childrenNames[r.child_dept_id] || `#${r.child_dept_id}`}：{fmtTokens(r.amount)} / 月
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
