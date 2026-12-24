import { useEffect, useMemo, useState } from 'react'
import { FolderOpen, Pencil, Plus, Trash2 } from 'lucide-react'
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
import { ScrollArea } from '@/components/ui/scroll-area'
import { Checkbox } from '@/components/ui/checkbox'

import {
  deleteModelGroup,
  fetchModelGroups,
  saveModelGroup,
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
  const [loading, setLoading] = useState(false)
  const [editing, setEditing] = useState<ModelGroup | null>(null)
  const [saving, setSaving] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const { groups, models } = await fetchModelGroups()
      setGroups(groups)
      setCandidates(models)
    } catch {
      toast.error('加载分组失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const toggleModel = (model: string) => {
    if (!editing) return
    const selected = editing.models.includes(model)
    setEditing({
      ...editing,
      models: selected
        ? editing.models.filter((m) => m !== model)
        : [...editing.models, model],
    })
  }

  const selectedSet = useMemo(
    () => new Set(editing?.models ?? []),
    [editing]
  )

  const handleSave = async () => {
    if (!editing) return
    if (!editing.name.trim()) {
      toast.error('请填写分组名称')
      return
    }
    setSaving(true)
    try {
      const res = await saveModelGroup(editing)
      if (!res.success) {
        toast.error(res.message ?? '保存失败')
        return
      }
      toast.success('分组已保存')
      setEditing(null)
      void load()
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (id: number) => {
    try {
      const res = await deleteModelGroup(id)
      if (!res.success) {
        toast.error(res.message ?? '删除失败')
        return
      }
      toast.success('分组已删除')
      void load()
    } catch {
      toast.error('删除失败')
    }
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
        <div>
          {!embedded && (
            <h1 className='flex items-center gap-2 text-xl font-semibold'>
              <FolderOpen className='size-5' /> 分组管理
            </h1>
          )}
          <p className='text-muted-foreground mt-1 text-sm'>
            分组是模型归属的独立管理：一个分组声明自己包含哪些模型。把模型按分组归好，后续授权与选路都以此为准。
          </p>
        </div>
        <Button onClick={() => setEditing(emptyGroup())}>
          <Plus className='mr-1 size-4' /> 新建分组
        </Button>
      </div>

      {groups.length === 0 && !loading ? (
        <div className='text-muted-foreground rounded-lg border border-dashed p-10 text-center text-sm'>
          还没有分组，点「新建分组」创建。
        </div>
      ) : (
        <div className='grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3'>
          {groups.map((group) => (
            <div
              key={group.id}
              className='flex flex-col gap-3 rounded-lg border p-4'
            >
              <div className='flex items-start justify-between gap-2'>
                <div className='min-w-0'>
                  <div className='truncate font-medium'>{group.name}</div>
                  {group.description && (
                    <div className='text-muted-foreground truncate text-xs'>
                      {group.description}
                    </div>
                  )}
                </div>
                <div className='flex shrink-0 gap-1'>
                  <Button
                    variant='ghost'
                    size='icon'
                    onClick={() => setEditing({ ...group })}
                  >
                    <Pencil className='size-4' />
                  </Button>
                  <Button
                    variant='ghost'
                    size='icon'
                    onClick={() => void handleDelete(group.id)}
                  >
                    <Trash2 className='size-4' />
                  </Button>
                </div>
              </div>
              <div className='flex flex-wrap gap-1'>
                {group.models.length === 0 ? (
                  <Badge variant='outline' className='text-muted-foreground'>
                    未归属模型
                  </Badge>
                ) : (
                  group.models.slice(0, 6).map((m) => (
                    <Badge key={m} variant='secondary' className='max-w-full'>
                      <span className='truncate'>{m}</span>
                    </Badge>
                  ))
                )}
                {group.models.length > 6 && (
                  <Badge variant='outline'>+{group.models.length - 6}</Badge>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className='w-[92vw] sm:max-w-2xl'>
          <DialogHeader>
            <DialogTitle>
              {editing?.id ? '编辑分组' : '新建分组'}
            </DialogTitle>
          </DialogHeader>
          <div className='flex flex-col gap-4'>
            <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
              <div className='flex flex-col gap-2'>
                <Label>分组名称</Label>
                <Input
                  value={editing?.name ?? ''}
                  onChange={(e) =>
                    setEditing({ ...editing!, name: e.target.value })
                  }
                  placeholder='如 default / vip'
                />
              </div>
              <div className='flex flex-col gap-2'>
                <Label>描述</Label>
                <Input
                  value={editing?.description ?? ''}
                  onChange={(e) =>
                    setEditing({
                      ...editing!,
                      description: e.target.value,
                    })
                  }
                  placeholder='选填'
                />
              </div>
            </div>
            <div className='flex flex-col gap-2'>
              <Label>归属模型</Label>
              <div className='rounded-md border'>
                <ScrollArea className='h-56'>
                  <div className='flex flex-col p-2'>
                    {candidates.length === 0 ? (
                      <div className='text-muted-foreground p-4 text-center text-sm'>
                        暂无模型，请先在渠道导入模型。
                      </div>
                    ) : (
                      candidates.map((model) => (
                        <label
                          key={model}
                          className='flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-accent'
                        >
                          <Checkbox
                            checked={selectedSet.has(model)}
                            onCheckedChange={() => toggleModel(model)}
                          />
                          <span className='truncate'>{model}</span>
                        </label>
                      ))
                    )}
                  </div>
                </ScrollArea>
              </div>
              <div className='text-muted-foreground text-xs'>
                已选 {editing?.models.length ?? 0} 个模型
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant='outline' onClick={() => setEditing(null)}>
              取消
            </Button>
            <Button onClick={() => void handleSave()} disabled={saving}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
