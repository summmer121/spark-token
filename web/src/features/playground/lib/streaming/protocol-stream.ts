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

/**
 * 会话测试支持三种对外协议：OpenAI chat、OpenAI responses、Anthropic messages。
 * 后端统一用渠道能力做转换，前端只负责按所选协议拼请求体、解析各自的流。
 */
import { getFreshAuthHeaders } from '@/lib/api'

import type {
  ChatCompletionRequest,
  Message,
  ParameterEnabled,
  PlaygroundConfig,
} from '../../types'
import { buildChatCompletionPayload } from './payload-builder'

export type PlaygroundProtocol = 'chat' | 'responses' | 'messages'

export const PROTOCOL_ENDPOINTS: Record<PlaygroundProtocol, string> = {
  chat: '/pg/chat/completions',
  responses: '/pg/responses',
  messages: '/pg/messages',
}

export const PROTOCOL_LABELS: Record<PlaygroundProtocol, string> = {
  chat: 'chat/completions',
  responses: 'responses',
  messages: 'messages',
}

type ChatMessage = ChatCompletionRequest['messages'][number]

function textOf(message: ChatMessage): string {
  const content = message.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part
        const typed = part as { type?: string; text?: string }
        return typed.type === 'text' ? (typed.text ?? '') : ''
      })
      .join('')
  }
  return ''
}

/** Build the request body for the selected protocol. */
export function buildProtocolPayload(
  protocol: PlaygroundProtocol,
  messages: Message[],
  config: PlaygroundConfig,
  parameterEnabled: ParameterEnabled
): ChatCompletionRequest | Record<string, unknown> {
  const chat = buildChatCompletionPayload(messages, config, parameterEnabled)
  if (protocol === 'chat') return chat

  const rows = chat.messages as ChatMessage[]
  const system = rows
    .filter((row) => row.role === 'system')
    .map(textOf)
    .filter(Boolean)
    .join('\n')
  const dialogue = rows
    .filter((row) => row.role !== 'system')
    .map((row) => ({ role: row.role, content: textOf(row) }))

  if (protocol === 'responses') {
    return {
      model: chat.model,
      input: dialogue,
      stream: chat.stream ?? true,
      ...(system ? { instructions: system } : {}),
      ...(chat.temperature != null ? { temperature: chat.temperature } : {}),
      ...(chat.top_p != null ? { top_p: chat.top_p } : {}),
      ...(chat.max_tokens ? { max_output_tokens: chat.max_tokens } : {}),
    }
  }

  return {
    model: chat.model,
    max_tokens: chat.max_tokens ?? 4096,
    stream: true,
    ...(system ? { system } : {}),
    ...(chat.temperature != null ? { temperature: chat.temperature } : {}),
    ...(chat.top_p != null ? { top_p: chat.top_p } : {}),
    messages: dialogue,
  }
}

type StreamCallbacks = {
  onUpdate: (
    type: 'reasoning' | 'content' | 'usage',
    chunk: string,
    usage?: { promptTokens?: number; completionTokens?: number; cacheTokens?: number }
  ) => void
  onComplete: () => void
  onError: (message: string, code?: string) => void
}

function pickDelta(payload: Record<string, unknown>, protocol: PlaygroundProtocol) {
  // Returns reasoning / content text carried by one SSE payload.
  if (protocol === 'chat') {
    const choice = (payload.choices as Array<Record<string, unknown>> | undefined)?.[0]
    const delta = (choice?.delta ?? {}) as Record<string, unknown>
    return {
      reasoning: typeof delta.reasoning_content === 'string' ? delta.reasoning_content : '',
      content: typeof delta.content === 'string' ? delta.content : '',
      done: false,
    }
  }
  if (protocol === 'responses') {
    const type = payload.type as string
    if (type === 'response.output_text.delta') {
      return { reasoning: '', content: (payload.delta as string) ?? '', done: false }
    }
    if (
      type === 'response.reasoning_summary_text.delta' ||
      type === 'response.reasoning_text.delta'
    ) {
      return { reasoning: (payload.delta as string) ?? '', content: '', done: false }
    }
    return {
      reasoning: '',
      content: '',
      done: type === 'response.completed' || type === 'response.incomplete' || type === 'response.failed',
    }
  }
  // messages: event name carries the type, payload.delta holds the text
  const delta = (payload.delta ?? {}) as Record<string, unknown>
  if (delta.type === 'text_delta') {
    return { reasoning: '', content: (delta.text as string) ?? '', done: false }
  }
  if (delta.type === 'thinking_delta') {
    return { reasoning: (delta.thinking as string) ?? '', content: '', done: false }
  }
  return { reasoning: '', content: '', done: payload.type === 'message_stop' }
}

