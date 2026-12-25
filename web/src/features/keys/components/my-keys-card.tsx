import { useQuery } from '@tanstack/react-query'
import dayjs from '@/lib/dayjs'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { buildCurlSnippet } from '@/lib/channel-connection-info'
import { copyToClipboard } from '@/lib/copy-to-clipboard'
import { getServerAddress } from '@/lib/server-address'

import { getApiKeys } from '../api'
import { API_KEY_STATUSES } from '../constants'
import { resolveApiKeyModels } from '../lib/api-key-models'
import type { ApiKey } from '../types'
import {
  ApiKeyPlanCell,
  TokenBillingStatusContext,
  useTokenBillingStatuses,
} from './api-key-plan-cell'
import { ApiKeyActivityCell } from './api-key-timestamp-cell'
import { ApiKeyCell } from './api-keys-cells'
import { useApiKeys } from './api-keys-provider'

/**
 * 普通用户的「我的密钥」列表：密钥由管理员分配，这里只读展示，
 * 数据列与管理员密钥列表一致（去掉分组/模型/IP 限制），操作只有复制完整 curl。
 */
export function MyKeysCard() {
  const { t } = useTranslation()
  const { resolveRealKey } = useApiKeys()
  const [copyingId, setCopyingId] = useState<number | null>(null)
  const now = dayjs().unix()

  const { data, isLoading } = useQuery({
    queryKey: ['my-api-keys-card'],
    queryFn: async () => {
      const res = await getApiKeys({ p: 1, size: 100 })
      return res.data?.items ?? []
    },
  })

  const keys = (data ?? []) as ApiKey[]
  const billingQuery = useTokenBillingStatuses(keys.map((k) => k.id))
  const billingStatuses = billingQuery.data ?? {}

  const copyCurl = async (k: ApiKey) => {
    setCopyingId(k.id)
    try {
      const real = await resolveRealKey(k.id)
      if (!real) {
        toast.error('获取密钥失败')
        return
      }
      const models = await resolveApiKeyModels(k)
      const model = models[0]
      if (!model) {
        toast.error('当前密钥没有可用模型')
        return
      }
      const snippet = buildCurlSnippet(
        real,
        getServerAddress(),
        model,
        'chat_completions'
      )
      const ok = await copyToClipboard(snippet)
      if (ok) {
        toast.success('已复制完整 curl')
      } else {
        toast.error('复制失败，请手动复制')
      }
    } finally {
      setCopyingId(null)
    }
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
    <TokenBillingStatusContext value={billingStatuses}>
      <div className='overflow-x-auto rounded-lg border'>
        <Table withContainer={false}>
          <TableHeader>
            <TableRow>
              <TableHead>名称</TableHead>
              <TableHead>状态</TableHead>
              <TableHead>密钥</TableHead>
              <TableHead>套餐</TableHead>
              <TableHead>时间</TableHead>
              <TableHead>到期</TableHead>
              <TableHead className='text-right'>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {keys.map((k) => {
              const statusConfig = API_KEY_STATUSES[k.status]
              return (
                <TableRow key={k.id}>
                  <TableCell>
                    <span className='font-medium'>{k.name || `#${k.id}`}</span>
                  </TableCell>
                  <TableCell>
                    {statusConfig ? (
                      <StatusBadge
                        label={t(statusConfig.label)}
                        variant={statusConfig.variant}
                        copyable={false}
                      />
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <ApiKeyCell apiKey={k} />
                  </TableCell>
                  <TableCell>
                    <ApiKeyPlanCell tokenId={k.id} />
                  </TableCell>
                  <TableCell>
                    <ApiKeyActivityCell apiKey={k} now={now} />
                  </TableCell>
                  <TableCell>
                    {k.expired_time === -1 ? (
                      <StatusBadge label={t('Never')} variant='neutral' copyable={false} />
                    ) : (
                      <span
                        className={`font-mono text-xs whitespace-nowrap tabular-nums ${
                          k.expired_time * 1000 <= now
                            ? 'text-destructive'
                            : 'text-muted-foreground'
                        }`}
                      >
                        {dayjs(k.expired_time * 1000).format('YYYY-MM-DD HH:mm:ss')}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className='text-right'>
                    <Button
                      size='sm'
                      variant='outline'
                      disabled={copyingId === k.id}
                      onClick={() => void copyCurl(k)}
                    >
                      复制
                    </Button>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
    </TokenBillingStatusContext>
  )
}
