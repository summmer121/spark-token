import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import type {
  GuardrailDryRunResult,
  GuardrailEvent,
  GuardrailPolicy,
  GuardrailStats,
} from './types'

export async function listGuardrailPolicies(): Promise<GuardrailPolicy[]> {
  const res = await api.get<{ success: boolean; data?: GuardrailPolicy[] }>(
    '/api/guardrail/policies'
  )
  return requireServerSuccess(res.data).data ?? []
}

export async function saveGuardrailPolicy(
  policy: Partial<GuardrailPolicy>
): Promise<GuardrailPolicy> {
  const res = await api.post<{
    success: boolean
    data?: GuardrailPolicy
    message?: string
  }>('/api/guardrail/policies/save', policy)
  const data = requireServerSuccess(res.data)
  return data.data as GuardrailPolicy
}

export async function deleteGuardrailPolicy(id: number) {
  const res = await api.delete<{ success: boolean; message?: string }>(
    `/api/guardrail/policies/${id}`
  )
  return requireServerSuccess(res.data)
}

export async function listGuardrailEvents(params?: {
  limit?: number
  policy_id?: number
  stage?: string
  action?: string
}): Promise<GuardrailEvent[]> {
  const res = await api.get<{ success: boolean; data?: GuardrailEvent[] }>(
    '/api/guardrail/events',
    { params }
  )
  return requireServerSuccess(res.data).data ?? []
}

export async function dryRunGuardrail(payload: {
  policy: Partial<GuardrailPolicy>
  prompt: string
  reply: string
}): Promise<GuardrailDryRunResult> {
  const res = await api.post<{
    success: boolean
    data?: GuardrailDryRunResult
    message?: string
  }>('/api/guardrail/dry_run', payload)
  return requireServerSuccess(res.data).data as GuardrailDryRunResult
}

export async function getGuardrailStats(): Promise<GuardrailStats> {
  const res = await api.get<{ success: boolean; data?: GuardrailStats }>('/api/guardrail/stats')
  return requireServerSuccess(res.data).data as GuardrailStats
}

export async function exportGuardrailPolicies(): Promise<{ version: number; policies: GuardrailPolicy[] }> {
  const res = await api.get<{ success: boolean; data?: { version: number; policies: GuardrailPolicy[] } }>(
    '/api/guardrail/policies/export'
  )
  return requireServerSuccess(res.data).data as { version: number; policies: GuardrailPolicy[] }
}

export async function importGuardrailPolicies(payload: { version?: number; policies: GuardrailPolicy[] }): Promise<{ created: number; skipped: number }> {
  const res = await api.post<{ success: boolean; data?: { created: number; skipped: number }; message?: string }>(
    '/api/guardrail/policies/import',
    payload
  )
  return requireServerSuccess(res.data).data as { created: number; skipped: number }
}
