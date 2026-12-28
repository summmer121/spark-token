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
import type { TFunction } from 'i18next'
import { confirmDialog } from '@/components/confirm-dialog-service'
import { useNavigate } from '@tanstack/react-router'
import { Bell, Megaphone, Send, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { RichContent } from '@/components/rich-content'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { getAnnouncementColorClass } from '@/lib/colors'
import { formatDateTimeObject } from '@/lib/time'
import {
  deleteAnnouncement,
  publishAnnouncement,
  type PlatformNotification,
} from '@/features/notifications/api'
import { ROLE } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

interface AnnouncementItem {
  id?: number | string
  type?: string
  content?: string
  extra?: string
  publishDate?: string | Date
}

interface NotificationPopoverProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  unreadCount: number
  activeTab: 'notice' | 'announcements'
  onTabChange: (tab: 'notice' | 'announcements') => void
  notice: string
  announcements: AnnouncementItem[]
  platformNotifications?: PlatformNotification[]
  onMarkPlatformRead?: (id: number) => void | Promise<void>
  onMarkAllPlatformRead?: () => void | Promise<void>
  onAnnouncementsChanged?: () => void | Promise<void>
  loading: boolean
  className?: string
}

/**
 * Get relative time string from a date
 */
function getRelativeTime(publishDate: string | Date, t: TFunction): string {
  if (!publishDate) return ''

  const now = new Date()
  const pubDate = new Date(publishDate)

  // If invalid date, return original string
  if (Number.isNaN(pubDate.getTime())) {
    return typeof publishDate === 'string' ? publishDate : ''
  }

  const diffMs = now.getTime() - pubDate.getTime()
  const diffSeconds = Math.floor(diffMs / 1000)
  const diffMinutes = Math.floor(diffSeconds / 60)
  const diffHours = Math.floor(diffMinutes / 60)
  const diffDays = Math.floor(diffHours / 24)
  const diffWeeks = Math.floor(diffDays / 7)
  const diffMonths = Math.floor(diffDays / 30)
  const diffYears = Math.floor(diffDays / 365)

  // If future time, show specific date
  if (diffMs < 0) return formatDateTimeObject(pubDate)

  // Return relative time based on difference
  if (diffSeconds < 60) return t('Just now')
  if (diffMinutes < 60) {
    return diffMinutes === 1
      ? t('1 minute ago')
      : t('{{count}} minutes ago', { count: diffMinutes })
  }
  if (diffHours < 24) {
    return diffHours === 1
      ? t('1 hour ago')
      : t('{{count}} hours ago', { count: diffHours })
  }
  if (diffDays < 7) {
    return diffDays === 1
      ? t('1 day ago')
      : t('{{count}} days ago', { count: diffDays })
  }
  if (diffWeeks < 4) {
    return diffWeeks === 1
      ? t('1 week ago')
      : t('{{count}} weeks ago', { count: diffWeeks })
  }
  if (diffMonths < 12) {
    return diffMonths === 1
      ? t('1 month ago')
      : t('{{count}} months ago', { count: diffMonths })
  }
  if (diffYears < 2) return t('1 year ago')

  // Over 2 years, show specific date
  return formatDateTimeObject(pubDate)
}

/**
 * Announcement status dot indicator
 */
function AnnouncementDot({ type }: { type?: string }) {
  return (
    <span
      className={cn(
        'mt-1.5 inline-block size-2 shrink-0 rounded-full',
        getAnnouncementColorClass(type)
      )}
    />
  )
}

function getAnnouncementRenderKey(announcement: AnnouncementItem): string {
  if (announcement.id !== undefined && announcement.id !== null) {
    return `id:${announcement.id}`
  }

  return JSON.stringify({
    content: announcement.content ?? '',
    extra: announcement.extra ?? '',
    publishDate: announcement.publishDate ?? '',
    type: announcement.type ?? '',
  })
}

/**
 * Empty state component
 */
