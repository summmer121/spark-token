/* Copyright (C) 2023-2026 QuantumNous. AGPL-3.0. */
import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'

import { AccountDisabled } from '@/features/auth/account-disabled'

export const Route = createFileRoute('/account-disabled')({
  component: AccountDisabled,
  validateSearch: z.object({
    reason: z.enum(['login_disabled', 'disabled']).optional(),
    username: z.string().optional(),
  }),
})
