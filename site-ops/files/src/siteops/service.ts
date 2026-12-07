// SiteAtlas O-12 (§7.4) — operations service behind the endpoints.
//
// Task lifecycle: submit (recorded, audited) -> run (agent stages
// drafts, or the task ends needs_material) -> confirm (the ONLY
// publish path; a site-backend account holder's explicit action) or
// reject (drafts never go live). Every step writes P-6 audit events
// into ops-audit-events.

import { writeOpsAudit } from './audit'
import { createPayloadCmsPort, createPayloadPublisher } from './payload-cms'
import { createSiteOpsModelRuntime } from './model-runtime'
import { runSiteOpsTask } from './engine/site-ops-agent.mjs'
import { OPS_AUDIT_TYPES, OPS_TASK_TYPES, assertTaskTransition, opsAuditEvent } from './engine/site-ops-policy.mjs'

type ServiceResult = { status: number; body: Record<string, unknown> }

function actorOf(req: any): string {
  return req.user?.email || String(req.user?.id || 'unknown')
}

function unauthenticated(): ServiceResult {
  return { status: 401, body: { code: 'UNAUTHENTICATED', message: 'A site backend account is required' } }
}

async function loadTask(req: any, id: string) {
  try {
    return await req.payload.findByID({ collection: 'ops-tasks', id, depth: 0, user: req.user, overrideAccess: false })
  } catch {
    return null
  }
}

async function updateTask(req: any, id: string, data: Record<string, unknown>) {
  return req.payload.update({ collection: 'ops-tasks', id, data, depth: 0, user: req.user, overrideAccess: false })
}

export async function submitTask(req: any): Promise<ServiceResult> {
  if (!req.user) return unauthenticated()
  let body: any = {}
  try {
    body = await req.json()
  } catch {
    return { status: 400, body: { code: 'INVALID_INPUT', message: 'Request body must be JSON' } }
  }
  const type = body?.type
  const instruction = body?.instruction
  if (!OPS_TASK_TYPES.includes(type)) {
    return { status: 400, body: { code: 'INVALID_INPUT', message: `type must be one of ${OPS_TASK_TYPES.join(', ')}` } }
  }
  if (typeof instruction !== 'string' || !instruction.trim()) {
    return { status: 400, body: { code: 'INVALID_INPUT', message: 'instruction is required' } }
  }
  const task = await req.payload.create({
    collection: 'ops-tasks',
    data: {
      type,
      instruction,
      material: body.material && typeof body.material === 'object' ? body.material : {},
      target: body.target && typeof body.target === 'object' ? body.target : null,
      status: 'received',
      requestedBy: req.user.id,
    },
    depth: 0,
    user: req.user,
    overrideAccess: false,
  })
  await writeOpsAudit(
    req.payload,
    opsAuditEvent({ actor: actorOf(req), type: OPS_AUDIT_TYPES.taskReceived, taskId: String(task.id), data: { taskType: type } }),
  )
  return { status: 201, body: { task } }
}

export async function runTask(req: any, id: string): Promise<ServiceResult> {
  if (!req.user) return unauthenticated()
  const task = await loadTask(req, id)
  if (!task) return { status: 404, body: { code: 'RESOURCE_NOT_FOUND', message: `Ops task not found: ${id}` } }
  if (!['received', 'needs_material'].includes(task.status)) {
    return { status: 409, body: { code: 'STATE_CONFLICT', message: `Task ${id} is ${task.status} and cannot be run` } }
  }
  const modelRuntime = createSiteOpsModelRuntime()
  if (!modelRuntime) {
    await writeOpsAudit(
      req.payload,
      opsAuditEvent({ actor: actorOf(req), type: OPS_AUDIT_TYPES.failed, taskId: String(task.id), data: { code: 'CONFIG_REQUIRED', stage: 'model' } }),
    )
    return { status: 503, body: { code: 'CONFIG_REQUIRED', message: 'No site operations model is configured (SITEOPS_MODEL_* env)' } }
  }
  assertTaskTransition(task.status, 'running')
  await updateTask(req, task.id, { status: 'running' })
  const pendingAudit: unknown[] = []
  const cms = createPayloadCmsPort(req.payload, req.user)
  let result: Awaited<ReturnType<typeof runSiteOpsTask>>
  try {
    result = await runSiteOpsTask({
      task: {
        id: String(task.id),
        type: task.type,
        instruction: task.instruction,
        material: task.material || {},
        target: task.target || null,
        requestedBy: actorOf(req),
      },
      cms,
      modelRuntime: modelRuntime as never,
      audit: (event: unknown) => {
        pendingAudit.push(event)
      },
    })
  } catch (error) {
    await updateTask(req, task.id, { status: 'failed' })
    await writeOpsAudit(
      req.payload,
      opsAuditEvent({ actor: actorOf(req), type: OPS_AUDIT_TYPES.failed, taskId: String(task.id), data: { code: (error as { code?: string })?.code || 'AGENT_FAILED' } }),
    )
    return { status: 500, body: { code: 'AGENT_FAILED', message: (error as Error)?.message || 'Ops agent failed' } }
  }
  for (const event of pendingAudit) await writeOpsAudit(req.payload, event)
  assertTaskTransition('running', result.status)
  const updated = await updateTask(req, task.id, {
    status: result.status,
    missingFacts: result.missingFacts,
    draftRefs: result.draftRefs,
    resultSummary: result.summary || null,
  })
  return { status: 200, body: { task: updated, result } }
}

