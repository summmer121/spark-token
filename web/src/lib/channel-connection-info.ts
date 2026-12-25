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
export const CHANNEL_CONNECTION_INFO_TYPE = 'spark-token_channel_conn'

export type ChannelConnectionInfo = {
  key: string
  url: string
  /** 这个 key 允许调用的模型；空数组表示不限制 */
  models: string[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function encodeChannelConnectionInfo(
  key: string,
  url: string,
  models: string[] = []
): string {
  return JSON.stringify({
    _type: CHANNEL_CONNECTION_INFO_TYPE,
    key,
    url,
    models,
  })
}

export function parseChannelConnectionInfo(
  text: string | null | undefined
): ChannelConnectionInfo | null {
  if (!text || typeof text !== 'string') return null

  try {
    const parsed: unknown = JSON.parse(text.trim())
    if (
      isRecord(parsed) &&
      parsed._type === CHANNEL_CONNECTION_INFO_TYPE &&
      typeof parsed.key === 'string' &&
      typeof parsed.url === 'string'
    ) {
      const models = Array.isArray(parsed.models)
        ? parsed.models.filter((item): item is string => typeof item === 'string')
        : []
      return { key: parsed.key, url: parsed.url, models }
    }
  } catch {
    /* not valid connection info JSON */
  }

  return null
}

export type ConnectionProtocol = 'chat_completions' | 'responses' | 'messages'

export const CONNECTION_PROTOCOLS: Array<{
  value: ConnectionProtocol
  label: string
  path: string
}> = [
  { value: 'chat_completions', label: 'Chat Completions', path: '/v1/chat/completions' },
  { value: 'responses', label: 'Responses', path: '/v1/responses' },
  { value: 'messages', label: 'Messages (Anthropic)', path: '/v1/messages' },
]

function quoteShellSingle(value: string): string {
  return value.replace(/'/g, `'\\''`)
}

/** 生成可直接粘贴执行的 curl 示例，按模型与协议生成对应请求体 */
export function buildCurlSnippet(
  key: string,
  url: string,
  model: string,
  protocol: ConnectionProtocol = 'chat_completions'
): string {
  const base = url.replace(/\/+$/, '')
  const modelId = model.trim() || 'your-model-name'
  let path = '/v1/chat/completions'
  const headers = [`Authorization: Bearer ${key}`, 'Content-Type: application/json']
  let body: unknown

  if (protocol === 'responses') {
    path = '/v1/responses'
    body = {
      model: modelId,
      input: '你好，简单介绍一下你自己',
      stream: false,
    }
  } else if (protocol === 'messages') {
    path = '/v1/messages'
    headers.splice(0, 1, `x-api-key: ${key}`, 'anthropic-version: 2023-06-01')
    body = {
      model: modelId,
      max_tokens: 1024,
      messages: [{ role: 'user', content: '你好，简单介绍一下你自己' }],
      stream: false,
    }
  } else {
    body = {
      model: modelId,
      messages: [{ role: 'user', content: '你好，简单介绍一下你自己' }],
      stream: false,
    }
  }

  const json = quoteShellSingle(JSON.stringify(body, null, 2))
  const headerLines = headers.map((header) => `  -H "${header}" \\`).join('\n')
  return `curl ${base}${path} \\
${headerLines}
  -d '${json}'`
}
