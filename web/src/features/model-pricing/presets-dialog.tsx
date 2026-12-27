import { Loader2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

import {
  assignPricingPreset,
  listPricingPresets,
  savePricingPreset,
  type ModelPricingPreset,
} from './presets-api'
import {
  buildSimplePricingValues,
  DEFAULT_SIMPLE_PRICING,
  parseSimplePricing,
  validateSimplePricing,
  type SimplePricing,
} from './simple-pricing'

const STANDARD_PRESET_NAME = '标准定价'

/** 模型管理工具栏上的「标准定价」入口按钮 + 配置弹窗。 */
export function PricingPresetsButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant='outline' size='sm' onClick={() => setOpen(true)}>
        标准定价
      </Button>
      <PricingPresetsDialog open={open} onOpenChange={setOpen} />
    </>
  )
}

/**
 * 标准定价配置/分配弹窗：
 * - 不传 assignModels：配置并保存标准定价
 * - 传 assignModels：保存后直接把标准定价分配给所选模型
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
  const [preset, setPreset] = useState<ModelPricingPreset | null>(null)
  const [form, setForm] = useState<SimplePricing>({ ...DEFAULT_SIMPLE_PRICING })
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)

  const reload = useCallback(async () => {
    setLoading(true)
    try {
      const presets = await listPricingPresets()
      const standard =
        presets.find((item) => item.name === STANDARD_PRESET_NAME) ??
        presets[0] ??
        null
      setPreset(standard)
      if (standard) {
        const parsed = parseSimplePricing(standard.pricing)
        setForm({
          input: parsed.input || DEFAULT_SIMPLE_PRICING.input,
          output: parsed.output || DEFAULT_SIMPLE_PRICING.output,
          cache: parsed.cache || DEFAULT_SIMPLE_PRICING.cache,
        })
      } else {
        setForm({ ...DEFAULT_SIMPLE_PRICING })
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (open) void reload()
  }, [open, reload])

  const handleSave = async () => {
    const validation = validateSimplePricing(form)
    if (!validation.values) {
      toast.error(validation.error || '请输入有效的价格')
      return
    }
    setBusy(true)
    try {
      const saved = await savePricingPreset({
        id: preset?.id,
        name: STANDARD_PRESET_NAME,
        remark: '',
        pricing: buildSimplePricingValues(form),
      })
      if (assignModels && assignModels.length > 0) {
        const applied = await assignPricingPreset(saved.id, assignModels)
        toast.success(`已把标准定价分配给 ${applied.length} 个模型`)
        onAssigned?.()
      } else {
        toast.success('标准定价已保存')
      }
      onOpenChange(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const field = (
    key: keyof SimplePricing,
    label: string,
    placeholder: string
  ) => (
    <label className='grid gap-1.5'>
      <span className='text-sm font-medium'>{label}</span>
      <Input
        value={form[key]}
        inputMode='decimal'
        placeholder={placeholder}
        onChange={(event) => {
          const value = event.target.value
          setForm((current) => ({ ...current, [key]: value }))
        }}
      />
      <span className='text-muted-foreground text-xs'>RMB / 1M tokens</span>
    </label>
  )

  const assigning = Boolean(assignModels && assignModels.length > 0)

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        assigning
          ? `分配标准定价到 ${assignModels?.length ?? 0} 个模型`
          : '标准定价'
      }
      description='配置输入、输出、缓存三项单价（RMB / 1M tokens），保存后可分配给任意模型。'
      footer={
        <div className='flex items-center justify-end gap-2'>
          <Button
            variant='outline'
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          <Button disabled={busy || loading} onClick={() => void handleSave()}>
            {busy && <Loader2 className='size-4 animate-spin' />}
            {assigning ? '保存并分配' : '保存标准定价'}
          </Button>
        </div>
      }
    >
      {loading ? (
        <p className='text-muted-foreground py-6 text-center text-sm'>
          加载中…
        </p>
      ) : (
        <div className='grid gap-4 sm:grid-cols-3'>
          {field('input', '输入价格', '2')}
          {field('output', '输出价格', '8')}
          {field('cache', '缓存价格', '0.004')}
        </div>
      )}
    </Dialog>
  )
}
