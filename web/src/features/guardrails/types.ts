export type GuardrailAction = 'log' | 'mask' | 'block'

export type GuardrailPolicy = {
  id: number
  name: string
  description: string
  enabled: boolean
  priority: number
  groups: string[]
  models: string[]
  keywords: string
  regex_patterns: string
  pii: boolean
  secrets: boolean
  prompt_injection: boolean
  alert_webhook: string
  moderation_url: string
  moderation_token: string
  input_enabled: boolean
  input_action: GuardrailAction
  output_enabled: boolean
  output_action: GuardrailAction
  block_message: string
  created_at: number
  updated_at: number
}

export type GuardrailEvent = {
  id: number
  policy_id: number
  policy_name: string
  request_id: string
  user_id: number
  token_id: number
  group: string
  model: string
  stage: 'input' | 'output' | string
  action: string
  category: string
  rule: string
  match_count: number
  excerpt: string
  duration_ms: number
  created_at: number
}

export type GuardrailDryRunResult = {
  input: {
    action: string
    blocked: boolean
    block_message: string
    text: string
    matches: Array<{
      policy_id: number
      policy_name: string
      category: string
      rule: string
      action: string
      count: number
    }>
  }
  output: {
    action: string
    blocked: boolean
    block_message: string
    text: string
    matches: Array<{
      policy_id: number
      policy_name: string
      category: string
      rule: string
      action: string
      count: number
    }>
  }
}

export type GuardrailTop = { name: string; count: number }

export type GuardrailStats = {
  total_today: number
  blocked_today: number
  masked_today: number
  logged_today: number
  input_today: number
  output_today: number
  top_rules: GuardrailTop[]
  top_policies: GuardrailTop[]
}
