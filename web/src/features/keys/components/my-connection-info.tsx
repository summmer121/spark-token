import { Check, Copy, Loader2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'

import { Button } from '@/components/ui/button'
import { copyToClipboard } from '@/lib/copy-to-clipboard'
import { getServerAddress } from '@/lib/server-address'

import { resolveApiKeyModels } from '../lib/api-key-models'
import type { ApiKey } from '../types'
import { useApiKeys } from './api-keys-provider'

function CopyRow({
  label,
  value,
  onCopy,
  loading,
}: {
  label?: string
  value: string
  onCopy?: () => Promise<string | null>
  loading?: boolean
}) {
  const [copied, setCopied] = useState(false)
  const [copying, setCopying] = useState(false)

  const handleCopy = async () => {
    setCopying(true)
    try {
      const target = onCopy ? await onCopy() : value
      if (!target) return
      const ok = await copyToClipboard(target)
      if (ok) {
        setCopied(true)
        setTimeout(() => setCopied(false), 1500)
      }
    } finally {
      setCopying(false)
    }
  }

  return (
    <div className='flex items-start gap-3 px-3 py-2'>
      {label ? (
        <span className='text-muted-foreground w-20 shrink-0 pt-0.5 text-xs'>
          {label}
        </span>
      ) : null}
      <code className='min-w-0 flex-1 font-mono text-xs leading-relaxed break-all select-all'>
        {loading ? (
          <span className='text-muted-foreground inline-flex items-center gap-1'>
            <Loader2 className='size-3 animate-spin' /> 加载中…
          </span>
        ) : (
          value
        )}
      </code>
      <Button
        type='button'
        variant='ghost'
        size='icon'
        className='size-7 shrink-0'
        title='复制'
        aria-label={`复制${label || ''}`}
        disabled={copying}
        onClick={() => void handleCopy()}
      >
        {copying ? (
          <Loader2 className='size-3.5 animate-spin' />
        ) : copied ? (
          <Check className='size-3.5 text-green-600' />
        ) : (
          <Copy className='size-3.5' />
        )}
      </Button>
    </div>
  )
}

/** 普通用户密钥页下方的接入信息：URL / 可用模型清单 / 密钥逐行展示，每行可单独复制。 */
export function MyConnectionInfo({ keys }: { keys: ApiKey[] }) {
  const { resolveRealKeysBatch, resolveRealKey, resolvedKeys } = useApiKeys()
  const idsKey = keys.map((k) => k.id).join(',')
  const ids = useMemo(() => keys.map((k) => k.id), [idsKey])
  const requestedRef = useRef('')

  useEffect(() => {
    if (!idsKey || requestedRef.current === idsKey) return
    requestedRef.current = idsKey
    void resolveRealKeysBatch(ids)
  }, [idsKey, ids, resolveRealKeysBatch])

  const { data: models = [], isLoading: modelsLoading } = useQuery({
    queryKey: ['my-connection-models', idsKey],
    enabled: keys.length > 0,
    staleTime: 0,
    queryFn: async () => {
      const lists = await Promise.all(keys.map((k) => resolveApiKeyModels(k)))
      return Array.from(new Set(lists.flat())).sort()
    },
  })

  const serverAddress = getServerAddress()
  const baseUrl = `${serverAddress.replace(/\/+$/, '')}/v1`

  return (
    <section className='mt-4 rounded-lg border'>
      <div className='border-b px-4 py-3'>
        <h3 className='text-sm font-semibold'>接入信息</h3>
        <p className='text-muted-foreground mt-1 text-xs'>
          复制以下 URL、模型清单和密钥到本地客户端即可接入；每一行右侧均可单独复制。
        </p>
      </div>

      <div className='space-y-4 p-4'>
        <div className='space-y-1.5'>
          <div className='text-muted-foreground text-xs font-medium'>URL</div>
          <div className='divide-y rounded-md border'>
            <CopyRow label='服务地址' value={serverAddress} />
            <CopyRow label='Base URL' value={baseUrl} />
          </div>
        </div>

        <div className='space-y-1.5'>
          <div className='text-muted-foreground text-xs font-medium'>
            可使用模型清单{models.length > 0 ? `（${models.length}）` : ''}
          </div>
          <div className='divide-y rounded-md border'>
            {modelsLoading ? (
              <div className='text-muted-foreground inline-flex items-center gap-1 px-3 py-2 text-xs'>
                <Loader2 className='size-3 animate-spin' /> 加载模型中…
              </div>
            ) : models.length === 0 ? (
              <div className='text-muted-foreground px-3 py-2 text-xs'>
                当前暂无可用模型，请联系管理员检查分组模型配置
              </div>
            ) : (
              models.map((model) => <CopyRow key={model} value={model} />)
            )}
          </div>
        </div>

        <div className='space-y-1.5'>
          <div className='text-muted-foreground text-xs font-medium'>
            Key{keys.length > 0 ? `（${keys.length}）` : ''}
          </div>
          <div className='divide-y rounded-md border'>
            {keys.map((k) => {
              const fullKey = resolvedKeys[k.id]
              return (
                <CopyRow
                  key={k.id}
                  label={k.name || `#${k.id}`}
                  value={fullKey || ''}
                  loading={!fullKey}
                  onCopy={async () => fullKey || (await resolveRealKey(k.id))}
                />
              )
            })}
          </div>
        </div>
      </div>
    </section>
  )
}
