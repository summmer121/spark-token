import { api } from '@/lib/api'

export type PlatformNotification = {
  id: number
  user_id: number
  category: string
  title: string
  content: string
  link: string
  read_at: number
  created_at: number
}

export type PlatformNotificationResult = {
  items: PlatformNotification[]
  unread: number
}

export async function fetchPlatformNotifications(): Promise<PlatformNotificationResult> {
  const res = await api.get('/api/notification/list')
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '加载通知失败')
  return (body.data ?? { items: [], unread: 0 }) as PlatformNotificationResult
}

export async function markPlatformNotificationRead(id?: number) {
  const res = await api.post('/api/notification/read', id ? { id } : { all: true })
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '标记已读失败')
}

export type AnnouncementRecord = {
  id?: number | string
  type?: string
  content?: string
  extra?: string
  publishDate?: string
}

export async function fetchAnnouncements(): Promise<AnnouncementRecord[]> {
  const res = await api.get('/api/announcement/list')
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '加载通告失败')
  return (body.data ?? []) as AnnouncementRecord[]
}

export async function publishAnnouncement(payload: {
  content: string
  extra?: string
  type?: string
}): Promise<AnnouncementRecord[]> {
  const res = await api.post('/api/announcement/save', payload)
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '发布通告失败')
  return (body.data ?? []) as AnnouncementRecord[]
}

export async function deleteAnnouncement(id: string | number) {
  const res = await api.post('/api/announcement/delete', { id })
  const body = res.data
  if (!body?.success) throw new Error(body?.message || '删除通告失败')
}
