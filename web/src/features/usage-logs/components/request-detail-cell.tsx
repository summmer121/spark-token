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
import { type ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Copy } from 'lucide-react'

import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { cn } from '@/lib/utils'

import {
  getRequestLogDetail,
  type RequestLogBody,
  type RequestLogSummary,
} from '@/features/request-logs/api'

/** Formats a byte count for the detail dialog. */
function formatBytes(bytes: number): string {
  if (!bytes) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat().format(value || 0)
}

/** Token counts stay readable at a glance: 15.8K, 1.23M. */
function formatTokens(value: number): string {
  const abs = Math.abs(value || 0)
  if (abs >= 1_000_000) {
    return `${((value || 0) / 1_000_000).toFixed(abs >= 10_000_000 ? 1 : 2)}M`
  }
  if (abs >= 1_000) return `${((value || 0) / 1_000).toFixed(1)}K`
  return String(value || 0)
}

const TONE_CLASSES: Record<'default' | 'ok' | 'warn' | 'danger', string> = {
  default: 'text-foreground',
  ok: 'text-emerald-600 dark:text-emerald-400',
  warn: 'text-amber-600 dark:text-amber-400',
  danger: 'text-destructive',
}

/** One line of facts above the conversation, so the panes keep the height. */
function MetaChip(props: { label: string; value: ReactNode; tone?: 'ok' | 'warn' | 'danger' }) {
  const tone = TONE_CLASSES[props.tone ?? 'default']
  return (
    <span className='bg-muted/60 inline-flex items-baseline gap-1.5 rounded-md px-2 py-1 text-xs'>
      <span className='text-muted-foreground'>{props.label}</span>
      <span className={cn('font-medium tabular-nums', tone)}>{props.value}</span>
    </span>
  )
}

/** Roles a transcript can carry, with the tone each one gets. */
const ROLE_STYLES: Record<
  string,
  { label: string; bubble: string; tail: string; dot: string; align: 'left' | 'right' }
> = {
  system: {
    label: 'System',
    bubble: 'bg-slate-500/10 border-slate-500/25',
    tail: 'bg-slate-500/10 border-slate-500/25',
    dot: 'bg-slate-500',
    align: 'left',
  },
  user: {
    label: 'User',
    bubble: 'bg-sky-500/10 border-sky-500/25',
    tail: 'bg-sky-500/10 border-sky-500/25',
    dot: 'bg-sky-500',
    align: 'right',
  },
  assistant: {
    label: 'Assistant',
    bubble: 'bg-violet-500/10 border-violet-500/25',
    tail: 'bg-violet-500/10 border-violet-500/25',
    dot: 'bg-violet-500',
    align: 'left',
  },
  tool: {
    label: 'Tool',
    bubble: 'bg-amber-500/10 border-amber-500/25',
    tail: 'bg-amber-500/10 border-amber-500/25',
    dot: 'bg-amber-500',
    align: 'left',
  },
  thinking: {
    label: 'Thinking',
    bubble: 'bg-amber-500/10 border-amber-500/25',
    tail: 'bg-amber-500/10 border-amber-500/25',
    dot: 'bg-amber-500',
    align: 'left',
  },
  toolcall: {
    label: 'Tool calls',
    bubble: 'bg-violet-500/10 border-violet-500/25',
    tail: 'bg-violet-500/10 border-violet-500/25',
    dot: 'bg-violet-500',
    align: 'left',
  },
  answer: {
    label: 'Output',
    bubble: 'bg-emerald-500/10 border-emerald-500/25',
    tail: 'bg-emerald-500/10 border-emerald-500/25',
    dot: 'bg-emerald-500',
    align: 'left',
  },
}

/** Characters rendered before the reader asks for more. A 1M-token prompt is
 * megabytes, so the DOM only ever sees a slice. */
const PREVIEW_CHARS = 8000
const EXPAND_CHARS = 120000

const ROLE_SPLIT = /\n\n(?=(?:system|user|assistant|tool|developer|model): )/

/** Maps the role spellings different protocols use onto one vocabulary. */
function normalizeRole(role: string): string {
  if (role === 'developer') return 'system'
  if (role === 'model') return 'assistant'
  return role
}

/** Splits the stored "role: text" transcript into one block per message. */
function splitTranscript(text: string): Array<{ role: string; text: string }> {
  if (!text) return []
  return text.split(ROLE_SPLIT).map((chunk) => {
    const match = chunk.match(/^(system|user|assistant|tool|developer|model): /)
    if (!match) return { role: 'text', text: chunk }
    return { role: normalizeRole(match[1]), text: chunk.slice(match[0].length) }
  })
}

/**
 * Splits the stored answer into its sections. A streaming agent turn is stored
 * as "[thinking] …", one "[tool] name(args)" line per call and "[answer] …";
 * older rows are plain text and come back as a single answer block.
 */
