import type { Column, Table } from '@tanstack/react-table'
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronsUpDown,
  EyeOff,
  Search,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

import { useDebounce } from '@/hooks/use-debounce'
import { cn } from '@/lib/utils'

export type HeaderFilterOption = {
  label: string
  value: string
}

interface HeaderFilterInputProps {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  className?: string
  column?: Column<unknown, unknown>
}

/** Collapsed header label that expands into an inline fuzzy-search input. */
export function HeaderFilterInput({
  label,
  value,
  onChange,
  placeholder,
  className,
  column,
}: HeaderFilterInputProps) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  const inputRef = useRef<HTMLInputElement>(null)
  const debounced = useDebounce(draft, 350)
  const active = Boolean(value)

  useEffect(() => {
    setDraft(value)
  }, [value])

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [editing])

  useEffect(() => {
    if (!editing) return
    if (debounced !== value) onChange(debounced)
  }, [debounced, editing, value, onChange])

  const commit = (next: string) => {
    if (next !== value) onChange(next)
    setEditing(false)
  }

  if (editing) {
    return (
      <div className={cn('relative flex items-center', className)}>
        <Search className='text-muted-foreground pointer-events-none absolute left-1.5 size-3' />
        <input
          ref={inputRef}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              commit(draft)
            } else if (event.key === 'Escape') {
              setDraft(value)
              setEditing(false)
            }
          }}
          onBlur={() => commit(draft)}
          placeholder={placeholder ?? label}
          aria-label={placeholder ?? label}
          className='border-input bg-background h-6 w-28 rounded border pr-5 pl-6 text-[11px] font-normal outline-none focus-visible:ring-1 focus-visible:ring-ring'
        />
        {draft ? (
          <button
            type='button'
            aria-label='Clear filter'
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setDraft('')
              onChange('')
              setEditing(false)
            }}
            className='text-muted-foreground hover:text-foreground absolute right-1'
          >
            <X className='size-3' />
          </button>
        ) : null}
      </div>
    )
  }

  const sortable = Boolean(column?.getCanSort())

  return (
    <div className={cn('flex w-full items-center gap-1', className)}>
      <button
        type='button'
        onClick={() => {
          setDraft(value)
          setEditing(true)
        }}
        title={placeholder ?? label}
        className='group/header flex min-w-0 items-center gap-1 text-left font-medium'
      >
        <span className='truncate'>{label}</span>
        <span className='relative inline-flex'>
          <Search
            className={cn(
              'size-3 shrink-0 transition-opacity',
              active
                ? 'text-primary opacity-100'
                : 'text-muted-foreground opacity-0 group-hover/header:opacity-70'
            )}
          />
          {active ? (
            <span className='bg-primary absolute -top-0.5 -right-0.5 size-1.5 rounded-full' />
          ) : null}
        </span>
      </button>
      {sortable && column ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type='button'
                aria-label={t('Sort')}
                className='text-muted-foreground hover:text-foreground inline-flex shrink-0 items-center'
              >
                {column.getIsSorted() === 'desc' ? (
                  <ArrowDown className='size-3' />
                ) : column.getIsSorted() === 'asc' ? (
                  <ArrowUp className='size-3' />
                ) : (
                  <ChevronsUpDown className='size-3 opacity-60' />
                )}
              </button>
            }
          />
          <DropdownMenuContent align='start'>
            <DropdownMenuItem onClick={() => column.toggleSorting(false)}>
              <ArrowUp className='text-muted-foreground/70 size-3.5' />
              {t('Asc')}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => column.toggleSorting(true)}>
              <ArrowDown className='text-muted-foreground/70 size-3.5' />
              {t('Desc')}
            </DropdownMenuItem>
            {column.getCanHide() && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => column.toggleVisibility(false)}>
                  <EyeOff className='text-muted-foreground/70 size-3.5' />
                  {t('Hide')}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  )
}

