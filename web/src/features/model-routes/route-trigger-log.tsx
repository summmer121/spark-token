import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronDown, Loader2, RefreshCw } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

import { fetchModelRouteLogs, type ModelRouteLog } from './api'

type FlowCard = {
  key: string
  routeId: number
  routeName: string
  startAtMs: number
  endAtMs: number
  events: ModelRouteLog[]
}

const EVENT_META: Record<
  string,
  {
    label: string
    variant: 'default' | 'secondary' | 'outline' | 'destructive' | 'warning'
  }
> = {
  failure: { label: '失败计数', variant: 'warning' },
  degraded: { label: '进入冷却', variant: 'destructive' },
  switched: { label: '重试切换', variant: 'warning' },
  request_success: { label: '请求成功', variant: 'default' },
  cooldown_bypass: { label: '冷却期直走备用', variant: 'default' },
  cooldown_expired: { label: '冷却结束', variant: 'secondary' },
  probe_failed: { label: '试探失败', variant: 'destructive' },
  recovered: { label: '恢复', variant: 'outline' },
}

function eventTimeMs(log: ModelRouteLog) {
  return log.created_at_ms > 0 ? log.created_at_ms : log.created_at * 1000
}

function formatTimeMs(ms: number) {
  if (!ms) return '-'
  const d = new Date(ms)
  const pad = (n: number, len = 2) => String(n).padStart(len, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`
}

function roleLabel(role: string) {
  if (role === 'backup') return '备用'
  if (role === 'primary') return '主用'
  return role || ''
}

function backendLabel(log: ModelRouteLog) {
  const parts = [log.channel_name, log.upstream_model].filter(Boolean)
  return parts.join(' / ') || '-'
}

/** 按路由把事件合并成一次完整触发流程（直到恢复或当前仍未结束）。 */
function buildFlowCards(logs: ModelRouteLog[]): FlowCard[] {
  const chronological = [...logs].reverse()
  const cards: FlowCard[] = []
  const openByRoute = new Map<string, FlowCard>()

  for (const log of chronological) {
    // 新日志按一次请求一个 request_id 聚合；旧日志没有 request_id 时按路由归为兼容记录。
    const groupKey = log.request_id
      ? `req:${log.route_id}:${log.request_id}`
      : `legacy:${log.route_id}`
    let card = openByRoute.get(groupKey)
    const ms = eventTimeMs(log)
    if (!card) {
      card = {
        key: `${groupKey}-${log.id}`,
        routeId: log.route_id,
        routeName: log.route_name,
        startAtMs: ms,
        endAtMs: ms,
        events: [],
      }
      openByRoute.set(groupKey, card)
      cards.push(card)
    }
    card.events.push(log)
    if (ms > card.endAtMs) card.endAtMs = ms
    if (ms < card.startAtMs) card.startAtMs = ms
    if (log.route_name) card.routeName = log.route_name
  }

  return cards.sort((a, b) => b.endAtMs - a.endAtMs)
}

function requestResult(events: ModelRouteLog[]) {
  const has = (name: string) => events.some((e) => e.event === name)
  if (has('recovered')) {
    return { label: '主用恢复', variant: 'outline' as const }
  }
  if (has('cooldown_bypass')) {
    return { label: '冷却期直走备用', variant: 'default' as const }
  }
  if (has('probe_failed')) {
    return { label: '试探失败再冷却', variant: 'destructive' as const }
  }
  if (has('degraded')) {
    return { label: '进入冷却', variant: 'destructive' as const }
  }
  if (has('request_success')) {
    return { label: '重试切换成功', variant: 'default' as const }
  }
  if (has('cooldown_expired')) {
    return { label: '冷却结束试探', variant: 'secondary' as const }
  }
  if (has('failure')) {
    const lastFailure = [...events].reverse().find((e) => e.event === 'failure')
    return {
      label: `主用失败 ${lastFailure?.fail_count || 0}/${lastFailure?.threshold || 0}`,
      variant: 'warning' as const,
    }
  }
  if (has('switched')) {
    return { label: '请求切换', variant: 'warning' as const }
  }
  return { label: '观察中', variant: 'secondary' as const }
}

function flowKeyEvent(events: ModelRouteLog[]) {
  return (
    [...events]
      .reverse()
      .find(
        (e) => e.event !== 'switched' && e.event !== 'request_success'
      ) || events[events.length - 1]
  )
}

function flowReason(events: ModelRouteLog[]) {
  const ev = flowKeyEvent(events)
  if (!ev) return '-'
  switch (ev.event) {
    case 'failure':
      return `主用调用失败，累计 ${ev.fail_count}/${ev.threshold}`
    case 'degraded':
      return `主用连续失败达到阈值 ${ev.fail_count}/${ev.threshold}，进入冷却`
    case 'probe_failed':
      return '冷却结束后试探主用失败，立即再次冷却'
    case 'recovered':
      return '调用成功，失败计数清零，恢复正常阈值规则'
    case 'cooldown_expired':
      return '冷却结束，等待下一次请求试探主用'
    case 'cooldown_bypass':
      return '主用处于冷却，请求直接走备用'
    default:
      return ev.message
  }
}

function InfoItem({
  label,
  value,
  mono,
}: {
  label: string
  value: string
  mono?: boolean
}) {
  return (
    <div className='min-w-0'>
      <div className='text-muted-foreground text-[11px]'>{label}</div>
      <div className={`mt-0.5 text-xs break-all ${mono ? 'font-mono' : ''}`}>
        {value || '-'}
      </div>
    </div>
  )
}

export function RouteTriggerLog() {
  const [logs, setLogs] = useState<ModelRouteLog[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set())

  const load = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true)
    else setLoading(true)
    try {
      const rows = await fetchModelRouteLogs(undefined, 200)
      setLogs(rows)
    } finally {
      if (silent) setRefreshing(false)
      else setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => void load(true), 5000)
    return () => window.clearInterval(timer)
  }, [load])

  const cards = useMemo(() => buildFlowCards(logs), [logs])

  const toggle = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  return (
    <div className='space-y-3'>
      <div className='flex flex-wrap items-start justify-between gap-2'>
        <p className='text-muted-foreground text-xs leading-5'>
          一行代表一次请求触发记录：同一个模型路由 ID 下，每次触发单独一行（不再把多次触发合并），默认显示时间（毫秒）、路由、触发结果、原因和日志摘要；点击行展开本次请求的详细步骤，所有事件时间精确到毫秒。每 5 秒自动刷新，每条路由保留最近 500 条事件。
        </p>
        <Button
          type='button'
          size='sm'
          variant='outline'
          onClick={() => void load(true)}
          disabled={refreshing}
        >
          {refreshing ? (
            <Loader2 className='mr-1 size-3.5 animate-spin' />
          ) : (
            <RefreshCw className='mr-1 size-3.5' />
          )}
          刷新
        </Button>
      </div>

      {loading ? (
        <div className='text-muted-foreground flex items-center gap-2 py-10 text-sm'>
          <Loader2 className='size-4 animate-spin' /> 加载中…
        </div>
      ) : cards.length === 0 ? (
        <div className='text-muted-foreground rounded-lg border border-dashed py-12 text-center text-sm'>
          还没有触发记录。请求命中模型路由后，这里会按流程记录失败、切换、冷却、试探与恢复过程。
        </div>
      ) : (
        <div className='overflow-x-auto rounded-lg border p-1'>
          <div className='min-w-[1050px]'>
            <div className='bg-muted/40 text-muted-foreground grid grid-cols-[175px_150px_185px_minmax(0,230px)_minmax(0,1fr)_28px] items-center gap-3 border-b px-3 py-2 text-[11px] font-medium'>
              <span>触发时间（毫秒）</span>
              <span>路由</span>
              <span>触发结果</span>
              <span>原因</span>
              <span>日志摘要</span>
              <span />
            </div>
            {cards.map((card) => {
              const status = requestResult(card.events)
              const reason = flowReason(card.events)
              const lastEvent = card.events[card.events.length - 1]
              const expanded = expandedKeys.has(card.key)
              const keyEvent = flowKeyEvent(card.events)
              const thresholdEvent = [...card.events]
                .reverse()
                .find((e) => e.threshold > 0)
              const cooldownEvent = [...card.events]
                .reverse()
                .find((e) => e.cooldown_seconds > 0)
              const threshold = thresholdEvent?.threshold || 0
              const cooldown = cooldownEvent?.cooldown_seconds || 0
              const backends = Array.from(
                new Set(
                  card.events
                    .filter((e) => e.channel_name || e.upstream_model)
                    .map((e) => `${roleLabel(e.role)} ${backendLabel(e)}`.trim())
                )
              )

              return (
                <div
                  key={card.key}
                  className='group relative border-b transition-all duration-200 ease-out last:border-b-0 hover:z-10 hover:-translate-y-0.5 hover:rounded-md hover:bg-accent/40 hover:shadow-[0_8px_20px_-6px_rgba(0,0,0,0.5)] hover:ring-1 hover:ring-primary/35'
                >
                  <button
                    type='button'
                    onClick={() => toggle(card.key)}
                    aria-expanded={expanded}
                    className='relative grid w-full cursor-pointer grid-cols-[175px_150px_185px_minmax(0,230px)_minmax(0,1fr)_28px] items-center gap-3 px-3 py-2.5 text-left text-xs transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-inset focus-visible:outline-none'
                  >
                    <span className='bg-primary absolute inset-y-0 left-0 w-0.5 origin-center scale-y-0 transition-transform duration-200 group-hover:scale-y-100' />
                    <span className='font-mono text-[11px] whitespace-nowrap'>
                      {formatTimeMs(card.endAtMs)}
                    </span>
                    <span className='flex min-w-0 items-center gap-1 truncate'>
                      <span className='truncate font-medium'>
                        {card.routeName || `#${card.routeId}`}
                      </span>
                      <span className='text-muted-foreground shrink-0 font-mono text-[11px]'>
                        #{card.routeId}
                      </span>
                    </span>
                    <span>
                      <Badge variant={status.variant} className='text-[10px]'>
                        {status.label}
                      </Badge>
                    </span>
                    <span className='truncate' title={reason}>
                      {reason}
                    </span>
                    <span
                      className='text-muted-foreground truncate'
                      title={lastEvent?.message}
                    >
                      {lastEvent?.message || '-'}
                    </span>
                    <ChevronDown
                      className={`text-muted-foreground size-4 transition-transform ${expanded ? 'rotate-180' : ''}`}
                    />
                  </button>

                  {expanded && (
                    <div className='bg-muted/20 space-y-4 border-t px-4 py-4'>
                      <div className='grid grid-cols-2 gap-x-6 gap-y-3 md:grid-cols-3'>
                        <InfoItem
                          label='路由'
                          value={`${card.routeName || `#${card.routeId}`} #${card.routeId}`}
                        />
                        <InfoItem label='触发结果' value={status.label} />
                        <InfoItem label='原因' value={flowReason(card.events)} />
                        <InfoItem
                          label='首次触发'
                          value={formatTimeMs(card.startAtMs)}
                          mono
                        />
                        <InfoItem
                          label='最近触发'
                          value={formatTimeMs(card.endAtMs)}
                          mono
                        />
                        <InfoItem
                          label='失败阈值'
                          value={threshold ? `${threshold} 次` : '-'}
                        />
                        <InfoItem
                          label='冷却时长'
                          value={cooldown ? `${cooldown} 秒` : '-'}
                        />
                        <div className='col-span-2 min-w-0'>
                          <div className='text-muted-foreground text-[11px]'>
                            涉及后端
                          </div>
                          <div className='mt-0.5 text-xs break-all'>
                            {backends.length ? backends.join('、') : '-'}
                          </div>
                        </div>
                        <InfoItem
                          label='最近关键事件'
                          value={
                            keyEvent
                              ? `${EVENT_META[keyEvent.event]?.label || keyEvent.event} · ${formatTimeMs(eventTimeMs(keyEvent))}`
                              : '-'
                          }
                          mono
                        />
                      </div>

                      <div>
                        <div className='mb-2 text-xs font-medium'>
                          详细过程（{card.events.length} 条事件）
                        </div>
                        <div className='space-y-2'>
                          {card.events.map((ev) => {
                            const meta = EVENT_META[ev.event] ?? {
                              label: ev.event,
                              variant: 'secondary' as const,
                            }
                            return (
                              <div
                                key={ev.id}
                                className='bg-background flex items-start gap-3 rounded-md border px-3 py-2'
                              >
                                <div className='text-muted-foreground w-[145px] shrink-0 font-mono text-[11px] whitespace-nowrap'>
                                  {formatTimeMs(eventTimeMs(ev))}
                                </div>
                                <div className='min-w-0 flex-1'>
                                  <div className='flex flex-wrap items-center gap-1.5'>
                                    <Badge
                                      variant={meta.variant}
                                      className='text-[10px]'
                                    >
                                      {meta.label}
                                    </Badge>
                                    {ev.role && (
                                      <Badge
                                        variant={
                                          ev.role === 'backup'
                                            ? 'outline'
                                            : 'secondary'
                                        }
                                        className='h-4 px-1 text-[10px]'
                                      >
                                        {roleLabel(ev.role)}
                                      </Badge>
                                    )}
                                    <span className='font-mono text-[11px]'>
                                      {backendLabel(ev)}
                                    </span>
                                    {ev.fail_count > 0 && (
                                      <span className='text-muted-foreground text-[11px]'>
                                        累计 {ev.fail_count}/{ev.threshold}
                                      </span>
                                    )}
                                    {ev.cooldown_seconds > 0 && (
                                      <span className='text-muted-foreground text-[11px]'>
                                        冷却 {ev.cooldown_seconds} 秒
                                      </span>
                                    )}
                                    {(ev.status_code > 0 || ev.error_code) && (
                                      <span className='text-muted-foreground font-mono text-[11px]'>
                                        {ev.status_code > 0
                                          ? `HTTP ${ev.status_code}`
                                          : ''}
                                        {ev.error_code
                                          ? ` ${ev.error_code}`
                                          : ''}
                                      </span>
                                    )}
                                  </div>
                                  <div className='mt-1 text-xs leading-5 break-all'>
                                    {ev.message}
                                  </div>
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