function splitOutput(text: string): Array<{ role: string; text: string }> {
  if (!text) return []
  if (!/^\[(thinking|tool|answer)\]/m.test(text)) {
    return [{ role: 'answer', text }]
  }
  const blocks: Array<{ role: string; text: string }> = []
  let current: { role: string; lines: string[] } | null = null
  const flush = () => {
    if (!current) return
    const text = current.lines.join('\n').trim()
    if (text) blocks.push({ role: current.role, text })
    current = null
  }
  for (const line of text.split('\n')) {
    const section = line.match(/^\[(thinking|tool|answer)\]$/)
    if (section) {
      flush()
      current = { role: section[1], lines: [] }
      continue
    }
    if (line.startsWith('[tool] ')) {
      flush()
      blocks.push({ role: 'toolcall', text: line.slice('[tool] '.length) })
      continue
    }
    if (current) current.lines.push(line)
  }
  flush()
  return blocks
}

/** One message as a bubble: role palette, tail on the aligned side, and a
 * preview cap so multi-megabyte prompts never reach the DOM in full. */
function RoleBubble(props: {
  role: string
  text: string
  truncated: boolean
  empty?: string
  index?: number
  total?: number
}) {
  const { t } = useTranslation()
  const { copiedText, copyToClipboard } = useCopyToClipboard({ notify: false })
  const [expanded, setExpanded] = useState(false)
  const style = ROLE_STYLES[props.role] ?? ROLE_STYLES.system
  const isRight = style.align === 'right'
  const limit = expanded ? EXPAND_CHARS : PREVIEW_CHARS
  const shown = props.text.slice(0, limit)
  const hidden = props.text.length - shown.length
  const copied = copiedText === props.text && props.text.length > 0

  return (
    <div
      className={cn(
        'flex w-full flex-col gap-1',
        isRight ? 'items-end' : 'items-start'
      )}
    >
      <div
        className={cn(
          'flex flex-wrap items-center gap-2 px-1',
          isRight ? 'flex-row-reverse' : 'flex-row'
        )}
      >
        <span className={cn('size-1.5 rounded-full', style.dot)} />
        <span className='text-muted-foreground text-xs font-semibold'>
          {t(style.label)}
        </span>
        {props.index != null && props.total != null && (
          <span className='text-muted-foreground/70 text-[11px] tabular-nums'>
            {props.index}/{props.total}
          </span>
        )}
        <span className='text-muted-foreground text-xs tabular-nums'>
          {formatNumber(props.text.length)} chars
        </span>
        {props.truncated && (
          <Badge variant='outline' className='text-[10px]'>
            {t('Truncated')}
          </Badge>
        )}
        <Button
          type='button'
          size='sm'
          variant='ghost'
          className='h-6 px-1.5'
          disabled={!props.text}
          onClick={() => copyToClipboard(props.text)}
        >
          {copied ? (
            <Check className='size-3.5 text-emerald-600' />
          ) : (
            <Copy className='size-3.5' />
          )}
        </Button>
      </div>

      <div
        className={cn(
          'relative w-[95%] rounded-2xl border px-4 py-3 shadow-xs',
          style.bubble,
          isRight ? 'rounded-tr-sm' : 'rounded-tl-sm'
        )}
      >
        <span
          aria-hidden
          className={cn(
            'absolute top-2.5 size-3 rotate-45 rounded-[2px] border',
            style.tail,
            isRight
              ? '-right-1.5 border-b-0 border-l-0'
              : '-left-1.5 border-r-0 border-t-0'
          )}
        />
        {props.text ? (
          <>
            <pre className='relative max-h-[min(40vh,34rem)] overflow-auto font-mono text-[13px] leading-relaxed break-words whitespace-pre-wrap'>
              {shown}
            </pre>
            {(hidden > 0 || expanded) && (
              <div className='relative mt-2 flex items-center gap-3 text-xs'>
                {hidden > 0 ? (
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    className='h-6 px-2 text-[11px]'
                    onClick={() => setExpanded(true)}
                  >
                    {t('Show more')} (+{formatNumber(hidden)})
                  </Button>
                ) : (
                  <span className='text-muted-foreground'>
                    {t('Showing first')} {formatNumber(EXPAND_CHARS)}
                  </span>
                )}
              </div>
            )}
          </>
        ) : (
          <p className='text-muted-foreground text-sm'>{props.empty}</p>
        )}
      </div>
    </div>
  )
}

/**
 * The request-detail cell of a usage log row: a button that opens the captured
 * conversation in a near-fullscreen dialog, input and output side by side.
 */
