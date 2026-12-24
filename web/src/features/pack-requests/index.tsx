import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { toast } from 'sonner'

import { SectionPageLayout } from '@/components/layout'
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
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

type PackRequest = {
  id: number
  user_id: number
  amount: number
  reason: string
  status: number
  review_note: string
  created_at: number
  reviewed_at: number
  username?: string
}

type MyPackData = {
  items: PackRequest[]
  pack_total: number
  pack_used: number
  remaining: number
}

type AllPackData = {
  items: PackRequest[]
  total: number
}

const STATUS_LABEL: Record<number, string> = {
  0: '待审批',
  1: '已通过',
  2: '已拒绝',
}

function fmtTime(ts: number): string {
  if (!ts) return '-'
  return new Date(ts * 1000).toLocaleString()
}

function fmtTokens(value: number): string {
  if (!value) return '0'
  if (value >= 1_000_000_000) return (value / 1_000_000_000).toFixed(2) + 'B'
  if (value >= 1_000_000) return (value / 1_000_000).toFixed(2) + 'M'
  if (value >= 1_000) return (value / 1_000).toFixed(1) + 'K'
  return String(value)
}

/** token 叠加包：用户申请 + 管理员审批 */
export function PackRequestsPage() {
  const role = useAuthStore((s) => s.auth.user?.role ?? 0)
  const isAdmin = role >= ROLE.ADMIN
  const queryClient = useQueryClient()
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [noteMap, setNoteMap] = useState<Record<number, string>>({})

  const { data: mine, isLoading } = useQuery<MyPackData>({
    queryKey: ['my-pack-requests'],
    queryFn: async () => {
      const res = await api.get('/api/pack-request/my')
      return (
        res.data?.data ?? { items: [], pack_total: 0, pack_used: 0, remaining: 0 }
      )
    },
  })

  const { data: all } = useQuery<AllPackData>({
    queryKey: ['all-pack-requests'],
    enabled: isAdmin,
    queryFn: async () => {
      const res = await api.get('/api/pack-request/list?p=1&page_size=100')
      return res.data?.data ?? { items: [], total: 0 }
    },
  })

  const submit = async () => {
    const value = Number(amount)
    if (!Number.isFinite(value) || value <= 0) {
      toast.error('请输入申请数量')
      return
    }
    setSubmitting(true)
    try {
      await api.post('/api/pack-request/create', { amount: value, reason })
      toast.success('已提交申请，等待管理员审批')
      setAmount('')
      setReason('')
      await queryClient.invalidateQueries({ queryKey: ['my-pack-requests'] })
      if (isAdmin) {
        await queryClient.invalidateQueries({ queryKey: ['all-pack-requests'] })
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setSubmitting(false)
    }
  }

  const review = async (req: PackRequest, approve: boolean) => {
    try {
      await api.post(`/api/pack-request/${req.id}/${approve ? 'approve' : 'reject'}`, {
        note: noteMap[req.id] ?? '',
      })
      toast.success(approve ? '已通过' : '已拒绝')
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['all-pack-requests'] }),
        queryClient.invalidateQueries({ queryKey: ['my-pack-requests'] }),
        queryClient.invalidateQueries({ queryKey: ['my-plan-status'] }),
      ])
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const fieldClass =
    'border-border bg-background h-8 rounded-md border px-2 text-sm'

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>Token 叠加包</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='space-y-6'>
          {/* 余额 */}
          <div className='flex flex-wrap items-center gap-4 rounded-lg border p-4 text-sm'>
            <span>
              叠加包总额：<b className='tabular-nums'>{fmtTokens(mine?.pack_total ?? 0)}</b>
            </span>
            <span>
              已用：<b className='tabular-nums'>{fmtTokens(mine?.pack_used ?? 0)}</b>
            </span>
            <span>
              剩余：<b className='tabular-nums'>{fmtTokens(mine?.remaining ?? 0)}</b>
            </span>
          </div>

          {/* 申请表单 */}
          <div className='rounded-lg border p-4'>
            <h3 className='mb-2 text-sm font-semibold'>申请叠加包</h3>
            <div className='flex flex-wrap gap-2'>
              <input
                className={fieldClass + ' w-48'}
                placeholder='申请数量（tokens）'
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ''))}
                inputMode='numeric'
              />
              <input
                className={fieldClass + ' min-w-64 flex-1'}
                placeholder='申请理由'
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
              <Button onClick={() => void submit()} disabled={submitting}>
                {submitting ? '提交中…' : '提交申请'}
              </Button>
            </div>
          </div>

          {/* 我的申请 */}
          <div>
            <h3 className='mb-2 text-sm font-semibold'>我的申请记录</h3>
            <div className='overflow-x-auto rounded-lg border'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>#</TableHead>
                    <TableHead className='text-right'>数量</TableHead>
                    <TableHead>理由</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead>审批备注</TableHead>
                    <TableHead>提交时间</TableHead>
                    <TableHead>审批时间</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoading ? (
                    <TableRow>
                      <TableCell colSpan={7} className='text-muted-foreground py-6 text-center text-sm'>
                        加载中…
                      </TableCell>
                    </TableRow>
                  ) : (mine?.items ?? []).length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className='text-muted-foreground py-6 text-center text-sm'>
                        暂无申请记录
                      </TableCell>
                    </TableRow>
                  ) : (
                    (mine?.items ?? []).map((r) => (
                      <TableRow key={r.id}>
                        <TableCell>{r.id}</TableCell>
                        <TableCell className='text-right tabular-nums'>
                          {fmtTokens(r.amount)}
                        </TableCell>
                        <TableCell>{r.reason || '-'}</TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              r.status === 1
                                ? 'secondary'
                                : r.status === 2
                                  ? 'destructive'
                                  : 'outline'
                            }
                          >
                            {STATUS_LABEL[r.status] ?? r.status}
                          </Badge>
                        </TableCell>
                        <TableCell>{r.review_note || '-'}</TableCell>
                        <TableCell>{fmtTime(r.created_at)}</TableCell>
                        <TableCell>{fmtTime(r.reviewed_at)}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </div>

          {/* 管理员审批 */}
          {isAdmin && (
            <div>
              <h3 className='mb-2 text-sm font-semibold'>审批管理（全部申请）</h3>
              <div className='overflow-x-auto rounded-lg border'>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>#</TableHead>
                      <TableHead>申请人</TableHead>
                      <TableHead className='text-right'>数量</TableHead>
                      <TableHead>理由</TableHead>
                      <TableHead>状态</TableHead>
                      <TableHead>备注</TableHead>
                      <TableHead>提交时间</TableHead>
                      <TableHead className='text-right'>操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(all?.items ?? []).length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={8} className='text-muted-foreground py-6 text-center text-sm'>
                          暂无申请
                        </TableCell>
                      </TableRow>
                    ) : (
                      (all?.items ?? []).map((r) => (
                        <TableRow key={r.id}>
                          <TableCell>{r.id}</TableCell>
                          <TableCell>{r.username || `#${r.user_id}`}</TableCell>
                          <TableCell className='text-right tabular-nums'>
                            {fmtTokens(r.amount)}
                          </TableCell>
                          <TableCell>{r.reason || '-'}</TableCell>
                          <TableCell>
                            <Badge
                              variant={
                                r.status === 1
                                  ? 'secondary'
                                  : r.status === 2
                                    ? 'destructive'
                                    : 'outline'
                              }
                            >
                              {STATUS_LABEL[r.status] ?? r.status}
                            </Badge>
                          </TableCell>
                          <TableCell>{r.review_note || '-'}</TableCell>
                          <TableCell>{fmtTime(r.created_at)}</TableCell>
                          <TableCell className='text-right'>
                            {r.status === 0 ? (
                              <div className='flex justify-end gap-1'>
                                <input
                                  className={fieldClass + ' w-28'}
                                  placeholder='备注'
                                  value={noteMap[r.id] ?? ''}
                                  onChange={(e) =>
                                    setNoteMap((prev) => ({
                                      ...prev,
                                      [r.id]: e.target.value,
                                    }))
                                  }
                                />
                                <Button size='sm' onClick={() => void review(r, true)}>
                                  通过
                                </Button>
                                <Button
                                  size='sm'
                                  variant='outline'
                                  onClick={() => void review(r, false)}
                                >
                                  拒绝
                                </Button>
                              </div>
                            ) : (
                              '-'
                            )}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
