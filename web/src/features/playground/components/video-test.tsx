import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Clapperboard, Download, Loader2, Maximize2, Minimize2, Play, RefreshCw, Trash2, X } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

const STORAGE_KEY = 'spark-token:video-test'

type StoredSettings = {
  model: string
  duration: number
  resolution: string
  aspectRatio: string
}

const DEFAULT_SETTINGS: StoredSettings = {
  model: '',
  duration: 6,
  resolution: '768P',
  aspectRatio: '16:9',
}

const POLL_MS = 5000
const MAX_POLLS = 900 // 75 minutes for slow local video models
const DURATIONS = [4, 5, 6, 8, 10]
const RESOLUTIONS = ['320P', '384P', '480P', '576P', '768P', '1080P']
const ASPECT_RATIOS = ['16:9', '9:16', '1:1', '4:3']

type VideoMode = 'text' | 'image' | 'reference'

function readFileAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

type TaskRow = {
  id: number
  model: string
  prompt: string
  duration: number
  resolution: string
  task_id: string
  status: string
  video_url: string
  error: string
  created_at: number
}

function loadSettings(): StoredSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_SETTINGS
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<StoredSettings>) }
  } catch {
    return DEFAULT_SETTINGS
  }
}

function formatTime(seconds: number): string {
  const date = new Date(seconds * 1000)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** Models that look like video generators sort first in the picker. */
function statusLabel(status: string): string {
  switch (status) {
    case 'Queueing':
      return '排队中'
    case 'Processing':
      return '生成中'
    case 'Success':
      return '已完成'
    case 'Fail':
    case 'Failed':
      return '失败'
  }
  return status || '等待中'
}

function resolutionSize(resolution: string, aspectRatio: string): string {
  const shortMap: Record<string, number> = {
    '320P': 320,
    '384P': 384,
    '480P': 480,
    '576P': 576,
    '768P': 768,
    '1080P': 1088,
  }
  const shortEdge = shortMap[resolution]
  if (!shortEdge) return ''
  const parts = aspectRatio.split(':').map(Number)
  const ratio = parts.length === 2 && parts[0] > 0 && parts[1] > 0 ? parts[0] / parts[1] : 16 / 9
  const align = (v: number) => Math.max(32, Math.floor(v / 32) * 32)
  if (ratio >= 1) return `${align(shortEdge * ratio)}x${shortEdge}`
  return `${shortEdge}x${align(shortEdge / ratio)}`
}

function videoFirst(models: string[]): string[] {
  const isVideo = (name: string) =>
    /video|hailuo|minimax|wan|kling|sora|veo/i.test(name)
  return [...models].sort((a, b) => {
    const left = isVideo(a) ? 0 : 1
    const right = isVideo(b) ? 0 : 1
    return left === right ? a.localeCompare(b) : left - right
  })
}

/** 生视频测试：模型取自渠道，提交 MiniMax 风格任务并轮询，带历史任务。 */
export function VideoTest() {
  const { t } = useTranslation()
  const [settings, setSettings] = useState<StoredSettings>(loadSettings)
  const [prompt, setPrompt] = useState('')
  const [mode, setMode] = useState<VideoMode>('text')
  const [firstFrame, setFirstFrame] = useState('')
  const [referenceImages, setReferenceImages] = useState<string[]>([])
  const [models, setModels] = useState<string[]>([])
  const [status, setStatus] = useState('')
  const [videoUrl, setVideoUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [tasks, setTasks] = useState<TaskRow[]>([])
  const [previewTask, setPreviewTask] = useState<TaskRow | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const accessToken = useAuthStore((s) => s.auth.accessToken)
  const mediaUrl = useCallback((url: string) => {
    if (!url || !url.startsWith('/api/') || !accessToken) return url
    return `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(accessToken)}`
  }, [accessToken])
  const polls = useRef(0)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  const toggleFullscreen = () => {
    const video = videoRef.current
    if (!video) return
    if (document.fullscreenElement) {
      void document.exitFullscreen()
      return
    }
    type IOSVideo = HTMLVideoElement & {
      webkitEnterFullscreen?: () => void
      webkitSupportsFullscreen?: boolean
    }
    const iosVideo = video as IOSVideo
    if (video.requestFullscreen) {
      video.requestFullscreen().catch(() => {
        if (iosVideo.webkitEnterFullscreen) iosVideo.webkitEnterFullscreen()
      })
    } else if (iosVideo.webkitEnterFullscreen) {
      iosVideo.webkitEnterFullscreen()
    }
  }

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  }, [settings])

  const stopPolling = useCallback(() => {
    if (timer.current != null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
  }, [])

  useEffect(() => stopPolling, [stopPolling])

  useEffect(() => {
    void api
      .get<{ success: boolean; data?: string[] }>('/api/user/models', {
        skipErrorToast: true,
      } as never)
      .then((res) => {
        const list = videoFirst(res.data.data ?? [])
        setModels(list)
        setSettings((prev) => (prev.model ? prev : { ...prev, model: list[0] ?? '' }))
      })
      .catch(() => setModels([]))
  }, [])

  const loadTasks = useCallback(async () => {
    try {
      const res = await api.get<{ success: boolean; data?: TaskRow[] }>(
        '/api/model-test/video/tasks',
        { skipErrorToast: true } as never
      )
      setTasks(res.data.data ?? [])
    } catch {
      setTasks([])
    }
  }, [])

  useEffect(() => {
    void loadTasks()
    const id = window.setInterval(() => void loadTasks(), 15000)
    return () => window.clearInterval(id)
  }, [loadTasks])

  const poll = useCallback(
    async (taskId: string, recordId?: number) => {
      try {
        const res = await api.get<{
          success: boolean
          message?: string
          data?: { status?: string; download_url?: string }
        }>('/api/model-test/video/status', {
          params: { task_id: taskId, id: recordId ?? '' },
        })
        if (!res.data.success) {
          setError(res.data.message || t('Query failed'))
          setBusy(false)
          void loadTasks()
          return
        }
        const next = res.data.data?.status ?? ''
        setStatus(next)
        if (res.data.data?.download_url) {
          setVideoUrl(mediaUrl(res.data.data.download_url))
          setBusy(false)
          void loadTasks()
          return
        }
        if (next === 'Fail' || next === 'Failed') {
          setError(t('The upstream reported a failure for this task'))
          setBusy(false)
          void loadTasks()
          return
        }
        polls.current += 1
        if (polls.current >= MAX_POLLS) {
          setError(t('Timed out waiting for the video'))
          setBusy(false)
          void loadTasks()
          return
        }
        timer.current = window.setTimeout(() => void poll(taskId, recordId), POLL_MS)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
        setBusy(false)
      }
    },
    [loadTasks, t]
  )

  const pickFirstFrame = async (file: File | undefined) => {
    if (!file) return
    if (file.size > 8 * 1024 * 1024) {
      setError('图片不能超过 8MB')
      return
    }
    try {
      setFirstFrame(await readFileAsDataURL(file))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const pickReferenceImages = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    const picked = Array.from(files).slice(0, 8)
    for (const file of picked) {
      if (file.size > 8 * 1024 * 1024) {
        setError('单张图片不能超过 8MB')
        return
      }
    }
    try {
      setReferenceImages(await Promise.all(picked.map((f) => readFileAsDataURL(f))))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const submit = async () => {
    if (!prompt.trim() || busy) return
    if (!settings.model) {
      setError(t('Pick a model first'))
      return
    }
    if (mode === 'image' && !firstFrame) {
      setError('图生视频需要先上传首帧图片')
      return
    }
    if (mode === 'reference' && referenceImages.length === 0) {
      setError('参考图生视频需要至少上传一张参考图')
      return
    }
    stopPolling()
    setBusy(true)
    setError(null)
    setVideoUrl(null)
    setStatus('')
    setPreviewTask(null)
    polls.current = 0
    try {
      const res = await api.post<{
        success: boolean
        message?: string
        data?: { task_id: string; id: number }
      }>('/api/model-test/video/submit', {
        model: settings.model,
        prompt: prompt.trim(),
        duration: settings.duration,
        resolution: settings.resolution,
        aspect_ratio: settings.aspectRatio,
        mode,
        first_frame: mode === 'image' ? firstFrame : undefined,
        reference_images: mode === 'reference' ? referenceImages : undefined,
      })
      if (!res.data.success || !res.data.data?.task_id) {
        setError(res.data.message || t('Submit failed'))
        setBusy(false)
        return
      }
      setStatus('Processing')
      void loadTasks()
      void poll(res.data.data.task_id, res.data.data.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  const closePreview = () => {
    stopPolling()
    setPreviewTask(null)
    setVideoUrl(null)
    setStatus('')
    setBusy(false)
    setError(null)
  }

  const viewTask = (task: TaskRow) => {
    stopPolling()
    setError(null)
    setPreviewTask(task)
    setStatus(task.status)
    if (task.video_url) {
      setBusy(false)
      setVideoUrl(mediaUrl(task.video_url))
      return
    }
    setVideoUrl(null)
    setBusy(true)
    polls.current = 0
    void poll(task.task_id, task.id)
  }

  const removeTask = async (id: number) => {
    try {
      await api.delete(`/api/model-test/video/tasks/${id}`)
      if (previewTask?.id === id) closePreview()
      void loadTasks()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div className='flex min-h-0 w-full flex-1 flex-col gap-4 overflow-y-auto pb-6 lg:flex-row lg:overflow-visible'>
      <section className='flex w-full shrink-0 flex-col gap-3 lg:w-80'>
        <div className='space-y-1.5'>
          <div className='flex items-baseline justify-between'>
            <Label>{t('Model')}</Label>
            <span className='text-muted-foreground text-xs'>
              {t('{{count}} models available from channels', { count: models.length })}
            </span>
          </div>
          <select
            value={settings.model}
            onChange={(e) => setSettings((prev) => ({ ...prev, model: e.target.value }))}
            className='border-input bg-background h-9 w-full rounded-md border px-2 text-sm'
          >
            {models.length === 0 && <option value=''>{t('No video model in channels')}</option>}
            {models.map((model) => (
              <option key={model} value={model}>
                {model}
              </option>
            ))}
          </select>
        </div>

        <div className='space-y-1.5'>
          <Label>{t('Duration (s)')}</Label>
          <div className='flex flex-wrap gap-1'>
            {DURATIONS.map((value) => (
              <button
                key={value}
                type='button'
                onClick={() => setSettings((prev) => ({ ...prev, duration: value }))}
                className={`rounded-md border px-2.5 py-1 text-xs ${
                  settings.duration === value ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'
                }`}
              >
                {value}s
              </button>
            ))}
          </div>
        </div>

        <div className='space-y-1.5'>
          <Label>{t('Resolution')}</Label>
          <div className='flex flex-wrap gap-1'>
            {RESOLUTIONS.map((value) => (
              <button
                key={value}
                type='button'
                onClick={() => setSettings((prev) => ({ ...prev, resolution: value }))}
                className={`rounded-md border px-2.5 py-1 text-xs ${
                  settings.resolution === value ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'
                }`}
              >
                {value} <span className='opacity-70'>{resolutionSize(value, settings.aspectRatio)}</span>
              </button>
            ))}
          </div>
        </div>

        <div className='space-y-1.5'>
          <Label>画面比例</Label>
          <div className='flex flex-wrap gap-1'>
            {ASPECT_RATIOS.map((value) => (
              <button
                key={value}
                type='button'
                onClick={() => setSettings((prev) => ({ ...prev, aspectRatio: value }))}
                className={`rounded-md border px-2.5 py-1 text-xs ${
                  settings.aspectRatio === value ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'
                }`}
              >
                {value}
              </button>
            ))}
          </div>
        </div>

        <div className='space-y-1.5'>
          <Label>生成模式</Label>
          <div className='flex flex-wrap gap-1'>
            {([
              ['text', '文生视频'],
              ['image', '图生视频（首帧）'],
              ['reference', '参考图生视频'],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type='button'
                onClick={() => setMode(value)}
                className={`rounded-md border px-2.5 py-1 text-xs ${
                  mode === value ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {mode === 'image' && (
          <div className='space-y-1.5'>
            <Label>首帧图片</Label>
            <input
              type='file'
              accept='image/*'
              onChange={(e) => void pickFirstFrame(e.target.files?.[0])}
              className='text-xs'
            />
            {firstFrame && (
              <div className='flex items-center gap-2'>
                <img src={firstFrame} alt='first frame' className='h-16 w-24 rounded border object-cover' />
                <button type='button' className='text-muted-foreground text-xs underline' onClick={() => setFirstFrame('')}>
                  移除
                </button>
              </div>
            )}
          </div>
        )}

        {mode === 'reference' && (
          <div className='space-y-1.5'>
            <Label>参考图（可多选，最多 8 张）</Label>
            <input
              type='file'
              accept='image/*'
              multiple
              onChange={(e) => void pickReferenceImages(e.target.files)}
              className='text-xs'
            />
            {referenceImages.length > 0 && (
              <div className='flex flex-wrap gap-2'>
                {referenceImages.map((img, index) => (
                  <div key={index} className='relative'>
                    <img src={img} alt={`reference ${index + 1}`} className='h-16 w-24 rounded border object-cover' />
                    <button
                      type='button'
                      onClick={() => setReferenceImages((prev) => prev.filter((_, i) => i !== index))}
                      className='bg-background absolute -top-1.5 -right-1.5 rounded-full border p-0.5 text-[10px]'
                    >
                      <X className='size-3' />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <p className='text-muted-foreground text-xs'>
          {t('Uses the channel key; usage is recorded against your key')}
        </p>
      </section>

      <section className='flex min-h-0 flex-1 flex-col gap-3'>
        <div className='space-y-1.5'>
          <Label>{t('Prompt')}</Label>
          <Textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={t('Describe the shot you want')}
            className='min-h-24 resize-y'
          />
        </div>

        <div className='flex flex-wrap items-center gap-2'>
          <Button onClick={() => void submit()} disabled={busy}>
            {busy ? <Loader2 className='size-4 animate-spin' /> : <Clapperboard className='size-4' />}
            {busy ? t('Waiting for the upstream task…') : t('Generate video')}
          </Button>
          <span className='text-muted-foreground text-xs tabular-nums'>
            {settings.duration}s · {settings.resolution} · {settings.model || t('default model')}
          </span>
          {videoUrl && (
            <Button
              variant='ghost'
              size='sm'
              className='gap-1'
              onClick={() => void submit()}
              disabled={busy}
            >
              <RefreshCw className='size-3.5' />
              {t('Regenerate')}
            </Button>
          )}
          {previewTask && (
            <Button variant='ghost' size='sm' className='gap-1' onClick={closePreview}>
              <X className='size-3.5' />
              {t('Close preview')}
            </Button>
          )}
        </div>

        {error && <p className='text-destructive text-sm break-words'>{error}</p>}

        <div className='min-h-0 flex-1 rounded-lg border p-3'>
          {previewTask && (
            <div className='bg-muted/40 mb-2 flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs'>
              <span className='text-muted-foreground truncate'>
                {t('Viewing history task')} · {formatTime(previewTask.created_at)} ·{' '}
                {previewTask.model || t('default model')}
              </span>
              <button
                type='button'
                onClick={closePreview}
                className='hover:bg-background inline-flex items-center gap-1 rounded px-1.5 py-0.5'
                title={t('Close preview')}
              >
                <X className='size-3.5' />
                {t('Close')}
              </button>
            </div>
          )}
          {videoUrl ? (
            <div className='space-y-2'>
              <video
                ref={videoRef}
                src={videoUrl}
                controls
                playsInline
                preload='metadata'
                style={{ touchAction: 'pan-y' }}
                className='max-h-[70vh] w-full rounded-lg border bg-black object-contain'
              />
              <div className='flex flex-wrap items-center gap-3'>
                <a
                  href={videoUrl}
                  download={`video-task-${previewTask?.id ?? 'live'}.mp4`}
                  target='_blank'
                  rel='noreferrer'
                  className='inline-flex items-center gap-1 text-xs underline'
                >
                  <Download className='size-3.5' />
                  {t('Download video')}
                </a>
                <Button size='sm' variant='outline' className='h-7 gap-1 text-xs' onClick={toggleFullscreen}>
                  {isFullscreen ? <Minimize2 className='size-3.5' /> : <Maximize2 className='size-3.5' />}
                  {isFullscreen ? '退出全屏' : '全屏预览'}
                </Button>
              </div>
            </div>
          ) : (
            <div className='text-muted-foreground flex h-full min-h-64 flex-col items-center justify-center gap-2 text-sm'>
              <Clapperboard className='size-8 opacity-40' />
              {busy ? t('Waiting for the upstream task…') : t('The video will appear here')}
              {status && <Badge variant='secondary'>{statusLabel(status)}</Badge>}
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
              {tasks.map((task) => (
                <li key={task.id} className='flex items-center gap-3 rounded-lg border p-2'>
                  <div className='bg-muted flex size-16 shrink-0 items-center justify-center rounded-md'>
                    <Clapperboard className='size-5 opacity-50' />
                  </div>
                  <div className='min-w-0 flex-1'>
                    <p className='truncate text-xs font-medium'>{task.prompt}</p>
                    <p className='text-muted-foreground truncate text-[11px] tabular-nums'>
                      {formatTime(task.created_at)} · {task.duration}s · {task.resolution} ·{' '}
                      {task.model || t('default model')} · {statusLabel(task.status)}
                      {task.error ? ` · ${task.error}` : ''}
                    </p>
                  </div>
                  <div className='flex shrink-0 items-center gap-1'>
                    <Button
                      size='sm'
                      variant='ghost'
                      className='h-7 gap-1 px-2 text-xs'
                      onClick={() => viewTask(task)}
                    >
                      <Play className='size-3.5' />
                      {t('View')}
                    </Button>
                    {task.video_url && (
                      <a
                        href={mediaUrl(task.video_url)}
                        download={`video-task-${task.id}.mp4`}
                        target='_blank'
                        rel='noreferrer'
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
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  )
}
