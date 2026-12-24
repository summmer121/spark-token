import { api } from '@/lib/api'

export type ModelGroup = {
  id: number
  name: string
  description: string
  models: string[]
  sort_order: number
  created_at: number
  updated_at: number
}

export type ChannelModelInfo = {
  id: number
  name: string
  status: number
  group: string
  models: string[]
}

export async function fetchModelGroups(): Promise<{
  groups: ModelGroup[]
  models: string[]
  channels: ChannelModelInfo[]
  groupNames: string[]
}> {
  const res = await api.get<{
    success: boolean
    data: {
      groups: ModelGroup[]
      models: string[]
      channels?: ChannelModelInfo[]
      group_names?: string[]
    }
  }>('/api/model-group/list')
  return {
    groups: res.data.data?.groups ?? [],
    models: res.data.data?.models ?? [],
    channels: res.data.data?.channels ?? [],
    groupNames: res.data.data?.group_names ?? [],
  }
}

export async function saveModelGroup(group: Partial<ModelGroup>) {
  const res = await api.post<{
    success: boolean
    data?: ModelGroup
    message?: string
  }>('/api/model-group/save', group)
  return res.data
}

export async function deleteModelGroup(id: number) {
  const res = await api.delete<{ success: boolean; message?: string }>(
    `/api/model-group/${id}`
  )
  return res.data
}
