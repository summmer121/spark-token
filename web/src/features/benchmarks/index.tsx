import { useCallback, useEffect, useMemo, useState } from 'react'
import { confirmDialog } from '@/components/confirm-dialog-service'
import dayjs from 'dayjs'
import { Gauge, Loader2, Plus, RotateCcw, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { getChannels } from '@/features/channels/api'
import type { Channel } from '@/features/channels/types'

import {
  cancelBenchmark,
  deleteBenchmark,
  fetchBenchmarks,
  retryBenchmark,
  type Benchmark,
} from './api'
import { BenchmarkCreateDialog } from './benchmark-create'
import { BenchmarkDetailDialog } from './benchmark-detail'

const STATUS_META: Record<string, { label: string; variant: 'default' | 'secondary' | 'outline' | 'destructive' }> = {
  running: { label: '运行中', variant: 'default' },
  succeeded: { label: '已完成', variant: 'secondary' },
  failed: { label: '失败', variant: 'destructive' },
  canceled: { label: '已取消', variant: 'outline' },
}

const STOP_REASON_TEXT: Record<string, string> = {
  plateau: '吞吐进入平台期',
  upper_bound: '达到并发上限',
  max_points: '达到最大测点数',
  budget_exhausted: '总时长预算用尽',
  high_error_rate: '错误率过高',
  all_requests_failed: '全部请求失败',
  slo_boundary: '已定位 SLO 边界',
  slo_not_met: '最小并发也无法满足 SLO',
  canceled: '已取消',
  interrupted: '服务重启中断',
  invalid_config: '参数无效',
}

function formatTime(ts: number): string {
  if (!ts) return '—'
  return dayjs(ts * 1000).format('YYYY-MM-DD HH:mm:ss')
}

export function BenchmarkPage() {
  const [items, setItems] = useState<Benchmark[]>([])
  const [channels, setChannels] = useState<Channel[]>([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [detailId, setDetailId] = useState<number | null>(null)
  const [retryingId, setRetryingId] = useState<number | null>(null)

  const load = useCallback(async () => {
    try {
      const list = await fetchBenchmarks()
      setItems(list)
    } catch {
      toast.error('加载压测列表失败')
    } finally {
      setLoading(false)
    }
  }, [])

  const loadChannels = useCallback(async () => {
    try {
      const res = await getChannels({ p: 0, page_size: 100 })
      setChannels(res.data?.items ?? [])
    } catch {
      // 渠道列表失败不阻塞压测列表
    }
  }, [])

  useEffect(() => {
    void load()
    void loadChannels()
  }, [load, loadChannels])

  const hasRunning = useMemo(() => items.some((b) => b.status === 'running'), [items])

  useEffect(() => {
    if (!hasRunning) return
    const timer = setInterval(() => void load(), 2500)
    return () => clearInterval(timer)
  }, [hasRunning, load])

  const handleCancel = async (item: Benchmark) => {
    const res = await cancelBenchmark(item.id)
    if (!res.success) {
      toast.error(res.message ?? '取消失败')
      return
    }
    toast.success('已发送取消请求')
    void load()
  }

  const handleRetry = async (item: Benchmark) => {
    if (hasRunning) {
      toast.error('已有压测任务正在运行，请等待完成或取消后再重新测试')
      return
    }
    setRetryingId(item.id)
    try {
      const res = await retryBenchmark(item.id)
      if (!res.success) {
        toast.error(res.message ?? '重新测试失败')
        return
      }
      toast.success('已重新开始测试')
      await load()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '重新测试失败')
    } finally {
      setRetryingId(null)
    }
  }

  const handleDelete = async (item: Benchmark) => {
    const ok = await confirmDialog({
      title: '确认删除压测任务',
      desc: `删除压测任务「${item.name}」？测点记录会一起删除。`,
      confirmText: '删除',
      destructive: true,
    })
    if (!ok) return
    const res = await deleteBenchmark(item.id)
    if (!res.success) {
      toast.error(res.message ?? '删除失败')
      return
    }
    toast.success('已删除')
    void load()
  }

  return (
    <div className='mx-auto flex w-full max-w-6xl flex-col gap-5 p-6'>
      <div className='flex items-start justify-between gap-4'>
        <div>
          <h1 className='flex items-center gap-2 text-xl font-semibold'>
            <Gauge className='size-5' /> 性能测试
          </h1>
          <p className='text-muted-foreground mt-1 text-sm'>
            对渠道上游模型直接压测，自动寻优并发：找峰值吞吐或满足延迟 SLO 的最大并发。仅管理员可用，压测流量按「性能测试」密钥计入日志与用量。
          </p>
        </div>
        <Button onClick={() => setCreating(true)} disabled={hasRunning}>
          <Plus className='mr-1 size-4' /> 新建压测
        </Button>
      </div>

      {hasRunning && (
        <div className='flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-xs'>
          <Loader2 className='size-3.5 animate-spin' /> 有压测任务正在运行，同一时间只允许一个压测任务。
        </div>
      )}

      {loading && (
        <div className='text-muted-foreground flex items-center gap-2 py-10 text-sm'>
          <Loader2 className='size-4 animate-spin' /> 加载中…
        </div>
      )}
      {!loading && items.length === 0 && (
        <div className='text-muted-foreground rounded-lg border border-dashed py-16 text-center text-sm'>
          还没有压测任务。点右上角「新建压测」，选择一个渠道模型开始自动寻优。
        </div>
      )}
      {!loading && items.length > 0 && (
        <div className='space-y-3'>
          {items.map((item) => {
            const meta = STATUS_META[item.status] ?? { label: item.status, variant: 'outline' as const }
            const hasSLO =
              item.slo_ttft_avg_ms > 0 ||
              item.slo_ttft_p95_ms > 0 ||
              item.slo_tpot_avg_ms > 0 ||
              item.slo_tpot_p95_ms > 0
            return (
              <div key={item.id} className='rounded-lg border p-4'>
                <div className='flex flex-wrap items-center justify-between gap-3'>
                  <div className='flex flex-wrap items-center gap-2'>
                    <span className='font-medium'>{item.name}</span>
                    <span className='text-muted-foreground font-mono text-[11px]'>#{item.id}</span>
                    <Badge variant={meta.variant}>
                      {item.status === 'running' && <Loader2 className='mr-1 size-3 animate-spin' />}
                      {meta.label}
                    </Badge>
                    <Badge variant='outline' className='font-normal'>
                      {hasSLO ? 'SLO 目标' : '峰值吞吐'}
                    </Badge>
                  </div>
                  <div className='flex items-center gap-1.5'>
                    <Button size='sm' variant='outline' onClick={() => setDetailId(item.id)}>
                      详情
                    </Button>
                    {item.status === 'running' ? (
                      <Button size='sm' variant='outline' onClick={() => void handleCancel(item)}>
                        <X className='mr-1 size-3.5' /> 取消
                      </Button>
                    ) : (
                      <>
                        {item.status === 'failed' && (
                          <Button
                            size='sm'
                            variant='outline'
                            disabled={hasRunning || retryingId === item.id}
                            onClick={() => void handleRetry(item)}
                          >
                            {retryingId === item.id ? (
                              <Loader2 className='mr-1 size-3.5 animate-spin' />
                            ) : (
                              <RotateCcw className='mr-1 size-3.5' />
                            )}
                            重新测试
                          </Button>
                        )}
                        <Button size='icon' variant='ghost' onClick={() => void handleDelete(item)}>
                          <Trash2 className='size-4' />
                        </Button>
                      </>
                    )}
                  </div>
                </div>

                <div className='text-muted-foreground mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs'>
                  <span>渠道 {item.channel_name}</span>
                  <span>模型 {item.model_name}</span>
                  <span>
                    输入 {item.prompt_tokens} tok / 输出 ≤ {item.output_tokens} tok
                  </span>
                  <span>
                    并发 {item.lower_bound}–{item.upper_bound} · 最多 {item.max_points} 点 · 每点{' '}
                    {item.point_seconds}s
                  </span>
                  <span>创建 {formatTime(item.created_at)}</span>
                </div>

                <div className='mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs'>
                  {item.status === 'succeeded' && item.best_concurrency > 0 && (
                    <>
                      <span className='font-medium'>
                        推荐并发 {item.best_concurrency}
                      </span>
                      <span className='text-muted-foreground tabular-nums'>
                        输出 {item.best_output_tps.toFixed(1)} tok/s
                      </span>
                    </>
                  )}
                  {item.status === 'succeeded' && item.best_concurrency === 0 && (
                    <span className='text-muted-foreground'>未找到满足条件的并发</span>
                  )}
                  {item.stop_reason && (
                    <span className='text-muted-foreground'>
                      停止原因：{STOP_REASON_TEXT[item.stop_reason] ?? item.stop_reason}
                    </span>
                  )}
                  {item.status === 'failed' && item.error && (
                    <span className='text-destructive'>{item.error}</span>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {creating && (
        <BenchmarkCreateDialog
          channels={channels}
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false)
            void load()
            setDetailId(id)
          }}
        />
      )}
      {detailId !== null && (
        <BenchmarkDetailDialog
          id={detailId}
          onClose={() => {
            setDetailId(null)
            void load()
          }}
        />
      )}
    </div>
  )
}