function EmptyState({
  icon,
  title,
  description,
}: {
  icon: React.ReactNode
  title: string
  description?: string
}) {
  return (
    <Empty className='min-h-48 border-0 p-4'>
      <EmptyHeader>
        <EmptyMedia variant='icon'>{icon}</EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        {description ? (
          <EmptyDescription>{description}</EmptyDescription>
        ) : null}
      </EmptyHeader>
    </Empty>
  )
}

/**
 * Notice tab content：平台公告文字 + 我的平台通知（叠加包申请/审批结果等）
 */
function NoticeContent({
  notice,
  notifications,
  onMarkRead,
  onMarkAllRead,
  onClose,
  loading,
  t,
}: {
  notice: string
  notifications: PlatformNotification[]
  onMarkRead?: (id: number) => void | Promise<void>
  onMarkAllRead?: () => void | Promise<void>
  onClose?: () => void
  loading: boolean
  t: TFunction
}) {
  const navigate = useNavigate()
  const [markingAll, setMarkingAll] = useState(false)
  if (loading) {
    return (
      <EmptyState
        icon={<Bell />}
        title={t('Loading...')}
        description={t('Latest platform updates and notices')}
      />
    )
  }

  const hasNotice = Boolean(notice)
  const hasNotifications = notifications.length > 0
  if (!hasNotice && !hasNotifications) {
    return (
      <EmptyState icon={<Bell />} title={t('No announcements at this time')} />
    )
  }

  const hasUnread = notifications.some((item) => item.read_at === 0)

  return (
    <ScrollArea className='h-[min(52vh,28rem)] pr-3'>
      {hasNotice && (
        <div className='pb-3'>
          <RichContent breaks content={notice} />
        </div>
      )}
      {hasNotifications && (
        <div className='flex flex-col'>
          {hasNotice && <Separator />}
          <div className='flex items-center justify-between py-2'>
            <span className='text-sm font-semibold'>{t('Platform Notifications')}</span>
            {hasUnread && (
              <Button
                size='sm'
                variant='ghost'
                className='h-7 px-2 text-xs'
                disabled={markingAll}
                onClick={async () => {
                  setMarkingAll(true)
                  try {
                    await onMarkAllRead?.()
                  } finally {
                    setMarkingAll(false)
                  }
                }}
              >
                {t('Mark all as read')}
              </Button>
            )}
          </div>
          {notifications.map((item, idx) => (
            <div key={item.id}>
              <button
                type='button'
                className='hover:bg-muted/40 flex w-full items-start gap-2 rounded-md px-1 py-2 text-left transition-colors'
                onClick={() => {
                  if (item.read_at === 0) void onMarkRead?.(item.id)
                  if (item.link) {
                    onClose?.()
                    navigate({ href: item.link })
                  }
                }}
              >
                <span
                  className={cn(
                    'mt-1.5 inline-block size-2 shrink-0 rounded-full',
                    item.read_at === 0 ? 'bg-destructive' : 'bg-muted-foreground/30'
                  )}
                />
                <div className='flex min-w-0 flex-1 flex-col gap-1'>
                  <div className='flex items-center gap-2'>
                    <span className='truncate text-sm font-medium'>
                      {item.title}
                    </span>
                    {item.read_at === 0 && (
                      <Badge
                        variant='destructive'
                        className='h-4 px-1.5 text-[10px]'
                      >
                        {t('New')}
                      </Badge>
                    )}
                  </div>
                  <div className='text-muted-foreground text-xs break-words whitespace-pre-wrap'>
                    {item.content}
                  </div>
                  <div className='text-muted-foreground text-[11px]'>
                    {getRelativeTime(new Date(item.created_at * 1000), t)}
                  </div>
                </div>
              </button>
              {idx < notifications.length - 1 ? <Separator /> : null}
            </div>
          ))}
        </div>
      )}
    </ScrollArea>
  )
}

/**
 * Announcements tab content
 */
