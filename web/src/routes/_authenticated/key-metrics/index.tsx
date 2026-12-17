import { createFileRoute, redirect } from '@tanstack/react-router'

/** 密钥监控页已下线，旧链接统一跳转到密钥列表 */
export const Route = createFileRoute('/_authenticated/key-metrics/')({
  beforeLoad: () => {
    throw redirect({ to: '/keys' })
  },
})
