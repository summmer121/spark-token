import { api } from '@/lib/api'

export type PlanWindow = {
  start_at?: number
  end_at?: number
  grace?: boolean
  kind: '5h' | '1d' | '7d' | '30d'
  used: number
  limit: number
  reset_at: number
}

export type PlanStatus = {
  subscription_id: number
  plan_id: number
  plan_title: string
  end_at: number
  cache_ratio: number
  windows: PlanWindow[]
  blocked: boolean
}

export type Plan = {
  id: number
  title: string
  window_5h: number
  window_1d: number
  window_7d: number
  window_30d: number
  cache_ratio: number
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
  return res.data.data ?? {}
}

export async function fetchPlans() {
  const res = await api.get<{ success: boolean; data: Plan[] }>('/api/plan/plans')
  return res.data.data ?? []
}

export async function savePlan(plan: Partial<Plan>) {
  const res = await api.post<{ success: boolean; data: Plan }>('/api/plan/plans', plan)
  return res.data
}

export async function deletePlan(id: number) {
  await api.delete(`/api/plan/plans/${id}`)
}

export async function assignPlan(payload: {
  token_ids: number[]
  plan_id: number
  days: number
  note?: string
}) {
  const res = await api.post<{ success: boolean }>('/api/plan/assign', payload)
  return res.data
}
