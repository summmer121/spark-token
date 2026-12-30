import { api } from '@/lib/api'

export type AdminUser = {
  id: number
  username: string
  display_name: string
  role: number
  status: number
  login_disabled: boolean
  email: string
  phone: string
  department: string
  department_id: number
  auto_groups: string[]
  source: string
  pack_total: number
  pack_used: number
  billing_mode: 'plan' | 'token_pack' | 'wallet'
  wallet_balance: number
  wallet_balance_usd: number
  today_tokens: number
  created_at: number
  last_login_at: number
  token_count: number
  key_id: number
  key_masked: string
  plan_title: string
  plan_expires_at: number
  subscription_id: number
  available: boolean
  unavailable_reason: string
}

export type AdminUserListParams = {
  page?: number
  pageSize?: number
  keyword?: string
  username?: string
  display_name?: string
  email?: string
  phone?: string
  department?: string
  department_id?: number
  status?: number
  available?: number
  source?: string
  group?: string
  role?: number
  login_disabled?: boolean
  plan?: string
  created_from?: number
  created_to?: number
}

function appendAdminUserFilterParams(
  q: URLSearchParams,
  params: AdminUserListParams
) {
  if (params.keyword) q.set('keyword', params.keyword)
  if (params.username) q.set('username', params.username)
  if (params.display_name) q.set('display_name', params.display_name)
  if (params.email) q.set('email', params.email)
  if (params.phone) q.set('phone', params.phone)
  if (params.department) q.set('department', params.department)
  if (params.status !== undefined) q.set('status', String(params.status))
  if (params.available !== undefined) q.set('available', String(params.available))
  if (params.source) q.set('source', params.source)
  if (params.group) q.set('group', params.group)
  if (params.role !== undefined) q.set('role', String(params.role))
  if (params.login_disabled !== undefined) {
    q.set('login_disabled', params.login_disabled ? '1' : '0')
  }
  if (params.plan) q.set('plan', params.plan)
  if (params.created_from !== undefined) {
    q.set('created_from', String(params.created_from))
  }
  if (params.created_to !== undefined) {
    q.set('created_to', String(params.created_to))
  }
}

export async function fetchAdminUsers(params: AdminUserListParams = {}) {
  const q = new URLSearchParams()
  q.set('p', String(params.page ?? 1))
  q.set('page_size', String(params.pageSize ?? 20))
  appendAdminUserFilterParams(q, params)
  const res = await api.get(`/api/user/admin/list?${q.toString()}`)
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '加载失败')
  return body.data as {
    items: AdminUser[]
    total: number
    ldap_enabled?: boolean
  }
}

export type AdminUserPayload = {
  id?: number
  username?: string
  password?: string
  display_name?: string
  email?: string
  phone?: string
  department?: string
  department_id?: number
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

/** 设置是否允许用户登录平台（不影响其密钥调用）。 */
export async function setAdminUserLoginAccess(id: number, allowLogin: boolean) {
  const res = await api.put('/api/user/admin/login-access', {
    id,
    allow_login: allowLogin,
  })
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '操作失败')
  return body.data as { id: number; login_disabled: boolean }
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

export async function resetAdminUserKey(id: number) {
  const res = await api.post(`/api/user/admin/${id}/reset-key`)
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '重置失败')
  return body.data as { id: number; key: string }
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

export type AdminUserToken = {
  id: number
  user_id: number
  name: string
  key: string
  masked_key: string
  status: number
  group: string
  auto_groups: string[]
  billing_mode: string
  created_time: number
  accessed_time: number
  expired_time: number
}

export type AdminUserUsageBucket = {
  tokens: number
  prompt_tokens: number
  completion_tokens: number
  requests: number
}

export type AdminUserUsage = {
  today: AdminUserUsageBucket
  week: AdminUserUsageBucket
  month: AdminUserUsageBucket
  models: { model_name: string; tokens: number; requests: number }[]
}

export async function fetchAdminUserTokens(userId: number) {
  const res = await api.get(`/api/user/admin/${userId}/tokens`)
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '加载密钥失败')
  return body.data as { items: AdminUserToken[]; usage?: AdminUserUsage | null }
}

export async function createAdminUserToken(userId: number, name: string) {
  const res = await api.post(`/api/user/admin/${userId}/tokens`, { name })
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '创建密钥失败')
  return body.data as AdminUserToken
}

