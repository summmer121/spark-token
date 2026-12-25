import { createFileRoute, redirect } from '@tanstack/react-router'

import { BenchmarkPage } from '@/features/benchmarks'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

export const Route = createFileRoute('/_authenticated/benchmarks/')({
  beforeLoad: () => {
    const { auth } = useAuthStore.getState()
    if (!auth.user || auth.user.role < ROLE.ADMIN) {
      throw redirect({ to: '/403' })
    }
  },
  component: BenchmarkPage,
})
