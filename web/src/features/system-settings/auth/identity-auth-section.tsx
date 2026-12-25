import { useQuery } from '@tanstack/react-query'
import { Check, ChevronsUpDown } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { fetchPlans } from '@/features/plans/api'
import { cn } from '@/lib/utils'
import { fetchGroups } from '@/features/users/api'

import { SettingsForm } from '../components/settings-form-layout'
import { SettingsPageFormActions } from '../components/settings-page-context'
import { SettingsSection } from '../components/settings-section'
import { useUpdateOption } from '../hooks/use-update-option'

export type IdentityAuthValues = {
  'identity_setting.ldap_enabled': boolean
  'identity_setting.ldap_host': string
  'identity_setting.ldap_port': number
  'identity_setting.ldap_use_tls': boolean
  'identity_setting.ldap_start_tls': boolean
  'identity_setting.ldap_skip_verify': boolean
  'identity_setting.ldap_bind_dn': string
  'identity_setting.ldap_bind_password': string
  'identity_setting.ldap_base_dn': string
  'identity_setting.ldap_user_filter': string
  'identity_setting.ldap_email_attr': string
  'identity_setting.ldap_name_attr': string
  'identity_setting.ldap_phone_attr': string
  'identity_setting.ldap_dept_attr': string
  'identity_setting.cas_enabled': boolean
  'identity_setting.cas_server_url': string
  'identity_setting.cas_service_url': string
  'identity_setting.cas_frontend_url': string
  'identity_setting.cas_skip_verify': boolean
  'identity_setting.auto_create_user': boolean
  'identity_setting.default_groups': string
  'identity_setting.default_plan_id': string
}

type Props = {
  defaultValues: IdentityAuthValues
}

type TextField = {
  key: keyof IdentityAuthValues
  label: string
  placeholder?: string
  password?: boolean
  hint?: string
}

const LDAP_TEXT_FIELDS: TextField[] = [
  { key: 'identity_setting.ldap_host', label: 'LDAP 地址', placeholder: 'ldap.example.com' },
  { key: 'identity_setting.ldap_port', label: 'LDAP 端口', placeholder: '389' },
  { key: 'identity_setting.ldap_bind_dn', label: 'Bind DN', placeholder: 'cn=admin,dc=example,dc=com' },
  {
    key: 'identity_setting.ldap_bind_password',
    label: 'Bind 密码',
    password: true,
    hint: '留空则匿名搜索',
  },
  { key: 'identity_setting.ldap_base_dn', label: 'Base DN', placeholder: 'ou=users,dc=example,dc=com' },
  {
    key: 'identity_setting.ldap_user_filter',
    label: '用户过滤器',
    placeholder: '(uid=%s)',
    hint: '用 %s 占位用户名，例如 (uid=%s) / (sAMAccountName=%s)',
  },
  { key: 'identity_setting.ldap_email_attr', label: '邮箱字段', placeholder: 'mail' },
  { key: 'identity_setting.ldap_name_attr', label: '姓名字段', placeholder: 'cn' },
  { key: 'identity_setting.ldap_phone_attr', label: '手机字段', placeholder: 'telephoneNumber' },
  { key: 'identity_setting.ldap_dept_attr', label: '部门字段', placeholder: 'department' },
]

const CAS_TEXT_FIELDS: TextField[] = [
  { key: 'identity_setting.cas_server_url', label: 'CAS 服务地址', placeholder: 'https://cas.example.com/cas' },
  {
    key: 'identity_setting.cas_service_url',
    label: '回调地址（service）',
    placeholder: 'https://api.example.com/api/user/login/cas/callback',
  },
  { key: 'identity_setting.cas_frontend_url', label: '登录成功跳转地址', placeholder: '/dashboard' },
]