export function RequestDetailCell({
  requestDetailId,
}: {
  requestDetailId?: number
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [detail, setDetail] = useState<{
    summary: RequestLogSummary
    body: RequestLogBody
  } | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!open || !requestDetailId) return
    let cancelled = false
    setLoading(true)
    void getRequestLogDetail(requestDetailId)
      .then((data) => {
        if (!cancelled) setDetail(data)
      })
      .catch(() => {
        if (!cancelled) setDetail(null)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, requestDetailId])

  if (!requestDetailId) {
    return <span className='text-muted-foreground/40'>-</span>
  }

  const blocks = splitTranscript(detail?.body?.input ?? '')
  const outputBlocks = splitOutput(detail?.body?.output ?? '')
  const summary = detail?.summary
  const statusOk = (summary?.status_code ?? 0) >= 200 && (summary?.status_code ?? 0) < 300

  return (
    <>
      <Button
        type='button'
        size='sm'
        variant='outline'
        className='h-7 px-2 text-xs'
        onClick={() => setOpen(true)}
      >
        {t('View')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={
          <span className='flex min-w-0 items-center gap-2'>
            <span className='truncate'>
              {summary?.model_name || t('Request detail')}
            </span>
            {summary && (
              <Badge
                variant={statusOk ? 'secondary' : 'destructive'}
                className='text-[10px]'
              >
                {summary.status_code}
              </Badge>
            )}
          </span>
        }
        description={
          <span className='font-mono text-xs'>
            {summary?.path} · #{requestDetailId}
          </span>
        }
        contentClassName={cn(
          'min-w-0 overflow-hidden',
          'max-sm:h-(--dialog-available-height) max-sm:w-[calc(100vw-1rem)] max-sm:max-w-[calc(100vw-1rem)]',
          'sm:max-w-[min(1500px,96vw)]'
        )}
        contentHeight='min(90dvh, 1040px)'
        bodyClassName='flex min-h-0 flex-col gap-3 pt-1'
      >
        {loading && (
          <p className='text-muted-foreground text-sm'>{t('Loading...')}</p>
        )}
        {!loading && !detail && (
          <p className='text-muted-foreground text-sm'>
            {t('This request has no captured detail.')}
          </p>
        )}
        {detail && (
          <>
            <div className='flex flex-wrap items-center gap-1.5'>
              <MetaChip
                label={t('Duration')}
                value={`${detail.summary.use_time_ms} ms`}
              />
              <MetaChip
                label={t('Tokens')}
                value={`${formatTokens(detail.summary.prompt_tokens)} → ${formatTokens(detail.summary.completion_tokens)}`}
              />
              <MetaChip
                label={t('Size')}
                value={`${formatBytes(detail.summary.request_bytes)} → ${formatBytes(detail.summary.response_bytes)}`}
              />
              {detail.summary.channel_name && (
                <MetaChip
                  label={t('Channel')}
                  value={detail.summary.channel_name}
                />
              )}
              {detail.summary.model_route_id > 0 && (
                <MetaChip
                  label={t('Model Route ID')}
                  value={`#${detail.summary.model_route_id}`}
                />
              )}
              {detail.summary.is_stream && (
                <MetaChip label={t('Type')} value='stream' />
              )}
              <MetaChip
                label={t('Time')}
                value={new Date(
                  detail.summary.created_at * 1000
                ).toLocaleString()}
              />
            </div>
            {detail.summary.error && (
              <div className='border-destructive/40 bg-destructive/5 text-destructive rounded-md border px-3 py-2 text-xs break-words'>
                {detail.summary.error}
              </div>
            )}
            <div className='min-h-0 flex-1 space-y-4 overflow-y-auto pr-1'>
              {blocks.length === 0 ? (
                <p className='text-muted-foreground text-sm'>
                  {t('No input text was captured.')}
                </p>
              ) : (
                blocks.map((block, i) => (
                  <RoleBubble
                    key={`${block.role}-${block.text.length}-${block.text.slice(0, 24)}`}
                    role={block.role}
                    index={i + 1}
                    total={blocks.length}
                    text={block.text}
                    truncated={
                      (detail.body?.input_truncated ?? false) &&
                      i === blocks.length - 1
                    }
                  />
                ))
              )}
              {outputBlocks.length === 0 ? (
                <RoleBubble
                  role='answer'
                  text=''
                  truncated={false}
                  empty={t('No output text was captured.')}
                />
              ) : (
                outputBlocks.map((block, i) => (
                  <RoleBubble
                    key={`out-${block.role}-${block.text.slice(0, 32)}`}
                    role={block.role}
                    text={block.text}
                    truncated={
                      (detail.body?.output_truncated ?? false) &&
                      i === outputBlocks.length - 1
                    }
                  />
                ))
              )}
            </div>
          </>
        )}
      </Dialog>
    </>
  )
}
