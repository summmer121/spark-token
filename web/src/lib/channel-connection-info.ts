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
export const CHANNEL_CONNECTION_INFO_TYPE = 'newapi_channel_conn'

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

/** 生成可直接粘贴执行的 curl 示例 */
export function buildCurlSnippet(key: string, url: string, models: string[] = []): string {
  const base = url.replace(/\/+$/, '')
  const model = models[0] || 'your-model-name'
  const modelHint = models.length > 1 ? `# 可用模型：${models.join(', ')}\n` : ''
  return `${modelHint}# Base URL：${base}
# 兼容接口：/v1/chat/completions、/v1/responses、/v1/messages
curl ${base}/v1/chat/completions \\
  -H "Authorization: Bearer ${key}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "${model}",
    "messages": [
      {"role": "user", "content": "你好，简单介绍一下你自己"}
    ],
    "stream": false
  }'
`
}
