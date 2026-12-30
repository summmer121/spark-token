export const ADMIN_ROLE = 10

export function defaultHomePath(role?: number): string {
  return (role ?? 0) >= ADMIN_ROLE ? '/dashboard/models' : '/my-usage'
}

const ADMIN_ONLY_PREFIXES = [
  '/dashboard',
  '/users',
  '/channels',
  '/models',
  '/system-settings',
  '/plans',
  '/subscriptions',
  '/request-logs',
  '/benchmarks',
  '/guardrails',
]

export function safeHomeForRole(
  role: number | undefined,
  target?: string | null
): string {
  if (!target) return defaultHomePath(role)
  if ((role ?? 0) >= ADMIN_ROLE) return target
  const path = target.split('?')[0].split('#')[0]
  if (
    ADMIN_ONLY_PREFIXES.some(
      (prefix) => path === prefix || path.startsWith(`${prefix}/`)
    )
  ) {
    return defaultHomePath(role)
  }
  return target
}
