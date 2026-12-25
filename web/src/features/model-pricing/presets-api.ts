import { api } from '@/lib/api'

import type { PricingValues } from './pricing'

export type ModelPricingPreset = {
  id: number
  name: string
  remark: string
  pricing: PricingValues
  created_at: number
  updated_at: number
}

export async function listPricingPresets(): Promise<ModelPricingPreset[]> {
  const res = await api.get('/api/model_pricing_preset/list')
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '加载价格模式失败')
  return (body.data ?? []) as ModelPricingPreset[]
}

export async function savePricingPreset(payload: {
  id?: number
  name: string
  remark?: string
  pricing: PricingValues
}): Promise<ModelPricingPreset> {
  const res = await api.post('/api/model_pricing_preset/save', payload)
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '保存价格模式失败')
  return body.data as ModelPricingPreset
}

export async function deletePricingPreset(id: number): Promise<void> {
  const res = await api.delete(`/api/model_pricing_preset/${id}`)
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '删除价格模式失败')
}

export async function assignPricingPreset(
  presetId: number,
  models: string[]
): Promise<string[]> {
  const res = await api.post('/api/model_pricing_preset/assign', {
    preset_id: presetId,
    models,
  })
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '分配价格模式失败')
  return (body.data?.models ?? models) as string[]
}
