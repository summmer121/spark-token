import { useQuery } from '@tanstack/react-query'
import { Copy, KeyRound, Terminal } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { copyToClipboard } from '@/lib/copy-to-clipboard'
import { getServerAddress } from '@/lib/server-address'

import { getApiKeys } from '../api'
import { resolveApiKeyModels } from '../lib/api-key-models'
import { API_KEY_STATUS } from '../constants'
import type { ApiKey } from '../types'
import { CopyConnectionDialog } from './dialogs/copy-connection-dialog'
import { useApiKeys } from './api-keys-provider'

/**
 * 普通用户的「我的密钥」卡片：密钥由管理员分配，这里只读展示，
 * 提供复制完整 Key 与复制完整 curl 连接信息。
 */
export function MyKeysCard() {
  const { resolveRealKey } = useApiKeys()
  const [copiedId, setCopiedId] = useState<number | null>(null)
  const [dialog, setDialog] = useState<{
    key: string
    models: string[]
  } | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['my-api-keys-card'],
    queryFn: async () => {
      const res = await getApiKeys({ p: 1, size: 100 })
      return res.data?.items ?? []
    },
  })

  const keys = (data ?? []) as ApiKey[]

  const copyKey = async (k: ApiKey) => {
    const real = await resolveRealKey(k.id)
    if (!real) {
      toast.error('获取密钥失败')
      return
    }
    const ok = await copyToClipboard(real)
    if (ok) {
      toast.success('已复制完整密钥')
      setCopiedId(k.id)
      setTimeout(() => setCopiedId(null), 1500)
    } else {
      toast.error('复制失败，请手动复制')
    }
  }

  const openCurl = async (k: ApiKey) => {
    const real = await resolveRealKey(k.id)
    if (!real) {
      toast.error('获取密钥失败')
      return
    }
    const models = await resolveApiKeyModels(k)
    setDialog({ key: real, models })
  }

  if (isLoading) {
    return (
      <div className='text-muted-foreground rounded-lg border p-6 text-center text-sm'>
        加载中…
      </div>
    )
  }

  if (keys.length === 0) {
    return (
      <div className='text-muted-foreground rounded-lg border p-6 text-center text-sm'>
        暂无密钥，请联系管理员分配
      </div>
    )
  }

  return (
    <>
      <div className='grid gap-3'>
        {keys.map((k) => (
          <div key={k.id} className='rounded-lg border p-4'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <div className='flex items-center gap-2'>
                <KeyRound className='text-muted-foreground size-4' />
                <span className='font-medium'>{k.name || `#${k.id}`}</span>
                <Badge variant={k.status === API_KEY_STATUS.ENABLED ? 'secondary' : 'outline'}>
                  {k.status === API_KEY_STATUS.ENABLED ? '启用' : '禁用'}
                </Badge>
              </div>
              <div className='flex flex-wrap gap-2'>
                <Button size='sm' variant='outline' onClick={() => void copyKey(k)}>
                  <Copy className='mr-1 size-3.5' />
                  {copiedId === k.id ? '已复制' : '复制完整密钥'}
                </Button>
                <Button size='sm' variant='outline' onClick={() => void openCurl(k)}>
                  <Terminal className='mr-1 size-3.5' />
                  复制 curl 连接信息
                </Button>
              </div>
            </div>
            <div className='text-muted-foreground mt-2 text-xs'>
              分组：{k.group === 'auto'
                ? (k.auto_groups ?? []).join(' / ') || 'auto'
                : k.group || 'default'}
            </div>
          </div>
        ))}
      </div>

      <CopyConnectionDialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
        tokenKey={dialog?.key ?? ''}
        models={dialog?.models ?? []}
        serverAddress={getServerAddress()}
      />
    </>
  )
}
