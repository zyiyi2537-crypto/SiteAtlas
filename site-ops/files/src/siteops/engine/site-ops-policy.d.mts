// Type declarations for the shared operations policy module,
// copied into this directory by the delivery binding as
// site-ops-policy.mjs (source of truth: src/site-ops-policy.js in
// the SiteAtlas repo).

export declare const OPS_TASK_TYPES: readonly string[]

export declare const OPS_TASK_STATUSES: readonly string[]

export declare const OPS_AUDIT_TYPES: {
  taskReceived: string
  agentStarted: string
  toolRequested: string
  toolCompleted: string
  draftCreated: string
  awaitingConfirmation: string
  needsMaterial: string
  confirmed: string
  rejected: string
  published: string
  failed: string
}

export declare class SiteOpsError extends Error {
  code: string
}

export declare function assertTaskTransition(from: string, to: string): boolean

export declare function opsAuditEvent(input: {
  actor: string
  type: string
  taskId?: string | null
  data?: Record<string, unknown>
}): { id: string; actor: string; type: string; data: Record<string, unknown>; at: string }
