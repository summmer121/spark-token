import { api } from '@/lib/api'

type ApiKeyModelSource = {
  model_limits_enabled?: boolean | null
  model_limits?: string | null
  group?: string | null
  auto_groups?: string[] | null
}

/** 密钥实际生效的分组：多分组密钥使用 auto_groups 快照。 */
export function getApiKeyModelGroups(apiKey: ApiKeyModelSource): string[] {
  if (apiKey.group === 'auto') {
    return apiKey.auto_groups?.length ? apiKey.auto_groups : ['auto']
  }
  return [apiKey.group || '']
}

/** 按分组拉取模型；多分组一次请求由后端合并去重。 */
export async function fetchModelsForGroups(groups: string[]): Promise<string[]> {
  const unique = [...new Set(groups.map((group) => group.trim()).filter(Boolean))]
  if (unique.length === 0) unique.push('')
  const params =
    unique.length > 1 ? { groups: unique.join(',') } : { group: unique[0] }
  try {
    const res = await api.get<{ success: boolean; data?: string[] }>(
      '/api/user/models',
      { params }
    )
    return (res.data.data ?? []).filter(
      (item): item is string => typeof item === 'string' && item.length > 0
    )
  } catch {
    return []
  }
}

/** 解析某个密钥可用模型：优先使用 model_limits，否则按其实际分组拉取并合并。 */
export async function resolveApiKeyModels(apiKey: ApiKeyModelSource): Promise<string[]> {
  if (apiKey.model_limits_enabled) {
    return (apiKey.model_limits || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  }
  return fetchModelsForGroups(getApiKeyModelGroups(apiKey))
}
