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
import { CalendarRange } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { TIME_GRANULARITY_OPTIONS } from '@/features/dashboard/constants'
import { resolvePreferenceRange } from '@/features/dashboard/lib'
import type {
  DashboardChartPreferences,
  DashboardRangeMode,
} from '@/features/dashboard/types'
import type { TimeGranularity } from '@/lib/time'

interface RangeQuickSwitchProps {
  preferences: DashboardChartPreferences
  onChange: (preferences: DashboardChartPreferences) => void
  granularity: TimeGranularity
  onGranularityChange: (granularity: TimeGranularity) => void
}

/** 颗粒度用独立文案，避免和上面的「周」撞名 */
const GRANULARITY_LABELS: Record<string, string> = {
  hour: 'Per hour',
  day: 'Per day',
  week: 'Per week',
}

const MODES: { value: DashboardRangeMode; label: string }[] = [
  { value: 'day', label: 'Daily' },
  { value: 'week', label: 'Weekly' },
  { value: 'month', label: 'Monthly' },
  { value: 'custom', label: 'Custom' },
]

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** 2026.12.12 00:00 */
function stamp(date: Date): string {
  if (Number.isNaN(date.getTime())) return '—'
  return `${date.getFullYear()}.${date.getMonth() + 1}.${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function toLocalInput(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function fromLocalInput(value: string): number {
  const time = new Date(value).getTime()
  return Number.isNaN(time) ? 0 : Math.floor(time / 1000)
}

function modeFromDays(days: number): DashboardRangeMode {
  if (days <= 1) return 'day'
  if (days === 7) return 'week'
  if (days >= 28 && days <= 31) return 'month'
  return 'custom'
}

const SEGMENT_BASE =
  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap'
const SEGMENT_IDLE =
  'text-muted-foreground hover:text-foreground hover:bg-background/60'
const SEGMENT_ACTIVE =
  'bg-background text-foreground shadow-sm ring-1 ring-border/70'

/**
 * 顶部时间控制：日 / 周 / 月 / 自定义 + 颗粒度（小时/天/周），
 * 下面一行显示实际筛选时间。
 */
export function RangeQuickSwitch({
  preferences,
  onChange,
  granularity,
  onGranularityChange,
}: RangeQuickSwitchProps) {
  const { t } = useTranslation()
  const active = preferences.rangeMode ?? modeFromDays(preferences.defaultTimeRangeDays)
  const now = new Date()
  const range = resolvePreferenceRange({ ...preferences, rangeMode: active }, now)

  const pick = (mode: DashboardRangeMode) => {
    const todayStart = Math.floor(
      new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 1000
    )
    const nowStamp = Math.floor(now.getTime() / 1000)
    onChange({
      ...preferences,
      rangeMode: mode,
      customStart:
        mode === 'custom' ? preferences.customStart ?? todayStart : undefined,
      customEnd: mode === 'custom' ? preferences.customEnd ?? nowStamp : undefined,
    })
  }

  return (
    <div className='border-border/70 bg-card/60 inline-flex flex-col gap-1.5 rounded-lg border px-2 py-1.5 transition-colors'>
      <div className='flex flex-wrap items-center gap-2'>
        <div className='bg-muted/70 inline-flex items-center rounded-lg p-0.5'>
          {MODES.map((mode) => (
            <button
              key={mode.value}
              type='button'
              onClick={() => pick(mode.value)}
              className={`${SEGMENT_BASE} ${
                active === mode.value ? SEGMENT_ACTIVE : SEGMENT_IDLE
              }`}
            >
              {t(mode.label)}
            </button>
          ))}
        </div>

        <span className='bg-border/70 hidden h-5 w-px sm:block' />

        <div className='flex items-center gap-1.5'>
          <span className='text-muted-foreground/80 hidden text-[10px] font-medium tracking-wide uppercase sm:inline'>
            {t('Granularity')}
          </span>
          <div className='bg-muted/70 inline-flex items-center rounded-lg p-0.5'>
            {TIME_GRANULARITY_OPTIONS.map((option) => (
              <button
                key={option.value}
                type='button'
                onClick={() => onGranularityChange(option.value as TimeGranularity)}
                className={`${SEGMENT_BASE} ${
                  granularity === option.value ? SEGMENT_ACTIVE : SEGMENT_IDLE
                }`}
              >
                {t(GRANULARITY_LABELS[option.value] ?? option.label)}
              </button>
            ))}
          </div>
        </div>

        {active === 'custom' && (
          <div className='flex items-center gap-1'>
            <input
              type='datetime-local'
              value={toLocalInput(preferences.customStart ?? range.start.getTime() / 1000)}
              onChange={(event) => {
                const next = fromLocalInput(event.target.value)
                if (next > 0) onChange({ ...preferences, rangeMode: 'custom', customStart: next })
              }}
              className='border-border/70 bg-background focus-visible:ring-primary/40 h-7 rounded-md border px-1.5 text-[11px] tabular-nums outline-none focus-visible:ring-2'
            />
            <span className='text-muted-foreground/60 text-[11px]'>→</span>
            <input
              type='datetime-local'
              value={toLocalInput(preferences.customEnd ?? range.end.getTime() / 1000)}
              onChange={(event) => {
                const next = fromLocalInput(event.target.value)
                if (next > 0) onChange({ ...preferences, rangeMode: 'custom', customEnd: next })
              }}
              className='border-border/70 bg-background focus-visible:ring-primary/40 h-7 rounded-md border px-1.5 text-[11px] tabular-nums outline-none focus-visible:ring-2'
            />
          </div>
        )}
      </div>

      <div className='text-muted-foreground flex items-center gap-1.5 pl-0.5 text-[11px] tabular-nums'>
        <CalendarRange className='size-3 shrink-0 opacity-70' />
        <span>{stamp(range.start)}</span>
        <span className='opacity-50'>→</span>
        <span>{stamp(range.end)}</span>
      </div>
    </div>
  )
}
