import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { getLoginProviders, type LoginProviders } from '@/features/auth/api'

/** 其他统一登录入口（CAS）；LDAP 已合并进主登录表单，不再单独区分。 */
export function ExternalLogin({ redirectTo: _redirectTo }: { redirectTo?: string }) {
  const { t } = useTranslation()
  const [providers, setProviders] = useState<LoginProviders | null>(null)

  useEffect(() => {
    let alive = true
    getLoginProviders().then((data) => {
      if (alive) setProviders(data)
    })
    return () => {
      alive = false
    }
  }, [])

  if (!providers?.cas_enabled) {
    return null
  }

  return (
    <div className='space-y-3'>
      <div className='relative'>
        <div className='absolute inset-0 flex items-center'>
          <span className='w-full border-t' />
        </div>
        <div className='relative flex justify-center text-xs uppercase'>
          <span className='bg-background text-muted-foreground px-2'>
            {t('Other sign-in options')}
          </span>
        </div>
      </div>
      <Button
        type='button'
        variant='outline'
        className='w-full'
        onClick={() => {
          window.location.href = providers.cas_login_url
        }}
      >
        CAS 统一认证登录
      </Button>
    </div>
  )
}
