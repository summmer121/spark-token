import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef, OnChangeFn, PaginationState } from '@tanstack/react-table'
import { Trash2 } from 'lucide-react'
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'

import {
  DataTableBulkActions,
  DataTablePage,
  DataTableViewOptions,
  useDataTable,
} from '@/components/data-table'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

const PACK_UNIT = 100_000_000

type PackRequest = {
  id: number
  user_id: number
  amount: number
  reason: string
  status: number
  review_note: string
  created_at: number
  reviewed_at: number
  approver_dept_id?: number
  approver_user_id?: number
  approver_dept_name?: string
  approver_user_name?: string
  reviewer_name?: string
  request_type?: string
  target_dept_id?: number
  target_dept_name?: string
  username?: string
}

function requestTypeLabel(req: PackRequest): string {
  if (req.request_type === 'department') {
    return `部门总 Token${req.target_dept_name ? `（${req.target_dept_name}）` : ''}`
  }
  return '个人叠加包'
}

function approverLabel(req: PackRequest): string {
  if (req.approver_user_name) {
    return req.approver_dept_name
      ? `${req.approver_user_name}（${req.approver_dept_name}）`
      : req.approver_user_name
  }
  return req.approver_dept_name || '平台管理员'
}

function actualApproverLabel(req: PackRequest): string {
  if (req.status !== 0 && req.reviewer_name) return req.reviewer_name
  return approverLabel(req)
}

function progressSummary(req: PackRequest): { step: string; detail: string } {
  const isDept = req.request_type === 'department'
  if (req.status === 1) {
    return {
      step: '第 3/3 步 · 已完成',
      detail: isDept ? '审批通过，部门总 token 已增加' : '审批通过，额度已到账',
    }
  }
  if (req.status === 2) {
    return { step: '已结束 · 未通过', detail: '申请被拒绝' }
  }
  return {
    step: '第 2/3 步 · 待审批',
    detail: `等待 ${approverLabel(req)} 审批`,
  }
}

