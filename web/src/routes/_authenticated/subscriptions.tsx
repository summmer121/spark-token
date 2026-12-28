import { createFileRoute, redirect } from '@tanstack/react-router'
import z from 'zod'

import { SubscriptionsPage } from '@/features/plans/subscriptions'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

const subscriptionsSearchSchema = z.object({
  keyword: z.string().optional().catch(''),
})

export const Route = createFileRoute('/_authenticated/subscriptions')({
  validateSearch: subscriptionsSearchSchema,
  beforeLoad: () => {
    const { auth } = useAuthStore.getState()
    if (!auth.user || auth.user.role < ROLE.ADMIN) {
      throw redirect({ to: '/403' })
    }
  },
  component: SubscriptionsPage,
})
