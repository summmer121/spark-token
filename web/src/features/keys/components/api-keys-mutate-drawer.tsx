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
import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, KeyRound, Settings2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useForm, type SubmitErrorHandler } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { DateTimePicker } from '@/components/datetime-picker'
import {
  assignBilling,
  fetchPlans,
  fetchTokenPlanStatus,
  type BillingMode,
} from '@/features/plans/api'
import { formatM, fromM, toM } from '@/features/plans/format'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { useSystemConfigStore } from '@/stores/system-config-store'
import {
  SideDrawerSection,
  SideDrawerSectionHeader,
  sideDrawerContentClassName,
  sideDrawerFooterClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
import { MultiSelect } from '@/components/multi-select'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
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
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { useStatus } from '@/hooks/use-status'
import { getUserGroups } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import {
  requireServerSuccess,
  translateServerText,
} from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import { fetchModelsForGroups } from '../lib/api-key-models'

import {
  createApiKey,
  updateApiKey,
  getApiKey,
  getTokenAutoGroups,
} from '../api'
import { ERROR_MESSAGES, SUCCESS_MESSAGES } from '../constants'
import {
  getApiKeyFormSchema,
  type ApiKeyFormValues,
  getApiKeyFormDefaultValues,
  transformFormDataToPayload,
  transformApiKeyToFormDefaults,
} from '../lib'
import type { ApiKey } from '../types'
import type { ApiKeyGroupOption } from './api-key-group-combobox'
import { ApiKeyGroupsMultiCombobox } from './api-key-groups-multi-combobox'
import { useApiKeys } from './api-keys-provider'

type ApiKeyMutateDrawerProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentRow?: ApiKey
}

