import { createFileRoute } from '@tanstack/react-router'

import { MyUsagePage } from '@/features/my-usage'

export const Route = createFileRoute('/_authenticated/my-usage/')({
  component: MyUsagePage,
})
