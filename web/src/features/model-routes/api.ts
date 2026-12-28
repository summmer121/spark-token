import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

export type RouteStrategy = 'balance' | 'failover' | 'sticky'

export type ModelRouteTarget = {
  id?: number
  route_id?: number
  channel_id: number
  channel_name?: string
  upstream_model: string
  role: 'primary' | 'backup'
  weight: number
  sort_order: number
  enabled: boolean
}

export type ModelRoute = {
  id: number
  name: string
  strategy: RouteStrategy
  sticky_window: number
  fail_threshold: number
  cooldown_seconds: number
  enabled: boolean
  remark: string
  groups: string[]
  created_at: number
  updated_at: number
  targets: ModelRouteTarget[]
}

export type ModelAlias = {
  id: number
  alias: string
  model_name: string
  created_at: number
}

export async function fetchModelRoutes(): Promise<ModelRoute[]> {
  const res = await api.get<{ success: boolean; data: ModelRoute[] }>(
    '/api/model-route/list'
  )
  requireServerSuccess(res.data)
  return res.data.data ?? []
}

export async function saveModelRoute(route: Partial<ModelRoute>) {
  const res = await api.post<{
    success: boolean
    data?: ModelRoute
    message?: string
  }>('/api/model-route/save', route)
  return res.data
}

export async function deleteModelRoute(id: number) {
  const res = await api.delete<{ success: boolean; message?: string }>(
    `/api/model-route/${id}`
  )
  return res.data
}

export async function toggleModelRoute(id: number, enabled: boolean) {
  const res = await api.post<{ success: boolean; message?: string }>(
    `/api/model-route/${id}/toggle`,
    { enabled }
  )
  return res.data
}

export async function fetchModelAliases(): Promise<ModelAlias[]> {
  const res = await api.get<{ success: boolean; data: ModelAlias[] }>(
    '/api/model-route/aliases'
  )
  requireServerSuccess(res.data)
  return res.data.data ?? []
}

export async function saveModelAlias(item: {
  id?: number
  alias: string
  model_name: string
}) {
  const res = await api.post<{ success: boolean; message?: string }>(
    '/api/model-route/aliases/save',
    item
  )
  return res.data
}

export async function deleteModelAlias(id: number) {
  const res = await api.delete<{ success: boolean; message?: string }>(
    `/api/model-route/aliases/${id}`
  )
  return res.data
}

export type ModelRouteLog = {
  id: number
  request_id: string
  route_id: number
  route_name: string
  target_id: number
  role: string
  channel_id: number
  channel_name: string
  upstream_model: string
  event: string
  level: string
  message: string
  fail_count: number
  threshold: number
  cooldown_seconds: number
  status_code: number
  error_code: string
  error_message: string
  created_at: number
  created_at_ms: number
}

export async function fetchModelRouteLogs(routeId?: number, limit = 100) {
  const params = new URLSearchParams({ limit: String(limit) })
  if (routeId) params.set('route_id', String(routeId))
  const res = await api.get<{ success: boolean; data: ModelRouteLog[]; message?: string }>(
    `/api/model-route/logs?${params.toString()}`
  )
  requireServerSuccess(res.data)
  return res.data.data ?? []
}
