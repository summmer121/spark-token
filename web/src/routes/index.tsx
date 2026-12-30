/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { createFileRoute, redirect } from '@tanstack/react-router'

import { resolveAuthentication } from '@/lib/auth-session'
import { defaultHomePath } from '@/lib/role-home'
import { useAuthStore } from '@/stores/auth-store'

/**
 * The root is not a landing page: this deployment is a single administrator's
 * console, so a visitor either lands in the dashboard or is sent to sign in.
 */
export const Route = createFileRoute('/')({
  beforeLoad: async () => {
    const outcome = await resolveAuthentication()
    if (outcome.kind === 'login_disabled') {
      throw redirect({
        to: '/account-disabled',
        search: {
          reason: outcome.code === 'AUTH_USER_DISABLED' ? 'disabled' : 'login_disabled',
        },
        replace: true,
      })
    }
    if (outcome.kind === 'authenticated') {
      const role = useAuthStore.getState().auth.user?.role ?? 0
      throw redirect({ href: defaultHomePath(role), replace: true })
    }
    throw redirect({ to: '/sign-in', replace: true })
  },
})
