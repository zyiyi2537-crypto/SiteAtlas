// SiteAtlas O-12 (§7.4) — root REST endpoints of the operations
// layer, mounted under /api by Payload:
//   POST /api/ops/tasks                 submit an operations task
//   POST /api/ops/tasks/:id/run         run the agent (drafts only)
//   POST /api/ops/tasks/:id/confirm     owner confirmation -> publish
//   POST /api/ops/tasks/:id/reject      owner rejection (never live)
//   GET  /api/ops/audit[?taskId=]       the P-6 audit trail
// All require a site-backend account (req.user); the service layer
// enforces it and answers 401 otherwise.

import type { Endpoint } from 'payload'

import { confirmTask, listAudit, rejectTask, runTask, submitTask } from './service'

const respond = (result: { status: number; body: Record<string, unknown> }): Response =>
  Response.json(result.body, { status: result.status })

export const opsEndpoints: Endpoint[] = [
  {
    path: '/ops/tasks',
    method: 'post',
    handler: async (req) => respond(await submitTask(req)),
  },
  {
    path: '/ops/tasks/:id/run',
    method: 'post',
    handler: async (req) => respond(await runTask(req, String(req.routeParams?.id || ''))),
  },
  {
    path: '/ops/tasks/:id/confirm',
    method: 'post',
    handler: async (req) => respond(await confirmTask(req, String(req.routeParams?.id || ''))),
  },
  {
    path: '/ops/tasks/:id/reject',
    method: 'post',
    handler: async (req) => respond(await rejectTask(req, String(req.routeParams?.id || ''))),
  },
  {
    path: '/ops/audit',
    method: 'get',
    handler: async (req) => respond(await listAudit(req)),
  },
]
