import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Search, UserRound } from 'lucide-react'

import { api } from '@/lib/api'

export type PickerDept = {
  id: number
  name: string
  parent_id: number
  path: string
}

type PickerUser = {
  id: number
  username: string
  display_name: string
  department: string
  department_id: number
}

/** 可检索、按部门树展开/收纳的部门管理员选择器。 */
export function ManagerPicker({
  departments,
  value,
  onChange,
}: {
  departments: PickerDept[]
  value: number
  onChange: (userId: number) => void
}) {
  const [users, setUsers] = useState<PickerUser[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [keyword, setKeyword] = useState('')
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  const expandedInit = useRef(false)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    api
      .get<{ success: boolean; data?: PickerUser[]; message?: string }>('/api/department/user-options')
      .then((res) => {
        if (cancelled) return
        setUsers(res.data.data ?? [])
        if (res.data.message) setError(res.data.message)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (expandedInit.current || departments.length === 0) return
    expandedInit.current = true
    setExpanded(new Set(departments.map((d) => d.id)))
  }, [departments])

  const filteredUsers = useMemo(() => {
    const kw = keyword.trim().toLowerCase()
    if (!kw) return users
    return users.filter((u) =>
      [u.username, u.display_name, u.department]
        .filter(Boolean)
        .some((v) => v.toLowerCase().includes(kw))
    )
  }, [users, keyword])

  const childrenMap = useMemo(() => {
    const map = new Map<number, PickerDept[]>()
    for (const d of departments) {
      const key = d.parent_id || 0
      const list = map.get(key) ?? []
      list.push(d)
      map.set(key, list)
    }
    for (const list of map.values()) list.sort((a, b) => a.id - b.id)
    return map
  }, [departments])

  const validDeptIds = useMemo(() => new Set(departments.map((d) => d.id)), [departments])

  const usersByDept = useMemo(() => {
    const map = new Map<number, PickerUser[]>()
    for (const u of filteredUsers) {
      const key = u.department_id && validDeptIds.has(u.department_id) ? u.department_id : -1
      const list = map.get(key) ?? []
      list.push(u)
      map.set(key, list)
    }
    return map
  }, [filteredUsers, validDeptIds])

  const activeDeptIds = useMemo(() => {
    const ids = new Set<number>()
    for (const u of filteredUsers) {
      if (!u.department_id || !validDeptIds.has(u.department_id)) continue
      const dept = departments.find((d) => d.id === u.department_id)
      if (!dept) continue
      for (const part of dept.path.split('/').filter(Boolean)) {
        const id = Number(part)
        if (id > 0) ids.add(id)
      }
    }
    return ids
  }, [filteredUsers, departments, validDeptIds])

  const searching = keyword.trim().length > 0
  const selectedUser = users.find((u) => u.id === value)
  const selectedLabel = selectedUser
    ? `${selectedUser.display_name || selectedUser.username} (${selectedUser.username})${selectedUser.department ? ` · ${selectedUser.department}` : ''}`
    : value > 0
      ? `用户 #${value}`
      : '未设置'

  const toggleDept = (id: number) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const pickUser = (u: PickerUser) => onChange(u.id)

  const renderUserButton = (u: PickerUser) => (
    <button
      key={u.id}
      type='button'
      onClick={() => pickUser(u)}
      className={`flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs ${
        value === u.id ? 'bg-primary/15 text-primary' : 'hover:bg-muted'
      }`}
    >
      <UserRound className='size-3.5 shrink-0' />
      <span className='truncate'>
        {u.display_name ? `${u.display_name} ` : ''}
        <span className='text-muted-foreground'>({u.username})</span>
      </span>
    </button>
  )

  const renderDept = (dept: PickerDept, depth: number) => {
    if (!activeDeptIds.has(dept.id)) return null
    const directUsers = usersByDept.get(dept.id) ?? []
    const isExpanded = searching || expanded.has(dept.id)
    return (
      <div key={dept.id}>
        <button
          type='button'
          onClick={() => toggleDept(dept.id)}
          className='hover:bg-muted flex w-full items-center gap-1 rounded-md py-1 pr-1 text-left text-xs font-medium'
          style={{ paddingLeft: 6 + depth * 14 }}
        >
          {isExpanded ? <ChevronDown className='size-3.5' /> : <ChevronRight className='size-3.5' />}
          <span className='truncate'>{dept.name}</span>
          <span className='text-muted-foreground ml-auto shrink-0 text-[10px]'>
            {directUsers.length}
          </span>
        </button>
        {isExpanded && (
          <div>
            {directUsers.map(renderUserButton)}
            {(childrenMap.get(dept.id) ?? []).map((c) => renderDept(c, depth + 1))}
          </div>
        )}
      </div>
    )
  }

  const unassigned = usersByDept.get(-1) ?? []

  return (
    <div className='space-y-2'>
      <div className='flex items-center justify-between gap-2 text-xs'>
        <span>
          当前管理员：
          <span className={value > 0 ? 'font-medium' : 'text-muted-foreground'}>{selectedLabel}</span>
        </span>
        {value > 0 && (
          <button type='button' className='text-muted-foreground text-xs underline' onClick={() => onChange(0)}>
            清除
          </button>
        )}
      </div>
      <div className='relative'>
        <Search className='text-muted-foreground pointer-events-none absolute top-2 left-2 size-3.5' />
        <input
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          placeholder='搜索姓名 / 用户名 / 部门'
          className='border-border bg-background h-8 w-full rounded-md border pr-2 pl-7 text-xs'
        />
      </div>
      <div className='max-h-48 space-y-0.5 overflow-auto rounded-md border p-1'>
        {error && <div className='text-destructive px-2 py-1 text-[11px]'>{error}</div>}
        {loading ? (
          <div className='text-muted-foreground px-2 py-2 text-center text-xs'>加载用户…</div>
        ) : (
          <>
            <button
              type='button'
              onClick={() => onChange(0)}
              className={`w-full rounded-md px-2 py-1 text-left text-xs ${
                value === 0 ? 'bg-primary/15 text-primary' : 'hover:bg-muted'
              }`}
            >
              不指定管理员
            </button>
            {(childrenMap.get(0) ?? []).map((d) => renderDept(d, 0))}
            {unassigned.length > 0 && (
              <div>
                <div className='text-muted-foreground px-2 py-1 text-[11px]'>未分配部门</div>
                {unassigned.map(renderUserButton)}
              </div>
            )}
            {filteredUsers.length === 0 && (
              <div className='text-muted-foreground px-2 py-2 text-center text-xs'>没有匹配的用户</div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
