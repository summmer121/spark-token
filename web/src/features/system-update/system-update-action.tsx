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
import { InformationCircleIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useTranslation } from 'react-i18next'

import { useStatus } from '@/hooks/use-status'
import { cn } from '@/lib/utils'

type SystemUpdateActionProps = {
  /** Version labels expand when the header's system-brand container has room. */
  presentation?: 'action' | 'version'
  compact?: boolean
}

/** 展示当前构建版本；已移除上游 GitHub 更新公告。 */
export function SystemUpdateAction(props: SystemUpdateActionProps) {
  const { t } = useTranslation()
  const { status } = useStatus()
  const version = status?.version?.trim()
  const versionLabel =
    !version || version === 'v0.0.0' || version === '0.0.0'
      ? t('Unknown version')
      : version
  const description = t('Current version: {{version}}', {
    version: versionLabel,
  })
  const compact = props.compact ?? true
  const versionPresentation = props.presentation === 'version'

  if (versionPresentation) {
    return (
      <span
        aria-label={description}
        title={description}
        className='text-muted-foreground inline-flex size-8 shrink-0 items-center justify-center rounded-lg @min-[22rem]/system-brand:h-7 @min-[22rem]/system-brand:w-auto @min-[22rem]/system-brand:justify-start @min-[22rem]/system-brand:gap-1.5 @min-[22rem]/system-brand:px-1.5'
      >
        <HugeiconsIcon
          icon={InformationCircleIcon}
          data-icon='inline-start'
          aria-hidden='true'
        />
        <span className='hidden max-w-32 truncate font-mono text-xs @min-[22rem]/system-brand:inline'>
          {versionLabel}
        </span>
      </span>
    )
  }

  return (
    <span
      aria-label={description}
      title={description}
      className={cn(
        'text-muted-foreground inline-flex items-center gap-1.5 text-xs font-mono',
        compact ? 'size-8 justify-center px-0 lg:w-auto lg:px-2.5' : ''
      )}
    >
      <HugeiconsIcon
        icon={InformationCircleIcon}
        data-icon='inline-start'
        aria-hidden='true'
      />
      <span className={cn(compact && 'hidden lg:inline')}>{versionLabel}</span>
    </span>
  )
}
