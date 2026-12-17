import { createFileRoute, redirect } from '@tanstack/react-router'

// 已并入数据看板的「Token 数据」sheet，旧链接直接跳过去
export const Route = createFileRoute(
  '/_authenticated/dashboard/token-overview'
)({
  beforeLoad: () => {
    throw redirect({ to: '/dashboard/$section', params: { section: 'token-data' } })
  },
})
