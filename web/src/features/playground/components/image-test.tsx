import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, Eye, ImagePlus, Loader2, RefreshCw, Trash2, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { api } from '@/lib/api'

import { getUserModelsByGroup } from '../api'

/**
 * 生图测试。布局参照 spark-grid 的 AIGC 工作台：左侧控制栏（比例 / 模型 / 参数 /
 * 风格化），右侧提示词与结果。模型来自「渠道」里已配置的模型，生成消耗当前登录
 * 用户的额度，页面里不需要 API 地址和 Key。
 */

const RATIOS = ['1:1', '4:3', '3:4', '16:9', '9:16'] as const
const QUALITIES = [
  { value: 512, label: '标清' },
  { value: 1024, label: '高清' },
  { value: 1328, label: '超清' },
  { value: 1536, label: '极清' },
  { value: 2048, label: '原画' },
] as const
const GUIDANCES = [
  { value: 1, label: '低' },
  { value: 3, label: '中' },
  { value: 5, label: '高' },
  { value: 7, label: '强烈' },
] as const
const SUGGESTIONS = ['鸟瞰香港', '年迈的老人', '中世纪古堡', '可爱的小猫', '蓝色动漫女孩', '吃西瓜小女孩']
const STORAGE_KEY = 'spark-token:image-test'

type Settings = {
  ratio: string
  quality: number
  count: number
  steps: string
  seed: string
  guidance: number
  model: string
}

const DEFAULT_SETTINGS: Settings = {
  ratio: '1:1',
  quality: 1024,
  count: 1,
  steps: '',
  seed: '',
  guidance: 3,
  model: '',
}

/** Long edge follows 画质; the short edge keeps the ratio and stays a multiple of 8. */
function sizeFor(ratio: string, quality: number): string {
  const [rw, rh] = ratio.split(':').map((v) => Math.max(1, Number(v) || 1))
  const longEdge = Math.min(2048, Math.max(256, quality))
  let width: number
  let height: number
  if (rw >= rh) {
    width = longEdge
    height = Math.round((longEdge * rh) / rw / 8) * 8
  } else {
    height = longEdge
    width = Math.round((longEdge * rw) / rh / 8) * 8
  }
  return `${Math.max(256, width)}x${Math.max(256, height)}`
}

/** The model list also holds chat models, so image-ish names sort first. */
const IMAGE_HINT = /(image|dall|flux|stable|sd[-_]|sd[x3]|wanx|seedream|imagen|kolors)/i

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_SETTINGS
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<Settings>) }
  } catch {
    return DEFAULT_SETTINGS
  }
}

type TaskFile = { index: number; mime: string; name?: string; url?: string }

type TaskRow = {
  id: number
  model: string
  prompt: string
  negative_prompt: string
  size: string
  count: number
  duration_ms: number
  status: string
  created_at: number
  files: string
}

