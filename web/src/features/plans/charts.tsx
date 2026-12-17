import { useState } from 'react'

import { formatM } from './format'

type Window = { kind: string; used: number; limit: number }

export type QuotaRow = {
  subscription_id: number
  token_id: number
  token_name: string
  plan_title: string
  end_at: number
  blocked: boolean
  windows: Window[]
}

const KINDS = ['5h', '1d', '7d', '30d']
const KIND_LABEL: Record<string, string> = {
  '5h': '5 小时',
  '1d': '1 天',
  '7d': '7 天',
  '30d': '30 天',
}

const PALETTE = [
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#8b5cf6',
  '#ef4444',
  '#06b6d4',
  '#ec4899',
  '#84cc16',
  '#6366f1',
  '#14b8a6',
]

function ratioColor(ratio: number): string {
  if (ratio >= 0.9) return 'bg-destructive/85 text-white'
  if (ratio >= 0.7) return 'bg-amber-500/80 text-white'
  if (ratio >= 0.4) return 'bg-primary/60 text-white'
  if (ratio > 0) return 'bg-primary/25'
  return 'bg-muted'
}

/** 各窗口占用率热力图：行=密钥，列=四个窗口 */
export function WindowHeatmap(props: { rows: QuotaRow[] }) {
  if (props.rows.length === 0) {
    return <EmptyHint text='暂无生效中的套餐' />
  }
  return (
    <div className='overflow-x-auto'>
      <table className='w-full text-xs'>
        <thead>
          <tr className='text-muted-foreground'>
            <th className='py-1 text-left font-normal'>密钥</th>
            {KINDS.map((kind) => (
              <th key={kind} className='py-1 text-right font-normal'>
                {KIND_LABEL[kind]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {props.rows.map((row) => (
            <tr key={row.subscription_id} className='border-border/60 border-t'>
              <td className='max-w-[140px] truncate py-1 pr-2'>{row.token_name || `#${row.token_id}`}</td>
              {KINDS.map((kind) => {
                const window = row.windows.find((item) => item.kind === kind)
                if (!window || window.limit <= 0) {
                  return (
                    <td key={kind} className='py-1 text-right'>
                      <span className='text-muted-foreground bg-muted inline-block w-16 rounded px-1 py-0.5 text-center text-[10px]'>
                        不限
                      </span>
                    </td>
                  )
                }
                const ratio = Math.min(1, window.used / window.limit)
                return (
                  <td
                    key={kind}
                    className='py-1 text-right'
                    title={`${window.kind}: ${formatM(window.used)} / ${formatM(window.limit)}`}
                  >
                    <span
                      className={`inline-block w-16 rounded px-1 py-0.5 text-center text-[10px] tabular-nums ${ratioColor(ratio)}`}
                      style={{ opacity: ratio > 0 ? Math.max(0.55, ratio) : 1 }}
                    >
                      {(ratio * 100).toFixed(ratio >= 0.1 ? 0 : 1)}%
                    </span>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** 按天堆叠柱：每段代表一个密钥（用像素高度，避免百分比在 flex 内失效） */
export function StackedDailyChart(props: {
  data: { day: string; token_id: number; token_name: string; tokens: number }[]
}) {
  const CHART_HEIGHT = 128
  const days = Array.from(new Set(props.data.map((item) => item.day))).sort()
  const keys = Array.from(new Set(props.data.map((item) => item.token_name || `#${item.token_id}`)))
  if (days.length === 0) return <EmptyHint text='所选区间内没有套餐用量' />

  const totals = days.map((day) =>
    props.data.filter((item) => item.day === day).reduce((sum, item) => sum + item.tokens, 0)
  )
  const max = Math.max(...totals, 1)

  return (
    <div>
      <div className='flex items-end gap-2' style={{ height: CHART_HEIGHT }}>
        {days.map((day, index) => {
          const items = props.data.filter((item) => item.day === day)
          const total = totals[index]
          const barHeight = total > 0 ? Math.max(4, Math.round((total / max) * (CHART_HEIGHT - 18))) : 2
          return (
            <div key={day} className='flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1'>
              <span className='text-muted-foreground text-[9px] tabular-nums'>
                {total > 0 ? formatM(total) : ''}
              </span>
              <div
                className='flex w-full max-w-14 flex-col justify-end overflow-hidden rounded-sm'
                style={{ height: barHeight }}
                title={`${day}：${formatM(total)}`}
              >
                {items.map((item) => {
                  const name = item.token_name || `#${item.token_id}`
                  const colorIndex = keys.indexOf(name) % PALETTE.length
                  const segment = total > 0 ? Math.max(1, Math.round((item.tokens / total) * barHeight)) : 1
                  return (
                    <div
                      key={`${day}-${item.token_id}`}
                      style={{ height: segment, background: PALETTE[colorIndex] }}
                    />
                  )
                })}
              </div>
              <span className='text-muted-foreground truncate text-[9px]'>{day.slice(5)}</span>
            </div>
          )
        })}
      </div>
      <div className='mt-2 flex flex-wrap gap-x-3 gap-y-1'>
        {keys.map((name, index) => (
          <span key={name} className='text-muted-foreground inline-flex items-center gap-1 text-[10px]'>
            <span
              className='inline-block size-2 rounded-sm'
              style={{ background: PALETTE[index % PALETTE.length] }}
            />
            {name}
          </span>
        ))}
      </div>
    </div>
  )
}

/** Top 消耗排行：可切换窗口 */
export function TopRankChart(props: { rows: QuotaRow[] }) {
  const [kind, setKind] = useState('5h')
  const ranked = props.rows
    .map((row) => {
      const window = row.windows.find((item) => item.kind === kind)
      return { name: row.token_name || `#${row.token_id}`, used: window?.used ?? 0, limit: window?.limit ?? 0 }
    })
    .filter((item) => item.used > 0)
    .sort((a, b) => b.used - a.used)
    .slice(0, 8)

  const max = Math.max(...ranked.map((item) => item.used), 1)

  return (
    <div>
      <div className='bg-muted/70 mb-2 inline-flex rounded-md p-0.5'>
        {KINDS.map((item) => (
          <button
            key={item}
            type='button'
            onClick={() => setKind(item)}
            className={`rounded px-2 py-0.5 text-[11px] transition ${
              kind === item ? 'bg-background shadow-sm' : 'text-muted-foreground'
            }`}
          >
            {KIND_LABEL[item]}
          </button>
        ))}
      </div>
      {ranked.length === 0 ? (
        <EmptyHint text='该窗口暂无用量' />
      ) : (
        <div className='space-y-1.5'>
          {ranked.map((item) => (
            <div key={item.name} className='flex items-center gap-2 text-[11px]'>
              <span className='w-16 shrink-0 truncate'>{item.name}</span>
              <div className='bg-muted h-3 min-w-0 flex-1 overflow-hidden rounded-sm'>
                <div
                  className='bg-primary/70 h-full rounded-sm'
                  style={{ width: `${Math.max(2, (item.used / max) * 100)}%` }}
                />
              </div>
              <span className='text-muted-foreground w-24 shrink-0 text-right tabular-nums'>
                {formatM(item.used)}
                {item.limit > 0 ? ` / ${formatM(item.limit)}` : ''}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** 用量 vs 请求数：柱=token，折线=请求数 */
export function DualAxisChart(props: {
  daily: { day: string; tokens: number; requests: number }[]
}) {
  if (props.daily.length === 0) return <EmptyHint text='所选区间内没有套餐用量' />
  const width = 640
  const height = 140
  const padding = 8
  const maxTokens = Math.max(...props.daily.map((item) => item.tokens), 1)
  const maxRequests = Math.max(...props.daily.map((item) => item.requests), 1)
  const slot = (width - padding * 2) / props.daily.length
  const barWidth = Math.max(6, Math.min(28, slot * 0.55))

  const points = props.daily.map((item, index) => {
    const x = padding + slot * index + slot / 2
    const y = height - padding - (item.requests / maxRequests) * (height - padding * 2)
    return `${x},${y}`
  })

  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} className='h-36 w-full' preserveAspectRatio='none'>
        {props.daily.map((item, index) => {
          const barHeight = (item.tokens / maxTokens) * (height - padding * 2)
          const x = padding + slot * index + (slot - barWidth) / 2
          return (
            <rect
              key={item.day}
              x={x}
              y={height - padding - barHeight}
              width={barWidth}
              height={Math.max(2, barHeight)}
              rx={2}
              className='fill-primary/60'
            />
          )
        })}
        <polyline
          points={points.join(' ')}
          fill='none'
          className='stroke-amber-500'
          strokeWidth={2}
          vectorEffect='non-scaling-stroke'
        />
        {points.map((point, index) => {
          const [x, y] = point.split(',')
          return <circle key={index} cx={x} cy={y} r={2.5} className='fill-amber-500' />
        })}
      </svg>
      <div className='text-muted-foreground flex items-center justify-between text-[9px]'>
        <span>{props.daily[0]?.day.slice(5)}</span>
        <span className='tabular-nums'>
          峰值 Token {formatM(maxTokens)} · 峰值请求 {maxRequests}
        </span>
        <span>{props.daily[props.daily.length - 1]?.day.slice(5)}</span>
      </div>
      <div className='text-muted-foreground mt-1 flex gap-3 text-[10px]'>
        <span className='inline-flex items-center gap-1'>
          <span className='bg-primary/60 inline-block size-2 rounded-sm' />
          Token
        </span>
        <span className='inline-flex items-center gap-1'>
          <span className='bg-amber-500 inline-block size-2 rounded-sm' />
          请求数
        </span>
      </div>
    </div>
  )
}

function EmptyHint(props: { text: string }) {
  return <div className='text-muted-foreground py-6 text-center text-xs'>{props.text}</div>
}
