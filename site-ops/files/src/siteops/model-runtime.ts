// SiteAtlas O-12 (§7.4) — model runtime resolution for the site
// operations agent.
//
// Resolution order (env only; no secrets in code or config files):
//   1. SITEOPS_MODEL_MODE=scripted + SITEOPS_SCRIPT_FILE: a
//      deterministic scripted model (pi-ai faux provider) replaying
//      tool calls from a JSON script. This is a test seam for CI
//      acceptance of the shipped layer — it exists only when the
//      env explicitly enables it.
//   2. SITEOPS_MODEL_BASE_URL + SITEOPS_MODEL + SITEOPS_MODEL_API_KEY:
//      a real OpenAI-compatible provider, constructed exactly like
//      the delivery core's createPiModelRuntime.
//   3. Otherwise null — the run endpoint answers 503
//      CONFIG_REQUIRED, mirroring the delivery core's convention.

import fs from 'node:fs'

import { createModels, createProvider, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from '@earendil-works/pi-ai'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'

function baseUrlForPi(value: string): string {
  const url = new URL(value)
  url.pathname = url.pathname.replace(/\/(?:chat\/completions|responses)\/?$/, '').replace(/\/+$/, '') || '/'
  return url.toString().replace(/\/$/, '')
}

type ScriptedStep = { calls?: { name: string; args: Record<string, unknown> }[]; text?: string }

function scriptedRuntime(): { model: unknown; streamFn: unknown } | null {
  const file = process.env.SITEOPS_SCRIPT_FILE
  if (!file) return null
  const script = JSON.parse(fs.readFileSync(file, 'utf8')) as { responses?: ScriptedStep[] }
  const steps = Array.isArray(script.responses) ? script.responses : []
  const faux = fauxProvider({ models: [{ id: 'siteops-scripted' }] })
  const models = createModels()
  models.setProvider(faux.provider)
  faux.setResponses(
    steps.map((step) => {
      if (Array.isArray(step.calls) && step.calls.length) {
        return fauxAssistantMessage(
          step.calls.map((call) => fauxToolCall(call.name, call.args || {})),
          { stopReason: 'toolUse' },
        )
      }
      return fauxAssistantMessage(fauxText(step.text || ''))
    }),
  )
  return {
    model: faux.getModel(),
    streamFn: (model: unknown, context: unknown, options: unknown) => models.streamSimple(model as never, context as never, options as never),
  }
}

export function createSiteOpsModelRuntime(): { model: unknown; streamFn: unknown } | null {
  if (process.env.SITEOPS_MODEL_MODE === 'scripted') return scriptedRuntime()
  const baseUrl = process.env.SITEOPS_MODEL_BASE_URL
  const model = process.env.SITEOPS_MODEL
  const apiKey = process.env.SITEOPS_MODEL_API_KEY
  if (!baseUrl || !model || !apiKey) return null
  const providerId = 'siteops-provider'
  const provider = createProvider({
    id: providerId,
    name: 'SiteAtlas site operations provider',
    baseUrl: baseUrlForPi(baseUrl),
    auth: {
      apiKey: {
        name: 'SiteAtlas site operations model key',
        resolve: async () => ({ auth: { apiKey } }),
      },
    },
    models: [
      {
        id: model,
        name: model,
        api: 'openai-completions',
        provider: providerId,
        baseUrl: baseUrlForPi(baseUrl),
        reasoning: false,
        input: ['text'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 128000,
        maxTokens: 8192,
      },
    ],
    api: openAICompletionsApi(),
  })
  const models = createModels()
  models.setProvider(provider)
  const selected = models.getModel(providerId, model)
  if (!selected) return null
  return {
    model: selected,
    streamFn: (requestModel: unknown, context: unknown, options: Record<string, unknown> = {}) =>
      models.streamSimple(requestModel as never, context as never, { ...options, timeoutMs: 60000 }),
  }
}
