import { useQuery } from '@tanstack/react-query'
import { Skeleton } from '@/components/ui/skeleton'

import { getApiKeys } from '../api'
import type { ApiKey } from '../types'
import { useApiKeys } from './api-keys-provider'
import { MyConnectionInfo } from './my-connection-info'

/** 管理员密钥页下方的接入信息，与普通用户密钥页保持一致。 */
export function ApiKeysConnectionInfo() {
  const { refreshTrigger } = useApiKeys()

  const { data, isLoading } = useQuery({
    queryKey: ['admin-api-keys-connection-info', refreshTrigger],
    queryFn: async () => {
      const res = await getApiKeys({ p: 1, size: 100 })
      return (res.data?.items ?? []) as ApiKey[]
    },
  })

  const keys = data ?? []

  if (isLoading && keys.length === 0) {
    return (
      <div className='mt-4 rounded-lg border p-4'>
        <div className='mb-3'>
          <Skeleton className='h-4 w-24' />
          <Skeleton className='mt-2 h-3 w-80' />
        </div>
        <Skeleton className='h-16 w-full' />
      </div>
    )
  }

  if (keys.length === 0) return null

  return (
    <div aria-label='接入信息'>
      <MyConnectionInfo keys={keys} />
    </div>
  )
}
