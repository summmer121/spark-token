import { useEffect, useMemo, useState } from 'react'
import {
  GripVertical,
  Loader2,
  Pencil,
  Plus,
  Route as RouteIcon,
  ShieldAlert,
  Trash2,
  Waypoints,
  Zap,
} from 'lucide-react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { getGroups } from '@/lib/api'
import { getChannels } from '@/features/channels/api'
import type { Channel } from '@/features/channels/types'

import { RouteTriggerLog } from './route-trigger-log'

import {
  deleteModelRoute,
  fetchModelRoutes,
  saveModelRoute,
  toggleModelRoute,
  type ModelRoute,
  type ModelRouteTarget,
  type RouteStrategy,
} from './api'

type VisibleStrategy = Exclude<RouteStrategy, 'sticky'>

const STRATEGY_META: Record<
  VisibleStrategy,
  { label: string; hint: string; icon: typeof Waypoints }
> = {
  balance: {
    label: '负载均衡',
    hint: '按比例把请求分给多个后端，某个失败自动换下一个',
    icon: Waypoints,
  },
  failover: {
    label: '主备',
    hint: '只用主用；主用连续失败后切到备用，恢复后切回',
    icon: ShieldAlert,
  },
}


const HINTS = {
  name: '客户端调用时填的模型名。可以是平台上原本没有的新名字，请求会被路由到下面配置的后端。',
  strategy:
    '决定「怎么分、坏了怎么办」。同一个密钥默认固定在同一个后端，不需要额外设置。',
  balance: '按比例把请求分给多个后端；某个后端报错会自动换到别的后端重试。',
  failover: '只走主用；主用连续失败达到阈值后切到备用，冷却结束后再试探主用。',
  failThreshold:
    '主用或备用累计失败达到此次数后进入冷却；冷却结束后失败阈值自动变为 1 次。',
  cooldown:
    '进入冷却的持续时间。冷却期间流量走后面的备用；冷却结束后下一次请求试探该后端，失败立即再次冷却，成功则恢复正常阈值。',
  channel: '上游服务商配置（地址 + 密钥）。同一个渠道可以配多条，只要上游模型不同。',
  upstream: '这个渠道上真实存在的模型名。请求发出去时会把对外模型名换成它。',
  weight: '权重，不是百分比。填 5 / 3 / 2 就是 50% / 30% / 20%，不用凑满 100。',
  role: '主备策略下只能有一个主用，其余为备用；主用优先，备用兜底。',
  enabled: '关掉只是暂时不参与分流，配置不会删除。',
  groups: '选择这个路由对哪些分组可见。只有启用的后端渠道覆盖了该分组时才能添加到该分组；不选则默认添加到所有后端渠道所在分组。',
}

