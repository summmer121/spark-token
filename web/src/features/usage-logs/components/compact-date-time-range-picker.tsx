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
import { CalendarDays } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import dayjs from '@/lib/dayjs'
import { cn } from '@/lib/utils'

type PresetKind = 'today' | '7d' | 'week' | '30d' | 'month'

interface CompactDateTimeRangePickerProps {
  start?: Date
  end?: Date
  onChange: (range: { start?: Date; end?: Date }) => void
  /** Called after a preset is picked, so the caller can search immediately. */
  onCommit?: (range: { start?: Date; end?: Date }) => void
  className?: string
}

/** Presets that stay visible on the filter bar; "custom" opens the full picker. */
const PRESETS: Array<{ kind: PresetKind; labelKey: string }> = [
  { kind: 'today', labelKey: 'Today' },
  { kind: '7d', labelKey: '7 Days' },
  { kind: 'week', labelKey: 'This week' },
  { kind: '30d', labelKey: '30 Days' },
  { kind: 'month', labelKey: 'Current month' },
]

/** A preset counts as active while the window still matches it within a minute,
 * so the highlight survives the seconds that pass between renders. */
const PRESET_TOLERANCE_MS = 60_000

function toInputValue(date?: Date): string {
  return date ? dayjs(date).format('YYYY-MM-DDTHH:mm:ss') : ''
}

function fromInputValue(value: string): Date | undefined {
  if (!value) return undefined
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date
}

function buildPreset(kind: PresetKind): { start: Date; end: Date } {
  const now = dayjs()
  switch (kind) {
    case 'today':
      return { start: now.startOf('day').toDate(), end: now.endOf('day').toDate() }
    case '7d':
      return {
        start: now.subtract(6, 'day').startOf('day').toDate(),
        end: now.endOf('day').toDate(),
      }
    case 'week':
      return { start: now.startOf('week').toDate(), end: now.endOf('week').toDate() }
    case '30d':
      return {
        start: now.subtract(29, 'day').startOf('day').toDate(),
        end: now.endOf('day').toDate(),
      }
    case 'month':
      return {
        start: now.startOf('month').toDate(),
        end: now.endOf('month').toDate(),
      }
  }
}

export function CompactDateTimeRangePicker({
  start,
  end,
  onChange,
  onCommit,
  className,
}: CompactDateTimeRangePickerProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [draftStart, setDraftStart] = useState(toInputValue(start))
  const [draftEnd, setDraftEnd] = useState(toInputValue(end))

  const label = useMemo(() => {
    if (!start && !end) return t('Date Range')
    const startText = start ? dayjs(start).format('YYYY-MM-DD HH:mm:ss') : '-'
    const endText = end ? dayjs(end).format('YYYY-MM-DD HH:mm:ss') : '-'
    return `${startText} ~ ${endText}`
  }, [end, start, t])

  const activePreset = useMemo<PresetKind | null>(() => {
    if (!start || !end) return null
    for (const preset of PRESETS) {
      const range = buildPreset(preset.kind)
      if (
        Math.abs(range.start.getTime() - start.getTime()) < PRESET_TOLERANCE_MS &&
        Math.abs(range.end.getTime() - end.getTime()) < PRESET_TOLERANCE_MS
      ) {
        return preset.kind
      }
    }
    return null
  }, [end, start])

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setDraftStart(toInputValue(start))
      setDraftEnd(toInputValue(end))
    }
    setOpen(nextOpen)
  }

  const commit = (range: { start?: Date; end?: Date }) => {
    onChange(range)
    onCommit?.(range)
  }

  const applyDraft = () => {
    commit({ start: fromInputValue(draftStart), end: fromInputValue(draftEnd) })
    setOpen(false)
  }

  const applyPreset = (kind: PresetKind) => {
    const range = buildPreset(kind)
    setDraftStart(toInputValue(range.start))
    setDraftEnd(toInputValue(range.end))
    commit(range)
    setOpen(false)
  }

  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <div className='flex flex-wrap items-center gap-1'>
        {PRESETS.map((preset) => (
          <Button
            key={preset.kind}
            type='button'
            size='sm'
            variant={activePreset === preset.kind ? 'secondary' : 'ghost'}
            className='h-7 px-2 text-xs'
            aria-pressed={activePreset === preset.kind}
            onClick={() => applyPreset(preset.kind)}
          >
            {t(preset.labelKey)}
          </Button>
        ))}
        <Popover open={open} onOpenChange={handleOpenChange}>
          <PopoverTrigger
            render={
              <Button
                type='button'
                size='sm'
                variant='ghost'
                className='h-7 gap-1 px-2 text-xs'
              />
            }
          >
            <CalendarDays className='size-3.5' />
            {t('Custom')}
          </PopoverTrigger>
          <PopoverContent
            align='start'
            className='w-[min(520px,calc(100vw-2rem))] p-3'
          >
            <div className='space-y-3'>
              <div className='grid gap-2 sm:grid-cols-[1fr_auto_1fr] sm:items-end'>
                <div className='space-y-1.5'>
                  <div className='text-muted-foreground text-xs'>
                    {t('Start Time')}
                  </div>
                  <Input
                    type='datetime-local'
                    step={1}
                    value={draftStart}
                    aria-label={t('Start Time')}
                    onChange={(e) => setDraftStart(e.target.value)}
                    className='h-8 text-sm leading-5 tabular-nums'
                  />
                </div>
                <span className='text-muted-foreground hidden pb-2 text-xs sm:block'>
                  ~
                </span>
                <div className='space-y-1.5'>
                  <div className='text-muted-foreground text-xs'>
                    {t('End Time')}
                  </div>
                  <Input
                    type='datetime-local'
                    step={1}
                    value={draftEnd}
                    aria-label={t('End Time')}
                    onChange={(e) => setDraftEnd(e.target.value)}
                    className='h-8 text-sm leading-5 tabular-nums'
                  />
                </div>
              </div>
              <div className='flex justify-end'>
                <Button size='sm' className='h-8' onClick={applyDraft}>
                  {t('Confirm')}
                </Button>
              </div>
            </div>
          </PopoverContent>
        </Popover>
      </div>
      <span className='text-muted-foreground truncate text-[11px] tabular-nums'>
        {label}
      </span>
    </div>
  )
}
