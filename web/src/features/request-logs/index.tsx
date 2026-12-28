import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import { useTranslation } from 'react-i18next'

import {
  DataTableBulkActions,
  DataTablePage,
  DataTableViewOptions,
  HeaderFilterInput,
  useDataTable,
} from '@/components/data-table'
import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'

import {
  getRequestLogDetail,
  getRequestLogs,
  type RequestLogBody,
  type RequestLogSummary,
} from './api'

/** Formats a Unix second timestamp for display. */
function formatTs(seconds: number): string {
  if (!seconds) return '-'
  return new Date(seconds * 1000).toLocaleString()
}

/** Formats a byte count. */
function formatBytes(bytes: number): string {
  if (!bytes) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

/** Renders a stored body, pretty-printed when it is JSON. */
function BodyBlock({ text, truncated }: { text: string; truncated: boolean }) {
  const { t } = useTranslation()
  if (!text) {
    return <p className='text-muted-foreground text-sm'>{t('Not recorded')}</p>
  }
  let rendered = text
  try {
    rendered = JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    // A non-JSON body is shown as it was stored.
  }
  return (
    <div className='space-y-1'>
      {truncated && <Badge variant='outline'>{t('Truncated to 256 KB')}</Badge>}
      <pre className='bg-muted max-h-96 overflow-auto rounded-md p-3 text-xs whitespace-pre-wrap'>
        {rendered}
      </pre>
    </div>
  )
}

export function RequestLogs() {
  const { t } = useTranslation()
  const [items, setItems] = useState<RequestLogSummary[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [modelName, setModelName] = useState('')
  const [onlyError, setOnlyError] = useState(false)
  const [routeOnly, setRouteOnly] = useState(false)
  const [loading, setLoading] = useState(false)
  const [selected, setSelected] = useState<{
    summary: RequestLogSummary
    body: RequestLogBody
  } | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await getRequestLogs({
        page,
        pageSize,
        modelName: modelName || undefined,
        modelRouteId: routeOnly || undefined,
        onlyError,
      })
      setItems(data.items ?? [])
      setTotal(data.total ?? 0)
    } finally {
      setLoading(false)
    }
  }, [page, pageSize, modelName, routeOnly, onlyError])

  useEffect(() => {
    void load()
  }, [load])

  const openDetail = async (id: number) => {
    const detail = await getRequestLogDetail(id)
    setSelected(detail)
  }

  const columns = useMemo<ColumnDef<RequestLogSummary>[]>(
    () => [
      {
        id: 'select',
        header: ({ table }) => (
          <Checkbox
            checked={table.getIsAllPageRowsSelected()}
            indeterminate={table.getIsSomePageRowsSelected()}
            onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
            aria-label={t('Select all')}
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(!!value)}
            aria-label={t('Select row')}
          />
        ),
        size: 40,
        enableSorting: false,
        enableHiding: false,
        enableResizing: false,
      },
      {
        accessorKey: 'created_at',
        header: t('Time'),
        size: 170,
        meta: { label: t('Time'), mobileTitle: true },
        cell: ({ row }) => <span className='tabular-nums'>{formatTs(row.original.created_at)}</span>,
      },
      {
        accessorKey: 'model_name',
        header: () => (
          <HeaderFilterInput
            label={t('Model')}
            value={modelName}
            onChange={(value) => {
              setPage(1)
              setModelName(value)
            }}
            placeholder={t('Filter by model')}
          />
        ),
        size: 200,
        meta: { label: t('Model') },
        cell: ({ row }) => row.original.model_name || '-',
      },
      {
        accessorKey: 'token_name',
        header: t('Key'),
        size: 160,
        meta: { label: t('Key') },
        cell: ({ row }) =>
          row.original.token_name ? `${row.original.token_name} (#${row.original.token_id})` : `#${row.original.token_id}`,
      },
      {
        accessorKey: 'channel_name',
        header: t('Channel'),
        size: 150,
        meta: { label: t('Channel') },
        cell: ({ row }) => row.original.channel_name || '-',
      },
      {
        accessorKey: 'status_code',
        header: t('Status'),
        size: 80,
        meta: { label: t('Status') },
        cell: ({ row }) => (
          <Badge variant={row.original.status_code >= 400 ? 'destructive' : 'secondary'}>
            {row.original.status_code || '-'}
          </Badge>
        ),
      },
      {
        id: 'size',
        header: t('Size'),
        size: 150,
        meta: { label: t('Size') },
        cell: ({ row }) => (
          <span className='text-muted-foreground text-xs'>
            {formatBytes(row.original.request_bytes)} / {formatBytes(row.original.response_bytes)}
          </span>
        ),
      },
      {
        accessorKey: 'use_time_ms',
        header: t('Duration'),
        size: 100,
        meta: { label: t('Duration') },
        cell: ({ row }) => <span className='tabular-nums'>{row.original.use_time_ms} ms</span>,
      },
      {
        id: 'actions',
        header: () => <span className='block text-right'>{t('Actions')}</span>,
        size: 80,
        enableSorting: false,
        enableHiding: false,
        meta: { label: t('Actions'), mobileHidden: true, pinned: 'right' as const },
        cell: ({ row }) => (
          <div className='flex justify-end'>
            <Button
              size='sm'
              variant='outline'
              onClick={() => void openDetail(row.original.id)}
              aria-label={t('View')}
            >
              {t('View')}
            </Button>
          </div>
        ),
      },
    ],
    [modelName, t]
  )

  const { table } = useDataTable({
    data: items,
    columns,
    getRowId: (row) => String(row.id),
    enableRowSelection: true,
    enableColumnResizing: true,
    columnVisibilityStorageKey: 'request-logs:column-visibility',
    columnSizingStorageKey: 'request-logs:column-sizing',
    manualPagination: true,
    manualFiltering: true,
    manualSorting: true,
    pagination: { pageIndex: page - 1, pageSize },
    onPaginationChange: (updater) => {
      const current = { pageIndex: page - 1, pageSize }
      const next = typeof updater === 'function' ? updater(current) : updater
      setPageSize(next.pageSize)
      setPage(next.pageSize === pageSize ? next.pageIndex + 1 : 1)
    },
    totalCount: total,
  })

  const exportSelected = () => {
    const rows = table.getSelectedRowModel().rows.map((row) => row.original)
    if (rows.length === 0) return
    const blob = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `request-logs-selected-${rows.length}.json`
    a.click()
    URL.revokeObjectURL(url)
    table.resetRowSelection()
  }

  const toolbar = (
    <div className='flex flex-wrap items-center gap-2'>
      <label className='border-input flex h-8 cursor-pointer items-center gap-2 rounded-md border px-3 text-xs'>
        <Checkbox
          checked={routeOnly}
          onCheckedChange={(value) => {
            setPage(1)
            setRouteOnly(value === true)
          }}
        />
        {t('Model Route ID')}
      </label>
      <Button
        size='sm'
        variant={onlyError ? 'default' : 'outline'}
        onClick={() => {
          setPage(1)
          setOnlyError((previous) => !previous)
        }}
      >
        {t('Errors only')}
      </Button>
      <span className='text-muted-foreground text-xs'>
        {t('{{count}} requests', { count: total })}
      </span>
      <div className='ms-auto'>
        <DataTableViewOptions table={table} />
      </div>
    </div>
  )

  return (
    <SectionPageLayout fixedContent>
      <SectionPageLayout.Title>{t('Request Details')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <DataTablePage
          table={table}
          columns={columns}
          isLoading={loading && items.length === 0}
          isFetching={loading}
          emptyTitle={t('No requests recorded yet')}
          applyHeaderSize
          fixedHeight={false}
          paginationInFooter={false}
          toolbar={toolbar}
          bulkActions={
            <DataTableBulkActions table={table} entityName='request-log'>
              <Button size='sm' variant='outline' onClick={exportSelected}>
                批量导出所选 JSON
              </Button>
            </DataTableBulkActions>
          }
        />
      </SectionPageLayout.Content>

      <Sheet
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null)
        }}
      >
        <SheetContent className='w-full overflow-y-auto sm:max-w-3xl'>
          {selected && (
            <>
              <SheetHeader>
                <SheetTitle>
                  {selected.summary.model_name} · #{selected.summary.id}
                </SheetTitle>
                <SheetDescription>
                  {selected.summary.path} ·{' '}
                  {formatTs(selected.summary.created_at)}
                </SheetDescription>
              </SheetHeader>
              <div className='mt-4 space-y-4'>
                <div className='grid grid-cols-2 gap-2 text-sm'>
                  <div>
                    {t('Status')}: {selected.summary.status_code}
                  </div>
                  <div>
                    {t('Duration')}: {selected.summary.use_time_ms} ms
                  </div>
                  <div>
                    {t('Upstream model')}:{' '}
                    {selected.summary.upstream_model_name || '-'}
                  </div>
                  <div>
                    {t('Stream')}: {selected.summary.is_stream ? 'yes' : 'no'}
                  </div>
                  <div>
                    {t('Tokens')}: {selected.summary.prompt_tokens} +{' '}
                    {selected.summary.completion_tokens}
                  </div>
                  <div>
                    {t('Quota')}: {selected.summary.quota}
                  </div>
                  {selected.summary.model_route_id > 0 && (
                    <div>
                      {t('Model Route ID')}: {selected.summary.model_route_id}
                    </div>
                  )}
                </div>
                {selected.summary.error && (
                  <div>
                    <Label>{t('Error')}</Label>
                    <p className='text-destructive text-sm'>
                      {selected.summary.error}
                    </p>
                  </div>
                )}
                <div>
                  <Label>{t('Input')}</Label>
                  <BodyBlock
                    text={selected.body?.input ?? ''}
                    truncated={selected.body?.input_truncated ?? false}
                  />
                </div>
                <div>
                  <Label>{t('Output')}</Label>
                  <BodyBlock
                    text={selected.body?.output ?? ''}
                    truncated={selected.body?.output_truncated ?? false}
                  />
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </SectionPageLayout>
  )
}
