import { useCallback, useMemo, useRef, useState, type MouseEvent } from 'react'

export type ChartSeries = {
  name: string
  color: string
  values: number[]
}

const PAD = { top: 18, right: 16, bottom: 26, left: 52 }

function formatTick(value: number): string {
  if (value >= 100000) return `${(value / 1000).toFixed(0)}K`
  if (value >= 1000) return `${(value / 1000).toFixed(1)}K`
  if (value >= 100) return value.toFixed(0)
  if (value >= 10) return value.toFixed(1)
  return value.toFixed(2)
}

export function BenchmarkLineChart(props: {
  title: string
  unit: string
  xLabels: string[]
  series: ChartSeries[]
  height?: number
}) {
  const height = props.height ?? 200
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState<number | null>(null)
  const observerRef = useRef<ResizeObserver | null>(null)

  const measureRef = useCallback((node: HTMLDivElement | null) => {
    if (observerRef.current) {
      observerRef.current.disconnect()
      observerRef.current = null
    }
    if (!node) return
    const update = () => {
      const rect = node.getBoundingClientRect()
      setWidth(Math.max(Math.round(rect.width), 240))
    }
    update()
    observerRef.current = new ResizeObserver(update)
    observerRef.current.observe(node)
  }, [])

  const model = useMemo(() => {
    const maxValue = Math.max(
      1,
      ...props.series.flatMap((s) => s.values.filter((v) => Number.isFinite(v)))
    )
    const yMax = maxValue * 1.15
    const plotW = Math.max(width - PAD.left - PAD.right, 10)
    const plotH = height - PAD.top - PAD.bottom
    const count = props.xLabels.length
    const stepX = count > 1 ? plotW / (count - 1) : 0
    const xAt = (index: number) =>
      count > 1 ? PAD.left + index * stepX : PAD.left + plotW / 2
    const yAt = (value: number) =>
      PAD.top + plotH - (Math.max(value, 0) / yMax) * plotH
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ratio * yMax)
    return { yMax, plotW, plotH, count, stepX, xAt, yAt, ticks }
  }, [height, props.series, props.xLabels, width])

  const handleMove = (event: MouseEvent<SVGSVGElement>) => {
    if (model.count === 0 || width === 0) return
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left
    const { plotW, count, xAt } = model
    let nearest = 0
    let best = Infinity
    for (let i = 0; i < count; i++) {
      const distance = Math.abs(xAt(i) - x)
      if (distance < best) {
        best = distance
        nearest = i
      }
    }
    if (x < PAD.left - 20 || x > PAD.left + plotW + 20) {
      setHover(null)
      return
    }
    setHover(nearest)
  }

  return (
    <div className='rounded-lg border p-3'>
      <div className='mb-2 flex items-center justify-between'>
        <div className='text-sm font-medium'>{props.title}</div>
        <div className='flex flex-wrap items-center gap-3'>
          {props.series.map((s) => (
            <span key={s.name} className='text-muted-foreground flex items-center gap-1 text-[11px]'>
              <span className='inline-block size-2 rounded-full' style={{ background: s.color }} />
              {s.name}
            </span>
          ))}
        </div>
      </div>
      <div ref={measureRef} className='relative w-full' style={{ height }}>
        {width > 0 && (
          <svg
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            onMouseMove={handleMove}
            onMouseLeave={() => setHover(null)}
          >
            {model.ticks.map((tick) => (
              <g key={tick}>
                <line
                  x1={PAD.left}
                  x2={width - PAD.right}
                  y1={model.yAt(tick)}
                  y2={model.yAt(tick)}
                  stroke='currentColor'
                  strokeOpacity={0.1}
                />
                <text
                  x={PAD.left - 8}
                  y={model.yAt(tick) + 4}
                  textAnchor='end'
                  fontSize={10}
                  fill='currentColor'
                  opacity={0.55}
                >
                  {formatTick(tick)}
                </text>
              </g>
            ))}
            <text
              x={width - PAD.right}
              y={PAD.top - 6}
              textAnchor='end'
              fontSize={10}
              fill='currentColor'
              opacity={0.45}
            >
              {props.unit}
            </text>
            {props.xLabels.map((label, index) => (
              <text
                key={label}
                x={model.xAt(index)}
                y={height - 8}
                textAnchor='middle'
                fontSize={10}
                fill='currentColor'
                opacity={0.55}
              >
                {label}
              </text>
            ))}
            {props.series.map((s) => {
              const path = s.values
                .map((value, index) => `${index === 0 ? 'M' : 'L'} ${model.xAt(index)} ${model.yAt(value)}`)
                .join(' ')
              const dots = s.values.map((value, index) => ({
                key: `${s.name}-${props.xLabels[index] ?? index}`,
                value,
                index,
              }))
              return (
                <g key={s.name}>
                  <path d={path} fill='none' stroke={s.color} strokeWidth={2} strokeLinejoin='round' />
                  {dots.map((dot) => (
                    <circle
                      key={dot.key}
                      cx={model.xAt(dot.index)}
                      cy={model.yAt(dot.value)}
                      r={hover === dot.index ? 4.5 : 3}
                      fill={s.color}
                    />
                  ))}
                </g>
              )
            })}
            {hover !== null && (
              <line
                x1={model.xAt(hover)}
                x2={model.xAt(hover)}
                y1={PAD.top}
                y2={height - PAD.bottom}
                stroke='currentColor'
                strokeOpacity={0.25}
                strokeDasharray='4 4'
              />
            )}
            {hover !== null && (
              <g transform={`translate(${Math.min(model.xAt(hover) + 8, width - 150)}, ${PAD.top})`}>
                <rect width={142} height={22 + props.series.length * 16} rx={6} fill='var(--popover, #fff)' stroke='currentColor' strokeOpacity={0.15} />
                <text x={8} y={15} fontSize={11} fontWeight={600} fill='currentColor'>
                  并发 {props.xLabels[hover]}
                </text>
                {props.series.map((s, row) => (
                  <text key={s.name} x={8} y={32 + row * 16} fontSize={11} fill='currentColor'>
                    {s.name}: {formatTick(s.values[hover] ?? 0)} {props.unit}
                  </text>
                ))}
              </g>
            )}
          </svg>
        )}
      </div>
    </div>
  )
}
