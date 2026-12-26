import { useEffect, useMemo, useState } from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import { Loader2, X } from 'lucide-react'
import { toast } from 'sonner'

import {
  DataTableBulkActions,
  DataTablePage,
  useDataTable,
} from '@/components/data-table'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

import { BenchmarkLineChart } from './charts'
import {
  cancelBenchmark,
  fetchBenchmark,
  type BenchmarkDetail,
  type BenchmarkPoint,
} from './api'

const STOP_REASON_TEXT: Record<string, string> = {
  plateau: '吞吐进入平台期',
  upper_bound: '达到并发上限',
  max_points: '达到最大测点数',
  budget_exhausted: '总时长预算用尽',
  high_error_rate: '错误率过高',
  all_requests_failed: '全部请求失败',
  slo_boundary: '已定位 SLO 边界',
  slo_not_met: '最小并发也无法满足 SLO',
  canceled: '已手动取消',
  invalid_config: '参数无效',
  interrupted: '服务重启中断',
}

const STATUS_TEXT: Record<string, string> = {
  running: '运行中',
  succeeded: '已完成',
  failed: '失败',
  canceled: '已取消',
}

function formatMs(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '—'
  return `${value.toFixed(0)} ms`
}

function formatTps(value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (value >= 100) return value.toFixed(0)
  return value.toFixed(1)
}

function successRateText(point: BenchmarkPoint): string {
  if (point.requests <= 0) return '—'
  return `${((point.successes / point.requests) * 100).toFixed(1)}%`
}

function SummaryCard(props: { label: string; value: string; hint?: string }) {
  return (
    <div className='rounded-lg border p-3'>
      <div className='text-muted-foreground text-[11px]'>{props.label}</div>
      <div className='mt-1 text-lg font-semibold tabular-nums'>{props.value}</div>
      {props.hint && <div className='text-muted-foreground mt-0.5 text-[11px]'>{props.hint}</div>}
    </div>
  )
}

