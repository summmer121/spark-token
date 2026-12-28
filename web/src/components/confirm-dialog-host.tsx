import { useSyncExternalStore } from 'react'

import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  getConfirmDialogSnapshot,
  resolveConfirmDialog,
  subscribeConfirmDialog,
} from '@/components/confirm-dialog-service'

export function ConfirmDialogHost() {
  const pending = useSyncExternalStore(
    subscribeConfirmDialog,
    getConfirmDialogSnapshot,
    getConfirmDialogSnapshot
  )

  return (
    <ConfirmDialog
      open={!!pending}
      onOpenChange={(open) => {
        if (!open) resolveConfirmDialog(false)
      }}
      title={pending?.title ?? ''}
      desc={pending?.desc ?? ''}
      confirmText={pending?.confirmText}
      cancelBtnText={pending?.cancelBtnText}
      destructive={pending?.destructive}
      className={pending?.className}
      handleConfirm={() => resolveConfirmDialog(true)}
    />
  )
}
