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
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import { useState, useCallback, useEffect, useMemo, lazy, Suspense } from 'react'
import type { CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { FadeIn } from '@/components/page-transition'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ROLE } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { ModelsFilter } from './components/models/models-filter-dialog'
import { DEFAULT_TIME_GRANULARITY } from './constants'
import {
  buildDefaultDashboardFilters,
  getSavedChartPreferences,
  saveChartPreferences,
} from './lib'
import {
  type DashboardSectionId,
  DASHBOARD_DEFAULT_SECTION,
  DASHBOARD_SECTION_IDS,
} from './section-registry'
import type { DashboardAnimationMode, DashboardChartPreferences, DashboardFilters, QuotaDataItem, ModelMetric } from './types'
import { setChartMotionConfig } from './hooks/use-chart-motion'

const route = getRouteApi('/_authenticated/dashboard/$section')

type DaySelection = { key: string; start: number; end: number }

const LOG_STAT_CARD_FALLBACK_KEYS = [
  'count',
  'quota',
  'tokens',
  'cache-read',
  'cache-creation',
  'average-rpm',
  'average-tpm',
] as const
const PERFORMANCE_METRIC_FALLBACK_KEYS = [
  'success-rate',
  'average-latency',
  'throughput',
] as const
const PERFORMANCE_MODEL_FALLBACK_KEYS = [
  'primary-model',
  'secondary-model',
] as const

const LazyLogStatCards = lazy(() =>
  import('./components/models/log-stat-cards').then((m) => ({
    default: m.LogStatCards,
  }))
)

import { AnimationSettings } from './components/models/animation-settings'
import { ModelUsageCombo } from './components/models/model-usage-combo'
import { ModelShareDonut } from './components/models/model-share-donut'
import { ModelCacheHit } from './components/models/model-cache-hit'
import { ModelPerformanceTrend } from './components/models/model-performance-trend'
import { UsageOverviewContent } from '@/features/usage-overview'

import { ContextDistribution } from './components/models/context-distribution'
import { RangeQuickSwitch } from './components/models/range-quick-switch'
import { UserUsageCombo } from './components/models/user-usage-combo'



const LazyPerformanceOverview = lazy(() =>
  import('./components/models/performance-overview').then((m) => ({
    default: m.PerformanceOverview,
  }))
)

function LogStatCardsFallback() {
  return (
    <div className='overflow-hidden rounded-lg border'>
      <div className='divide-border/60 grid min-w-0 grid-cols-2 divide-x sm:grid-cols-3 lg:grid-cols-7'>
        {LOG_STAT_CARD_FALLBACK_KEYS.map((key, index) => (
          <div
            key={key}
            className={cn(
              'min-w-0 px-2.5 py-1.5 sm:px-3 sm:py-4 xl:px-4',
              index === LOG_STAT_CARD_FALLBACK_KEYS.length - 1 &&
                'col-span-2 sm:col-span-1'
            )}
          >
            <div className='flex items-center gap-1.5 sm:gap-2'>
              <Skeleton className='size-4 rounded-sm sm:size-7 sm:rounded-md' />
              <Skeleton className='h-4 w-16' />
            </div>
            <Skeleton className='mt-1 h-5 w-16 sm:mt-2 sm:h-7 sm:w-20' />
            <Skeleton className='mt-1 hidden h-3.5 w-28 md:block' />
          </div>
        ))}
      </div>
      <div className='border-t px-3 py-2'>
        <Skeleton className='h-4 w-full max-w-md' />
      </div>
    </div>
  )
}

function PerformanceOverviewFallback() {
  return (
    <div className='overflow-hidden rounded-lg border'>
      <div className='flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-5'>
        <div className='flex items-center gap-2'>
          <Skeleton className='h-4 w-24' />
        </div>
        {PERFORMANCE_METRIC_FALLBACK_KEYS.map((key) => (
          <div key={key} className='flex items-center gap-1.5'>
            <Skeleton className='h-3 w-14' />
            <Skeleton className='h-4 w-16' />
          </div>
        ))}
        <div className='ml-auto flex items-center gap-2'>
          {PERFORMANCE_MODEL_FALLBACK_KEYS.map((key) => (
            <Skeleton key={key} className='h-5 w-28 rounded-full' />
          ))}
        </div>
      </div>
    </div>
  )
}

