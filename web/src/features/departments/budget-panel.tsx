import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import type { Department } from './api'

type Grant = {
  id: number
  source_type: string
  amount: number
  used: number
  note: string
  created_at: number
}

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
  parent_dept_id: number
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
  const [monthly, setMonthly] = useState('')
  const [mode, setMode] = useState<'shared' | 'equal' | 'custom'>('shared')
  const [grantAmount, setGrantAmount] = useState('')
  const [grantNote, setGrantNote] = useState('')
  const [childId, setChildId] = useState(0)
  const [transferType, setTransferType] = useState<'one_time' | 'monthly'>('one_time')
  const [transferAmount, setTransferAmount] = useState('')
  const [transferNote, setTransferNote] = useState('')
  const [caps, setCaps] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!deptId) return
    setLoading(true)
    try {
      const res = await api.get<{ success: boolean; data?: BudgetSummary; message?: string }>(
        `/api/department/budget?dept_id=${deptId}`
      )
      if (!res.data?.success || !res.data.data) throw new Error(res.data?.message || '加载失败')
      const s = res.data.data
      setSummary(s)
      setMonthly(String(s.monthly_amount || 0))
      setMode(s.mode)
      const initCaps: Record<number, string> = {}
      for (const m of s.members) {
        initCaps[m.user_id] =
          m.allocation_type === 'custom' ? String(m.cap) : ''
      }
      setCaps(initCaps)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [deptId])

  useEffect(() => {
    void load()
  }, [load])

  const children = useMemo(
    () => depts.filter((d) => d.parent_id === deptId),
    [depts, deptId]
  )
  useEffect(() => {
    if (children.some((c) => c.id === childId)) return
    setChildId(children[0]?.id ?? 0)
  }, [children, childId])

  const post = async (url: string, body: unknown, okMsg: string) => {
    setBusy(true)
    try {
      const res = await api.post<{ success: boolean; data?: BudgetSummary; message?: string }>(url, body)
      if (!res.data?.success) throw new Error(res.data?.message || '操作失败')
      toast.success(okMsg)
      if (res.data.data) {
        setSummary(res.data.data)
        setMonthly(String(res.data.data.monthly_amount || 0))
        setMode(res.data.data.mode)
      }
      await load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const saveConfig = () =>
    void post(
      '/api/department/budget/config',
      { dept_id: deptId, monthly_amount: Math.max(0, Number(monthly) || 0), mode },
      '额度设置已保存'
    )

  const addGrant = () => {
    const amount = Number(grantAmount)
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error('请输入大于 0 的单次额度')
      return
    }
    void post(
      '/api/department/budget/grant',
      { dept_id: deptId, amount, note: grantNote },
      '单次额度已发放'
    ).then(() => {
      setGrantAmount('')
      setGrantNote('')
    })
  }

  const transfer = () => {
    const amount = Number(transferAmount)
    if (!childId || !Number.isFinite(amount) || amount <= 0) {
      toast.error('请选择子部门并填写额度')
      return
    }
    void post(
      '/api/department/budget/transfer',
      {
        parent_dept_id: deptId,
        child_dept_id: childId,
        amount,
        transfer_type: transferType,
        note: transferNote,
      },
      transferType === 'monthly' ? '包月下发规则已保存（下月起自动执行）' : '单次额度已下发给子部门'
    )
  }

  const saveCaps = () => {
    if (!summary) return
    const items = summary.members
      .map((m) => ({ user_id: m.user_id, cap: Number(caps[m.user_id] || 0) }))
      .filter((x) => x.cap > 0)
    void post(
      '/api/department/budget/member-caps',
      { dept_id: deptId, caps: items },
      '成员个人上限已保存（未设置上限的成员共享剩余额度）'
    )
  }

  const modeLabel =
    summary?.mode === 'equal' ? '成员均分（按天折算）' : summary?.mode === 'custom' ? '指定成员封顶 + 其余共享' : '共享总量'

  return (
    <div className='space-y-4 text-xs'>
      {loading && !summary ? (
        <div className='text-muted-foreground py-6 text-center'>加载额度信息…</div>
      ) : summary ? (
        <>
          <div className='bg-muted/40 rounded-md border p-3'>
            <div className='font-semibold'>{deptName} · {summary.period} 周期</div>
            <div className='text-muted-foreground mt-1'>
              当前周期：{new Date(summary.period_start * 1000).toLocaleDateString()} 至{' '}
              {new Date(summary.period_end * 1000).toLocaleDateString()}，每月 1 日 00:00 重置，不结转
            </div>
            <div className='mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4'>
              <div>本期总额度：<b>{fmtTokens(summary.total_budget)}</b></div>
              <div>已使用：<b>{fmtTokens(summary.total_used)}</b></div>
              <div>剩余：<b>{fmtTokens(summary.remaining)}</b></div>
              <div>共享可用：<b>{fmtTokens(summary.shared_remaining)}</b></div>
            </div>
            <div className='mt-2'>分配模式：<b>{modeLabel}</b>{summary.mode === 'custom' ? `（已为成员封顶保留 ${fmtTokens(summary.custom_reserved_remaining)}）` : ''}</div>
            <div className='text-muted-foreground mt-2 border-t pt-2'>扣减顺序：{summary.deduction_order}</div>
          </div>

          <div className='rounded-md border p-3'>
            <div className='mb-2 font-semibold'>包月额度与分配模式</div>
            <div className='grid gap-2 sm:grid-cols-3'>
              <label className='block'>
                包月额度（每月 1 日发放，{isAdmin ? '' : '仅平台管理员可改'}）
                <input
                  className={inputClass}
                  type='number'
                  value={monthly}
                  disabled={!isAdmin}
                  onChange={(e) => setMonthly(e.target.value)}
                />
              </label>
              <label className='block'>
                成员分配模式
                <select
                  className={inputClass}
                  value={mode}
                  onChange={(e) => setMode(e.target.value as 'shared' | 'equal' | 'custom')}
                >
                  <option value='shared'>共享总量</option>
                  <option value='equal'>成员均分（按天折算）</option>
                  <option value='custom'>指定成员封顶 + 其余共享</option>
                </select>
              </label>
              <div className='flex items-end gap-2'>
                <Button size='sm' disabled={busy} onClick={saveConfig}>保存设置</Button>
                {summary.mode === 'equal' && (
                  <Button
                    size='sm'
                    variant='outline'
                    disabled={busy}
                    onClick={() =>
                      void post('/api/department/budget/recalculate', { dept_id: deptId }, '已按最新成员重算均分额度')
                    }
                  >
                    按最新成员重算
                  </Button>
                )}
              </div>
            </div>
          </div>

          {isAdmin && (
            <div className='rounded-md border p-3'>
              <div className='mb-2 font-semibold'>发放单次额度</div>
              <div className='grid gap-2 sm:grid-cols-3'>
                <label className='block'>
                  额度（tokens）
                  <input className={inputClass} type='number' value={grantAmount} onChange={(e) => setGrantAmount(e.target.value)} />
                </label>
                <label className='block'>
                  备注
                  <input className={inputClass} value={grantNote} onChange={(e) => setGrantNote(e.target.value)} placeholder='如：项目专项额度' />
                </label>
                <div className='flex items-end'>
                  <Button size='sm' disabled={busy} onClick={addGrant}>发放单次额度</Button>
                </div>
              </div>
            </div>
          )}

          {children.length > 0 && (
            <div className='rounded-md border p-3'>
              <div className='mb-2 font-semibold'>向下级子部门下发额度</div>
              <div className='grid gap-2 sm:grid-cols-4'>
                <label className='block'>
                  子部门
                  <select className={inputClass} value={childId} onChange={(e) => setChildId(Number(e.target.value))}>
                    {children.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </label>
                <label className='block'>
                  下发类型
                  <select className={inputClass} value={transferType} onChange={(e) => setTransferType(e.target.value as 'one_time' | 'monthly')}>
                    <option value='one_time'>单次下发（立即生效）</option>
                    <option value='monthly'>包月下发（下月起自动）</option>
                  </select>
                </label>
                <label className='block'>
                  额度
                  <input className={inputClass} type='number' value={transferAmount} onChange={(e) => setTransferAmount(e.target.value)} />
                </label>
                <div className='flex items-end'>
                  <Button size='sm' disabled={busy} onClick={transfer}>确认下发</Button>
                </div>
              </div>
              <input
                className={inputClass}
                value={transferNote}
                onChange={(e) => setTransferNote(e.target.value)}
                placeholder='备注（可选）'
              />
              {summary.transfer_rules.length > 0 && (
                <div className='text-muted-foreground mt-2 space-y-1'>
                  包月下发规则：
                  {summary.transfer_rules.map((r) => (
                    <div key={r.id}>
                      → {depts.find((d) => d.id === r.child_dept_id)?.name || `#${r.child_dept_id}`}：{fmtTokens(r.amount)} / 月 {r.note ? `（${r.note}）` : ''}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className='rounded-md border p-3'>
            <div className='mb-2 flex items-center justify-between'>
              <div className='font-semibold'>成员额度（{summary.members.length} 人）</div>
              <Button size='sm' variant='outline' disabled={busy} onClick={saveCaps}>
                保存成员个人上限
              </Button>
            </div>
            <div className='text-muted-foreground mb-2'>
              填写上限即设为「指定成员封顶」，未填写的成员共享剩余额度；上限合计不能超过本期总额度，且不能低于已用量。
            </div>
            <div className='overflow-x-auto'>
              <table className='w-full text-xs'>
                <thead>
                  <tr className='text-muted-foreground border-b text-left'>
                    <th className='py-1.5'>成员</th>
                    <th>类型</th>
                    <th className='text-right'>个人上限</th>
                    <th className='text-right'>已用</th>
                    <th className='text-right'>剩余</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.members.map((m) => (
                    <tr key={m.user_id} className='border-b last:border-0'>
                      <td className='py-1.5'>{m.display_name || m.username} <span className='text-muted-foreground'>({m.username})</span></td>
                      <td>{m.capped ? (m.allocation_type === 'equal' ? '均分' : '单独封顶') : '共享池'}</td>
                      <td className='text-right'>
                        {m.allocation_type === 'equal' ? (
                          fmtTokens(m.cap)
                        ) : (
                          <input
                            className='border-border bg-background h-7 w-28 rounded border px-1.5 text-right text-xs'
                            type='number'
                            value={caps[m.user_id] ?? ''}
                            placeholder='留空=共享'
                            onChange={(e) => setCaps((prev) => ({ ...prev, [m.user_id]: e.target.value }))}
                          />
                        )}
                      </td>
                      <td className='text-right tabular-nums'>{fmtTokens(m.used)}</td>
                      <td className='text-right tabular-nums'>
                        {m.capped ? fmtTokens(m.remaining) : '共享池'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className='rounded-md border p-3'>
            <div className='mb-2 font-semibold'>本期额度发放明细</div>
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
            </div>
          </div>
        </>
      ) : (
        <div className='text-muted-foreground py-6 text-center'>无法加载额度信息</div>
      )}
    </div>
  )
}
