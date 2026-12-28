import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

export type BenchmarkStatus = 'running' | 'succeeded' | 'failed' | 'canceled'

export type Benchmark = {
  id: number
  name: string
  description: string
  channel_id: number
  channel_name: string
  model_name: string
  prompt_tokens: number
  output_tokens: number
  slo_ttft_avg_ms: number
  slo_ttft_p95_ms: number
  slo_tpot_avg_ms: number
  slo_tpot_p95_ms: number
  lower_bound: number
  upper_bound: number
  max_points: number
  point_seconds: number
  min_requests: number
  max_total_seconds: number
  status: BenchmarkStatus
  error: string
  stop_reason: string
  best_concurrency: number
  best_output_tps: number
  summary: string
  created_by: number
  created_at: number
  started_at: number
  finished_at: number
}

export type BenchmarkPoint = {
  id: number
  benchmark_id: number
  seq: number
  concurrency: number
  requests: number
  successes: number
  errors: number
  error_sample: string
  passed_slo: boolean
  duration_ms: number
  prompt_tokens: number
  completion_tokens: number
  cache_tokens: number
  requests_per_second: number
  output_tps: number
  input_tps: number
  total_tps: number
  ttft_avg_ms: number
  ttft_p95_ms: number
  ttft_p99_ms: number
  tpot_avg_ms: number
  tpot_p95_ms: number
  latency_avg_ms: number
  latency_p95_ms: number
  created_at: number
}

export type BenchmarkDetail = Benchmark & {
  points: BenchmarkPoint[]
}

export type CreateBenchmarkInput = {
  name?: string
  description?: string
  channel_id: number
  model_name: string
  prompt_tokens: number
  output_tokens: number
  slo_ttft_avg_ms: number
  slo_ttft_p95_ms: number
  slo_tpot_avg_ms: number
  slo_tpot_p95_ms: number
  lower_bound: number
  upper_bound: number
  max_points: number
  point_seconds: number
  min_requests: number
  max_total_seconds: number
}

export async function fetchBenchmarks(): Promise<Benchmark[]> {
  const res = await api.get<{ success: boolean; data: Benchmark[] }>('/api/benchmark/')
  requireServerSuccess(res.data)
  return res.data.data ?? []
}

export async function fetchBenchmark(id: number): Promise<BenchmarkDetail> {
  const res = await api.get<{ success: boolean; data: BenchmarkDetail }>(
    `/api/benchmark/${id}`
  )
  requireServerSuccess(res.data)
  return res.data.data
}

export async function createBenchmark(input: CreateBenchmarkInput) {
  const res = await api.post<{
    success: boolean
    data?: Benchmark
    message?: string
  }>('/api/benchmark/', input)
  return res.data
}

export async function cancelBenchmark(id: number) {
  const res = await api.post<{ success: boolean; message?: string }>(
    `/api/benchmark/${id}/cancel`
  )
  return res.data
}

export async function retryBenchmark(id: number) {
  const res = await api.post<{
    success: boolean
    data?: Benchmark
    message?: string
  }>(`/api/benchmark/${id}/retry`)
  return res.data
}

export async function deleteBenchmark(id: number) {
  const res = await api.delete<{ success: boolean; message?: string }>(
    `/api/benchmark/${id}`
  )
  return res.data
}