export function ApiKeysMutateDrawer({
  open,
  onOpenChange,
  currentRow,
}: ApiKeyMutateDrawerProps) {
  const { t } = useTranslation()
  const isUpdate = !!currentRow
  // 创建时选择计费模式与初始配置
  const [billingMode, setBillingMode] = useState<BillingMode>('plan')
  const [packMText, setPackMText] = useState('100')
  const [packCacheRatio, setPackCacheRatio] = useState(1)
  const [walletUsdText, setWalletUsdText] = useState('0')
  const quotaPerUnit = useSystemConfigStore(
    (state) => state.config.currency?.quotaPerUnit || 500000
  )
  const [planId, setPlanId] = useState<number | ''>('')
  const [validValue, setValidValue] = useState(30)
  const [validUnit, setValidUnit] = useState<'day' | 'month' | 'year' | 'forever'>('day')
  const unitDays =
    validUnit === 'day' ? 1 : validUnit === 'month' ? 30 : validUnit === 'year' ? 365 : 0
  const forever = validUnit === 'forever'
  const planDays = forever ? 0 : Math.max(1, Math.round(validValue * unitDays))
  const { data: plans = [] } = useQuery({
    queryKey: ['plans'],
    queryFn: fetchPlans,
    enabled: open && !isUpdate,
  })
  const currentRowId = currentRow?.id
  const queryClient = useQueryClient()
  const { triggerRefresh } = useApiKeys()
  const { status, loading: statusLoading } = useStatus()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [initializedTarget, setInitializedTarget] = useState<string | null>(
    null
  )
  const [billingInitializedTarget, setBillingInitializedTarget] = useState<
    string | null
  >(null)
  const defaultUseAutoGroup = status?.default_use_auto_group === true

  // Fetch groups
  const {
    data: groupsData,
    isFetched: groupsFetched,
    isFetching: groupsFetching,
  } = useQuery({
    queryKey: ['user-groups'],
    queryFn: async () => requireServerSuccess(await getUserGroups()),
    enabled: open,
    staleTime: 0,
  })

  const {
    data: apiKeyData,
    isFetched: apiKeyFetched,
    isFetching: apiKeyFetching,
  } = useQuery({
    queryKey: ['api-key', currentRowId],
    queryFn: async () =>
      requireServerSuccess(await getApiKey(currentRowId ?? 0)),
    enabled: open && isUpdate && currentRowId !== undefined,
    staleTime: 0,
  })


  const { data: billingStatusData } = useQuery({
    queryKey: ['token-plan-status', currentRowId],
    queryFn: () => fetchTokenPlanStatus([currentRowId ?? 0]),
    enabled: open && isUpdate && currentRowId !== undefined,
    staleTime: 0,
  })
  const billingStatus = currentRowId
    ? billingStatusData?.[String(currentRowId)]
    : undefined
  const {
    data: autoGroupsData,
    isFetched: autoGroupsFetched,
    isFetching: autoGroupsFetching,
  } = useQuery({
    queryKey: ['token-auto-groups'],
    queryFn: async () => requireServerSuccess(await getTokenAutoGroups()),
    enabled: open,
    staleTime: 0,
  })

  const groups = useMemo<ApiKeyGroupOption[]>(
    () =>
      Object.entries(groupsData?.data || {}).map(([key, info]) => ({
        value: key,
        label: key,
        desc: info.desc ? translateServerText(t, info.desc) : key,
        ratio: info.ratio,
      })),
    [groupsData, t]
  )
  const backendHasAuto = groups.some((g) => g.value === 'auto')
  const availableAutoGroupNames = useMemo(
    () => groups.filter((group) => group.value !== 'auto').map((g) => g.value),
    [groups]
  )
  const globalAutoGroups = useMemo(() => {
    const available = new Set(availableAutoGroupNames)
    return (autoGroupsData?.data?.groups || []).filter((group) =>
      available.has(group)
    )
  }, [autoGroupsData, availableAutoGroupNames])
  const maxAutoGroups =
    Number.isInteger(autoGroupsData?.data?.max_count) &&
    Number(autoGroupsData?.data?.max_count) > 0
      ? Number(autoGroupsData?.data?.max_count)
      : 5
  const schema = useMemo(
    () => getApiKeyFormSchema(t, maxAutoGroups),
    [t, maxAutoGroups]
  )

  const form = useForm<ApiKeyFormValues>({
    resolver: zodResolver(schema),
    defaultValues: getApiKeyFormDefaultValues(defaultUseAutoGroup),
  })

  // Load existing data when updating
  useEffect(() => {
    if (!open) {
      form.reset(
        getApiKeyFormDefaultValues(defaultUseAutoGroup && backendHasAuto)
      )
      setInitializedTarget(null)
      return
    }
    if (
      !groupsFetched ||
      groupsFetching ||
      !autoGroupsFetched ||
      autoGroupsFetching
    ) {
      return
    }
    if (isUpdate && (!apiKeyFetched || apiKeyFetching)) return
    if (!isUpdate && statusLoading) return

    const target = isUpdate && currentRow ? `update:${currentRow.id}` : 'create'
    if (initializedTarget === target) return
    if (isUpdate && currentRow) {
      if (apiKeyData?.success && apiKeyData.data) {
        form.reset(
          transformApiKeyToFormDefaults(
            apiKeyData.data,
            availableAutoGroupNames,
            maxAutoGroups
          )
        )
        setInitializedTarget(target)
      }
    } else {
      form.reset(
        getApiKeyFormDefaultValues(defaultUseAutoGroup && backendHasAuto)
      )
      setInitializedTarget(target)
    }
  }, [
    open,
    isUpdate,
    currentRow,
    form,
    defaultUseAutoGroup,
    statusLoading,
    backendHasAuto,
    groupsFetched,
    groupsFetching,
    autoGroupsFetched,
    autoGroupsFetching,
    apiKeyData,
    apiKeyFetched,
    apiKeyFetching,
    availableAutoGroupNames,
    maxAutoGroups,
    initializedTarget,
  ])

  // 编辑时加载当前计费模式配置，用于修改 Token 包大小或钱包余额
  useEffect(() => {
    if (!open) {
      setBillingInitializedTarget(null)
      return
    }
    if (!isUpdate || !currentRow || !billingStatus) return
    const target = `update:${currentRow.id}`
    if (billingInitializedTarget === target) return
    const mode = (billingStatus.billing_mode ?? 'plan') as BillingMode
    setBillingMode(mode)
    if (mode === 'token_pack') {
      setPackMText(String(toM(billingStatus.token_pack_total ?? 0)))
      setPackCacheRatio(Number(billingStatus.token_pack_cache_ratio ?? 1))
    }
    if (mode === 'wallet') {
      setWalletUsdText('0')
    }
    setBillingInitializedTarget(target)
  }, [
    open,
    isUpdate,
    currentRow,
    billingStatus,
    billingInitializedTarget,
  ])

  const formTarget =
    isUpdate && currentRow ? `update:${currentRow.id}` : 'create'
  const isFormInitialized = initializedTarget === formTarget
  const selectedGroup = form.watch('group')
  const watchedAutoGroups = form.watch('auto_groups')
  // 模型限选项跟随当前表单选择的分组（多分组 auto 密钥取 auto_groups 快照）
  const watchedGroup = form.watch('group')
  const watchedAutoGroupsMode = form.watch('auto_groups_mode')
  const watchedAutoGroupsKey = Array.isArray(watchedAutoGroups)
    ? watchedAutoGroups.join(',')
    : ''
  const modelGroups = useMemo(() => {
    if (watchedGroup === 'auto') {
      if (watchedAutoGroupsMode === 'custom') {
        const custom = watchedAutoGroupsKey.split(',').filter(Boolean)
        return custom.length ? custom : ['auto']
      }
      return globalAutoGroups.length ? globalAutoGroups : ['auto']
    }
    return [watchedGroup || '']
  }, [watchedGroup, watchedAutoGroupsMode, watchedAutoGroupsKey, globalAutoGroups])
  const { data: modelsData } = useQuery({
    queryKey: ['user-models', modelGroups.join(',')],
    queryFn: () => fetchModelsForGroups(modelGroups),
    enabled: open,
    staleTime: 0,
    retry: false,
    meta: { errorToast: false },
  })
  const models = modelsData ?? []

  const selectedGroups = useMemo(() => {
    if (selectedGroup === 'auto') {
      return watchedAutoGroups.length > 0
        ? watchedAutoGroups
        : globalAutoGroups
    }
    return selectedGroup ? [selectedGroup] : []
  }, [globalAutoGroups, selectedGroup, watchedAutoGroups])
  const handleGroupsChange = (nextGroups: string[]) => {
    const cleaned = nextGroups.filter(
      (group, index) =>
        group !== 'auto' && nextGroups.indexOf(group) === index
    )
    if (cleaned.length === 0) return
    if (cleaned.length === 1) {
      form.setValue('group', cleaned[0], {
        shouldDirty: true,
        shouldValidate: true,
      })
      form.setValue('auto_groups', [], { shouldDirty: true })
      form.setValue('auto_groups_mode', 'inherit', {
        shouldDirty: true,
        shouldValidate: false,
      })
      form.setValue('cross_group_retry', false, { shouldDirty: true })
      return
    }
    form.setValue('group', 'auto', {
      shouldDirty: true,
      shouldValidate: true,
    })
    form.setValue('auto_groups', cleaned.slice(0, maxAutoGroups), {
      shouldDirty: true,
      shouldValidate: true,
    })
    form.setValue('auto_groups_mode', 'custom', {
      shouldDirty: true,
      shouldValidate: false,
    })
    form.setValue('cross_group_retry', true, { shouldDirty: true })
  }

  // Correct group after groups load: if the form value is not in available groups, fall back
  useEffect(() => {
    if (groups.length === 0) return
    const currentGroup = selectedGroup
    if (currentGroup === 'auto') return
    if (currentGroup && !groups.some((g) => g.value === currentGroup)) {
      const fallback =
        groups.find((g) => g.value === 'default')?.value ??
        groups[0]?.value ??
        ''
      form.setValue('group', fallback)
      if (currentGroup === 'auto') {
        form.setValue('auto_groups', [])
        form.setValue('auto_groups_mode', 'inherit')
        form.setValue('cross_group_retry', false)
      }
    }
  }, [groups, form, selectedGroup])

  const onSubmit = async (data: ApiKeyFormValues) => {
    if (!isUpdate) {
      if (billingMode === 'plan') {
        if (!planId) {
          toast.error(t('请先选择套餐'))
          return
        }
        const chosen = plans.find((item) => item.id === planId)
        if (!chosen || chosen.status !== 1) {
          toast.error(t('套餐已停用，请选择其他套餐'))
          return
        }
      } else if (billingMode === 'token_pack') {
        if (fromM(Number(packMText) || 0) <= 0) {
          toast.error('Token 包额度必须大于 0')
          return
        }
      } else {
        const usd = Number(walletUsdText)
        if (!Number.isFinite(usd) || usd < 0) {
          toast.error('钱包余额不能为负数')
          return
        }
      }
    }
    if (isUpdate && currentRow && billingStatus) {
      const mode = billingStatus.billing_mode ?? 'plan'
      if (mode === 'token_pack') {
        const total = fromM(Number(packMText) || 0)
        if (total <= 0) {
          toast.error('Token 包总额必须大于 0')
          return
        }
        if (total < Number(billingStatus.token_pack_used ?? 0)) {
          toast.error('Token 包总额不能小于已用量')
          return
        }
        if (packCacheRatio < 0 || packCacheRatio > 1) {
          toast.error('缓存计入比例必须在 0 到 1 之间')
          return
        }
      } else if (mode === 'wallet') {
        const deltaUsd = Number(walletUsdText)
        if (!Number.isFinite(deltaUsd)) {
          toast.error('请输入有效的充值/调整金额')
          return
        }
        const newBalance =
          Number(billingStatus.wallet_balance ?? 0) +
          Math.round(deltaUsd * quotaPerUnit)
        if (newBalance < 0) {
          toast.error('调整后余额不能为负数')
          return
        }
      }
    }
    setIsSubmitting(true)
    try {
      const basePayload = {
        ...transformFormDataToPayload(data),
        // 额度统一由套餐控制，令牌自身不再设额度上限
        unlimited_quota: true,
      }

      if (isUpdate && currentRow) {
        const result = await updateApiKey({
          ...basePayload,
          id: currentRow.id,
        })
        if (!result.success) {
          handleServerError(result, t(ERROR_MESSAGES.UPDATE_FAILED))
          return
        }
        if (billingStatus) {
          const mode = billingStatus.billing_mode ?? 'plan'
          if (mode === 'token_pack') {
            const res = await assignBilling({
              token_ids: [currentRow.id],
              mode: 'token_pack',
              token_pack_total: fromM(Number(packMText) || 0),
              token_pack_cache_ratio: Math.max(0, Math.min(1, packCacheRatio)),
              note: '编辑密钥修改 Token 包',
            })
            if (!res.success) {
              toast.error(res.message || '计费配置保存失败')
              return
            }
          } else if (mode === 'wallet') {
            const deltaUsd = Number(walletUsdText) || 0
            const delta = Math.round(deltaUsd * quotaPerUnit)
            if (delta !== 0) {
              const res = await assignBilling({
                token_ids: [currentRow.id],
                mode: 'wallet',
                wallet_delta: delta,
                note: delta > 0 ? '编辑密钥充值' : '编辑密钥调整余额',
              })
              if (!res.success) {
                toast.error(res.message || '余额保存失败')
                return
              }
            }
          }
        }
        toast.success(t(SUCCESS_MESSAGES.API_KEY_UPDATED))
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['token-plan-status'] }),
          queryClient.invalidateQueries({ queryKey: ['api-key', currentRow.id] }),
          queryClient.invalidateQueries({ queryKey: ['subscription-details'] }),
          queryClient.invalidateQueries({ queryKey: ['plan-report'] }),
          queryClient.invalidateQueries({ queryKey: ['billing-overview'] }),
        ])
        onOpenChange(false)
        triggerRefresh()
      } else {
        // Create mode - handle batch creation
        const count = data.tokenCount || 1
        let successCount = 0

        for (let i = 0; i < count; i++) {
          const result = await createApiKey({
            ...basePayload,
            billing_mode: billingMode,
            plan_id: billingMode === 'plan' ? planId || undefined : undefined,
            plan_days: billingMode === 'plan' ? planDays : undefined,
            token_pack_total:
              billingMode === 'token_pack' ? fromM(Number(packMText) || 0) : undefined,
            token_pack_cache_ratio:
              billingMode === 'token_pack' ? packCacheRatio : undefined,
            wallet_balance:
              billingMode === 'wallet'
                ? Math.round((Number(walletUsdText) || 0) * quotaPerUnit)
                : undefined,
            name:
              i === 0 && data.name
                ? data.name
                : `${data.name || 'default'}-${Math.random().toString(36).slice(2, 8)}`,
          })
          if (result.success) {
            successCount++
          } else {
            handleServerError(result, t(ERROR_MESSAGES.CREATE_FAILED))
            break
          }
        }

        if (successCount > 0) {
          toast.success(
            t('Successfully created {{count}} API Key(s)', {
              count: successCount,
            })
          )
          onOpenChange(false)
          triggerRefresh()
        }
      }
    } catch (error) {
      handleServerError(error, t(ERROR_MESSAGES.UNEXPECTED))
    } finally {
      setIsSubmitting(false)
    }
  }

  const onInvalid: SubmitErrorHandler<ApiKeyFormValues> = () => {
    toast.error(t('Please fix the highlighted fields before saving'))
  }

  const handleSetExpiry = (months: number, days: number, hours: number) => {
    if (months === 0 && days === 0 && hours === 0) {
      form.setValue('expired_time', null)
      return
    }

    const now = new Date()
    now.setMonth(now.getMonth() + months)
    now.setDate(now.getDate() + days)
    now.setHours(now.getHours() + hours)

    form.setValue('expired_time', now)
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        className={sideDrawerContentClassName('max-w-none sm:!max-w-[620px]')}
      >
        <SheetHeader className={sideDrawerHeaderClassName()}>
          <SheetTitle>
            {isUpdate ? t('Update API Key') : t('Create API Key')}
          </SheetTitle>
          <SheetDescription>
            {isUpdate
              ? t('Update the API key by providing necessary info.')
              : t('Add a new API key by providing necessary info.')}
          </SheetDescription>
        </SheetHeader>
        <Form {...form}>
          <form
            id='api-key-form'
            onSubmit={form.handleSubmit(onSubmit, onInvalid)}
            aria-busy={!isFormInitialized}
            inert={!isFormInitialized || isSubmitting ? true : undefined}
            className={sideDrawerFormClassName('gap-5')}
          >
            <SideDrawerSection>
              <SideDrawerSectionHeader
                title={t('Basic Information')}
                description={t('Set API key basic information')}
                icon={<KeyRound className='size-4' />}
                iconTone='info'
              />
              <FormField
                control={form.control}
                name='name'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Name')}</FormLabel>
                    <FormControl>
                      <Input {...field} placeholder={t('Enter a name')} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='group'
                render={() => (
                  <FormItem>
                    <FormLabel>{t('Group')}</FormLabel>
                    <FormControl>
                      <ApiKeyGroupsMultiCombobox
                        options={groups}
                        value={selectedGroups}
                        onValueChange={handleGroupsChange}
                        maxCount={maxAutoGroups}
                        placeholder={t('Select a group')}
                      />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'Supports selecting multiple groups. This API key can access channels in all selected groups.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='expired_time'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Expiration Time')}</FormLabel>
                    <div className='grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center'>
                      <FormControl>
                        <DateTimePicker
                          value={field.value ?? undefined}
                          onChange={(date) => field.onChange(date ?? null)}
                          placeholder={t('Never expires')}
                          className='min-w-0 [&_input[type=time]]:w-24 sm:[&_input[type=time]]:w-32'
                        />
                      </FormControl>
                      <div className='grid grid-cols-4 gap-2 sm:flex'>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          className='px-2 text-xs sm:px-3 sm:text-sm'
                          onClick={() => handleSetExpiry(0, 0, 0)}
                        >
                          {t('Never')}
                        </Button>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          className='px-2 text-xs sm:px-3 sm:text-sm'
                          onClick={() => handleSetExpiry(1, 0, 0)}
                        >
                          {t('1 Month')}
                        </Button>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          className='px-2 text-xs sm:px-3 sm:text-sm'
                          onClick={() => handleSetExpiry(0, 1, 0)}
                        >
                          {t('1 Day')}
                        </Button>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          className='px-2 text-xs sm:px-3 sm:text-sm'
                          onClick={() => handleSetExpiry(0, 0, 1)}
                        >
                          {t('1 Hour')}
                        </Button>
                      </div>
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {!isUpdate && (
                <FormField
                  control={form.control}
                  name='tokenCount'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Quantity')}</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          type='number'
                          min='1'
                          placeholder={t('Number of keys to create')}
                          onChange={(e) =>
                            field.onChange(
                              Number.parseInt(e.target.value, 10) || 1
                            )
                          }
                        />
                      </FormControl>
                      <FormDescription>
                        {t(
                          'Create multiple API keys at once (random suffix will be added to names)'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}
            </SideDrawerSection>

            {isUpdate && (
              <SideDrawerSection>
                <SideDrawerSectionHeader
                  title='计费设置'
                  description='修改 Token 包大小或钱包余额（充值 / 调整）'
                  icon={<KeyRound className='size-4' />}
                  iconTone='warning'
                />
                {!billingStatus ? (
                  <p className='text-muted-foreground text-xs'>正在加载计费状态...</p>
                ) : billingStatus.billing_mode === 'token_pack' ? (
                  <div className='grid gap-3'>
                    <div className='bg-muted/40 rounded-md border px-3 py-2 text-xs'>
                      <div className='flex flex-wrap gap-x-4 gap-y-1 tabular-nums'>
                        <span>
                          当前总额：{formatM(Number(billingStatus.token_pack_total ?? 0))}
                        </span>
                        <span>已用：{formatM(Number(billingStatus.token_pack_used ?? 0))}</span>
                        <span>
                          剩余：
                          {formatM(
                            Math.max(
                              0,
                              Number(billingStatus.token_pack_total ?? 0) -
                                Number(billingStatus.token_pack_used ?? 0)
                            )
                          )}
                        </span>
                      </div>
                    </div>
                    <label className='grid gap-1.5'>
                      <span className='text-sm font-medium'>修改 Token 包总额</span>
                      <div className='relative'>
                        <Input
                          value={packMText}
                          onChange={(event) => {
                            let raw = event.target.value.replace(/[^\d.]/g, '')
                            raw = raw.replace(/^0+(?=\d)/, '')
                            setPackMText(raw)
                          }}
                          className='pr-8 tabular-nums'
                        />
                        <span className='text-muted-foreground pointer-events-none absolute inset-y-0 right-2 flex items-center text-xs'>
                          M
                        </span>
                      </div>
                      <span className='text-muted-foreground text-[11px]'>
                        调整后剩余约{' '}
                        {formatM(
                          Math.max(
                            0,
                            fromM(Number(packMText) || 0) -
                              Number(billingStatus.token_pack_used ?? 0)
                          )
                        )}
                        （保持已用量不变，相当于给 Token 包扩容/缩容）
                      </span>
                    </label>
                    <label className='grid gap-1.5'>
                      <span className='flex items-center justify-between text-sm font-medium'>
                        <span>缓存计入比例</span>
                        <span className='text-muted-foreground text-[11px] tabular-nums'>
                          {Math.round((packCacheRatio || 0) * 100)}%
                        </span>
                      </span>
                      <Input
                        type='number'
                        min={0}
                        max={1}
                        step={0.05}
                        value={packCacheRatio}
                        onChange={(event) =>
                          setPackCacheRatio(
                            Math.max(0, Math.min(1, Number(event.target.value) || 0))
                          )
                        }
                        className='tabular-nums'
                      />
                      <span className='text-muted-foreground text-[11px]'>
                        输入/输出 100% 计入，缓存读取按该比例折算
                      </span>
                    </label>
                  </div>
                ) : billingStatus.billing_mode === 'wallet' ? (
                  <div className='grid gap-3'>
                    <div className='bg-muted/40 rounded-md border px-3 py-2 text-xs'>
                      <div className='flex flex-wrap gap-x-4 gap-y-1 tabular-nums'>
                        <span>
                          当前余额：
                          {formatQuotaWithCurrency(Number(billingStatus.wallet_balance ?? 0))}
                        </span>
                        <span>
                          约 ${Number(billingStatus.wallet_balance_usd ?? 0).toFixed(4)}
                        </span>
                      </div>
                    </div>
                    <label className='grid gap-1.5'>
                      <span className='text-sm font-medium'>充值 / 调整金额（USD）</span>
                      <div className='relative'>
                        <span className='text-muted-foreground pointer-events-none absolute inset-y-0 left-2 flex items-center text-xs'>
                          $
                        </span>
                        <Input
                          type='number'
                          step={0.01}
                          value={walletUsdText}
                          onChange={(event) => setWalletUsdText(event.target.value)}
                          placeholder='正数充值，负数扣减'
                          className='pl-6 tabular-nums'
                        />
                      </div>
                      <span className='text-muted-foreground text-[11px]'>
                        调整后余额约{' '}
                        {formatQuotaWithCurrency(
                          Math.max(
                            0,
                            Number(billingStatus.wallet_balance ?? 0) +
                              Math.round((Number(walletUsdText) || 0) * quotaPerUnit)
                          )
                        )}
                        ；留 0 表示不调整
                      </span>
                    </label>
                  </div>
                ) : (
                  <p className='text-muted-foreground text-xs'>
                    当前为套餐窗口模式，请在密钥列表的「设置计费模式」中调整套餐。
                  </p>
                )}
              </SideDrawerSection>
            )}

            <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
              <SideDrawerSection>
                <CollapsibleTrigger
                  render={
                    <button
                      type='button'
                      className='hover:bg-muted/40 flex w-full items-center gap-3 rounded-md py-1.5 text-left transition-colors'
                    />
                  }
                >
                  <SideDrawerSectionHeader
                    className='flex-1'
                    title={t('Advanced Settings')}
                    description={t('Set API key access restrictions')}
                    icon={<Settings2 className='size-4' />}
                  />
                  <ChevronDown
                    className={cn(
                      'text-muted-foreground size-4 shrink-0 transition-transform',
                      advancedOpen && 'rotate-180'
                    )}
                  />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className='flex flex-col gap-4 pt-2'>
                    <FormField
                      control={form.control}
                      name='model_limits'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('Model Limits')}</FormLabel>
                          <FormControl>
                            <MultiSelect
                              options={models.map((m) => ({
                                label: m,
                                value: m,
                              }))}
                              selected={field.value}
                              onChange={field.onChange}
                              placeholder={t(
                                'Select models (empty for allow all)'
                              )}
                            />
                          </FormControl>
                          <FormDescription>
                            {t('Limit which models can be used with this key')}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name='allow_ips'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>
                            {t('IP Whitelist (supports CIDR)')}
                          </FormLabel>
                          <FormControl>
                            <Textarea
                              {...field}
                              className='min-h-20 resize-none'
                              placeholder={t(
                                'One IP per line (empty for no restriction)'
                              )}
                              rows={3}
                            />
                          </FormControl>
                          <FormDescription>
                            {t(
                              'Do not over-trust this feature. IP may be spoofed. Please use with nginx, CDN and other gateways.'
                            )}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                  </div>
                </CollapsibleContent>
              </SideDrawerSection>
            </Collapsible>

            {!isUpdate && (
              <SideDrawerSection>
                <SideDrawerSectionHeader
                  title='计费模式（必选）'
                  description='每个密钥同一时间只能启用一种计费模式'
                  icon={<KeyRound className='size-4' />}
                  iconTone='warning'
                />
                <div className='grid gap-3'>
                  <div className='grid grid-cols-3 gap-2'>
                    {([
                      ['plan', '套餐窗口', '5h/1d/7d/30d 周期限额'],
                      ['token_pack', '一次性 Token 包', '固定额度用完为止'],
                      ['wallet', '钱包余额', '按模型价格扣减余额'],
                    ] as const).map(([value, label, hint]) => (
                      <button
                        key={value}
                        type='button'
                        onClick={() => setBillingMode(value)}
                        className={`rounded-md border px-2 py-2 text-left text-xs transition ${
                          billingMode === value
                            ? 'border-primary bg-primary/5'
                            : 'hover:bg-muted/50'
                        }`}
                      >
                        <div className='font-medium'>{label}</div>
                        <div className='text-muted-foreground mt-0.5 text-[10px]'>{hint}</div>
                      </button>
                    ))}
                  </div>

                  {billingMode === 'plan' && (
                    <>
                      <div className='grid gap-1.5'>
                        <span className='text-sm font-medium'>
                          {t('Plan')} <span className='text-destructive'>*</span>
                        </span>
                        <div className='grid gap-1.5 sm:grid-cols-2'>
                          {plans.length === 0 ? (
                            <span className='text-muted-foreground text-xs'>
                              {t('No plans yet')} — {t('请先到「套餐」页创建')}
                            </span>
                          ) : (
                            plans.map((plan) => (
                              <button
                                key={plan.id}
                                type='button'
                                disabled={plan.status !== 1}
                                onClick={() => setPlanId(plan.id)}
                                className={`rounded-md border px-3 py-2 text-left text-xs transition ${
                                  planId === plan.id
                                    ? 'border-primary bg-primary/5'
                                    : 'hover:bg-muted/50'
                                } ${plan.status !== 1 ? 'opacity-50' : ''}`}
                              >
                                <div className='font-medium'>{plan.title}</div>
                                <div className='text-muted-foreground mt-0.5 tabular-nums'>
                                  {[
                                    plan.window_5h > 0 ? `5h: ${formatM(plan.window_5h)}` : '',
                                    plan.window_1d > 0 ? `1d: ${formatM(plan.window_1d)}` : '',
                                    plan.window_7d > 0 ? `7d: ${formatM(plan.window_7d)}` : '',
                                    plan.window_30d > 0 ? `30d: ${formatM(plan.window_30d)}` : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' · ') || t('Unlimited')}
                                </div>
                              </button>
                            ))
                          )}
                        </div>
                      </div>

                      <div className='grid gap-1.5'>
                        <span className='flex items-center justify-between'>
                          <span className='text-sm font-medium'>{t('Valid period')}</span>
                          <span className='text-muted-foreground text-[11px] tabular-nums'>
                            {forever ? t('Never expires') : `${t('Equals')} ${planDays} ${t('days')}`}
                          </span>
                        </span>
                        <div className='flex gap-2'>
                          {!forever && (
                            <Input
                              type='number'
                              min={1}
                              value={validValue}
                              onChange={(event) =>
                                setValidValue(Math.max(1, Number(event.target.value) || 1))
                              }
                              className='h-8 tabular-nums'
                            />
                          )}
                          <select
                            value={validUnit}
                            onChange={(event) => {
                              const next = event.target.value as typeof validUnit
                              const nextDays =
                                next === 'day' ? 1 : next === 'month' ? 30 : next === 'year' ? 365 : 0
                              if (nextDays > 0 && unitDays > 0) {
                                setValidValue(
                                  Math.max(1, Math.round((validValue * unitDays) / nextDays))
                                )
                              }
                              setValidUnit(next)
                            }}
                            className='border-border bg-background h-8 rounded-md border px-2 text-sm'
                          >
                            <option value='day'>{t('Day(s)')}</option>
                            <option value='month'>{t('Month(s)')}</option>
                            <option value='year'>{t('Year(s)')}</option>
                            <option value='forever'>{t('Unlimited (never expires)')}</option>
                          </select>
                        </div>
                      </div>
                    </>
                  )}

                  {billingMode === 'token_pack' && (
                    <>
                      <label className='grid gap-1.5'>
                        <span className='text-sm font-medium'>Token 包总额</span>
                        <div className='relative'>
                          <Input
                            value={packMText}
                            onChange={(event) => {
                              let raw = event.target.value.replace(/[^\d.]/g, '')
                              raw = raw.replace(/^0+(?=\d)/, '')
                              setPackMText(raw)
                            }}
                            className='pr-8 tabular-nums'
                          />
                          <span className='text-muted-foreground pointer-events-none absolute inset-y-0 right-2 flex items-center text-xs'>
                            M
                          </span>
                        </div>
                        <span className='text-muted-foreground text-[11px]'>
                          固定额度，用完为止；约 {formatM(fromM(Number(packMText) || 0))}
                        </span>
                      </label>
                      <label className='grid gap-1.5'>
                        <span className='flex items-center justify-between text-sm font-medium'>
                          <span>缓存计入比例</span>
                          <span className='text-muted-foreground text-[11px] tabular-nums'>
                            {Math.round((packCacheRatio || 0) * 100)}%
                          </span>
                        </span>
                        <Input
                          type='number'
                          min={0}
                          max={1}
                          step={0.05}
                          value={packCacheRatio}
                          onChange={(event) =>
                            setPackCacheRatio(
                              Math.max(0, Math.min(1, Number(event.target.value) || 0))
                            )
                          }
                          className='tabular-nums'
                        />
                        <span className='text-muted-foreground text-[11px]'>
                          输入/输出 100% 计入，缓存读取按该比例折算（0.05 = 5%）
                        </span>
                      </label>
                    </>
                  )}

                  {billingMode === 'wallet' && (
                    <label className='grid gap-1.5'>
                      <span className='text-sm font-medium'>钱包余额（USD）</span>
                      <div className='relative'>
                        <span className='text-muted-foreground pointer-events-none absolute inset-y-0 left-2 flex items-center text-xs'>
                          $
                        </span>
                        <Input
                          type='number'
                          min={0}
                          step={0.01}
                          value={walletUsdText}
                          onChange={(event) => setWalletUsdText(event.target.value)}
                          className='pl-6 tabular-nums'
                        />
                      </div>
                      <span className='text-muted-foreground text-[11px]'>
                        初始余额约{' '}
                        {formatQuotaWithCurrency(
                          Math.round((Number(walletUsdText) || 0) * quotaPerUnit)
                        )}
                        ；按模型价格实时扣减
                      </span>
                    </label>
                  )}
                </div>
              </SideDrawerSection>
            )}
          </form>
        </Form>
        <SheetFooter className={sideDrawerFooterClassName()}>
          <SheetClose
            render={<Button variant='outline' className='w-full sm:w-auto' />}
          >
            {t('Close')}
          </SheetClose>
          <Button
            type='button'
            onClick={form.handleSubmit(onSubmit, onInvalid)}
            disabled={!isFormInitialized || isSubmitting}
            className='w-full sm:w-auto'
          >
            {isSubmitting ? t('Saving...') : t('Save changes')}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
