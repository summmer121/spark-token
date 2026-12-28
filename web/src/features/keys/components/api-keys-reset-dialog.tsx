/* Copyright (C) 2023-2026 QuantumNous. AGPL-3.0. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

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
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { copyToClipboard } from '@/lib/copy-to-clipboard'
import { handleServerError } from '@/lib/handle-server-error'

import { resetApiKey } from '../api'
import { ERROR_MESSAGES, SUCCESS_MESSAGES } from '../constants'
import { useApiKeys } from './api-keys-provider'

export function ApiKeysResetDialog() {
  const { t } = useTranslation()
  const { open, setOpen, currentRow, triggerRefresh, forgetResolvedKey } =
    useApiKeys()
  const [isResetting, setIsResetting] = useState(false)
  const [newKey, setNewKey] = useState('')

  const close = () => {
    setOpen(null)
    setNewKey('')
  }

  const handleReset = async () => {
    if (!currentRow) return
    setIsResetting(true)
    try {
      const result = await resetApiKey(currentRow.id)
      if (result.success && result.data?.key) {
        const fullKey = `sk-${result.data.key}`
        setNewKey(fullKey)
        forgetResolvedKey(currentRow.id)
        triggerRefresh()
        toast.success(t(SUCCESS_MESSAGES.API_KEY_RESET))
      } else {
        handleServerError(result, t(ERROR_MESSAGES.RESET_FAILED))
      }
    } catch (error) {
      handleServerError(error, t(ERROR_MESSAGES.UNEXPECTED))
    } finally {
      setIsResetting(false)
    }
  }

  const handleCopy = async () => {
    const ok = await copyToClipboard(newKey)
    if (ok) toast.success(t('Copied'))
  }

  return (
    <AlertDialog
      open={open === 'reset'}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !isResetting) close()
      }}
    >
      <AlertDialogContent>
        {newKey ? (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>{t('New API Key')}</AlertDialogTitle>
              <AlertDialogDescription>
                {t(
                  'The old key is now invalid. Copy and update your clients with the new key.'
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className='flex items-center gap-2'>
              <Input
                readOnly
                value={newKey}
                onFocus={(event) => event.currentTarget.select()}
                className='font-mono text-xs'
              />
              <Button type='button' size='sm' onClick={() => void handleCopy()}>
                {t('Copy')}
              </Button>
            </div>
            <AlertDialogFooter>
              <AlertDialogAction onClick={close}>
                {t('Done')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </>
        ) : (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>{t('Reset API key?')}</AlertDialogTitle>
              <AlertDialogDescription>
                {t(
                  'The old key for "{{name}}" will stop working immediately. This cannot be undone.',
                  { name: currentRow?.name ?? '' }
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={isResetting}>
                {t('Cancel')}
              </AlertDialogCancel>
              <AlertDialogAction
                onClick={(event) => {
                  event.preventDefault()
                  void handleReset()
                }}
                disabled={isResetting}
                variant='destructive'
              >
                {isResetting ? t('Resetting...') : t('Reset')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  )
}
