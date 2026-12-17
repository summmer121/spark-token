/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

/** One relay request's summary row, as the list returns it. */
export interface RequestLogSummary {
  id: number
  log_id: number
  user_id: number
  token_id: number
  token_name?: string
  request_id: string
  created_at: number
  path: string
  relay_format: string
  model_name: string
  upstream_model_name: string
  channel_id: number
  channel_name: string
  model_route_id: number
  is_stream: boolean
  request_bytes: number
  response_bytes: number
  status_code: number
  use_time_ms: number
  prompt_tokens: number
  completion_tokens: number
  quota: number
  error: string
  bodies_retained: boolean
}

/** The readable input and output stored for one summary row. */
export interface RequestLogBody {
  input: string
  output: string
  input_truncated: boolean
  output_truncated: boolean
}

export interface RequestLogListParams {
  page?: number
  pageSize?: number
  tokenId?: number
  channelId?: number
  modelName?: string
  modelRouteId?: boolean
  path?: string
  onlyError?: boolean
  startTimestamp?: number
  endTimestamp?: number
}

export interface RequestLogListResponse {
  items: RequestLogSummary[]
  total: number
  page: number
  page_size: number
}

/** Lists request summaries. */
export async function getRequestLogs(
  params: RequestLogListParams = {}
): Promise<RequestLogListResponse> {
  const search = new URLSearchParams()
  search.set('p', String(params.page ?? 1))
  search.set('page_size', String(params.pageSize ?? 20))
  if (params.tokenId) search.set('token_id', String(params.tokenId))
  if (params.channelId) search.set('channel_id', String(params.channelId))
  if (params.modelName) search.set('model_name', params.modelName)
  if (params.modelRouteId) search.set('model_route_id', 'all')
  if (params.path) search.set('path', params.path)
  if (params.onlyError) search.set('only_error', 'true')
  if (params.startTimestamp) {
    search.set('start_timestamp', String(params.startTimestamp))
  }
  if (params.endTimestamp) {
    search.set('end_timestamp', String(params.endTimestamp))
  }
  const res = await api.get(`/api/log/request/?${search.toString()}`)
  return res.data.data as RequestLogListResponse
}

/** Reads one summary row with its bodies. */
export async function getRequestLogDetail(
  id: number
): Promise<{ summary: RequestLogSummary; body: RequestLogBody }> {
  const res = await api.get(`/api/log/request/${id}`)
  return res.data.data as { summary: RequestLogSummary; body: RequestLogBody }
}

/** One key's aggregated usage over the window. */
export interface KeyMetric {
  token_id: number
  token_name: string
  requests: number
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
  quota: number
  avg_use_time_ms: number
  error_count: number
  last_used_at: number
}

/** The key-dimension dashboard summary. */
export interface KeyMetricOverview {
  start_ts: number
  end_ts: number
  active_keys: number
  total_requests: number
  total_tokens: number
  total_quota: number
  error_requests: number
  avg_use_time_ms: number
  top_keys: KeyMetric[]
}

/** Reads the key dashboard overview. */
export async function getKeyMetricOverview(
  startTimestamp?: number,
  endTimestamp?: number,
  limit = 10
): Promise<KeyMetricOverview> {
  const search = new URLSearchParams()
  search.set('limit', String(limit))
  if (startTimestamp) search.set('start_timestamp', String(startTimestamp))
  if (endTimestamp) search.set('end_timestamp', String(endTimestamp))
  const res = await api.get(`/api/key-metrics/overview?${search.toString()}`)
  return res.data.data as KeyMetricOverview
}

/** Lists per-key aggregate rows. */
export async function getKeyMetrics(
  startTimestamp?: number,
  endTimestamp?: number,
  limit = 100
): Promise<KeyMetric[]> {
  const search = new URLSearchParams()
  search.set('limit', String(limit))
  if (startTimestamp) search.set('start_timestamp', String(startTimestamp))
  if (endTimestamp) search.set('end_timestamp', String(endTimestamp))
  const res = await api.get(`/api/key-metrics/?${search.toString()}`)
  return res.data.data.items as KeyMetric[]
}

/** One snapshot pushed by the key monitoring stream. */
export interface KeyMetricsEvent {
  generated_at: number
  overview: KeyMetricOverview | null
  keys: KeyMetric[]
}

/**
 * Subscribes to the key monitoring stream. The server sends a full snapshot on
 * every event, so the callback can replace its state wholesale. Returns a
 * function that closes the stream.
 *
 * EventSource cannot set request headers, so the access token travels in the
 * query string; the stream route is the only one that accepts it there.
 */
export function subscribeKeyMetrics(
  onEvent: (event: KeyMetricsEvent) => void,
  onError?: (message: string) => void
): () => void {
  const token = useAuthStore.getState().auth.accessToken
  const query = token ? `?token=${encodeURIComponent(token)}` : ''
  const source = new EventSource(`/api/key-metrics/stream${query}`, {
    withCredentials: true,
  })
  source.addEventListener('metrics', (event) => {
    try {
      onEvent(JSON.parse((event as MessageEvent).data) as KeyMetricsEvent)
    } catch {
      // A malformed frame is skipped; the next snapshot replaces the state.
    }
  })
  source.addEventListener('error', () => {
    // EventSource reconnects on its own; surface the state so the UI can show
    // that the numbers are stale rather than silently freezing.
    onError?.('disconnected')
  })
  return () => source.close()
}
