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
import { IdCard } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { TitledCard } from '@/components/ui/titled-card'
import { getRoleLabel } from '@/lib/roles'

import { getDisplayName } from '../lib'
import type { UserProfile } from '../types'

function formatDateTime(unix?: number): string {
  if (!unix) return '-'
  return new Date(unix * 1000).toLocaleString('zh-CN', { hour12: false })
}

function statusLabel(status: number, t: (key: string) => string): string {
  switch (status) {
    case 1:
      return t('Enabled')
    case 2:
      return t('Disabled')
    default:
      return String(status)
  }
}

export function ProfileInfoCard({
  profile,
  loading,
}: {
  profile: UserProfile | null
  loading: boolean
}) {
  const { t } = useTranslation()

  if (loading) {
    return (
      <Card data-card-hover='false' className='gap-0 overflow-hidden py-0'>
        <CardContent className='grid gap-3 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-3'>
          {Array.from({ length: 9 }).map((_, index) => (
            <Skeleton key={index} className='h-14 w-full' />
          ))}
        </CardContent>
      </Card>
    )
  }

  if (!profile) return null

  const autoGroups = (profile.auto_groups ?? []).filter(Boolean)
  const bindings = [
    { label: 'GitHub', value: profile.github_id },
    { label: 'Discord', value: profile.discord_id },
    { label: 'OIDC', value: profile.oidc_id },
    { label: 'WeChat', value: profile.wechat_id },
    { label: 'Telegram', value: profile.telegram_id },
    { label: 'LinuxDO', value: profile.linux_do_id },
  ].filter((item) => Boolean(item.value))

  const fields: Array<{ label: string; value: string }> = [
    { label: t('User ID'), value: `#${profile.id}` },
    { label: t('Username'), value: profile.username || '-' },
    { label: t('Display name'), value: getDisplayName(profile) || '-' },
    { label: t('Role'), value: getRoleLabel(profile.role) },
    { label: t('Account status'), value: statusLabel(profile.status, t) },
    { label: t('Email'), value: profile.email || '-' },
    { label: t('Phone'), value: profile.phone || '-' },
    { label: t('Department'), value: profile.department || '-' },
    {
      label: t('Groups'),
      value:
        autoGroups.length > 0
          ? autoGroups.join('、')
          : profile.group || '-',
    },
    { label: t('Source'), value: profile.source || 'local' },
    { label: t('Created at'), value: formatDateTime(profile.created_at) },
    { label: t('Last login'), value: formatDateTime(profile.last_login_at) },
  ]

  return (
    <TitledCard
      title={t('Personal Information')}
      description={t('Full personal information')}
      icon={<IdCard className='h-4 w-4' />}
      iconTone='info'
      disableHoverEffect
    >
      <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-3'>
        {fields.map((field) => (
          <div
            key={field.label}
            className='bg-background/60 min-w-0 rounded-lg border px-3 py-2.5'
          >
            <div className='text-muted-foreground text-xs'>{field.label}</div>
            <div className='mt-1 truncate text-sm font-medium' title={field.value}>
              {field.value}
            </div>
          </div>
        ))}
        <div className='bg-background/60 min-w-0 rounded-lg border px-3 py-2.5 sm:col-span-2 lg:col-span-3'>
          <div className='text-muted-foreground text-xs'>
            {t('Account bindings')}
          </div>
          <div className='mt-1 flex flex-wrap gap-1.5 text-sm'>
            {bindings.length > 0 ? (
              bindings.map((item) => (
                <span
                  key={item.label}
                  className='bg-muted rounded-md px-2 py-0.5 font-mono text-xs'
                >
                  {item.label}: {item.value}
                </span>
              ))
            ) : (
              <span className='text-muted-foreground'>-</span>
            )}
          </div>
        </div>
      </div>
    </TitledCard>
  )
}
