/* Copyright (C) 2023-2026 QuantumNous. AGPL-3.0. */
import { zodResolver } from '@hookform/resolvers/zod'
import { ImagePlus, Trash2 } from 'lucide-react'
import { useRef, type ChangeEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import * as z from 'zod'

import { Button } from '@/components/ui/button'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { DEFAULT_LOGO } from '@/lib/constants'
import { useSystemConfigStore } from '@/stores/system-config-store'

import { FormDirtyIndicator } from '../components/form-dirty-indicator'
import { FormNavigationGuard } from '../components/form-navigation-guard'
import {
  SettingsForm,
  SettingsFormGrid,
} from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useSettingsForm } from '../hooks/use-settings-form'
import { useUpdateOption } from '../hooks/use-update-option'

const MAX_LOGO_FILE_BYTES = 5 * 1024 * 1024
const MAX_LOGO_DATA_URL_CHARS = 7_000_000
const ALLOWED_LOGO_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/x-icon',
  'image/vnd.microsoft.icon',
])

const brandingSchema = z.object({
  SystemName: z
    .string()
    .trim()
    .min(1, { error: 'Platform name is required' })
    .max(40, { error: 'Platform name must be 40 characters or fewer' }),
  Logo: z
    .string()
    .trim()
    .max(MAX_LOGO_DATA_URL_CHARS, { error: 'Logo image must be 5 MB or smaller' })
    .refine(
      (value) =>
        value === '' ||
        value.startsWith('/') ||
        /^https?:\/\//i.test(value) ||
        /^data:image\/(png|jpeg|jpg|webp|gif|x-icon|vnd\.microsoft\.icon);base64,/i.test(
          value
        ),
      { error: 'Enter a valid http(s) image URL or upload an image file' }
    ),
})

type BrandingFormValues = z.infer<typeof brandingSchema>

type BrandingSectionProps = {
  defaultValues: BrandingFormValues
}

export function BrandingSection({ defaultValues }: BrandingSectionProps) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const { form, handleSubmit, handleReset, isDirty, isSubmitting } =
    useSettingsForm<BrandingFormValues>({
      resolver: zodResolver(brandingSchema),
      defaultValues,
      onSubmit: async (data, changedFields) => {
        for (const [key, value] of Object.entries(changedFields)) {
          await updateOption.mutateAsync({ key, value: value as string })
        }
        const logo =
          data.Logo.trim() === '' ? DEFAULT_LOGO : data.Logo.trim()
        useSystemConfigStore.getState().setConfig({
          systemName: data.SystemName.trim() || 'spark-token',
          logo,
        })
      },
    })

  const logoValue = form.watch('Logo') || ''
  const previewLogo = logoValue.trim() === '' ? DEFAULT_LOGO : logoValue

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!ALLOWED_LOGO_TYPES.has(file.type)) {
      toast.error(t('Please choose a PNG, JPG, WebP, GIF or ICO image'))
      return
    }
    if (file.size > MAX_LOGO_FILE_BYTES) {
      toast.error(t('Logo image must be 5 MB or smaller'))
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        form.setValue('Logo', reader.result, {
          shouldDirty: true,
          shouldValidate: true,
        })
      }
    }
    reader.onerror = () => toast.error(t('Failed to read the image file'))
    reader.readAsDataURL(file)
  }

  return (
    <SettingsSection title={t('Branding')}>
      <FormNavigationGuard when={isDirty} />
      <Form {...form}>
        <SettingsForm onSubmit={handleSubmit}>
          <SettingsPageFormActions
            onSave={handleSubmit}
            onReset={handleReset}
            isSaving={updateOption.isPending || isSubmitting}
          />
          <FormDirtyIndicator isDirty={isDirty} />
          <SettingsFormGrid>
            <FormField
              control={form.control}
              name='SystemName'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Platform Name')}</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      maxLength={40}
                      placeholder='spark-token'
                    />
                  </FormControl>
                  <FormDescription>
                    {t(
                      'Shown in the sidebar, sign-in page and browser tab title.'
                    )}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className='min-w-0 space-y-3'>
              <div>
                <p className='text-sm font-medium'>{t('Logo')}</p>
                <p className='text-muted-foreground text-xs'>
                  {t(
                    'Upload a square image (recommended 128×128, max 5 MB) or paste an image URL.'
                  )}
                </p>
              </div>
              <div className='flex items-center gap-3'>
                <div className='bg-muted flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border'>
                  <img
                    src={previewLogo}
                    alt={t('Logo')}
                    className='size-full object-cover'
                  />
                </div>
                <div className='flex flex-wrap gap-2'>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <ImagePlus />
                    {t('Upload Logo')}
                  </Button>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    disabled={!logoValue}
                    onClick={() =>
                      form.setValue('Logo', '', {
                        shouldDirty: true,
                        shouldValidate: true,
                      })
                    }
                  >
                    <Trash2 />
                    {t('Use default')}
                  </Button>
                </div>
                <input
                  ref={fileInputRef}
                  type='file'
                  accept='image/png,image/jpeg,image/webp,image/gif,image/x-icon'
                  className='hidden'
                  onChange={handleFileChange}
                />
              </div>
            </div>

            <FormField
              control={form.control}
              name='Logo'
              render={({ field }) => (
                <FormItem className='lg:col-span-2'>
                  <FormLabel>{t('Logo URL')}</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      placeholder='https://example.com/logo.png'
                      className='font-mono text-xs'
                    />
                  </FormControl>
                  <FormDescription>
                    {t(
                      'Supported: http(s) URL or uploaded image data. Leave empty to use the default logo.'
                    )}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
          </SettingsFormGrid>
        </SettingsForm>
      </Form>
    </SettingsSection>
  )
}