export async function confirmTask(req: any, id: string): Promise<ServiceResult> {
  if (!req.user) return unauthenticated()
  const task = await loadTask(req, id)
  if (!task) return { status: 404, body: { code: 'RESOURCE_NOT_FOUND', message: `Ops task not found: ${id}` } }
  if (task.status !== 'awaiting_confirmation') {
    return { status: 409, body: { code: 'STATE_CONFLICT', message: `Task ${id} is ${task.status}; only awaiting_confirmation tasks can be confirmed` } }
  }
  assertTaskTransition(task.status, 'published')
  const publisher = createPayloadPublisher(req.payload, req.user)
  const refs: Record<string, unknown>[] = Array.isArray(task.draftRefs) ? task.draftRefs : []
  const published: unknown[] = []
  for (const ref of refs) published.push(await publisher.publish(ref as never))
  const actor = actorOf(req)
  await writeOpsAudit(req.payload, opsAuditEvent({ actor, type: OPS_AUDIT_TYPES.confirmed, taskId: String(task.id), data: {} }))
  for (const ref of refs) {
    await writeOpsAudit(req.payload, opsAuditEvent({ actor, type: OPS_AUDIT_TYPES.published, taskId: String(task.id), data: { ref } }))
  }
  const updated = await updateTask(req, task.id, { status: 'published', confirmedBy: req.user.id })
  return { status: 200, body: { task: updated, published } }
}

export async function rejectTask(req: any, id: string): Promise<ServiceResult> {
  if (!req.user) return unauthenticated()
  const task = await loadTask(req, id)
  if (!task) return { status: 404, body: { code: 'RESOURCE_NOT_FOUND', message: `Ops task not found: ${id}` } }
  if (task.status !== 'awaiting_confirmation') {
    return { status: 409, body: { code: 'STATE_CONFLICT', message: `Task ${id} is ${task.status}; only awaiting_confirmation tasks can be rejected` } }
  }
  assertTaskTransition(task.status, 'rejected')
  const updated = await updateTask(req, task.id, { status: 'rejected', confirmedBy: req.user.id })
  await writeOpsAudit(
    req.payload,
    opsAuditEvent({ actor: actorOf(req), type: OPS_AUDIT_TYPES.rejected, taskId: String(task.id), data: {} }),
  )
  return { status: 200, body: { task: updated } }
}

export async function listAudit(req: any): Promise<ServiceResult> {
  if (!req.user) return unauthenticated()
  const taskId = req.query?.taskId
  const result = await req.payload.find({
    collection: 'ops-audit-events',
    where: taskId ? { taskId: { equals: String(taskId) } } : {},
    sort: 'at',
    limit: 200,
    depth: 0,
    user: req.user,
    overrideAccess: false,
  })
  const events = (result.docs || []).map((doc: any) => ({
    id: doc.eventId,
    actor: doc.actor,
    type: doc.type,
    data: doc.data || {},
    at: doc.at,
  }))
  return { status: 200, body: { events } }
}
