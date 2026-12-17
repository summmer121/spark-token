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
import { useQuery } from '@tanstack/react-query'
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
import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import { getUserGroups, getUserModels } from '../api'
import {
  getGroupFallback,
  getModelFallback,
  getOptionLoadErrorMessage,
  shouldClearModelForGroup,
} from '../lib'
import type { GroupOption, ModelOption, PlaygroundConfig } from '../types'

type UsePlaygroundOptionsParams = {
  currentGroup: string
  currentModel: string
  setGroups: (groups: GroupOption[]) => void
  setModels: (models: ModelOption[]) => void
  updateConfig: <K extends keyof PlaygroundConfig>(
    key: K,
    value: PlaygroundConfig[K]
  ) => void
}

export function usePlaygroundOptions({
  currentGroup,
  currentModel,
  setGroups,
  setModels,
  updateConfig,
}: UsePlaygroundOptionsParams) {
  const { t } = useTranslation()

  const {
    data: groupsData,
    error: groupsError,
    isError: isGroupsError,
  } = useQuery({
    queryKey: ['playground-groups'],
    queryFn: async () => requireServerSuccess(await getUserGroups()),
  })

  const groupNames = useMemo(
    () => (groupsData ?? []).map((group) => group.value),
    [groupsData]
  )

  const {
    data: modelsData,
    error: modelsError,
    isError: isModelsError,
    isLoading: isLoadingModels,
  } = useQuery({
    queryKey: ['playground-models-all', groupNames.join('|')],
    queryFn: async () => {
      const entries = await Promise.all(
        groupNames.map(async (group) => {
          const models = await getUserModels(group)
          return [group, models.map((model) => model.value)] as const
        })
      )
      const byGroup: Record<string, string[]> = {}
      const union: string[] = []
      const seen = new Set<string>()
      for (const [group, values] of entries) {
        byGroup[group] = values
        for (const value of values) {
          if (seen.has(value)) continue
          seen.add(value)
          union.push(value)
        }
      }
      return {
        models: union.map((value) => ({ label: value, value })),
        byGroup,
      }
    },
    enabled: groupNames.length > 0,
  })

  useEffect(() => {
    if (!isModelsError) return
    handleServerError(
      modelsError,
      getOptionLoadErrorMessage(
        modelsError,
        t('Failed to load playground models')
      )
    )
  }, [isModelsError, modelsError, t])

  useEffect(() => {
    if (!isGroupsError) return
    handleServerError(
      groupsError,
      getOptionLoadErrorMessage(
        groupsError,
        t('Failed to load playground groups')
      )
    )
  }, [isGroupsError, groupsError, t])

  useEffect(() => {
    if (!groupsData) return
    setGroups(groupsData)
    const fallback = getGroupFallback(groupsData, currentGroup)
    if (fallback) {
      updateConfig('group', fallback)
    }
  }, [groupsData, currentGroup, setGroups, updateConfig])

  useEffect(() => {
    if (!modelsData) return
    const { models: allModels, byGroup } = modelsData
    setModels(allModels)

    if (allModels.length === 0) return

    const currentGroupModels = byGroup[currentGroup] ?? []
    if (currentModel && !currentGroupModels.includes(currentModel)) {
      const matchingGroup = Object.entries(byGroup).find(([, values]) =>
        values.includes(currentModel)
      )?.[0]
      if (matchingGroup) {
        updateConfig('group', matchingGroup)
        return
      }
    }

    const fallback = getModelFallback(allModels, currentModel)
    if (fallback) {
      updateConfig('model', fallback)
      const matchingGroup = Object.entries(byGroup).find(([, values]) =>
        values.includes(fallback)
      )?.[0]
      if (matchingGroup && !(byGroup[currentGroup] ?? []).includes(fallback)) {
        updateConfig('group', matchingGroup)
      }
      return
    }

    if (shouldClearModelForGroup(allModels, currentModel)) {
      updateConfig('model', '')
    }
  }, [modelsData, currentModel, currentGroup, setModels, updateConfig])

  return {
    isLoadingModels,
    modelsByGroup: modelsData?.byGroup ?? {},
  }
}
