/*
Copyright (C) 2023-2026 QuantumNous
*/
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { copyToClipboard } from '@/lib/copy-to-clipboard'
import {
  buildCurlSnippet,
  CONNECTION_PROTOCOLS,
  type ConnectionProtocol,
} from '@/lib/channel-connection-info'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  tokenKey: string
  models: string[]
  serverAddress: string
}

/** 复制连接信息：选择模型 ID 与协议后生成可直接执行的 curl */
export function CopyConnectionDialog(props: Props) {
  const { t } = useTranslation()
  const [model, setModel] = useState('')
  const [protocol, setProtocol] = useState<ConnectionProtocol>('chat_completions')

  useEffect(() => {
    if (!props.open) return
    setModel(props.models[0] ?? '')
    setProtocol('chat_completions')
  }, [props.open, props.models])

  const snippet = useMemo(
    () => buildCurlSnippet(props.tokenKey, props.serverAddress, model, protocol),
    [props.tokenKey, props.serverAddress, model, protocol]
  )

  const handleCopy = async () => {
    if (!model.trim()) {
      toast.error(t('请输入模型 ID'))
      return
    }
    const ok = await copyToClipboard(snippet)
    if (ok) toast.success(t('Copied'))
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Copy Connection Info')}
      contentClassName='sm:max-w-2xl'
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <>
          <Button variant='outline' onClick={() => props.onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button onClick={() => void handleCopy()}>{t('复制 curl')}</Button>
        </>
      }
    >
      <div className='space-y-4'>
        <div className='space-y-2'>
          <Label htmlFor='copy-connection-model'>{t('Model ID')}</Label>
          <Input
            id='copy-connection-model'
            list='copy-connection-models'
            value={model}
            onChange={(event) => setModel(event.target.value)}
            placeholder={t('输入模型 ID')}
            autoComplete='off'
          />
          <datalist id='copy-connection-models'>
            {props.models.map((item) => (
              <option key={item} value={item} />
            ))}
          </datalist>
          {props.models.length > 0 && (
            <p className='text-muted-foreground text-xs'>
              {t('可用模型')}: {props.models.join(', ')}
            </p>
          )}
        </div>

        <div className='space-y-2'>
          <Label>{t('接口协议')}</Label>
          <RadioGroup
            value={protocol}
            onValueChange={(value) => setProtocol(value as ConnectionProtocol)}
            className='grid gap-2'
          >
            {CONNECTION_PROTOCOLS.map((item) => (
              <div key={item.value} className='flex items-center gap-2'>
                <RadioGroupItem value={item.value} id={`copy-protocol-${item.value}`} />
                <Label
                  htmlFor={`copy-protocol-${item.value}`}
                  className='flex cursor-pointer items-center gap-2 font-normal'
                >
                  <span>{item.label}</span>
                  <code className='text-muted-foreground text-xs'>{item.path}</code>
                </Label>
              </div>
            ))}
          </RadioGroup>
        </div>

        <div className='space-y-1.5'>
          <Label>{t('curl 命令')}</Label>
          <pre className='bg-muted/50 max-h-72 overflow-auto rounded-md border p-3 text-xs leading-relaxed whitespace-pre-wrap break-all select-all'>
            {snippet}
          </pre>
        </div>
      </div>
    </Dialog>
  )
}