function AnnouncementsContent({
  announcements,
  loading,
  isAdmin,
  onChanged,
  t,
}: {
  announcements: AnnouncementItem[]
  loading: boolean
  isAdmin: boolean
  onChanged?: () => void | Promise<void>
  t: TFunction
}) {
  const [publishOpen, setPublishOpen] = useState(false)
  const [content, setContent] = useState('')
  const [extra, setExtra] = useState('')
  const [annType, setAnnType] = useState('default')
  const [busy, setBusy] = useState(false)

  const submitPublish = async () => {
    if (!content.trim()) {
      toast.error(t('Please enter announcement content'))
      return
    }
    setBusy(true)
    try {
      await publishAnnouncement({ content, extra, type: annType })
      toast.success(t('Announcement published'))
      setPublishOpen(false)
      setContent('')
      setExtra('')
      setAnnType('default')
      await onChanged?.()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async (id: string | number | undefined) => {
    if (id === undefined || id === null) return
    const ok = await confirmDialog({
      title: t('Delete'),
      desc: t('Delete this announcement?'),
      confirmText: t('Delete'),
      destructive: true,
    })
    if (!ok) return
    setBusy(true)
    try {
      await deleteAnnouncement(id)
      toast.success(t('Announcement deleted'))
      await onChanged?.()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <EmptyState
        icon={<Megaphone />}
        title={t('Loading...')}
        description={t('Latest platform updates and notices')}
      />
    )
  }

  const publishDialog = (
    <Dialog
      open={publishOpen}
      onOpenChange={setPublishOpen}
      title={t('Publish platform announcement')}
      description={t('Published announcements appear on the timeline for all users')}
      footer={
        <Button onClick={() => void submitPublish()} disabled={busy}>
          <Send className='mr-1 size-3.5' />
          {busy ? t('Publishing...') : t('Publish')}
        </Button>
      }
    >
      <div className='grid gap-3'>
        <div className='grid gap-1.5'>
          <span className='text-sm font-medium'>{t('Announcement content')}</span>
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={4}
            placeholder={t('Write the announcement content...')}
            className='border-border bg-background w-full rounded-md border px-2 py-1.5 text-sm'
          />
        </div>
        <div className='grid gap-1.5'>
          <span className='text-sm font-medium'>{t('Extra note (optional)')}</span>
          <input
            value={extra}
            onChange={(e) => setExtra(e.target.value)}
            className='border-border bg-background h-8 w-full rounded-md border px-2 text-sm'
          />
        </div>
        <div className='grid gap-1.5'>
          <span className='text-sm font-medium'>{t('Type')}</span>
          <select
            value={annType}
            onChange={(e) => setAnnType(e.target.value)}
            className='border-border bg-background h-8 w-full rounded-md border px-2 text-sm'
          >
            <option value='default'>{t('Normal')}</option>
            <option value='ongoing'>{t('Ongoing')}</option>
            <option value='success'>{t('Success')}</option>
            <option value='warning'>{t('Warning')}</option>
            <option value='error'>{t('Error')}</option>
          </select>
        </div>
      </div>
    </Dialog>
  )

  if (announcements.length === 0) {
    return (
      <>
        {isAdmin && (
          <div className='flex justify-end pt-1 pb-2'>
            <Button size='sm' variant='outline' onClick={() => setPublishOpen(true)}>
              <Megaphone className='mr-1 size-3.5' />
              {t('Publish announcement')}
            </Button>
          </div>
        )}
        <EmptyState icon={<Megaphone />} title={t('No system announcements')} />
        {publishDialog}
      </>
    )
  }

  return (
    <>
      {isAdmin && (
        <div className='flex justify-end pt-1 pb-2'>
          <Button size='sm' variant='outline' onClick={() => setPublishOpen(true)}>
            <Megaphone className='mr-1 size-3.5' />
            {t('Publish announcement')}
          </Button>
        </div>
      )}
      <ScrollArea className='h-[min(52vh,28rem)] pr-3'>
      <div className='flex flex-col'>
        {announcements.map((item, idx) => {
          const announcementKey = getAnnouncementRenderKey(item)
          const publishDate = item.publishDate
            ? new Date(item.publishDate)
            : null
          const relativeTime = publishDate
            ? getRelativeTime(publishDate, t)
            : ''
          const absoluteTime = publishDate
            ? formatDateTimeObject(publishDate)
            : ''

          return (
            <div key={announcementKey}>
              <div className='py-3'>
                <div className='flex items-start gap-3'>
                  <AnnouncementDot type={item.type} />
                  <div className='flex min-w-0 flex-1 flex-col gap-2'>
                    <div className='text-sm'>
                      <RichContent breaks content={item.content || ''} />
                    </div>

                    {item.extra ? (
                      <div className='text-muted-foreground text-xs'>
                        <RichContent breaks content={item.extra} />
                      </div>
                    ) : null}

                    {absoluteTime ? (
                      <div className='text-muted-foreground text-xs'>
                        {relativeTime ? `${relativeTime} • ` : null}
                        {absoluteTime}
                      </div>
                    ) : null}
                  </div>
                  {isAdmin && item.id !== undefined && item.id !== null && (
                    <Button
                      size='icon'
                      variant='ghost'
                      className='text-muted-foreground hover:text-destructive size-7 shrink-0'
                      title={t('Delete')}
                      disabled={busy}
                      onClick={() => void handleDelete(item.id)}
                    >
                      <Trash2 className='size-3.5' />
                    </Button>
                  )}
                </div>
              </div>
              {idx < announcements.length - 1 ? <Separator /> : null}
            </div>
          )
        })}
      </div>
      </ScrollArea>
      {publishDialog}
    </>
  )
}

/**
 * Notification popover with Notice and Announcements tabs
 */
export function NotificationPopover({
  open,
  onOpenChange,
  unreadCount,
  activeTab,
  onTabChange,
  notice,
  announcements,
  platformNotifications = [],
  onMarkPlatformRead,
  onMarkAllPlatformRead,
  onAnnouncementsChanged,
  loading,
  className,
}: NotificationPopoverProps) {
  const { t } = useTranslation()
  const role = useAuthStore((state) => state.auth.user?.role ?? ROLE.USER)
  const isAdmin = role >= ROLE.ADMIN
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <Button
            variant='ghost'
            size='icon'
            className={cn('relative size-9', className)}
            aria-label={t('Notifications')}
          />
        }
      >
        <Bell className='size-[1.2rem]' />
        {unreadCount > 0 ? (
          <Badge
            variant='destructive'
            className='absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center px-1 text-[10px] font-semibold tabular-nums'
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </Badge>
        ) : null}
      </PopoverTrigger>

      <PopoverContent
        align='end'
        sideOffset={8}
        className='w-[min(26rem,calc(100vw-1rem))] gap-3 p-3'
      >
        <PopoverHeader className='gap-1 px-1'>
          <PopoverTitle>{t('System Announcements')}</PopoverTitle>
          <p className='text-muted-foreground text-xs'>
            {t('Latest platform updates and notices')}
          </p>
        </PopoverHeader>

        <Tabs
          value={activeTab}
          onValueChange={onTabChange as (value: string) => void}
        >
          <TabsList className='grid w-full grid-cols-2'>
            <TabsTrigger value='notice' className='gap-1.5'>
              <Bell className='size-3.5' />
              {t('Notice')}
            </TabsTrigger>
            <TabsTrigger value='announcements' className='gap-1.5'>
              <Megaphone className='size-3.5' />
              {t('Timeline')}
            </TabsTrigger>
          </TabsList>

          <TabsContent value='notice' className='mt-2'>
            <NoticeContent
              notice={notice}
              notifications={platformNotifications}
              onMarkRead={onMarkPlatformRead}
              onMarkAllRead={onMarkAllPlatformRead}
              onClose={() => onOpenChange(false)}
              loading={loading}
              t={t}
            />
          </TabsContent>

          <TabsContent value='announcements' className='mt-2'>
            <AnnouncementsContent
              announcements={announcements}
              loading={loading}
              isAdmin={isAdmin}
              onChanged={onAnnouncementsChanged}
              t={t}
            />
          </TabsContent>
        </Tabs>

        <div className='flex justify-end'>
          <Button size='sm' onClick={() => onOpenChange(false)}>
            {t('Close')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
