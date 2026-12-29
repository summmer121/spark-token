import { RotateCcw, Sparkles } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Slider } from '@/components/ui/slider'
import {
  DASHBOARD_ANIMATION_MODE_OPTIONS,
  DEFAULT_DASHBOARD_ANIMATION_DURATION_MS,
  MAX_DASHBOARD_ANIMATION_DURATION_MS,
  MIN_DASHBOARD_ANIMATION_DURATION_MS,
} from '@/features/dashboard/constants'
import type {
  DashboardAnimationMode,
  DashboardChartPreferences,
} from '@/features/dashboard/types'

interface AnimationSettingsProps {
  mode: DashboardAnimationMode
  durationMs: number
  onChange: (next: Pick<DashboardChartPreferences, 'animationMode' | 'animationDurationMs'>) => void
}

/** 数据看板右上角的动画设置：模式 + 时长。 */
export function AnimationSettings({
  mode,
  durationMs,
  onChange,
}: AnimationSettingsProps) {
  const { t } = useTranslation()
  const activeOption =
    DASHBOARD_ANIMATION_MODE_OPTIONS.find((option) => option.value === mode) ??
    DASHBOARD_ANIMATION_MODE_OPTIONS[2]
  const isOff = mode === 'off' || durationMs <= 0

  const changeMode = (nextMode: DashboardAnimationMode) => {
    onChange({
      animationMode: nextMode,
      animationDurationMs:
        nextMode === 'off'
          ? durationMs
          : Math.max(durationMs, MIN_DASHBOARD_ANIMATION_DURATION_MS),
    })
  }

  const changeDuration = (nextDuration: number) => {
    const clamped = Math.min(
      MAX_DASHBOARD_ANIMATION_DURATION_MS,
      Math.max(MIN_DASHBOARD_ANIMATION_DURATION_MS, Math.round(nextDuration / 20) * 20)
    )
    onChange({
      animationMode: mode === 'off' ? 'standard' : mode,
      animationDurationMs: clamped,
    })
  }

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='h-9 gap-1.5 px-2.5 text-xs'
            aria-label={t('Animation settings')}
            title={t('Animation settings')}
          />
        }
      >
        <Sparkles className='size-3.5' />
        <span className='hidden sm:inline'>{t('Animation settings')}</span>
        <span className='text-muted-foreground hidden text-[10px] md:inline'>
          {t(activeOption.labelKey)}
        </span>
      </PopoverTrigger>
      <PopoverContent
        align='end'
        side='bottom'
        sideOffset={6}
        className='w-[min(22rem,calc(100vw-2rem))] gap-3 p-3'
      >
        <PopoverHeader className='gap-1'>
          <div className='text-sm font-semibold'>{t('Animation settings')}</div>
          <p className='text-muted-foreground text-xs'>
            {t('Control transitions and hover animations on the dashboard.')}
          </p>
        </PopoverHeader>

        <div className='space-y-1.5'>
          <div className='text-muted-foreground text-[11px] font-medium'>
            {t('Animation mode')}
          </div>
          <div className='grid grid-cols-2 gap-1.5'>
            {DASHBOARD_ANIMATION_MODE_OPTIONS.map((option) => {
              const selected = option.value === mode
              return (
                <button
                  key={option.value}
                  type='button'
                  onClick={() => changeMode(option.value)}
                  aria-pressed={selected}
                  className={`rounded-md border px-2.5 py-2 text-left transition-colors ${
                    selected
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'hover:border-primary/50 hover:bg-muted/40'
                  }`}
                >
                  <div className='text-xs font-medium'>{t(option.labelKey)}</div>
                  <div className='text-muted-foreground mt-0.5 text-[10px] leading-snug'>
                    {t(option.hintKey)}
                  </div>
                </button>
              )
            })}
          </div>
        </div>

        <div className='space-y-2'>
          <div className='flex items-center justify-between gap-2'>
            <span className='text-muted-foreground text-[11px] font-medium'>
              {t('Animation duration')}
            </span>
            <span className='font-mono text-xs tabular-nums'>
              {isOff ? t('Off') : `${durationMs} ms`}
            </span>
          </div>
          <Slider
            min={MIN_DASHBOARD_ANIMATION_DURATION_MS}
            max={MAX_DASHBOARD_ANIMATION_DURATION_MS}
            step={20}
            disabled={mode === 'off'}
            value={[durationMs]}
            onValueChange={(value) => {
              const next = Array.isArray(value) ? value[0] : value
              if (typeof next === 'number') changeDuration(next)
            }}
          />
          <div className='text-muted-foreground flex justify-between font-mono text-[10px] tabular-nums'>
            <span>{MIN_DASHBOARD_ANIMATION_DURATION_MS} ms</span>
            <span>{MAX_DASHBOARD_ANIMATION_DURATION_MS} ms</span>
          </div>
        </div>

        <div className='flex justify-end border-t pt-2'>
          <Button
            type='button'
            variant='ghost'
            size='sm'
            className='h-7 gap-1 text-xs'
            onClick={() =>
              onChange({
                animationMode: 'standard',
                animationDurationMs: DEFAULT_DASHBOARD_ANIMATION_DURATION_MS,
              })
            }
          >
            <RotateCcw className='size-3' />
            {t('Reset animation settings')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