function Hint({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  return (
    <span className='relative inline-flex align-middle'>
      <button
        type='button'
        title={text}
        onClick={() => setOpen((v) => !v)}
        className='text-muted-foreground hover:text-foreground border-muted-foreground/40 ml-1 inline-flex size-4 items-center justify-center rounded-full border text-[10px] leading-none'
      >
        ?
      </button>
      {open && (
        <span className='bg-popover text-popover-foreground absolute top-5 left-0 z-50 w-64 rounded-md border p-2 text-xs leading-relaxed font-normal shadow-md'>
          {text}
        </span>
      )}
    </span>
  )
}

const emptyRoute = (): Partial<ModelRoute> => ({
  id: 0,
  name: '',
  strategy: 'balance',
  sticky_window: 1800,
  fail_threshold: 3,
  cooldown_seconds: 60,
  enabled: true,
  remark: '',
  groups: [],
  targets: [],
})

function normalizeFailoverTargets(
  targets: ModelRouteTarget[] = []
): ModelRouteTarget[] {
  const primaries = targets.filter((t) => t.role !== 'backup')
  const backups = targets.filter((t) => t.role === 'backup')
  return [...primaries, ...backups].map((t, i) => ({
    ...t,
    sort_order: i + 1,
  }))
}

export function ModelRoutesPanel({ embedded = false }: { embedded?: boolean }) {
  const [tab, setTab] = useState('routes')
  const [routes, setRoutes] = useState<ModelRoute[]>([])
  const [channels, setChannels] = useState<Channel[]>([])
  const [availableGroups, setAvailableGroups] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<Partial<ModelRoute> | null>(null)
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const [rs, ch, groupRes] = await Promise.all([
        fetchModelRoutes(),
        getChannels({ p: 0, page_size: 100 } as never),
        getGroups().catch(() => ({ success: false, data: [] as string[] })),
      ])
      setRoutes(rs)
      setChannels((ch as { data?: { items?: Channel[] } })?.data?.items ?? [])
      setAvailableGroups(
        Array.isArray(groupRes?.data)
          ? groupRes.data.filter((g) => typeof g === 'string' && g && g !== 'auto')
          : []
      )
    } catch {
      toast.error('加载失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const channelModels = useMemo(() => {
    const map = new Map<
      number,
      Array<{ value: string; label: string; custom: string; real: string }>
    >()
    for (const c of channels) {
      const models = String((c as { models?: string }).models ?? '')
        .split(',')
        .map((m) => m.trim())
        .filter(Boolean)
      const mapping: Record<string, string> = {}
      const rawMapping = String(
        (c as { model_mapping?: string | null }).model_mapping ?? ''
      ).trim()
      if (rawMapping) {
        try {
          const parsed = JSON.parse(rawMapping)
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            for (const [key, value] of Object.entries(parsed)) {
              if (typeof value === 'string' && value.trim()) {
                mapping[key.trim()] = value.trim()
              }
            }
          }
        } catch {
          // 忽略无效的模型映射，按原始模型名展示
        }
      }
      map.set(
        (c as { id: number }).id,
        models.map((m) => {
          const real = mapping[m] || m
          return {
            value: m,
            label: real !== m ? `${m}（真实模型：${real}）` : m,
            custom: m,
            real,
          }
        })
      )
    }
    return map
  }, [channels])

  const stats = useMemo(
    () => ({
      total: routes.length,
      enabled: routes.filter((r) => r.enabled).length,
      backends: routes.reduce((sum, r) => sum + (r.targets?.length ?? 0), 0),
    }),
    [routes]
  )

  const channelGroups = (channel?: Channel): string[] => {
    const raw = String(channel?.group ?? 'default')
    const list = raw
      .split(',')
      .map((g) => g.trim())
      .filter((g) => g && g !== 'auto')
    return list.length > 0 ? list : ['default']
  }

  // 当前启用的后端渠道覆盖到的分组
  const coveredGroups = useMemo(() => {
    const set = new Set<string>()
    for (const target of editing?.targets ?? []) {
      if (target.channel_id <= 0 || target.enabled === false) continue
      const channel = channels.find((c) => c.id === target.channel_id)
      if (!channel) continue
      for (const group of channelGroups(channel)) set.add(group)
    }
    return [...set].sort((a, b) =>
      a === 'default' ? -1 : b === 'default' ? 1 : a.localeCompare(b)
    )
  }, [editing?.targets, channels])

  const groupChoices = useMemo(() => {
    const set = new Set<string>([
      ...availableGroups,
      ...channels.flatMap((c) => channelGroups(c)),
      ...(editing?.groups ?? []),
    ])
    set.delete('auto')
    return [...set].sort((a, b) =>
      a === 'default' ? -1 : b === 'default' ? 1 : a.localeCompare(b)
    )
  }, [availableGroups, channels, editing?.groups])

  const handleSave = async () => {
    if (!editing) return
    if (!String(editing.name ?? '').trim()) {
      toast.error('请填写模型名')
      return
    }
    let targets = (editing.targets ?? []).filter((t) => t.channel_id > 0)
    if (targets.length === 0) {
      toast.error('至少添加一个后端')
      return
    }
    const failThreshold = editing.fail_threshold ?? 3
    const cooldownSeconds = editing.cooldown_seconds ?? 60
    if (editing.strategy === 'failover') {
      const primaries = targets.filter((t) => t.role !== 'backup').length
      if (primaries > 1) {
        toast.error('主备模式下只能有一个主用后端')
        return
      }
      if (primaries === 0) {
        toast.error('主备模式下必须指定一个主用后端')
        return
      }
      if (
        !Number.isFinite(failThreshold) ||
        failThreshold < 1 ||
        failThreshold > 100
      ) {
        toast.error('失败阈值需在 1-100 之间')
        return
      }
      if (
        !Number.isFinite(cooldownSeconds) ||
        cooldownSeconds < 1 ||
        cooldownSeconds > 86400
      ) {
        toast.error('冷却时长需在 1-86400 秒之间')
        return
      }
      targets = normalizeFailoverTargets(targets)
    } else {
      targets = targets.map((t, i) => ({ ...t, sort_order: i + 1 }))
    }
    const selectedGroups = editing.groups ?? []
    if (selectedGroups.length > 0) {
      const covered = new Set(coveredGroups)
      const invalidGroups = selectedGroups.filter((g) => !covered.has(g))
      if (invalidGroups.length > 0) {
        toast.error(
          `分组 ${invalidGroups.join('、')} 没有启用的后端渠道覆盖，请调整后端或取消选择`
        )
        return
      }
    }
    setSaving(true)
    try {
      const res = await saveModelRoute({
        ...editing,
        fail_threshold: failThreshold,
        cooldown_seconds: cooldownSeconds,
        targets,
      })
      if (!res.success) {
        toast.error(res.message ?? '保存失败')
        return
      }
      toast.success('已保存')
      setEditing(null)
      void load()
    } finally {
      setSaving(false)
    }
  }

  const addTarget = () => {
    if (!editing) return
    setEditing({
      ...editing,
      targets: [
        ...(editing.targets ?? []),
        {
          channel_id: 0,
          upstream_model: '',
          role:
            editing.strategy === 'failover' &&
            (editing.targets ?? []).length > 0
              ? 'backup'
              : 'primary',
          weight: 1,
          sort_order: (editing.targets?.length ?? 0) + 1,
          enabled: true,
        },
      ],
    })
  }

  const changeRole = (index: number, role: 'primary' | 'backup') => {
    if (!editing) return
    const targets = [...(editing.targets ?? [])]
    if (role === 'primary' && editing.strategy === 'failover') {
      targets.forEach((target, i) => {
        targets[i] = { ...target, role: i === index ? 'primary' : 'backup' }
      })
    } else if (targets[index]) {
      targets[index] = { ...targets[index], role }
    }
    setEditing({
      ...editing,
      targets:
        editing.strategy === 'failover'
          ? normalizeFailoverTargets(targets)
          : targets,
    })
  }

  const moveTarget = (from: number, to: number) => {
    if (!editing) return
    const targets = [...(editing.targets ?? [])]
    if (
      from === to ||
      from < 0 ||
      to < 0 ||
      from >= targets.length ||
      to >= targets.length
    ) {
      return
    }
    if (
      editing.strategy === 'failover' &&
      (targets[from].role !== 'backup' || targets[to].role !== 'backup')
    ) {
      return
    }
    const [moved] = targets.splice(from, 1)
    targets.splice(to, 0, moved)
    setEditing({
      ...editing,
      targets: targets.map((t, i) => ({ ...t, sort_order: i + 1 })),
    })
  }

  const updateTarget = (index: number, patch: Partial<ModelRouteTarget>) => {
    if (!editing) return
    const targets = [...(editing.targets ?? [])]
    targets[index] = { ...targets[index], ...patch }
    setEditing({ ...editing, targets })
  }

  const removeTarget = (index: number) => {
    if (!editing) return
    const targets = [...(editing.targets ?? [])]
    targets.splice(index, 1)
    setEditing({ ...editing, targets })
  }

  const isFailoverEditing = (editing?.strategy ?? 'balance') === 'failover'
  const dialogTargets = editing?.targets ?? []
  const dialogBackupSeq = new Map<number, number>()
  if (isFailoverEditing) {
    let seq = 0
    dialogTargets.forEach((t, index) => {
      if (t.role === 'backup') dialogBackupSeq.set(index, ++seq)
    })
  }

  return (
    <div
      className={
        embedded
          ? 'flex h-full min-h-0 flex-col gap-4 overflow-y-auto'
          : 'mx-auto flex w-full max-w-6xl flex-col gap-5 p-6'
      }
    >
      <div className='flex items-start justify-between gap-4'>
        {!embedded && (
          <div>
            <h1 className='flex items-center gap-2 text-xl font-semibold'>
              <RouteIcon className='size-5' /> 模型路由
            </h1>
            <p className='text-muted-foreground mt-1 text-sm'>
              一个对外模型名，挂多个后端，按策略分流。客户端只认模型名，不关心后面是谁。
            </p>
          </div>
        )}
        {embedded && (
          <p className='text-muted-foreground text-sm'>
            给一个全新的模型名挂多个后端（同一渠道的多个模型也行），再选一个分流策略。
          </p>
        )}
        <Button
          onClick={() =>
            setEditing({
              ...emptyRoute(),
              targets: [
                {
                  channel_id: 0,
                  upstream_model: '',
                  role: 'primary',
                  weight: 1,
                  sort_order: 1,
                  enabled: true,
                },
              ],
            })
          }
        >
          <Plus className='mr-1 size-4' /> 新建模型
        </Button>
      </div>

      <div className='grid grid-cols-3 gap-3'>
        {[
          { label: '路由模型', value: stats.total },
          { label: '启用中', value: stats.enabled },
          { label: '后端总数', value: stats.backends },
        ].map((item) => (
          <div key={item.label} className='rounded-lg border p-4'>
            <div className='text-muted-foreground text-xs'>{item.label}</div>
            <div className='mt-1 text-2xl font-semibold tabular-nums'>
              {item.value}
            </div>
          </div>
        ))}
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value='routes'>路由（{routes.length}）</TabsTrigger>
          <TabsTrigger value='logs'>触发日志</TabsTrigger>
        </TabsList>

        <TabsContent value='routes' className='mt-4 space-y-3'>
          {loading ? (
            <div className='text-muted-foreground flex items-center gap-2 py-10 text-sm'>
              <Loader2 className='size-4 animate-spin' /> 加载中…
            </div>
          ) : routes.length === 0 ? (
            <div className='text-muted-foreground rounded-lg border border-dashed py-16 text-center text-sm'>
              还没有模型路由。点右上角「新建模型」，给一个模型名挂几个后端。
            </div>
          ) : (
            routes.map((r) => {
              const meta =
                STRATEGY_META[r.strategy as VisibleStrategy] ??
                STRATEGY_META.balance
              return (
                <div key={r.id} className='rounded-lg border p-4'>
                  <div className='flex flex-wrap items-center justify-between gap-3'>
                    <div className='flex items-center gap-2'>
                      <Zap className='size-4' />
                      <span className='font-medium'>{r.name}</span>
                      <span className='text-muted-foreground font-mono text-[11px]'>
                        #{r.id}
                      </span>
                      <Badge variant='secondary'>{meta.label}</Badge>
                      {r.strategy === 'failover' && (
                        <span className='text-muted-foreground text-[11px]'>
                          失败 {r.fail_threshold || 3} 次 → 冷却{' '}
                          {r.cooldown_seconds || 60}s
                        </span>
                      )}
                      {!r.enabled && <Badge variant='outline'>已停用</Badge>}
                      {(r.groups ?? []).map((group) => (
                        <Badge
                          key={group}
                          variant='outline'
                          className='h-4 px-1.5 text-[10px] font-normal'
                        >
                          分组 {group}
                        </Badge>
                      ))}
                      <button
                        type='button'
                        onClick={() => setTab('logs')}
                        className='text-primary inline-flex items-center gap-1 text-xs underline-offset-2 hover:underline'
                      >
                        触发记录
                      </button>
                    </div>
                    <div className='flex items-center gap-2'>
                      <Switch
                        checked={r.enabled}
                        onCheckedChange={async (v) => {
                          await toggleModelRoute(r.id, v)
                          void load()
                        }}
                      />
                      <Button
                        size='icon'
                        variant='ghost'
                        onClick={() =>
                          setEditing({
                            ...r,
                            strategy:
                              r.strategy === 'failover' ? 'failover' : 'balance',
                            fail_threshold: r.fail_threshold || 3,
                            cooldown_seconds: r.cooldown_seconds || 60,
                            targets:
                              r.strategy === 'failover'
                                ? normalizeFailoverTargets(r.targets)
                                : r.targets,
                          })
                        }
                      >
                        <Pencil className='size-4' />
                      </Button>
                      <Button
                        size='icon'
                        variant='ghost'
                        onClick={async () => {
                          if (!confirm(`删除路由 ${r.name}？`)) return
                          await deleteModelRoute(r.id)
                          void load()
                        }}
                      >
                        <Trash2 className='size-4' />
                      </Button>
                    </div>
                  </div>
                  <div className='mt-3 flex flex-wrap gap-2'>
                    {(() => {
                      const sorted = [...(r.targets ?? [])].sort((a, b) => {
                        if (r.strategy === 'failover') {
                          const roleDiff =
                            (a.role === 'backup' ? 1 : 0) -
                            (b.role === 'backup' ? 1 : 0)
                          if (roleDiff !== 0) return roleDiff
                        }
                        return (a.sort_order ?? 0) - (b.sort_order ?? 0)
                      })
                      let backupSeq = 0
                      return sorted.map((t) => {
                        const channelName =
                          t.channel_name || `渠道 ${t.channel_id}`
                        const option = (
                          channelModels.get(t.channel_id) ?? []
                        ).find((item) => item.value === t.upstream_model)
                        const custom =
                          (option?.custom ?? t.upstream_model) || '-'
                        const real = option?.real ?? t.upstream_model
                        const modelLabel =
                          real && real !== custom
                            ? `${custom}（真实：${real}）`
                            : custom
                        const isBackup = t.role === 'backup'
                        const backupNo = isBackup ? ++backupSeq : 0
                        return (
                          <span
                            key={`${t.id ?? ''}-${t.channel_id}-${t.upstream_model}`}
                            className={
                              'bg-muted/50 inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs'
                            }
                          >
                            {r.strategy === 'failover' && (
                              <Badge
                                variant={isBackup ? 'outline' : 'secondary'}
                                className='h-4 px-1 text-[10px]'
                              >
                                {isBackup ? `备用 ${backupNo}` : '主用'}
                              </Badge>
                            )}
                            <span>{channelName}</span>
                            <span className='text-muted-foreground'>/</span>
                            <span className='font-mono'>{modelLabel}</span>
                            {r.strategy === 'balance' && (
                              <span className='text-muted-foreground'>
                                · 比例 {t.weight}
                              </span>
                            )}
                          </span>
                        )
                      })
                    })()}
                  </div>
                </div>
              )
            })
          )}
        </TabsContent>

        <TabsContent value='logs' className='mt-4'>
          <RouteTriggerLog />
        </TabsContent>
      </Tabs>

      <Dialog open={Boolean(editing)} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className='max-h-[85vh] w-[92vw] overflow-y-auto sm:max-w-4xl'>
          <DialogHeader>
            <DialogTitle>
              {editing?.id ? '编辑模型路由' : '新建模型路由'}
            </DialogTitle>
          </DialogHeader>

          <div className='space-y-5'>
            <div>
              <Label className='text-xs'>对外模型名 <Hint text={HINTS.name} /></Label>
              <Input
                value={editing?.name ?? ''}
                placeholder='客户端会调用的模型名，如 deepseek-v4.1-flash'
                onChange={(e) =>
                  setEditing({ ...(editing ?? {}), name: e.target.value })
                }
              />
            </div>

            <div>
              <Label className='text-xs'>策略 <Hint text={HINTS.strategy} /></Label>
              <p className='text-muted-foreground mt-1 text-[11px]'>
                同一个密钥会自动固定在同一个后端，避免上游缓存失效；只有策略决定「怎么分、坏了怎么办」。
              </p>
              <div className='mt-2 grid gap-2 sm:grid-cols-2'>
                {(Object.keys(STRATEGY_META) as VisibleStrategy[]).map((key) => {
                  const meta = STRATEGY_META[key]
                  const active = (editing?.strategy ?? 'balance') === key
                  return (
                    <button
                      key={key}
                      type='button'
                      onClick={() =>
                        setEditing({
                          ...(editing ?? {}),
                          strategy: key,
                          targets:
                            key === 'failover'
                              ? normalizeFailoverTargets(
                                  (editing?.targets ?? []).map((t, i) => ({
                                    ...t,
                                    role: i === 0 ? 'primary' : 'backup',
                                  }))
                                )
                              : editing?.targets,
                        })
                      }
                      className={`rounded-lg border p-3 text-left text-xs transition ${
                        active
                          ? 'border-primary bg-primary/5'
                          : 'hover:border-muted-foreground/30'
                      }`}
                    >
                      <div className='flex items-center gap-1.5 text-sm font-medium'>
                        <meta.icon className='size-4' /> {meta.label}
                      </div>
                      <div className='text-muted-foreground mt-1 leading-relaxed'>
                        {meta.hint}
                        <Hint
                          text={key === 'balance' ? HINTS.balance : HINTS.failover}
                        />
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>

            <div>
              <Label className='text-xs'>分组设置 <Hint text={HINTS.groups} /></Label>
              <p className='text-muted-foreground mt-1 text-[11px]'>
                选择这个路由添加到哪些分组；只有启用的后端渠道覆盖的分组可选。不选则默认添加到所有后端渠道所在分组。
              </p>
              <div className='mt-2 flex flex-wrap gap-2'>
                {groupChoices.map((group) => {
                  const covered = coveredGroups.includes(group)
                  const selected = (editing?.groups ?? []).includes(group)
                  return (
                    <button
                      key={group}
                      type='button'
                      disabled={!covered && !selected}
                      title={
                        selected
                          ? `点击取消分组 ${group}`
                          : covered
                            ? `点击添加分组 ${group}`
                            : '当前没有启用的后端渠道属于该分组'
                      }
                      onClick={() => {
                        if (!covered && !selected) return
                        const current = editing?.groups ?? []
                        const next = selected
                          ? current.filter((g) => g !== group)
                          : [...current, group]
                        setEditing({ ...(editing ?? {}), groups: next })
                      }}
                      className={`rounded-md border px-2.5 py-1 text-xs transition ${
                        selected
                          ? 'border-primary bg-primary/10 text-primary font-medium'
                          : covered
                            ? 'hover:border-primary/60'
                            : 'text-muted-foreground cursor-not-allowed border-dashed opacity-50'
                      }`}
                    >
                      {group}
                      {!covered && <span className='ml-1 text-[10px]'>无可用后端</span>}
                    </button>
                  )
                })}
                {groupChoices.length === 0 && (
                  <span className='text-muted-foreground text-xs'>暂无可用分组</span>
                )}
              </div>
              {(editing?.groups ?? []).length === 0 && (
                <p className='text-muted-foreground mt-1.5 text-[11px]'>
                  未显式选择，保存时默认添加到：
                  {coveredGroups.length > 0
                    ? coveredGroups.join('、')
                    : '（请先选择至少一个启用的后端）'}
                </p>
              )}
            </div>

            {isFailoverEditing && (
              <div className='grid gap-3 rounded-lg border p-3 sm:grid-cols-2'>
                <div>
                  <Label className='text-xs'>
                    失败阈值 <Hint text={HINTS.failThreshold} />
                  </Label>
                  <div className='mt-1 flex items-center gap-2'>
                    <Input
                      type='number'
                      min={1}
                      max={100}
                      value={editing?.fail_threshold ?? 3}
                      onChange={(e) =>
                        setEditing({
                          ...(editing ?? {}),
                          fail_threshold: Number(e.target.value),
                        })
                      }
                      className='h-9 w-24'
                    />
                    <span className='text-muted-foreground text-xs'>次</span>
                  </div>
                </div>
                <div>
                  <Label className='text-xs'>
                    冷却时长 <Hint text={HINTS.cooldown} />
                  </Label>
                  <div className='mt-1 flex items-center gap-2'>
                    <Input
                      type='number'
                      min={1}
                      max={86400}
                      value={editing?.cooldown_seconds ?? 60}
                      onChange={(e) =>
                        setEditing({
                          ...(editing ?? {}),
                          cooldown_seconds: Number(e.target.value),
                        })
                      }
                      className='h-9 w-24'
                    />
                    <span className='text-muted-foreground text-xs'>秒</span>
                  </div>
                </div>
                <p className='text-muted-foreground text-[11px] leading-relaxed sm:col-span-2'>
                  冷却结束后失败阈值自动变为 1 次：下一个请求会试探该后端，如果还是失败就立即再次进入冷却；如果主用恢复成功，则恢复正常阈值规则。
                </p>
              </div>
            )}

            <div className='space-y-2'>
              <div className='flex items-center justify-between'>
                <Label className='text-xs'>后端</Label>
                <Button size='sm' variant='outline' onClick={addTarget}>
                  <Plus className='mr-1 size-3.5' /> 添加后端
                </Button>
              </div>

              {isFailoverEditing && dialogBackupSeq.size > 0 && (
                <div className='bg-muted/40 text-muted-foreground rounded-md border px-3 py-2 text-xs leading-5'>
                  主备按顺序回退：主用失败 → 备用 1
                  {dialogBackupSeq.size > 1
                    ? ` → 备用 2 → … → 备用 ${dialogBackupSeq.size}`
                    : ''}
                  。拖拽备用行左侧手柄可调整顺序，顺序越靠前越先被尝试。
                </div>
              )}

              {dialogTargets.map((t, index) => (
                <div
                  key={index}
                  className={
                    'rounded-lg border p-3 transition-colors ' +
                    (isFailoverEditing &&
                    dragIndex !== null &&
                    dragOverIndex === index
                      ? 'border-primary bg-primary/5'
                      : '')
                  }
                  onDragOver={(e) => {
                    if (
                      isFailoverEditing &&
                      dragIndex !== null &&
                      t.role === 'backup'
                    ) {
                      e.preventDefault()
                      setDragOverIndex(index)
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    if (
                      isFailoverEditing &&
                      dragIndex !== null &&
                      t.role === 'backup'
                    ) {
                      moveTarget(dragIndex, index)
                    }
                    setDragIndex(null)
                    setDragOverIndex(null)
                  }}
                >
                  {isFailoverEditing && (
                    <div className='mb-2 flex items-center gap-2'>
                      {t.role === 'backup' ? (
                        <span
                          draggable
                          onDragStart={(e) => {
                            setDragIndex(index)
                            e.dataTransfer.effectAllowed = 'move'
                            e.dataTransfer.setData('text/plain', String(index))
                          }}
                          onDragEnd={() => {
                            setDragIndex(null)
                            setDragOverIndex(null)
                          }}
                          className='text-muted-foreground hover:text-foreground cursor-grab active:cursor-grabbing'
                          title='拖拽调整备用顺序'
                        >
                          <GripVertical className='size-4' />
                        </span>
                      ) : (
                        <span className='size-4' />
                      )}
                      <Badge
                        variant={t.role === 'backup' ? 'outline' : 'secondary'}
                        className='h-5 px-1.5 text-[10px]'
                      >
                        {t.role === 'backup'
                          ? `备用 ${dialogBackupSeq.get(index) ?? ''}`
                          : '主用'}
                      </Badge>
                      <span className='text-muted-foreground text-[11px]'>
                        {t.role === 'backup'
                          ? `第 ${dialogBackupSeq.get(index) ?? ''} 顺位备用${dialogBackupSeq.get(index) === 1 ? '（主用失败后先切到这里）' : '按拖拽顺序依次兜底'}`
                          : '最高优先（主用失败后才切换备用）'}
                      </span>
                    </div>
                  )}
                  <div className='grid gap-3 sm:grid-cols-[minmax(180px,1fr)_minmax(220px,1.4fr)_110px_auto_auto] sm:items-end'>
                    <div>
                      <Label className='text-[11px]'>渠道 <Hint text={HINTS.channel} /></Label>
                      <select
                        className='border-input bg-background mt-1 h-9 w-full rounded-md border px-2 text-sm'
                        value={t.channel_id}
                        onChange={(e) => {
                          const id = Number(e.target.value)
                          const options = channelModels.get(id) ?? []
                          updateTarget(index, {
                            channel_id: id,
                            upstream_model:
                              t.upstream_model || options[0]?.value || '',
                          })
                        }}
                      >
                        <option value={0}>选择渠道</option>
                        {channels.map((c) => (
                          <option
                            key={(c as { id: number }).id}
                            value={(c as { id: number }).id}
                          >
                            {(c as { name: string }).name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <Label className='text-[11px]'>上游模型 <Hint text={HINTS.upstream} /></Label>
                      {(channelModels.get(t.channel_id) ?? []).length > 0 ? (
                        <select
                          className='border-input bg-background mt-1 h-9 w-full rounded-md border px-2 text-sm'
                          value={t.upstream_model}
                          onChange={(e) =>
                            updateTarget(index, {
                              upstream_model: e.target.value,
                            })
                          }
                        >
                          <option value=''>选择该渠道上的模型</option>
                          {(channelModels.get(t.channel_id) ?? []).map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <Input
                          className='mt-1 h-9'
                          value={t.upstream_model}
                          placeholder='该渠道上的真实模型名'
                          onChange={(e) =>
                            updateTarget(index, {
                              upstream_model: e.target.value,
                            })
                          }
                        />
                      )}
                    </div>
                    <div>
                      <Label className='text-[11px]'>
                        {(editing?.strategy ?? 'balance') === 'balance' ? (
                          <>
                            比例{' '}
                            <Hint text={HINTS.weight} />
                          </>
                        ) : (
                          <>
                            角色 <Hint text={HINTS.role} />
                          </>
                        )}
                      </Label>
                      {(editing?.strategy ?? 'balance') === 'balance' ? (
                        <Input
                          className='mt-1 h-9 w-20'
                          type='number'
                          min={1}
                          value={t.weight}
                          onChange={(e) =>
                            updateTarget(index, {
                              weight: Number(e.target.value),
                            })
                          }
                        />
                      ) : (
                        <select
                          className='border-input bg-background mt-1 h-9 rounded-md border px-2 text-sm'
                          value={t.role}
                          onChange={(e) =>
                            changeRole(
                              index,
                              e.target.value as 'primary' | 'backup'
                            )
                          }
                        >
                          <option value='primary'>主用</option>
                          <option value='backup'>备用</option>
                        </select>
                      )}
                    </div>
                    <div className='flex items-center gap-1 pb-1.5'>
                      <Switch
                        checked={t.enabled}
                        onCheckedChange={(v) =>
                          updateTarget(index, { enabled: v })
                        }
                      />
                    </div>
                    <Button
                      size='icon'
                      variant='ghost'
                      onClick={() => removeTarget(index)}
                    >
                      <Trash2 className='size-4' />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <DialogFooter>
            <Button variant='outline' onClick={() => setEditing(null)}>
              取消
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving && <Loader2 className='mr-1 size-4 animate-spin' />} 保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
