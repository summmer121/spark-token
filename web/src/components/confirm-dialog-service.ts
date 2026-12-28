export type ConfirmDialogOptions = {
  title: string
  desc: string
  confirmText?: string
  cancelBtnText?: string
  destructive?: boolean
  className?: string
}

export type PendingConfirm = ConfirmDialogOptions & {
  resolve: (confirmed: boolean) => void
}

let queue: PendingConfirm[] = []
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((listener) => listener())
}

export function subscribeConfirmDialog(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getConfirmDialogSnapshot() {
  return queue[0] ?? null
}

export function resolveConfirmDialog(confirmed: boolean) {
  const current = queue[0]
  if (!current) return
  queue = queue.slice(1)
  current.resolve(confirmed)
  emit()
}

/**
 * Promise-based centered confirmation dialog.
 * Render <ConfirmDialogHost /> once at the app root.
 */
export function confirmDialog(
  options: ConfirmDialogOptions | string
): Promise<boolean> {
  const normalized: ConfirmDialogOptions =
    typeof options === 'string'
      ? { title: '请确认', desc: options }
      : options
  return new Promise((resolve) => {
    queue = [...queue, { ...normalized, resolve }]
    emit()
  })
}
