// Type declarations for the shared operations engine, copied into
// this directory by the delivery binding as site-ops-agent.mjs
// (source of truth: src/site-ops-agent.js in the SiteAtlas repo).

export interface SiteOpsTaskResult {
  taskId: string
  status: 'awaiting_confirmation' | 'needs_material' | 'failed'
  missingFacts: { field: string; question: string }[]
  draftRefs: Record<string, unknown>[]
  summary: string | null
  code?: string
}

export declare function runSiteOpsTask(options: {
  task: {
    id: string
    type: string
    instruction: string
    material?: Record<string, unknown>
    target?: Record<string, unknown> | null
    requestedBy?: string
  }
  cms: unknown
  modelRuntime: { model: unknown; streamFn: unknown }
  audit?: ((event: unknown) => void) | null
  maxTurns?: number
  maxToolCalls?: number
}): Promise<SiteOpsTaskResult>

export declare function createSiteOpsTools(options: Record<string, unknown>): unknown[]