function errorText(payload: Record<string, unknown>): string {
  const error = payload.error as Record<string, unknown> | string | undefined
  if (typeof error === 'string') return error
  if (error && typeof error.message === 'string') return error.message
  if (typeof payload.message === 'string') return payload.message
  return ''
}

/** Stream one request in the selected protocol, parsing its SSE dialect. */
export async function streamProtocolRequest(
  protocol: PlaygroundProtocol,
  body: Record<string, unknown>,
  callbacks: StreamCallbacks,
  signal: AbortSignal
): Promise<void> {
  const headers = await getFreshAuthHeaders()
  let response: Response
  try {
    response = await fetch(PROTOCOL_ENDPOINTS[protocol], {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
  } catch (error) {
    if (signal.aborted) return
    callbacks.onError(error instanceof Error ? error.message : String(error))
    return
  }

  if (!response.ok || !response.body) {
    let message = `HTTP ${response.status}`
    try {
      const text = await response.text()
      const parsed = JSON.parse(text) as Record<string, unknown>
      message = errorText(parsed) || message
    } catch {
      /* keep the status line */
    }
    callbacks.onError(message)
    return
  }

  // 按协议提取用量：chat 在 chunk.usage，responses 在 response.completed，
  // messages 在 message_start / message_delta
  let promptTokens = 0
  let completionTokens = 0
  let cacheTokens = 0
  const emitUsage = () => {
    callbacks.onUpdate('usage', '', {
      promptTokens: promptTokens || undefined,
      completionTokens: completionTokens || undefined,
      cacheTokens,
    })
  }
  const collectUsage = (payload: Record<string, unknown>) => {
    if (protocol === 'chat') {
      const usage = payload.usage as
        | { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } }
        | undefined
      if (usage) {
        promptTokens = usage.prompt_tokens ?? promptTokens
        completionTokens = usage.completion_tokens ?? completionTokens
        cacheTokens = usage.prompt_tokens_details?.cached_tokens ?? cacheTokens
        emitUsage()
      }
      return
    }
    if (protocol === 'responses') {
      const type = payload.type as string
      if (type === 'response.completed' || type === 'response.incomplete') {
        const responseInfo = payload.response as
          | {
              usage?: {
                input_tokens?: number
                output_tokens?: number
                input_tokens_details?: { cached_tokens?: number }
              }
            }
          | undefined
        const usage = responseInfo?.usage
        if (usage) {
          promptTokens = usage.input_tokens ?? promptTokens
          completionTokens = usage.output_tokens ?? completionTokens
          cacheTokens = usage.input_tokens_details?.cached_tokens ?? cacheTokens
          emitUsage()
        }
      }
      return
    }
    // messages
    const type = payload.type as string
    if (type === 'message_start') {
      const message = payload.message as
        | {
            usage?: {
              input_tokens?: number
              output_tokens?: number
              cache_read_input_tokens?: number
            }
          }
        | undefined
      const usage = message?.usage
      if (usage) {
        promptTokens = usage.input_tokens ?? promptTokens
        completionTokens = usage.output_tokens ?? completionTokens
        cacheTokens = usage.cache_read_input_tokens ?? cacheTokens
        emitUsage()
      }
    } else if (type === 'message_delta') {
      const usage = payload.usage as { output_tokens?: number } | undefined
      if (usage?.output_tokens != null) {
        completionTokens = usage.output_tokens
        emitUsage()
      }
    }
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let finished = false

  const handleBlock = (block: string) => {
    if (finished) return
    const lines = block.split('\n')
    const dataLines = lines
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
    if (dataLines.length === 0) return
    const data = dataLines.join('\n')
    if (data === '[DONE]') {
      finished = true
      callbacks.onComplete()
      return
    }
    let payload: Record<string, unknown>
    try {
      payload = JSON.parse(data) as Record<string, unknown>
    } catch {
      return
    }
    const failure = errorText(payload)
    if (failure) {
      finished = true
      callbacks.onError(failure)
      return
    }
    collectUsage(payload)
    const delta = pickDelta(payload, protocol)
    if (delta.reasoning) callbacks.onUpdate('reasoning', delta.reasoning)
    if (delta.content) callbacks.onUpdate('content', delta.content)
    if (delta.done) {
      finished = true
      callbacks.onComplete()
    }
  }

  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let index = buffer.indexOf('\n\n')
      while (index >= 0) {
        const block = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        handleBlock(block)
        index = buffer.indexOf('\n\n')
      }
      if (finished) break
    }
    if (!finished) {
      if (buffer.trim()) handleBlock(buffer)
      if (!finished) callbacks.onComplete()
    }
  } catch (error) {
    if (signal.aborted) return
    callbacks.onError(error instanceof Error ? error.message : String(error))
  } finally {
    void reader.cancel().catch(() => undefined)
  }
}