export function BenchmarkDetailDialog(props: { id: number; onClose: () => void }) {
  const [detail, setDetail] = useState<BenchmarkDetail | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const load = async () => {
      try {
        const data = await fetchBenchmark(props.id)
        if (cancelled) return
        setDetail(data)
        setLoading(false)
        if (data.status === 'running') {
          timer = setTimeout(load, 2000)
        }
      } catch {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [props.id])

  const points = detail?.points ?? []
  const bestKey = detail?.best_concurrency ? String(detail.best_concurrency) : ''
  const bestPoint =
    points.find((p) => p.concurrency === detail?.best_concurrency) ?? null
  const xLabels = points.map((p) => String(p.concurrency))

  const handleCancel = async () => {
    const res = await cancelBenchmark(props.id)
    if (!res.success) {
      toast.error(res.message ?? '取消失败')
      return
    }
    toast.success('已发送取消请求')
  }

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className='max-h-[90vh] w-[92vw] overflow-y-auto sm:max-w-5xl'>
        <DialogHeader>
          <DialogTitle className='flex flex-wrap items-center gap-2 text-base'>
            {detail?.name ?? '压测详情'}
            {detail && (
              <Badge variant={detail.status === 'failed' ? 'destructive' : 'secondary'}>
                {detail.status === 'running' && <Loader2 className='mr-1 size-3 animate-spin' />}
                {STATUS_TEXT[detail.status] ?? detail.status}
              </Badge>
            )}
            {detail && detail.best_concurrency > 0 && (
              <span className='text-muted-foreground text-xs font-normal'>
                推荐并发 {detail.best_concurrency} · {formatTps(detail.best_output_tps)} tok/s
              </span>
            )}
          </DialogTitle>
        </DialogHeader>

        {loading && !detail && (
          <div className='text-muted-foreground flex items-center gap-2 py-10 text-sm'>
            <Loader2 className='size-4 animate-spin' /> 加载中…
          </div>
        )}
        {!loading && !detail && (
          <div className='text-muted-foreground py-10 text-center text-sm'>加载失败</div>
        )}
        {detail && (
          <div className='space-y-4'>
            <div className='text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs'>
              <span>渠道：{detail.channel_name}</span>
              <span>模型：{detail.model_name}</span>
              <span>
                输入 {detail.prompt_tokens} tok / 输出 ≤ {detail.output_tokens} tok
              </span>
              <span>
                并发 {detail.lower_bound}–{detail.upper_bound} · 最多 {detail.max_points} 点 · 每点{' '}
                {detail.point_seconds}s · 预算 {detail.max_total_seconds}s
              </span>
              <span>
                目标：
                {detail.slo_ttft_avg_ms > 0 ||
                detail.slo_ttft_p95_ms > 0 ||
                detail.slo_tpot_avg_ms > 0 ||
                detail.slo_tpot_p95_ms > 0
                  ? `满足 SLO（TTFT 平均≤${detail.slo_ttft_avg_ms || '—'}ms / P95≤${detail.slo_ttft_p95_ms || '—'}ms，TPOT 平均≤${detail.slo_tpot_avg_ms || '—'}ms / P95≤${detail.slo_tpot_p95_ms || '—'}ms）`
                  : '峰值吞吐'}
              </span>
              {detail.stop_reason && <span>停止原因：{STOP_REASON_TEXT[detail.stop_reason] ?? detail.stop_reason}</span>}
            </div>

            {detail.status === 'failed' && detail.error && (
              <div className='text-destructive rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs'>
                {detail.error}
              </div>
            )}
            {detail.status === 'running' && (
              <div className='flex items-center justify-between rounded-lg border p-3 text-xs'>
                <span className='flex items-center gap-2'>
                  <Loader2 className='size-3.5 animate-spin' /> 压测进行中，已完成 {points.length} 个测点…
                </span>
                <Button size='sm' variant='outline' onClick={handleCancel}>
                  <X className='mr-1 size-3.5' /> 取消压测
                </Button>
              </div>
            )}

            {bestPoint && (
              <div className='grid grid-cols-2 gap-3 sm:grid-cols-4'>
                <SummaryCard
                  label='推荐并发'
                  value={String(bestPoint.concurrency)}
                  hint={`SLO 达成率 ${successRateText(bestPoint)}`}
                />
                <SummaryCard
                  label='输出吞吐'
                  value={`${formatTps(bestPoint.output_tps)} tok/s`}
                  hint={`输入 ${formatTps(bestPoint.input_tps)} tok/s`}
                />
                <SummaryCard
                  label='TTFT（平均 / P95）'
                  value={`${formatMs(bestPoint.ttft_avg_ms)} / ${formatMs(bestPoint.ttft_p95_ms)}`}
                />
                <SummaryCard
                  label='TPOT（平均 / P95）'
                  value={`${formatMs(bestPoint.tpot_avg_ms)} / ${formatMs(bestPoint.tpot_p95_ms)}`}
                />
              </div>
            )}

            {points.length > 0 ? (
              <>
                <BenchmarkPointsTable points={points} bestKey={bestKey} />

                <BenchmarkLineChart
                  title='吞吐 vs 并发'
                  unit='tok/s'
                  xLabels={xLabels}
                  series={[
                    { name: '输出 tok/s', color: '#2563eb', values: points.map((p) => p.output_tps) },
                    { name: '总 tok/s', color: '#16a34a', values: points.map((p) => p.total_tps) },
                  ]}
                />
                <div className='grid gap-3 lg:grid-cols-2'>
                  <BenchmarkLineChart
                    title='首字延迟 TTFT vs 并发'
                    unit='ms'
                    xLabels={xLabels}
                    series={[
                      { name: '平均', color: '#d97706', values: points.map((p) => p.ttft_avg_ms) },
                      { name: 'P95', color: '#dc2626', values: points.map((p) => p.ttft_p95_ms) },
                    ]}
                  />
                  <BenchmarkLineChart
                    title='每输出 token 耗时 TPOT vs 并发'
                    unit='ms'
                    xLabels={xLabels}
                    series={[
                      { name: '平均', color: '#7c3aed', values: points.map((p) => p.tpot_avg_ms) },
                      { name: 'P95', color: '#db2777', values: points.map((p) => p.tpot_p95_ms) },
                    ]}
                  />
                </div>
              </>
            ) : (
              <div className='text-muted-foreground py-8 text-center text-sm'>
                {detail.status === 'running' ? '正在等待第一个测点完成…' : '暂无测点数据'}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}


function BenchmarkPointsTable(props: { points: BenchmarkPoint[]; bestKey: string }) {
  const columns = useMemo<ColumnDef<BenchmarkPoint>[]>(
    () => [
      {
        id: 'select',
        header: ({ table }) => (
          <Checkbox
            checked={table.getIsAllPageRowsSelected()}
            indeterminate={table.getIsSomePageRowsSelected()}
            onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
            aria-label='全选'
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(!!value)}
            aria-label='选择行'
          />
        ),
        size: 40,
        enableSorting: false,
        enableHiding: false,
        enableResizing: false,
      },
      {
        accessorKey: 'concurrency',
        header: '并发',
        size: 90,
        meta: { label: '并发', mobileTitle: true },
        cell: ({ row }) => <span className='font-medium tabular-nums'>{row.original.concurrency}</span>,
      },
      {
        accessorKey: 'requests',
        header: () => <span className='block text-right'>请求数</span>,
        size: 90,
        meta: { label: '请求数' },
        cell: ({ row }) => <span className='block text-right tabular-nums'>{row.original.requests}</span>,
      },
      {
        id: 'success_rate',
        header: () => <span className='block text-right'>成功率</span>,
        size: 100,
        meta: { label: '成功率' },
        cell: ({ row }) => <span className='block text-right tabular-nums'>{successRateText(row.original)}</span>,
      },
      {
        accessorKey: 'output_tps',
        header: () => <span className='block text-right'>输出 tok/s</span>,
        size: 110,
        meta: { label: '输出 tok/s' },
        cell: ({ row }) => <span className='block text-right tabular-nums'>{formatTps(row.original.output_tps)}</span>,
      },
      {
        accessorKey: 'ttft_avg_ms',
        header: () => <span className='block text-right'>TTFT 平均</span>,
        size: 110,
        meta: { label: 'TTFT 平均' },
        cell: ({ row }) => <span className='block text-right tabular-nums'>{formatMs(row.original.ttft_avg_ms)}</span>,
      },
      {
        accessorKey: 'ttft_p95_ms',
        header: () => <span className='block text-right'>TTFT P95</span>,
        size: 110,
        meta: { label: 'TTFT P95' },
        cell: ({ row }) => <span className='block text-right tabular-nums'>{formatMs(row.original.ttft_p95_ms)}</span>,
      },
      {
        accessorKey: 'tpot_avg_ms',
        header: () => <span className='block text-right'>TPOT 平均</span>,
        size: 110,
        meta: { label: 'TPOT 平均' },
        cell: ({ row }) => <span className='block text-right tabular-nums'>{formatMs(row.original.tpot_avg_ms)}</span>,
      },
      {
        accessorKey: 'latency_p95_ms',
        header: () => <span className='block text-right'>延迟 P95</span>,
        size: 110,
        meta: { label: '延迟 P95' },
        cell: ({ row }) => <span className='block text-right tabular-nums'>{formatMs(row.original.latency_p95_ms)}</span>,
      },
      {
        id: 'slo',
        header: () => <span className='block text-center'>SLO</span>,
        size: 90,
        meta: { label: 'SLO' },
        cell: ({ row }) => (
          <div className='flex justify-center'>
            {row.original.passed_slo ? (
              <Badge variant='secondary'>通过</Badge>
            ) : (
              <Badge variant='outline'>未通过</Badge>
            )}
          </div>
        ),
      },
    ],
    []
  )

  const { table } = useDataTable({
    data: props.points,
    columns,
    getRowId: (point) => String(point.id),
    enableRowSelection: true,
    enableColumnResizing: true,
    columnSizingStorageKey: 'benchmark:points:sizing',
    columnVisibilityStorageKey: 'benchmark:points:visibility',
    initialPagination: { pageIndex: 0, pageSize: 50 },
  })

  const exportSelected = () => {
    const rows = table.getSelectedRowModel().rows.map((row) => row.original)
    if (rows.length === 0) return
    const blob = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `benchmark-points-${rows.length}.json`
    a.click()
    URL.revokeObjectURL(url)
    table.resetRowSelection()
  }

  return (
    <DataTablePage
      table={table}
      columns={columns}
      emptyTitle='暂无测点数据'
      applyHeaderSize
      fixedHeight={false}
      paginationInFooter={false}
      showPagination={false}
      getRowClassName={(row) =>
        String(row.original.concurrency) === props.bestKey ? 'bg-primary/10' : undefined
      }
      toolbarProps={{
        searchPlaceholder: '搜索并发数…',
        searchKey: 'concurrency',
      }}
      bulkActions={
        <DataTableBulkActions table={table} entityName='benchmark-point'>
          <Button size='sm' variant='outline' onClick={exportSelected}>
            批量导出所选 JSON
          </Button>
        </DataTableBulkActions>
      }
    />
  )
}