export async function updateAdminUserToken(payload: {
  id: number
  name?: string
  status?: number
}) {
  const res = await api.put('/api/user/admin/token', payload)
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '更新密钥失败')
  return body.data as AdminUserToken
}

export async function deleteAdminUserToken(id: number) {
  const res = await api.delete(`/api/user/admin/token/${id}`)
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '删除密钥失败')
  return true
}

/** 批量分配分组（同步该用户名下密钥的分组）。 */
export async function bulkSetAdminUserGroups(ids: number[], autoGroups: string[]) {
  const res = await api.post('/api/user/admin/bulk-groups', {
    ids,
    auto_groups: autoGroups,
  })
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '批量分配分组失败')
  return body.data as { updated: number }
}

/** 批量设置是否允许登录。 */
export async function bulkSetAdminUserLoginAccess(
  ids: number[],
  allowLogin: boolean
) {
  const res = await api.post('/api/user/admin/bulk-login-access', {
    ids,
    allow_login: allowLogin,
  })
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '批量设置登录权限失败')
  return body.data as { updated: number; skipped: number }
}

export type AdminPlan = {
  id: number
  title: string
  window_5h: number
  window_1d: number
  window_7d: number
  window_30d: number
  status: number
}

export async function fetchAdminPlans(): Promise<AdminPlan[]> {
  const res = await api.get('/api/plan/plans')
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '加载套餐失败')
  return (body.data ?? []) as AdminPlan[]
}

/** 给一组用户分配套餐（绑定用户，与密钥无关；days=0 表示永不过期）。 */
export async function assignAdminPlan(params: {
  userIds: number[]
  planId: number
  days: number
  note?: string
}) {
  const res = await api.post('/api/plan/assign', {
    user_ids: params.userIds,
    plan_id: params.planId,
    days: params.days,
    note: params.note ?? '',
  })
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '分配套餐失败')
  return body.data
}


/** 取消指定用户的当前套餐（传 subscription_id）。 */
export async function revokeAdminUserPlan(subscriptionId: number) {
  const res = await api.post('/api/plan/revoke', { id: subscriptionId })
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '取消套餐失败')
  return body.data
}

/** 批量取消所选用户的套餐。 */
export async function bulkRevokeAdminUserPlans(userIds: number[]) {
  const res = await api.post('/api/plan/revoke-bulk', { user_ids: userIds })
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '批量取消套餐失败')
  return body.data as { revoked: number }
}


/** 从 LDAP 目录同步用户到本地用户列表。 */
export async function syncAdminLdapUsers() {
  const res = await api.post('/api/user/admin/ldap-sync')
  const body = res.data
  if (!body?.success) throw new Error(body?.message || 'LDAP 同步失败')
  return body.data as {
    total: number
    created: number
    updated: number
    skipped: number
    failed: string[]
  }
}


/** 获取当前筛选条件下的全部用户 ID（跨页全选）。 */
export async function fetchAdminUserIds(params: AdminUserListParams = {}) {
  const q = new URLSearchParams()
  appendAdminUserFilterParams(q, params)
  const res = await api.get(`/api/user/admin/list-ids?${q.toString()}`)
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '获取用户列表失败')
  return body.data as { ids: number[]; total: number }
}


export type LdapSyncSchedule = {
  mode: 'off' | 'daily' | 'weekly' | 'monthly'
  weekday: number
  day: number
  hour: number
  minute: number
}

export type LdapSyncConfig = {
  interval_minutes: number
  schedule: LdapSyncSchedule
  last_sync_at: number
  last_result: {
    total?: number
    created?: number
    updated?: number
    skipped?: number
    failed?: string[]
  }
}

export async function fetchLdapSyncConfig(): Promise<LdapSyncConfig> {
  const res = await api.get('/api/user/admin/ldap-sync-config')
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '加载 LDAP 同步配置失败')
  return (body.data ?? {
    interval_minutes: 0,
    schedule: { mode: 'off', weekday: 1, day: 1, hour: 3, minute: 0 },
    last_sync_at: 0,
    last_result: {},
  }) as LdapSyncConfig
}

export async function updateLdapSyncConfig(schedule: LdapSyncSchedule) {
  const res = await api.post('/api/user/admin/ldap-sync-config', { schedule })
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '保存 LDAP 同步周期失败')
}

export async function bulkSetAdminUserDepartment(userIds: number[], departmentId: number) {
  const res = await api.post('/api/user/admin/bulk-department', {
    user_ids: userIds,
    department_id: departmentId,
  })
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '移动部门失败')
  return body.data as { updated: number }
}