type MyPackData = {
  billing_mode?: string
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

const STATUS_TABS = [
  { value: -1, label: '全部' },
  { value: 0, label: '待审批' },
  { value: 1, label: '已通过' },
  { value: 2, label: '已拒绝' },
]

function fmtTime(ts: number): string {
  if (!ts) return '-'
  return new Date(ts * 1000).toLocaleString()
}

function fmtTokens(value: number): string {
  if (!value) return '0'
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  return String(value)
}

function statusVariant(status: number): 'secondary' | 'destructive' | 'outline' {
  if (status === 1) return 'secondary'
  if (status === 2) return 'destructive'
  return 'outline'
}

function PackRequestsTable(props: {
  items: PackRequest[]
  isAdmin: boolean
  isLoading?: boolean
  isFetching?: boolean
  total?: number
  statusValue?: number
  onStatusValueChange?: (value: number) => void
  keywordValue?: string
  onKeywordValueChange?: (value: string) => void
  manualPagination?: boolean
  pagination?: PaginationState
  onPaginationChange?: OnChangeFn<PaginationState>
  noteMap?: Record<number, string>
  onNoteChange?: (id: number, value: string) => void
  onReview?: (req: PackRequest, approve: boolean, note?: string) => Promise<void>
  onDelete?: (req: PackRequest) => void
}) {
  const [localStatus, setLocalStatus] = useState(-1)
  const [localKeyword, setLocalKeyword] = useState('')
  const status = props.statusValue ?? localStatus
  const keyword = props.keywordValue ?? localKeyword
  const setStatus = props.onStatusValueChange ?? setLocalStatus
  const setKeyword = props.onKeywordValueChange ?? setLocalKeyword
  const [busy, setBusy] = useState(false)
  const [reviewingId, setReviewingId] = useState<number | null>(null)

  const handleSingleReview = async (req: PackRequest, approve: boolean) => {
    if (!props.onReview || reviewingId !== null) return
    setReviewingId(req.id)
    try {
      await props.onReview(req, approve, props.noteMap?.[req.id] ?? '')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setReviewingId(null)
    }
  }

  const filtered = useMemo(
    () =>
      props.manualPagination
        ? props.items
        : props.items.filter((item) => {
            if (status !== -1 && item.status !== status) return false
            if (!keyword.trim()) return true
            const kw = keyword.trim().toLowerCase()
            return (
              (item.username ?? '').toLowerCase().includes(kw) ||
              (item.reason ?? '').toLowerCase().includes(kw) ||
              String(item.id).includes(kw)
            )
          }),
    [props.items, props.manualPagination, status, keyword]
  )

  const columns = useMemo<ColumnDef<PackRequest>[]>(() => {
    const base: ColumnDef<PackRequest>[] = [
      ...(props.isAdmin
        ? ([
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
                  disabled={row.original.status !== 0}
                  onCheckedChange={(value) => row.toggleSelected(!!value)}
                  aria-label='选择行'
                />
              ),
              size: 40,
              enableSorting: false,
              enableHiding: false,
              enableResizing: false,
            },
          ] as ColumnDef<PackRequest>[])
        : []),
      {
        accessorKey: 'id',
        header: 'ID',
        size: 70,
        meta: { label: 'ID', mobileHidden: true },
        cell: ({ row }) => <span className='text-muted-foreground font-mono text-xs'>#{row.original.id}</span>,
      },
      ...(props.isAdmin
        ? ([
            {
              accessorKey: 'username',
              header: '申请人',
              size: 160,
              meta: { label: '申请人', mobileTitle: true },
              cell: ({ row }) => (
                <span className='font-medium'>{row.original.username || `#${row.original.user_id}`}</span>
              ),
            },
          ] as ColumnDef<PackRequest>[])
        : []),
      {
        id: 'request_type',
        header: '类型',
        size: 170,
        meta: { label: '类型' },
        cell: ({ row }) => (
          <Badge variant={row.original.request_type === 'department' ? 'default' : 'secondary'}>
            {requestTypeLabel(row.original)}
          </Badge>
        ),
      },
      {
        accessorKey: 'amount',
        header: () => <span className='block text-right'>数量</span>,
        size: 110,
        meta: { label: '数量' },
        cell: ({ row }) => (
          <span className='block text-right tabular-nums'>{fmtTokens(row.original.amount)}</span>
        ),
      },
      {
        accessorKey: 'reason',
        header: '理由',
        size: 260,
        meta: { label: '理由' },
        cell: ({ row }) => <span className='whitespace-normal break-words'>{row.original.reason || '-'}</span>,
      },
      {
        id: 'approver',
        header: '审批人',
        size: 160,
        meta: { label: '审批人' },
        cell: ({ row }) => (
          <span className='text-xs whitespace-normal break-words'>{actualApproverLabel(row.original)}</span>
        ),
      },
      {
        id: 'progress',
        header: '审批进度',
        size: 210,
        meta: { label: '审批进度' },
        cell: ({ row }) => {
          const p = progressSummary(row.original)
          return (
            <div className='flex flex-col gap-0.5 text-[11px]'>
              <span className='font-medium'>{p.step}</span>
              <span className='text-muted-foreground whitespace-normal break-words'>{p.detail}</span>
            </div>
          )
        },
      },
      {
        id: 'status',
        accessorKey: 'status',
        header: '状态',
        size: 90,
        meta: { label: '状态' },
        cell: ({ row }) => (
          <Badge variant={statusVariant(row.original.status)}>
            {STATUS_LABEL[row.original.status] ?? row.original.status}
          </Badge>
        ),
      },
      {
        accessorKey: 'review_note',
        header: props.isAdmin ? '备注' : '审批备注',
        size: 180,
        meta: { label: props.isAdmin ? '备注' : '审批备注' },
        cell: ({ row }) => <span>{row.original.review_note || '-'}</span>,
      },
      {
        accessorKey: 'created_at',
        header: '提交时间',
        size: 170,
        meta: { label: '提交时间' },
        cell: ({ row }) => (
          <span className='text-muted-foreground text-xs tabular-nums'>{fmtTime(row.original.created_at)}</span>
        ),
      },
      ...(props.isAdmin
        ? []
        : ([
            {
              accessorKey: 'reviewed_at',
              header: '审批时间',
              size: 170,
              meta: { label: '审批时间' },
              cell: ({ row }) => (
                <span className='text-muted-foreground text-xs tabular-nums'>
                  {fmtTime(row.original.reviewed_at)}
                </span>
              ),
            },
          ] as ColumnDef<PackRequest>[])),
      ...(props.isAdmin
        ? ([
            {
              id: 'actions',
              header: () => <span className='block text-right'>操作</span>,
              size: 290,
              enableSorting: false,
              enableHiding: false,
              meta: { label: '操作', mobileHidden: true, pinned: 'right' as const },
              cell: ({ row }) => (
                <div className='flex items-center justify-end gap-1'>
                  {row.original.status === 0 ? (
                    <>
                      <input
                        className='border-border bg-background h-8 w-24 rounded-md border px-2 text-xs'
                        placeholder='备注'
                        defaultValue={props.noteMap?.[row.original.id] ?? ''}
                        onChange={(e) => props.onNoteChange?.(row.original.id, e.target.value)}
                        aria-label='审批备注'
                      />
                      <Button
                        size='sm'
                        disabled={reviewingId !== null}
                        onClick={() => void handleSingleReview(row.original, true)}
                        aria-label='通过'
                      >
                        通过
                      </Button>
                      <Button
                        size='sm'
                        variant='outline'
                        disabled={reviewingId !== null}
                        onClick={() => void handleSingleReview(row.original, false)}
                        aria-label='拒绝'
                      >
                        拒绝
                      </Button>
                    </>
                  ) : (
                    <span className='text-muted-foreground text-xs'>-</span>
                  )}
                  <Button
                    size='icon'
                    variant='ghost'
                    className='text-destructive size-8'
                    title='删除记录（不影响已生效的叠加包）'
                    aria-label={`删除申请记录 #${row.original.id}`}
                    onClick={() => void props.onDelete?.(row.original)}
                  >
                    <Trash2 className='size-4' />
                  </Button>
                </div>
              ),
            },
          ] as ColumnDef<PackRequest>[])
        : []),
    ]
    return base
  }, [props])

  const { table } = useDataTable({
    data: filtered,
    columns,
    getRowId: (row) => String(row.id),
    enableRowSelection: props.isAdmin ? (row) => row.original.status === 0 : false,
    enableColumnResizing: true,
    columnVisibilityStorageKey: props.isAdmin ? 'pack-requests:admin:visibility' : 'pack-requests:mine:visibility',
    columnSizingStorageKey: props.isAdmin ? 'pack-requests:admin:sizing' : 'pack-requests:mine:sizing',
    initialPagination: { pageIndex: 0, pageSize: 20 },
    manualPagination: props.manualPagination,
    totalCount: props.total ?? filtered.length,
    pagination: props.pagination,
    onPaginationChange: props.onPaginationChange,
  })

  const runBulk = async (approve: boolean) => {
    const selected = table
      .getSelectedRowModel()
      .rows.map((row) => row.original)
      .filter((row) => row.status === 0)
    if (selected.length === 0 || !props.onReview) return
    setBusy(true)
    let ok = 0
    const errors: string[] = []
    try {
      for (const req of selected) {
        try {
          await props.onReview(req, approve, props.noteMap?.[req.id] ?? '')
          ok++
        } catch (error) {
          errors.push(`#${req.id}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      if (ok > 0) toast.success(approve ? `已批量通过 ${ok} 条申请` : `已批量拒绝 ${ok} 条申请`)
      if (errors.length > 0) toast.error(errors[0])
      table.resetRowSelection()
    } finally {
      setBusy(false)
    }
  }

  const toolbar = (
    <div className='flex flex-wrap items-center gap-2'>
      <div className='bg-muted/70 inline-flex rounded-lg p-0.5'>
        {STATUS_TABS.map((item) => (
          <button
            key={item.value}
            type='button'
            onClick={() => setStatus(item.value)}
            className={`rounded-md px-3 py-1 text-xs transition ${
              status === item.value
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
      <input
        className='border-border bg-background h-8 w-56 rounded-md border px-2 text-sm'
        placeholder={props.isAdmin ? '搜索申请人 / 理由 / ID' : '搜索理由 / ID'}
        value={keyword}
        onChange={(e) => setKeyword(e.target.value)}
        aria-label='搜索申请记录'
      />
      <span className='text-muted-foreground text-xs'>
        {props.total ?? filtered.length} 条记录
      </span>
      <div className='ms-auto'>
        <DataTableViewOptions table={table} />
      </div>
    </div>
  )

  return (
    <DataTablePage
      table={table}
      columns={columns}
      isLoading={props.isLoading}
      isFetching={props.isFetching}
      emptyTitle='暂无申请记录'
      applyHeaderSize
      fixedHeight={false}
      paginationInFooter={false}
      toolbar={toolbar}
      bulkActions={
        props.isAdmin ? (
          <DataTableBulkActions table={table} entityName='pack-request'>
            <Button size='sm' disabled={busy} onClick={() => void runBulk(true)}>
              批量通过
            </Button>
            <Button size='sm' variant='destructive' disabled={busy} onClick={() => void runBulk(false)}>
              批量拒绝
            </Button>
          </DataTableBulkActions>
        ) : undefined
      }
    />
  )
}

/** token 叠加包：用户申请 + 管理员审批 */
export function PackRequestsPage() {
  const role = useAuthStore((s) => s.auth.user?.role ?? 0)
  const currentUserId = useAuthStore((s) => s.auth.user?.id ?? 0)
  const isAdmin = role >= ROLE.ADMIN
  const queryClient = useQueryClient()
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [requestType, setRequestType] = useState<'personal' | 'department'>('personal')
  const [targetDeptId, setTargetDeptId] = useState(0)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [confirmValue, setConfirmValue] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [adminStatus, setAdminStatus] = useState(-1)
  const [adminKeyword, setAdminKeyword] = useState('')
  const [adminPageIndex, setAdminPageIndex] = useState(0)
  const [adminPageSize, setAdminPageSize] = useState(20)
  const [deleteTarget, setDeleteTarget] = useState<PackRequest | null>(null)
  const [deleting, setDeleting] = useState(false)
  const deferredAdminKeyword = useDeferredValue(adminKeyword)
  const noteRef = useRef<Record<number, string>>({})

  const { data: mine, isLoading } = useQuery<MyPackData>({
    queryKey: ['my-pack-requests'],
    enabled: !isAdmin,
    queryFn: async () => {
      const res = await api.get('/api/pack-request/my')
      requireServerSuccess(res.data)
      return res.data?.data ?? { billing_mode: 'plan', items: [], pack_total: 0, pack_used: 0, remaining: 0 }
    },
  })

  const { data: myDepts = [] } = useQuery<
    { id: number; name: string; parent_id: number; path: string; manager_user_id: number }[]
  >({
    queryKey: ['pack-request-departments'],
    enabled: !isAdmin,
    queryFn: async () => {
      const res = await api.get('/api/department/tree')
      requireServerSuccess(res.data)
      return res.data?.data ?? []
    },
  })
  const managedDepts = useMemo(
    () => myDepts.filter((d) => d.manager_user_id === currentUserId),
    [myDepts, currentUserId]
  )
  useEffect(() => {
    if (managedDepts.length === 0) {
      setRequestType('personal')
      setTargetDeptId(0)
      return
    }
    if (requestType === 'department' && !managedDepts.some((d) => d.id === targetDeptId)) {
      setTargetDeptId(managedDepts[0].id)
    }
  }, [managedDepts, requestType, targetDeptId])

  const { data: packApprover } = useQuery<{
    dept_id: number
    dept_name: string
    user_id: number
    user_name: string
  }>({
    queryKey: ['my-pack-approver', requestType, targetDeptId],
    enabled: !isAdmin,
    queryFn: async () => {
      const params = new URLSearchParams({ type: requestType })
      if (requestType === 'department') params.set('dept_id', String(targetDeptId))
      const res = await api.get(`/api/pack-request/approver?${params.toString()}`)
      requireServerSuccess(res.data)
      return res.data?.data ?? { dept_id: 0, dept_name: '平台管理员', user_id: 0, user_name: '' }
    },
  })

  const packApproverLabel = packApprover?.user_name
    ? `${packApprover.user_name}${packApprover.dept_name ? `（${packApprover.dept_name}）` : ''}`
    : packApprover?.dept_name || '平台管理员'

  const { data: myDeptBudget } = useQuery<{
    has_department?: boolean
    dept_name?: string
    period?: string
    mode?: string
    total_budget?: number
    total_used?: number
    remaining?: number
    shared_remaining?: number
    allocation_type?: string
    capped?: boolean
    cap?: number
    used?: number
    my_remaining?: number
    deduction_order?: string
  }>({
    queryKey: ['my-department-budget'],
    enabled: !isAdmin,
    queryFn: async () => {
      const res = await api.get('/api/department/budget/me')
      requireServerSuccess(res.data)
      return res.data?.data ?? {}
    },
  })

  const deptModeLabel =
    myDeptBudget?.mode === 'equal'
      ? '成员均分（按天折算）'
      : myDeptBudget?.mode === 'custom'
        ? '指定成员封顶 + 其余共享'
        : '共享总量'

  const { data: all, isFetching: allFetching } = useQuery<AllPackData>({
    queryKey: [
      'all-pack-requests',
      adminPageIndex,
      adminPageSize,
      adminStatus,
      deferredAdminKeyword,
    ],
    enabled: isAdmin,
    queryFn: async () => {
      const params = new URLSearchParams({
        p: String(adminPageIndex + 1),
        page_size: String(adminPageSize),
      })
      if (adminStatus >= 0) params.set('status', String(adminStatus))
      if (deferredAdminKeyword.trim()) {
        params.set('keyword', deferredAdminKeyword.trim())
      }
      const res = await api.get(`/api/pack-request/list?${params.toString()}`)
      requireServerSuccess(res.data)
      const payload = res.data?.data ?? { items: [], total: 0 }
      return { items: payload.items ?? [], total: payload.total ?? 0 }
    },
  })

  const submit = () => {
    const units = Number(amount)
    if (!Number.isSafeInteger(units) || units <= 0) {
      toast.error('请输入正整数份数（1 = 100M）')
      return
    }
    if (units > Math.floor(Number.MAX_SAFE_INTEGER / PACK_UNIT)) {
      toast.error('申请份数过大')
      return
    }
    if (requestType === 'department' && targetDeptId <= 0) {
      toast.error('请选择申请部门')
      return
    }
    setConfirmValue(units * PACK_UNIT)
    setConfirmOpen(true)
  }

  const doSubmit = async () => {
    if (confirmValue <= 0) return
    setSubmitting(true)
    try {
      const res = await api.post('/api/pack-request/create', {
        amount: confirmValue,
        reason,
        request_type: requestType,
        target_dept_id: requestType === 'department' ? targetDeptId : 0,
      })
      requireServerSuccess(res.data)
      const created = (res.data as { data?: PackRequest } | undefined)?.data
      toast.success(
        `已提交 ${fmtTokens(confirmValue)} 申请，审批人：${created ? approverLabel(created) : packApproverLabel}`
      )
      setConfirmOpen(false)
      setAmount('')
      setReason('')
      await queryClient.invalidateQueries({ queryKey: ['my-pack-requests'] })
      await queryClient.invalidateQueries({ queryKey: ['my-pack-approver'] })
      await queryClient.invalidateQueries({ queryKey: ['my-department-budget'] })
      if (isAdmin) {
        await queryClient.invalidateQueries({ queryKey: ['all-pack-requests'] })
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setSubmitting(false)
    }
  }

  const noteChange = useCallback((id: number, value: string) => {
    noteRef.current[id] = value
  }, [])

  const review = useCallback(
    async (req: PackRequest, approve: boolean, noteOverride?: string) => {
      const note = noteOverride ?? noteRef.current[req.id] ?? ''
      const res = (await api.post(`/api/pack-request/${req.id}/${approve ? 'approve' : 'reject'}`, { note })).data
      requireServerSuccess(res)
      if (noteOverride === undefined) toast.success(approve ? '已通过' : '已拒绝')
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['all-pack-requests'] }),
        queryClient.invalidateQueries({ queryKey: ['my-pack-requests'] }),
        queryClient.invalidateQueries({ queryKey: ['my-plan-status'] }),
      ])
    },
    [queryClient]
  )

  const requestDelete = useCallback((req: PackRequest) => {
    setDeleteTarget(req)
  }, [])

  const deleteRequest = useCallback(async () => {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      requireServerSuccess(
        (await api.delete(`/api/pack-request/${deleteTarget.id}`)).data
      )
      toast.success('申请记录已删除')
      setDeleteTarget(null)
      await queryClient.invalidateQueries({ queryKey: ['all-pack-requests'] })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setDeleting(false)
    }
  }, [deleteTarget, queryClient])

  const fieldClass = 'border-border bg-background h-8 rounded-md border px-2 text-sm'

  return (
    <>
    <SectionPageLayout>
      <SectionPageLayout.Title>{isAdmin ? '叠加包审核' : 'Token 叠加包'}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='space-y-6'>
          {!isAdmin && (
            <>
              {mine?.billing_mode === 'wallet' ? (
                <div className='rounded-lg border border-amber-500/60 bg-amber-50/60 p-4 text-sm dark:bg-amber-950/20'>
                  当前账户为<b>钱包余额模式</b>，按余额实时扣费，无需申请 Token 叠加包；如需补充额度请联系管理员充值余额。
                </div>
              ) : (
              <>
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

              {myDeptBudget?.has_department && (
                <div className='rounded-lg border p-4 text-xs'>
                  <h3 className='mb-2 text-sm font-semibold'>部门额度（{myDeptBudget.dept_name} · {myDeptBudget.period}）</h3>
                  <div className='grid grid-cols-2 gap-2 sm:grid-cols-4'>
                    <div>分配模式：<b>{deptModeLabel}</b></div>
                    <div>我的额度：<b>{myDeptBudget.capped ? fmtTokens(myDeptBudget.cap ?? 0) : '共享池'}</b></div>
                    <div>我已用：<b>{fmtTokens(myDeptBudget.used ?? 0)}</b></div>
                    <div>我的可用：<b>{fmtTokens(myDeptBudget.my_remaining ?? 0)}</b></div>
                    <div>部门总额：<b>{fmtTokens(myDeptBudget.total_budget ?? 0)}</b></div>
                    <div>部门已用：<b>{fmtTokens(myDeptBudget.total_used ?? 0)}</b></div>
                    <div>部门剩余：<b>{fmtTokens(myDeptBudget.remaining ?? 0)}</b></div>
                    <div>共享池剩余：<b>{fmtTokens(myDeptBudget.shared_remaining ?? 0)}</b></div>
                  </div>
                  <div className='text-muted-foreground mt-2 border-t pt-2'>
                    扣减顺序：{myDeptBudget.deduction_order || '部门额度优先 → 个人套餐 → 个人叠加包 → 钱包余额；每月 1 日 00:00 重置，不结转'}
                  </div>
                </div>
              )}

              <div className='rounded-lg border p-4'>
                <h3 className='mb-2 text-sm font-semibold'>申请叠加包</h3>
                {managedDepts.length > 0 && (
                  <div className='mb-3 flex flex-wrap items-center gap-2 text-xs'>
                    <span className='text-muted-foreground'>申请类型：</span>
                    <Button
                      size='sm'
                      variant={requestType === 'personal' ? 'default' : 'outline'}
                      onClick={() => setRequestType('personal')}
                    >
                      个人叠加包
                    </Button>
                    <Button
                      size='sm'
                      variant={requestType === 'department' ? 'default' : 'outline'}
                      onClick={() => setRequestType('department')}
                    >
                      部门总 Token 叠加包
                    </Button>
                    {requestType === 'department' && (
                      <select
                        className={fieldClass}
                        value={targetDeptId}
                        onChange={(e) => setTargetDeptId(Number(e.target.value))}
                      >
                        {managedDepts.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}
                <div className='bg-muted/40 mb-3 rounded-md border px-3 py-2 text-xs'>
                  <div>
                    当前审批人：<b>{packApproverLabel}</b>
                  </div>
                  {managedDepts.length > 0 && (
                    <div className='text-muted-foreground mt-0.5'>
                      部门管理员申请将自动提交给上一级管理员审批（不会自己审批自己）
                    </div>
                  )}
                  <div className='text-muted-foreground mt-0.5'>
                    {requestType === 'department'
                      ? '审批流程：提交申请 → 上级管理员审批 → 部门总 token 增加；当前为第 1/3 步（待提交）'
                      : '审批流程：提交申请 → 对应审批人审批 → 个人叠加包到账；当前为第 1/3 步（待提交）'}
                  </div>
                </div>
                <div className='flex flex-wrap gap-2'>
                  <input
                    className={`${fieldClass} w-48`}
                    placeholder='申请份数（1 = 100M）'
                    value={amount}
                    onChange={(e) => setAmount(e.target.value.replaceAll(/[^\d]/g, ''))}
                    inputMode='numeric'
                    pattern='[0-9]*'
                  />
                  <input
                    className={`${fieldClass} min-w-64 flex-1`}
                    placeholder='申请理由'
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  <Button onClick={submit} disabled={submitting}>
                    {submitting ? '提交中…' : '提交申请'}
                  </Button>
                </div>
                <p className='text-muted-foreground mt-2 text-xs'>
                  叠加包固定单位为 100M tokens，只需填写数字：1 = 100M，2 = 200M，3 = 300M……仅支持正整数。
                  {Number(amount) > 0 ? (
                    <span className='text-foreground ml-2 font-medium'>
                      本次申请：{fmtTokens(Number(amount) * PACK_UNIT)}
                    </span>
                  ) : null}
                </p>
              </div>
              </>
              )}

              <div>
                <h3 className='mb-2 text-sm font-semibold'>我的申请记录</h3>
                <PackRequestsTable items={mine?.items ?? []} isAdmin={false} isLoading={isLoading} />
              </div>
            </>
          )}

          {isAdmin && (
            <div>
              <h3 className='mb-2 text-sm font-semibold'>审批管理（全部申请）</h3>
              <PackRequestsTable
                items={all?.items ?? []}
                isAdmin
                isFetching={allFetching}
                total={all?.total ?? 0}
                statusValue={adminStatus}
                onStatusValueChange={(value) => {
                  setAdminStatus(value)
                  setAdminPageIndex(0)
                }}
                keywordValue={adminKeyword}
                onKeywordValueChange={(value) => {
                  setAdminKeyword(value)
                  setAdminPageIndex(0)
                }}
                manualPagination
                pagination={{ pageIndex: adminPageIndex, pageSize: adminPageSize }}
                onPaginationChange={(updater) => {
                  const next =
                    typeof updater === 'function'
                      ? updater({
                          pageIndex: adminPageIndex,
                          pageSize: adminPageSize,
                        })
                      : updater
                  setAdminPageIndex(next.pageIndex)
                  setAdminPageSize(next.pageSize)
                }}
                noteMap={noteRef.current}
                onNoteChange={noteChange}
                onReview={review}
                onDelete={requestDelete}
              />
            </div>
          )}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
    {confirmOpen && (
      <div className='fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4'>
        <div className='bg-card w-full max-w-md space-y-3 rounded-lg border p-4 text-sm shadow-xl'>
          <div className='text-base font-semibold'>确认提交申请</div>
          <div className='space-y-1.5 text-xs'>
            <div>申请类型：<b>{requestType === 'department' ? `部门总 Token 叠加包（${managedDepts.find((d) => d.id === targetDeptId)?.name || ''}）` : '个人叠加包'}</b></div>
            <div>申请数量：<b>{fmtTokens(confirmValue)} tokens</b></div>
            {reason.trim() && <div>申请理由：{reason.trim()}</div>}
            <div>审批人：<b className='text-primary'>{packApproverLabel}</b></div>
            <div className='text-muted-foreground'>流程：已提交 → 待审批（第 2/3 步）→ 完成（第 3/3 步）</div>
          </div>
          <div className='flex justify-end gap-2'>
            <Button size='sm' variant='outline' disabled={submitting} onClick={() => setConfirmOpen(false)}>返回修改</Button>
            <Button size='sm' disabled={submitting} onClick={() => void doSubmit()}>
              {submitting ? '提交中…' : '确认提交'}
            </Button>
          </div>
        </div>
      </div>
    )}
    <ConfirmDialog
      open={deleteTarget !== null}
      onOpenChange={(open) => {
        if (!open && !deleting) setDeleteTarget(null)
      }}
      title='删除申请记录'
      desc={
        <>
          确认删除申请记录 <b>#{deleteTarget?.id}</b>？
          <br />
          删除记录不会影响已经到账的叠加包额度。
        </>
      }
      cancelBtnText='取消'
      confirmText='确认删除'
      destructive
      isLoading={deleting}
      handleConfirm={() => void deleteRequest()}
    />
    </>
  )
}
