import { useEffect, useMemo, useState } from 'react'
import { FolderOpen, Plus, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ScrollArea } from '@/components/ui/scroll-area'

import { api } from '@/lib/api'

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
  const [groups, setGroups] = useState<ModelGroup[]>([])
  const [candidates, setCandidates] = useState<string[]>([])
  const [channels, setChannels] = useState<ChannelModelInfo[]>([])
  const [groupNames, setGroupNames] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [editing, setEditing] = useState<ModelGroup | null>(null)
  const [saving, setSaving] = useState(false)
  const [manualModel, setManualModel] = useState('')

  const load = async (selectId?: number) => {
    setLoading(true)
    try {
      const data = await fetchModelGroups()
      setGroups(data.groups)
      setCandidates(data.models)
      setChannels(data.channels)
      setGroupNames(data.groupNames)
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

  const selectedSet = useMemo(
    () => new Set(editing?.models ?? []),
    [editing]
  )

  // 现有分组 = 系统已登记的分组（GroupRatio）+ 分组管理里建过的分组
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

  const renameModel = (index: number, value: string) => {
    if (!editing) return
    const next = [...editing.models]
    next[index] = value
    setModels(next)
  }

  const removeModelAt = (index: number) => {
    if (!editing) return
    setModels(editing.models.filter((_, i) => i !== index))
  }

  const handleNew = () => {
    setEditing(emptyGroup())
  }

  const handleSelect = (group: ModelGroup) => {
    setEditing({ ...group, models: [...group.models] })
  }

  const handleSave = async () => {
    if (!editing) return
    if (!editing.name.trim()) {
      toast.error('请填写分组名称')
      return
    }
    const cleaned = editing.models.map((m) => m.trim()).filter(Boolean)
    setSaving(true)
    try {
      const name = editing.name.trim()
      if (!groupNames.includes(name)) {
        // 新分组同步登记到渠道/用户可选的分组配置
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
      toast.success('分组已保存')
      await load(res.data?.id)
    } catch {
      toast.error('保存失败')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (group: ModelGroup) => {
    if (!window.confirm(`确认删除分组「${group.name}」？`)) return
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

  const renderModelChips = (models: string[]) => (
    <div className='flex flex-wrap gap-1 p-2'>
      {models.length === 0 ? (
        <span className='text-muted-foreground text-xs'>无模型</span>
      ) : (
        models.map((model) => {
          const active = selectedSet.has(model)
          return (
            <button
              key={model}
              type='button'
              onClick={() => toggleModel(model)}
              title={model}
              className={`max-w-full truncate rounded-md border px-2 py-0.5 text-xs transition ${
                active
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              {model}
            </button>
          )
        })
      )}
    </div>
  )

  return (
    <div
      className={
        embedded
          ? 'flex h-full min-h-0 flex-col gap-4'
          : 'mx-auto flex w-full max-w-6xl flex-col gap-5 p-6'
      }
    >
      <div className='flex items-start justify-between gap-4'>
        <div>
          {!embedded && (
            <h1 className='flex items-center gap-2 text-xl font-semibold'>
              <FolderOpen className='size-5' /> 分组管理
            </h1>
          )}
          <p className='text-muted-foreground mt-1 text-sm'>
            分组声明自己包含哪些模型：左侧是现有分组，右侧增删改模型（可按渠道全选加入）。
          </p>
        </div>
        <Button size='sm' onClick={handleNew}>
          <Plus className='mr-1 size-4' /> 新建分组
        </Button>
      </div>

      <div className='flex min-h-0 flex-1 flex-col gap-4 md:flex-row'>
        {/* 现有分组 */}
        <aside className='md:w-56 md:shrink-0'>
          <div className='text-muted-foreground mb-1.5 text-xs font-medium'>
            现有分组（{allGroupNames.length}）
          </div>
          <div className='rounded-lg border'>
            {allGroupNames.length === 0 ? (
              <div className='text-muted-foreground p-3 text-xs'>
                {loading ? '加载中…' : '暂无分组'}
              </div>
            ) : (
              <ScrollArea className='max-h-[70vh]'>
                <div className='flex flex-col p-1'>
                  {allGroupNames.map((name) => {
                    const modelGroup = groups.find((g) => g.name === name)
                    const active = editing?.name === name
                    return (
                      <div
                        key={name}
                        className={`flex items-center justify-between gap-1 rounded-md px-2 py-1.5 text-sm ${
                          active ? 'bg-accent' : 'hover:bg-accent/50'
                        }`}
                      >
                        <button
                          type='button'
                          className='min-w-0 flex-1 truncate text-left'
                          onClick={() => {
                            if (modelGroup) {
                              handleSelect(modelGroup)
                            } else {
                              setEditing({ ...emptyGroup(), name })
                            }
                          }}
                        >
                          {name}
                          <span className='text-muted-foreground ml-1 text-xs'>
                            {modelGroup?.models.length ?? 0}
                          </span>
                        </button>
                        {modelGroup && (
                          <Button
                            variant='ghost'
                            size='icon'
                            className='text-destructive size-6 shrink-0'
                            onClick={() => void handleDelete(modelGroup)}
                          >
                            <Trash2 className='size-3.5' />
                          </Button>
                        )}
                      </div>
                    )
                  })}
                </div>
              </ScrollArea>
            )}
          </div>
        </aside>

        {/* 编辑区 */}
        {editing && (
          <section className='flex min-w-0 flex-1 flex-col gap-4'>
            <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
              <div className='flex flex-col gap-1.5'>
                <Label>分组名称</Label>
                <Input
                  value={editing.name}
                  onChange={(e) =>
                    setEditing({ ...editing, name: e.target.value })
                  }
                  placeholder='如 default / vip'
                />
              </div>
              <div className='flex flex-col gap-1.5'>
                <Label>描述</Label>
                <Input
                  value={editing.description}
                  onChange={(e) =>
                    setEditing({ ...editing, description: e.target.value })
                  }
                  placeholder='选填'
                />
              </div>
            </div>

            {/* 已选模型：支持手动增删改 */}
            <div className='flex flex-col gap-2'>
              <div className='flex items-center justify-between'>
                <Label>已选模型（{editing.models.length}）</Label>
                {editing.models.length > 0 && (
                  <Button
                    variant='ghost'
                    size='sm'
                    onClick={() => setModels([])}
                  >
                    清空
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
                />
                <Button variant='outline' size='sm' onClick={addManualModels}>
                  添加
                </Button>
              </div>
              <div className='rounded-md border'>
                <ScrollArea className='h-32'>
                  <div className='flex flex-col gap-1 p-2'>
                    {editing.models.length === 0 ? (
                      <div className='text-muted-foreground py-4 text-center text-xs'>
                        还没有模型，可在下方按渠道勾选或手动添加
                      </div>
                    ) : (
                      editing.models.map((model, index) => (
                        <div
                          // eslint-disable-next-line react/no-array-index-key
                          key={`${index}-${model}`}
                          className='flex items-center gap-1'
                        >
                          <Input
                            value={model}
                            onChange={(e) => renameModel(index, e.target.value)}
                            className='h-7 text-xs'
                          />
                          <Button
                            variant='ghost'
                            size='icon'
                            className='size-7 shrink-0'
                            onClick={() => removeModelAt(index)}
                          >
                            <X className='size-3.5' />
                          </Button>
                        </div>
                      ))
                    )}
                  </div>
                </ScrollArea>
              </div>
            </div>

            {/* 按渠道选择模型 */}
            <div className='flex flex-col gap-2'>
              <Label>按渠道添加（勾选渠道全选 / 点击模型切换）</Label>
              <ScrollArea className='h-72 rounded-md border'>
                <div className='flex flex-col gap-2 p-2'>
                  {channels.length === 0 && (
                    <div className='text-muted-foreground p-3 text-center text-sm'>
                      暂无渠道
                    </div>
                  )}
                  {channels.map((channel) => {
                    const unique = [...new Set(channel.models)]
                    const selectedCount = unique.filter((m) =>
                      selectedSet.has(m)
                    ).length
                    const allSelected =
                      unique.length > 0 && selectedCount === unique.length
                    return (
                      <div key={channel.id} className='rounded-md border'>
                        <div className='flex items-center gap-2 border-b px-2 py-1.5'>
                          <Checkbox
                            checked={allSelected}
                            onCheckedChange={() =>
                              toggleChannel(unique, allSelected)
                            }
                          />
                          <span className='truncate text-sm font-medium'>
                            {channel.name || `渠道 #${channel.id}`}
                          </span>
                          {channel.group && (
                            <Badge variant='outline'>{channel.group}</Badge>
                          )}
                          {channel.status !== 1 && (
                            <Badge variant='outline'>已禁用</Badge>
                          )}
                          <span className='text-muted-foreground ml-auto shrink-0 text-xs'>
                            {selectedCount}/{unique.length}
                          </span>
                        </div>
                        {renderModelChips(unique)}
                      </div>
                    )
                  })}
                  {orphanModels.length > 0 && (
                    <div className='rounded-md border'>
                      <div className='flex items-center gap-2 border-b px-2 py-1.5'>
                        <span className='text-sm font-medium'>其他模型</span>
                        <span className='text-muted-foreground ml-auto text-xs'>
                          {orphanModels.filter((m) => selectedSet.has(m)).length}/
                          {orphanModels.length}
                        </span>
                      </div>
                      {renderModelChips(orphanModels)}
                    </div>
                  )}
                </div>
              </ScrollArea>
            </div>

            <div className='flex items-center justify-end gap-2'>
              {editing.id === 0 && (
                <span className='text-muted-foreground mr-auto text-xs'>
                  新建分组：填写名称并选择模型后保存
                </span>
              )}
              <Button
                variant='outline'
                onClick={() => {
                  const found = groups.find((g) => g.id === editing.id)
                  if (found) setEditing({ ...found, models: [...found.models] })
                }}
                disabled={saving}
              >
                重置
              </Button>
              <Button onClick={() => void handleSave()} disabled={saving}>
                {saving ? '保存中…' : '保存'}
              </Button>
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
