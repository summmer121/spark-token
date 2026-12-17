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
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { HeaderFilterInput } from '@/components/data-table'
import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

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
    return (
      <p className='text-muted-foreground text-sm'>{t('Not recorded')}</p>
    )
  }
  let rendered = text
  try {
    rendered = JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    // A non-JSON body is shown as it was stored.
  }
  return (
    <div className='space-y-1'>
      {truncated && (
        <Badge variant='outline'>{t('Truncated to 256 KB')}</Badge>
      )}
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
        pageSize: 20,
        modelName: modelName || undefined,
        modelRouteId: routeOnly || undefined,
        onlyError,
      })
      setItems(data.items ?? [])
      setTotal(data.total ?? 0)
    } finally {
      setLoading(false)
    }
  }, [page, modelName, routeOnly, onlyError])

  useEffect(() => {
    void load()
  }, [load])

  const openDetail = async (id: number) => {
    const detail = await getRequestLogDetail(id)
    setSelected(detail)
  }

  return (
    <SectionPageLayout fixedContent>
      <SectionPageLayout.Title>{t('Request Details')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <Card>
          <CardHeader>
            <CardTitle className='flex flex-wrap items-end gap-3'>
              <label className='border-input flex h-9 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm'>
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
                variant={onlyError ? 'default' : 'outline'}
                onClick={() => {
                  setPage(1)
                  setOnlyError((previous) => !previous)
                }}
              >
                {t('Errors only')}
              </Button>
              <span className='text-muted-foreground text-sm'>
                {t('{{count}} requests', { count: total })}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Time')}</TableHead>
                  <TableHead>
                    <HeaderFilterInput
                      label={t('Model')}
                      value={modelName}
                      onChange={(value) => {
                        setPage(1)
                        setModelName(value)
                      }}
                      placeholder={t('Filter by model')}
                    />
                  </TableHead>
                  <TableHead>{t('Key')}</TableHead>
                  <TableHead>{t('Channel')}</TableHead>
                  <TableHead>{t('Status')}</TableHead>
                  <TableHead>{t('Size')}</TableHead>
                  <TableHead>{t('Duration')}</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>{formatTs(item.created_at)}</TableCell>
                    <TableCell>{item.model_name || '-'}</TableCell>
                    <TableCell>
                      {item.token_name ? `${item.token_name} (#${item.token_id})` : `#${item.token_id}`}
                    </TableCell>
                    <TableCell>{item.channel_name || '-'}</TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          item.status_code >= 400 ? 'destructive' : 'secondary'
                        }
                      >
                        {item.status_code || '-'}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {formatBytes(item.request_bytes)} /{' '}
                      {formatBytes(item.response_bytes)}
                    </TableCell>
                    <TableCell>{item.use_time_ms} ms</TableCell>
                    <TableCell>
                      <Button
                        size='sm'
                        variant='outline'
                        onClick={() => void openDetail(item.id)}
                      >
                        {t('View')}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
                {!loading && items.length === 0 && (
                  <TableRow>
                    <TableCell
                      colSpan={8}
                      className='text-muted-foreground text-center'
                    >
                      {t('No requests recorded yet')}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
            <div className='mt-3 flex items-center justify-end gap-2'>
              <Button
                variant='outline'
                size='sm'
                disabled={page <= 1}
                onClick={() => setPage((previous) => previous - 1)}
              >
                {t('Previous')}
              </Button>
              <span className='text-sm'>{page}</span>
              <Button
                variant='outline'
                size='sm'
                disabled={page * 20 >= total}
                onClick={() => setPage((previous) => previous + 1)}
              >
                {t('Next')}
              </Button>
            </div>
          </CardContent>
        </Card>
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