/** The row stores its file list as JSON text. */
function parseFiles(raw: string): TaskFile[] {
  try {
    const parsed = JSON.parse(raw || '[]') as TaskFile[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

/** Stored files are behind auth, and an <img> tag cannot send the token, so the
 * picture is fetched as a blob and handed to the page as an object URL. */
async function fetchTaskFile(taskId: number, file: TaskFile): Promise<string> {
  if (!file.name) return file.url ?? ''
  const res = await api.get<Blob>(
    `/api/model-test/image/tasks/${taskId}/files/${file.index}`,
    { responseType: 'blob' }
  )
  return URL.createObjectURL(res.data)
}

function formatTime(unix: number): string {
  const date = new Date(unix * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function ImageTest() {
  const { t } = useTranslation()
  const [settings, setSettings] = useState<Settings>(loadSettings)
  const [prompt, setPrompt] = useState('')
  const [negative, setNegative] = useState('')
  const [models, setModels] = useState<string[]>([])
  const [modelGroups, setModelGroups] = useState<Record<string, string[]>>({})
  const [busy, setBusy] = useState(false)
  const [elapsed, setElapsed] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [images, setImages] = useState<string[]>([])
  const [tasks, setTasks] = useState<TaskRow[]>([])
  const [thumbs, setThumbs] = useState<Record<number, string>>({})
  const [mode, setMode] = useState<'generate' | 'edit'>('generate')
  // Set while the result area shows a saved task, so it can be closed back to
  // the live view.
  const [previewTask, setPreviewTask] = useState<TaskRow | null>(null)
  // 刚生成的结果也会落一条任务记录，删图时要连同它一起删
  const [currentTaskId, setCurrentTaskId] = useState<number | null>(null)
  // 图片编辑 is one upload session: up to four reference pictures, pasted or picked.
  const [references, setReferences] = useState<Array<{ name: string; dataUrl: string; mime: string }>>([])
  const fileInput = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  }, [settings])

  // Models come from all groups available to the console user.
  useEffect(() => {
    let cancelled = false
    getUserModelsByGroup()
      .then((byGroup) => {
        if (cancelled) return
        const union = [...new Set(Object.values(byGroup).flat())].sort((a, b) => {
          const ai = IMAGE_HINT.test(a) ? 0 : 1
          const bi = IMAGE_HINT.test(b) ? 0 : 1
          return ai - bi || a.localeCompare(b)
        })
        setModels(union)
        setModelGroups(byGroup)
        setSettings((prev) =>
          prev.model || union.length === 0 ? prev : { ...prev, model: union[0] }
        )
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const groupForModel = useCallback(
    (name: string) => {
      for (const [group, groupModels] of Object.entries(modelGroups)) {
        if (groupModels.includes(name)) return group
      }
      return 'default'
    },
    [modelGroups]
  )

  const loadTasks = useCallback(async (): Promise<TaskRow[]> => {
    try {
      const res = await api.get<{ success: boolean; data?: TaskRow[] }>(
        '/api/model-test/image/tasks'
      )
      if (!res.data.success) return []
      const rows = res.data.data ?? []
      setTasks(rows)
      for (const row of rows.slice(0, 20)) {
        const file = parseFiles(row.files)[0]
        if (!file) continue
        fetchTaskFile(row.id, file)
          .then((url) => setThumbs((prev) => (prev[row.id] ? prev : { ...prev, [row.id]: url })))
          .catch(() => undefined)
      }
      return rows
    } catch {
      // History is a convenience; a failure here must not block generating.
      return []
    }
  }, [])

  useEffect(() => {
    void loadTasks()
  }, [loadTasks])

  const addReferences = useCallback((files: FileList | File[]) => {
    const accepted = ['image/png', 'image/jpeg', 'image/webp']
    for (const file of Array.from(files)) {
      if (!accepted.includes(file.type)) continue
      if (file.size > 8 * 1024 * 1024) continue
      const reader = new FileReader()
      reader.onload = () => {
        const dataUrl = String(reader.result ?? '')
        if (!dataUrl) return
        setReferences((prev) =>
          prev.length >= 4 ? prev : [...prev, { name: file.name, dataUrl, mime: file.type }]
        )
      }
      reader.readAsDataURL(file)
    }
  }, [])

  // Ctrl+V pastes an image straight into the reference tray.
  useEffect(() => {
    if (mode !== 'edit') return
    const onPaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items
      if (!items) return
      const files: File[] = []
      for (const item of items) {
        if (item.kind === 'file') {
          const file = item.getAsFile()
          if (file) files.push(file)
        }
      }
      if (files.length > 0) {
        event.preventDefault()
        addReferences(files)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [addReferences, mode])

  const size = useMemo(
    () => sizeFor(settings.ratio, settings.quality),
    [settings.ratio, settings.quality]
  )

  const generate = useCallback(async () => {
    if (busy || !prompt.trim()) return
    setBusy(true)
    setError(null)
    setPreviewTask(null)
    setImages([])
    setCurrentTaskId(null)
    setElapsed(null)
    const startedAt = Date.now()
    try {
      let res: {
        data: { data?: Array<{ b64_json?: string; url?: string }>; error?: { message?: string } }
      }
      if (mode === 'edit') {
        if (references.length === 0) {
          setError(t('Upload at least one reference image'))
          setBusy(false)
          return
        }
        const form = new FormData()
        const group = groupForModel(settings.model)
        if (settings.model) form.append('model', settings.model)
        form.append('group', group)
        form.append('prompt', prompt)
        form.append('size', size)
        form.append('n', String(settings.count))
        form.append('response_format', 'b64_json')
        for (const [index, reference] of references.entries()) {
          const blob = await (await fetch(reference.dataUrl)).blob()
          form.append('image', blob, reference.name || `reference-${index + 1}.png`)
        }
        // Let the browser set the multipart boundary; setting the header by
        // hand drops it and the server cannot parse the form.
        res = await api.post(
          `/pg/images/edits?group=${encodeURIComponent(group)}`,
          form
        )
      } else {
        const payload: Record<string, unknown> = {
          model: settings.model || undefined,
          group: groupForModel(settings.model),
          prompt,
          size,
          n: settings.count,
          response_format: 'b64_json',
        }
        if (negative.trim()) payload.negative_prompt = negative.trim()
        if (settings.steps.trim()) payload.steps = Number(settings.steps)
        if (settings.seed.trim()) payload.seed = Number(settings.seed)
        if (settings.guidance) payload.guidance_scale = settings.guidance
        res = await api.post('/pg/images/generations', payload)
      }

      const sources = (res.data.data ?? [])
        .map((item) =>
          item.b64_json ? `data:image/png;base64,${item.b64_json}` : (item.url ?? '')
        )
        .filter(Boolean)
      if (sources.length === 0) {
        setError(res.data.error?.message || t('The upstream returned no image'))
        return
      }
      setImages(sources)
      setElapsed(Date.now() - startedAt)
      const rows = await loadTasks()
      setCurrentTaskId(rows[0]?.id ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }, [busy, groupForModel, loadTasks, mode, negative, prompt, references, settings, size, t])

  const removeTask = useCallback(
    async (id: number) => {
      await api.delete(`/api/model-test/image/tasks/${id}`)
      setTasks((prev) => prev.filter((task) => task.id !== id))
    },
    []
  )

  /** 删除结果图：最后一张时连任务记录一起删掉，否则只从当前视图移除 */
  const removeResult = useCallback(
    async (index: number) => {
      const taskId = previewTask?.id ?? currentTaskId
      const isLast = images.length <= 1
      setImages((prev) => prev.filter((_, i) => i !== index))
      if (!isLast) return
      setPreviewTask(null)
      setCurrentTaskId(null)
      if (taskId) {
        await removeTask(taskId)
      }
    },
    [currentTaskId, images.length, previewTask, removeTask]
  )

  const closePreview = useCallback(() => {
    setPreviewTask(null)
    setCurrentTaskId(null)
    setImages([])
  }, [])

  const viewTask = useCallback(async (task: TaskRow) => {
    const files = parseFiles(task.files)
    const sources = await Promise.all(
      files.map((file) => fetchTaskFile(task.id, file).catch(() => ''))
    )
    setImages(sources.filter(Boolean))
    setPreviewTask(task)
    setPrompt(task.prompt)
    setNegative(task.negative_prompt)
    setSettings((prev) => ({ ...prev, model: task.model || prev.model }))
  }, [])

  return (
    <div className='grid min-h-0 flex-1 gap-4 overflow-auto p-4 lg:grid-cols-[300px_minmax(0,1fr)]'>
      <aside className='space-y-4'>
        <section className='space-y-2'>
          <div className='flex items-baseline justify-between'>
            <span className='text-sm font-medium'>{t('Aspect ratio')}</span>
            <span className='text-muted-foreground text-xs tabular-nums'>{size}</span>
          </div>
          <div className='grid grid-cols-5 gap-1.5'>
            {RATIOS.map((ratio) => {
              const [rw, rh] = ratio.split(':').map(Number)
              const active = settings.ratio === ratio
              const box = 20
              return (
                <button
                  key={ratio}
                  type='button'
                  onClick={() => setSettings((p) => ({ ...p, ratio }))}
                  className={`flex flex-col items-center gap-1 rounded-md border py-2 text-[11px] transition ${
                    active ? 'border-primary bg-primary/10' : 'hover:bg-muted/60'
                  }`}
                >
                  <span
                    className={`block rounded-[2px] border ${
                      active ? 'border-primary' : 'border-muted-foreground/50'
                    }`}
                    style={{
                      width: rw >= rh ? box : Math.round((box * rw) / rh),
                      height: rw >= rh ? Math.round((box * rh) / rw) : box,
                    }}
                  />
                  {ratio}
                </button>
              )
            })}
          </div>
        </section>

        <section className='space-y-2'>
          <span className='text-sm font-medium'>{t('Model')}</span>
          <select
            value={settings.model}
            onChange={(e) => setSettings((p) => ({ ...p, model: e.target.value }))}
            className='border-input bg-background h-9 w-full rounded-md border px-2 font-mono text-xs'
          >
            <option value=''>{t('Default model of the channel')}</option>
            {models.map((model) => (
              <option key={model} value={model}>
                {model}
              </option>
            ))}
          </select>
          <p className='text-muted-foreground text-xs'>
            {t('{{count}} models available from channels', { count: models.length })}
          </p>
        </section>

        <section className='space-y-2'>
          <span className='text-sm font-medium'>{t('Parameters')}</span>
          <div className='grid grid-cols-2 gap-2'>
            <div className='space-y-1'>
              <Label className='text-xs'>{t('Quality')}</Label>
              <select
                value={settings.quality}
                onChange={(e) =>
                  setSettings((p) => ({ ...p, quality: Number(e.target.value) }))
                }
                className='border-input bg-background h-8 w-full rounded-md border px-2 text-xs'
              >
                {QUALITIES.map((q) => (
                  <option key={q.value} value={q.value}>
                    {q.label} · {q.value}px
                  </option>
                ))}
              </select>
            </div>
            <div className='space-y-1'>
              <Label className='text-xs'>{t('Count')}</Label>
              <select
                value={settings.count}
                onChange={(e) =>
                  setSettings((p) => ({ ...p, count: Number(e.target.value) }))
                }
                className='border-input bg-background h-8 w-full rounded-md border px-2 text-xs'
              >
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
            <div className='space-y-1'>
              <Label className='text-xs'>{t('Steps')}</Label>
              <Input
                value={settings.steps}
                onChange={(e) => setSettings((p) => ({ ...p, steps: e.target.value }))}
                placeholder={t('Default')}
                inputMode='numeric'
                className='h-8 text-xs'
              />
            </div>
            <div className='space-y-1'>
              <Label className='text-xs'>{t('Seed')}</Label>
              <Input
                value={settings.seed}
                onChange={(e) => setSettings((p) => ({ ...p, seed: e.target.value }))}
                placeholder={t('Random')}
                inputMode='numeric'
                className='h-8 text-xs'
              />
            </div>
          </div>
        </section>

        <section className='space-y-2'>
          <div className='flex items-baseline justify-between'>
            <span className='text-sm font-medium'>{t('Style strength')}</span>
            <span className='text-muted-foreground text-xs'>GUIDANCE</span>
          </div>
          <div className='grid grid-cols-4 gap-1.5'>
            {GUIDANCES.map((g) => (
              <button
                key={g.value}
                type='button'
                onClick={() => setSettings((p) => ({ ...p, guidance: g.value }))}
                className={`rounded-md border py-1.5 text-xs transition ${
                  settings.guidance === g.value
                    ? 'border-primary bg-primary/10'
                    : 'hover:bg-muted/60'
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>
        </section>
      </aside>

      <section className='flex min-h-0 flex-col gap-3'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='bg-muted/60 inline-flex rounded-md p-0.5'>
            {([
              ['generate', t('Text to image')],
              ['edit', t('Image editing')],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type='button'
                onClick={() => setMode(value)}
                className={`rounded px-3 py-1 text-xs transition ${
                  mode === value ? 'bg-background shadow-sm' : 'text-muted-foreground'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <span className='text-muted-foreground text-xs'>
            {mode === 'edit'
              ? t('Upload 1–4 reference images and describe the edit')
              : t('Describe the picture to generate')}
          </span>
        </div>

        {mode === 'edit' && (
          <div className='space-y-2'>
            <input
              ref={fileInput}
              type='file'
              accept='image/png,image/jpeg,image/webp'
              multiple
              hidden
              onChange={(e) => {
                if (e.target.files) addReferences(e.target.files)
                e.target.value = ''
              }}
            />
            <button
              type='button'
              onClick={() => fileInput.current?.click()}
              className='hover:bg-muted/50 flex w-full flex-col items-center gap-1 rounded-lg border border-dashed p-4 text-xs'
            >
              <ImagePlus className='size-5 opacity-60' />
              <span>{t('Add reference images')}</span>
              <span className='text-muted-foreground'>
                {t('PNG / JPG / WEBP · up to 4 · Ctrl+V to paste')}
              </span>
            </button>
            {references.length > 0 && (
              <div className='flex flex-wrap gap-2'>
                {references.map((reference, index) => (
                  <figure key={`${reference.name}-${index}`} className='relative'>
                    <img
                      src={reference.dataUrl}
                      alt={reference.name}
                      className='size-20 rounded-md border object-cover'
                    />
                    <button
                      type='button'
                      onClick={() =>
                        setReferences((prev) => prev.filter((_, i) => i !== index))
                      }
                      className='bg-background/90 absolute -top-1.5 -right-1.5 rounded-full border p-0.5'
                      title={t('Remove')}
                    >
                      <X className='size-3' />
                    </button>
                  </figure>
                ))}
              </div>
            )}
          </div>
        )}

        <div className='space-y-1.5'>
          <div className='flex items-baseline justify-between'>
            <span className='text-sm font-medium'>
              {mode === 'edit' ? t('Edit instruction') : t('Prompt')}
            </span>
            <span className='text-muted-foreground text-xs'>PROMPT</span>
          </div>
          <Textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={4}
            maxLength={4000}
            placeholder={t('e.g. a futuristic city at night, cinematic lighting')}
          />
          <div className='flex flex-wrap gap-1.5'>
            {SUGGESTIONS.map((idea) => (
              <button
                key={idea}
                type='button'
                onClick={() => setPrompt(idea)}
                className='bg-muted/60 hover:bg-muted rounded-full px-2.5 py-1 text-xs'
              >
                {idea}
              </button>
            ))}
          </div>
        </div>

        <div className='space-y-1.5'>
          <div className='flex items-baseline justify-between'>
            <span className='text-sm font-medium'>{t('Negative prompt')}</span>
            <span className='text-muted-foreground text-xs'>{t('Optional')}</span>
          </div>
          <Textarea
            value={negative}
            onChange={(e) => setNegative(e.target.value)}
            rows={2}
            maxLength={4000}
            placeholder={t('e.g. text, watermark, low quality')}
          />
        </div>

        <div className='flex flex-wrap items-center gap-3'>
          <Button
            className='gap-2'
            disabled={busy || !prompt.trim()}
            onClick={() => void generate()}
          >
            {busy ? (
              <Loader2 className='size-4 animate-spin' />
            ) : (
              <ImagePlus className='size-4' />
            )}
            {busy
              ? t('Generating…')
              : mode === 'edit'
                ? t('Apply edit')
                : t('Create task')}
          </Button>
          <span className='text-muted-foreground text-xs tabular-nums'>
            {size} · {settings.count} {t('images')} ·{' '}
            {settings.model || t('default model')}
          </span>
          {elapsed != null && (
            <span className='text-muted-foreground text-xs tabular-nums'>
              {t('Took {{seconds}}s', { seconds: (elapsed / 1000).toFixed(2) })}
            </span>
          )}
          {images.length > 0 && (
            <Button
              size='sm'
              variant='ghost'
              className='gap-1'
              onClick={() => void generate()}
              disabled={busy}
            >
              <RefreshCw className='size-3.5' />
              {t('Regenerate')}
            </Button>
          )}
          {previewTask && (
            <Button
              size='sm'
              variant='ghost'
              className='gap-1'
              onClick={closePreview}
            >
              <X className='size-3.5' />
              {t('Close preview')}
            </Button>
          )}
        </div>

        {error && <p className='text-destructive text-sm break-words'>{error}</p>}

        <div
          className='min-h-0 flex-1 rounded-lg border p-3'
          onClick={(event) => {
            // 点空白处关掉当前结果：历史预览回生成态，刚生成的图也直接清空
            if ((event.target as HTMLElement).closest('figure, button, a, input, label')) return
            if (previewTask || images.length > 0) closePreview()
          }}
        >
          {previewTask && (
            <div className='bg-muted/40 mb-2 flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs'>
              <span className='text-muted-foreground truncate'>
                {t('Viewing history task')} · {formatTime(previewTask.created_at)} ·{' '}
                {previewTask.model || t('default model')}
              </span>
              <button
                type='button'
                onClick={() => {
                  setPreviewTask(null)
                  setImages([])
                }}
                className='hover:bg-background inline-flex items-center gap-1 rounded px-1.5 py-0.5'
                title={t('Close preview')}
              >
                <X className='size-3.5' />
                {t('Close')}
              </button>
            </div>
          )}
          {images.length === 0 ? (
            <div className='text-muted-foreground flex h-full min-h-64 flex-col items-center justify-center gap-2 text-sm'>
              <ImagePlus className='size-8 opacity-40' />
              {busy ? t('Generating…') : t('Generated images will appear here')}
            </div>
          ) : (
            <div className='grid gap-3 sm:grid-cols-2'>
              {images.map((src, index) => (
                <figure
                  key={`${index}-${src.length}`}
                  className='group relative overflow-hidden rounded-lg border'
                >
                  <img
                    src={src}
                    alt={`generated-${index}`}
                    className='w-full object-contain'
                  />
                  <div className='absolute top-2 right-2 flex gap-1 opacity-0 transition group-hover:opacity-100'>
                    <a
                      href={src}
                      download={`image-${index + 1}.png`}
                      className='bg-background/90 rounded-md border p-1.5'
                      title={t('Download')}
                    >
                      <Download className='size-4' />
                    </a>
                    <button
                      type='button'
                      onClick={() => void removeResult(index)}
                      className='bg-background/90 text-destructive rounded-md border p-1.5'
                      title={t('Delete')}
                    >
                      <Trash2 className='size-4' />
                    </button>
                  </div>
                </figure>
              ))}
            </div>
          )}
        </div>

        <div className='space-y-2'>
          <div className='flex items-baseline justify-between'>
            <span className='text-sm font-medium'>{t('History')}</span>
            <span className='text-muted-foreground text-xs'>
              {tasks.length} {t('tasks')}
            </span>
          </div>
          {tasks.length === 0 ? (
            <p className='text-muted-foreground rounded-lg border border-dashed p-4 text-center text-xs'>
              {t('No tasks yet')}
            </p>
          ) : (
            <ul className='space-y-2'>
              {tasks.map((task) => {
                const cover = thumbs[task.id] ?? ''
                return (
                  <li
                    key={task.id}
                    className='flex items-center gap-3 rounded-lg border p-2'
                  >
                    {cover ? (
                      <img
                        src={cover}
                        alt={`task-${task.id}`}
                        className='size-16 shrink-0 rounded-md border object-cover'
                      />
                    ) : (
                      <div className='bg-muted size-16 shrink-0 rounded-md' />
                    )}
                    <div className='min-w-0 flex-1'>
                      <p className='truncate text-xs font-medium'>{task.prompt}</p>
                      <p className='text-muted-foreground truncate text-[11px] tabular-nums'>
                        {formatTime(task.created_at)} · {task.size} · {task.count}{' '}
                        {t('images')} · {(task.duration_ms / 1000).toFixed(2)}s ·{' '}
                        {task.model || t('default model')}
                      </p>
                    </div>
                    <div className='flex shrink-0 items-center gap-1'>
                      <Button
                        size='sm'
                        variant='ghost'
                        className='h-7 gap-1 px-2 text-xs'
                        onClick={() => viewTask(task)}
                      >
                        <Eye className='size-3.5' />
                        {t('View')}
                      </Button>
                      {cover && (
                        <a
                          href={cover}
                          download={`image-task-${task.id}.png`}
                          className='hover:bg-muted inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs'
                        >
                          <Download className='size-3.5' />
                          {t('Download')}
                        </a>
                      )}
                      <Button
                        size='sm'
                        variant='ghost'
                        className='text-destructive h-7 gap-1 px-2 text-xs'
                        onClick={() => void removeTask(task.id)}
                      >
                        <Trash2 className='size-3.5' />
                        {t('Delete')}
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </section>
    </div>
  )
}
