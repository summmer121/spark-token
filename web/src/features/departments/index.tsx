import { useCallback, useEffect, useMemo, useState } from 'react'
import { Building2, Pencil, Plus, RefreshCw, Trash2, Users, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { useAuthStore } from '@/stores/auth-store'
import { ROLE } from '@/lib/roles'
import { DepartmentBudgetPanel } from './budget-panel'
import { ManagerPicker } from './manager-picker'
import { Badge } from '@/components/ui/badge'
import {
  deleteDepartment,
  deleteDeptUser,
  listDepartments,
  listDeptPackRequests,
  listDeptUsers,
  reviewDeptPackRequest,
  saveDepartment,
  saveDeptUser,
} from './api'
import type { Department, DeptPackRequest, DeptUser } from './api'

function fmtTokens(v: number) {
  if (!v) return '0'
  if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(2)}B`
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`
  if (v >= 1_000) return `${(v / 1_000).toFixed(1)}K`
  return String(v)
}

type DeptForm = { id?: number; name: string; parent_id: number; manager_user_id: number; token_quota: number; remark: string }
type UserForm = { id?: number; department_id: number; username: string; password: string; display_name: string; email: string; phone: string }

export function DepartmentsPage() {
  const [depts, setDepts] = useState<Department[]>([])
  const [selectedId, setSelectedId] = useState<number>(0)
  const [users, setUsers] = useState<DeptUser[]>([])
  const [requests, setRequests] = useState<DeptPackRequest[]>([])
  const role = useAuthStore((s) => s.auth.user?.role ?? 0)
  const isAdmin = role >= ROLE.ADMIN
  const [tab, setTab] = useState<'members' | 'requests' | 'budget'>('members')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [deptForm, setDeptForm] = useState<DeptForm | null>(null)
  const [userForm, setUserForm] = useState<UserForm | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const list = await listDepartments()
      setDepts(list)
      setSelectedId((prev) => (list.some((d) => d.id === prev) ? prev : list[0]?.id ?? 0))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  const loadUsers = useCallback(async (deptId: number) => {
    if (!deptId) { setUsers([]); return }
    try { setUsers(await listDeptUsers(deptId)) } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }, [])

  const loadRequests = useCallback(async () => {
    try { setRequests(await listDeptPackRequests()) } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }, [])

  useEffect(() => { void load() }, [load])
  useEffect(() => { void loadUsers(selectedId) }, [selectedId, loadUsers])
  useEffect(() => { if (tab === 'requests') void loadRequests() }, [tab, loadRequests])

  const selected = useMemo(() => depts.find((d) => d.id === selectedId), [depts, selectedId])
  const visibleParentOptions = useMemo(() => depts.filter((d) => d.id !== deptForm?.id), [depts, deptForm?.id])

  const submitDept = async () => {
    if (!deptForm) return
    try {
      await saveDepartment(deptForm)
      setDeptForm(null)
      await load()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }

  const submitUser = async () => {
    if (!userForm) return
    try {
      await saveDeptUser(userForm)
      setUserForm(null)
      await loadUsers(userForm.department_id)
      await load()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }

  const review = async (id: number, approve: boolean) => {
    try { await reviewDeptPackRequest(id, approve); await loadRequests() } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
  }

  return (
    <div className='flex h-full flex-col gap-3 p-4'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div>
          <h1 className='flex items-center gap-2 text-lg font-semibold'><Building2 className='size-5' />部门架构</h1>
          <p className='text-muted-foreground text-xs'>不限层级部门树；部门管理员可管理本部门及下级成员、审批 Token 申请、分配下级部门总 token。</p>
        </div>
        <div className='flex items-center gap-2'>
          <Button size='sm' variant='outline' onClick={() => void load()} disabled={loading}><RefreshCw className='mr-1 size-3.5' />刷新</Button>
          <Button size='sm' onClick={() => setDeptForm({ name: '', parent_id: selectedId || 0, manager_user_id: 0, token_quota: 0, remark: '' })}>
            <Plus className='mr-1 size-3.5' />新建部门
          </Button>
        </div>
      </div>
      {error && <div className='rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive'>{error}</div>}

      <div className='grid min-h-0 flex-1 gap-3 lg:grid-cols-[300px_1fr]'>
        <section className='bg-card min-h-0 overflow-auto rounded-lg border p-2'>
          {depts.length === 0 && !loading ? (
            <div className='text-muted-foreground p-6 text-center text-xs'>还没有部门。点击右上角「新建部门」。</div>
          ) : (
            <ul className='space-y-1'>
              {depts.map((d) => {
                const depth = d.path.split('/').filter(Boolean).length - 1
                return (
                  <li key={d.id}>
                    <div
                      role='button'
                      tabIndex={0}
                      onClick={() => setSelectedId(d.id)}
                      onKeyDown={(e) => { if (e.key === 'Enter') setSelectedId(d.id) }}
                      style={{ paddingLeft: 8 + Math.max(depth, 0) * 16 }}
                      className={`group flex cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-sm ${selectedId === d.id ? 'bg-primary/10 text-primary' : 'hover:bg-muted'}`}
                    >
                      <span className='min-w-0 truncate'>{d.name}</span>
                      <span className='flex shrink-0 items-center gap-1'>
                        <span className='text-muted-foreground text-[10px]' title={d.direct_member_count !== undefined && d.direct_member_count !== d.member_count ? `直属 ${d.direct_member_count} 人，含下级部门共 ${d.member_count} 人` : undefined}>
                        {d.member_count}人{d.direct_member_count !== undefined && d.direct_member_count !== d.member_count ? '（含下级）' : ''}
                      </span>
                        <button
                          type='button'
                          className='hover:bg-background rounded p-1 opacity-70 hover:opacity-100'
                          onClick={(e) => { e.stopPropagation(); setDeptForm({ id: d.id, name: d.name, parent_id: d.parent_id, manager_user_id: d.manager_user_id, token_quota: d.token_quota, remark: d.remark }) }}
                        ><Pencil className='size-3.5' /></button>
                        <button
                          type='button'
                          className='hover:bg-background rounded p-1 text-destructive opacity-70 hover:opacity-100'
                          onClick={async (e) => { e.stopPropagation(); if (!window.confirm(`删除部门「${d.name}」？`)) return; try { await deleteDepartment(d.id); await load() } catch (err) { setError(err instanceof Error ? err.message : String(err)) } }}
                        ><Trash2 className='size-3.5' /></button>
                      </span>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <section className='bg-card flex min-h-0 flex-col rounded-lg border'>
          {selected ? (
            <>
              <div className='border-b p-3'>
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <div>
                    <div className='font-semibold'>{selected.name}</div>
                    <div className='text-muted-foreground mt-0.5 flex flex-wrap gap-x-4 gap-y-1 text-xs'>
                      <span>已用 {fmtTokens(selected.subtree_used)} tokens</span>
                      <span>部门总 token：{selected.token_quota > 0 ? fmtTokens(selected.token_quota) : '不限'}</span>
                      <span>已分配：{fmtTokens(selected.allocated_tokens)}</span>
                      <span>管理员：{selected.manager_name || selected.manager_username || selected.manager_user_id || '未设置'}</span>
                    </div>
                  </div>
                  <div className='flex items-center gap-2'>
                    <Badge variant='secondary'>{selected.path}</Badge>
                    <Button size='sm' onClick={() => setTab('budget')}>额度设置</Button>
                  </div>
                </div>
              </div>
              <div className='flex items-center gap-2 border-b px-3 py-2'>
                <button type='button' onClick={() => setTab('members')} className={`rounded-md px-2 py-1 text-xs ${tab === 'members' ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}>部门及下级成员{users.length > 0 ? `（${users.length}）` : ''}</button>
                <button type='button' onClick={() => setTab('requests')} className={`rounded-md px-2 py-1 text-xs ${tab === 'requests' ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}>Token 申请审批</button>
                <button type='button' onClick={() => setTab('budget')} className={`rounded-md px-2 py-1 text-xs ${tab === 'budget' ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}>额度与成员分配</button>
              </div>
              <div className='min-h-0 flex-1 overflow-auto p-3'>
                {tab === 'members' ? (
                  <div className='space-y-2'>
                    <Button size='sm' onClick={() => setUserForm({ department_id: selected.id, username: '', password: '', display_name: '', email: '', phone: '' })}>
                      <Plus className='mr-1 size-3.5' />新增成员
                    </Button>
                    {users.length === 0 ? <div className='text-muted-foreground py-6 text-center text-xs'>暂无成员</div> : (
                      <table className='w-full text-xs'>
                        <thead><tr className='text-muted-foreground border-b text-left'><th className='py-2'>用户名</th><th>姓名</th><th>部门</th><th>邮箱</th><th>手机</th><th className='text-right'>操作</th></tr></thead>
                        <tbody>
                          {users.map((u) => (
                            <tr key={u.id} className='border-b last:border-0'>
                              <td className='py-2'>{u.username}</td><td>{u.display_name || '-'}</td><td>{u.department || '-'}</td><td>{u.email || '-'}</td><td>{u.phone || '-'}</td>
                              <td className='py-2 text-right'>
                                <button type='button' className='hover:bg-muted mr-1 rounded p-1' onClick={() => setUserForm({ id: u.id, department_id: selected.id, username: u.username, password: '', display_name: u.display_name, email: u.email, phone: u.phone })}><Pencil className='size-3.5' /></button>
                                <button type='button' className='hover:bg-muted rounded p-1 text-destructive' onClick={async () => { if (!window.confirm(`删除成员 ${u.username}？`)) return; try { await deleteDeptUser(u.id); await loadUsers(selected.id); await load() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } }}><Trash2 className='size-3.5' /></button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                ) : tab === 'budget' ? (
                  <DepartmentBudgetPanel
                    deptId={selected.id}
                    deptName={selected.name}
                    depts={depts}
                    isAdmin={isAdmin}
                  />
                ) : (
                  <div className='space-y-2'>
                    {requests.length === 0 ? <div className='text-muted-foreground py-6 text-center text-xs'>暂无 Token 申请</div> : requests.map((r) => (
                      <div key={r.id} className='flex flex-wrap items-center justify-between gap-2 rounded-md border p-2.5 text-xs'>
                        <div>
                          <div className='font-medium'>{r.username || r.display_name} · 申请 {fmtTokens(r.amount)} tokens</div>
                          <div className='text-muted-foreground'>{r.reason || '无理由'} · {new Date(r.created_at * 1000).toLocaleString()}</div>
                          <div className='text-muted-foreground mt-0.5'>
                            审批人：{r.approver_user_name ? `${r.approver_user_name}${r.approver_dept_name ? `（${r.approver_dept_name}）` : ''}` : (r.approver_dept_name || '平台管理员')}
                          </div>
                        </div>
                        {r.status === 0 ? (
                          <div className='flex gap-2'>
                            <Button size='sm' onClick={() => void review(r.id, true)}>通过</Button>
                            <Button size='sm' variant='outline' onClick={() => void review(r.id, false)}>拒绝</Button>
                          </div>
                        ) : <Badge variant='secondary'>{r.status === 1 ? '已通过' : '已拒绝'}</Badge>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className='text-muted-foreground flex h-full items-center justify-center text-sm'><Users className='mr-2 size-4' />请选择或创建部门</div>
          )}
        </section>
      </div>

      {deptForm && (
        <div className='fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4'>
          <div className='bg-card w-full max-w-md space-y-3 rounded-lg border p-4 shadow-lg'>
            <div className='flex items-center justify-between'><div className='font-semibold'>{deptForm.id ? '编辑部门' : '新建部门'}</div><button type='button' onClick={() => setDeptForm(null)}><X className='size-4' /></button></div>
            <label className='block text-xs'>部门名称<input className='border-border bg-background mt-1 h-8 w-full rounded-md border px-2' value={deptForm.name} onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })} /></label>
            <label className='block text-xs'>上级部门<select className='border-border bg-background mt-1 h-8 w-full rounded-md border px-2' value={deptForm.parent_id} onChange={(e) => setDeptForm({ ...deptForm, parent_id: Number(e.target.value) })}><option value={0}>无（顶级）</option>{visibleParentOptions.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
            <div className='space-y-2 text-xs'>
              部门管理员
              <ManagerPicker
                departments={depts}
                value={deptForm.manager_user_id}
                onChange={(id) => setDeptForm({ ...deptForm, manager_user_id: id })}
              />
            </div>
            <label className='block text-xs'>部门总 token（0=不限）<input type='number' className='border-border bg-background mt-1 h-8 w-full rounded-md border px-2' value={deptForm.token_quota} onChange={(e) => setDeptForm({ ...deptForm, token_quota: Number(e.target.value) })} /></label>
            <div className='flex justify-end gap-2'><Button size='sm' variant='outline' onClick={() => setDeptForm(null)}>取消</Button><Button size='sm' onClick={() => void submitDept()}>保存</Button></div>
          </div>
        </div>
      )}

      {userForm && (
        <div className='fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4'>
          <div className='bg-card w-full max-w-md space-y-3 rounded-lg border p-4 shadow-lg'>
            <div className='flex items-center justify-between'><div className='font-semibold'>{userForm.id ? '编辑成员' : '新增成员'}</div><button type='button' onClick={() => setUserForm(null)}><X className='size-4' /></button></div>
            {!userForm.id && <label className='block text-xs'>用户名<input className='border-border bg-background mt-1 h-8 w-full rounded-md border px-2' value={userForm.username} onChange={(e) => setUserForm({ ...userForm, username: e.target.value })} /></label>}
            <label className='block text-xs'>密码（留空自动生成/不修改）<input className='border-border bg-background mt-1 h-8 w-full rounded-md border px-2' value={userForm.password} onChange={(e) => setUserForm({ ...userForm, password: e.target.value })} /></label>
            <label className='block text-xs'>姓名<input className='border-border bg-background mt-1 h-8 w-full rounded-md border px-2' value={userForm.display_name} onChange={(e) => setUserForm({ ...userForm, display_name: e.target.value })} /></label>
            <label className='block text-xs'>邮箱<input className='border-border bg-background mt-1 h-8 w-full rounded-md border px-2' value={userForm.email} onChange={(e) => setUserForm({ ...userForm, email: e.target.value })} /></label>
            <label className='block text-xs'>手机<input className='border-border bg-background mt-1 h-8 w-full rounded-md border px-2' value={userForm.phone} onChange={(e) => setUserForm({ ...userForm, phone: e.target.value })} /></label>
            <div className='flex justify-end gap-2'><Button size='sm' variant='outline' onClick={() => setUserForm(null)}>取消</Button><Button size='sm' onClick={() => void submitUser()}>保存</Button></div>
          </div>
        </div>
      )}
    </div>
  )
}
