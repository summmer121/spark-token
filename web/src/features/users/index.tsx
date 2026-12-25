import { useQuery, useQueryClient } from '@tanstack/react-query'
import { KeyRound, Lock, LockOpen, Pencil, Plus, RefreshCw, Trash2, Upload } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  createAdminUser,
  deleteAdminUser,
  fetchAdminUsers,
  fetchGroups,
  importAdminUsers,
  resetAdminUserPassword,
  setAdminUserLoginAccess,
  updateAdminUser,
  type AdminUser,
  type AdminUserPayload,
  type ImportUserRow,
} from './api'
import { UserKeysDialog } from './user-keys-dialog'

const EMPTY_FORM: AdminUserPayload = {
  username: '',
  password: '',
  display_name: '',
  email: '',
  phone: '',
  department: '',
  auto_groups: [],
  role: 1,
  status: 1,
}

function fieldClass() {
  return 'border-border bg-background h-8 w-full rounded-md border px-2 text-sm'
}

/** 管理端用户管理：CRUD + Excel 导入 */
export function UsersPage() {
  const queryClient = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const [statusFilter, setStatusFilter] = useState<string>('')
  const [page, setPage] = useState(1)
  const [pageSize] = useState(20)
  const [editing, setEditing] = useState<AdminUserPayload | null>(null)
  const [saving, setSaving] = useState(false)
  const [created, setCreated] = useState<{
    username: string
    password: string
    key?: string
  } | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [keysUser, setKeysUser] = useState<AdminUser | null>(null)
  const [importRows, setImportRows] = useState<ImportUserRow[] | null>(null)
  const [importing, setImporting] = useState(false)
  const fileRef = useRef<HTMLInputElement | null>(null)

  const { data: groupList = [] } = useQuery({
    queryKey: ['admin-user-groups'],
    queryFn: fetchGroups,
    staleTime: 60_000,
  })

  const { data, isLoading } = useQuery({
    queryKey: ['admin-users', page, keyword, statusFilter],
    queryFn: () =>
      fetchAdminUsers({
        page,
        pageSize,
        keyword: keyword.trim() || undefined,
        status: statusFilter === '' ? undefined : Number(statusFilter),
      }),
  })
  const users = data?.items ?? []
  const total = data?.total ?? 0
  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ['admin-users'] })

  const openCreate = () => setEditing({ ...EMPTY_FORM })
  const openEdit = (u: AdminUser) =>
    setEditing({
      id: u.id,
      username: u.username,
      display_name: u.display_name,
      email: u.email,
      phone: u.phone,
      department: u.department,
      auto_groups: [...(u.auto_groups ?? [])],
      role: u.role ?? 1,
      status: u.status,
      password: '',
      remark: '',
    })

  const toggleGroup = (name: string) => {
    setEditing((prev) => {
      if (!prev) return prev
      const cur = prev.auto_groups ?? []
      return {
        ...prev,
        auto_groups: cur.includes(name)
          ? cur.filter((g) => g !== name)
          : [...cur, name],
      }
    })
  }

  const submit = async () => {
    if (!editing) return
    if (!editing.id && !editing.username?.trim()) {
      toast.error('请输入用户名')
      return
    }
    setSaving(true)
    try {
      if (editing.id) {
        await updateAdminUser(editing)
        toast.success('已保存')
      } else {
        const res = await createAdminUser(editing)
        setCreated({
          username: res.user.username,
          password: res.password,
          key: res.token?.key,
        })
      }
      await refresh()
      setEditing(null)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (u: AdminUser) => {
    if (!window.confirm(`确认删除用户 ${u.username}？其名下密钥也会一并删除。`)) return
    try {
      await deleteAdminUser(u.id)
      toast.success('已删除')
      await refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const resetPassword = async (u: AdminUser) => {
    if (!window.confirm(`确认重置 ${u.username} 的密码？`)) return
    try {
      const res = await resetAdminUserPassword(u.id)
      setCreated({ username: u.username, password: res.password })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const toggleLogin = async (u: AdminUser) => {
    const allow = u.login_disabled === true
    if (!allow && !window.confirm(`确认禁止 ${u.username} 登录平台？其密钥仍可继续调用模型。`)) return
    try {
      await setAdminUserLoginAccess(u.id, allow)
      toast.success(allow ? '已允许登录' : '已禁止登录')
      await refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const handleImport = async () => {
    const file = fileRef.current?.files?.[0]
    if (!file) {
      toast.error('请选择 Excel 文件')
      return
    }
    setImporting(true)
    try {
      const res = await importAdminUsers(file)
      setImportRows(res.items)
      toast.success(`导入完成：成功 ${res.success}，失败 ${res.failed}`)
      await refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setImporting(false)
    }
  }

  const groups = editing?.auto_groups ?? []

  let tableBody: ReactNode
  if (isLoading) {
    tableBody = (
      <TableRow>
        <TableCell colSpan={11} className='text-muted-foreground py-6 text-center text-sm'>
          加载中…
        </TableCell>
      </TableRow>
    )
  } else if (users.length === 0) {
    tableBody = (
      <TableRow>
        <TableCell colSpan={11} className='text-muted-foreground py-6 text-center text-sm'>
          暂无用户
        </TableCell>
      </TableRow>
    )
  } else {
    tableBody = users.map((u) => (
                    <TableRow key={u.id}>
                      <TableCell className='font-medium'>
                        <span className='inline-flex items-center gap-1.5'>
                          {u.username}
                          {u.login_disabled && (
                            <Badge variant='outline' className='text-destructive'>
                              禁止登录
                            </Badge>
                          )}
                        </span>
                      </TableCell>
                      <TableCell>{u.display_name || '-'}</TableCell>
                      <TableCell>{u.email || '-'}</TableCell>
                      <TableCell>{u.phone || '-'}</TableCell>
                      <TableCell>{u.department || '-'}</TableCell>
                      <TableCell>
                        <div className='flex flex-wrap gap-1'>
                          {(u.auto_groups ?? []).length > 0 ? (
                            u.auto_groups.map((g) => (
                              <Badge key={g} variant='outline'>
                                {g}
                              </Badge>
                            ))
                          ) : (
                            <span className='text-muted-foreground text-xs'>default</span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={u.status === 1 ? 'secondary' : 'outline'}>
                          {u.status === 1 ? '启用' : '禁用'}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant={u.role >= 10 ? 'secondary' : 'outline'}>
                          {u.role >= 100 ? '超级管理员' : u.role >= 10 ? '管理员' : '普通用户'}
                        </Badge>
                      </TableCell>
                      <TableCell className='text-right tabular-nums'>{u.token_count}</TableCell>
                      <TableCell className='text-right tabular-nums'>
                        {(u.today_tokens ?? 0).toLocaleString()}
                      </TableCell>
                      <TableCell className='text-right'>
                        <div className='flex justify-end gap-1'>
                          <Button
                            size='icon'
                            variant='ghost'
                            title='管理密钥'
                            onClick={() => setKeysUser(u)}
                          >
                            <KeyRound className='size-4' />
                          </Button>
                          <Button size='icon' variant='ghost' title='编辑' onClick={() => openEdit(u)}>
                            <Pencil className='size-4' />
                          </Button>
                          <Button
                            size='icon'
                            variant='ghost'
                            title={u.login_disabled ? '允许登录' : '禁止登录'}
                            onClick={() => void toggleLogin(u)}
                          >
                            {u.login_disabled ? (
                              <LockOpen className='size-4' />
                            ) : (
                              <Lock className='size-4' />
                            )}
                          </Button>
                          <Button
                            size='icon'
                            variant='ghost'
                            title='重置密码'
                            onClick={() => void resetPassword(u)}
                          >
                            <RefreshCw className='size-4' />
                          </Button>
                          <Button
                            size='icon'
                            variant='ghost'
                            title='删除'
                            className='text-destructive'
                            onClick={() => void remove(u)}
                          >
                            <Trash2 className='size-4' />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  
    ))
  }

  return (
    <>
      <SectionPageLayout>
        <SectionPageLayout.Title>用户管理</SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          <Button size='sm' variant='outline' onClick={() => setImportOpen(true)}>
            <Upload className='mr-1 size-4' />
            Excel 导入
          </Button>
          <Button size='sm' onClick={openCreate}>
            <Plus className='mr-1 size-4' />
            新建用户
          </Button>
        </SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          <div className='mb-3 flex flex-wrap items-center gap-2'>
            <input
              value={keyword}
              onChange={(e) => {
                setPage(1)
                setKeyword(e.target.value)
              }}
              placeholder='搜索 用户名 / 姓名 / 邮箱 / 手机 / 部门'
              className={fieldClass() + ' max-w-xs'}
            />
            <select
              value={statusFilter}
              onChange={(e) => {
                setPage(1)
                setStatusFilter(e.target.value)
              }}
              className={fieldClass() + ' w-28'}
            >
              <option value=''>全部状态</option>
              <option value='1'>启用</option>
              <option value='2'>禁用</option>
            </select>
            <span className='text-muted-foreground text-xs'>共 {total} 人</span>
          </div>

          <div className='overflow-x-auto rounded-lg border'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>用户名</TableHead>
                  <TableHead>姓名</TableHead>
                  <TableHead>邮箱</TableHead>
                  <TableHead>手机</TableHead>
                  <TableHead>部门</TableHead>
                  <TableHead>分组</TableHead>
                  <TableHead>状态</TableHead>
                  <TableHead>角色</TableHead>
                  <TableHead className='text-right'>密钥</TableHead>
                  <TableHead className='text-right'>今日 tokens</TableHead>
                  <TableHead className='text-right'>操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>{tableBody}</TableBody>
            </Table>
          </div>

          <div className='mt-3 flex items-center justify-end gap-2'>
            <Button
              size='sm'
              variant='outline'
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              上一页
            </Button>
            <span className='text-muted-foreground text-xs'>
              {page} / {totalPages}
            </span>
            <Button
              size='sm'
              variant='outline'
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              下一页
            </Button>
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>

      {/* 新建 / 编辑 */}
      <Dialog
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        title={editing?.id ? '编辑用户' : '新建用户'}
        description={editing?.id ? '修改用户信息与分组绑定' : '创建用户后会自动为其生成一个默认密钥'}
        footer={
          <Button onClick={() => void submit()} disabled={saving}>
            {saving ? '保存中…' : '保存'}
          </Button>
        }
      >
        {editing && (
          <div className='grid gap-3'>
            <label className='grid gap-1.5'>
              <span className='text-sm font-medium'>用户名</span>
              <input
                value={editing.username ?? ''}
                disabled={Boolean(editing.id)}
                onChange={(e) => setEditing({ ...editing, username: e.target.value })}
                className={fieldClass()}
              />
            </label>
            <div className='grid grid-cols-2 gap-3'>
              <label className='grid gap-1.5'>
                <span className='text-sm font-medium'>姓名</span>
                <input
                  value={editing.display_name ?? ''}
                  onChange={(e) => setEditing({ ...editing, display_name: e.target.value })}
                  className={fieldClass()}
                />
              </label>
              <label className='grid gap-1.5'>
                <span className='text-sm font-medium'>部门</span>
                <input
                  value={editing.department ?? ''}
                  onChange={(e) => setEditing({ ...editing, department: e.target.value })}
                  className={fieldClass()}
                />
              </label>
            </div>
            <div className='grid grid-cols-2 gap-3'>
              <label className='grid gap-1.5'>
                <span className='text-sm font-medium'>邮箱</span>
                <input
                  value={editing.email ?? ''}
                  onChange={(e) => setEditing({ ...editing, email: e.target.value })}
                  className={fieldClass()}
                />
              </label>
              <label className='grid gap-1.5'>
                <span className='text-sm font-medium'>手机</span>
                <input
                  value={editing.phone ?? ''}
                  onChange={(e) => setEditing({ ...editing, phone: e.target.value })}
                  className={fieldClass()}
                />
              </label>
            </div>
            <label className='grid gap-1.5'>
              <span className='text-sm font-medium'>密码（留空则自动生成）</span>
              <input
                type='text'
                value={editing.password ?? ''}
                onChange={(e) => setEditing({ ...editing, password: e.target.value })}
                placeholder={editing.id ? '留空表示不修改密码' : '留空自动生成随机密码'}
                className={fieldClass()}
              />
            </label>
            <div className='grid gap-1.5'>
              <span className='text-sm font-medium'>绑定分组（可多选，密钥将按这些分组自动选组）</span>
              <div className='flex flex-wrap gap-2'>
                {(groupList.length > 0 ? groupList : ['default', 'vip']).map((g) => {
                  const active = groups.includes(g)
                  return (
                    <button
                      key={g}
                      type='button'
                      onClick={() => toggleGroup(g)}
                      className={`rounded-md border px-2.5 py-1 text-xs ${
                        active
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border text-muted-foreground'
                      }`}
                    >
                      {g}
                    </button>
                  )
                })}
              </div>
            </div>
            <label className='grid gap-1.5'>
              <span className='text-sm font-medium'>角色（是否管理员）</span>
              <select
                value={editing.role ?? 1}
                onChange={(e) => setEditing({ ...editing, role: Number(e.target.value) })}
                className={fieldClass()}
              >
                <option value={1}>普通用户（仅前台账单与用量）</option>
                <option value={10}>管理员（可进后台管理）</option>
              </select>
            </label>
            <label className='grid gap-1.5'>
              <span className='text-sm font-medium'>状态</span>
              <select
                value={editing.status ?? 1}
                onChange={(e) => setEditing({ ...editing, status: Number(e.target.value) })}
                className={fieldClass()}
              >
                <option value={1}>启用</option>
                <option value={2}>禁用</option>
              </select>
            </label>
          </div>
        )}
      </Dialog>

      {/* 创建/重置结果：一次性展示密码和默认密钥 */}
      <Dialog
        open={created !== null}
        onOpenChange={(open) => !open && setCreated(null)}
        title='请保存以下信息'
        description='密码与默认密钥只展示这一次'
        footer={<Button onClick={() => setCreated(null)}>我已保存</Button>}
      >
        {created && (
          <div className='space-y-2 text-sm'>
            <div>
              <span className='text-muted-foreground'>用户名：</span>
              <span className='font-mono'>{created.username}</span>
            </div>
            <div>
              <span className='text-muted-foreground'>密码：</span>
              <span className='font-mono'>{created.password}</span>
            </div>
            {created.key && (
              <div>
                <span className='text-muted-foreground'>默认密钥：</span>
                <span className='font-mono break-all'>{created.key}</span>
              </div>
            )}
          </div>
        )}
      </Dialog>

      {/* Excel 导入 */}
      <Dialog
        open={importOpen}
        onOpenChange={(open) => {
          setImportOpen(open)
          if (!open) {
            setImportRows(null)
            if (fileRef.current) fileRef.current.value = ''
          }
        }}
        title='Excel 导入用户'
        description='列：用户名 / 姓名 / 邮箱 / 手机 / 部门 / 分组（可多选，逗号分隔）。密码自动生成并在此展示一次。'
        footer={
          <Button onClick={() => void handleImport()} disabled={importing}>
            {importing ? '导入中…' : '开始导入'}
          </Button>
        }
      >
        <div className='grid gap-3'>
          <input ref={fileRef} type='file' accept='.xlsx,.xls' className='text-sm' />
          {importRows && (
            <div className='max-h-64 overflow-auto rounded border'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>用户名</TableHead>
                    <TableHead>密码</TableHead>
                    <TableHead>默认密钥</TableHead>
                    <TableHead>结果</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {importRows.map((row) => (
                    <TableRow key={row.username + (row.error ?? '')}>
                      <TableCell>{row.username}</TableCell>
                      <TableCell className='font-mono text-xs'>{row.password ?? '-'}</TableCell>
                      <TableCell className='font-mono text-xs break-all'>
                        {row.token_key ?? '-'}
                      </TableCell>
                      <TableCell>
                        {row.error ? (
                          <span className='text-destructive text-xs'>{row.error}</span>
                        ) : (
                          <span className='text-xs'>成功</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      </Dialog>

      {/* 按用户维度管理密钥 */}
      <UserKeysDialog user={keysUser} onClose={() => setKeysUser(null)} />
    </>
  )
}
