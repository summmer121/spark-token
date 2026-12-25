import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'

import { useAuthRedirect } from '../../hooks/use-auth-redirect'

type LoginProviders = {
  ldap_enabled: boolean
  cas_enabled: boolean
  cas_login_url: string
}

/** LDAP / CAS 登录入口（启用时显示） */
export function ExternalLogin({ redirectTo }: { redirectTo?: string }) {
  const { t } = useTranslation()
  const [providers, setProviders] = useState<LoginProviders | null>(null)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const { handleLoginResult } = useAuthRedirect()

  useEffect(() => {
    let alive = true
    api
      .get('/api/user/login/providers')
      .then((res) => {
        if (alive) setProviders(res.data?.data ?? null)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  if (!providers || (!providers.ldap_enabled && !providers.cas_enabled)) {
    return null
  }

  const submitLdap = async () => {
    if (!username.trim() || !password) {
      toast.error('请输入 LDAP 用户名和密码')
      return
    }
    setLoading(true)
    try {
      const res = await api.post(
        '/api/user/login/ldap',
        { username: username.trim(), password },
        { skipAuthRefresh: true }
      )
      const body = res.data
      if (!body?.success) {
        throw new Error(body?.message || 'LDAP 登录失败')
      }
      await handleLoginResult(body.data, redirectTo)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'LDAP 登录失败')
    } finally {
      setLoading(false)
    }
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

      {providers.ldap_enabled && (
        <div className='space-y-2'>
          <Input
            placeholder='LDAP 用户名'
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete='username'
          />
          <Input
            type='password'
            placeholder='LDAP 密码'
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete='current-password'
            onKeyDown={(e) => {
              if (e.key === 'Enter') void submitLdap()
            }}
          />
          <Button
            type='button'
            variant='outline'
            className='w-full'
            disabled={loading}
            onClick={() => void submitLdap()}
          >
            {loading ? t('Signing in...') : 'LDAP 登录'}
          </Button>
        </div>
      )}

      {providers.cas_enabled && (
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
      )}
    </div>
  )
}