const LDAP_SWITCHES: { key: keyof IdentityAuthValues; label: string; hint?: string }[] = [
  { key: 'identity_setting.ldap_enabled', label: '启用 LDAP 登录' },
  { key: 'identity_setting.ldap_use_tls', label: '使用 LDAPS', hint: 'ldaps:// 协议（端口通常 636）' },
  { key: 'identity_setting.ldap_start_tls', label: 'StartTLS' },
  { key: 'identity_setting.ldap_skip_verify', label: '跳过证书校验' },
]

const CAS_SWITCHES: { key: keyof IdentityAuthValues; label: string; hint?: string }[] = [
  { key: 'identity_setting.cas_enabled', label: '启用 CAS 登录' },
  { key: 'identity_setting.cas_skip_verify', label: 'CAS 跳过证书校验' },
]

const COMMON_SWITCHES: { key: keyof IdentityAuthValues; label: string; hint?: string }[] = [
  {
    key: 'identity_setting.auto_create_user',
    label: '首次登录自动创建用户',
    hint: '关闭时，未在后台建过的 LDAP/CAS 用户会登录失败',
  },
]

function inputTypeFor(field: TextField): 'text' | 'number' | 'password' {
  if (field.password) return 'password'
  if (field.key.endsWith('ldap_port')) return 'number'
  return 'text'
}

function SwitchRow({
  label,
  hint,
  checked,
  onCheckedChange,
}: {
  label: string
  hint?: string
  checked: boolean
  onCheckedChange: (next: boolean) => void
}) {
  return (
    <div className='flex items-center justify-between gap-4 rounded-md border px-3 py-2'>
      <div className='min-w-0'>
        <div className='text-sm font-medium'>{label}</div>
        {hint && <div className='text-muted-foreground text-xs'>{hint}</div>}
      </div>
      <Switch checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  )
}

