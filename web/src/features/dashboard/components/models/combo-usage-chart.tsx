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
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Skeleton } from '@/components/ui/skeleton'
import { useTweenedSeries } from '@/features/dashboard/hooks/use-chart-motion'

export type ComboBar = { x: string; series: string; value: number }
export type ComboLine = { x: string; value: number }
export type ComboSeriesLine = { x: string; series: string; value: number }

interface ComboUsageChartProps {
  title: string
  subtitle?: string
  bars?: ComboBar[]
  line?: ComboLine[]
  /** 多折线模式：每个 series 一条线，给了它就不画柱。 */
  lines?: ComboSeriesLine[]
  barLabel: string
  lineLabel?: string
  loading?: boolean
  height?: number
  compact?: boolean
  /** Extra controls (e.g. a user picker) rendered in the header. */
  actions?: ReactNode
  /** 单系列柱状图按横轴条目循环上色（用户消耗分布等）。 */
  colorByX?: boolean
  /** Optional formatter for hover values (axis falls back to compact numbers). */
  valueFormatter?: (value: number) => string
  /** Selected x bucket for linked filtering. */
  selectedX?: string | null
  onSelectX?: (x: string) => void
  /** Selected series (model) for linked filtering. */
  selectedSeries?: string | null
  onSeriesClick?: (series: string) => void
}

const PALETTE = [
  '#4E79A7',
  '#F28E2B',
  '#E15759',
  '#76B7B2',
  '#59A14F',
  '#EDC948',
  '#B07AA1',
  '#FF9DA7',
  '#9C755F',
  '#BAB0AC',
  '#86BCB6',
  '#D37295',
]

const PAD = { top: 22, right: 48, bottom: 52, left: 56 }
const EMPTY_BARS: ComboBar[] = []
const EMPTY_LINES: ComboLine[] = []
const EMPTY_SERIES_LINES: ComboSeriesLine[] = []

const barKeyOf = (bar: ComboBar) => `${bar.x}\u0000${bar.series}`
const lineKeyOf = (point: ComboLine) => point.x
const seriesLineKeyOf = (point: ComboSeriesLine) =>
  `${point.x}\u0000${point.series}`

function seriesSignature<T extends { x: string; value: number; series?: string }>(
  items: T[],
  keyOf: (item: T) => string
): string {
  let hash = 2166136261
  for (const item of items) {
    const text = `${keyOf(item)}:${Math.round(item.value * 1000)}`
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i)
      hash = Math.imul(hash, 16777619)
    }
    hash ^= 124
    hash = Math.imul(hash, 16777619)
  }
  return String(hash >>> 0)
}


function compactNumber(value: number): string {
  const abs = Math.abs(value)
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`
  if (abs >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(abs >= 10_000_000 ? 1 : 2)}M`
  }
  if (abs >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  if (abs > 0 && abs < 1) return abs.toFixed(3)
  return String(Math.round(value))
}

/** Round the axis bound up so ticks land on readable numbers. */
function niceMax(value: number): number {
  if (value <= 0) return 1
  const exponent = Math.floor(Math.log10(value))
  const base = Math.pow(10, exponent)
  const normalised = value / base
  const step = normalised <= 1 ? 1 : normalised <= 2 ? 2 : normalised <= 5 ? 5 : 10
  return step * base
}

/**
 * 两种形态：
 * - combo：堆叠柱（左轴）+ 折线（右轴）
 * - lines：多条折线（用户维度），不画柱
 * 均为原生 SVG，悬停按列出浮层。
 */
