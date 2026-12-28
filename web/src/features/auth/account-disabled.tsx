/* Copyright (C) 2023-2026 QuantumNous. AGPL-3.0. */
import { ShieldAlert } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { clearAuthentication } from '@/lib/auth-session'

import { logout } from './api'
import { AuthLayout } from './auth-layout'

export function AccountDisabled() {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(false)
  const params = new URLSearchParams(window.location.search)
  const reason = params.get('reason') === 'disabled' ? 'disabled' : 'login_disabled'
  const username = params.get('username') || ''

  const title =
    reason === 'disabled'
      ? t('Account disabled')
      : t('Login is disabled for this account')
  const description =
    reason === 'disabled'
      ? t('This account has been disabled. Please contact the administrator.')
      : t(
          'This account has been blocked from signing in. Please contact the administrator to restore access.'
        )

  const handleBack = async () => {
    setLoading(true)
    try {
      await logout()
    } catch {
      // The local session is cleared even when the server session is already gone.
    } finally {
      clearAuthentication(false)
      window.location.assign('/sign-in')
    }
  }

  return (
    <AuthLayout>
      <div className='bg-card w-full space-y-6 rounded-xl border p-6 shadow-sm sm:p-8'>
        <div className='flex flex-col items-center gap-4 text-center'>
          <div className='bg-destructive/10 text-destructive flex size-16 items-center justify-center rounded-full'>
            <ShieldAlert className='size-8' />
          </div>
          <div className='space-y-2'>
            <h2 className='text-xl font-semibold tracking-tight'>{title}</h2>
            <p className='text-muted-foreground text-sm leading-6'>
              {description}
            </p>
          </div>
          {username && (
            <Badge variant='secondary' className='font-mono'>
              {username}
            </Badge>
          )}
        </div>

        <div className='bg-muted/40 text-muted-foreground rounded-lg border px-4 py-3 text-center text-xs leading-5'>
          {t('Contact your platform administrator to request access.')}
        </div>

        <Button
          type='button'
          className='w-full'
          disabled={loading}
          onClick={() => void handleBack()}
        >
          {loading ? t('Please wait...') : t('Sign out and return to sign in')}
        </Button>
      </div>
    </AuthLayout>
  )
}
