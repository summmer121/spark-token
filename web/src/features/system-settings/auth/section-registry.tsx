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
import type { AuthSettings } from '../types'
import { createSectionRegistry } from '../utils/section-registry'
import { BasicAuthSection } from './basic-auth-section'
import { IdentityAuthSection } from './identity-auth-section'

const AUTH_SECTIONS = [
  {
    id: 'basic-auth',
    titleKey: 'Basic Authentication',
    build: (settings: AuthSettings) => (
      <BasicAuthSection
        defaultValues={{
          PasswordLoginEnabled: settings.PasswordLoginEnabled,
          PasswordRegisterEnabled: settings.PasswordRegisterEnabled,
          EmailVerificationEnabled: settings.EmailVerificationEnabled,
          RegisterEnabled: settings.RegisterEnabled,
          EmailDomainRestrictionEnabled: settings.EmailDomainRestrictionEnabled,
          EmailAliasRestrictionEnabled: settings.EmailAliasRestrictionEnabled,
          EmailDomainWhitelist: settings.EmailDomainWhitelist,
        }}
      />
    ),
  },

  {
    id: 'identity',
    titleKey: 'LDAP / CAS',
    build: (settings: AuthSettings) => (
      <IdentityAuthSection
        defaultValues={{
          'identity_setting.ldap_enabled': settings['identity_setting.ldap_enabled'],
          'identity_setting.ldap_host': settings['identity_setting.ldap_host'],
          'identity_setting.ldap_port': settings['identity_setting.ldap_port'],
          'identity_setting.ldap_use_tls': settings['identity_setting.ldap_use_tls'],
          'identity_setting.ldap_start_tls': settings['identity_setting.ldap_start_tls'],
          'identity_setting.ldap_skip_verify': settings['identity_setting.ldap_skip_verify'],
          'identity_setting.ldap_bind_dn': settings['identity_setting.ldap_bind_dn'],
          'identity_setting.ldap_bind_password': settings['identity_setting.ldap_bind_password'],
          'identity_setting.ldap_base_dn': settings['identity_setting.ldap_base_dn'],
          'identity_setting.ldap_user_filter': settings['identity_setting.ldap_user_filter'],
          'identity_setting.ldap_email_attr': settings['identity_setting.ldap_email_attr'],
          'identity_setting.ldap_name_attr': settings['identity_setting.ldap_name_attr'],
          'identity_setting.ldap_phone_attr': settings['identity_setting.ldap_phone_attr'],
          'identity_setting.ldap_dept_attr': settings['identity_setting.ldap_dept_attr'],
          'identity_setting.cas_enabled': settings['identity_setting.cas_enabled'],
          'identity_setting.cas_server_url': settings['identity_setting.cas_server_url'],
          'identity_setting.cas_service_url': settings['identity_setting.cas_service_url'],
          'identity_setting.cas_frontend_url': settings['identity_setting.cas_frontend_url'],
          'identity_setting.cas_skip_verify': settings['identity_setting.cas_skip_verify'],
          'identity_setting.auto_create_user': settings['identity_setting.auto_create_user'],
          'identity_setting.default_groups': settings['identity_setting.default_groups'],
          'identity_setting.default_plan_id': settings['identity_setting.default_plan_id'],
        }}
      />
    ),
  },
] as const

export type AuthSectionId = (typeof AUTH_SECTIONS)[number]['id']

const authRegistry = createSectionRegistry<AuthSectionId, AuthSettings>({
  sections: AUTH_SECTIONS,
  defaultSection: 'basic-auth',
  basePath: '/system-settings/auth',
  urlStyle: 'path',
})

export const AUTH_SECTION_IDS = authRegistry.sectionIds
export const AUTH_DEFAULT_SECTION = authRegistry.defaultSection
export const getAuthSectionNavItems = authRegistry.getSectionNavItems
export const getAuthSectionContent = authRegistry.getSectionContent
export const getAuthSectionMeta = authRegistry.getSectionMeta
