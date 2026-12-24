import { api } from '@/lib/api'

export type AdminUser = {
  id: number
  username: string
  display_name: string
  role: number
  status: number
  email: string
  phone: string
  department: string
  auto_groups: string[]
  source: string
  pack_total: number
  pack_used: number
  created_at: number
  last_login_at: number
  token_count: number
}

export type AdminUserListParams = {
  page?: number
  pageSize?: number
  keyword?: string
  status?: number
  group?: string
}

export async function fetchAdminUsers(params: AdminUserListParams = {}) {
  const q = new URLSearchParams()
  q.set('p', String(params.page ?? 1))
  q.set('page_size', String(params.pageSize ?? 20))
  if (params.keyword) q.set('keyword', params.keyword)
  if (params.status !== undefined) q.set('status', String(params.status))
  if (params.group) q.set('group', params.group)
  const res = await api.get(`/api/user/admin/list?${q.toString()}`)
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '加载失败')
  return body.data as { items: AdminUser[]; total: number }
}

export type AdminUserPayload = {
  id?: number
  username?: string
  password?: string
  display_name?: string
  email?: string
  phone?: string
  department?: string
  auto_groups?: string[]
  role?: number
  status?: number
  remark?: string
}

export async function createAdminUser(payload: AdminUserPayload) {
  const res = await api.post('/api/user/admin', payload)
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '创建失败')
  return body.data as {
    user: AdminUser
    password: string
    token: { id: number; key: string }
  }
}

export async function updateAdminUser(payload: AdminUserPayload) {
  const res = await api.put('/api/user/admin', payload)
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '保存失败')
  return body.data as AdminUser
}

export async function deleteAdminUser(id: number) {
  const res = await api.delete(`/api/user/admin/${id}`)
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '删除失败')
  return true
}

export async function resetAdminUserPassword(id: number, password?: string) {
  const res = await api.post(`/api/user/admin/${id}/password`, {
    password: password ?? '',
  })
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '重置失败')
  return body.data as { password: string }
}

export type ImportUserRow = {
  username: string
  display_name?: string
  password?: string
  token_key?: string
  error?: string
}

export async function importAdminUsers(file: File) {
  const form = new FormData()
  form.append('file', file)
  const res = await api.post('/api/user/admin/import', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  })
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '导入失败')
  return body.data as {
    items: ImportUserRow[]
    success: number
    failed: number
  }
}

export async function fetchGroups(): Promise<string[]> {
  const res = await api.get('/api/group/')
  const body = res.data
  if (!body?.success) return []
  return body.data ?? []
}
