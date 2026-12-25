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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, Globe, Plus, Save } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@/components/ui/item'
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import { useApiInfo } from '@/features/dashboard/hooks/use-status-data'
import { useStatus } from '@/hooks/use-status'
import { ROLE } from '@/lib/roles'
import { api } from '@/lib/api'
import { STATUS_QUERY_KEY } from '@/lib/status-query'
import { useAuthStore } from '@/stores/auth-store'

import { useApiKeys } from './api-keys-provider'

export function ApiKeysPrimaryButtons() {
  const { t } = useTranslation()
  const { setOpen } = useApiKeys()
  const queryClient = useQueryClient()
  const role = useAuthStore((state) => state.auth.user?.role)
  const isAdmin = Boolean(role && role >= ROLE.ADMIN)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const { status, loading } = useStatus()
  const { items } = useApiInfo()
  const serverAddress =
    (typeof status?.server_address === 'string' &&
      status.server_address.trim()) ||
    ''
  const { data: configuredAddress } = useQuery({
    queryKey: ['system-option', 'ServerAddress'],
    enabled: isAdmin,
    queryFn: async () => {
      const res = await api.get<{
        success: boolean
        data?: Array<{ key: string; value: string | boolean | number }>
      }>('/api/option/')
      const hit = (res.data.data ?? []).find((row) => row.key === 'ServerAddress')
      return typeof hit?.value === 'string' ? hit.value : ''
    },
    staleTime: 60_000,
  })

  useEffect(() => {
    setDraft((configuredAddress || serverAddress || '').trim())
  }, [configuredAddress, serverAddress])

  const saveAddress = async () => {
    setSaving(true)
    try {
      await api.put('/api/option/', { key: 'ServerAddress', value: draft.trim() })
      try {
        const raw = localStorage.getItem('status')
        const cached = raw ? JSON.parse(raw) : {}
        cached.server_address = draft.trim()
        localStorage.setItem('status', JSON.stringify(cached))
      } catch {
        /* 本地缓存写失败不影响保存结果 */
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: STATUS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: ['system-option', 'ServerAddress'] }),
      ])
      toast.success(t('Saved'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  const addresses = items.length
    ? items
    : [
        {
          url: serverAddress || window.location.origin,
          route: serverAddress ? t('Default API address') : t('Current domain'),
          description: '',
        },
      ]

  return (
    <div className='flex flex-wrap gap-2'>
      <Popover>
        <PopoverTrigger render={<Button variant='outline' size='sm' />}>
          <Globe aria-hidden='true' />
          {t('API Addresses')}
          <ChevronDown aria-hidden='true' />
        </PopoverTrigger>
        <PopoverContent
          align='end'
          className='max-h-[min(28rem,var(--available-height))] w-96 max-w-[calc(100vw-2rem)] overflow-y-auto'
        >
          <PopoverTitle>{t('API Addresses')}</PopoverTitle>
          {isAdmin && (
            <div className='mt-2 space-y-1.5'>
              <div className='flex items-center gap-1.5'>
                <input
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder='https://token.example.com'
                  className='border-border/70 bg-background focus-visible:ring-primary/40 h-8 min-w-0 flex-1 rounded-md border px-2 text-xs tabular-nums outline-none focus-visible:ring-2'
                />
                <Button size='sm' onClick={() => void saveAddress()} disabled={saving}>
                  <Save className='mr-1 size-3.5' />
                  {t('Save')}
                </Button>
              </div>
              <p className='text-muted-foreground text-[11px]'>
                {t('Used when copying connection info; empty falls back to the current browser address')}
              </p>
            </div>
          )}
          {!isAdmin && loading ? (
            <LoadingState inline size='sm' message={t('Loading...')} />
          ) : !isAdmin ? (
            <ItemGroup>
              {addresses.map((address) => (
                <Item
                  key={address.url}
                  role='listitem'
                  variant='muted'
                  size='xs'
                  className='flex-nowrap items-start'
                >
                  <ItemContent className='min-w-0 gap-1'>
                    <ItemTitle className='line-clamp-none break-all'>
                      {address.route}
                    </ItemTitle>
                    <code className='text-xs break-all select-text'>
                      {address.url}
                    </code>
                    {address.description && (
                      <ItemDescription className='line-clamp-none break-words'>
                        {address.description}
                      </ItemDescription>
                    )}
                  </ItemContent>
                  <ItemActions>
                    <CopyButton
                      value={address.url}
                      size='sm'
                      tooltip={t('Copy API URL')}
                      aria-label={`${t('Copy API URL')}: ${address.url}`}
                    />
                  </ItemActions>
                </Item>
              ))}
            </ItemGroup>
          ) : null}
        </PopoverContent>
      </Popover>
      {isAdmin && (
        <Button size='sm' onClick={() => setOpen('create')}>
          <Plus className='h-4 w-4' />
          {t('Create API Key')}
        </Button>
      )}
    </div>
  )
}
