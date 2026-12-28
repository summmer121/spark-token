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
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import type { ModelMetric } from '../../types'
import { ComboUsageChart, type ComboBar } from './combo-usage-chart'

export type UserModelUsage = {
  user: string
  model: string
  day: string
  tokens: number
  requests: number
  quota: number
}

interface UserUsageComboProps {
  /** Earliest log timestamp in the current window; 0 shows everything. */
  startTimestamp: number
  /** Optional end timestamp for linked day selection; 0 means open. */
  endTimestamp?: number
  /** Optional model filter for linked model selection. */
  modelName?: string
  /** Selected user for linked filtering across dashboard charts. */
  selectedUser?: string | null
  onSelectUser?: (user: string) => void
  metric: ModelMetric
}

/**
 * 用户维度：横轴是用户（按所选指标降序），柱是该用户的指标总量，
 * 折线是该用户的调用次数；包含所有有数据的用户。
 */
export function UserUsageCombo({
  startTimestamp,
  endTimestamp = 0,
  modelName,
  selectedUser,
  onSelectUser,
  metric,
}: UserUsageComboProps) {
  const { t } = useTranslation()

  const { data, isLoading } = useQuery({
    queryKey: ['dashboard', 'user-model-usage', startTimestamp, endTimestamp, modelName ?? ''],
    queryFn: async () => {
      const res = await api.get<{ success: boolean; data?: UserModelUsage[] }>(
        '/api/data/user-model',
        {
          params: {
            start_timestamp: startTimestamp || 0,
            end_timestamp: endTimestamp || 0,
            model_name: modelName ?? '',
          },
        }
      )
      requireServerSuccess(res.data)
      return res.data.data ?? []
    },
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  })

  const { bars, line, users } = useMemo(() => {
    // 只丢弃没有归属的记录；其余用户全部列出
    const rows = (data ?? []).filter(
      (row) =>
        row.user !== '' &&
        !/^unknown$/i.test(row.user) &&
        !/^playground/i.test(row.user) &&
        !/^model test$/i.test(row.user) &&
        row.user !== '已删除'
    )
    if (rows.length === 0) {
      return { bars: [] as ComboBar[], line: [], users: [] as string[] }
    }

    const valueOf = (row: UserModelUsage) =>
      metric === 'tokens'
        ? row.tokens
        : metric === 'quota'
          ? row.quota
          : row.requests

    const totals = new Map<string, number>()
    const calls = new Map<string, number>()
    for (const row of rows) {
      totals.set(row.user, (totals.get(row.user) ?? 0) + valueOf(row))
      if (metric !== 'requests') {
        calls.set(row.user, (calls.get(row.user) ?? 0) + row.requests)
      }
    }

    const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1])
    const seriesName = t('Tokens')
    const bars: ComboBar[] = ranked.map(([user, value]) => ({
      x: user,
      series: seriesName,
      value,
    }))
    const line =
      metric === 'requests'
        ? []
        : ranked.map(([user]) => ({ x: user, value: calls.get(user) ?? 0 }))
    return { bars, line, users: ranked.map(([user]) => user) }
  }, [data, metric, t])

  const barLabel =
    metric === 'tokens'
      ? t('Tokens')
      : metric === 'quota'
        ? t('Cost')
        : t('Requests')

  return (
    <ComboUsageChart
      title={t('Usage by user')}
      subtitle={t('{{count}} users · sorted by {{metric}}', {
        count: users.length,
        metric: barLabel,
      })}
      bars={bars}
      line={line}
      barLabel={barLabel}
      lineLabel={t('Calls')}
      loading={isLoading}
      height={260}
      colorByX
      selectedX={selectedUser}
      onSelectX={onSelectUser}
    />
  )
}