/** LDAP / CAS 登录方式配置 */
export function IdentityAuthSection({ defaultValues }: Props) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const [values, setValues] = useState<IdentityAuthValues>(defaultValues)
  const [disableConfirmOpen, setDisableConfirmOpen] = useState(false)
  const [groupsOpen, setGroupsOpen] = useState(false)
  const groupsQuery = useQuery({ queryKey: ['system-groups'], queryFn: fetchGroups })
  const plansQuery = useQuery({ queryKey: ['system-plans'], queryFn: fetchPlans })

  const setValue = <K extends keyof IdentityAuthValues>(
    key: K,
    next: IdentityAuthValues[K]
  ) => {
    setValues((prev) => ({ ...prev, [key]: next }))
  }

  const onSave = async () => {
    const keys = Object.keys(values) as (keyof IdentityAuthValues)[]
    for (const key of keys) {
      if (values[key] !== defaultValues[key]) {
        await updateOption.mutateAsync({
          key: String(key),
          value: values[key],
        })
      }
    }
  }

  const renderTextFields = (fields: TextField[]) => (
    <div className='grid gap-3 sm:grid-cols-2'>
      {fields.map((field) => (
        <div key={String(field.key)} className='grid gap-1.5'>
          <Label htmlFor={String(field.key)}>{field.label}</Label>
          <Input
            id={String(field.key)}
            type={inputTypeFor(field)}
            placeholder={field.placeholder}
            value={String(values[field.key] ?? '')}
            onChange={(e) => {
              if (field.key.endsWith('ldap_port')) {
                const num = Number(e.target.value.replaceAll(/[^\d]/g, '')) || 389
                setValue(field.key, num as IdentityAuthValues[typeof field.key])
              } else {
                setValue(field.key, e.target.value as IdentityAuthValues[typeof field.key])
              }
            }}
          />
          {field.hint && <span className='text-muted-foreground text-xs'>{field.hint}</span>}
        </div>
      ))}
    </div>
  )

  const renderSwitches = (
    switches: { key: keyof IdentityAuthValues; label: string; hint?: string }[]
  ) => (
    <div className='grid gap-2'>
      {switches.map((item) => (
        <SwitchRow
          key={String(item.key)}
          label={item.label}
          hint={item.hint}
          checked={Boolean(values[item.key])}
          onCheckedChange={(next) => {
            if (
              item.key === 'identity_setting.ldap_enabled' &&
              next === false &&
              Boolean(values['identity_setting.ldap_enabled'])
            ) {
              setDisableConfirmOpen(true)
              return
            }
            setValue(item.key, next as IdentityAuthValues[typeof item.key])
          }}
        />
      ))}
    </div>
  )

  return (
    <SettingsSection title={t('LDAP / CAS')}>
      <SettingsForm
        onSubmit={(e) => {
          e.preventDefault()
          void onSave()
        }}
      >
        <SettingsPageFormActions
          onSave={() => void onSave()}
          isSaving={updateOption.isPending}
        />

        <div className='grid gap-4'>
          <h3 className='text-sm font-semibold'>LDAP</h3>
          {renderSwitches(LDAP_SWITCHES)}
          {renderTextFields(LDAP_TEXT_FIELDS)}
        </div>

        <div className='grid gap-4'>
          <h3 className='text-sm font-semibold'>CAS</h3>
          {renderSwitches(CAS_SWITCHES)}
          {renderTextFields(CAS_TEXT_FIELDS)}
        </div>

        <div className='grid gap-4'>
          <h3 className='text-sm font-semibold'>通用</h3>
          {renderSwitches(COMMON_SWITCHES)}
          <div className='grid gap-3 sm:grid-cols-2'>
            <div className='grid gap-1.5'>
              <Label htmlFor='identity_setting.default_groups'>默认绑定分组</Label>
              {(() => {
                const selected = String(
                  values['identity_setting.default_groups'] ?? ''
                )
                  .split(',')
                  .map((g) => g.trim())
                  .filter(Boolean)
                const options = [...new Set([...(groupsQuery.data ?? []), ...selected])]
                const toggle = (g: string) => {
                  const next = selected.includes(g)
                    ? selected.filter((item) => item !== g)
                    : [...selected, g]
                  setValue('identity_setting.default_groups', next.join(','))
                }
                return (
                  <Popover open={groupsOpen} onOpenChange={setGroupsOpen}>
                    <PopoverTrigger
                      render={
                        <Button
                          id='identity_setting.default_groups'
                          type='button'
                          variant='outline'
                          role='combobox'
                          aria-expanded={groupsOpen}
                          className='h-auto min-h-8 w-full justify-between gap-2 px-2.5 py-1.5 text-start font-normal'
                        />
                      }
                    >
                      <span className='flex min-w-0 flex-1 flex-wrap items-center gap-1.5'>
                        {selected.length > 0 ? (
                          selected.map((g) => (
                            <span
                              key={g}
                              className='border-border/70 bg-background inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium'
                            >
                              {g}
                            </span>
                          ))
                        ) : (
                          <span className='text-muted-foreground'>无默认分组</span>
                        )}
                      </span>
                      <ChevronsUpDown
                        aria-hidden='true'
                        className='size-4 shrink-0 opacity-50'
                      />
                    </PopoverTrigger>
                    <PopoverContent
                      align='start'
                      className='w-[var(--anchor-width)] gap-0 p-1'
                    >
                      <button
                        type='button'
                        onClick={() =>
                          setValue('identity_setting.default_groups', '')
                        }
                        className='hover:bg-muted flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm'
                      >
                        <span
                          aria-hidden='true'
                          className={cn(
                            'flex size-4 shrink-0 items-center justify-center rounded border',
                            selected.length === 0
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-input bg-background'
                          )}
                        >
                          {selected.length === 0 && <Check className='size-3' />}
                        </span>
                        <span>无默认分组</span>
                      </button>
                      {options.map((g) => {
                        const checked = selected.includes(g)
                        return (
                          <button
                            key={g}
                            type='button'
                            onClick={() => toggle(g)}
                            className='hover:bg-muted flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm'
                          >
                            <span
                              aria-hidden='true'
                              className={cn(
                                'flex size-4 shrink-0 items-center justify-center rounded border',
                                checked
                                  ? 'border-primary bg-primary text-primary-foreground'
                                  : 'border-input bg-background'
                              )}
                            >
                              {checked && <Check className='size-3' />}
                            </span>
                            <span>{g}</span>
                          </button>
                        )
                      })}
                    </PopoverContent>
                  </Popover>
                )
              })()}
              <span className='text-muted-foreground text-xs'>
                自动创建的新用户默认绑定的分组，可多选；不选即无默认分组
              </span>
            </div>
            <div className='grid gap-1.5'>
              <Label htmlFor='identity_setting.default_plan_id'>默认套餐</Label>
              <Select
                items={[
                  { value: '__none__', label: '无默认套餐' },
                  ...(() => {
                    const list = (plansQuery.data ?? []).map((p) => ({
                      value: String(p.id),
                      label: p.title || `套餐 #${p.id}`,
                    }))
                    const rawCur = String(values['identity_setting.default_plan_id'] ?? '')
                    const cur = rawCur === '0' ? '' : rawCur
                    if (cur && !list.some((p) => p.value === cur)) {
                      list.unshift({ value: cur, label: `套餐 #${cur}` })
                    }
                    return list
                  })(),
                ]}
                value={['', '0'].includes(String(values['identity_setting.default_plan_id'] ?? '')) ? '__none__' : String(values['identity_setting.default_plan_id'])}
                onValueChange={(v) => {
                  if (!v) return
                  setValue(
                    'identity_setting.default_plan_id',
                    v === '__none__' ? '' : v
                  )
                }}
              >
                <SelectTrigger id='identity_setting.default_plan_id' className='w-full'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectItem value='__none__'>无默认套餐</SelectItem>
                  {(plansQuery.data ?? []).map((p) => (
                    <SelectItem key={p.id} value={String(p.id)}>
                      {p.title || `套餐 #${p.id}`}
                    </SelectItem>
                  ))}
                  {!['', '0'].includes(String(values['identity_setting.default_plan_id'] ?? '')) &&
                    !(plansQuery.data ?? []).some(
                      (p) => String(p.id) === String(values['identity_setting.default_plan_id'])
                    ) && (
                      <SelectItem value={values['identity_setting.default_plan_id']}>
                        {`套餐 #${values['identity_setting.default_plan_id']}`}
                      </SelectItem>
                    )}
                </SelectContent>
              </Select>
              <span className='text-muted-foreground text-xs'>
                自动创建的新用户默认分配的套餐，可选无默认套餐
              </span>
            </div>
          </div>
        </div>
      </SettingsForm>

      <Dialog
        open={disableConfirmOpen}
        onOpenChange={setDisableConfirmOpen}
        title='确认关闭 LDAP 登录？'
        description='关闭后需点击「保存设置」才会正式生效'
        footer={
          <>
            <Button
              size='sm'
              variant='outline'
              onClick={() => setDisableConfirmOpen(false)}
            >
              取消
            </Button>
            <Button
              size='sm'
              variant='destructive'
              onClick={() => {
                setValue('identity_setting.ldap_enabled', false)
                setDisableConfirmOpen(false)
              }}
            >
              确认关闭
            </Button>
          </>
        }
      >
        <div className='text-muted-foreground space-y-2 text-sm'>
          <p>关闭 LDAP 登录不会删除任何底层数据，具体影响如下：</p>
          <ul className='list-disc space-y-1 pl-5'>
            <li>
              已同步的 LDAP 用户、分组、套餐和已开通的 API Key
              全部保留，已有 Key 仍可继续调用模型，套餐额度继续有效。
            </li>
            <li>
              关闭后 LDAP 用户不会在用户列表显示（也无法通过筛选或接口查看），重新开启
              LDAP 后自动恢复显示。
            </li>
            <li>
              之后重新开启 LDAP 时，原有 LDAP 账号、套餐和 Key
              可继续使用，无需重新创建或重新授权。
            </li>
            <li>
              关闭期间 LDAP 用户无法使用原 LDAP
              密码登录控制台，自动同步也会暂停。
            </li>
          </ul>
        </div>
      </Dialog>
    </SettingsSection>
  )
}
