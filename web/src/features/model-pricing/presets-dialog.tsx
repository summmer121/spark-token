import { Copy, Pencil, Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  ModelPricingEditorPanel,
  type ModelPricingEditorPanelHandle,
} from '@/features/system-settings/models/model-pricing-sheet'

import { pricingFromDraft, pricingRow } from './pricing'
import {
  assignPricingPreset,
  deletePricingPreset,
  listPricingPresets,
  savePricingPreset,
  type ModelPricingPreset,
} from './presets-api'

type EditorState = {
  id: number
  name: string
  remark: string
  pricing: ModelPricingPreset['pricing']
}

/** 模型管理工具栏上的「价格模式」入口按钮 + 管理弹窗。 */
export function PricingPresetsButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant='outline' size='sm' onClick={() => setOpen(true)}>
        价格模式管理
      </Button>
      <PricingPresetsDialog open={open} onOpenChange={setOpen} />
    </>
  )
}

/**
 * 价格模式管理/分配弹窗：
 * - 不传 assignModels：管理价格模式（新建/编辑/删除）
 * - 传 assignModels：额外提供「分配给这 N 个模型」按钮
 */
export function PricingPresetsDialog({
  open,
  onOpenChange,
  assignModels,
  onAssigned,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  assignModels?: string[]
  onAssigned?: () => void
}) {
  const [presets, setPresets] = useState<ModelPricingPreset[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [editorState, setEditorState] = useState<EditorState | null>(null)
  const editorRef = useRef<ModelPricingEditorPanelHandle>(null)

  const reload = useCallback(async () => {
    setLoading(true)
    try {
      setPresets(await listPricingPresets())
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (open) {
      setEditorState(null)
      void reload()
    }
  }, [open, reload])

  const startEdit = (preset: ModelPricingPreset) => {
    setEditorState({
      id: preset.id,
      name: preset.name,
      remark: preset.remark ?? '',
      pricing: preset.pricing ?? {},
    })
  }

  const savePreset = async () => {
    if (!editorState) return
    const name = editorState.name.trim()
    if (!name) {
      toast.error('请输入价格模式名称')
      return
    }
    setBusy(true)
    try {
      const draft = await editorRef.current?.commitDraft()
      if (!draft) {
        toast.error('请检查价格设置')
        return
      }
      await savePricingPreset({
        id: editorState.id || undefined,
        name,
        remark: editorState.remark.trim(),
        pricing: pricingFromDraft(draft),
      })
      toast.success('价格模式已保存')
      setEditorState(null)
      await reload()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const removePreset = async (preset: ModelPricingPreset) => {
    if (!window.confirm(`确认删除价格模式「${preset.name}」？`)) return
    setBusy(true)
    try {
      await deletePricingPreset(preset.id)
      toast.success('已删除')
      await reload()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const applyPreset = async (preset: ModelPricingPreset) => {
    if (!assignModels || assignModels.length === 0) return
    setBusy(true)
    try {
      const applied = await assignPricingPreset(preset.id, assignModels)
      toast.success(
        `已把「${preset.name}」分配给 ${applied.length} 个模型`
      )
      onAssigned?.()
      onOpenChange(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        editorState
          ? editorState.id
            ? '编辑价格模式'
            : '新建价格模式'
          : assignModels && assignModels.length > 0
            ? `分配价格到 ${assignModels.length} 个模型`
            : '价格模式管理'
      }
      description={
        editorState
          ? '设置一套可复用的模型计价配置（按量/按次/分级均可），保存后可批量分配给模型'
          : assignModels && assignModels.length > 0
            ? '选择已有价格模式并分配给所选模型；也可以新建一个价格模式，支持缺少元数据的模型'
            : '价格模式是一套可复用的模型计价配置，可在模型管理里批量分配给多个模型'
      }
      footer={
        editorState ? (
          <div className='flex gap-2'>
            <Button variant='outline' onClick={() => setEditorState(null)} disabled={busy}>
              返回
            </Button>
            <Button onClick={() => void savePreset()} disabled={busy}>
              {busy ? '保存中…' : '保存价格模式'}
            </Button>
          </div>
        ) : (
          <Button variant='outline' onClick={() => setEditorState({ id: 0, name: '', remark: '', pricing: {} })}>
            <Plus className='mr-1 size-4' />
            新建价格模式
          </Button>
        )
      }
    >
      {editorState ? (
        <div className='grid gap-3'>
          <div className='grid grid-cols-2 gap-3'>
            <label className='grid gap-1.5'>
              <span className='text-sm font-medium'>价格模式名称</span>
              <Input
                value={editorState.name}
                onChange={(e) =>
                  setEditorState({ ...editorState, name: e.target.value })
                }
                placeholder='如：标准按量 / 低价模型'
              />
            </label>
            <label className='grid gap-1.5'>
              <span className='text-sm font-medium'>备注（可选）</span>
              <Input
                value={editorState.remark}
                onChange={(e) =>
                  setEditorState({ ...editorState, remark: e.target.value })
                }
              />
            </label>
          </div>
          <div className='flex h-[58vh] max-h-[58vh] min-h-0 flex-col overflow-hidden'>
            <ModelPricingEditorPanel
              ref={editorRef}
              embedded
              className='min-h-0 flex-1 rounded-xl border'
              editData={pricingRow(
                editorState.name.trim() || 'price-preset',
                editorState.pricing
              )}
            />
          </div>
        </div>
      ) : loading ? (
        <p className='text-muted-foreground py-6 text-center text-sm'>加载中…</p>
      ) : presets.length === 0 ? (
        <p className='text-muted-foreground py-6 text-center text-sm'>
          还没有价格模式，点击「新建价格模式」创建一套计价配置。
        </p>
      ) : (
        <div className='grid gap-2'>
          {presets.map((preset) => (
            <div
              key={preset.id}
              className='flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2'
            >
              <div className='min-w-0'>
                <div className='truncate text-sm font-medium'>{preset.name}</div>
                {preset.remark ? (
                  <div className='text-muted-foreground truncate text-xs'>
                    {preset.remark}
                  </div>
                ) : null}
              </div>
              <div className='flex shrink-0 gap-1'>
                {assignModels && assignModels.length > 0 && (
                  <Button
                    size='sm'
                    disabled={busy}
                    onClick={() => void applyPreset(preset)}
                  >
                    <Copy className='mr-1 size-3.5' />
                    分配
                  </Button>
                )}
                <Button
                  size='icon'
                  variant='ghost'
                  title='编辑'
                  disabled={busy}
                  onClick={() => startEdit(preset)}
                >
                  <Pencil className='size-4' />
                </Button>
                <Button
                  size='icon'
                  variant='ghost'
                  title='删除'
                  className='text-destructive'
                  disabled={busy}
                  onClick={() => void removePreset(preset)}
                >
                  <Trash2 className='size-4' />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
      {!editorState && !loading && presets.length > 0 && !assignModels?.length && (
        <p className='text-muted-foreground text-xs'>
          在模型列表勾选模型后，点击批量操作里的「应用价格模式」即可把某个模式分配给这些模型。
        </p>
      )}
    </Dialog>
  )
}
