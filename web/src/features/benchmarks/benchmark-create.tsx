import { useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { Channel } from '@/features/channels/types'

import { createBenchmark } from './api'

type FormState = {
  name: string
  channel_id: string
  model_name: string
  prompt_tokens: string
  output_tokens: string
  mode: 'throughput' | 'slo'
  slo_ttft_avg_ms: string
  slo_ttft_p95_ms: string
  slo_tpot_avg_ms: string
  slo_tpot_p95_ms: string
  lower_bound: string
  upper_bound: string
  max_points: string
  point_seconds: string
  min_requests: string
  max_total_seconds: string
}

const initialForm = (): FormState => ({
  name: '',
  channel_id: '',
  model_name: '',
  prompt_tokens: '1024',
  output_tokens: '128',
  mode: 'throughput',
  slo_ttft_avg_ms: '',
  slo_ttft_p95_ms: '',
  slo_tpot_avg_ms: '',
  slo_tpot_p95_ms: '',
  lower_bound: '1',
  upper_bound: '64',
  max_points: '10',
  point_seconds: '20',
  min_requests: '3',
  max_total_seconds: '600',
})

function parseRequiredInt(value: string, label: string): number | null {
  const trimmed = value.trim()
  if (trimmed === '' || !/^\d+$/.test(trimmed)) {
    toast.error(`${label} 需要填写整数`)
    return null
  }
  return Number(trimmed)
}

function parseThreshold(value: string, label: string): number | null {
  const trimmed = value.trim()
  if (trimmed === '') return 0
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed) || parsed < 0) {
    toast.error(`${label} 需要填写非负数字`)
    return null
  }
  return parsed
}