interface HeaderFilterSelectProps {
  label: string
  value: string
  onChange: (value: string) => void
  options: HeaderFilterOption[]
  ariaLabel?: string
  className?: string
}

/** Collapsed header label that opens a compact option menu on click. */
export function HeaderFilterSelect({
  label,
  value,
  onChange,
  options,
  ariaLabel,
  className,
}: HeaderFilterSelectProps) {
  const active = Boolean(value)
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [open])

  return (
    <div ref={rootRef} className={cn('relative inline-flex', className)}>
      <button
        type='button'
        aria-label={ariaLabel ?? label}
        onClick={() => setOpen((current) => !current)}
        className='group/header flex w-full items-center gap-1 text-left font-medium'
      >
        <span>{label}</span>
        <span className='relative inline-flex'>
          <ChevronDown
            className={cn(
              'size-3 shrink-0 transition-opacity',
              active
                ? 'text-primary opacity-100'
                : 'text-muted-foreground opacity-0 group-hover/header:opacity-70'
            )}
          />
          {active ? (
            <span className='bg-primary absolute -top-0.5 -right-0.5 size-1.5 rounded-full' />
          ) : null}
        </span>
      </button>
      {open ? (
        <div className='bg-popover text-popover-foreground border-border absolute top-full left-0 z-50 mt-1 max-h-72 min-w-[120px] overflow-y-auto rounded-md border p-1 shadow-md'>
          {options.map((option) => (
            <button
              key={option.value}
              type='button'
              onClick={() => {
                onChange(option.value)
                setOpen(false)
              }}
              className={cn(
                'hover:bg-accent hover:text-accent-foreground flex w-full items-center justify-between rounded-sm px-2 py-1 text-left text-xs font-normal whitespace-nowrap',
                value === option.value && 'bg-accent font-medium'
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

export function ColumnHeaderSearch<TData>({
  column,
  label,
  placeholder,
  className,
}: {
  column: Column<TData, unknown>
  label: string
  placeholder?: string
  className?: string
}) {
  const raw = column.getFilterValue()
  const value = typeof raw === 'string' ? raw : ''
  return (
    <HeaderFilterInput
      label={label}
      value={value}
      onChange={(next) => column.setFilterValue(next ? next : undefined)}
      placeholder={placeholder}
      className={className}
      column={column as Column<unknown, unknown>}
    />
  )
}

export function ColumnHeaderGlobalSearch<TData>({
  table,
  column,
  label,
  placeholder,
  className,
}: {
  table: Table<TData>
  column?: Column<TData, unknown>
  label: string
  placeholder?: string
  className?: string
}) {
  const raw = table.getState().globalFilter
  const value = typeof raw === 'string' ? raw : ''
  return (
    <HeaderFilterInput
      label={label}
      value={value}
      onChange={(next) => table.setGlobalFilter(next ? next : '')}
      placeholder={placeholder}
      className={className}
      column={column as Column<unknown, unknown> | undefined}
    />
  )
}

export function ColumnHeaderSelect<TData>({
  column,
  label,
  options,
  valueKind = 'single',
  ariaLabel,
  className,
}: {
  column: Column<TData, unknown>
  label: string
  options: HeaderFilterOption[]
  valueKind?: 'single' | 'array'
  ariaLabel?: string
  className?: string
}) {
  const raw = column.getFilterValue()
  const value =
    valueKind === 'array'
      ? Array.isArray(raw) && raw.length > 0
        ? String(raw[0])
        : ''
      : typeof raw === 'string'
        ? raw
        : ''
  return (
    <HeaderFilterSelect
      label={label}
      value={value}
      options={options}
      ariaLabel={ariaLabel}
      className={className}
      onChange={(next) => {
        if (!next || next === 'all') {
          column.setFilterValue(undefined)
          return
        }
        column.setFilterValue(valueKind === 'array' ? [next] : next)
      }}
    />
  )
}
