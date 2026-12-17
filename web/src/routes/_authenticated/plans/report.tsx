import { createFileRoute } from '@tanstack/react-router'

import { PlanUsageReportPage } from '@/features/plans/report'

export const Route = createFileRoute('/_authenticated/plans/report')({
  component: PlanUsageReportPage,
})