export function BenchmarkCreateDialog(props: {
  channels: Channel[]
  onCreated: (id: number) => void
  onClose: () => void
}) {
  const [form, setForm] = useState<FormState>(initialForm)
  const [saving, setSaving] = useState(false)

  const update = (patch: Partial<FormState>) => setForm((prev) => ({ ...prev, ...patch }))

  const channelModels = useMemo(() => {
    const channel = props.channels.find((c) => String(c.id) === form.channel_id)
    if (!channel) return [] as string[]
    return String(channel.models ?? '')
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean)
  }, [props.channels, form.channel_id])

  const handleChannelChange = (value: string) => {
    const channel = props.channels.find((c) => String(c.id) === value)
    const models = String(channel?.models ?? '')
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean)
    update({ channel_id: value, model_name: models[0] ?? '' })
  }

  const handleSubmit = async () => {
    if (!form.channel_id) {
      toast.error('请选择渠道')
      return
    }
    if (!form.model_name) {
      toast.error('请选择该渠道上的模型')
      return
    }
    const promptTokens = parseRequiredInt(form.prompt_tokens, '输入 token 长度')
    const outputTokens = parseRequiredInt(form.output_tokens, '输出 token 上限')
    const lowerBound = parseRequiredInt(form.lower_bound, '并发下限')
    const upperBound = parseRequiredInt(form.upper_bound, '并发上限')
    const maxPoints = parseRequiredInt(form.max_points, '最大测试点数')
    const pointSeconds = parseRequiredInt(form.point_seconds, '每点时长')
    const minRequests = parseRequiredInt(form.min_requests, '每点最少请求数')
    const maxTotalSeconds = parseRequiredInt(form.max_total_seconds, '总时长预算')
    if (
      promptTokens === null ||
      outputTokens === null ||
      lowerBound === null ||
      upperBound === null ||
      maxPoints === null ||
      pointSeconds === null ||
      minRequests === null ||
      maxTotalSeconds === null
    ) {
      return
    }
    const sloTtftAvg = parseThreshold(form.slo_ttft_avg_ms, 'TTFT 平均阈值')
    const sloTtftP95 = parseThreshold(form.slo_ttft_p95_ms, 'TTFT P95 阈值')
    const sloTpotAvg = parseThreshold(form.slo_tpot_avg_ms, 'TPOT 平均阈值')
    const sloTpotP95 = parseThreshold(form.slo_tpot_p95_ms, 'TPOT P95 阈值')
    if (sloTtftAvg === null || sloTtftP95 === null || sloTpotAvg === null || sloTpotP95 === null) {
      return
    }
    const isSLOMode = form.mode === 'slo'
    if (isSLOMode && sloTtftAvg + sloTtftP95 + sloTpotAvg + sloTpotP95 <= 0) {
      toast.error('满足 SLO 模式至少填写一个延迟阈值')
      return
    }
    setSaving(true)
    try {
      const res = await createBenchmark({
        name: form.name.trim(),
        channel_id: Number(form.channel_id),
        model_name: form.model_name,
        prompt_tokens: promptTokens,
        output_tokens: outputTokens,
        slo_ttft_avg_ms: isSLOMode ? sloTtftAvg : 0,
        slo_ttft_p95_ms: isSLOMode ? sloTtftP95 : 0,
        slo_tpot_avg_ms: isSLOMode ? sloTpotAvg : 0,
        slo_tpot_p95_ms: isSLOMode ? sloTpotP95 : 0,
        lower_bound: lowerBound,
        upper_bound: upperBound,
        max_points: maxPoints,
        point_seconds: pointSeconds,
        min_requests: minRequests,
        max_total_seconds: maxTotalSeconds,
      })
      if (!res.success || !res.data) {
        toast.error(res.message ?? '创建失败')
        return
      }
      toast.success('压测已启动')
      props.onCreated(res.data.id)
    } catch {
      toast.error('创建失败')
    } finally {
      setSaving(false)
    }
  }

  const inputClass = 'mt-1 h-9'

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className='max-h-[92vh] w-[92vw] overflow-y-auto sm:max-w-3xl'>
        <DialogHeader>
          <DialogTitle className='text-base'>新建性能压测</DialogTitle>
        </DialogHeader>

        <div className='space-y-4 text-sm'>
          <p className='text-muted-foreground text-xs leading-relaxed'>
            绕过网关路由，直接请求所选渠道的上游 <code>/v1/chat/completions</code>，
            自动调节并发寻找峰值吞吐或满足延迟 SLO 的最大并发。压测请求会以「性能测试」密钥记入日志和用量。
          </p>

          <div className='grid gap-3 sm:grid-cols-2'>
            <div>
              <Label>渠道</Label>
              <select
                className='border-input bg-background mt-1 h-9 w-full rounded-md border px-2 text-sm'
                value={form.channel_id}
                onChange={(e) => handleChannelChange(e.target.value)}
              >
                <option value=''>选择渠道</option>
                {props.channels.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label>模型</Label>
              {channelModels.length > 0 ? (
                <select
                  className='border-input bg-background mt-1 h-9 w-full rounded-md border px-2 text-sm'
                  value={form.model_name}
                  onChange={(e) => update({ model_name: e.target.value })}
                >
                  <option value=''>选择模型</option>
                  {channelModels.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              ) : (
                <Input
                  className={inputClass}
                  value={form.model_name}
                  placeholder='先选择渠道'
                  disabled
                />
              )}
            </div>
          </div>

          <div className='grid gap-3 sm:grid-cols-2'>
            <div>
              <Label>输入 token 长度</Label>
              <Input
                className={inputClass}
                inputMode='numeric'
                value={form.prompt_tokens}
                onChange={(e) => update({ prompt_tokens: e.target.value })}
              />
            </div>
            <div>
              <Label>输出 token 上限</Label>
              <Input
                className={inputClass}
                inputMode='numeric'
                value={form.output_tokens}
                onChange={(e) => update({ output_tokens: e.target.value })}
              />
            </div>
          </div>

          <div>
            <Label>优化目标</Label>
            <div className='mt-1 flex gap-2'>
              <Button
                type='button'
                size='sm'
                variant={form.mode === 'throughput' ? 'default' : 'outline'}
                onClick={() => update({ mode: 'throughput' })}
              >
                峰值吞吐
              </Button>
              <Button
                type='button'
                size='sm'
                variant={form.mode === 'slo' ? 'default' : 'outline'}
                onClick={() => update({ mode: 'slo' })}
              >
                满足 SLO 的最大并发
              </Button>
            </div>
            {form.mode === 'slo' && (
              <div className='mt-3 grid gap-3 sm:grid-cols-4'>
                <div>
                  <Label className='text-[11px]'>TTFT 平均 ≤ (ms)</Label>
                  <Input
                    className={inputClass}
                    inputMode='decimal'
                    placeholder='不限制'
                    value={form.slo_ttft_avg_ms}
                    onChange={(e) => update({ slo_ttft_avg_ms: e.target.value })}
                  />
                </div>
                <div>
                  <Label className='text-[11px]'>TTFT P95 ≤ (ms)</Label>
                  <Input
                    className={inputClass}
                    inputMode='decimal'
                    placeholder='不限制'
                    value={form.slo_ttft_p95_ms}
                    onChange={(e) => update({ slo_ttft_p95_ms: e.target.value })}
                  />
                </div>
                <div>
                  <Label className='text-[11px]'>TPOT 平均 ≤ (ms)</Label>
                  <Input
                    className={inputClass}
                    inputMode='decimal'
                    placeholder='不限制'
                    value={form.slo_tpot_avg_ms}
                    onChange={(e) => update({ slo_tpot_avg_ms: e.target.value })}
                  />
                </div>
                <div>
                  <Label className='text-[11px]'>TPOT P95 ≤ (ms)</Label>
                  <Input
                    className={inputClass}
                    inputMode='decimal'
                    placeholder='不限制'
                    value={form.slo_tpot_p95_ms}
                    onChange={(e) => update({ slo_tpot_p95_ms: e.target.value })}
                  />
                </div>
              </div>
            )}
          </div>

          <div className='grid gap-3 sm:grid-cols-3'>
            <div>
              <Label className='text-[11px]'>并发下限</Label>
              <Input
                className={inputClass}
                inputMode='numeric'
                value={form.lower_bound}
                onChange={(e) => update({ lower_bound: e.target.value })}
              />
            </div>
            <div>
              <Label className='text-[11px]'>并发上限</Label>
              <Input
                className={inputClass}
                inputMode='numeric'
                value={form.upper_bound}
                onChange={(e) => update({ upper_bound: e.target.value })}
              />
            </div>
            <div>
              <Label className='text-[11px]'>最多测点数</Label>
              <Input
                className={inputClass}
                inputMode='numeric'
                value={form.max_points}
                onChange={(e) => update({ max_points: e.target.value })}
              />
            </div>
            <div>
              <Label className='text-[11px]'>每点时长 (秒)</Label>
              <Input
                className={inputClass}
                inputMode='numeric'
                value={form.point_seconds}
                onChange={(e) => update({ point_seconds: e.target.value })}
              />
            </div>
            <div>
              <Label className='text-[11px]'>每点最少请求数</Label>
              <Input
                className={inputClass}
                inputMode='numeric'
                value={form.min_requests}
                onChange={(e) => update({ min_requests: e.target.value })}
              />
            </div>
            <div>
              <Label className='text-[11px]'>总时长预算 (秒)</Label>
              <Input
                className={inputClass}
                inputMode='numeric'
                value={form.max_total_seconds}
                onChange={(e) => update({ max_total_seconds: e.target.value })}
              />
            </div>
          </div>

          <div>
            <Label className='text-[11px]'>任务名称（可选）</Label>
            <Input
              className={inputClass}
              placeholder='留空自动生成'
              value={form.name}
              onChange={(e) => update({ name: e.target.value })}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant='outline' onClick={props.onClose} disabled={saving}>
            取消
          </Button>
          <Button onClick={handleSubmit} disabled={saving}>
            {saving && <Loader2 className='mr-1 size-4 animate-spin' />}
            开始压测
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
