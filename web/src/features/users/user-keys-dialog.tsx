import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { confirmDialog } from '@/components/confirm-dialog-service'
import type { ColumnDef } from '@tanstack/react-table'
import { Copy, KeyRound, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'

import {
  DataTableBulkActions,
  DataTablePage,
  useDataTable,
} from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'

import {
  createAdminUserToken,
  deleteAdminUserToken,
  fetchAdminUserTokens,
  updateAdminUserToken,
  type AdminUser,
  type AdminUserUsage,
  type AdminUserToken,
} from './api'

function fmtTokens(value: number): string {
  if (!value) return '0'
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  return String(value)
}

function fmtTime(ts: number): string {
  if (!ts) return '-'
  return new Date(ts * 1000).toLocaleString()
}

const EMPTY_TOKENS: AdminUserToken[] = []

/** 管理端：某个用户名下的密钥管理 + 该用户维度用量摘要 */
export function UserKeysDialog({
  user,
  onClose,
}: {
  user: AdminUser | null
  onClose: () => void
}) {
  // Mount the table/dialog state only while a user is selected. Keeping a
  // closed instance with its own data-table controller mounted alongside the
  // users table caused the whole page to lock up on the next interaction.
  if (!user) return null
  return <UserKeysDialogContent user={user} onClose={onClose} />
}

function UserKeysDialogContent({
  user,
  onClose,
}: {
  user: AdminUser
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)
  const [renameTarget, setRenameTarget] = useState<AdminUserToken | null>(null)
  const [renameValue, setRenameValue] = useState('')

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['admin-user-tokens', user.id],
    enabled: true,
    queryFn: () => fetchAdminUserTokens(user.id),
  })

  const items = useMemo(() => data?.items ?? EMPTY_TOKENS, [data])
  const usage: AdminUserUsage | undefined = data?.usage ?? undefined

  const copyKey = async (key: string) => {
    try {
      await navigator.clipboard.writeText(key)
      toast.success('已复制密钥')
    } catch {
      toast.error('复制失败，请手动复制')
    }
  }

  const create = async () => {
    setBusy(true)
    try {
      await createAdminUserToken(user.id, newName.trim())
      setNewName('')
      toast.success('密钥已创建')
      await refetch()
      await queryClient.invalidateQueries({
        queryKey: ['admin-users'],
      })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const toggle = async (t: AdminUserToken) => {
    setBusy(true)
    try {
      await updateAdminUserToken({
        id: t.id,
        status: t.status === 1 ? 2 : 1,
      })
      await refetch()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const openRename = (t: AdminUserToken) => {
    setRenameTarget(t)
    setRenameValue(t.name)
  }

  const submitRename = async () => {
    if (!renameTarget) return
    if (!renameValue.trim()) {
      toast.error('名称不能为空')
      return
    }
    try {
      await updateAdminUserToken({ id: renameTarget.id, name: renameValue.trim() })
      toast.success('已重命名')
      setRenameTarget(null)
      await refetch()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const remove = async (t: AdminUserToken) => {
    const ok = await confirmDialog({
      title: '确认删除密钥',
      desc: `确认删除密钥「${t.name}」？`,
      confirmText: '删除',
      destructive: true,
    })
    if (!ok) return
    try {
      await deleteAdminUserToken(t.id)
      toast.success('密钥已删除')
      await refetch()
      await queryClient.invalidateQueries({ queryKey: ['admin-users'] })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const columns = useMemo<ColumnDef<AdminUserToken>[]>(
    () => [
      {
        id: 'select',
        header: ({ table }) => (
          <Checkbox
            checked={table.getIsAllPageRowsSelected()}
            indeterminate={table.getIsSomePageRowsSelected()}
            onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
            aria-label='全选'
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(!!value)}
            aria-label='选择行'
          />
        ),
        size: 40,
        enableSorting: false,
        enableHiding: false,
        enableResizing: false,
      },
      {
        accessorKey: 'name',
        header: '名称',
        size: 150,
        meta: { label: '名称', mobileTitle: true },
        cell: ({ row }) => <span className='font-medium'>{row.original.name || `#${row.original.id}`}</span>,
      },
      {
        id: 'key',
        header: '密钥',
        size: 190,
        meta: { label: '密钥' },
        cell: ({ row }) => (
          <button
            type='button'
            className='flex items-center gap-1 font-mono text-xs hover:underline'
            onClick={() => void copyKey(row.original.key)}
            title='点击复制'
          >
            <KeyRound className='size-3' />
            {row.original.masked_key}
            <Copy className='size-3' />
          </button>
        ),
      },
      {
        id: 'status',
        accessorKey: 'status',
        header: '状态',
        size: 80,
        meta: { label: '状态' },
        cell: ({ row }) => (
          <Badge variant={row.original.status === 1 ? 'secondary' : 'outline'}>
            {row.original.status === 1 ? '启用' : '禁用'}
          </Badge>
        ),
      },
      {
        accessorKey: 'accessed_time',
        header: '最近使用',
        size: 160,
        meta: { label: '最近使用' },
        cell: ({ row }) => (
          <span className='text-muted-foreground text-xs tabular-nums'>{fmtTime(row.original.accessed_time)}</span>
        ),
      },
      {
        id: 'actions',
        header: () => <span className='block text-right'>操作</span>,
        size: 190,
        enableSorting: false,
        enableHiding: false,
        meta: { label: '操作', mobileHidden: true, pinned: 'right' as const },
        cell: ({ row }) => (
          <div className='flex justify-end gap-1'>
            <Button size='sm' variant='ghost' onClick={() => openRename(row.original)} aria-label='改名'>
              改名
            </Button>
            <Button size='sm' variant='ghost' disabled={busy} onClick={() => void toggle(row.original)} aria-label='启用或禁用'>
              {row.original.status === 1 ? '禁用' : '启用'}
            </Button>
            <Button
              size='icon'
              variant='ghost'
              className='text-destructive'
              onClick={() => void remove(row.original)}
              aria-label='删除'
            >
              <Trash2 className='size-4' />
            </Button>
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busy, items]
  )

  const { table } = useDataTable({
    data: items,
    columns,
    getRowId: (token) => String(token.id),
    enableRowSelection: true,
    enableColumnResizing: true,
    columnVisibilityStorageKey: 'user-keys:visibility',
    columnSizingStorageKey: 'user-keys:sizing',
    initialPagination: { pageIndex: 0, pageSize: 10 },
  })

  const runBulk = async (action: 'enable' | 'disable' | 'delete') => {
    const rows = table.getSelectedRowModel().rows.map((row) => row.original)
    if (rows.length === 0) return
    if (action === 'delete') {
      const ok = await confirmDialog({
        title: '确认删除密钥',
        desc: `确认删除所选 ${rows.length} 个密钥？`,
        confirmText: '删除',
        destructive: true,
      })
      if (!ok) return
    }
    setBusy(true)
    let ok = 0
    try {
      for (const token of rows) {
        try {
          if (action === 'delete') await deleteAdminUserToken(token.id)
          else await updateAdminUserToken({ id: token.id, status: action === 'enable' ? 1 : 2 })
          ok++
        } catch {
          // continue with remaining rows
        }
      }
      if (ok > 0) toast.success(`已处理 ${ok} 个密钥`)
      table.resetRowSelection()
      await refetch()
      await queryClient.invalidateQueries({ queryKey: ['admin-users'] })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
    <Dialog
      open={true}
      onOpenChange={(open) => !open && onClose()}
      title={`${user.username} 的密钥`}
      description='按用户维度管理密钥：新建 / 启用禁用 / 重命名 / 删除，并查看该用户的用量'
      footer={
        <div className='flex w-full items-center gap-2'>
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder='新密钥名称（可选）'
            className='border-border bg-background h-8 flex-1 rounded-md border px-2 text-sm'
          />
          <Button size='sm' onClick={() => void create()} disabled={busy}>
            <Plus className='mr-1 size-4' /> 新建密钥
          </Button>
          <Button size='sm' variant='outline' onClick={() => void refetch()}>
            <RefreshCw className='size-4' />
          </Button>
        </div>
      }
    >
      <div className='grid gap-4'>
        <div className='grid grid-cols-3 gap-2 text-sm'>
          {[
            { label: '今日', bucket: usage?.today },
            { label: '近 7 天', bucket: usage?.week },
            { label: '近 30 天', bucket: usage?.month },
          ].map((item) => (
            <div key={item.label} className='rounded-md border p-2'>
              <div className='text-muted-foreground text-xs'>{item.label}</div>
              <div className='mt-0.5 font-semibold tabular-nums'>
                {fmtTokens(item.bucket?.tokens ?? 0)}
                <span className='text-muted-foreground ml-1 text-[10px] font-normal'>
                  tokens
                </span>
              </div>
              <div className='text-muted-foreground text-xs tabular-nums'>
                {item.bucket?.requests ?? 0} 次请求
              </div>
            </div>
          ))}
        </div>

        <div className='max-h-96 overflow-auto'>
          <DataTablePage
            table={table}
            columns={columns}
            isLoading={isLoading}
            isFetching={isLoading}
            emptyTitle='该用户暂无密钥'
            applyHeaderSize
            fixedHeight={false}
            paginationInFooter={false}
            toolbarProps={{ searchPlaceholder: '搜索密钥名称…', searchKey: 'name' }}
            bulkActions={
              <DataTableBulkActions table={table} entityName='user-key'>
                <Button size='sm' variant='outline' disabled={busy} onClick={() => void runBulk('enable')}>
                  批量启用
                </Button>
                <Button size='sm' variant='outline' disabled={busy} onClick={() => void runBulk('disable')}>
                  批量禁用
                </Button>
                <Button size='sm' variant='destructive' disabled={busy} onClick={() => void runBulk('delete')}>
                  批量删除
                </Button>
              </DataTableBulkActions>
            }
          />
        </div>
      </div>
    </Dialog>
    <ConfirmDialog
      open={!!renameTarget}
      onOpenChange={(open) => {
        if (!open) setRenameTarget(null)
      }}
      title='重命名密钥'
      desc='请输入新的密钥名称。'
      confirmText='保存'
      handleConfirm={() => void submitRename()}
    >
      <input
        value={renameValue}
        onChange={(e) => setRenameValue(e.target.value)}
        placeholder='密钥名称'
        className='border-border bg-background h-9 w-full rounded-md border px-2 text-sm'
        autoFocus
      />
    </ConfirmDialog>
    </>
  )
}
