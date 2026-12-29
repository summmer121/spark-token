import { useNavigate } from '@tanstack/react-router'
import { confirmDialog } from '@/components/confirm-dialog-service'
import { useEffect, useMemo, useState } from 'react'
import {
  Check,
  FolderOpen,
  Layers,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

import { api } from '@/lib/api'
import { fetchModelRoutes, saveModelRoute, type ModelRoute } from '@/features/model-routes/api'

import {
  deleteModelGroup,
  fetchModelGroups,
  saveModelGroup,
  type ChannelModelInfo,
  type ModelGroup,
} from './api'

function emptyGroup(): ModelGroup {
  return {
    id: 0,
    name: '',
    description: '',
    models: [],
    sort_order: 0,
    created_at: 0,
    updated_at: 0,
  }
}

export function ModelGroupsPanel({ embedded = false }: { embedded?: boolean }) {
  const navigate = useNavigate()
  const [groups, setGroups] = useState<ModelGroup[]>([])
  const [candidates, setCandidates] = useState<string[]>([])
  const [channels, setChannels] = useState<ChannelModelInfo[]>([])
  const [groupNames, setGroupNames] = useState<string[]>([])
  const [routes, setRoutes] = useState<ModelRoute[]>([])
  const [loading, setLoading] = useState(false)
  const [editing, setEditing] = useState<ModelGroup | null>(null)
  const [saving, setSaving] = useState(false)
  const [manualModel, setManualModel] = useState('')
  const [search, setSearch] = useState('')
  const [renamingIndex, setRenamingIndex] = useState<number | null>(null)
  const [renamingValue, setRenamingValue] = useState('')
  const [selectedRouteIds, setSelectedRouteIds] = useState<Set<number>>(
    () => new Set()
  )

  const load = async (selectId?: number) => {
    setLoading(true)
    try {
      const [data, modelRoutes] = await Promise.all([
        fetchModelGroups(),
        fetchModelRoutes().catch(() => [] as ModelRoute[]),
      ])
      setGroups(data.groups)
      setCandidates(data.models)
      setChannels(data.channels)
      setGroupNames(data.groupNames)
      setRoutes(modelRoutes)
      setEditing((current) => {
        const targetId = selectId ?? current?.id ?? 0
        const found = data.groups.find((g) => g.id === targetId)
        if (found) return { ...found, models: [...found.models] }
        if (current && current.id === 0) return current
        const first = data.groups[0]
        return first ? { ...first, models: [...first.models] } : emptyGroup()
      })
    } catch {
      toast.error('加载分组失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const groupName = (editing?.name ?? '').trim()
    if (!editing?.id || !groupName) {
      setSelectedRouteIds(new Set())
      return
    }
    setSelectedRouteIds(
      new Set(
        routes
          .filter((route) => (route.groups ?? []).includes(groupName))
          .map((route) => route.id)
      )
    )
    // 仅在切换分组或路由数据刷新时同步；编辑分组名时不要重置勾选。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing?.id, routes])

  const selectedSet = useMemo(
    () => new Set(editing?.models ?? []),
    [editing]
  )

  const routesByModel = useMemo(() => {
    const map = new Map<string, ModelRoute[]>()
    const add = (modelName: string, route: ModelRoute) => {
      const key = modelName.trim()
      if (!key) return
      const existing = map.get(key) ?? []
      if (!existing.some((item) => item.id === route.id)) {
        existing.push(route)
        map.set(key, existing)
      }
    }
    routes.forEach((route) => {
      add(route.name, route)
      ;(route.targets ?? []).forEach((target) => add(target.upstream_model, route))
    })
    return map
  }, [routes])

  const focusModelsRouteTitle = (model: string): string => {
    const matched = routesByModel.get(model) ?? []
    if (matched.length === 0) return model
    const details = matched
      .map((route) => {
        const groups = route.groups?.length
          ? `分组：${route.groups.join('、')}`
          : '未设置分组（跟随渠道）'
        return `模型路由 #${route.id}（${route.name}）· ${groups}`
      })
      .join('；')
    return `${model} · ${details}`
  }

  const routeBadges = (model: string, active = false) => {
    const matched = routesByModel.get(model) ?? []
    if (matched.length === 0) return null
    return matched.map((route) => {
      const groups = route.groups?.length
        ? `分组：${route.groups.join('、')}`
        : '未设置分组（跟随渠道）'
      return (
        <span
          key={`${model}-route-${route.id}`}
          title={`模型路由 #${route.id}（${route.name}）· ${groups}`}
          className={`shrink-0 rounded px-1 py-px font-mono text-[10px] tabular-nums ${
            active
              ? 'bg-primary-foreground/15 text-primary-foreground'
              : 'bg-muted text-muted-foreground'
          }`}
        >
          #{route.id}
        </span>
      )
    })
  }

  const allGroupNames = useMemo(() => {
    const names: string[] = []
    groupNames.forEach((n) => {
      if (!names.includes(n)) names.push(n)
    })
    groups.forEach((g) => {
      if (!names.includes(g.name)) names.push(g.name)
    })
    return names
  }, [groupNames, groups])

  const channelModelSet = useMemo(() => {
    const set = new Set<string>()
    channels.forEach((ch) => ch.models.forEach((m) => set.add(m)))
    return set
  }, [channels])

  const orphanModels = useMemo(
    () => candidates.filter((m) => !channelModelSet.has(m)),
    [candidates, channelModelSet]
  )

  const keyword = search.trim().toLowerCase()
  const matchKeyword = (model: string) =>
    !keyword || model.toLowerCase().includes(keyword)

  const setModels = (next: string[]) => {
    setEditing((prev) => (prev ? { ...prev, models: next } : prev))
  }

  const toggleModel = (model: string) => {
    if (!editing) return
    if (editing.models.includes(model)) {
      setModels(editing.models.filter((m) => m !== model))
    } else {
      setModels([...editing.models, model])
    }
  }

  const toggleChannel = (models: string[], allSelected: boolean) => {
    if (!editing) return
    const current = editing.models
    if (allSelected) {
      setModels(current.filter((m) => !models.includes(m)))
    } else {
      const merged = [...current]
      models.forEach((m) => {
        if (!merged.includes(m)) merged.push(m)
      })
      setModels(merged)
    }
  }

  const addManualModels = () => {
    if (!editing) return
    const parts = manualModel
      .split(/[,，\n]/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (parts.length === 0) return
    const merged = [...editing.models]
    parts.forEach((m) => {
      if (!merged.includes(m)) merged.push(m)
    })
    setModels(merged)
    setManualModel('')
  }

  const startRename = (index: number, value: string) => {
    setRenamingIndex(index)
    setRenamingValue(value)
  }

  const commitRename = () => {
    if (!editing || renamingIndex === null) return
    const next = [...editing.models]
    const value = renamingValue.trim()
    if (value) next[renamingIndex] = value
    setModels(next)
    setRenamingIndex(null)
    setRenamingValue('')
  }

  const removeModelAt = (index: number) => {
    if (!editing) return
    setModels(editing.models.filter((_, i) => i !== index))
    if (renamingIndex === index) {
      setRenamingIndex(null)
      setRenamingValue('')
    }
  }

  const handleNew = () => {
    setRenamingIndex(null)
    setEditing(emptyGroup())
  }

  const handleSelect = (group: ModelGroup) => {
    setRenamingIndex(null)
    setEditing({ ...group, models: [...group.models] })
  }

  const toggleRoute = (route: ModelRoute) => {
    setSelectedRouteIds((prev) => {
      const next = new Set(prev)
      if (next.has(route.id)) next.delete(route.id)
      else next.add(route.id)
      return next
    })
  }

  const handleSave = async (goNext = false) => {
    if (!editing) return
    if (!editing.name.trim()) {
      toast.error('请填写分组名称')
      return
    }
    const cleaned = editing.models.map((m) => m.trim()).filter(Boolean)
    setSaving(true)
    try {
      const name = editing.name.trim()
      const originalGroup = groups.find((g) => g.id === editing.id)
      const previousName = originalGroup?.name
      if (!groupNames.includes(name)) {
        try {
          await api.post('/api/group/create', { name })
        } catch {
          // 已存在或名称不合法时由后续保存报错
        }
      }
      const res = await saveModelGroup({ ...editing, name, models: cleaned })
      if (!res.success) {
        toast.error(res.message ?? '保存失败')
        return
      }

      const routeErrors: string[] = []
      for (const route of routes) {
        const currentGroups = route.groups ?? []
        const nextGroups = new Set(currentGroups)
        if (previousName && previousName !== name) {
          nextGroups.delete(previousName)
        }
        if (selectedRouteIds.has(route.id)) nextGroups.add(name)
        else nextGroups.delete(name)
        const desired = [...nextGroups]
        const unchanged =
          desired.length === currentGroups.length &&
          desired.every((group) => currentGroups.includes(group))
        if (unchanged) continue
        const routeRes = await saveModelRoute({ ...route, groups: desired })
        if (!routeRes.success) {
          routeErrors.push(`#${route.id} ${route.name}: ${routeRes.message ?? '未知错误'}`)
        }
      }

      if (routeErrors.length > 0) {
        toast.error(`分组已保存，但更新模型路由失败：${routeErrors[0]}`)
      } else {
        toast.success('分组已保存')
      }
      await load(res.data?.id)
      if (goNext) {
        void navigate({ to: '/users' })
      }
    } catch {
      toast.error('保存失败')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (group: ModelGroup) => {
    const ok = await confirmDialog({
      title: '确认删除分组',
      desc: `确认删除分组「${group.name}」？`,
      confirmText: '删除',
      destructive: true,
    })
    if (!ok) return
    try {
      const res = await deleteModelGroup(group.id)
      if (!res.success) {
        toast.error(res.message ?? '删除失败')
        return
      }
      toast.success('分组已删除')
      if (editing?.id === group.id) setEditing(null)
      await load()
    } catch {
      toast.error('删除失败')
    }
  }

  const renderModelChips = (models: string[]) => {
    const visible = models.filter(matchKeyword)
    if (models.length === 0) {
      return (
        <div className='text-muted-foreground px-3 py-2 text-xs'>无模型</div>
      )
    }
    if (visible.length === 0) {
      return (
        <div className='text-muted-foreground px-3 py-2 text-xs'>
          没有匹配「{search}」的模型
        </div>
      )
    }
    return (
      <div className='flex flex-wrap gap-1.5 px-3 pb-3'>
        {visible.map((model) => {
          const active = selectedSet.has(model)
          return (
            <button
              key={model}
              type='button'
              onClick={() => toggleModel(model)}
              title={focusModelsRouteTitle(model)}
              className={`group/chip inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs transition-colors ${
                active
                  ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                  : 'border-border bg-muted/40 text-muted-foreground hover:border-primary/50 hover:text-foreground'
              }`}
            >
              {active && <Check className='size-3 shrink-0' />}
              <span className='max-w-56 truncate font-mono'>{model}</span>
              {routeBadges(model, active)}
            </button>
          )
        })}
      </div>
    )
  }

  const sortedChannels = useMemo(
    () =>
      [...channels].sort((a, b) =>
        (a.name || `#${a.id}`).localeCompare(b.name || `#${b.id}`)
      ),
    [channels]
  )

  return (
    <div
      className={
        embedded
          ? 'flex h-full min-h-0 flex-col gap-3'
          : 'mx-auto flex w-full max-w-7xl flex-col gap-4 p-6'
      }
    >
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div className='min-w-0'>
          <p className='text-muted-foreground text-sm'>
            每个分组是一份「可见模型清单」：勾选模型保存后，在用户管理里把分组分配给人，该用户即可调用分组内的模型。
          </p>
        </div>
        <Button size='sm' onClick={handleNew}>
          <Plus className='mr-1 size-4' /> 新建分组
        </Button>
      </div>

      <div className='flex min-h-0 flex-1 flex-col gap-4 lg:flex-row'>
        {/* 现有分组列表 */}
        <aside className='lg:w-64 lg:shrink-0'>
          <div className='bg-card flex h-full min-h-0 flex-col overflow-hidden rounded-xl border shadow-xs'>
            <div className='bg-muted/30 flex items-center gap-2 border-b px-3 py-2.5'>
              <Layers className='text-primary size-4' />
              <span className='text-sm font-semibold'>现有分组</span>
              <Badge variant='secondary' className='ml-auto'>
                {allGroupNames.length}
              </Badge>
            </div>
            <div className='min-h-0 flex-1 overflow-y-auto p-1.5'>
              {allGroupNames.length === 0 ? (
                <div className='text-muted-foreground p-4 text-center text-xs'>
                  {loading ? '加载中…' : '暂无分组'}
                </div>
              ) : (
                <div className='flex flex-col gap-0.5'>
                  {allGroupNames.map((name) => {
                    const modelGroup = groups.find((g) => g.name === name)
                    const active =
                      editing?.name === name && editing?.id === (modelGroup?.id ?? 0)
                    return (
                      <div
                        key={name}
                        role='button'
                        tabIndex={0}
                        onClick={() => {
                          if (modelGroup) {
                            handleSelect(modelGroup)
                          } else {
                            setEditing({ ...emptyGroup(), name })
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            if (modelGroup) handleSelect(modelGroup)
                            else setEditing({ ...emptyGroup(), name })
                          }
                        }}
                        className={`group/item flex cursor-pointer items-start justify-between gap-1 rounded-lg border px-2.5 py-2 transition-colors ${
                          active
                            ? 'border-primary/50 bg-primary/10'
                            : 'hover:bg-accent/60 border-transparent'
                        }`}
                      >
                        <div className='min-w-0 flex-1'>
                          <div className='flex items-center gap-1.5'>
                            <span
                              className={`truncate text-sm font-medium ${
                                active ? 'text-primary' : ''
                              }`}
                            >
                              {name}
                            </span>
                            <span className='text-muted-foreground bg-muted rounded-full px-1.5 text-[11px] tabular-nums'>
                              {modelGroup?.models.length ?? 0}
                            </span>
                          </div>
                          {modelGroup?.description ? (
                            <p className='text-muted-foreground mt-0.5 truncate text-xs'>
                              {modelGroup.description}
                            </p>
                          ) : !modelGroup ? (
                            <p className='text-muted-foreground mt-0.5 text-xs'>
                              未配置模型
                            </p>
                          ) : null}
                        </div>
                        {modelGroup && (
                          <Button
                            variant='ghost'
                            size='icon'
                            className='text-muted-foreground hover:text-destructive size-6 shrink-0 opacity-0 group-hover/item:opacity-100'
                            title='删除分组'
                            onClick={(e) => {
                              e.stopPropagation()
                              void handleDelete(modelGroup)
                            }}
                          >
                            <Trash2 className='size-3.5' />
                          </Button>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </aside>

        {/* 右侧编辑区 */}
        <section className='bg-card flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border shadow-xs'>
          {!editing ? (
            <div className='text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 p-10 text-sm'>
              <FolderOpen className='size-8 opacity-50' />
              选择左侧分组开始编辑，或点击「新建分组」
            </div>
          ) : (
            <>
              <div className='bg-muted/30 flex flex-wrap items-end gap-3 border-b p-4'>
                <div className='flex min-w-40 flex-1 flex-col gap-1'>
                  <Label className='text-xs'>分组名称</Label>
                  <Input
                    value={editing.name}
                    onChange={(e) =>
                      setEditing({ ...editing, name: e.target.value })
                    }
                    placeholder='如 default / vip'
                    className='bg-background h-8'
                  />
                </div>
                <div className='flex min-w-48 flex-[2] flex-col gap-1'>
                  <Label className='text-xs'>描述（选填）</Label>
                  <Input
                    value={editing.description}
                    onChange={(e) =>
                      setEditing({ ...editing, description: e.target.value })
                    }
                    placeholder='这个分组给谁用、包含哪些模型'
                    className='bg-background h-8'
                  />
                </div>
                <Badge variant='outline' className='h-8 gap-1 px-2.5 text-xs'>
                  已选 <b className='text-primary'>{editing.models.length}</b> 个模型
                </Badge>
              </div>

              <div className='min-h-0 flex-1 space-y-5 overflow-y-auto p-4'>
                {/* 已选模型 */}
                <div className='space-y-2'>
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <div className='flex items-center gap-2'>
                      <span className='text-sm font-semibold'>已选模型</span>
                      <span className='text-muted-foreground text-xs'>
                        双击模型可改名，点 × 移除；#数字 为模型路由 ID
                      </span>
                    </div>
                    {editing.models.length > 0 && (
                      <Button
                        variant='ghost'
                        size='sm'
                        className='text-muted-foreground h-7 text-xs'
                        onClick={() => setModels([])}
                      >
                        全部清空
                      </Button>
                    )}
                  </div>
                  <div className='flex gap-2'>
                    <Input
                      value={manualModel}
                      onChange={(e) => setManualModel(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          addManualModels()
                        }
                      }}
                      placeholder='手动添加模型名，多个用逗号分隔'
                      className='h-8'
                    />
                    <Button
                      variant='outline'
                      size='sm'
                      className='h-8'
                      onClick={addManualModels}
                    >
                      添加
                    </Button>
                  </div>
                  <div className='bg-muted/20 min-h-16 rounded-lg border border-dashed p-2.5'>
                    {editing.models.length === 0 ? (
                      <div className='text-muted-foreground py-2 text-center text-xs'>
                        还没有模型，可在下方按渠道勾选，或在上方手动添加
                      </div>
                    ) : (
                      <div className='flex flex-wrap gap-1.5'>
                        {editing.models.map((model, index) =>
                          renamingIndex === index ? (
                            <Input
                              // eslint-disable-next-line react/no-array-index-key
                              key={`rename-${index}`}
                              autoFocus
                              value={renamingValue}
                              onChange={(e) => setRenamingValue(e.target.value)}
                              onBlur={commitRename}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault()
                                  commitRename()
                                }
                                if (e.key === 'Escape') {
                                  setRenamingIndex(null)
                                  setRenamingValue('')
                                }
                              }}
                              className='h-6 w-44 px-2 font-mono text-xs'
                            />
                          ) : (
                            <span
                              // eslint-disable-next-line react/no-array-index-key
                              key={`${model}-${index}`}
                              onDoubleClick={() => startRename(index, model)}
                              title={`${focusModelsRouteTitle(model)}（双击改名）`}
                              className='bg-background inline-flex max-w-full items-center gap-1 rounded-full border py-0.5 pr-1 pl-2.5 text-xs shadow-xs'
                            >
                              <span className='max-w-60 truncate font-mono'>
                                {model}
                              </span>
                              {routeBadges(model)}
                              <button
                                type='button'
                                aria-label={`移除 ${model}`}
                                className='text-muted-foreground hover:bg-destructive/10 hover:text-destructive rounded-full p-0.5'
                                onClick={() => removeModelAt(index)}
                              >
                                <X className='size-3' />
                              </button>
                            </span>
                          )
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* 按渠道勾选 */}
                <div className='space-y-2'>
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <div className='flex items-center gap-2'>
                      <span className='text-sm font-semibold'>按渠道添加模型</span>
                      <span className='text-muted-foreground text-xs'>
                        勾选渠道名可整组全选 / 取消
                      </span>
                    </div>
                    <div className='relative w-52'>
                      <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
                      <Input
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder='搜索模型…'
                        className='h-8 pl-8 text-xs'
                      />
                    </div>
                  </div>
                  <div className='grid gap-2.5 xl:grid-cols-2'>
                    {sortedChannels.length === 0 && (
                      <div className='text-muted-foreground rounded-lg border border-dashed p-4 text-center text-xs'>
                        {loading ? '加载中…' : '暂无渠道'}
                      </div>
                    )}
                    {sortedChannels.map((channel) => {
                      const unique = [...new Set(channel.models)]
                      const selectedCount = unique.filter((m) =>
                        selectedSet.has(m)
                      ).length
                      const allSelected =
                        unique.length > 0 && selectedCount === unique.length
                      return (
                        <div
                          key={channel.id}
                          className='bg-background overflow-hidden rounded-lg border shadow-xs'
                        >
                          <div className='bg-muted/30 flex items-center gap-2 border-b px-3 py-2'>
                            <Checkbox
                              checked={allSelected}
                              onCheckedChange={() =>
                                toggleChannel(unique, allSelected)
                              }
                            />
                            <span className='truncate text-sm font-medium'>
                              {channel.name || `渠道 #${channel.id}`}
                            </span>
                            {channel.status !== 1 && (
                              <Badge variant='outline' className='text-xs'>
                                已禁用
                              </Badge>
                            )}
                            <span
                              className={`ml-auto shrink-0 rounded-full px-2 py-0.5 text-[11px] tabular-nums ${
                                selectedCount > 0
                                  ? 'bg-primary/15 text-primary font-medium'
                                  : 'text-muted-foreground bg-muted'
                              }`}
                            >
                              {selectedCount}/{unique.length}
                            </span>
                          </div>
                          {renderModelChips(unique)}
                        </div>
                      )
                    })}
                    {orphanModels.length > 0 && (
                      <div className='bg-background overflow-hidden rounded-lg border border-dashed shadow-xs'>
                        <div className='bg-muted/30 flex items-center gap-2 border-b px-3 py-2'>
                          <span className='text-sm font-medium'>其他模型</span>
                          <span className='text-muted-foreground ml-auto text-[11px] tabular-nums'>
                            {orphanModels.filter((m) => selectedSet.has(m)).length}/
                            {orphanModels.length}
                          </span>
                        </div>
                        {renderModelChips(orphanModels)}
                      </div>
                    )}
                  </div>
                </div>

                {/* 模型路由 */}
                <div className='space-y-2'>
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <div className='flex items-center gap-2'>
                      <span className='text-sm font-semibold'>模型路由</span>
                      <span className='text-muted-foreground text-xs'>
                        勾选后保存分组时同步把路由加入/移出当前分组
                      </span>
                    </div>
                    <Badge variant='outline' className='h-7 px-2 text-xs'>
                      已选 {selectedRouteIds.size} / {routes.length}
                    </Badge>
                  </div>
                  <div className='grid gap-2.5 xl:grid-cols-2'>
                    {routes.length === 0 ? (
                      <div className='text-muted-foreground rounded-lg border border-dashed p-4 text-center text-xs xl:col-span-2'>
                        {loading ? '加载中…' : '暂无模型路由'}
                      </div>
                    ) : (
                      routes.map((route) => {
                        const checked = selectedRouteIds.has(route.id)
                        const routeGroups = route.groups ?? []
                        const targets = route.targets ?? []
                        return (
                          <div
                            key={route.id}
                            role='button'
                            tabIndex={0}
                            onClick={() => toggleRoute(route)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault()
                                toggleRoute(route)
                              }
                            }}
                            className={`rounded-lg border p-3 text-left transition-colors cursor-pointer ${
                              checked
                                ? 'border-primary bg-primary/5'
                                : 'bg-background hover:border-primary/40'
                            }`}
                          >
                            <div className='flex items-start gap-2.5'>
                              <div
                                className='pt-0.5'
                                onClick={(e) => e.stopPropagation()}
                              >
                                <Checkbox
                                  checked={checked}
                                  onCheckedChange={() => toggleRoute(route)}
                                  aria-label={`将模型路由 ${route.name} ${checked ? '移出' : '加入'}分组`}
                                />
                              </div>
                              <div className='min-w-0 flex-1 space-y-1.5'>
                                <div className='flex flex-wrap items-center gap-1.5'>
                                  <span className='truncate text-sm font-medium'>
                                    {route.name || `路由 #${route.id}`}
                                  </span>
                                  <span className='bg-muted text-muted-foreground rounded px-1 py-px font-mono text-[10px] tabular-nums'>
                                    #{route.id}
                                  </span>
                                  <Badge variant='secondary' className='text-[10px]'>
                                    {route.strategy === 'failover'
                                      ? '主备'
                                      : route.strategy === 'sticky'
                                        ? '会话保持'
                                        : '负载均衡'}
                                  </Badge>
                                  {!route.enabled && (
                                    <Badge variant='outline' className='text-[10px]'>
                                      已停用
                                    </Badge>
                                  )}
                                </div>
                                <div className='text-muted-foreground truncate font-mono text-[11px]'>
                                  {targets.length > 0
                                    ? targets
                                        .map(
                                          (target) =>
                                            `${target.channel_name || `#${target.channel_id}`} → ${target.upstream_model}`
                                        )
                                        .join(' · ')
                                    : '暂无后端'}
                                </div>
                                <div className='flex flex-wrap items-center gap-1 text-[11px]'>
                                  <span className='text-muted-foreground'>当前分组：</span>
                                  {routeGroups.length > 0 ? (
                                    routeGroups.map((group) => (
                                      <Badge key={group} variant='outline' className='text-[10px]'>
                                        {group}
                                      </Badge>
                                    ))
                                  ) : (
                                    <span className='text-muted-foreground'>跟随渠道</span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </div>
                        )
                      })
                    )}
                  </div>
                </div>
              </div>

              <div className='bg-muted/30 flex flex-shrink-0 flex-wrap items-center justify-end gap-2 border-t px-4 py-3'>
                {editing.id === 0 && (
                  <span className='text-muted-foreground mr-auto text-xs'>
                    新建分组：填写名称并选择模型后保存
                  </span>
                )}
                <Button
                  variant='outline'
                  size='sm'
                  onClick={() => {
                    const found = groups.find((g) => g.id === editing.id)
                    if (found) {
                      setRenamingIndex(null)
                      setEditing({ ...found, models: [...found.models] })
                    } else {
                      setEditing(emptyGroup())
                    }
                  }}
                  disabled={saving}
                >
                  重置
                </Button>
                <Button
                  size='sm'
                  variant='outline'
                  onClick={() => void handleSave()}
                  disabled={saving}
                >
                  {saving ? '保存中…' : '保存分组'}
                </Button>
                <Button
                  size='sm'
                  onClick={() => void handleSave(true)}
                  disabled={saving}
                >
                  {saving ? '保存中…' : '保存并去绑定用户'}
                </Button>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  )
}
