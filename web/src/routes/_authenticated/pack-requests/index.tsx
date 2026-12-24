import { createFileRoute } from '@tanstack/react-router'

import { PackRequestsPage } from '@/features/pack-requests'

export const Route = createFileRoute('/_authenticated/pack-requests/')({
  component: PackRequestsPage,
})