export function ComboUsageChart({
  title,
  subtitle,
  bars: barsTarget = EMPTY_BARS,
  line: lineTarget = EMPTY_LINES,
  lines: linesTarget,
  barLabel,
  lineLabel,
  loading = false,
  height = 300,
  compact = true,
  actions,
  colorByX = false,
  valueFormatter,
  selectedX,
  onSelectX,
  selectedSeries,
  onSeriesClick,
}: ComboUsageChartProps) {
  const { t } = useTranslation()
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const tooltipRef = useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(720)
  const [measuredHeight, setMeasuredHeight] = useState(height)
  const [hidden, setHidden] = useState<Set<string>>(() => new Set())

  useEffect(() => {
    setMeasuredHeight(height)
  }, [height])
  const [hover, setHover] = useState<number | null>(null)
  const pointerRef = useRef<{ x: number; y: number } | null>(null)
  const pendingHoverRef = useRef<number | null>(null)
  const moveFrameRef = useRef<number | null>(null)

  const barsSignature = useMemo(
    () => seriesSignature(barsTarget, barKeyOf),
    [barsTarget]
  )
  const lineSignature = useMemo(
    () => seriesSignature(lineTarget, lineKeyOf),
    [lineTarget]
  )
  const linesSignature = useMemo(
    () =>
      linesTarget
        ? seriesSignature(linesTarget, seriesLineKeyOf)
        : '',
    [linesTarget]
  )
  const bars = useTweenedSeries(barsTarget, barKeyOf, barsSignature)
  const line = useTweenedSeries(lineTarget, lineKeyOf, lineSignature)
  const tweenedLines = useTweenedSeries(
    linesTarget ?? EMPTY_SERIES_LINES,
    seriesLineKeyOf,
    linesSignature
  )
  const lines = linesTarget ? tweenedLines : undefined
  const multiLine = (linesTarget?.length ?? 0) > 0

  // 骨架屏阶段容器还没挂载，用回调 ref 在节点出现时立即观察宽度
  const observerRef = useRef<ResizeObserver | null>(null)
  const attachWrap = (node: HTMLDivElement | null) => {
    wrapRef.current = node
    observerRef.current?.disconnect()
    observerRef.current = null
    if (!node) return
    const measure = () => {
      const rect = node.getBoundingClientRect()
      if (rect.width > 0) setWidth(rect.width)
      if (rect.height > 0) setMeasuredHeight(rect.height)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    observerRef.current = observer
  }
  useEffect(() => () => observerRef.current?.disconnect(), [])

  const model = useMemo(() => {
    const source = multiLine ? (lines ?? []) : bars
    const names = [
      ...new Set(
        source.filter((row) => !hidden.has(row.series)).map((row) => row.series)
      ),
    ]
    // 保持传入顺序：时间序列已是升序，按用户排序时则是排名顺序
    const xs = [
      ...new Set([
        ...source.map((row) => row.x),
        ...line.map((point) => point.x),
      ]),
    ]

    // x → series → value
    const byX = new Map<string, Map<string, number>>()
    for (const row of source) {
      if (hidden.has(row.series)) continue
      let map = byX.get(row.x)
      if (!map) {
        map = new Map()
        byX.set(row.x, map)
      }
      map.set(row.series, (map.get(row.series) ?? 0) + row.value)
    }

    const totals = xs.map((x) => {
      if (!multiLine) {
        const map = byX.get(x)
        if (!map) return 0
        let sum = 0
        map.forEach((value) => {
          sum += value
        })
        return sum
      }
      const map = byX.get(x)
      if (!map) return 0
      let sum = 0
      map.forEach((value) => {
        sum += value
      })
      return sum
    })

    const callsByX = new Map(line.map((point) => [point.x, point.value]))
    const maxValue = niceMax(
      Math.max(1, ...totals, ...(multiLine ? [] : [Math.max(0, ...xs.map((x) => callsByX.get(x) ?? 0))]))
    )
    const lineMax = multiLine
      ? maxValue
      : niceMax(Math.max(1, ...xs.map((x) => callsByX.get(x) ?? 0)))

    return {
      seriesNames: names,
      xs,
      byX,
      totals,
      calls: xs.map((x) => callsByX.get(x) ?? 0),
      barMax: maxValue,
      lineMax,
    }
  }, [bars, line, lines, hidden, multiLine])

  const { seriesNames, xs, byX, totals, calls, barMax, lineMax } = model
  const chartHeight = Math.max(160, measuredHeight)
  const innerWidth = Math.max(120, width - PAD.left - PAD.right)
  const innerHeight = Math.max(80, chartHeight - PAD.top - PAD.bottom)
  const bandWidth = xs.length > 0 ? innerWidth / xs.length : innerWidth
  const barWidth = Math.max(6, Math.min(38, bandWidth * 0.62))
  const leftX = PAD.left
  const bottomY = PAD.top + innerHeight
  const yForBar = (value: number) => bottomY - (value / barMax) * innerHeight
  const yForLine = (value: number) => bottomY - (value / lineMax) * innerHeight
  const xForIndex = (index: number) =>
    multiLine && xs.length > 1
      ? leftX + (innerWidth * index) / (xs.length - 1)
      : leftX + bandWidth * index + bandWidth / 2
  const ticks = 4
  const axisLabelStyle = { fontSize: 10, fill: 'var(--muted-foreground)' }
  const callsPath = calls
    .map(
      (value, index) =>
        `${index === 0 ? 'M' : 'L'}${xForIndex(index).toFixed(1)},${yForLine(value).toFixed(1)}`
    )
    .join(' ')
  const callsAreaPath = calls.length
    ? `${callsPath} L ${xForIndex(calls.length - 1).toFixed(1)},${bottomY.toFixed(1)} L ${xForIndex(0).toFixed(1)},${bottomY.toFixed(1)} Z`
    : ''

  const positionTooltip = () => {
    const tip = tooltipRef.current
    const pointer = pointerRef.current
    const wrap = wrapRef.current
    if (!tip || !pointer || !wrap) return
    const wrapRect = wrap.getBoundingClientRect()
    const tipRect = tip.getBoundingClientRect()
    const left = Math.min(
      Math.max(8, pointer.x + 14),
      Math.max(8, wrapRect.width - tipRect.width - 8)
    )
    const top = Math.min(
      Math.max(8, pointer.y - 10),
      Math.max(8, wrapRect.height - tipRect.height - 8)
    )
    tip.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0)`
  }

  const flushPointer = () => {
    moveFrameRef.current = null
    const nextHover = pendingHoverRef.current
    setHover((prev) => (prev === nextHover ? prev : nextHover))
    positionTooltip()
  }

  const handleMove = (event: React.MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const localX = event.clientX - rect.left
    const localY = event.clientY - rect.top
    const plotLeft = PAD.left
    const plotRight = rect.width - PAD.right
    if (localX < plotLeft || localX > plotRight) {
      pointerRef.current = null
      pendingHoverRef.current = null
      if (moveFrameRef.current !== null) {
        cancelAnimationFrame(moveFrameRef.current)
        moveFrameRef.current = null
      }
      setHover((prev) => (prev === null ? prev : null))
      return
    }
    pointerRef.current = { x: localX, y: localY }
    const ratio = (localX - plotLeft) / Math.max(1, plotRight - plotLeft)
    pendingHoverRef.current = multiLine
      ? Math.round(ratio * Math.max(0, xs.length - 1))
      : Math.min(
          xs.length - 1,
          Math.max(0, Math.floor((localX - plotLeft) / (innerWidth / Math.max(1, xs.length))))
        )
    // Coalesce high-frequency mouse moves into one update per frame.
    if (moveFrameRef.current === null) {
      moveFrameRef.current = requestAnimationFrame(flushPointer)
    }
  }

  const handleLeave = () => {
    pointerRef.current = null
    pendingHoverRef.current = null
    if (moveFrameRef.current !== null) {
      cancelAnimationFrame(moveFrameRef.current)
      moveFrameRef.current = null
    }
    setHover((prev) => (prev === null ? prev : null))
  }

  useEffect(
    () => () => {
      if (moveFrameRef.current !== null) {
        cancelAnimationFrame(moveFrameRef.current)
      }
    },
    []
  )

  useLayoutEffect(() => {
    if (hover !== null) positionTooltip()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hover])

  const empty =
    xs.length === 0 || (seriesNames.length === 0 && line.length === 0)
  // 没有数据也给出一副空坐标轴，保持版式稳定
  const renderXs = empty ? [''] : xs

  const hoverRows =
    hover !== null && byX.get(xs[hover])
      ? seriesNames
          .map((name) => ({
            name,
            value: byX.get(xs[hover])?.get(name) ?? 0,
            color:
              colorByX && hover !== null
                ? PALETTE[hover % PALETTE.length]
                : PALETTE[seriesNames.indexOf(name) % PALETTE.length],
          }))
          .filter((row) => row.value > 0)
          .sort((a, b) => b.value - a.value)
      : []

  return (
    <div className='flex h-full min-h-0 flex-col rounded-lg border p-4'>
      <div className='mb-2 flex shrink-0 flex-wrap items-baseline justify-between gap-2'>
        <div>
          <h3 className='text-sm font-semibold'>{title}</h3>
          {subtitle && (
            <p className='text-muted-foreground text-xs'>{subtitle}</p>
          )}
        </div>
        <div className='flex items-center gap-2'>
          {actions}
          <span className='text-muted-foreground text-xs'>
            {multiLine || !lineLabel
              ? barLabel
              : t('Bars: {{bar}} · Line: {{line}}', {
                  bar: barLabel,
                  line: lineLabel,
                })}
          </span>
        </div>
      </div>

      {loading && empty ? (
        <Skeleton style={{ height: chartHeight }} className='w-full' />
      ) : empty ? (
        <div ref={attachWrap} className='relative min-h-0 w-full flex-1' style={{ minHeight: height }}>
          <svg
            width={Math.max(width, 240)}
            height={chartHeight}
            viewBox={`0 0 ${Math.max(width, 240)} ${chartHeight}`}
            role='img'
            aria-label={title}
            style={{ display: 'block' }}
          >
            <line
              x1={PAD.left}
              x2={Math.max(width, 240) - PAD.right}
              y1={bottomY}
              y2={bottomY}
              stroke='var(--border)'
            />
            <line
              x1={PAD.left}
              x2={PAD.left}
              y1={PAD.top}
              y2={bottomY}
              stroke='var(--border)'
              strokeOpacity={0.5}
            />
            <text
              x={PAD.left + 8}
              y={bottomY - 6}
              style={{ fontSize: 10, fill: 'var(--muted-foreground)' }}
            >
              0
            </text>
            <text
              x={(Math.max(width, 240) + PAD.left - PAD.right) / 2}
              y={PAD.top + innerHeight / 2}
              textAnchor='middle'
              style={{ fontSize: 12, fill: 'var(--muted-foreground)' }}
            >
              {t('No data available')}
            </text>
          </svg>
        </div>
      ) : (
        <>
          <div
            ref={attachWrap}
            className='relative min-h-0 w-full flex-1'
            style={{ minHeight: height }}
            onMouseMove={handleMove}
            onMouseLeave={handleLeave}
          >
            <svg
              width={Math.max(width, 240)}
              height={chartHeight}
              viewBox={`0 0 ${Math.max(width, 240)} ${chartHeight}`}
              role='img'
              aria-label={title}
              style={{ display: 'block' }}
            >
              {Array.from({ length: ticks + 1 }, (_, i) => {
                const value = (barMax / ticks) * i
                const y = yForBar(value)
                return (
                  <g key={`grid-${i}`}>
                    <line
                      x1={leftX}
                      x2={leftX + innerWidth}
                      y1={y}
                      y2={y}
                      stroke='var(--border)'
                      strokeDasharray={i === 0 ? '0' : '3 3'}
                      strokeOpacity={0.6}
                    />
                    <text
                      x={leftX - 8}
                      y={y + 3}
                      textAnchor='end'
                      style={axisLabelStyle}
                    >
                      {compact ? compactNumber(value) : Math.round(value)}
                    </text>
                  </g>
                )
              })}

              {!multiLine &&
                bandWidth >= 34 &&
                xs.map((x, index) => {
                  const total = totals[index] ?? 0
                  if (total <= 0) return null
                  return (
                    <text
                      key={`bar-total-${x}-${index}`}
                      x={xForIndex(index)}
                      y={Math.max(PAD.top + 10, yForBar(total) - 5)}
                      textAnchor='middle'
                      style={{
                        fontSize: 10,
                        fill: 'var(--muted-foreground)',
                        fontWeight: 500,
                      }}
                    >
                      {compactNumber(total)}
                    </text>
                  )
                })}

              {!multiLine &&
                Array.from({ length: ticks + 1 }, (_, i) => {
                  const value = (lineMax / ticks) * i
                  return (
                    <text
                      key={`right-${i}`}
                      x={leftX + innerWidth + 8}
                      y={yForLine(value) + 3}
                      textAnchor='start'
                      style={axisLabelStyle}
                    >
                      {compactNumber(value)}
                    </text>
                  )
                })}

              {hover !== null && (
                <rect
                  x={
                    multiLine
                      ? Math.max(leftX, xForIndex(hover) - 8)
                      : leftX + (innerWidth / Math.max(1, xs.length)) * hover
                  }
                  y={PAD.top}
                  width={multiLine ? 16 : innerWidth / Math.max(1, xs.length)}
                  height={innerHeight}
                  fill='var(--foreground)'
                  fillOpacity={0.06}
                  pointerEvents='none'
                />
              )}

              {!multiLine && selectedX && xs.includes(selectedX) && (
                <rect
                  x={
                    leftX +
                    (innerWidth / Math.max(1, xs.length)) * xs.indexOf(selectedX)
                  }
                  y={PAD.top}
                  width={innerWidth / Math.max(1, xs.length)}
                  height={innerHeight}
                  fill='var(--primary)'
                  fillOpacity={0.12}
                  pointerEvents='none'
                />
              )}

              {multiLine
                ? seriesNames.map((name, seriesIndex) => {
                    const path = xs
                      .map((x, index) => {
                        const value = byX.get(x)?.get(name) ?? 0
                        const cx = xForIndex(index)
                        const cy = yForBar(value)
                        return `${index === 0 ? 'M' : 'L'}${cx.toFixed(1)},${cy.toFixed(1)}`
                      })
                      .join(' ')
                    return (
                      <g key={`series-${name}`} pointerEvents='none'>
                        <path
                          d={path}
                          fill='none'
                          stroke={PALETTE[seriesIndex % PALETTE.length]}
                          strokeWidth={2}
                          strokeOpacity={hover === null ? 0.9 : 0.75}
                        />
                        {xs.map((x, index) => (
                          <circle
                            key={`${name}-${x}`}
                            cx={xForIndex(index)}
                            cy={yForBar(byX.get(x)?.get(name) ?? 0)}
                            r={hover === index ? 3.5 : 2}
                            fill={PALETTE[seriesIndex % PALETTE.length]}
                          />
                        ))}
                      </g>
                    )
                  })
                : xs.map((x, index) => {
                    const map = byX.get(x)
                    if (!map) return null
                    let cursor = bottomY
                    return (
                      <g key={`bar-${x}`} pointerEvents='none'>
                        {seriesNames.map((name, seriesIndex) => {
                          const value = map.get(name) ?? 0
                          if (value <= 0) return null
                          const barHeight = (value / barMax) * innerHeight
                          cursor -= barHeight
                          const colorIndex = colorByX ? index : seriesIndex
                          return (
                            <rect
                              key={`${x}-${name}`}
                              x={xForIndex(index) - barWidth / 2}
                              y={cursor}
                              width={barWidth}
                              height={Math.max(1, barHeight)}
                              fill={PALETTE[colorIndex % PALETTE.length]}
                              opacity={
                                selectedSeries && name !== selectedSeries
                                  ? 0.22
                                  : hover === null || hover === index
                                    ? 0.92
                                    : 0.45
                              }
                              rx={Math.min(3, barWidth / 3)}
                              className='transition-opacity duration-150'
                            />
                          )
                        })}
                      </g>
                    )
                  })}

              {!multiLine && (
                <>
                  {callsAreaPath && (
                    <path
                      d={callsAreaPath}
                      fill='var(--foreground)'
                      fillOpacity={0.05}
                      stroke='none'
                      pointerEvents='none'
                    />
                  )}
                  <path
                    d={callsPath}
                    fill='none'
                    stroke='var(--foreground)'
                    strokeWidth={2}
                    strokeOpacity={0.75}
                    strokeLinecap='round'
                    strokeLinejoin='round'
                    pointerEvents='none'
                  />
                  {calls.map((value, index) => (
                    <circle
                      key={`dot-${index}`}
                      cx={xForIndex(index)}
                      cy={yForLine(value)}
                      r={hover === index ? 4 : 2.5}
                      fill='var(--foreground)'
                      opacity={0.8}
                      pointerEvents='none'
                    />
                  ))}
                </>
              )}

              {!multiLine &&
                onSelectX &&
                !empty &&
                xs.map((x, index) => (
                  <rect
                    key={`select-band-${x}-${index}`}
                    x={leftX + (innerWidth / Math.max(1, xs.length)) * index}
                    y={PAD.top}
                    width={innerWidth / Math.max(1, xs.length)}
                    height={innerHeight}
                    fill='transparent'
                    className='cursor-pointer'
                    onClick={(event) => {
                      event.stopPropagation()
                      onSelectX(x)
                    }}
                  />
                ))}

              {renderXs.map((x, index) => {
                if (empty) return null
                // 用户维度点位少，全部标名字；时间维度点多才抽稀
                const step =
                  xs.length <= 16 ? 1 : Math.max(1, Math.ceil(xs.length / 10))
                if (index % step !== 0 && index !== xs.length - 1) return null
                const long = x.length > 8
                const clickable = !multiLine && !!onSelectX
                return (
                  <text
                    key={`x-${x}`}
                    x={xForIndex(index)}
                    y={bottomY + (long ? 14 : 16)}
                    textAnchor={long ? 'end' : 'middle'}
                    transform={
                      long
                        ? `rotate(-28 ${xForIndex(index)} ${bottomY + 14})`
                        : undefined
                    }
                    className={clickable ? 'cursor-pointer' : undefined}
                    onClick={(event) => {
                      if (!clickable) return
                      event.stopPropagation()
                      onSelectX(x)
                    }}
                    style={
                      selectedX === x
                        ? { ...axisLabelStyle, fill: 'var(--primary)', fontWeight: 600 }
                        : axisLabelStyle
                    }
                  >
                    {x}
                  </text>
                )
              })}
            </svg>

            {hover !== null && (
              <div
                ref={tooltipRef}
                className='bg-card pointer-events-none absolute top-0 left-0 z-20 w-max max-w-[520px] rounded-md border p-2 text-[11px] shadow-md will-change-transform'
              >
                <div className='mb-1 font-medium whitespace-nowrap'>{xs[hover]}</div>
                {hoverRows.map((row) => (
                  <div key={row.name} className='flex items-baseline gap-2'>
                    <span
                      className='inline-block size-2 shrink-0 rounded-sm'
                      style={{ background: row.color }}
                    />
                    <span className='text-muted-foreground whitespace-nowrap'>
                      {row.name}
                    </span>
                    <span className='ml-auto pl-4 whitespace-nowrap tabular-nums'>
                      {valueFormatter
                        ? valueFormatter(row.value)
                        : compact
                          ? compactNumber(row.value)
                          : row.value.toLocaleString()}
                    </span>
                  </div>
                ))}
                {!multiLine && lineLabel && (
                  <div className='mt-1 flex items-baseline gap-2 border-t pt-1'>
                    <span className='bg-foreground/70 inline-block h-0.5 w-2 shrink-0 rounded' />
                    <span className='text-muted-foreground whitespace-nowrap'>
                      {lineLabel}
                    </span>
                    <span className='ml-auto pl-4 whitespace-nowrap tabular-nums'>
                      {calls[hover].toLocaleString()}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className='mt-2 flex flex-wrap items-center gap-x-3 gap-y-1'>
            {seriesNames.map((name, index) => (
              <button
                key={name}
                type='button'
                onClick={() => {
                  if (onSeriesClick) {
                    onSeriesClick(name)
                    return
                  }
                  setHidden((prev) => {
                    const next = new Set(prev)
                    if (next.has(name)) next.delete(name)
                    else next.add(name)
                    return next
                  })
                }}
                className={`inline-flex items-center gap-1 text-[11px] hover:opacity-80 ${
                  selectedSeries === name
                    ? 'text-foreground font-semibold'
                    : 'text-muted-foreground'
                }`}
                aria-pressed={onSeriesClick ? selectedSeries === name : undefined}
              >
                <span
                  className='inline-block size-2.5 rounded-sm'
                  style={{
                    background: colorByX
                      ? 'linear-gradient(135deg, #4E79A7, #F28E2B, #E15759, #76B7B2, #59A14F)'
                      : PALETTE[index % PALETTE.length],
                  }}
                />
                {name}
              </button>
            ))}
            {hidden.size > 0 && (
              <button
                type='button'
                onClick={() => setHidden(new Set())}
                className='text-muted-foreground text-[11px] underline'
              >
                {t('Show all')}
              </button>
            )}
            {!multiLine && lineLabel && (
              <span className='text-muted-foreground ml-auto inline-flex items-center gap-1 text-[11px]'>
                <span className='bg-foreground/70 inline-block h-0.5 w-4 rounded' />
                {lineLabel}
              </span>
            )}
          </div>
        </>
      )}
    </div>
  )
}
