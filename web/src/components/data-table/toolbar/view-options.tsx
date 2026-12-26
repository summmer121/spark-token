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
import { type Table } from '@tanstack/react-table'
import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

type DataTableViewOptionsProps<TData> = {
  table: Table<TData>
}

export function DataTableViewOptions<TData>({
  table,
}: DataTableViewOptionsProps<TData>) {
  const { t } = useTranslation()

  const hideableColumns = React.useMemo(
    () =>
      table
        .getAllColumns()
        .filter((column) => column.getCanHide())
        .filter((column) => column.id !== 'select' && column.id !== 'actions'),
    [table]
  )

  const labelFor = (column: (typeof hideableColumns)[number]) => {
    const header = column.columnDef.header
    if (typeof header === 'string' && header.trim() !== '') return header
    const metaLabel = column.columnDef.meta?.label
    if (typeof metaLabel === 'string' && metaLabel.trim() !== '') {
      return metaLabel
    }
    const fallbackKeys: Record<string, string> = {
      token_name: 'Username',
      model_name: 'Model',
      channel: 'Channel',
      models: 'Models',
      model_limits: 'Models',
      key: 'API Key',
      name: 'Name',
      status: 'Status',
      group: 'Group',
      model_limits_enabled: 'Model Restrictions',
      allow_ips: 'IP Restriction',
      activity_time: 'Time',
      expired_time: 'Expires',
      is_stream: 'Stream',
      prompt_tokens: 'Tokens',
      completion_tokens: 'Tokens',
      total_tokens: 'Tokens',
      tokens: 'Tokens',
      quota: 'Cost',
      use_time: 'Timing',
      use_time_ms: 'Duration',
      content: 'Billing Details',
      call_kind: 'Call type',
      request_detail: 'Details',
      created_at: 'Created time',
      updated_at: 'Updated time',
      created_time: 'Created time',
      updated_time: 'Updated time',
      channel_name: 'Channel',
      token_id: 'Token',
      user_id: 'User',
      user_name: 'User',
      tier: 'Tier',
      role: 'Role',
      source: 'Source',
      department: 'Department',
      email: 'Email',
      phone: 'Phone',
      plan: 'Plan',
      plan_title: 'Plan',
      amount: 'Amount',
      reason: 'Reason',
      review_note: 'Review note',
      priority: 'Priority',
      weight: 'Weight',
      tag: 'Tag',
      id: 'ID',
    }
    const key = fallbackKeys[column.id]
    if (key) return t(key)
    return column.id
  }

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        render={
          <Button
            variant='outline'
            className='shrink-0'
            aria-label={t('View')}
          />
        }
      >
        {t('View')}
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end' className='min-w-[150px] w-auto max-w-[240px]'>
        <DropdownMenuGroup>
          <DropdownMenuLabel>{t('Toggle columns')}</DropdownMenuLabel>
          {hideableColumns.map((column) => {
            return (
              <DropdownMenuCheckboxItem
                key={column.id}
                checked={column.getIsVisible()}
                onCheckedChange={(value) => column.toggleVisibility(!!value)}
              >
                {labelFor(column)}
              </DropdownMenuCheckboxItem>
            )
          })}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
