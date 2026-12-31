import { useQuery, useQueryClient } from '@tanstack/react-query'
import { confirmDialog } from '@/components/confirm-dialog-service'
import { useNavigate } from '@tanstack/react-router'
import {
  Building2,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  Lock,
  LockOpen,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  UserCog,
  X,
} from 'lucide-react'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { toast } from 'sonner'

import { HeaderFilterInput, HeaderFilterSelect } from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Separator } from '@/components/ui/separator'
import { CopyConnectionDialog } from '@/features/keys/components/dialogs/copy-connection-dialog'
import { ManagerPicker } from '@/features/departments/manager-picker'
import { resolveApiKeyModels } from '@/features/keys/lib/api-key-models'
import { api } from '@/lib/api'
import { getServerAddress } from '@/lib/server-address'

import {
  assignAdminPlan,
  bulkRevokeAdminUserPlans,
  bulkSetAdminUserDepartment,
  revokeAdminUserPlan,
  syncAdminLdapUsers,
  bulkSetAdminUserGroups,
  bulkSetAdminUserLoginAccess,
  createAdminUser,
  deleteAdminUser,
  fetchAdminPlans,
  fetchAdminUserTokens,
  fetchAdminUserIds,
  fetchAdminUsers,
  fetchLdapSyncConfig,
  updateLdapSyncConfig,
  type LdapSyncSchedule,
  fetchGroups,
  importAdminUsers,
  resetAdminUserKey,
  resetAdminUserPassword,
  setAdminUserLoginAccess,
  updateAdminUser,
  type AdminUser,
  type AdminUserPayload,
  type ImportUserRow,
} from './api'
import { PlanBindDialog } from '@/features/keys/components/plan-bind-dialog'
import { formatM } from '@/features/plans/format'
import { UserKeysDialog } from './user-keys-dialog'

const EMPTY_FORM: AdminUserPayload = {
  username: '',
  password: '',
  display_name: '',
  email: '',
  phone: '',
  department: '',
  department_id: 0,
  auto_groups: [],
  role: 1,
  status: 1,
}

