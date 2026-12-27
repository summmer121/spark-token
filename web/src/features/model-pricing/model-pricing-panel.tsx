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
import { Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { handleServerError } from '@/lib/handle-server-error'

import { useCanEditModelPricing, useModelPricing, useSaveModelPricing } from './api'
import {
  buildSimplePricingValues,
  parseSimplePricing,
  validateSimplePricing,
  type SimplePricing,
} from './simple-pricing'

export function ModelPricingPanel(props: {
  modelName: string
  onDirtyChange?: (dirty: boolean) => void
  onSavedNext?: () => void
}) {
  const { t } = useTranslation()
  const canEdit = useCanEditModelPricing()
  const query = useModelPricing([props.modelName], Boolean(props.modelName))
  const save = useSaveModelPricing()
  const entry = query.data?.entries.find(
    (item) => item.model_name === props.modelName
  )
  const [form, setForm] = useState<SimplePricing>({
    input: '',
    output: '',
    cache: '',
  })

  useEffect(() => {
    if (!entry) return
    setForm(parseSimplePricing(entry.effective))
    props.onDirtyChange?.(false)
    // Reset only when the loaded model/version changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry?.version, props.modelName])

  useEffect(() => {
    if (!entry) return
    const saved = parseSimplePricing(entry.effective)
    const dirty =
      form.input.trim() !== saved.input.trim() ||
      form.output.trim() !== saved.output.trim() ||
      form.cache.trim() !== saved.cache.trim()
    props.onDirtyChange?.(dirty)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, entry?.version])

  if (!canEdit) {
    return (
      <div className='text-muted-foreground p-6 text-sm'>
        {t('Model pricing is managed by a super administrator.')}
      </div>
    )
  }
  if (query.isError) {
    return (
      <ErrorState
        description={query.error.message}
        onRetry={() => void query.refetch()}
      />
    )
  }
  if (!entry) return <LoadingState />

  const handleSave = async (goNext = false) => {
    const validation = validateSimplePricing(form)
    if (!validation.values) {
      toast.error(validation.error || '请输入有效的价格')
      return
    }
    try {
      await save.mutateAsync([
        {
          model_name: entry.model_name,
          expected_version: entry.version,
          pricing: buildSimplePricingValues(form),
          reset: false,
        },
      ])
      await query.refetch()
      toast.success('定价已保存')
      props.onDirtyChange?.(false)
      if (goNext) props.onSavedNext?.()
    } catch (error) {
      handleServerError(error)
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

  return (
    <div className='flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-4'>
      <p className='text-muted-foreground text-sm'>
        只需配置输入、输出、缓存三项单价（RMB / 1M tokens）。
      </p>
      <div className='grid gap-4 sm:grid-cols-3'>
        {field('input', '输入价格', '2')}
        {field('output', '输出价格', '8')}
        {field('cache', '缓存价格', '0.004')}
      </div>
      <div className='flex flex-wrap items-center justify-end gap-2 border-t pt-4'>
        <Button
          type='button'
          variant={props.onSavedNext ? 'outline' : 'default'}
          disabled={save.isPending}
          onClick={() => void handleSave()}
        >
          {save.isPending && <Loader2 className='size-4 animate-spin' />}
          保存定价
        </Button>
        {props.onSavedNext && (
          <Button
            type='button'
            disabled={save.isPending}
            onClick={() => void handleSave(true)}
          >
            {save.isPending && <Loader2 className='size-4 animate-spin' />}
            保存并进入下一步
          </Button>
        )}
      </div>
    </div>
  )
}
