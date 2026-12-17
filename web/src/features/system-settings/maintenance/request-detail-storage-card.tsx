import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { HardDrive, RefreshCw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { formatTimestampToDate } from '@/lib/format'

import {
  getRequestDetailStorage,
  purgeRequestDetailStorage,
  applyRequestDetailRetention,
  type RequestDetailStorage,
} from '../api'

/** Formats a byte count for humans. */
function formatBytes(bytes: number): string {
  if (!bytes) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

/**
 * Shows what the captured request bodies currently occupy and lets an admin drop
 * them, either by running the retention policy now or by deleting everything.
 */
export function RequestDetailStorageCard() {
  const { t } = useTranslation()
  const [stats, setStats] = useState<RequestDetailStorage | null>(null)
  const [loading, setLoading] = useState(false)
  const [purgeOpen, setPurgeOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await getRequestDetailStorage()
      if (res.success) setStats(res.data)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const runRetention = async () => {
    setBusy(true)
    try {
      const res = await applyRequestDetailRetention()
      if (res.success) {
        toast.success(
          t('Retention applied: {{count}} rows removed', {
            count: res.data.deleted,
          })
        )
        await load()
      }
    } finally {
      setBusy(false)
    }
  }

  const purge = async () => {
    setBusy(true)
    try {
      const res = await purgeRequestDetailStorage()
      if (res.success) {
        toast.success(
          t('Deleted {{count}} stored bodies', { count: res.data.deleted })
        )
        setPurgeOpen(false)
        await load()
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className='rounded-lg border p-4'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex items-center gap-2 font-medium'>
          <HardDrive className='text-muted-foreground size-4' />
          {t('Request detail storage')}
        </div>
        <div className='flex items-center gap-2'>
          <Button
            type='button'
            size='sm'
            variant='ghost'
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw className={loading ? 'size-3.5 animate-spin' : 'size-3.5'} />
            <span className='ml-1'>{t('Refresh')}</span>
          </Button>
          <Button
            type='button'
            size='sm'
            variant='outline'
            onClick={() => void runRetention()}
            disabled={busy}
          >
            {t('Apply retention now')}
          </Button>
          <Button
            type='button'
            size='sm'
            variant='destructive'
            onClick={() => setPurgeOpen(true)}
            disabled={busy || !stats?.rows}
          >
            <Trash2 className='size-3.5' />
            <span className='ml-1'>{t('Delete all details')}</span>
          </Button>
        </div>
      </div>

      <div className='mt-3 grid grid-cols-2 gap-3 text-sm md:grid-cols-4'>
        <div>
          <div className='text-muted-foreground text-xs'>{t('Rows')}</div>
          <div className='font-medium tabular-nums'>
            {(stats?.rows ?? 0).toLocaleString()}
          </div>
        </div>
        <div>
          <div className='text-muted-foreground text-xs'>{t('Size')}</div>
          <div className='font-medium tabular-nums'>
            {formatBytes(stats?.bytes ?? 0)}
          </div>
        </div>
        <div>
          <div className='text-muted-foreground text-xs'>{t('Oldest')}</div>
          <div className='font-medium tabular-nums'>
            {stats?.oldest_at ? formatTimestampToDate(stats.oldest_at) : '-'}
          </div>
        </div>
        <div>
          <div className='text-muted-foreground text-xs'>{t('Newest')}</div>
          <div className='font-medium tabular-nums'>
            {stats?.newest_at ? formatTimestampToDate(stats.newest_at) : '-'}
          </div>
        </div>
      </div>

      <p className='text-muted-foreground mt-3 text-xs'>
        {t(
          'The retention policy runs hourly. Turning off detail capture stops new rows; existing rows are only removed by the policy or the buttons above.'
        )}
      </p>

      <AlertDialog open={purgeOpen} onOpenChange={setPurgeOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Delete all request details?')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                'This removes every stored input and output body. Usage summaries, tokens and costs stay intact.'
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t('Cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void purge()} disabled={busy}>
              {t('Delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
