import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

export type Department = {
  id: number
  name: string
  parent_id: number
  path: string
  manager_user_id: number
  manager_name?: string
  manager_username?: string
  token_quota: number
  used_tokens: number
  member_count: number
  subtree_used: number
  allocated_tokens: number
  remark: string
}

export type DeptUser = {
  id: number
  username: string
  display_name: string
  email: string
  phone: string
  department: string
  department_id: number
  auto_groups: string[]
  status: number
}

export type DeptPackRequest = {
  id: number
  user_id: number
  amount: number
  reason: string
  status: number
  review_note: string
  approver_dept_id?: number
  approver_user_id?: number
  approver_dept_name?: string
  approver_user_name?: string
  created_at: number
  username: string
  display_name: string
  department: string
}

export async function listDepartments(): Promise<Department[]> {
  const res = await api.get<{ success: boolean; data?: Department[]; message?: string }>('/api/department/tree')
  return requireServerSuccess(res.data).data ?? []
}

export async function saveDepartment(payload: Partial<Department>) {
  const res = await api.post<{ success: boolean; data?: Department; message?: string }>('/api/department/save', payload)
  return requireServerSuccess(res.data).data
}

export async function deleteDepartment(id: number) {
  const res = await api.delete<{ success: boolean; message?: string }>(`/api/department/${id}`)
  return requireServerSuccess(res.data)
}

export async function listDeptUsers(deptId: number, keyword = ''): Promise<DeptUser[]> {
  const res = await api.get<{ success: boolean; data?: DeptUser[]; message?: string }>(
    `/api/department/${deptId}/users${keyword ? `?keyword=${encodeURIComponent(keyword)}` : ''}`
  )
  return requireServerSuccess(res.data).data ?? []
}

export async function saveDeptUser(payload: {
  id?: number
  department_id: number
  username?: string
  password?: string
  display_name?: string
  email?: string
  phone?: string
  status?: number
}) {
  const res = await api.post<{ success: boolean; data?: unknown; message?: string }>('/api/department/user/save', payload)
  return requireServerSuccess(res.data).data
}

export async function deleteDeptUser(id: number) {
  const res = await api.delete<{ success: boolean; message?: string }>(`/api/department/user/${id}`)
  return requireServerSuccess(res.data)
}

export async function listDeptPackRequests(status = ''): Promise<DeptPackRequest[]> {
  const res = await api.get<{ success: boolean; data?: { items: DeptPackRequest[] }; message?: string }>(
    `/api/department/pack-requests${status !== '' ? `?status=${status}` : ''}`
  )
  return requireServerSuccess(res.data).data?.items ?? []
}

export async function reviewDeptPackRequest(id: number, approve: boolean, note = '') {
  const res = await api.post<{ success: boolean; data?: unknown; message?: string }>(
    `/api/department/pack-requests/${id}/${approve ? 'approve' : 'reject'}`,
    { note }
  )
  return requireServerSuccess(res.data).data
}
