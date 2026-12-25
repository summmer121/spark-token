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
import { useEffect, useState, useMemo } from 'react'
import { toast } from 'sonner'

import { useStatus } from '@/hooks/use-status'
import { getNotice } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'
import {
  fetchPlatformNotifications,
  markPlatformNotificationRead,
  type PlatformNotification,
} from '@/features/notifications/api'
import { useNotificationStore } from '@/stores/notification-store'

function hashString(input: string): string {
  let hash = 0
  if (!input) return '0'

  for (let i = 0; i < input.length; i += 1) {
    const chr = input.charCodeAt(i)
    hash = (hash << 5) - hash + chr
    hash |= 0
  }

  return hash.toString(36)
}

/**
 * Generate a unique key for an announcement
 * Prefer backend id, fall back to a content hash so edits register
 */
function getAnnouncementKey(item: Record<string, unknown>): string {
  if (!item) return ''

  if (item.id !== undefined && item.id !== null) {
    return `id:${item.id}`
  }

  const fingerprint = JSON.stringify({
    publishDate: (item?.publishDate as string) || '',
    content: ((item?.content as string) || '').trim(),
    extra: ((item?.extra as string) || '').trim(),
    type: (item?.type as string) || '',
    title: ((item?.title as string) || '').trim(),
    link: ((item?.link as string) || '').trim(),
  })
  return `hash:${hashString(fingerprint)}`
}

// 全局记录已出现过的站内通知，避免多个 hook 实例重复弹悬浮通知
const seenPlatformNotificationIds = new Set<number>()
let platformNotificationsInitialized = false

/**
 * Hook to manage notifications (Notice + Announcements)
 * Provides unread counts and read status management
 */
export function useNotifications() {
  const queryClient = useQueryClient()
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [activeTab, setActiveTab] = useState<'notice' | 'announcements'>(
    'notice'
  )

  // Fetch Notice from API
  const {
    data: noticeResponse,
    isLoading: noticeLoading,
    refetch: refetchNotice,
  } = useQuery({
    queryKey: ['notice'],
    queryFn: async () => requireServerSuccess(await getNotice()),
    staleTime: 1000 * 60 * 5, // 5 minutes
  })

  // 站内平台通知（叠加包申请/审批结果等，按用户投递）
  const { data: platformNotifData, refetch: refetchPlatformNotifications } =
    useQuery({
      queryKey: ['platform-notifications'],
      queryFn: fetchPlatformNotifications,
      refetchInterval: 10_000,
      staleTime: 5_000,
    })
  const platformNotifications: PlatformNotification[] =
    platformNotifData?.items ?? []
  const unreadPlatformCount = platformNotifData?.unread ?? 0

  // 新站内通知到达时，在网页右上角弹出悬浮通知（首次加载只做基线，不弹旧消息）
  useEffect(() => {
    const items = platformNotifData?.items
    if (!items) return
    if (!platformNotificationsInitialized) {
      items.forEach((item) => seenPlatformNotificationIds.add(item.id))
      platformNotificationsInitialized = true
      return
    }
    const fresh = items.filter(
      (item) => item.read_at === 0 && !seenPlatformNotificationIds.has(item.id)
    )
    items.forEach((item) => seenPlatformNotificationIds.add(item.id))
    fresh
      .slice()
      .reverse()
      .slice(0, 3)
      .forEach((item) => {
        toast(item.title, {
          description: item.content,
          position: 'top-right',
          duration: 8000,
          action: item.link
            ? {
                label: '查看处理',
                onClick: () => {
                  void markPlatformNotificationRead(item.id).then(() =>
                    queryClient.invalidateQueries({
                      queryKey: ['platform-notifications'],
                    })
                  )
                  window.location.href = item.link
                },
              }
            : undefined,
        })
      })
  }, [platformNotifData, queryClient])

  // Fetch Announcements from status
  const { status, loading: statusLoading } = useStatus()
  const announcementsEnabled = status?.announcements_enabled ?? false
  const announcements = useMemo<Record<string, unknown>[]>(() => {
    if (!announcementsEnabled) return []
    return ((status?.announcements || []) as Record<string, unknown>[]).slice(
      0,
      20
    )
  }, [announcementsEnabled, status?.announcements])

  // Notification store
  const {
    lastReadNotice,
    markNoticeRead,
    markAnnouncementsRead,
    isAnnouncementRead,
  } = useNotificationStore()

  // Extract notice content
  const noticeContent = noticeResponse?.success
    ? (noticeResponse.data || '').trim()
    : ''

  // Calculate unread counts
  const unreadCounts = useMemo(() => {
    const noticeUnread =
      noticeContent && noticeContent !== lastReadNotice ? 1 : 0

    const announcementsUnread = announcements.filter(
      (item: Record<string, unknown>) => {
        const key = getAnnouncementKey(item)
        return !isAnnouncementRead(key)
      }
    ).length

    return {
      notice: noticeUnread,
      announcements: announcementsUnread,
      platform: unreadPlatformCount,
      total: noticeUnread + announcementsUnread + unreadPlatformCount,
    }
  }, [
    noticeContent,
    lastReadNotice,
    announcements,
    isAnnouncementRead,
    unreadPlatformCount,
  ])

  const markAnnouncementsAsRead = () => {
    if (announcements.length > 0) {
      const allKeys = announcements.map((item: Record<string, unknown>) =>
        getAnnouncementKey(item)
      )
      markAnnouncementsRead(allKeys)
    }
  }

  // Handle popover open
  const handleOpenPopover = (tab?: 'notice' | 'announcements') => {
    const nextTab = tab || activeTab

    // Mark currently visible content as read when opening the notification center
    if (noticeContent) {
      markNoticeRead(noticeContent)
    }
    if (nextTab === 'announcements') {
      markAnnouncementsAsRead()
    }

    setActiveTab(nextTab)
    setPopoverOpen(true)
  }

  const handlePopoverOpenChange = (open: boolean) => {
    if (open) {
      handleOpenPopover(activeTab)
      return
    }

    setPopoverOpen(false)
  }

  // Handle tab change - mark announcements as read when switching to that tab
  const handleTabChange = (tab: 'notice' | 'announcements') => {
    setActiveTab(tab)

    if (tab === 'announcements') {
      markAnnouncementsAsRead()
    }
  }

  const markPlatformRead = async (id: number) => {
    await markPlatformNotificationRead(id)
    await Promise.all([
      refetchPlatformNotifications(),
      queryClient.invalidateQueries({ queryKey: ['platform-notifications'] }),
    ])
  }

  const markAllPlatformRead = async () => {
    await markPlatformNotificationRead()
    await Promise.all([
      refetchPlatformNotifications(),
      queryClient.invalidateQueries({ queryKey: ['platform-notifications'] }),
    ])
  }

  const refreshAnnouncements = async () => {
    await queryClient.invalidateQueries()
    await queryClient.refetchQueries()
  }

  return {
    // Data
    notice: noticeContent,
    announcements,
    platformNotifications,
    unreadPlatformCount,
    loading: noticeLoading || statusLoading,

    // Unread counts
    unreadCount: unreadCounts.total,
    unreadNoticeCount: unreadCounts.notice,
    unreadAnnouncementsCount: unreadCounts.announcements,

    // Popover state
    popoverOpen,
    setPopoverOpen: handlePopoverOpenChange,
    activeTab,
    setActiveTab: handleTabChange,

    // Actions
    openPopover: handleOpenPopover,
    closePopover: () => setPopoverOpen(false),
    refetchNotice,
    markPlatformRead,
    markAllPlatformRead,
    refreshAnnouncements,
  }
}
