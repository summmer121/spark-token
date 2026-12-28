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

import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { ImageTest } from './components/image-test'
import { VideoTest } from './components/video-test'

/** 模型测试：会话、生图、生视频三个页签（生图/生视频仅管理员）。 */
export function Playground() {
  const { t } = useTranslation()
  const role = useAuthStore((state) => state.auth.user?.role ?? 0)
  const isAdmin = role >= ROLE.ADMIN
  const [tab, setTab] = useState<'chat' | 'image' | 'video'>('chat')
  const activeTab = isAdmin ? tab : 'chat'

  return (
    <div className='flex size-full min-h-0 flex-col overflow-hidden'>
      <div className='flex shrink-0 items-center border-b px-4 py-1.5'>
        <Tabs
          value={tab}
          onValueChange={(value) => setTab(value as 'chat' | 'image' | 'video')}
        >
          <TabsList>
            <TabsTrigger value='chat'>{t('Chat test')}</TabsTrigger>
            {isAdmin && (
              <TabsTrigger value='image'>{t('Image test')}</TabsTrigger>
            )}
            {isAdmin && (
              <TabsTrigger value='video'>{t('Video test')}</TabsTrigger>
            )}
          </TabsList>
        </Tabs>
      </div>
      {/* The chat pane stays mounted so switching tabs keeps the conversation. */}
      <div
        className={
          activeTab === 'chat'
            ? 'flex min-h-0 flex-1 flex-col overflow-hidden'
            : 'hidden'
        }
      >
        <ChatPlayground />
      </div>
      {activeTab === 'image' && (
        <div className='flex min-h-0 flex-1 flex-col overflow-hidden'>
          <ImageTest />
        </div>
      )}
      {activeTab === 'video' && (
        <div className='flex min-h-0 flex-1 flex-col overflow-hidden'>
          <VideoTest />
        </div>
      )}
    </div>
  )
}

import {
  PROTOCOL_LABELS,
  type PlaygroundProtocol,
} from './lib/streaming/protocol-stream'
import { PlaygroundChat } from './components/chat/playground-chat'
import { PlaygroundInput } from './components/input/playground-input'
import {
  useChatHandler,
  usePlaygroundConversation,
  usePlaygroundOptions,
  usePlaygroundState,
} from './hooks'

function ChatPlayground() {
  const { t } = useTranslation()
  const {
    config,
    parameterEnabled,
    messages,
    isLoadingMessages,
    models,
    groups,
    updateMessages,
    setModels,
    setGroups,
    updateConfig,
    updateParameterEnabled,
    clearMessages,
  } = usePlaygroundState()

  const [protocol, setProtocol] = useState<PlaygroundProtocol>(() => {
    const saved = localStorage.getItem('playground:protocol')
    return saved === 'responses' || saved === 'messages' ? saved : 'chat'
  })

  const { sendChat, stopGeneration, isGenerating } = useChatHandler({
    config,
    parameterEnabled,
    onMessageUpdate: updateMessages,
    protocol,
  })

  const {
    editingMessageKey,
    handleSendMessage,
    handleRegenerateMessage,
    handleEditMessage,
    handleEditOpenChange,
    applyEdit,
    handleDeleteMessage,
  } = usePlaygroundConversation({
    messages,
    updateMessages,
    sendChat,
  })

  const handleClearMessages = () => {
    handleEditOpenChange(false)
    clearMessages()
  }

  const { isLoadingModels, modelsByGroup } = usePlaygroundOptions({
    currentGroup: config.group,
    currentModel: config.model,
    setGroups,
    setModels,
    updateConfig,
  })

  const handleGroupChange = (value: string) => {
    updateConfig('group', value)
    const groupModels = modelsByGroup[value] ?? []
    if (
      config.model &&
      groupModels.length > 0 &&
      !groupModels.includes(config.model)
    ) {
      updateConfig('model', groupModels[0])
    }
  }

  const handleModelChange = (value: string) => {
    updateConfig('model', value)
    const matchingGroup = Object.entries(modelsByGroup).find(([, values]) =>
      values.includes(value)
    )?.[0]
    if (matchingGroup && !(modelsByGroup[config.group] ?? []).includes(value)) {
      updateConfig('group', matchingGroup)
    }
  }

  const visibleModels = (() => {
    const groupModels = modelsByGroup[config.group]
    if (!groupModels) return models
    const allowed = new Set(groupModels)
    return models.filter((model) => allowed.has(model.value))
  })()

  return (
    <div className='relative flex size-full min-h-0 flex-col overflow-hidden'>
      {/* Full-width scroll container: scrolling works even over side whitespace */}
      <div className='flex min-h-0 flex-1 flex-col overflow-hidden'>
        <PlaygroundChat
          messages={messages}
          isLoadingMessages={isLoadingMessages}
          onRegenerateMessage={handleRegenerateMessage}
          onEditMessage={handleEditMessage}
          onDeleteMessage={handleDeleteMessage}
          onSelectPrompt={handleSendMessage}
          isGenerating={isGenerating}
          editingKey={editingMessageKey}
          onCancelEdit={handleEditOpenChange}
          onSaveEdit={(newContent) => applyEdit(newContent, false)}
          onSaveEditAndSubmit={(newContent) => applyEdit(newContent, true)}
        />
      </div>

      {/* 协议选择：同一个会话窗口测三种对外协议 */}
      <div className='mx-auto mb-2 flex w-full max-w-4xl items-center gap-2 px-4'>
        <span className='text-muted-foreground text-xs'>{t('Protocol')}</span>
        <div className='bg-muted/60 inline-flex rounded-md p-0.5'>
          {(['chat', 'responses', 'messages'] as const).map((value) => (
            <button
              key={value}
              type='button'
              disabled={isGenerating}
              onClick={() => {
                setProtocol(value)
                localStorage.setItem('playground:protocol', value)
              }}
              className={`rounded px-2.5 py-1 font-mono text-[11px] transition ${
                protocol === value ? 'bg-background shadow-sm' : 'text-muted-foreground'
              }`}
            >
              {PROTOCOL_LABELS[value]}
            </button>
          ))}
        </div>
      </div>

      {/* Input area: center content and constrain to the same container width */}
      <div className='mx-auto w-full max-w-4xl'>
        <PlaygroundInput
          config={config}
          disabled={isGenerating}
          groups={groups}
          groupValue={config.group}
          isGenerating={isGenerating}
          isModelLoading={isLoadingModels}
          modelValue={config.model}
          models={visibleModels}
          onGroupChange={handleGroupChange}
          onConfigChange={updateConfig}
          onClearMessages={handleClearMessages}
          onModelChange={handleModelChange}
          onParameterEnabledChange={updateParameterEnabled}
          onStop={stopGeneration}
          onSubmit={handleSendMessage}
          parameterEnabled={parameterEnabled}
          hasMessages={messages.length > 0}
        />
      </div>
    </div>
  )
}