const SECTION_META: Record<DashboardSectionId, { titleKey: string }> = {
  models: {
    titleKey: 'Model Call Analytics',
  },
  'token-data': {
    titleKey: 'Token Data',
  },
}

export function Dashboard() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const params = route.useParams()
  const userRole = useAuthStore((state) => state.auth.user?.role)
  const activeSection = (params.section ??
    DASHBOARD_DEFAULT_SECTION) as DashboardSectionId

  const [modelData, setModelData] = useState<QuotaDataItem[]>([])
  const [dataLoading, setDataLoading] = useState(false)
  const [chartPreferences, setChartPreferences] =
    useState<DashboardChartPreferences>(() => getSavedChartPreferences())
  const [modelFilters, setModelFilters] = useState<DashboardFilters>(() =>
    buildDefaultDashboardFilters(getSavedChartPreferences())
  )
  // Which dimension the model charts show: cost, tokens or requests. Token
  // volume is the default because "消耗" reads as usage, not spend.
  const [modelMetric, setModelMetric] = useState<ModelMetric>('tokens')
  // 图表联动：点击消耗分布柱选择某一天；点击模型图例/占比/缓存行选择模型。
  const [selectedDay, setSelectedDay] = useState<DaySelection | null>(null)
  const [selectedModel, setSelectedModel] = useState<string | null>(null)
  const [selectedUser, setSelectedUser] = useState<string | null>(null)

  const animationMode: DashboardAnimationMode =
    chartPreferences.animationMode ?? 'standard'
  const animationDurationMs = chartPreferences.animationDurationMs ?? 180
  const motionDisabled = animationMode === 'off' || animationDurationMs <= 0

  useEffect(() => {
    setChartMotionConfig({
      mode: animationMode,
      durationMs: animationDurationMs,
    })
  }, [animationMode, animationDurationMs])

  const handleAnimationChange = useCallback(
    (next: Partial<Pick<DashboardChartPreferences, 'animationMode' | 'animationDurationMs'>>) => {
      setChartPreferences((prev) => {
        const updated: DashboardChartPreferences = {
          ...prev,
          animationMode: next.animationMode ?? prev.animationMode ?? 'standard',
          animationDurationMs:
            next.animationDurationMs ?? prev.animationDurationMs ?? 180,
        }
        saveChartPreferences(updated)
        return updated
      })
    },
    []
  )

  // 用户图与模型图共用同一时间窗：优先用筛选器的起始时间，退回到数据里的最早一条。
  const modelWindowStart = useMemo(() => {
    const fromFilter = modelFilters.start_timestamp
    if (fromFilter instanceof Date && !Number.isNaN(fromFilter.getTime())) {
      return Math.floor(fromFilter.getTime() / 1000)
    }
    if (modelData.length === 0) return 0
    const stamps = modelData
      .map((row) => Number(row.created_at))
      .filter((value) => Number.isFinite(value) && value > 0)
    return stamps.length > 0 ? Math.min(...stamps) : 0
  }, [modelData, modelFilters.start_timestamp])

  const modelWindowEnd = useMemo(() => {
    const fromFilter = modelFilters.end_timestamp
    if (fromFilter instanceof Date && !Number.isNaN(fromFilter.getTime())) {
      return Math.floor(fromFilter.getTime() / 1000)
    }
    return 0
  }, [modelFilters.end_timestamp])

  const handleFilterChange = useCallback((filters: DashboardFilters) => {
    setModelFilters(filters)
    setSelectedDay(null)
    setSelectedModel(null)
    setSelectedUser(null)
  }, [])

  const handleResetFilters = useCallback(() => {
    setModelFilters(buildDefaultDashboardFilters(chartPreferences))
    setSelectedDay(null)
    setSelectedModel(null)
    setSelectedUser(null)
  }, [chartPreferences])

  const handleDataUpdate = useCallback(
    (data: QuotaDataItem[], loading: boolean) => {
      setModelData(data)
      setDataLoading(loading)
    },
    []
  )

  const handleChartPreferencesChange = useCallback(
    (preferences: DashboardChartPreferences) => {
      setChartPreferences(preferences)
      setModelFilters(buildDefaultDashboardFilters(preferences))
      setSelectedDay(null)
      setSelectedModel(null)
      setSelectedUser(null)
      saveChartPreferences(preferences)
    },
    []
  )

  const dayFilteredData = useMemo(() => {
    if (!selectedDay) return modelData
    return modelData.filter((row) => {
      const ts = Number(row.created_at ?? 0)
      return ts >= selectedDay.start && ts <= selectedDay.end
    })
  }, [modelData, selectedDay])

  const handleSelectDay = useCallback((selection: DaySelection) => {
    setSelectedDay((prev) => (prev?.key === selection.key ? null : selection))
  }, [])

  const handleSelectModel = useCallback((modelName: string) => {
    setSelectedModel((prev) => (prev === modelName ? null : modelName))
  }, [])

  const handleSelectUser = useCallback((username: string) => {
    setSelectedUser((prev) => (prev === username ? null : username))
  }, [])

  const meta = SECTION_META[activeSection] ?? SECTION_META.models
  const isAdmin = Boolean(userRole && userRole >= ROLE.ADMIN)
  const visibleSections = DASHBOARD_SECTION_IDS
  const handleSectionChange = useCallback(
    (section: string) => {
      void navigate({
        to: '/dashboard/$section',
        params: { section: section as DashboardSectionId },
      })
    },
    [navigate]
  )
  const showSectionTabs = visibleSections.length > 1
  const modelActions =
    activeSection === 'models' ? (
      <>
        <RangeQuickSwitch
          preferences={chartPreferences}
          onChange={handleChartPreferencesChange}
          granularity={modelFilters.time_granularity ?? chartPreferences.defaultTimeGranularity}
          onGranularityChange={(next) =>
            handleChartPreferencesChange({
              ...chartPreferences,
              defaultTimeGranularity: next,
            })
          }
        />
        <Tabs
          value={modelMetric}
          onValueChange={(value) => setModelMetric(value as ModelMetric)}
        >
          <TabsList>
            <TabsTrigger value='quota'>{t('Cost')}</TabsTrigger>
            <TabsTrigger value='tokens'>{t('Tokens')}</TabsTrigger>
            <TabsTrigger value='requests'>{t('Requests')}</TabsTrigger>
          </TabsList>
        </Tabs>
        <ModelsFilter
          preferences={chartPreferences}
          currentFilters={modelFilters}
          onFilterChange={handleFilterChange}
          onReset={handleResetFilters}
        />
        <AnimationSettings
          mode={animationMode}
          durationMs={animationDurationMs}
          onChange={handleAnimationChange}
        />
      </>
    ) : null
  const sectionActions = modelActions

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t(meta.titleKey)}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div
          className={cn('space-y-3 sm:space-y-4', motionDisabled && 'dashboard-motion-off')}
          style={
            {
              '--dashboard-anim-duration': `${animationDurationMs}ms`,
            } as CSSProperties
          }
        >
          <div className='flex flex-wrap items-center justify-between gap-1.5 sm:gap-2'>
            {showSectionTabs ? (
              <Tabs value={activeSection} onValueChange={handleSectionChange}>
                <TabsList className='max-w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto'>
                  {visibleSections.map((section) => (
                    <TabsTrigger key={section} value={section}>
                      {t(SECTION_META[section].titleKey)}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            ) : (
              <div />
            )}
            {sectionActions != null && (
              <div className='flex shrink-0 flex-wrap items-center gap-1.5 sm:gap-2'>
                {sectionActions}
              </div>
            )}
          </div>
          {activeSection === 'models' && (
            <>
              <FadeIn disabled={motionDisabled}>
                <Suspense fallback={<LogStatCardsFallback />}>
                  <LazyLogStatCards
                    filters={modelFilters}
                    onDataUpdate={handleDataUpdate}
                    selectedDay={selectedDay}
                    selectedModel={selectedModel}
                    selectedUser={selectedUser}
                  />
                </Suspense>
              </FadeIn>
              {isAdmin && (
                <FadeIn disabled={motionDisabled} delay={0.05}>
                  <Suspense fallback={<PerformanceOverviewFallback />}>
                    <LazyPerformanceOverview />
                  </Suspense>
                </FadeIn>
              )}
              <FadeIn disabled={motionDisabled} delay={0.09}>
                <div className='flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs'>
                  <span className='text-muted-foreground font-medium'>
                    {t('Linked filters')}
                  </span>
                  {!selectedDay && !selectedModel && !selectedUser ? (
                    <span className='text-muted-foreground/70'>
                      {t('Click a day bar, model legend, or user name to filter linked charts')}
                    </span>
                  ) : (
                    <>
                      {selectedDay && (
                        <button
                          type='button'
                          onClick={() => setSelectedDay(null)}
                          className='bg-primary/10 text-primary hover:bg-primary/20 inline-flex items-center gap-1 rounded-full px-2 py-0.5 transition-colors'
                        >
                          {t('Day')}: {selectedDay.key} ×
                        </button>
                      )}
                      {selectedModel && (
                        <button
                          type='button'
                          onClick={() => setSelectedModel(null)}
                          className='bg-primary/10 text-primary hover:bg-primary/20 inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono transition-colors'
                        >
                          {t('Model')}: {selectedModel} ×
                        </button>
                      )}
                      {selectedUser && (
                        <button
                          type='button'
                          onClick={() => setSelectedUser(null)}
                          className='bg-primary/10 text-primary hover:bg-primary/20 inline-flex items-center gap-1 rounded-full px-2 py-0.5 transition-colors'
                        >
                          {t('User')}: {selectedUser} ×
                        </button>
                      )}
                      <button
                        type='button'
                        onClick={() => {
                          setSelectedDay(null)
                          setSelectedModel(null)
                          setSelectedUser(null)
                        }}
                        className='text-muted-foreground hover:text-foreground ml-auto underline'
                      >
                        {t('Clear all')}
                      </button>
                    </>
                  )}
                </div>
              </FadeIn>
              <FadeIn disabled={motionDisabled} delay={0.1}>
                <div className='grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]'>
                  <ModelUsageCombo
                    data={modelData}
                    loading={dataLoading}
                    metric={modelMetric}
                    granularity={
                      modelFilters.time_granularity || DEFAULT_TIME_GRANULARITY
                    }
                    selectedDayKey={selectedDay?.key ?? null}
                    onSelectDay={handleSelectDay}
                    selectedModel={selectedModel}
                    onSelectModel={handleSelectModel}
                  />
                  <ContextDistribution
                    startTimestamp={selectedDay?.start ?? modelWindowStart}
                    endTimestamp={selectedDay?.end ?? modelWindowEnd}
                    modelName={selectedModel ?? undefined}
                    selectedUser={selectedUser}
                  />
                </div>
              </FadeIn>
              <FadeIn disabled={motionDisabled} delay={0.12}>
                <div className='grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-2'>
                  <UserUsageCombo
                    startTimestamp={selectedDay?.start ?? modelWindowStart}
                    endTimestamp={selectedDay?.end ?? modelWindowEnd}
                    modelName={selectedModel ?? undefined}
                    selectedUser={selectedUser}
                    onSelectUser={handleSelectUser}
                    metric={modelMetric}
                  />
                  <ModelCacheHit
                    data={dayFilteredData}
                    loading={dataLoading}
                    selectedModel={selectedModel}
                    onSelectModel={handleSelectModel}
                  />
                </div>
              </FadeIn>
              <FadeIn disabled={motionDisabled} delay={0.13}>
                <div className='grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-2'>
                  <ModelPerformanceTrend
                    startTimestamp={selectedDay?.start ?? modelWindowStart}
                    endTimestamp={selectedDay?.end ?? modelWindowEnd}
                    modelName={selectedModel ?? undefined}
                    selectedUser={selectedUser}
                  />
                  <ModelShareDonut
                    data={dayFilteredData}
                    metric={modelMetric}
                    loading={dataLoading}
                    selectedModel={selectedModel}
                    onSelectModel={handleSelectModel}
                  />
                </div>
              </FadeIn>
            </>
          )}
          {activeSection === 'token-data' && (
            <FadeIn disabled={motionDisabled}>
              <UsageOverviewContent />
            </FadeIn>
          )}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
