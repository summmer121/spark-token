import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Download,
  FlaskConical,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react'
import { toast } from 'sonner'

import { confirmDialog } from '@/components/confirm-dialog-service'
import { Dialog } from '@/components/dialog'
import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { getGroups } from '@/lib/api'

import {
  deleteGuardrailPolicy,
  dryRunGuardrail,
  exportGuardrailPolicies,
  getGuardrailStats,
  importGuardrailPolicies,
  listGuardrailEvents,
  listGuardrailPolicies,
  saveGuardrailPolicy,
} from './api'
import type {
  GuardrailDryRunResult,
  GuardrailEvent,
  GuardrailPolicy,
  GuardrailStats,
} from './types'

const INPUT_ACTIONS = [
  { value: 'log', label: '仅记录' },
  { value: 'mask', label: '脱敏' },
  { value: 'block', label: '拦截' },
] as const

const OUTPUT_ACTIONS = [
  { value: 'log', label: '仅记录' },
  { value: 'mask', label: '脱敏' },
  { value: 'block', label: '拦截' },
] as const

function emptyPolicy(): GuardrailPolicy {
  return {
    id: 0,
    name: '',
    description: '',
    enabled: true,
    priority: 0,
    groups: [],
    models: [],
    keywords: '',
    regex_patterns: '',
    pii: false,
    secrets: false,
    prompt_injection: false,
    alert_webhook: '',
    moderation_url: '',
    moderation_token: '',
    input_enabled: true,
    input_action: 'log',
    output_enabled: true,
    output_action: 'log',
    block_message: '',
    created_at: 0,
    updated_at: 0,
  }
}

function actionLabel(action: string): string {
  if (action === 'block') return '拦截'
  if (action === 'mask') return '脱敏'
  return '记录'
}

function actionVariant(
  action: string
): 'destructive' | 'secondary' | 'outline' {
  if (action === 'block') return 'destructive'
  if (action === 'mask') return 'secondary'
  return 'outline'
}

function fmtTime(ts: number): string {
  if (!ts) return '-'
  return new Date(ts * 1000).toLocaleString()
}

function countLines(value: string): number {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean).length
}

function PolicySummary({ policy }: { policy: GuardrailPolicy }) {
  const keywordCount = countLines(policy.keywords)
  const regexCount = countLines(policy.regex_patterns)
  return (
    <div className='text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs'>
      <span>
        范围：
        {policy.groups.length > 0 ? policy.groups.join('、') : '全部分组'}
        {' / '}
        {policy.models.length > 0 ? policy.models.join('、') : '全部模型'}
      </span>
      <span>
        规则：敏感词 {keywordCount} · 正则 {regexCount}
        {policy.pii ? ' · PII' : ''}
        {policy.secrets ? ' · 凭据' : ''}
        {policy.prompt_injection ? ' · 提示注入' : ''}
        {policy.moderation_url ? ' · 外部审核' : ''}
      </span>
      <span>
        输入：
        {policy.input_enabled ? actionLabel(policy.input_action) : '关闭'}
        {' · 输出：'}
        {policy.output_enabled ? actionLabel(policy.output_action) : '关闭'}
      </span>
    </div>
  )
}

