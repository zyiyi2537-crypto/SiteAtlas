// SiteAtlas O-12 (§7.4) — audit writer.
//
// Every operations action lands in the ops-audit-events collection
// in the P-6 event shape ({id, actor, type, data, at}), readable in
// the site backend (collection list) and through GET /api/ops/audit.
// Writes use overrideAccess: the collection's API access is closed
// for create/update/delete, so only server code can append events.

export async function writeOpsAudit(payload: any, event: any): Promise<void> {
  await payload.create({
    collection: 'ops-audit-events',
    data: {
      eventId: event.id,
      actor: event.actor,
      type: event.type,
      taskId: event.data?.taskId || null,
      data: event.data || {},
      at: event.at,
    },
    overrideAccess: true,
  })
}