function HeaderDateRangeFilter({
  label,
  from,
  to,
  onFromChange,
  onToChange,
}: {
  label: string
  from: string
  to: string
  onFromChange: (value: string) => void
  onToChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const active = Boolean(from || to)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [open])

  return (
    <div ref={rootRef} className='relative inline-flex max-w-full'>
      <button
        type='button'
        onClick={() => setOpen((v) => !v)}
        title={label}
        className='group/header flex min-w-0 items-center gap-1 text-left font-medium'
      >
        <span className='truncate'>{label}</span>
        <span className='relative inline-flex'>
          <Search
            className={`size-3 shrink-0 transition-opacity ${
              active
                ? 'text-primary opacity-100'
                : 'text-muted-foreground opacity-0 group-hover/header:opacity-70'
            }`}
          />
          {active ? (
            <span className='bg-primary absolute -top-0.5 -right-0.5 size-1.5 rounded-full' />
          ) : null}
        </span>
      </button>
      {open ? (
        <div className='bg-popover text-popover-foreground border-border absolute top-full left-0 z-50 mt-1 w-[240px] rounded-md border p-2 shadow-md'>
          <div className='flex items-center gap-1'>
            <input
              type='date'
              value={from}
              onChange={(e) => onFromChange(e.target.value)}
              aria-label='创建时间从'
              className='border-border bg-background h-7 min-w-0 flex-1 rounded border px-1 text-[11px]'
            />
            <span className='text-muted-foreground text-[10px]'>~</span>
            <input
              type='date'
              value={to}
              onChange={(e) => onToChange(e.target.value)}
              aria-label='创建时间至'
              className='border-border bg-background h-7 min-w-0 flex-1 rounded border px-1 text-[11px]'
            />
          </div>
          {active ? (
            <button
              type='button'
              onClick={() => {
                onFromChange('')
                onToChange('')
                setOpen(false)
              }}
              className='text-muted-foreground hover:text-foreground mt-2 text-xs'
            >
              清除日期筛选
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function fieldClass() {
  return 'border-border bg-background h-8 w-full rounded-md border px-2 text-sm'
}

function compactControlClass() {
  return 'border-border bg-background h-8 shrink-0 rounded-md border px-2 text-sm'
}

type ColumnId =
  | 'username'
  | 'display_name'
  | 'email'
  | 'phone'
  | 'department'
  | 'groups'
  | 'status'
  | 'role'
  | 'source'
  | 'key'
  | 'plan'
  | 'plan_expires_at'
  | 'created_at'
  | 'actions'

type ColumnDef = {
  id: ColumnId
  label: string
  align?: 'right'
  hideable?: boolean
  minWidth: number
}

const COLUMN_DEFS: ColumnDef[] = [
  { id: 'username', label: '用户名', minWidth: 110 },
  { id: 'display_name', label: '姓名', minWidth: 80 },
  { id: 'role', label: '角色', minWidth: 90 },
  { id: 'source', label: '来源', minWidth: 76 },
  { id: 'status', label: '状态', minWidth: 70 },
  { id: 'department', label: '部门', minWidth: 90 },
  { id: 'email', label: '邮箱', minWidth: 140 },
  { id: 'phone', label: '手机', minWidth: 110 },
  { id: 'groups', label: '分组', minWidth: 100 },
  { id: 'key', label: '密钥', minWidth: 170 },
  { id: 'plan', label: '套餐', minWidth: 100 },
  { id: 'created_at', label: '创建时间', minWidth: 150 },
  { id: 'plan_expires_at', label: '到期时间', minWidth: 150 },
  { id: 'actions', label: '操作', align: 'right', hideable: false, minWidth: 230 },
]

const CHECKBOX_COL_WIDTH = 40
const COLUMN_PREFS_KEY = 'admin-users:columns:v1'
const WIDTH_PREFS_KEY = 'admin-users:widths:v1'

function loadColumnVisibility(): Partial<Record<ColumnId, boolean>> {
  try {
    const raw = window.localStorage.getItem(COLUMN_PREFS_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') {
        return parsed as Partial<Record<ColumnId, boolean>>
      }
    }
  } catch {
    // ignore corrupted preferences
  }
  return {}
}

function loadColumnWidths(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(WIDTH_PREFS_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') {
        const mins = new Map(COLUMN_DEFS.map((d) => [d.id, d.minWidth]))
        const normalized: Record<string, number> = {}
        for (const [id, value] of Object.entries(parsed)) {
          const min = mins.get(id as ColumnId)
          if (min === undefined) continue
          const width = Number(value)
          if (Number.isFinite(width) && width > 0) {
            normalized[id] = Math.max(min, width)
          }
        }
        return normalized
      }
    }
  } catch {
    // ignore corrupted preferences
  }
  return {}
}

function fmtTime(ts: number): string {
  if (!ts) return '-'
  return new Date(ts * 1000).toLocaleString()
}

function fmtPlanExpiry(ts: number, planTitle: string): string {
  if (!planTitle || planTitle === '未分配') return '-'
  if (planTitle === 'Token 包' || planTitle === '钱包余额') return '-'
  if (!ts || ts < 0) return '永久'
  return new Date(ts * 1000).toLocaleString()
}

/** 管理端用户管理：CRUD + 批量操作 + 列显隐/列宽调整 + Excel 导入 */
export function UsersPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const [statusFilter, setStatusFilter] = useState<string>('')
  const [groupFilter, setGroupFilter] = useState<string>('')
  const [roleFilter, setRoleFilter] = useState<string>('')
  const [loginFilter, setLoginFilter] = useState<string>('')
  const [sourceFilter, setSourceFilter] = useState<string>('')
  const [usernameFilter, setUsernameFilter] = useState('')
  const [displayNameFilter, setDisplayNameFilter] = useState('')
  const [deptFilter, setDeptFilter] = useState('')
  const [orgDeptId, setOrgDeptId] = useState(0)
  const [orgExpanded, setOrgExpanded] = useState<Set<number>>(new Set())
  const [tableCollapsedDepts, setTableCollapsedDepts] = useState<Set<number>>(new Set())
  const orgExpandedInit = useRef(false)
  const [deptDialog, setDeptDialog] = useState<{
    id?: number
    name: string
    parent_id: number
    manager_user_id: number
    token_quota: number
    remark: string
  } | null>(null)
  const [deptSaving, setDeptSaving] = useState(false)
  const [bulkDeptOpen, setBulkDeptOpen] = useState(false)
  const [bulkDeptId, setBulkDeptId] = useState(0)
  const [emailFilter, setEmailFilter] = useState('')
  const [phoneFilter, setPhoneFilter] = useState('')
  const [accountStatusFilter, setAccountStatusFilter] = useState<string>('')
  const [planFilter, setPlanFilter] = useState<string>('')
  const [createdFrom, setCreatedFrom] = useState('')
  const [createdTo, setCreatedTo] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [jumpPage, setJumpPage] = useState('')
  const [selectingAll, setSelectingAll] = useState(false)
  const [editing, setEditing] = useState<AdminUserPayload | null>(null)
  const [saving, setSaving] = useState(false)
  const [created, setCreated] = useState<{
    username: string
    password?: string
    key?: string
  } | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [importRows, setImportRows] = useState<ImportUserRow[] | null>(null)
  const [importing, setImporting] = useState(false)
  const [ldapSyncing, setLdapSyncing] = useState(false)
  const [ldapDialogOpen, setLdapDialogOpen] = useState(false)
  const [ldapSchedule, setLdapSchedule] = useState<LdapSyncSchedule>({
    mode: 'off',
    weekday: 1,
    day: 1,
    hour: 3,
    minute: 0,
  })
  const [ldapLastAt, setLdapLastAt] = useState(0)
  const [ldapLastResult, setLdapLastResult] = useState<{
    total?: number
    created?: number
    updated?: number
    skipped?: number
  } | null>(null)
  const [ldapConfigLoading, setLdapConfigLoading] = useState(false)
  const [ldapConfigSaving, setLdapConfigSaving] = useState(false)
  const fileRef = useRef<HTMLInputElement | null>(null)

  // 批量选择与批量操作
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set())
  const [bulkGroupOpen, setBulkGroupOpen] = useState(false)
  const [bulkGroups, setBulkGroups] = useState<string[]>([])
  const [bulkBillingOpen, setBulkBillingOpen] = useState(false)
  const [editingPlanInfo, setEditingPlanInfo] = useState<{
    subscription_id: number
    title: string
    expires_at: number
  } | null>(null)
  const [editingPlanId, setEditingPlanId] = useState(0)
  const [editingPlanDays, setEditingPlanDays] = useState('30')
  const [editingPlanNote, setEditingPlanNote] = useState('')
  const [cancelPlanBusy, setCancelPlanBusy] = useState(false)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [keysUser, setKeysUser] = useState<AdminUser | null>(null)

  useEffect(() => {
    if (selectedIds.size === 0) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        const target = event.target as HTMLElement | null
        if (
          target?.closest('[role="dialog"]') ||
          target?.closest('[data-slot="dropdown-menu-content"]') ||
          target?.closest('[data-slot="select-content"]')
        ) {
          return
        }
        setSelectedIds(new Set())
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedIds.size])

  // 列显隐 / 列宽
  const [hiddenColumns, setHiddenColumns] = useState<
    Partial<Record<ColumnId, boolean>>
  >(() => loadColumnVisibility())
  const [colWidths, setColWidths] = useState<Record<string, number>>(() =>
    loadColumnWidths()
  )
  const tableWrapRef = useRef<HTMLDivElement | null>(null)
  const resizeStateRef = useRef<{
    id: ColumnId
    startX: number
    startWidth: number
    widths: Record<string, number>
    neighborId?: ColumnId | null
    neighborStart?: number | null
    minWidth?: number
    neighborMinWidth?: number
  } | null>(null)

  // 复制 curl（协议 / 模型 ID 可选）
  const [curlBusyId, setCurlBusyId] = useState<number | null>(null)
  const [curlDialog, setCurlDialog] = useState<{
    key: string
    models: string[]
  } | null>(null)

  const { data: groupList = [] } = useQuery({
    queryKey: ['admin-user-groups'],
    queryFn: fetchGroups,
    staleTime: 60_000,
  })

  const { data: planList = [] } = useQuery({
    queryKey: ['admin-plans'],
    queryFn: fetchAdminPlans,
    staleTime: 60_000,
  })

  type OrgDept = { id: number; name: string; parent_id: number; path: string; member_count: number; manager_user_id?: number; manager_name?: string; manager_username?: string; token_quota?: number; remark?: string }
  const { data: orgDepartments = [] } = useQuery({
    queryKey: ['admin-departments'],
    queryFn: async () => {
      const res = await api.get<{ success: boolean; data?: OrgDept[] }>('/api/department/tree')
      return res.data.data ?? []
    },
    staleTime: 30_000,
  })
  const orgChildren = useMemo(() => {
    const map = new Map<number, OrgDept[]>()
    for (const d of orgDepartments) {
      const key = d.parent_id || 0
      const list = map.get(key) ?? []
      list.push(d)
      map.set(key, list)
    }
    for (const list of map.values()) list.sort((a, b) => a.id - b.id)
    return map
  }, [orgDepartments])
  const deptPathNames = useMemo(() => {
    const byId = new Map(orgDepartments.map((d) => [d.id, d]))
    const map = new Map<number, string>()
    for (const d of orgDepartments) {
      const names = d.path
        .split('/')
        .filter(Boolean)
        .map((id) => byId.get(Number(id))?.name)
        .filter(Boolean)
      map.set(d.id, names.length > 0 ? names.join(' / ') : d.name)
    }
    return map
  }, [orgDepartments])
  const managedDeptsByUser = useMemo(() => {
    const map = new Map<number, string[]>()
    for (const d of orgDepartments) {
      if (!d.manager_user_id) continue
      const list = map.get(d.manager_user_id) ?? []
      list.push(d.name)
      map.set(d.manager_user_id, list)
    }
    return map
  }, [orgDepartments])
  useEffect(() => {
    if (orgExpandedInit.current || orgDepartments.length === 0) return
    orgExpandedInit.current = true
    setOrgExpanded(new Set(orgDepartments.map((d) => d.id)))
  }, [orgDepartments])

  const filterParams = useMemo(
    () => ({
      keyword: keyword.trim() || undefined,
      username: usernameFilter.trim() || undefined,
      display_name: displayNameFilter.trim() || undefined,
      department: deptFilter.trim() || undefined,
      department_id: orgDeptId || undefined,
      email: emailFilter.trim() || undefined,
      phone: phoneFilter.trim() || undefined,
      available: statusFilter === '' ? undefined : Number(statusFilter),
      source: sourceFilter || undefined,
      group: groupFilter || undefined,
      role: roleFilter === '' ? undefined : Number(roleFilter),
      status:
        accountStatusFilter === ''
          ? undefined
          : Number(accountStatusFilter),
      login_disabled:
        loginFilter === '' ? undefined : loginFilter === '1',
      plan: planFilter || undefined,
      created_from: createdFrom
        ? Math.floor(new Date(`${createdFrom}T00:00:00`).getTime() / 1000)
        : undefined,
      created_to: createdTo
        ? Math.floor(new Date(`${createdTo}T23:59:59`).getTime() / 1000)
        : undefined,
    }),
    [
      keyword,
      usernameFilter,
      displayNameFilter,
      deptFilter,
      emailFilter,
      phoneFilter,
      statusFilter,
      sourceFilter,
      groupFilter,
      roleFilter,
      accountStatusFilter,
      loginFilter,
      planFilter,
      createdFrom,
      createdTo,
    ]
  )

  const activeFilterCount = [
    keyword.trim(),
    usernameFilter.trim(),
    displayNameFilter.trim(),
    deptFilter.trim(),
    orgDeptId || '',
    emailFilter.trim(),
    phoneFilter.trim(),
    statusFilter,
    sourceFilter,
    groupFilter,
    roleFilter,
    accountStatusFilter,
    loginFilter,
    planFilter,
    createdFrom,
    createdTo,
  ].filter(Boolean).length

  const resetFilters = () => {
    setKeyword('')
    setUsernameFilter('')
    setDisplayNameFilter('')
    setDeptFilter('')
    setOrgDeptId(0)
    setEmailFilter('')
    setPhoneFilter('')
    setStatusFilter('')
    setSourceFilter('')
    setGroupFilter('')
    setRoleFilter('')
    setAccountStatusFilter('')
    setLoginFilter('')
    setPlanFilter('')
    setCreatedFrom('')
    setCreatedTo('')
    setPage(1)
  }

  const { data, isLoading } = useQuery({
    queryKey: [
      'admin-users',
      page,
      pageSize,
      keyword,
      usernameFilter,
      displayNameFilter,
      deptFilter,
      orgDeptId,
      emailFilter,
      phoneFilter,
      statusFilter,
      sourceFilter,
      groupFilter,
      roleFilter,
      accountStatusFilter,
      loginFilter,
      planFilter,
      createdFrom,
      createdTo,
    ],
    queryFn: () =>
      fetchAdminUsers({
        page,
        pageSize,
        ...filterParams,
      }),
  })
  const users = useMemo(() => data?.items ?? [], [data])
  const total = data?.total ?? 0
  const ldapDisabled = data?.ldap_enabled === false
  useEffect(() => {
    if (ldapDisabled && sourceFilter === 'ldap') setSourceFilter('')
  }, [ldapDisabled, sourceFilter])
  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  // 筛选条件变化时清空已选（避免把旧筛选的用户带到新条件下）；翻页保留已选，支持跨页批量
  useEffect(() => {
    setSelectedIds(new Set())
  }, [
    keyword,
    usernameFilter,
    displayNameFilter,
    deptFilter,
    orgDeptId,
    emailFilter,
    phoneFilter,
    statusFilter,
    sourceFilter,
    groupFilter,
    roleFilter,
    accountStatusFilter,
    loginFilter,
    planFilter,
    createdFrom,
    createdTo,
  ])

  useEffect(() => {
    if (page > totalPages) setPage(totalPages)
  }, [page, totalPages])

  const selectAllFiltered = async (notify = true) => {
    setSelectingAll(true)
    try {
      const res = await fetchAdminUserIds(filterParams)
      setSelectedIds(new Set(res.ids))
      if (notify) toast.success(`已全选筛选结果 ${res.ids.length} 人`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setSelectingAll(false)
    }
  }

  useEffect(() => {
    const count = Object.keys(colWidths).length
    try {
      if (count > 0) {
        window.localStorage.setItem(
          WIDTH_PREFS_KEY,
          JSON.stringify(colWidths)
        )
      } else {
        window.localStorage.removeItem(WIDTH_PREFS_KEY)
      }
    } catch {
      // ignore storage failures
    }
  }, [colWidths])

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ['admin-users'] })

  const visibleColumns = useMemo(
    () =>
      COLUMN_DEFS.filter(
        (col) => col.id === 'actions' || hiddenColumns[col.id] !== true
      ),
    [hiddenColumns]
  )

  const toggleColumn = (id: ColumnId) => {
    setHiddenColumns((prev) => {
      const next = { ...prev, [id]: !prev[id] }
      try {
        window.localStorage.setItem(COLUMN_PREFS_KEY, JSON.stringify(next))
      } catch {
        // ignore storage failures
      }
      return next
    })
  }

  const fixedLayout = Object.keys(colWidths).length > 0
  const tableWidth = useMemo(() => {
    if (!fixedLayout) return undefined
    return visibleColumns.reduce(
      (sum, col) =>
        sum + Math.max(colWidths[col.id] ?? col.minWidth, col.minWidth),
      CHECKBOX_COL_WIDTH
    )
  }, [fixedLayout, visibleColumns, colWidths])

  const stopResizeRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    return () => {
      stopResizeRef.current?.()
    }
  }, [])

  const startResize = useCallback(
    (event: React.MouseEvent<HTMLSpanElement>, id: ColumnId) => {
      event.preventDefault()
      event.stopPropagation()
      stopResizeRef.current?.()
      const table = tableWrapRef.current?.querySelector('table') ?? null
      if (!table) return
      // 按 data-col-id 精确测量每一列当前宽度（跳过勾选列与隐藏列）
      const widths: Record<string, number> = {}
      visibleColumns.forEach((col) => {
        const th = table.querySelector(
          `thead th[data-col-id="${col.id}"]`
        ) as HTMLElement | null
        if (th) {
          const measured = Math.round(th.getBoundingClientRect().width)
          widths[col.id] = Math.max(col.minWidth, measured)
        } else {
          widths[col.id] = colWidths[col.id] ?? col.minWidth
        }
      })
      const startWidth = widths[id] ?? 80
      const colIndex = visibleColumns.findIndex((c) => c.id === id)
      const nextCol =
        colIndex >= 0 ? visibleColumns[colIndex + 1] ?? null : null
      const currentColDef = visibleColumns.find((c) => c.id === id)
      resizeStateRef.current = {
        id,
        startX: event.clientX,
        startWidth,
        widths,
        neighborId: nextCol ? nextCol.id : null,
        neighborStart: nextCol ? (widths[nextCol.id] ?? nextCol.minWidth) : null,
        minWidth: currentColDef?.minWidth ?? 60,
        neighborMinWidth: nextCol?.minWidth ?? 60,
      }
      setColWidths({ ...widths })
      const prevCursor = document.body.style.cursor
      const prevSelect = document.body.style.userSelect
      document.body.style.cursor = 'col-resize'
      document.body.style.userSelect = 'none'

      const onMove = (moveEvent: MouseEvent) => {
        const state = resizeStateRef.current
        if (!state) return
        const rawDelta = Math.round(moveEvent.clientX - state.startX)
        if (
          state.neighborId &&
          state.neighborStart != null &&
          state.widths[state.neighborId] != null
        ) {
          // 拖动某列时由右侧相邻列吸收同样宽度，表格总宽不变；每列不低于自身最小宽度（操作列始终保留文字）
          const nextId = state.neighborId as ColumnId
          const neighborStart = state.neighborStart
          const minWidth = state.minWidth ?? 60
          const neighborMinWidth = state.neighborMinWidth ?? 60
          const delta = Math.min(
            neighborStart - neighborMinWidth,
            Math.max(-(state.startWidth - minWidth), rawDelta)
          )
          const targetWidth = Math.round(state.startWidth + delta)
          const neighborWidth = Math.round(neighborStart - delta)
          if (
            state.widths[state.id] === targetWidth &&
            state.widths[nextId] === neighborWidth
          ) {
            return
          }
          const next = {
            ...state.widths,
            [state.id]: targetWidth,
            [nextId]: neighborWidth,
          }
          state.widths = next
          setColWidths(next)
          return
        }
        const nextWidth = Math.max(state.minWidth ?? 60, Math.round(state.startWidth + rawDelta))
        if (state.widths[state.id] === nextWidth) return
        const next = { ...state.widths, [state.id]: nextWidth }
        state.widths = next
        setColWidths(next)
      }
      const onUp = () => {
        stopResizeRef.current?.()
      }
      stopResizeRef.current = () => {
        resizeStateRef.current = null
        stopResizeRef.current = null
        document.body.style.cursor = prevCursor
        document.body.style.userSelect = prevSelect
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
        window.removeEventListener('blur', onUp)
      }
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
      window.addEventListener('blur', onUp)
    },
    [visibleColumns, colWidths]
  )

  const resetColumnWidths = () => {
    setColWidths({})
  }

  const allSelected =
    total > 0 ? selectedIds.size >= total : users.length > 0 && users.every((u) => selectedIds.has(u.id))
  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(new Set())
      return
    }
    void selectAllFiltered(false)
  }
  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const refreshOrg = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['admin-departments'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-users'] }),
    ])
  }

  const saveOrgDept = async () => {
    if (!deptDialog) return
    if (!deptDialog.name.trim()) {
      toast.error('请输入部门名称')
      return
    }
    setDeptSaving(true)
    try {
      const res = await api.post('/api/department/save', {
        ...deptDialog,
        name: deptDialog.name.trim(),
      })
      if (!res.data?.success) throw new Error(res.data?.message || '保存失败')
      toast.success(deptDialog.id ? '部门已保存' : '部门已创建')
      setDeptDialog(null)
      await refreshOrg()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setDeptSaving(false)
    }
  }

  const deleteOrgDept = async (dept: OrgDept) => {
    const ok = await confirmDialog({
      title: '删除部门',
      desc: `确认删除部门「${dept.name}」？部门下有成员或子部门时无法删除。`,
      confirmText: '删除',
      destructive: true,
    })
    if (!ok) return
    try {
      const res = await api.delete(`/api/department/${dept.id}`)
      if (!res.data?.success) throw new Error(res.data?.message || '删除失败')
      toast.success('部门已删除')
      if (orgDeptId === dept.id) setOrgDeptId(0)
      await refreshOrg()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const runBulkDept = async () => {
    setBulkBusy(true)
    try {
      const res = await bulkSetAdminUserDepartment([...selectedIds], bulkDeptId)
      toast.success(`已移动 ${res.updated} 位用户`)
      setBulkDeptOpen(false)
      setSelectedIds(new Set())
      await refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBulkBusy(false)
    }
  }

  const openCreate = () => {
    setEditing({ ...EMPTY_FORM })
    setEditingPlanInfo(null)
    setEditingPlanId(0)
    setEditingPlanDays('30')
    setEditingPlanNote('')
  }
  const openEdit = (u: AdminUser) => {
    setEditingPlanInfo({
      subscription_id: u.subscription_id || 0,
      title: u.plan_title || '',
      expires_at: u.plan_expires_at,
    })
    setEditingPlanId(0)
    setEditingPlanDays('30')
    setEditingPlanNote('')
    setEditing({
      id: u.id,
      username: u.username,
      display_name: u.display_name,
      email: u.email,
      phone: u.phone,
      department: u.department,
      department_id: u.department_id ?? 0,
      auto_groups: [...(u.auto_groups ?? [])],
      role: u.role ?? 1,
      status: u.status,
      password: '',
      remark: '',
    })
  }

  const toggleGroup = (name: string) => {
    setEditing((prev) => {
      if (!prev) return prev
      const cur = prev.auto_groups ?? []
      return {
        ...prev,
        auto_groups: cur.includes(name)
          ? cur.filter((g) => g !== name)
          : [...cur, name],
      }
    })
  }

  const submit = async (goNext = false) => {
    if (!editing) return
    const editingId = editing.id
    if (!editing.id && !editing.username?.trim()) {
      toast.error('请输入用户名')
      return
    }
    setSaving(true)
    try {
      if (editing.id) {
        await updateAdminUser(editing)
        if ((editing.role ?? 1) < 10 && editingPlanId > 0) {
          await assignAdminPlan({
            userIds: [editing.id],
            planId: editingPlanId,
            days: Math.max(0, Number(editingPlanDays) || 0),
            note: editingPlanNote.trim(),
          })
          toast.success('已保存并更新套餐')
        } else {
          toast.success('已保存')
        }
      } else {
        const res = await createAdminUser(editing)
        setCreated({
          username: res.user.username,
          password: res.password,
          key: res.token?.key,
        })
      }
      await refresh()
      setEditing(null)
      if (goNext && editingId) {
        void navigate({ to: '/channels' })
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (u: AdminUser) => {
    const removeOk = await confirmDialog({
      title: '确认删除用户',
      desc: `确认删除用户 ${u.username}？其名下密钥也会一并删除。`,
      confirmText: '删除',
      destructive: true,
    })
    if (!removeOk) return
    try {
      await deleteAdminUser(u.id)
      toast.success('已删除')
      await refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const resetPassword = async (u: AdminUser) => {
    const passwordOk = await confirmDialog({
      title: '确认重置密码',
      desc: `确认重置 ${u.username} 的密码？`,
      confirmText: '重置',
      destructive: true,
    })
    if (!passwordOk) return
    try {
      const res = await resetAdminUserPassword(u.id)
      setCreated({ username: u.username, password: res.password })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const resetKey = async (u: AdminUser) => {
    if (!u.key_id) {
      toast.error('该用户还没有密钥')
      return
    }
    const keyOk = await confirmDialog({
      title: '确认重置密钥',
      desc: `确认重置 ${u.username} 的密钥？旧密钥将立即失效，调用方需要换成新密钥。`,
      confirmText: '重置密钥',
      destructive: true,
    })
    if (!keyOk) return
    try {
      const res = await resetAdminUserKey(u.id)
      setCreated({ username: u.username, key: `sk-${res.key}` })
      await refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const toggleLogin = async (u: AdminUser) => {
    const allow = u.login_disabled === true
    if (!allow) {
      const loginOk = await confirmDialog({
        title: '确认禁止登录',
        desc: `确认禁止 ${u.username} 登录平台？其密钥仍可继续调用模型。`,
        confirmText: '禁止登录',
        destructive: true,
      })
      if (!loginOk) return
    }
    try {
      await setAdminUserLoginAccess(u.id, allow)
      toast.success(allow ? '已允许登录' : '已禁止登录')
      await refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const copyCurl = async (u: AdminUser) => {
    if (curlBusyId !== null) return
    setCurlBusyId(u.id)
    try {
      const res = await fetchAdminUserTokens(u.id)
      const token = res.items.find((t) => t.id === u.key_id) ?? res.items[0]
      if (!token) {
        toast.error('该用户还没有密钥')
        return
      }
      const models = await resolveApiKeyModels({
        group: token.group,
        auto_groups: token.auto_groups,
      })
      setCurlDialog({ key: `sk-${token.key}`, models })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setCurlBusyId(null)
    }
  }

  const runBulkGroups = async () => {
    setBulkBusy(true)
    try {
      const res = await bulkSetAdminUserGroups([...selectedIds], bulkGroups)
      toast.success(`已为 ${res.updated} 位用户分配分组`)
      setBulkGroupOpen(false)
      await refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBulkBusy(false)
    }
  }

  const cancelEditingPlan = async () => {
    if (!editingPlanInfo?.subscription_id) return
    const cancelOk = await confirmDialog({
      title: '确认取消套餐',
      desc: `确认取消用户 ${editing?.username ?? ''} 的套餐「${editingPlanInfo.title || ''}」？取消后该用户将无可用套餐，调用会被拒绝。`,
      confirmText: '取消套餐',
      destructive: true,
    })
    if (!cancelOk) return
    setCancelPlanBusy(true)
    try {
      await revokeAdminUserPlan(editingPlanInfo.subscription_id)
      toast.success('已取消套餐')
      setEditingPlanInfo({ subscription_id: 0, title: '', expires_at: -1 })
      await refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setCancelPlanBusy(false)
    }
  }

  const runBulkRevokePlan = async () => {
    if (selectedIds.size === 0) {
      toast.error('请先选择用户')
      return
    }
    const bulkCancelOk = await confirmDialog({
      title: '确认取消套餐',
      desc: `确认取消所选 ${selectedIds.size} 位用户的套餐？取消后该用户将无可用套餐，调用会被拒绝。`,
      confirmText: '取消套餐',
      destructive: true,
    })
    if (!bulkCancelOk) return
    setBulkBusy(true)
    try {
      const res = await bulkRevokeAdminUserPlans([...selectedIds])
      toast.success(`已取消 ${res.revoked} 份套餐`)
      await refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBulkBusy(false)
    }
  }

  const runBulkLogin = async (allow: boolean) => {
    if (!allow) {
      const bulkLoginOk = await confirmDialog({
        title: '确认禁止登录',
        desc: `确认禁止所选 ${selectedIds.size} 位用户登录平台？其密钥仍可调用模型。`,
        confirmText: '禁止登录',
        destructive: true,
      })
      if (!bulkLoginOk) return
    }
    setBulkBusy(true)
    try {
      const res = await bulkSetAdminUserLoginAccess([...selectedIds], allow)
      toast.success(
        `已${allow ? '允许' : '禁止'} ${res.updated} 人登录${
          res.skipped ? `（跳过 ${res.skipped} 人）` : ''
        }`
      )
      await refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBulkBusy(false)
    }
  }

  const handleImport = async () => {
    const file = fileRef.current?.files?.[0]
    if (!file) {
      toast.error('请选择 Excel 文件')
      return
    }
    setImporting(true)
    try {
      const res = await importAdminUsers(file)
      setImportRows(res.items)
      toast.success(`导入完成：成功 ${res.success}，失败 ${res.failed}`)
      await refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setImporting(false)
    }
  }

  const loadLdapSyncConfig = async () => {
    setLdapConfigLoading(true)
    try {
      const cfg = await fetchLdapSyncConfig()
      setLdapSchedule(cfg.schedule ?? { mode: 'off', weekday: 1, day: 1, hour: 3, minute: 0 })
      setLdapLastAt(cfg.last_sync_at ?? 0)
      setLdapLastResult(cfg.last_result ?? null)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setLdapConfigLoading(false)
    }
  }

  const openLdapDialog = () => {
    setLdapDialogOpen(true)
    void loadLdapSyncConfig()
  }

  const syncLdap = async () => {
    setLdapSyncing(true)
    try {
      const res = await syncAdminLdapUsers()
      toast.success(
        `LDAP 同步完成：新增 ${res.created}，更新 ${res.updated}，跳过 ${res.skipped}`
      )
      if (res.failed.length > 0) {
        toast.warning(`有 ${res.failed.length} 个用户同步失败`)
      }
      setLdapLastAt(Math.floor(Date.now() / 1000))
      setLdapLastResult(res)
      await loadLdapSyncConfig()
      await refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setLdapSyncing(false)
    }
  }

  const ldapScheduleText = (sched: LdapSyncSchedule): string => {
    const pad = (n: number) => String(n).padStart(2, '0')
    const time = `${pad(sched.hour)}:${pad(sched.minute)}`
    if (sched.mode === 'off') return '已关闭'
    if (sched.mode === 'daily') return `每天 ${time}`
    if (sched.mode === 'weekly') {
      const names = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
      return `每${names[sched.weekday] ?? '周一'} ${time}`
    }
    return `每月 ${sched.day} 日 ${time}`
  }

  const saveLdapInterval = async () => {
    setLdapConfigSaving(true)
    try {
      await updateLdapSyncConfig(ldapSchedule)
      toast.success(
        ldapSchedule.mode === 'off'
          ? '已关闭 LDAP 自动同步'
          : `已设置自动同步：${ldapScheduleText(ldapSchedule)}`
      )
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setLdapConfigSaving(false)
    }
  }

  const renderUserLink = (u: AdminUser, label: ReactNode) => (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger
        render={
          <button
            type='button'
            className='hover:text-primary max-w-full cursor-pointer truncate text-left font-medium hover:underline'
            title='联动查看该用户关联页面'
          />
        }
      >
        {label}
      </DropdownMenuTrigger>
      <DropdownMenuContent align='start' className='w-44'>
        <DropdownMenuGroup>
          <DropdownMenuLabel className='max-w-40 truncate'>
            {u.username}
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => setKeysUser(u)}>
          查看密钥
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() =>
            void navigate({
              to: '/usage-logs/$section',
              params: { section: 'common' },
              search: { username: u.username },
            })
          }
        >
          用量日志
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() =>
            void navigate({
              to: '/plans/report',
              search: { keyword: u.username },
            })
          }
        >
          计费报表
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() =>
            void navigate({
              to: '/subscriptions',
              search: { keyword: u.username },
            })
          }
        >
          套餐订阅
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )

  const renderCell = (id: ColumnId, u: AdminUser): ReactNode => {
    switch (id) {
      case 'username':
        return (
          <span className='inline-flex items-center gap-1.5 font-medium'>
            {renderUserLink(u, <span className='truncate'>{u.username}</span>)}
            {(managedDeptsByUser.get(u.id)?.length ?? 0) > 0 && (
              <Badge
                variant='outline'
                className='border-primary/50 text-primary shrink-0 text-[10px]'
                title={`部门管理员：${(managedDeptsByUser.get(u.id) ?? []).join('、')}`}
              >
                部门管理员
              </Badge>
            )}
            {u.login_disabled && (
              <Badge variant='outline' className='text-destructive shrink-0'>
                禁止登录
              </Badge>
            )}
          </span>
        )
      case 'display_name':
        return u.display_name ? renderUserLink(u, u.display_name) : '-'
      case 'email':
        return u.email || '-'
      case 'phone':
        return u.phone || '-'
      case 'department':
        return deptPathNames.get(u.department_id) || u.department || '-'
      case 'groups':
        if (u.role >= 10) {
          return (
            <span className='text-muted-foreground text-xs'>全部（管理员）</span>
          )
        }
        return (
          <span className='flex flex-wrap gap-1'>
            {(u.auto_groups ?? []).length > 0 ? (
              u.auto_groups.map((g) => (
                <Badge key={g} variant='outline'>
                  {g}
                </Badge>
              ))
            ) : (
              <span
                className='text-destructive text-xs'
                title='未绑定分组，用户不可用'
              >
                未绑定
              </span>
            )}
          </span>
        )
      case 'source':
        return u.source === 'ldap' ? (
          <Badge variant='default'>LDAP</Badge>
        ) : u.source === 'cas' ? (
          <Badge variant='secondary'>CAS</Badge>
        ) : (
          <Badge variant='outline'>自建</Badge>
        )
      case 'status':
        return (
          <span title={u.unavailable_reason || undefined}>
            <Badge variant={u.available ? 'secondary' : 'destructive'}>
              {u.available ? '可用' : '不可用'}
            </Badge>
          </span>
        )
      case 'role':
        return (
          <Badge variant={u.role >= 10 ? 'secondary' : 'outline'}>
            {u.role >= 100 ? '超级管理员' : u.role >= 10 ? '管理员' : '普通用户'}
          </Badge>
        )
      case 'key':
        return (
          <span className='flex items-center gap-1.5'>
            <span
              className='min-w-0 truncate font-mono text-xs'
              title={u.key_masked || '-'}
            >
              {u.key_masked || '-'}
            </span>
            <Button
              size='icon'
              variant='ghost'
              className='size-7 shrink-0'
              title='复制 curl（可选协议 / 模型 ID）'
              disabled={curlBusyId !== null}
              onClick={() => void copyCurl(u)}
            >
              {curlBusyId === u.id ? (
                <Loader2 className='size-4 animate-spin' />
              ) : (
                <Copy className='size-4' />
              )}
            </Button>
          </span>
        )
      case 'plan':
        if (u.role >= 10) {
          return <span className='truncate'>不限</span>
        }
        if (u.billing_mode === 'token_pack') {
          const remaining = Math.max(0, Number(u.pack_total || 0) - Number(u.pack_used || 0))
          return (
            <span className='truncate' title='Token 包计费'>
              Token包 剩余 {formatM(remaining)}
            </span>
          )
        }
        if (u.billing_mode === 'wallet') {
          return (
            <span className='truncate' title='钱包余额计费'>
              钱包 ${Number(u.wallet_balance_usd || 0).toFixed(2)}
            </span>
          )
        }
        return (
          <span className='truncate' title={u.plan_title || '-'}>
            {u.plan_title || '-'}
          </span>
        )
      case 'plan_expires_at':
        return (
          <span className='truncate'>
            {u.role >= 10
              ? '永久'
              : fmtPlanExpiry(u.plan_expires_at, u.plan_title)}
          </span>
        )
      case 'created_at':
        return fmtTime(u.created_at)
      case 'actions':
        return (
          <div className='flex justify-end gap-1'>
            <Button
              size='icon'
              variant='ghost'
              title='编辑'
              onClick={() => openEdit(u)}
            >
              <Pencil className='size-4' />
            </Button>
            <Button
              size='icon'
              variant='ghost'
              title={u.login_disabled ? '允许登录' : '禁止登录'}
              onClick={() => void toggleLogin(u)}
            >
              {u.login_disabled ? (
                <LockOpen className='size-4' />
              ) : (
                <Lock className='size-4' />
              )}
            </Button>
            {u.source !== 'ldap' && u.source !== 'cas' && (
              <Button
                size='icon'
                variant='ghost'
                title='重置密码'
                onClick={() => void resetPassword(u)}
              >
                <RefreshCw className='size-4' />
              </Button>
            )}
            <Button
              size='icon'
              variant='ghost'
              title='重置密钥'
              onClick={() => void resetKey(u)}
            >
              <KeyRound className='size-4' />
            </Button>
            <Button
              size='icon'
              variant='ghost'
              title='删除'
              className='text-destructive'
              onClick={() => void remove(u)}
            >
              <Trash2 className='size-4' />
            </Button>
          </div>
        )
    }
  }

  const renderHeaderFilter = (
    id: ColumnId,
    label: string
  ): ReactNode => {
    const text = (
      value: string,
      setter: (v: string) => void,
      placeholder?: string
    ) => (
      <HeaderFilterInput
        label={label}
        value={value}
        onChange={(next) => {
          setPage(1)
          setter(next)
        }}
        placeholder={placeholder ?? `检索${label}`}
      />
    )
    switch (id) {
      case 'username':
        return text(usernameFilter, setUsernameFilter, '检索用户名')
      case 'display_name':
        return text(displayNameFilter, setDisplayNameFilter, '检索姓名')
      case 'department':
        return text(deptFilter, setDeptFilter, '检索部门')
      case 'email':
        return text(emailFilter, setEmailFilter, '检索邮箱')
      case 'phone':
        return text(phoneFilter, setPhoneFilter, '检索手机')
      case 'role':
        return (
          <HeaderFilterSelect
            label={label}
            value={roleFilter}
            onChange={(v) => {
              setPage(1)
              setRoleFilter(v)
            }}
            options={[
              { label: '全部角色', value: '' },
              { label: '普通用户', value: '1' },
              { label: '管理员', value: '10' },
              { label: '超级管理员', value: '100' },
            ]}
          />
        )
      case 'source':
        return (
          <HeaderFilterSelect
            label={label}
            value={sourceFilter}
            onChange={(v) => {
              setPage(1)
              setSourceFilter(v)
            }}
            options={[
              { label: '全部来源', value: '' },
              { label: '自建', value: 'local' },
              { label: 'CAS', value: 'cas' },
              ...(ldapDisabled ? [] : [{ label: 'LDAP', value: 'ldap' }]),
            ]}
          />
        )
      case 'status':
        return (
          <HeaderFilterSelect
            label={label}
            value={statusFilter}
            onChange={(v) => {
              setPage(1)
              setStatusFilter(v)
            }}
            options={[
              { label: '全部状态', value: '' },
              { label: '可用', value: '1' },
              { label: '不可用', value: '0' },
            ]}
          />
        )
      case 'groups':
        return (
          <HeaderFilterSelect
            label={label}
            value={groupFilter}
            onChange={(v) => {
              setPage(1)
              setGroupFilter(v)
            }}
            options={[
              { label: '全部分组', value: '' },
              ...(groupList.length > 0 ? groupList : ['default', 'vip', 'svip']).map(
                (g) => ({ label: g, value: g })
              ),
            ]}
          />
        )
      case 'plan':
        return (
          <HeaderFilterSelect
            label={label}
            value={planFilter}
            onChange={(v) => {
              setPage(1)
              setPlanFilter(v)
            }}
            options={[
              { label: '全部套餐', value: '' },
              { label: '未分配套餐', value: 'none' },
              ...planList.map((p) => ({
                label: p.title || `套餐 #${p.id}`,
                value: String(p.id),
              })),
            ]}
          />
        )
      case 'created_at':
        return (
          <HeaderDateRangeFilter
            label={label}
            from={createdFrom}
            to={createdTo}
            onFromChange={(v) => {
              setPage(1)
              setCreatedFrom(v)
            }}
            onToChange={(v) => {
              setPage(1)
              setCreatedTo(v)
            }}
          />
        )
      default:
        return null
    }
  }

  const colCount = visibleColumns.length + 1
  let tableBody: ReactNode
  if (isLoading) {
    tableBody = (
      <TableRow>
        <TableCell
          colSpan={colCount}
          className='text-muted-foreground py-6 text-center text-sm'
        >
          加载中…
        </TableCell>
      </TableRow>
    )
  } else if (users.length === 0) {
    tableBody = (
      <TableRow>
        <TableCell
          colSpan={colCount}
          className='text-muted-foreground py-6 text-center text-sm'
        >
          暂无用户
        </TableCell>
      </TableRow>
    )
  } else {
    const renderUserRow = (u: AdminUser) => (
      <TableRow key={u.id}>
        <TableCell className='pr-0' style={{ width: CHECKBOX_COL_WIDTH }}>
          <input
            type='checkbox'
            aria-label={`选择 ${u.username}`}
            checked={selectedIds.has(u.id)}
            onChange={() => toggleSelect(u.id)}
          />
        </TableCell>
        {visibleColumns.map((col) => (
          <TableCell
            key={col.id}
            className={
              (col.align === 'right' ? 'text-right tabular-nums ' : '') +
              (col.id === 'actions'
                ? 'bg-background sticky right-0 z-10 border-l shadow-[-6px_0_6px_-6px_rgba(0,0,0,0.35)] '
                : '') +
              (col.id === 'groups' ? '' : 'overflow-hidden')
            }
          >
            {renderCell(col.id, u)}
          </TableCell>
        ))}
      </TableRow>
    )

    const validDeptIds = new Set(orgDepartments.map((d) => d.id))
    const usersByDept = new Map<number, AdminUser[]>()
    for (const u of users) {
      const key = u.department_id && validDeptIds.has(u.department_id) ? u.department_id : -1
      const list = usersByDept.get(key) ?? []
      list.push(u)
      usersByDept.set(key, list)
    }
    const activeDeptIds = new Set<number>()
    for (const u of users) {
      if (!u.department_id || !validDeptIds.has(u.department_id)) continue
      const dept = orgDepartments.find((d) => d.id === u.department_id)
      if (!dept) continue
      for (const id of dept.path.split('/').filter(Boolean)) {
        const n = Number(id)
        if (n > 0) activeDeptIds.add(n)
      }
    }
    if (orgDeptId > 0) {
      const selectedDept = orgDepartments.find((d) => d.id === orgDeptId)
      if (selectedDept) {
        for (const id of selectedDept.path.split('/').filter(Boolean)) {
          const n = Number(id)
          if (n > 0) activeDeptIds.add(n)
        }
      }
    }
    const countDeptUsers = (dept: OrgDept) =>
      users.filter((u) => {
        if (!u.department_id || !validDeptIds.has(u.department_id)) return false
        const d = orgDepartments.find((x) => x.id === u.department_id)
        return Boolean(d && d.path.startsWith(dept.path))
      }).length
    const toggleTableDept = (id: number) => {
      setTableCollapsedDepts((prev) => {
        const next = new Set(prev)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        return next
      })
    }
    const deptSubtreeUserIds = (dept: OrgDept) =>
      users
        .filter((u) => {
          if (!u.department_id || !validDeptIds.has(u.department_id)) return false
          const d = orgDepartments.find((x) => x.id === u.department_id)
          return Boolean(d && d.path.startsWith(dept.path))
        })
        .map((u) => u.id)
    const toggleSelectDept = (dept: OrgDept) => {
      const ids = deptSubtreeUserIds(dept)
      if (ids.length === 0) return
      setSelectedIds((prev) => {
        const next = new Set(prev)
        const allIn = ids.every((id) => next.has(id))
        for (const id of ids) {
          if (allIn) next.delete(id)
          else next.add(id)
        }
        return next
      })
    }
    const toggleSelectUnassigned = () => {
      const ids = (usersByDept.get(-1) ?? []).map((u) => u.id)
      if (ids.length === 0) return
      setSelectedIds((prev) => {
        const next = new Set(prev)
        const allIn = ids.every((id) => next.has(id))
        for (const id of ids) {
          if (allIn) next.delete(id)
          else next.add(id)
        }
        return next
      })
    }
    const rows: ReactNode[] = []
    const renderDeptGroup = (dept: OrgDept, depth: number) => {
      if (!activeDeptIds.has(dept.id)) return
      const directUsers = usersByDept.get(dept.id) ?? []
      const children = (orgChildren.get(dept.id) ?? []).filter((c) => activeDeptIds.has(c.id))
      const collapsed = tableCollapsedDepts.has(dept.id)
      rows.push(
        <TableRow key={`dept-${dept.id}`} className='bg-muted/40 hover:bg-muted/50'>
          <TableCell colSpan={colCount} className='py-1' style={{ paddingLeft: 8 + depth * 18 }}>
            <div className='flex flex-wrap items-center gap-2'>
              {deptSubtreeUserIds(dept).length > 0 && (
                <label className='text-muted-foreground inline-flex cursor-pointer items-center gap-1 text-[11px] font-normal'>
                  <input
                    type='checkbox'
                    checked={deptSubtreeUserIds(dept).every((id) => selectedIds.has(id))}
                    onChange={() => toggleSelectDept(dept)}
                  />
                  全选
                </label>
              )}
              <button
                type='button'
                onClick={() => toggleTableDept(dept.id)}
                className='flex items-center gap-1.5 text-xs font-medium'
              >
                {collapsed ? <ChevronRight className='size-3.5' /> : <ChevronDown className='size-3.5' />}
                <Building2 className='size-3.5' />
                <span>{dept.name}</span>
                <span className='text-muted-foreground font-normal'>({countDeptUsers(dept)})</span>
                {dept.manager_user_id ? (
                  <span className='text-primary/90 ml-1 inline-flex items-center gap-1 text-[11px] font-normal'>
                    <UserCog className='size-3' />
                    管理员：{dept.manager_name || dept.manager_username || `#${dept.manager_user_id}`}
                  </span>
                ) : null}
              </button>
            </div>
          </TableCell>
        </TableRow>
      )
      if (collapsed) return
      directUsers.forEach((u) => rows.push(renderUserRow(u)))
      children.forEach((c) => renderDeptGroup(c, depth + 1))
    }
    const roots = orgDepartments.filter((d) => !d.parent_id)
    roots.forEach((d) => renderDeptGroup(d, 0))
    const unassigned = usersByDept.get(-1) ?? []
    if (unassigned.length > 0) {
      const collapsed = tableCollapsedDepts.has(-1)
      rows.push(
        <TableRow key='dept-unassigned' className='bg-muted/40 hover:bg-muted/50'>
          <TableCell colSpan={colCount} className='py-1 pl-2'>
            <div className='flex flex-wrap items-center gap-2'>
              {unassigned.length > 0 && (
                <label className='text-muted-foreground inline-flex cursor-pointer items-center gap-1 text-[11px] font-normal'>
                  <input
                    type='checkbox'
                    checked={unassigned.every((u) => selectedIds.has(u.id))}
                    onChange={toggleSelectUnassigned}
                  />
                  全选
                </label>
              )}
              <button
                type='button'
                onClick={() => toggleTableDept(-1)}
                className='flex items-center gap-1.5 text-xs font-medium'
              >
                {collapsed ? <ChevronRight className='size-3.5' /> : <ChevronDown className='size-3.5' />}
                <Building2 className='size-3.5' />
                <span>未分配部门</span>
                <span className='text-muted-foreground font-normal'>({unassigned.length})</span>
              </button>
            </div>
          </TableCell>
        </TableRow>
      )
      if (!collapsed) unassigned.forEach((u) => rows.push(renderUserRow(u)))
    }
    tableBody = rows
  }

  const groups = editing?.auto_groups ?? []

  const toggleOrgDept = (id: number) => {
    setOrgExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const renderOrgNodes = (parentId: number, depth: number): ReactNode =>
    (orgChildren.get(parentId) ?? []).map((d) => {
      const children = orgChildren.get(d.id) ?? []
      const expanded = orgExpanded.has(d.id)
      return (
        <div key={d.id}>
          <div
            className={`flex items-center gap-0.5 rounded-md py-0.5 pr-1 text-xs ${
              orgDeptId === d.id ? 'bg-primary/10 text-primary' : 'hover:bg-muted'
            }`}
            style={{ paddingLeft: 4 + depth * 14 }}
          >
            {children.length > 0 ? (
              <button
                type='button'
                className='hover:bg-background rounded p-0.5'
                onClick={(e) => {
                  e.stopPropagation()
                  toggleOrgDept(d.id)
                }}
              >
                {expanded ? <ChevronDown className='size-3.5' /> : <ChevronRight className='size-3.5' />}
              </button>
            ) : (
              <span className='inline-block w-[18px]' />
            )}
            <button
              type='button'
              className='min-w-0 flex-1 truncate text-left'
              onClick={() => {
                setOrgDeptId(d.id)
                setPage(1)
              }}
            >
              {d.name}
            </button>
            {d.manager_user_id ? (
              <span
                className='text-primary shrink-0'
                title={`部门管理员：${d.manager_name || d.manager_username || `#${d.manager_user_id}`}`}
              >
                <UserCog className='size-3' />
              </span>
            ) : null}
            <span className='text-muted-foreground shrink-0 text-[10px]'>{d.member_count}</span>
            <button
              type='button'
              title='编辑部门'
              className='hover:bg-background rounded p-0.5 opacity-70 hover:opacity-100'
              onClick={(e) => {
                e.stopPropagation()
                setDeptDialog({
                  id: d.id,
                  name: d.name,
                  parent_id: d.parent_id,
                  manager_user_id: d.manager_user_id ?? 0,
                  token_quota: d.token_quota ?? 0,
                  remark: d.remark ?? '',
                })
              }}
            >
              <Pencil className='size-3' />
            </button>
            <button
              type='button'
              title='删除部门'
              className='hover:bg-background text-destructive rounded p-0.5 opacity-70 hover:opacity-100'
              onClick={(e) => {
                e.stopPropagation()
                void deleteOrgDept(d)
              }}
            >
              <Trash2 className='size-3' />
            </button>
          </div>
          {expanded && renderOrgNodes(d.id, depth + 1)}
        </div>
      )
    })

  return (
    <>
      <SectionPageLayout>
        <SectionPageLayout.Title>用户管理</SectionPageLayout.Title>
        <SectionPageLayout.Content>
          <div className='flex flex-col gap-3 lg:flex-row'>
            <aside className='bg-card h-fit w-full shrink-0 rounded-lg border p-2 lg:w-56'>
              <div className='mb-2 flex items-center justify-between gap-1 px-1 text-xs font-semibold'>
                <span className='flex items-center gap-1.5'>
                  <Building2 className='size-3.5' />
                  部门组织架构
                </span>
                <span className='flex items-center gap-0.5'>
                  <button
                    type='button'
                    title='展开全部'
                    className='hover:bg-muted rounded p-1'
                    onClick={() => setOrgExpanded(new Set(orgDepartments.map((d) => d.id)))}
                  >
                    <ChevronDown className='size-3.5' />
                  </button>
                  <button
                    type='button'
                    title='收起全部'
                    className='hover:bg-muted rounded p-1'
                    onClick={() => setOrgExpanded(new Set())}
                  >
                    <ChevronRight className='size-3.5' />
                  </button>
                  <button
                    type='button'
                    title='新建部门'
                    className='hover:bg-muted rounded p-1'
                    onClick={() =>
                      setDeptDialog({
                        name: '',
                        parent_id: orgDeptId || 0,
                        manager_user_id: 0,
                        token_quota: 0,
                        remark: '',
                      })
                    }
                  >
                    <Plus className='size-3.5' />
                  </button>
                </span>
              </div>
              <button
                type='button'
                onClick={() => {
                  setOrgDeptId(0)
                  setPage(1)
                }}
                className={`mb-1 flex w-full items-center justify-between rounded-md px-2 py-1 text-xs ${
                  orgDeptId === 0 ? 'bg-primary/10 text-primary' : 'hover:bg-muted'
                }`}
              >
                <span>全部用户</span>
                <span className='text-muted-foreground text-[10px]'>{total}</span>
              </button>
              {orgDepartments.length === 0 ? (
                <div className='text-muted-foreground px-2 py-3 text-center text-[11px]'>暂无部门</div>
              ) : (
                <div className='max-h-[60vh] overflow-auto'>{renderOrgNodes(0, 0)}</div>
              )}
            </aside>
            <div className='min-w-0 flex-1'>
          <div className='mb-3 flex flex-wrap items-center gap-2'>
            <input
              value={keyword}
              onChange={(e) => {
                setPage(1)
                setKeyword(e.target.value)
              }}
              placeholder='搜索 用户名 / 姓名 / 邮箱 / 手机 / 部门'
              className={compactControlClass() + ' w-56'}
            />
            {activeFilterCount > 0 && (
              <>
                <Badge variant='secondary'>已筛选 {activeFilterCount} 项</Badge>
                <Button
                  size='sm'
                  variant='ghost'
                  className='shrink-0'
                  onClick={resetFilters}
                >
                  清除筛选
                </Button>
              </>
            )}
            <span className='text-muted-foreground shrink-0 text-xs whitespace-nowrap'>
              共 {total} 人
            </span>
            <Button
              size='sm'
              variant='ghost'
              className='h-7 shrink-0 px-2 text-xs'
              onClick={() => setTableCollapsedDepts(new Set())}
              title='展开全部分组'
            >
              <ChevronDown className='mr-1 size-3.5' />
              展开分组
            </Button>
            <Button
              size='sm'
              variant='ghost'
              className='h-7 shrink-0 px-2 text-xs'
              onClick={() =>
                setTableCollapsedDepts(
                  new Set([...orgDepartments.map((d) => d.id), -1])
                )
              }
              title='收起全部分组'
            >
              <ChevronRight className='mr-1 size-3.5' />
              收起分组
            </Button>
            <Button
              size='sm'
              variant='outline'
              className='shrink-0'
              disabled={!fixedLayout}
              onClick={resetColumnWidths}
              title='恢复自适应列宽'
            >
              重置列宽
            </Button>
            <div className='ml-auto flex shrink-0 items-center gap-2'>
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant='outline'
                      className='shrink-0'
                      aria-label='查看'
                    />
                  }
                >
                  查看
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align='end'
                  className='min-w-[150px] w-auto max-w-[240px]'
                >
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>切换列</DropdownMenuLabel>
                    {COLUMN_DEFS.filter((c) => c.hideable !== false).map(
                      (col) => (
                        <DropdownMenuCheckboxItem
                          key={col.id}
                          checked={hiddenColumns[col.id] !== true}
                          onCheckedChange={() => toggleColumn(col.id)}
                        >
                          {col.label}
                        </DropdownMenuCheckboxItem>
                      )
                    )}
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                size='sm'
                variant='outline'
                disabled={ldapSyncing}
                onClick={() => openLdapDialog()}
                title='立即同步 LDAP 用户或设置自动同步周期'
              >
                <RefreshCw className={`mr-1 size-4 ${ldapSyncing ? 'animate-spin' : ''}`} />
                同步 LDAP 用户
              </Button>
              <Button
                size='sm'
                variant='outline'
                onClick={() => setImportOpen(true)}
              >
                <Upload className='mr-1 size-4' />
                Excel 导入
              </Button>
              <Button size='sm' onClick={openCreate}>
                <Plus className='mr-1 size-4' />
                新建用户
              </Button>
            </div>
          </div>

          {selectedIds.size > 0 && (
            <div className='fixed top-20 left-1/2 z-50 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-xl transition-all delay-100 duration-300 ease-out'>
              <div className='bg-background/95 supports-[backdrop-filter]:bg-background/60 flex flex-wrap items-center gap-2 rounded-xl border p-2 shadow-xl backdrop-blur-lg'>
                <Button
                  variant='outline'
                  size='icon'
                  onClick={() => setSelectedIds(new Set())}
                  disabled={bulkBusy}
                  className='size-6'
                  aria-label='取消选择'
                  title='取消选择 (Esc)'
                >
                  <X />
                </Button>
                <Separator orientation='vertical' className='h-5' aria-hidden='true' />
                <div className='flex items-center gap-x-1 text-sm'>
                  <Badge
                    variant='default'
                    className='min-w-8 rounded-lg'
                    aria-label={`已选择 ${selectedIds.size} 位用户`}
                  >
                    {selectedIds.size}
                  </Badge>
                  <span>用户已选（可跨页批量操作）</span>
                </div>
                <Separator orientation='vertical' className='h-5' aria-hidden='true' />
              <Button
                size='sm'
                variant='outline'
                disabled={bulkBusy}
                onClick={() => {
                  setBulkDeptId(orgDeptId || 0)
                  setBulkDeptOpen(true)
                }}
              >
                移动到部门
              </Button>
              <Button
                size='sm'
                variant='outline'
                disabled={bulkBusy}
                onClick={() => {
                  setBulkGroups([])
                  setBulkGroupOpen(true)
                }}
              >
                批量分配分组
              </Button>
              <Button
                size='sm'
                variant='outline'
                disabled={bulkBusy}
                onClick={() => setBulkBillingOpen(true)}
              >
                设置用户计费
              </Button>
              <Button
                size='sm'
                variant='outline'
                className='text-destructive'
                disabled={bulkBusy}
                onClick={() => void runBulkRevokePlan()}
              >
                批量取消套餐
              </Button>
              <Button
                size='sm'
                variant='outline'
                disabled={bulkBusy}
                onClick={() => void runBulkLogin(true)}
              >
                允许登录
              </Button>
              <Button
                size='sm'
                variant='outline'
                disabled={bulkBusy}
                onClick={() => void runBulkLogin(false)}
              >
                禁止登录
              </Button>
              </div>
            </div>
          )}

          <div ref={tableWrapRef} className='overflow-x-auto rounded-lg border'>
            <Table
              className={fixedLayout ? 'table-fixed' : 'table-auto'}
              style={
                tableWidth ? { width: tableWidth, minWidth: '100%' } : undefined
              }
            >
              {fixedLayout && (
                <colgroup>
                  <col style={{ width: CHECKBOX_COL_WIDTH }} />
                  {visibleColumns.map((col) => (
                    <col
                      key={col.id}
                      style={{
                        width: Math.max(
                          colWidths[col.id] ?? col.minWidth,
                          col.minWidth
                        ),
                      }}
                    />
                  ))}
                </colgroup>
              )}
              <TableHeader>
                <TableRow>
                  <TableHead
                    className='pr-0'
                    style={{ width: CHECKBOX_COL_WIDTH }}
                  >
                    <input
                      type='checkbox'
                      aria-label='全选'
                      checked={allSelected}
                      disabled={selectingAll}
                      onChange={toggleSelectAll}
                    />
                  </TableHead>
                  {visibleColumns.map((col) => (
                    <TableHead
                      key={col.id}
                      data-col-id={col.id}
                      className={
                        (col.align === 'right' ? 'text-right ' : '') +
                        (col.id === 'actions'
                          ? 'bg-background sticky right-0 z-10 border-l shadow-[-6px_0_6px_-6px_rgba(0,0,0,0.35)] '
                          : 'group relative ') +
                        'select-none whitespace-nowrap'
                      }
                    >
                      {renderHeaderFilter(col.id, col.label) ?? (
                        <span>{col.label}</span>
                      )}
                      {col.id !== 'actions' && (
                        <span
                          role='separator'
                          aria-orientation='vertical'
                          title='拖动调整列宽，双击恢复自适应'
                          onMouseDown={(event) => startResize(event, col.id)}
                          onDoubleClick={resetColumnWidths}
                          className='hover:bg-primary/60 absolute top-0 right-0 z-30 h-full w-1.5 cursor-col-resize select-none'
                        />
                      )}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>{tableBody}</TableBody>
            </Table>
          </div>

          <div className='mt-3 flex flex-wrap items-center justify-end gap-2 text-xs'>
            <span className='text-muted-foreground'>
              共 {total} 条，{totalPages} 页
            </span>
            <label className='flex items-center gap-1'>
              <span className='text-muted-foreground'>每页</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value))
                  setPage(1)
                }}
                className='border-border bg-background h-7 rounded-md border px-1.5 text-xs'
              >
                {[10, 20, 50, 100, 200].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              <span className='text-muted-foreground'>条</span>
            </label>
            <Button
              size='sm'
              variant='outline'
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              上一页
            </Button>
            <span className='text-muted-foreground'>
              {page} / {totalPages}
            </span>
            <Button
              size='sm'
              variant='outline'
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              下一页
            </Button>
            <span className='flex items-center gap-1'>
              <span className='text-muted-foreground'>跳至</span>
              <input
                type='number'
                min={1}
                max={totalPages}
                value={jumpPage}
                onChange={(e) => setJumpPage(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const n = Number(jumpPage)
                    if (Number.isFinite(n) && n >= 1) {
                      setPage(Math.min(totalPages, Math.max(1, Math.floor(n))))
                      setJumpPage('')
                    }
                  }
                }}
                placeholder={String(page)}
                className='border-border bg-background h-7 w-14 rounded-md border px-1.5 text-center text-xs tabular-nums'
              />
              <span className='text-muted-foreground'>页</span>
              <Button
                size='sm'
                variant='outline'
                onClick={() => {
                  const n = Number(jumpPage)
                  if (Number.isFinite(n) && n >= 1) {
                    setPage(Math.min(totalPages, Math.max(1, Math.floor(n))))
                    setJumpPage('')
                  }
                }}
              >
                跳转
              </Button>
            </span>
          </div>
            </div>
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>

      <PlanBindDialog
        open={bulkBillingOpen}
        onOpenChange={setBulkBillingOpen}
        userIds={Array.from(selectedIds)}
        userLabel='批量设置用户计费'
      />

      {/* 批量分配分组 */}
      <Dialog
        open={bulkGroupOpen}
        onOpenChange={setBulkGroupOpen}
        title='批量分配分组'
        description={`为所选 ${selectedIds.size} 位用户设置可用分组（会同步其密钥分组）；用户可用模型 = 所绑定分组在「分组管理」中的模型并集；不选任何分组 = 不绑定分组（用户状态不可用）`}
        footer={
          <Button onClick={() => void runBulkGroups()} disabled={bulkBusy}>
            {bulkBusy ? '保存中…' : '确认分配'}
          </Button>
        }
      >
        <div className='flex flex-wrap gap-2'>
          {(groupList.length > 0 ? groupList : ['default', 'vip']).map((g) => {
            const active = bulkGroups.includes(g)
            return (
              <button
                key={g}
                type='button'
                onClick={() =>
                  setBulkGroups((prev) =>
                    prev.includes(g)
                      ? prev.filter((x) => x !== g)
                      : [...prev, g]
                  )
                }
                className={`rounded-md border px-2.5 py-1 text-xs ${
                  active
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border text-muted-foreground'
                }`}
              >
                {g}
              </button>
            )
          })}
        </div>
      </Dialog>

      {/* LDAP 同步设置 */}
      <Dialog
        open={ldapDialogOpen}
        onOpenChange={setLdapDialogOpen}
        title='LDAP 用户同步'
        description='从 LDAP 目录拉取/更新用户到用户列表；支持单次同步和定时自动同步'
        footer={
          <Button size='sm' onClick={() => setLdapDialogOpen(false)}>
            关闭
          </Button>
        }
      >
        <div className='grid gap-4'>
          <div className='text-muted-foreground text-xs'>
            上次同步：
            {ldapConfigLoading
              ? '加载中…'
              : ldapLastAt
                ? fmtTime(ldapLastAt)
                : '从未同步'}
            {ldapLastResult
              ? `（新增 ${ldapLastResult.created ?? 0}，更新 ${ldapLastResult.updated ?? 0}，跳过 ${ldapLastResult.skipped ?? 0}）`
              : ''}
          </div>
          <div className='grid gap-2 rounded-md border p-3'>
            <div className='text-sm font-medium'>单次同步</div>
            <div className='flex flex-wrap items-center gap-2'>
              <Button
                size='sm'
                disabled={ldapSyncing}
                onClick={() => void syncLdap()}
              >
                <RefreshCw
                  className={`mr-1 size-4 ${ldapSyncing ? 'animate-spin' : ''}`}
                />
                {ldapSyncing ? '同步中…' : '立即同步一次'}
              </Button>
              <span className='text-muted-foreground text-xs'>
                仅执行这一次同步
              </span>
            </div>
          </div>
          <div className='grid gap-3 rounded-md border p-3'>
            <div className='flex items-center justify-between gap-2'>
              <div className='text-sm font-medium'>自动同步周期</div>
              <span className='text-muted-foreground text-xs'>
                当前：{ldapScheduleText(ldapSchedule)}
              </span>
            </div>
            <div className='flex flex-wrap items-center gap-2'>
              <span className='text-muted-foreground text-xs'>周期</span>
              <select
                value={ldapSchedule.mode}
                onChange={(e) =>
                  setLdapSchedule({
                    ...ldapSchedule,
                    mode: e.target.value as LdapSyncSchedule['mode'],
                  })
                }
                className='border-border bg-background h-8 rounded-md border px-2 text-sm'
              >
                <option value='off'>关闭</option>
                <option value='daily'>每天</option>
                <option value='weekly'>每周</option>
                <option value='monthly'>每月</option>
              </select>
              {ldapSchedule.mode === 'weekly' && (
                <select
                  value={ldapSchedule.weekday}
                  onChange={(e) =>
                    setLdapSchedule({
                      ...ldapSchedule,
                      weekday: Number(e.target.value),
                    })
                  }
                  className='border-border bg-background h-8 rounded-md border px-2 text-sm'
                >
                  {['周日', '周一', '周二', '周三', '周四', '周五', '周六'].map(
                    (name, idx) => (
                      <option key={idx} value={idx}>
                        {name}
                      </option>
                    )
                  )}
                </select>
              )}
              {ldapSchedule.mode === 'monthly' && (
                <label className='flex items-center gap-1 text-sm'>
                  <select
                    value={ldapSchedule.day}
                    onChange={(e) =>
                      setLdapSchedule({
                        ...ldapSchedule,
                        day: Number(e.target.value),
                      })
                    }
                    className='border-border bg-background h-8 rounded-md border px-2 text-sm'
                  >
                    {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                      <option key={d} value={d}>
                        {d} 号
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {ldapSchedule.mode !== 'off' && (
                <div className='flex items-center gap-1 text-sm'>
                  <span className='text-muted-foreground text-xs'>时间</span>
                  <select
                    value={ldapSchedule.hour}
                    onChange={(e) =>
                      setLdapSchedule({
                        ...ldapSchedule,
                        hour: Number(e.target.value),
                      })
                    }
                    className='border-border bg-background h-8 rounded-md border px-2 text-sm tabular-nums'
                  >
                    {Array.from({ length: 24 }, (_, i) => i).map((h) => (
                      <option key={h} value={h}>
                        {String(h).padStart(2, '0')} 时
                      </option>
                    ))}
                  </select>
                  <select
                    value={ldapSchedule.minute}
                    onChange={(e) =>
                      setLdapSchedule({
                        ...ldapSchedule,
                        minute: Number(e.target.value),
                      })
                    }
                    className='border-border bg-background h-8 rounded-md border px-2 text-sm tabular-nums'
                  >
                    {Array.from({ length: 60 }, (_, i) => i).map((m) => (
                      <option key={m} value={m}>
                        {String(m).padStart(2, '0')} 分
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            <div className='text-muted-foreground text-xs'>
              {ldapSchedule.mode === 'monthly'
                ? '选择每月几号及时分；若所选日期超过当月天数，则在当月最后一天执行'
                : '按设置的周期与时分定时从 LDAP 同步用户；关闭后不再自动同步'}
            </div>
            <div>
              <Button
                size='sm'
                disabled={ldapConfigSaving || ldapConfigLoading}
                onClick={() => void saveLdapInterval()}
              >
                {ldapConfigSaving ? '保存中…' : '保存周期'}
              </Button>
            </div>
          </div>
        </div>
      </Dialog>

      {/* 新建 / 编辑 */}
      <Dialog
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        title={editing?.id ? '编辑用户' : '新建用户'}
        description={
          editing?.id
            ? '修改用户信息与分组绑定'
            : '创建用户后会自动为其生成一个默认密钥'
        }
        footer={
          <div className='flex flex-wrap items-center justify-end gap-2'>
            <Button
              variant='outline'
              onClick={() => void submit()}
              disabled={saving}
            >
              {saving ? '保存中…' : '保存'}
            </Button>
            {editing?.id ? (
              <Button
                onClick={() => void submit(true)}
                disabled={saving}
              >
                {saving ? '保存中…' : '保存并进入下一步'}
              </Button>
            ) : null}
          </div>
        }
      >
        {editing && (
          <div className='grid gap-3'>
            <label className='grid gap-1.5'>
              <span className='text-sm font-medium'>用户名</span>
              <input
                value={editing.username ?? ''}
                disabled={Boolean(editing.id)}
                onChange={(e) =>
                  setEditing({ ...editing, username: e.target.value })
                }
                className={fieldClass()}
              />
            </label>
            <div className='grid grid-cols-2 gap-3'>
              <label className='grid gap-1.5'>
                <span className='text-sm font-medium'>姓名</span>
                <input
                  value={editing.display_name ?? ''}
                  onChange={(e) =>
                    setEditing({ ...editing, display_name: e.target.value })
                  }
                  className={fieldClass()}
                />
              </label>
              <label className='grid gap-1.5'>
                <span className='text-sm font-medium'>部门</span>
                <select
                  value={editing.department_id ?? 0}
                  onChange={(e) => {
                    const id = Number(e.target.value)
                    const dept = orgDepartments.find((d) => d.id === id)
                    setEditing({
                      ...editing,
                      department_id: id,
                      department: dept?.name ?? '',
                    })
                  }}
                  className={fieldClass()}
                >
                  <option value={0}>
                    {editing.department ? `${editing.department}（未关联部门树）` : '未分配部门'}
                  </option>
                  {orgDepartments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {'　'.repeat(Math.max(0, d.path.split('/').filter(Boolean).length - 1))}
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className='grid grid-cols-2 gap-3'>
              <label className='grid gap-1.5'>
                <span className='text-sm font-medium'>邮箱</span>
                <input
                  value={editing.email ?? ''}
                  onChange={(e) =>
                    setEditing({ ...editing, email: e.target.value })
                  }
                  className={fieldClass()}
                />
              </label>
              <label className='grid gap-1.5'>
                <span className='text-sm font-medium'>手机</span>
                <input
                  value={editing.phone ?? ''}
                  onChange={(e) =>
                    setEditing({ ...editing, phone: e.target.value })
                  }
                  className={fieldClass()}
                />
              </label>
            </div>
            <label className='grid gap-1.5'>
              <span className='text-sm font-medium'>密码（留空则自动生成）</span>
              <input
                type='text'
                value={editing.password ?? ''}
                onChange={(e) =>
                  setEditing({ ...editing, password: e.target.value })
                }
                placeholder={
                  editing.id ? '留空表示不修改密码' : '留空自动生成随机密码'
                }
                className={fieldClass()}
              />
            </label>
            {(editing.role ?? 1) >= 10 ? (
              <div className='bg-muted/40 text-muted-foreground rounded-md border border-dashed p-3 text-xs'>
                平台管理员不受套餐、限量、分组绑定等规则限制，无需设置分组与套餐。
              </div>
            ) : (
              <div className='grid gap-1.5'>
                <span className='text-sm font-medium'>
                  绑定分组（可多选，用户可用模型 = 这些分组在「分组管理」里的模型并集）
                </span>
              <div className='flex flex-wrap gap-2'>
                {(groupList.length > 0 ? groupList : ['default', 'vip']).map(
                  (g) => {
                    const active = groups.includes(g)
                    return (
                      <button
                        key={g}
                        type='button'
                        onClick={() => toggleGroup(g)}
                        className={`rounded-md border px-2.5 py-1 text-xs ${
                          active
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border text-muted-foreground'
                        }`}
                      >
                        {g}
                      </button>
                    )
                  }
                  )}
                </div>
              </div>
            )}
            <label className='grid gap-1.5'>
              <span className='text-sm font-medium'>角色（是否管理员）</span>
              <select
                value={editing.role ?? 1}
                onChange={(e) =>
                  setEditing({ ...editing, role: Number(e.target.value) })
                }
                className={fieldClass()}
              >
                <option value={1}>普通用户（仅前台账单与用量）</option>
                <option value={10}>管理员（可进后台管理）</option>
              </select>
            </label>
            <label className='grid gap-1.5'>
              <span className='text-sm font-medium'>状态</span>
              <select
                value={editing.status ?? 1}
                onChange={(e) =>
                  setEditing({ ...editing, status: Number(e.target.value) })
                }
                className={fieldClass()}
              >
                <option value={1}>启用</option>
                <option value={2}>禁用</option>
              </select>
            </label>
            {editing.id && (editing.role ?? 1) < 10 && (
              <div className='grid gap-3 rounded-md border p-3'>
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <div className='text-sm'>
                    <span className='font-medium'>当前套餐：</span>
                    {editingPlanInfo?.title || '未分配'}
                    {editingPlanInfo?.subscription_id ? (
                      <span className='text-muted-foreground ml-2 text-xs'>
                        {fmtPlanExpiry(editingPlanInfo.expires_at, editingPlanInfo.title)}
                      </span>
                    ) : null}
                  </div>
                  {editingPlanInfo?.subscription_id ? (
                    <Button
                      size='sm'
                      variant='outline'
                      className='text-destructive'
                      disabled={cancelPlanBusy}
                      onClick={() => void cancelEditingPlan()}
                    >
                      {cancelPlanBusy ? '取消中…' : '取消套餐'}
                    </Button>
                  ) : null}
                </div>
                <label className='grid gap-1.5'>
                  <span className='text-sm font-medium'>修改套餐（选择后保存生效，覆盖当前套餐）</span>
                  <select
                    value={editingPlanId}
                    onChange={(e) => setEditingPlanId(Number(e.target.value))}
                    className={fieldClass()}
                  >
                    <option value={0}>不修改套餐</option>
                    {planList.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title || `套餐 #${p.id}`}
                      </option>
                    ))}
                  </select>
                </label>
                {editingPlanId > 0 && (
                  <div className='grid grid-cols-2 gap-3'>
                    <label className='grid gap-1.5'>
                      <span className='text-sm font-medium'>有效天数（0 = 永不过期）</span>
                      <input
                        type='number'
                        min={0}
                        value={editingPlanDays}
                        onChange={(e) => setEditingPlanDays(e.target.value)}
                        className={fieldClass()}
                      />
                    </label>
                    <label className='grid gap-1.5'>
                      <span className='text-sm font-medium'>备注</span>
                      <input
                        value={editingPlanNote}
                        onChange={(e) => setEditingPlanNote(e.target.value)}
                        className={fieldClass()}
                      />
                    </label>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </Dialog>

      {/* 创建/重置结果：一次性展示密码和默认密钥 */}
      <Dialog
        open={created !== null}
        onOpenChange={(open) => !open && setCreated(null)}
        title='请保存以下信息'
        description='密码与密钥只展示这一次'
        footer={<Button onClick={() => setCreated(null)}>我已保存</Button>}
      >
        {created && (
          <div className='space-y-2 text-sm'>
            <div>
              <span className='text-muted-foreground'>用户名：</span>
              <span className='font-mono'>{created.username}</span>
            </div>
            {created.password && (
              <div>
                <span className='text-muted-foreground'>密码：</span>
                <span className='font-mono'>{created.password}</span>
              </div>
            )}
            {created.key && (
              <div>
                <span className='text-muted-foreground'>密钥：</span>
                <span className='font-mono break-all'>{created.key}</span>
              </div>
            )}
          </div>
        )}
      </Dialog>

      {/* Excel 导入 */}
      <Dialog
        open={importOpen}
        onOpenChange={(open) => {
          setImportOpen(open)
          if (!open) {
            setImportRows(null)
            if (fileRef.current) fileRef.current.value = ''
          }
        }}
        title='Excel 导入用户'
        description='列：用户名 / 姓名 / 邮箱 / 手机 / 部门 / 分组（可多选，逗号分隔）。密码自动生成并在此展示一次。'
        footer={
          <Button onClick={() => void handleImport()} disabled={importing}>
            {importing ? '导入中…' : '开始导入'}
          </Button>
        }
      >
        <div className='grid gap-3'>
          <input ref={fileRef} type='file' accept='.xlsx,.xls' className='text-sm' />
          {importRows && (
            <div className='max-h-64 overflow-auto rounded border'>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>用户名</TableHead>
                    <TableHead>密码</TableHead>
                    <TableHead>默认密钥</TableHead>
                    <TableHead>结果</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {importRows.map((row) => (
                    <TableRow key={row.username + (row.error ?? '')}>
                      <TableCell>{row.username}</TableCell>
                      <TableCell className='font-mono text-xs'>
                        {row.password ?? '-'}
                      </TableCell>
                      <TableCell className='font-mono truncate text-xs'>
                        {row.token_key ?? '-'}
                      </TableCell>
                      <TableCell>
                        {row.error ? (
                          <span className='text-destructive text-xs'>
                            {row.error}
                          </span>
                        ) : (
                          <span className='text-xs'>成功</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      </Dialog>

      {/* 用户关联：密钥管理 */}
      <UserKeysDialog user={keysUser} onClose={() => setKeysUser(null)} />

      {/* 复制 curl（支持选协议与模型 ID） */}
      <CopyConnectionDialog
        open={curlDialog !== null}
        onOpenChange={(open) => !open && setCurlDialog(null)}
        tokenKey={curlDialog?.key ?? ''}
        models={curlDialog?.models ?? []}
        serverAddress={getServerAddress()}
      />

      {bulkDeptOpen && (
        <div className='fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4'>
          <div className='bg-card w-full max-w-sm space-y-3 rounded-lg border p-4 shadow-lg'>
            <div className='font-semibold'>移动 {selectedIds.size} 位用户到部门</div>
            <select
              value={bulkDeptId}
              onChange={(e) => setBulkDeptId(Number(e.target.value))}
              className={fieldClass()}
            >
              <option value={0}>未分配部门（移出部门）</option>
              {orgDepartments.map((d) => (
                <option key={d.id} value={d.id}>
                  {'　'.repeat(Math.max(0, d.path.split('/').filter(Boolean).length - 1))}
                  {d.name}
                </option>
              ))}
            </select>
            <div className='flex justify-end gap-2'>
              <Button size='sm' variant='outline' onClick={() => setBulkDeptOpen(false)}>取消</Button>
              <Button size='sm' disabled={bulkBusy} onClick={() => void runBulkDept()}>确认移动</Button>
            </div>
          </div>
        </div>
      )}

      {deptDialog && (
        <div className='fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4'>
          <div className='bg-card w-full max-w-md space-y-3 rounded-lg border p-4 shadow-lg'>
            <div className='flex items-center justify-between'>
              <div className='font-semibold'>{deptDialog.id ? '编辑部门' : '新建部门'}</div>
              <button type='button' onClick={() => setDeptDialog(null)}><X className='size-4' /></button>
            </div>
            <label className='block text-xs'>
              部门名称
              <input
                value={deptDialog.name}
                onChange={(e) => setDeptDialog({ ...deptDialog, name: e.target.value })}
                className={fieldClass()}
              />
            </label>
            <label className='block text-xs'>
              上级部门
              <select
                value={deptDialog.parent_id}
                onChange={(e) => setDeptDialog({ ...deptDialog, parent_id: Number(e.target.value) })}
                className={fieldClass()}
              >
                <option value={0}>无（顶级）</option>
                {orgDepartments.filter((d) => d.id !== deptDialog.id).map((d) => (
                  <option key={d.id} value={d.id}>
                    {'　'.repeat(Math.max(0, d.path.split('/').filter(Boolean).length - 1))}
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
            <div className='space-y-1 text-xs'>
              部门管理员
              <ManagerPicker
                departments={orgDepartments}
                value={deptDialog.manager_user_id}
                onChange={(id) => setDeptDialog({ ...deptDialog, manager_user_id: id })}
              />
            </div>
            <label className='block text-xs'>
              部门总 token（0=不限）
              <input
                type='number'
                value={deptDialog.token_quota}
                onChange={(e) => setDeptDialog({ ...deptDialog, token_quota: Number(e.target.value) })}
                className={fieldClass()}
              />
            </label>
            <label className='block text-xs'>
              备注
              <input
                value={deptDialog.remark}
                onChange={(e) => setDeptDialog({ ...deptDialog, remark: e.target.value })}
                className={fieldClass()}
              />
            </label>
            <div className='flex justify-end gap-2'>
              <Button size='sm' variant='outline' onClick={() => setDeptDialog(null)}>取消</Button>
              <Button size='sm' disabled={deptSaving} onClick={() => void saveOrgDept()}>保存</Button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
