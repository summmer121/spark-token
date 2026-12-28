import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

/** One aggregated row of the usage overview. A key is a user in this gateway,
 * so the key table carries no separate owner column. */
export type UsageOverviewMetric = {
  label: string
  requests: number
  prompt_tokens: number
  completion_tokens: number
  cache_tokens: number
  total_tokens: number
  cache_hit_rate: number
  quota: number
  avg_use_time: number
  last_used_at: number
}

/** One day of the window. */
export type UsageOverviewDaily = {
  date: string
  requests: number
  prompt_tokens: number
  completion_tokens: number
  cache_tokens: number
  total_tokens: number
  cache_hit_rate: number
  quota: number
}

/** Window totals plus the grouping tables. */
export type UsageOverviewData = {
  start_ts: number
  end_ts: number
  totals: {
    requests: number
    prompt_tokens: number
    completion_tokens: number
    cache_tokens: number
    total_tokens: number
    cache_hit_rate: number
    quota: number
    avg_use_time: number
    users: number
    models: number
  }
  daily: UsageOverviewDaily[]
  by_user: UsageOverviewMetric[]
  by_model: UsageOverviewMetric[]
  by_channel: UsageOverviewMetric[]
}

/** Reads the overview for one window. */
export async function fetchUsageOverview(
  startTs: number,
  endTs: number,
  self = true
): Promise<UsageOverviewData> {
  const params = new URLSearchParams({
    start_timestamp: String(startTs),
    end_timestamp: String(endTs),
  })
  // 只统计当前账号自己创建的密钥，已删除的测试 key 不会出现
  if (self) params.set('self', '1')
  const res = await api.get(`/api/usage-overview/?${params.toString()}`)
  requireServerSuccess(res.data)
  return res.data.data as UsageOverviewData
}