function PolicyEditorDialog({
  open,
  policy,
  groups,
  onClose,
  onSaved,
}: {
  open: boolean
  policy: GuardrailPolicy
  groups: string[]
  onClose: () => void
  onSaved: () => void
}) {
  const [draft, setDraft] = useState<GuardrailPolicy>(() => ({
    ...policy,
    groups: [...policy.groups],
    models: [...policy.models],
  }))
  const [saving, setSaving] = useState(false)
  const [prompt, setPrompt] = useState('')
  const [reply, setReply] = useState('')
  const [dryLoading, setDryLoading] = useState(false)
  const [dryResult, setDryResult] = useState<GuardrailDryRunResult | null>(null)

  const update = <K extends keyof GuardrailPolicy>(
    key: K,
    value: GuardrailPolicy[K]
  ) => setDraft((prev) => ({ ...prev, [key]: value }))

  const toggleGroup = (group: string) => {
    setDraft((prev) => ({
      ...prev,
      groups: prev.groups.includes(group)
        ? prev.groups.filter((g) => g !== group)
        : [...prev.groups, group],
    }))
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      await saveGuardrailPolicy({
        ...draft,
        models: draft.models.map((m) => m.trim()).filter(Boolean),
      })
      toast.success('安全围栏策略已保存')
      onSaved()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  const handleDryRun = async () => {
    setDryLoading(true)
    try {
      const res = await dryRunGuardrail({
        policy: draft,
        prompt,
        reply,
      })
      setDryResult(res)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setDryLoading(false)
    }
  }

  const inputOptions = INPUT_ACTIONS
  const outputOptions = OUTPUT_ACTIONS

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={draft.id > 0 ? `编辑策略：${draft.name || `#${draft.id}`}` : '新建安全围栏策略'}
      description='输入/输出阶段共用下方检测规则；生效范围留空表示全部。'
      contentClassName='sm:max-w-3xl'
      contentHeight='min(72vh, 760px)'
      footer={
        <div className='flex w-full items-center justify-end gap-2'>
          <Button variant='outline' size='sm' onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button size='sm' onClick={() => void handleSave()} disabled={saving}>
            {saving ? '保存中…' : '保存策略'}
          </Button>
        </div>
      }
    >
      <div className='space-y-5'>
        <div className='grid gap-3 sm:grid-cols-2'>
          <div className='space-y-1.5'>
            <Label className='text-xs'>策略名称</Label>
            <Input
              value={draft.name}
              onChange={(e) => update('name', e.target.value)}
              placeholder='例如：禁止输出内部密钥'
              className='h-8'
            />
          </div>
          <div className='space-y-1.5'>
            <Label className='text-xs'>优先级</Label>
            <Input
              type='number'
              value={draft.priority}
              onChange={(e) =>
                update('priority', Number(e.target.value) || 0)
              }
              className='h-8'
            />
          </div>
          <div className='space-y-1.5 sm:col-span-2'>
            <Label className='text-xs'>描述（选填）</Label>
            <Input
              value={draft.description}
              onChange={(e) => update('description', e.target.value)}
              placeholder='这个围栏保护什么场景'
              className='h-8'
            />
          </div>
        </div>

        <div className='flex flex-wrap items-center gap-4 rounded-lg border p-3'>
          <label className='flex items-center gap-2 text-sm'>
            <Switch
              checked={draft.enabled}
              onCheckedChange={(checked) => update('enabled', checked)}
            />
            启用策略
          </label>
          <span className='text-muted-foreground text-xs'>
            关闭后策略不参与请求匹配
          </span>
        </div>

        <div className='space-y-2 rounded-lg border p-3'>
          <div className='text-sm font-semibold'>生效范围</div>
          <div className='space-y-1.5'>
            <div className='text-muted-foreground text-xs'>分组（不选 = 全部分组）</div>
            <div className='flex flex-wrap gap-3'>
              {groups.map((group) => (
                <label key={group} className='flex items-center gap-1.5 text-xs'>
                  <Checkbox
                    checked={draft.groups.includes(group)}
                    onCheckedChange={() => toggleGroup(group)}
                  />
                  {group}
                </label>
              ))}
              {groups.length === 0 && (
                <span className='text-muted-foreground text-xs'>暂无分组</span>
              )}
            </div>
          </div>
          <div className='space-y-1.5'>
            <Label className='text-xs'>模型（逗号分隔，留空 = 全部模型）</Label>
            <Input
              value={draft.models.join(', ')}
              onChange={(e) =>
                update(
                  'models',
                  e.target.value
                    .split(/[,，]/)
                    .map((m) => m.trim())
                    .filter(Boolean)
                )
              }
              placeholder='deepseek-v4.1-flash-1214, test123'
              className='h-8 font-mono text-xs'
            />
          </div>
        </div>

        <div className='space-y-2 rounded-lg border p-3'>
          <div className='text-sm font-semibold'>检测规则</div>
          <div className='grid gap-3 sm:grid-cols-2'>
            <div className='space-y-1.5'>
              <Label className='text-xs'>敏感词（每行一个）</Label>
              <textarea
                value={draft.keywords}
                onChange={(e) => update('keywords', e.target.value)}
                rows={4}
                placeholder='内部机密&#10;绝密'
                className='border-border bg-background w-full rounded-md border px-2 py-1.5 font-mono text-xs'
              />
            </div>
            <div className='space-y-1.5'>
              <Label className='text-xs'>正则表达式（每行一个）</Label>
              <textarea
                value={draft.regex_patterns}
                onChange={(e) => update('regex_patterns', e.target.value)}
                rows={4}
                placeholder='(?i)internal[-_]?token'
                className='border-border bg-background w-full rounded-md border px-2 py-1.5 font-mono text-xs'
              />
            </div>
          </div>
          <div className='flex flex-wrap gap-4 pt-1'>
            <label className='flex items-center gap-2 text-xs'>
              <Checkbox
                checked={draft.pii}
                onCheckedChange={(checked) => update('pii', !!checked)}
              />
              检测隐私数据（手机号 / 邮箱 / 身份证 / 银行卡）
            </label>
            <label className='flex items-center gap-2 text-xs'>
              <Checkbox
                checked={draft.secrets}
                onCheckedChange={(checked) => update('secrets', !!checked)}
              />
              检测凭据泄露（API Key / 私钥 / Bearer / 密码）
            </label>
            <label className='flex items-center gap-2 text-xs'>
              <Checkbox
                checked={draft.prompt_injection}
                onCheckedChange={(checked) => update('prompt_injection', !!checked)}
              />
              检测提示注入 / 越狱话术
            </label>
          </div>
        </div>

        <div className='grid gap-3 sm:grid-cols-2'>
          <div className='space-y-2 rounded-lg border p-3'>
            <div className='flex items-center justify-between gap-2'>
              <span className='text-sm font-semibold'>输入阶段</span>
              <Switch
                checked={draft.input_enabled}
                onCheckedChange={(checked) => update('input_enabled', checked)}
              />
            </div>
            <select
              value={draft.input_action}
              onChange={(e) =>
                update('input_action', e.target.value as GuardrailPolicy['input_action'])
              }
              disabled={!draft.input_enabled}
              className='border-border bg-background h-8 w-full rounded-md border px-2 text-xs'
            >
              {inputOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <p className='text-muted-foreground text-[11px]'>
              拦截：不发往上游、不扣额度；脱敏：命中文本替换为 *** 后再转发。
            </p>
          </div>
          <div className='space-y-2 rounded-lg border p-3'>
            <div className='flex items-center justify-between gap-2'>
              <span className='text-sm font-semibold'>输出阶段</span>
              <Switch
                checked={draft.output_enabled}
                onCheckedChange={(checked) => update('output_enabled', checked)}
              />
            </div>
            <select
              value={draft.output_action}
              onChange={(e) =>
                update('output_action', e.target.value as GuardrailPolicy['output_action'])
              }
              disabled={!draft.output_enabled}
              className='border-border bg-background h-8 w-full rounded-md border px-2 text-xs'
            >
              {outputOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <p className='text-muted-foreground text-[11px]'>
              输出拦截覆盖非流式与 SSE 流式；流式会中止输出并返回安全围栏错误。
            </p>
          </div>
        </div>

        <div className='space-y-1.5'>
          <Label className='text-xs'>拦截提示文案（选填）</Label>
          <Input
            value={draft.block_message}
            onChange={(e) => update('block_message', e.target.value)}
            placeholder='请求内容触发模型安全围栏，已被拦截'
            className='h-8'
          />
        </div>

        <div className='grid gap-3 sm:grid-cols-2'>
          <div className='space-y-1.5'>
            <Label className='text-xs'>拦截告警 Webhook（选填）</Label>
            <Input
              value={draft.alert_webhook}
              onChange={(e) => update('alert_webhook', e.target.value)}
              placeholder='https://... 拦截时 POST 事件 JSON'
              className='h-8'
            />
          </div>
          <div className='space-y-1.5'>
            <Label className='text-xs'>外部内容审核地址（选填）</Label>
            <Input
              value={draft.moderation_url}
              onChange={(e) => update('moderation_url', e.target.value)}
              placeholder='POST {text,stage} → {flagged,categories,message}'
              className='h-8'
            />
          </div>
          <div className='space-y-1.5 sm:col-span-2'>
            <Label className='text-xs'>外部审核 Token（选填，Bearer）</Label>
            <Input
              value={draft.moderation_token}
              onChange={(e) => update('moderation_token', e.target.value)}
              placeholder='留空则不携带 Authorization'
              className='h-8'
            />
          </div>
        </div>

        <div className='space-y-2 rounded-lg border border-dashed p-3'>
          <div className='flex items-center gap-2 text-sm font-semibold'>
            <FlaskConical className='size-4' />
            试运行（不落库、不影响真实请求）
          </div>
          <div className='grid gap-3 sm:grid-cols-2'>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={3}
              placeholder='输入示例 Prompt'
              className='border-border bg-background w-full rounded-md border px-2 py-1.5 text-xs'
            />
            <textarea
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              rows={3}
              placeholder='输入示例模型回复（可选）'
              className='border-border bg-background w-full rounded-md border px-2 py-1.5 text-xs'
            />
          </div>
          <div className='flex items-center gap-2'>
            <Button
              size='sm'
              variant='outline'
              onClick={() => void handleDryRun()}
              disabled={dryLoading}
            >
              {dryLoading ? '检测中…' : '运行检测'}
            </Button>
            {dryResult && (
              <Button
                size='sm'
                variant='ghost'
                onClick={() => setDryResult(null)}
              >
                清空结果
              </Button>
            )}
          </div>
          {dryResult && (
            <div className='grid gap-3 sm:grid-cols-2'>
              {(
                [
                  ['输入阶段', dryResult.input],
                  ['输出阶段', dryResult.output],
                ] as const
              ).map(([label, res]) => (
                <div key={label} className='bg-muted/30 rounded-md p-2.5 text-xs'>
                  <div className='mb-1 flex items-center gap-2 font-medium'>
                    {label}
                    <Badge variant={actionVariant(res.action)}>
                      {actionLabel(res.action)}
                    </Badge>
                  </div>
                  {res.blocked && (
                    <div className='text-destructive mb-1'>
                      拦截文案：{res.block_message}
                    </div>
                  )}
                  {res.matches.length > 0 ? (
                    <div className='space-y-1'>
                      {res.matches.map((m, i) => (
                        <div key={`${m.category}-${i}`} className='text-muted-foreground'>
                          命中 {m.category} / {m.rule} × {m.count}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className='text-muted-foreground'>未命中规则</div>
                  )}
                  {res.text && res.text !== (label === '输入阶段' ? prompt : reply) && (
                    <pre className='mt-2 max-h-32 overflow-auto font-mono text-[11px] whitespace-pre-wrap'>
                      {res.text}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Dialog>
  )
}

export function GuardrailsPage() {
  const [policies, setPolicies] = useState<GuardrailPolicy[]>([])
  const [stats, setStats] = useState<GuardrailStats | null>(null)
  const [groups, setGroups] = useState<string[]>([])
  const [events, setEvents] = useState<GuardrailEvent[]>([])
  const [loading, setLoading] = useState(false)
  const [eventsLoading, setEventsLoading] = useState(false)
  const [tab, setTab] = useState('policies')
  const [editing, setEditing] = useState<GuardrailPolicy | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [stageFilter, setStageFilter] = useState('')
  const [actionFilter, setActionFilter] = useState('')
  const importRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [list, groupRes, statsRes] = await Promise.all([
        listGuardrailPolicies(),
        getGroups().catch(() => ({ success: false, data: [] })),
        getGuardrailStats().catch(() => null),
      ])
      setPolicies(list)
      setGroups(groupRes.data ?? [])
      if (statsRes) setStats(statsRes)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setLoading(false)
    }
  }, [])

  const loadEvents = useCallback(async () => {
    setEventsLoading(true)
    try {
      const list = await listGuardrailEvents({
        limit: 200,
        stage: stageFilter || undefined,
        action: actionFilter || undefined,
      })
      setEvents(list)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setEventsLoading(false)
    }
  }, [actionFilter, stageFilter])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (tab === 'events') void loadEvents()
  }, [tab, loadEvents])

  const openNew = () => {
    setEditing(emptyPolicy())
    setEditorOpen(true)
  }

  const openEdit = (policy: GuardrailPolicy) => {
    setEditing({ ...policy, groups: [...policy.groups], models: [...policy.models] })
    setEditorOpen(true)
  }

  const handleExport = async () => {
    try {
      const data = await exportGuardrailPolicies()
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'guardrail-policies.json'
      a.click()
      URL.revokeObjectURL(url)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const handleImportFile = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as { policies?: GuardrailPolicy[] } | GuardrailPolicy[]
      const payload = Array.isArray(parsed) ? { policies: parsed } : parsed
      if (!payload.policies?.length) { toast.error('文件中没有策略'); return }
      const result = await importGuardrailPolicies(payload)
      toast.success(`已导入 ${result.created} 条，跳过 ${result.skipped} 条`)
      await load()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  const removePolicy = async (policy: GuardrailPolicy) => {
    const ok = await confirmDialog({
      title: '确认删除安全围栏策略',
      desc: `确认删除策略「${policy.name}」？历史命中日志会保留。`,
      confirmText: '删除',
      destructive: true,
    })
    if (!ok) return
    try {
      await deleteGuardrailPolicy(policy.id)
      toast.success('策略已删除')
      await load()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  return (
    <>
      <SectionPageLayout>
        <SectionPageLayout.Title>模型安全围栏</SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          <Button size='sm' variant='outline' onClick={() => void load()} disabled={loading}>
            <RefreshCw className='mr-1 size-3.5' />
            刷新
          </Button>
          <Button size='sm' variant='outline' onClick={() => void handleExport()}>
            <Download className='mr-1 size-3.5' />
            导出
          </Button>
          <Button size='sm' variant='outline' onClick={() => importRef.current?.click()}>
            <Upload className='mr-1 size-3.5' />
            导入
          </Button>
          <input
            ref={importRef}
            type='file'
            accept='application/json'
            className='hidden'
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleImportFile(f); e.target.value = '' }}
          />
          <Button size='sm' onClick={openNew}>
            <Plus className='mr-1 size-4' />
            新建策略
          </Button>
        </SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          <div className='mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4'>
            {[
              ['今日命中', stats?.total_today ?? 0, 'text-foreground'],
              ['今日拦截', stats?.blocked_today ?? 0, 'text-destructive'],
              ['今日脱敏', stats?.masked_today ?? 0, 'text-amber-600'],
              ['今日记录', stats?.logged_today ?? 0, 'text-muted-foreground'],
            ].map(([label, value, color]) => (
              <div key={String(label)} className='bg-card rounded-lg border p-3'>
                <div className='text-muted-foreground text-xs'>{label}</div>
                <div className={`mt-1 text-2xl font-semibold ${color}`}>{value}</div>
              </div>
            ))}
          </div>
          <Tabs value={tab} onValueChange={setTab} className='space-y-4'>
            <TabsList>
              <TabsTrigger value='policies'>围栏策略</TabsTrigger>
              <TabsTrigger value='events'>命中日志</TabsTrigger>
            </TabsList>

            <TabsContent value='policies' className='space-y-3'>
              <p className='text-muted-foreground text-sm'>
                对请求输入和模型输出做关键词、正则、隐私数据与凭据检测，支持仅记录、脱敏或拦截；策略按分组/模型生效。
              </p>
              {loading && policies.length === 0 ? (
                <div className='text-muted-foreground rounded-lg border p-8 text-center text-sm'>
                  加载中…
                </div>
              ) : policies.length === 0 ? (
                <div className='text-muted-foreground flex flex-col items-center gap-2 rounded-lg border border-dashed p-10 text-sm'>
                  <ShieldAlert className='size-8 opacity-40' />
                  还没有安全围栏策略，点击右上角「新建策略」
                </div>
              ) : (
                <div className='grid gap-3'>
                  {policies.map((policy) => (
                    <div
                      key={policy.id}
                      className='bg-card rounded-lg border p-3.5 shadow-xs'
                    >
                      <div className='flex flex-wrap items-start justify-between gap-2'>
                        <div className='min-w-0 space-y-1.5'>
                          <div className='flex flex-wrap items-center gap-2'>
                            <span className='text-sm font-semibold'>{policy.name}</span>
                            <Badge variant={policy.enabled ? 'default' : 'outline'}>
                              {policy.enabled ? '启用' : '停用'}
                            </Badge>
                            <Badge variant='outline' className='font-mono'>
                              #{policy.id}
                            </Badge>
                            {policy.priority > 0 && (
                              <Badge variant='outline'>优先级 {policy.priority}</Badge>
                            )}
                          </div>
                          {policy.description && (
                            <div className='text-muted-foreground text-xs'>
                              {policy.description}
                            </div>
                          )}
                          <PolicySummary policy={policy} />
                          <div className='text-muted-foreground text-[11px]'>
                            更新于 {fmtTime(policy.updated_at)}
                          </div>
                        </div>
                        <div className='flex items-center gap-1.5'>
                          <Button
                            size='sm'
                            variant='outline'
                            onClick={() => openEdit(policy)}
                          >
                            <Pencil className='mr-1 size-3.5' />
                            编辑
                          </Button>
                          <Button
                            size='icon'
                            variant='ghost'
                            className='text-destructive size-8'
                            title='删除策略'
                            onClick={() => void removePolicy(policy)}
                          >
                            <Trash2 className='size-4' />
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </TabsContent>

            <TabsContent value='events' className='space-y-3'>
              <div className='flex flex-wrap items-center gap-2'>
                <select
                  value={stageFilter}
                  onChange={(e) => setStageFilter(e.target.value)}
                  className='border-border bg-background h-8 rounded-md border px-2 text-xs'
                >
                  <option value=''>全部阶段</option>
                  <option value='input'>输入阶段</option>
                  <option value='output'>输出阶段</option>
                </select>
                <select
                  value={actionFilter}
                  onChange={(e) => setActionFilter(e.target.value)}
                  className='border-border bg-background h-8 rounded-md border px-2 text-xs'
                >
                  <option value=''>全部动作</option>
                  <option value='log'>记录</option>
                  <option value='mask'>脱敏</option>
                  <option value='block'>拦截</option>
                </select>
                <Button
                  size='sm'
                  variant='outline'
                  onClick={() => void loadEvents()}
                  disabled={eventsLoading}
                >
                  <RefreshCw className='mr-1 size-3.5' />
                  刷新日志
                </Button>
                <span className='text-muted-foreground text-xs'>
                  最近 {events.length} 条
                </span>
              </div>
              <div className='overflow-x-auto rounded-lg border'>
                <table className='w-full min-w-[860px] text-left text-xs'>
                  <thead className='bg-muted/40 text-muted-foreground'>
                    <tr>
                      <th className='px-3 py-2 font-medium'>时间</th>
                      <th className='px-3 py-2 font-medium'>策略</th>
                      <th className='px-3 py-2 font-medium'>用户 / 分组</th>
                      <th className='px-3 py-2 font-medium'>模型</th>
                      <th className='px-3 py-2 font-medium'>阶段</th>
                      <th className='px-3 py-2 font-medium'>动作</th>
                      <th className='px-3 py-2 font-medium'>命中</th>
                      <th className='px-3 py-2 font-medium'>摘要</th>
                    </tr>
                  </thead>
                  <tbody>
                    {events.length === 0 ? (
                      <tr>
                        <td colSpan={8} className='text-muted-foreground px-3 py-8 text-center'>
                          {eventsLoading ? '加载中…' : '暂无命中记录'}
                        </td>
                      </tr>
                    ) : (
                      events.map((event) => (
                        <tr key={event.id} className='border-t align-top'>
                          <td className='px-3 py-2 whitespace-nowrap'>{fmtTime(event.created_at)}</td>
                          <td className='px-3 py-2'>
                            {event.policy_name || `#${event.policy_id}`}
                          </td>
                          <td className='px-3 py-2'>
                            #{event.user_id}
                            {event.group ? ` / ${event.group}` : ''}
                          </td>
                          <td className='px-3 py-2 font-mono'>{event.model || '-'}</td>
                          <td className='px-3 py-2'>{event.stage === 'input' ? '输入' : '输出'}</td>
                          <td className='px-3 py-2'>
                            <Badge variant={actionVariant(event.action)}>
                              {actionLabel(event.action)}
                            </Badge>
                          </td>
                          <td className='px-3 py-2'>
                            {event.category}
                            <span className='text-muted-foreground'> × {event.match_count}</span>
                          </td>
                          <td className='text-muted-foreground max-w-72 px-3 py-2 break-all'>
                            {event.excerpt || '-'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </TabsContent>
          </Tabs>
        </SectionPageLayout.Content>
      </SectionPageLayout>

      {editing && (
        <PolicyEditorDialog
          key={`${editing.id}-${editorOpen}`}
          open={editorOpen}
          policy={editing}
          groups={groups}
          onClose={() => {
            setEditorOpen(false)
            setEditing(null)
          }}
          onSaved={() => {
            setEditorOpen(false)
            setEditing(null)
            void load()
          }}
        />
      )}
    </>
  )
}
