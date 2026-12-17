import { useCallback, useState } from 'react'

type Widths = Record<string, number>

/**
 * 表格列宽拖动：默认按内容自适应，拖动表头右边缘后固定该列宽度。
 * 宽度按 tableId 存在 localStorage，刷新后保留。
 */
export function useColumnResize(tableId: string, columns: string[]) {
  const [widths, setWidths] = useState<Widths>(() => {
    if (typeof window === 'undefined') return {}
    try {
      return JSON.parse(window.localStorage.getItem(`colw:${tableId}`) || '{}') as Widths
    } catch {
      return {}
    }
  })

  const startResize = useCallback(
    (key: string) => (event: React.MouseEvent<HTMLElement>) => {
      event.preventDefault()
      event.stopPropagation()
      const th = event.currentTarget.parentElement as HTMLElement | null
      // 首次拖动时把所有列的真实宽度固化下来，之后拖某列不会挤压其他列
      let base = widths
      const table = th?.closest('table')
      if (table) {
        const heads = Array.from(table.querySelectorAll('thead th')) as HTMLElement[]
        const captured: Widths = { ...widths }
        heads.forEach((head, index) => {
          const colKey = columns[index]
          if (colKey && !captured[colKey]) {
            captured[colKey] = Math.round(head.getBoundingClientRect().width)
          }
        })
        if (Object.keys(captured).length !== Object.keys(widths).length) {
          base = captured
          setWidths(captured)
        }
      }
      const startX = event.clientX
      const startWidth = base[key] ?? (th ? th.getBoundingClientRect().width : 120)

      const onMove = (moveEvent: MouseEvent) => {
        const next = Math.max(60, Math.round(startWidth + moveEvent.clientX - startX))
        setWidths((prev) => ({ ...prev, [key]: next }))
      }
      const onUp = () => {
        window.removeEventListener('mousemove', onMove)
        window.removeEventListener('mouseup', onUp)
        setWidths((prev) => {
          try {
            window.localStorage.setItem(`colw:${tableId}`, JSON.stringify(prev))
          } catch {
            /* 存储失败不影响使用 */
          }
          return prev
        })
        document.body.style.cursor = ''
        document.body.style.userSelect = ''
      }

      document.body.style.cursor = 'col-resize'
      document.body.style.userSelect = 'none'
      window.addEventListener('mousemove', onMove)
      window.addEventListener('mouseup', onUp)
    },
    [tableId, widths, columns]
  )

  const ColGroup = () => (
    <colgroup>
      {columns.map((key) => (
        <col key={key} style={widths[key] ? { width: widths[key] } : undefined} />
      ))}
    </colgroup>
  )

  const resizerProps = (key: string) => ({
    onMouseDown: startResize(key),
  })

  // 拖动后让整表按「已设列宽 + 其余列估算」撑开，避免挤压其他列
  const tableStyle = Object.keys(widths).length
    ? {
        minWidth: columns.reduce((sum, key) => sum + (widths[key] ?? 0), 0),
        tableLayout: 'fixed' as const,
      }
    : undefined

  return { ColGroup, resizerProps, widths, setWidths, tableStyle }
}

/** 表头里的小拖动手柄 */
export function ColumnResizer(props: { onMouseDown: (event: React.MouseEvent<HTMLElement>) => void }) {
  return (
    <span
      {...props}
      onClick={(event) => event.stopPropagation()}
      className='bg-border/0 hover:bg-primary/50 absolute inset-y-0 right-0 w-1.5 cursor-col-resize select-none transition-colors'
    />
  )
}
