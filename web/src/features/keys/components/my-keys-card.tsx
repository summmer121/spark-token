import { useQuery } from '@tanstack/react-query'
import dayjs from '@/lib/dayjs'
import { useMemo, useState } from 'react'
import type { ColumnDef } from '@tanstack/react-table'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { DataTablePage, useDataTable } from '@/components/data-table'
import { useMediaQuery } from '@/hooks'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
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
import { MyConnectionInfo } from './my-connection-info'

/**
 * 普通用户的「我的密钥」列表：密钥由管理员分配，这里只读展示，
 * 数据列与管理员密钥列表一致（去掉分组/模型/IP 限制），操作只有复制完整 curl。
 */
export function MyKeysCard() {
  const { t } = useTranslation()
  const { resolveRealKey } = useApiKeys()
  const [copyingId, setCopyingId] = useState<number | null>(null)
  const isNarrow = useMediaQuery('(max-width: 1100px)')
  const isVeryNarrow = useMediaQuery('(max-width: 820px)')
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

  const columns = useMemo<ColumnDef<ApiKey>[]>(
    () => {
      const all: ColumnDef<ApiKey>[] = [
      {
        accessorKey: 'name',
        header: '名称',
        size: 180,
        meta: { label: '名称', mobileTitle: true },
        cell: ({ row }) => <span className='font-medium'>{row.original.name || `#${row.original.id}`}</span>,
      },
      {
        id: 'status',
        accessorKey: 'status',
        header: '状态',
        size: 100,
        meta: { label: '状态' },
        cell: ({ row }) => {
          const statusConfig = API_KEY_STATUSES[row.original.status]
          return statusConfig ? (
            <StatusBadge label={t(statusConfig.label)} variant={statusConfig.variant} copyable={false} />
          ) : null
        },
      },
      {
        id: 'key',
        header: '密钥',
        size: 240,
        meta: { label: '密钥' },
        cell: ({ row }) => <ApiKeyCell apiKey={row.original} />,
      },
      {
        id: 'plan',
        header: '套餐',
        size: 320,
        meta: { label: '套餐' },
        cell: ({ row }) => <ApiKeyPlanCell tokenId={row.original.id} />,
      },
      {
        id: 'activity',
        header: '时间',
        size: 200,
        meta: { label: '时间' },
        cell: ({ row }) => <ApiKeyActivityCell apiKey={row.original} now={now} />,
      },
      {
        id: 'expires',
        header: '到期',
        size: 170,
        meta: { label: '到期' },
        cell: ({ row }) => {
          const k = row.original
          return k.expired_time === -1 ? (
            <StatusBadge label={t('Never')} variant='neutral' copyable={false} />
          ) : (
            <span
              className={`font-mono text-xs whitespace-nowrap tabular-nums ${
                k.expired_time * 1000 <= now ? 'text-destructive' : 'text-muted-foreground'
              }`}
            >
              {dayjs(k.expired_time * 1000).format('YYYY-MM-DD HH:mm:ss')}
            </span>
          )
        },
      },
      {
        id: 'actions',
        header: () => <span className='block text-right'>操作</span>,
        size: 120,
        enableSorting: false,
        enableHiding: false,
        meta: { label: '操作', mobileHidden: true, pinned: 'right' as const },
        cell: ({ row }) => (
          <div className='flex justify-end'>
            <Button
              size='sm'
              variant='outline'
              disabled={copyingId === row.original.id}
              onClick={() => void copyCurl(row.original)}
              aria-label='复制 curl'
              title='复制完整 curl'
            >
              复制 curl
            </Button>
          </div>
        ),
      },
      ]
      return all.filter((col) => {
        if (col.id === 'activity' && isNarrow) return false
        if (col.id === 'expires' && isVeryNarrow) return false
        return true
      })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [copyingId, now, t, isNarrow, isVeryNarrow]
  )

  const { table } = useDataTable({
    data: keys,
    columns,
    getRowId: (key) => String(key.id),
    enableRowSelection: false,
    enableColumnResizing: false,
    columnVisibilityStorageKey: 'my-keys:column-visibility',
    initialPagination: { pageIndex: 0, pageSize: 20 },
  })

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
      <DataTablePage
        table={table}
        columns={columns}
        isLoading={isLoading}
        emptyTitle='暂无密钥，请联系管理员分配'
        fixedHeight={false}
        paginationInFooter={false}
        toolbarProps={{ searchPlaceholder: '搜索密钥名称…', searchKey: 'name' }}
      />
      <MyConnectionInfo keys={keys} />
    </TokenBillingStatusContext>
  )
}
