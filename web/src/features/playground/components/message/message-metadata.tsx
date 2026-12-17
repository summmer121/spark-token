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
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/utils'

import type { MessageAlignment } from '../../lib'
import type { Message } from '../../types'

type MessageMetadataProps = {
  alignment: MessageAlignment
  message: Message
}

function formatMessageTime(timestamp?: number): string | undefined {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
    return undefined
  }

  return new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(timestamp))
}

function formatDuration(
  durationMs: number | undefined,
  t: TFunction
): string | undefined {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs)) {
    return undefined
  }

  if (durationMs < 1000) {
    return t('{{value}}ms', { value: Math.max(1, Math.round(durationMs)) })
  }

  return t('{{value}}s', { value: (durationMs / 1000).toFixed(2) })
}

/** token 数自适应单位：<1K 原值，1K 起用 K，1M 起用 M，1B 起用 B */
function formatTokenCount(value: number | undefined): string | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return undefined
  }
  if (value < 1_000) return String(Math.round(value))
  if (value < 1_000_000) return `${(value / 1_000).toFixed(value < 10_000 ? 1 : 0)}K`
  if (value < 1_000_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  return `${(value / 1_000_000_000).toFixed(2)}B`
}

function formatTps(value: number | undefined): string | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return undefined
  }
  return value >= 100 ? value.toFixed(0) : value.toFixed(1)
}

export function MessageMetadata(props: MessageMetadataProps) {
  const { t } = useTranslation()
  const messageTime = formatMessageTime(props.message.createdAt)
  const duration = formatDuration(props.message.durationMs, t)
  const isAssistant = props.message.from === 'assistant'

  const promptTokens = formatTokenCount(props.message.usage?.promptTokens)
  const completionTokens = formatTokenCount(props.message.usage?.completionTokens)
  const cacheValue = props.message.usage?.cacheTokens
  const cacheTokens =
    typeof cacheValue === 'number'
      ? cacheValue < 1_000
        ? String(cacheValue)
        : formatTokenCount(cacheValue)
      : undefined
  const ttft = formatDuration(props.message.firstTokenMs, t)
  // 吞吐按“首字之后的生成速度”算，避免把排队时间算进去
  const generateMs =
    typeof props.message.durationMs === 'number' &&
    typeof props.message.firstTokenMs === 'number'
      ? props.message.durationMs - props.message.firstTokenMs
      : undefined
  const tps = formatTps(
    generateMs && generateMs > 0 && props.message.usage?.completionTokens
      ? (props.message.usage.completionTokens / generateMs) * 1000
      : undefined
  )

  const parts: { key: string; label: string; value: string }[] = []
  if (isAssistant) {
    // 指标固定展示，缺失时用 — 占位，避免看起来像没数据
    parts.push({ key: 'in', label: t('Input'), value: promptTokens ?? '—' })
    parts.push({ key: 'out', label: t('Output'), value: completionTokens ?? '—' })
    if (cacheTokens !== undefined || promptTokens) {
      parts.push({ key: 'cache', label: t('Cache hit'), value: cacheTokens ?? '0' })
    }
    if (duration) parts.push({ key: 'time', label: t('Elapsed'), value: duration })
    if (ttft) parts.push({ key: 'ttft', label: 'TTFT', value: ttft })
    if (tps) parts.push({ key: 'tps', label: t('Throughput'), value: `${tps} t/s` })
  }

  if (parts.length === 0 && !messageTime && !duration) {
    return null
  }

  return (
    <div
      className={cn(
        'text-muted-foreground mt-1 flex min-h-4 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-none',
        props.alignment === 'right' && 'justify-end'
      )}
    >
      {isAssistant && parts.length > 0
        ? parts.map((part, index) => (
            <span key={part.key} className='inline-flex items-center gap-1 tabular-nums'>
              {index > 0 && <span aria-hidden='true' className='opacity-50'>·</span>}
              <span className='opacity-70'>{part.label}</span>
              <span>{part.value}</span>
            </span>
          ))
        : (
          <>
            {messageTime && <time>{messageTime}</time>}
            {duration && (
              <>
                {messageTime && <span aria-hidden='true'>·</span>}
                <span>{t('Response time: {{duration}}', { duration })}</span>
              </>
            )}
          </>
        )}
    </div>
  )
}
