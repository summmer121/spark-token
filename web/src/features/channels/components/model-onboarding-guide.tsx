import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import {
  ArrowDown,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  DollarSign,
  Layers,
  Loader2,
  PlugZap,
  RefreshCw,
  Users,
} from 'lucide-react'
import { useMemo, useState } from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { useCanEditModelPricing } from '@/features/model-pricing/api'
import { fetchModelGroups } from '@/features/model-groups/api'
import { getModels } from '@/features/models/api'
import { useModels } from '@/features/models/components/models-provider'
import type { Model } from '@/features/models/types'
import { fetchAdminUsers } from '@/features/users/api'
import { ROLE } from '@/lib/roles'
import { requireServerSuccess } from '@/lib/server-error-message'

import { getChannels } from '../api'
import { channelsQueryKeys } from '../lib'
import { useChannels } from './channels-provider'

const COLLAPSED_STORAGE_KEY = 'models-onboarding-guide-collapsed'

type GuideStep = {
  id: string
  title: string
  description: string
  summary: string
  complete: boolean
  active: boolean
  statusLabel: string
  actionLabel?: string
  actionHint?: string
  onAction?: () => void
  actionDisabled?: boolean
}

export function ModelOnboardingGuide() {
  const navigate = useNavigate()
  const canPrice = useCanEditModelPricing()
  const {
    setCurrentRow: setCurrentChannel,
    setOpen: setChannelOpen,
  } = useChannels()
  const { setCurrentRow: setModelRow, setOpen: setModelOpen } = useModels()
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem(COLLAPSED_STORAGE_KEY) === '1'
  )

  const channelsQuery = useQuery({
    queryKey: [...channelsQueryKeys.lists(), 'onboarding-guide'],
    retry: false,
    refetchInterval: 20000,
    queryFn: async () => {
      try {
        const body = requireServerSuccess(
          await getChannels({ p: 1, page_size: 1000 })
        )
        const items = body.data?.items ?? []
        const models = new Set<string>()
        items.forEach((channel) => {
          channel.models
            .split(',')
            .map((name) => name.trim())
            .filter(Boolean)
            .forEach((name) => models.add(name))
        })
        return {
          total: body.data?.total ?? items.length,
          enabled: items.filter((channel) => channel.status === 1).length,
          models: Array.from(models),
        }
      } catch {
        return { total: 0, enabled: 0, models: [] as string[] }
      }
    },
  })

  const modelsQuery = useQuery({
    queryKey: ['models', 'onboarding-guide'],
    retry: false,
    refetchInterval: 20000,
    queryFn: async () => {
      try {
        const body = requireServerSuccess(
          await getModels({
            include_channel_models: true,
            p: 1,
            page_size: 1000,
          })
        )
        return body.data?.items ?? []
      } catch {
        return [] as Model[]
      }
    },
  })

  const groupsQuery = useQuery({
    queryKey: ['model-groups', 'onboarding-guide'],
    retry: false,
    refetchInterval: 20000,
    queryFn: async () => {
      try {
        return await fetchModelGroups()
      } catch {
        return { groups: [], models: [], channels: [], groupNames: [] }
      }
    },
  })

  const usersQuery = useQuery({
    queryKey: ['admin-users', 'onboarding-guide'],
    retry: false,
    refetchInterval: 20000,
    queryFn: async () => {
      try {
        return await fetchAdminUsers({ page: 1, pageSize: 1000 })
      } catch {
        return { items: [], total: 0 }
      }
    },
  })

  const loading =
    channelsQuery.isLoading ||
    modelsQuery.isLoading ||
    groupsQuery.isLoading ||
    usersQuery.isLoading

  const refreshAll = () => {
    void channelsQuery.refetch()
    void modelsQuery.refetch()
    void groupsQuery.refetch()
    void usersQuery.refetch()
  }

  const toggleCollapsed = () => {
    setCollapsed((current) => {
      const next = !current
      localStorage.setItem(COLLAPSED_STORAGE_KEY, next ? '1' : '0')
      return next
    })
  }

  const {
    channelsTotal,
    enabledChannels,
    channelModelCount,
    modelsTotal,
    unpricedModels,
    configuredGroups,
    groupNamesCount,
    ordinaryUsers,
    boundUsers,
  } = useMemo(() => {
    const channels = channelsQuery.data ?? {
      total: 0,
      enabled: 0,
      models: [],
    }
    const models = modelsQuery.data ?? []
    const groupData = groupsQuery.data ?? {
      groups: [],
      models: [],
      channels: [],
      groupNames: [],
    }
    const configured = groupData.groups.filter(
      (group) => group.models.length > 0
    )
    const configuredNames = new Set(configured.map((group) => group.name))
    const unpriced = models.filter(
      (model) => model.name_rule === 0 && model.no_price_disabled
    )
    const users = (usersQuery.data?.items ?? []).filter(
      (user) => user.role < ROLE.ADMIN
    )
    const bound = users.filter((user) =>
      (user.auto_groups ?? []).some((name) => configuredNames.has(name))
    )

    return {
      channelsTotal: channels.total,
      enabledChannels: channels.enabled,
      channelModelCount: channels.models.length,
      modelsTotal: models.length,
      unpricedModels: unpriced,
      configuredGroups: configured,
      groupNamesCount: groupData.groupNames.length,
      ordinaryUsers: usersQuery.data?.total ?? users.length,
      boundUsers: bound.length,
    }
  }, [
    channelsQuery.data,
    modelsQuery.data,
    groupsQuery.data,
    usersQuery.data,
  ])

  const firstUnpriced = unpricedModels[0]

  const steps: GuideStep[] = [
    {
      id: 'access',
      title: '接入模型',
      description:
        '就在本页下方的渠道列表新增并启用一个可用渠道，勾选需要对外提供的模型。只有渠道里已启用的模型，才能进入后续的定价和分组。',
      summary:
        channelsTotal === 0
          ? '还没有接入任何渠道'
          : enabledChannels === 0
            ? `已有 ${channelsTotal} 个渠道，但都未启用`
            : channelModelCount === 0
              ? `已启用 ${enabledChannels} 个渠道，但还没有勾选模型`
              : `已启用 ${enabledChannels} 个渠道，共 ${channelModelCount} 个模型`,
      complete:
        channelsTotal > 0 && enabledChannels > 0 && channelModelCount > 0,
      active: false,
      statusLabel: '',
      actionLabel: channelsTotal === 0 ? '新建渠道' : '查看渠道配置',
      onAction: () => {
        if (channelsTotal === 0) {
          setCurrentChannel(null)
          setChannelOpen('create-channel')
          return
        }
        document
          .getElementById('channels-section-content')
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      },
    },
    {
      id: 'pricing',
      title: '配置模型定价',
      description:
        '每个对外模型都必须有价格。未配置价格的模型会被系统自动置为「无价格禁用」，模型列表、用户可用模型和调用接口都会拦截；保存定价后自动恢复。',
      summary: !canPrice
        ? '模型定价仅超级管理员可编辑，请联系超级管理员完成'
        : modelsTotal === 0
          ? '等待先接入模型'
          : unpricedModels.length > 0
            ? `${unpricedModels.length} / ${modelsTotal} 个模型还没有定价`
            : `${modelsTotal} 个模型均已定价`,
      complete: modelsTotal > 0 && unpricedModels.length === 0,
      active: false,
      statusLabel: '',
      actionLabel: firstUnpriced
        ? `去定价：${firstUnpriced.model_name}`
        : undefined,
      actionHint:
        canPrice && firstUnpriced
          ? '打开后保存定价，进度会自动刷新并进入下一步。'
          : undefined,
      onAction: firstUnpriced
        ? () => {
            setModelRow(firstUnpriced)
            setModelOpen('price-model')
          }
        : undefined,
      actionDisabled: !canPrice,
    },
    {
      id: 'groups',
      title: '设置模型分组',
      description:
        '在「模型分组」把模型勾成一份可见清单，例如 default / vip。分组决定用户能看到和调用哪些模型；没有加入分组保存的模型，用户无法使用。',
      summary:
        configuredGroups.length > 0
          ? `已配置 ${configuredGroups.length} 个分组（共 ${groupNamesCount} 个分组）`
          : groupNamesCount > 0
            ? `已有 ${groupNamesCount} 个分组，但还没有保存模型清单`
            : '还没有设置模型分组',
      complete: configuredGroups.length > 0,
      active: false,
      statusLabel: '',
      actionLabel: '去设置分组',
      onAction: () =>
        void navigate({
          to: '/models/$section',
          params: { section: 'groups' },
        }),
    },
    {
      id: 'users',
      title: '绑定用户分组',
      description:
        '到「用户管理」编辑普通用户或使用批量设置分组，把上一步的分组绑定给用户。绑定后，该用户的 API Key 才能调用对应分组内的模型。',
      summary:
        configuredGroups.length === 0
          ? '等待先设置模型分组'
          : ordinaryUsers === 0
            ? '还没有普通用户，请先创建用户并绑定分组'
            : boundUsers > 0
              ? `已绑定分组用户 ${boundUsers} 位`
              : `还有 ${ordinaryUsers} 位用户未绑定模型分组`,
      complete: configuredGroups.length > 0 && boundUsers > 0,
      active: false,
      statusLabel: '',
      actionLabel: '去用户管理',
      onAction: () => void navigate({ to: '/users' }),
    },
  ]

  const activeIndex = steps.findIndex((step) => !step.complete)
  const completed = steps.filter((step) => step.complete).length
  const allDone = activeIndex === -1
  const finalSteps = steps.map((step, index) => ({
    ...step,
    active: index === activeIndex,
    statusLabel:
      step.complete && index !== activeIndex
        ? '已完成'
        : index === activeIndex
          ? '当前步骤'
          : '待开始',
  }))

  return (
    <Card className='border-primary/20 bg-primary/[0.025] shrink-0 gap-0 shadow-xs'>
      <CardHeader className='gap-1 px-4 py-3'>
        <div className='flex flex-wrap items-center gap-2'>
          <CardTitle className='flex items-center gap-2 text-base'>
            <span className='bg-primary/10 text-primary flex size-7 items-center justify-center rounded-lg'>
              <ArrowDown className='size-4' />
            </span>
            模型接入引导
          </CardTitle>
          <Badge variant={allDone ? 'default' : 'secondary'} className='ml-1'>
            {completed} / {steps.length} 已完成
          </Badge>
          {loading && (
            <Loader2 className='text-muted-foreground size-3.5 animate-spin' />
          )}
          <div className='ml-auto flex items-center gap-1'>
            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='text-muted-foreground h-7 gap-1 px-2 text-xs'
              onClick={refreshAll}
              disabled={loading}
            >
              <RefreshCw className='size-3.5' />
              刷新状态
            </Button>
            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='text-muted-foreground h-7 gap-1 px-2 text-xs'
              onClick={toggleCollapsed}
            >
              {collapsed ? (
                <>
                  <ChevronDown className='size-3.5' />
                  展开引导
                </>
              ) : (
                <>
                  <ChevronUp className='size-3.5' />
                  收起
                </>
              )}
            </Button>
          </div>
        </div>
        {!collapsed && (
          <CardDescription className='text-xs leading-relaxed'>
            按下面 4 步从上到下完成：<b>接入模型 → 配置定价 → 设置分组 → 绑定用户</b>。
            每一步完成后会自动检查并进入下一步；状态自动刷新，也可以随时点击「刷新状态」。
          </CardDescription>
        )}
      </CardHeader>

      {!collapsed && (
        <CardContent className='px-4 pb-4'>
          {allDone ? (
            <div className='mb-3 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300'>
              <Check className='size-4' />
              四步已全部完成：模型已接入、已定价、已分组，并且已有用户绑定分组。
            </div>
          ) : (
            <div className='text-muted-foreground mb-3 flex items-center gap-1.5 text-xs'>
              <ArrowDown className='text-primary size-3.5' />
              当前请先完成第 {activeIndex + 1} 步：
              <span className='text-foreground font-medium'>
                {finalSteps[activeIndex]?.title}
              </span>
            </div>
          )}

          <div className='space-y-2'>
            {finalSteps.map((step, index) => {
              const isLast = index === finalSteps.length - 1
              const Icon =
                step.id === 'access'
                  ? PlugZap
                  : step.id === 'pricing'
                    ? DollarSign
                    : step.id === 'groups'
                      ? Layers
                      : Users
              return (
                <div key={step.id} className='relative'>
                  {!isLast && (
                    <span
                      aria-hidden
                      className={`bg-border absolute top-8 left-[15px] h-[calc(100%-4px)] w-px ${
                        step.complete ? 'bg-primary/40' : ''
                      }`}
                    />
                  )}
                  <div
                    className={`relative flex items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors ${
                      step.active
                        ? 'border-primary/40 bg-background shadow-xs'
                        : step.complete
                          ? 'border-border/60 bg-background/40'
                          : 'border-border/50 bg-muted/15'
                    }`}
                  >
                    <span
                      className={`relative z-10 mt-0.5 flex size-[30px] shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${
                        step.complete
                          ? 'border-primary bg-primary text-primary-foreground'
                          : step.active
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-border bg-background text-muted-foreground'
                      }`}
                    >
                      {step.complete ? (
                        <Check className='size-4' />
                      ) : (
                        index + 1
                      )}
                    </span>
                    <div className='min-w-0 flex-1'>
                      <div className='flex flex-wrap items-center gap-2'>
                        <span className='flex items-center gap-1.5 text-sm font-semibold'>
                          <Icon className='text-muted-foreground size-3.5' />
                          {step.title}
                        </span>
                        <Badge
                          variant={
                            step.complete
                              ? 'default'
                              : step.active
                                ? 'secondary'
                                : 'outline'
                          }
                          className='h-5 px-1.5 text-[10px]'
                        >
                          {step.statusLabel}
                        </Badge>
                        {step.active && (
                          <span className='text-primary flex items-center gap-1 text-[11px]'>
                            <ArrowDown className='size-3' />
                            向下继续
                          </span>
                        )}
                      </div>
                      <p
                        className={`mt-1 text-xs ${
                          step.active
                            ? 'text-muted-foreground'
                            : 'text-muted-foreground/80'
                        }`}
                      >
                        {step.active ? step.description : step.summary}
                      </p>

                      {step.active && (
                        <div className='mt-2 flex flex-wrap items-center gap-2'>
                          <span className='bg-muted/60 text-foreground/80 inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs'>
                            <span className='text-muted-foreground'>当前状态：</span>
                            {step.summary}
                          </span>
                          {step.actionLabel && (
                            <Button
                              type='button'
                              size='sm'
                              className='h-8 gap-1.5 text-xs'
                              disabled={step.actionDisabled}
                              onClick={step.onAction}
                            >
                              {step.actionLabel}
                              <ArrowRight className='size-3.5' />
                            </Button>
                          )}
                          {step.actionHint && (
                            <span className='text-muted-foreground text-[11px]'>
                              {step.actionHint}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </CardContent>
      )}
    </Card>
  )
}
