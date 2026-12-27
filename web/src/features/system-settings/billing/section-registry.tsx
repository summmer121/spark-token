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
import { Link } from '@tanstack/react-router'

import type { BillingSettings } from '../types'
import { createSectionRegistry } from '../utils/section-registry'

const BILLING_SECTIONS = [
  {
    id: 'model-pricing',
    titleKey: 'Model Pricing',
    build: (_settings: BillingSettings) => (
      <div className='rounded-lg border p-6'>
        <h3 className='text-base font-medium'>模型定价已迁移</h3>
        <p className='text-muted-foreground mt-2 text-sm'>
          模型定价统一在「模型管理」页面配置：标准定价可批量分配给模型，
          单个模型也可以单独设置输入、输出、缓存价格。
        </p>
        <Link
          to='/models/$section'
          params={{ section: 'metadata' }}
          className='text-primary mt-3 inline-block text-sm underline underline-offset-4'
        >
          前往模型管理
        </Link>
      </div>
    ),
  },
] as const

export type BillingSectionId = (typeof BILLING_SECTIONS)[number]['id']

const billingRegistry = createSectionRegistry<
  BillingSectionId,
  BillingSettings
>({
  sections: BILLING_SECTIONS,
  defaultSection: 'model-pricing',
  basePath: '/system-settings/billing',
  urlStyle: 'path',
})

export const BILLING_SECTION_IDS = billingRegistry.sectionIds
export const BILLING_DEFAULT_SECTION = billingRegistry.defaultSection
export const getBillingSectionNavItems = billingRegistry.getSectionNavItems
export const getBillingSectionContent = billingRegistry.getSectionContent
export const getBillingSectionMeta = billingRegistry.getSectionMeta
