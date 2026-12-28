import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

export type PlanWindow = {
  start_at?: number
  end_at?: number
  grace?: boolean
  kind: '5h' | '1d' | '7d' | '30d'
  used: number
  limit: number
  reset_at: number
}

export type BillingMode = 'plan' | 'token_pack' | 'wallet'

export type PlanStatus = {
  subscription_id: number
  plan_id: number
  plan_title: string
  end_at: number
  cache_ratio: number
  windows: PlanWindow[]
  blocked: boolean
  billing_type?: 'token' | 'wallet'
  wallet_quota?: number
  wallet_used?: number
  billing_mode?: BillingMode
  token_pack_total?: number
  token_pack_used?: number
  token_pack_cache_ratio?: number
  wallet_balance?: number
  wallet_balance_usd?: number
}

export type Plan = {
  id: number
  title: string
  window_5h: number
  window_1d: number
  window_7d: number
  window_30d: number
  cache_ratio: number
  billing_type: 'token' | 'wallet'
  wallet_quota: number
  model_scope: string
  group_scope: string
  status: number
  created_at: number
  updated_at: number
}

export async function fetchTokenPlanStatus(tokenIds: number[]) {
  if (tokenIds.length === 0) return {} as Record<string, PlanStatus>
  const res = await api.get<{ success: boolean; data: Record<string, PlanStatus> }>(
    '/api/plan/token-status',
    { params: { token_ids: tokenIds.join(',') } }
  )
  requireServerSuccess(res.data)
  return res.data.data ?? {}
}

export async function fetchUserPlanStatus(userIds: number[]) {
  if (userIds.length === 0) return {} as Record<string, PlanStatus>
  const res = await api.get<{ success: boolean; data: Record<string, PlanStatus> }>(
    '/api/plan/user-status',
    { params: { user_ids: userIds.join(',') } }
  )
  requireServerSuccess(res.data)
  return res.data.data ?? {}
}

export async function fetchPlans() {
  const res = await api.get<{ success: boolean; data: Plan[] }>('/api/plan/plans')
  requireServerSuccess(res.data)
  return res.data.data ?? []
}

export async function savePlan(plan: Partial<Plan>) {
  const res = await api.post<{ success: boolean; data: Plan }>('/api/plan/plans', plan)
  return requireServerSuccess(res.data)
}

export async function deletePlan(id: number) {
  const res = await api.delete<{ success?: boolean; message?: string }>(`/api/plan/plans/${id}`)
  requireServerSuccess(res.data)
}

export async function assignPlan(payload: {
  token_ids?: number[]
  user_ids?: number[]
  plan_id: number
  days: number
  note?: string
}) {
  const res = await api.post<{ success: boolean; message?: string; data?: unknown }>('/api/plan/assign', payload)
  return res.data
}

export async function assignBilling(payload: {
  token_ids?: number[]
  user_ids?: number[]
  mode: BillingMode
  plan_id?: number
  days?: number
  note?: string
  token_pack_total?: number
  token_pack_cache_ratio?: number
  wallet_balance?: number
  wallet_delta?: number
}) {
  const res = await api.post<{ success: boolean; message?: string; data?: unknown }>(
    '/api/plan/assign-billing',
    payload
  )
  return res.data
}
