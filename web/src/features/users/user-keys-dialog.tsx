import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, KeyRound, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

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

/** 管理端：某个用户名下的密钥管理 + 该用户维度用量摘要 */
export function UserKeysDialog({
  user,
  onClose,
}: {
  user: AdminUser | null
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['admin-user-tokens', user?.id],
    enabled: user !== null,
    queryFn: () => fetchAdminUserTokens(user!.id),
  })

  const items = data?.items ?? []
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
    if (!user) return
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

  const rename = async (t: AdminUserToken) => {
    const name = window.prompt('新的密钥名称', t.name)
    if (name === null) return
    if (!name.trim()) {
      toast.error('名称不能为空')
      return
    }
    try {
      await updateAdminUserToken({ id: t.id, name: name.trim() })
      toast.success('已重命名')
      await refetch()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const remove = async (t: AdminUserToken) => {
    if (!window.confirm(`确认删除密钥「${t.name}」？`)) return
    try {
      await deleteAdminUserToken(t.id)
      toast.success('密钥已删除')
      await refetch()
      await queryClient.invalidateQueries({ queryKey: ['admin-users'] })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <Dialog
      open={user !== null}
      onOpenChange={(open) => !open && onClose()}
      title={`${user?.username ?? ''} 的密钥`}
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

        <div className='max-h-80 overflow-auto rounded-lg border'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>名称</TableHead>
                <TableHead>密钥</TableHead>
                <TableHead>分组</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>最近使用</TableHead>
                <TableHead className='text-right'>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow>
                  <TableCell colSpan={6} className='text-muted-foreground py-6 text-center text-sm'>
                    加载中…
                  </TableCell>
                </TableRow>
              ) : items.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className='text-muted-foreground py-6 text-center text-sm'>
                    该用户暂无密钥
                  </TableCell>
                </TableRow>
              ) : (
                items.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell className='font-medium'>{t.name || `#${t.id}`}</TableCell>
                    <TableCell>
                      <button
                        type='button'
                        className='flex items-center gap-1 font-mono text-xs hover:underline'
                        onClick={() => void copyKey(t.key)}
                        title='点击复制'
                      >
                        <KeyRound className='size-3' />
                        {t.masked_key}
                        <Copy className='size-3' />
                      </button>
                    </TableCell>
                    <TableCell>
                      <Badge variant='outline'>{t.group || 'default'}</Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant={t.status === 1 ? 'secondary' : 'outline'}>
                        {t.status === 1 ? '启用' : '禁用'}
                      </Badge>
                    </TableCell>
                    <TableCell className='text-muted-foreground text-xs'>
                      {fmtTime(t.accessed_time)}
                    </TableCell>
                    <TableCell className='text-right'>
                      <div className='flex justify-end gap-1'>
                        <Button
                          size='sm'
                          variant='ghost'
                          onClick={() => void rename(t)}
                        >
                          改名
                        </Button>
                        <Button
                          size='sm'
                          variant='ghost'
                          disabled={busy}
                          onClick={() => void toggle(t)}
                        >
                          {t.status === 1 ? '禁用' : '启用'}
                        </Button>
                        <Button
                          size='icon'
                          variant='ghost'
                          className='text-destructive'
                          onClick={() => void remove(t)}
                        >
                          <Trash2 className='size-4' />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    </Dialog>
  )
}
