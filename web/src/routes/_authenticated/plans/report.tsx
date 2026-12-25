import { createFileRoute, redirect } from '@tanstack/react-router'

import { PlanUsageReportPage } from '@/features/plans/report'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/_authenticated/plans/report')({
  beforeLoad: () => {
    const { auth } = useAuthStore.getState()
    if (!auth.user || auth.user.role < ROLE.ADMIN) {
      throw redirect({ to: '/403' })
    }
  },
  component: PlanUsageReportPage,
})
