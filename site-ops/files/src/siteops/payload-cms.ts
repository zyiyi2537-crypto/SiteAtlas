// SiteAtlas O-12 (§7.4) — Payload Local API adapters.
//
// createPayloadCmsPort implements the agent-facing CMS port the
// shared engine (engine/site-ops-agent.mjs) consumes. It has NO
// publish operation on purpose: the agent can only stage drafts.
// All calls run with the requesting site-backend user's auth
// context (overrideAccess: false), so the collections' own access
// rules apply to everything the agent does — the agent acts on
// behalf of the operator who submitted the task.
//
// createPayloadPublisher is the separate, confirm-only capability
// used exclusively by the service's confirmation action.

export function createPayloadCmsPort(payload: any, user: any) {
  const auth = { user, overrideAccess: false }
  return {
    async findBySlug({ collection, slug, draft }: { collection: string; slug: string; draft: boolean }) {
      const result = await payload.find({
        collection,
        where: { slug: { equals: slug } },
        draft,
        limit: 1,
        depth: 0,
        ...auth,
      })
      return result.docs?.[0] || null
    },
    async createDraft({ collection, data }: { collection: string; data: Record<string, unknown> }) {
      return payload.create({ collection, data, draft: true, ...auth })
    },
    async updateDraft({ collection, id, data }: { collection: string; id: string; data: Record<string, unknown> }) {
      return payload.update({ collection, id, data, draft: true, ...auth })
    },
    async findGlobal({ slug, draft }: { slug: string; draft: boolean }) {
      return payload.findGlobal({ slug, draft, ...auth })
    },
    async updateGlobalDraft({ slug, data }: { slug: string; data: Record<string, unknown> }) {
      return payload.updateGlobal({ slug, data, draft: true, ...auth })
    },
  }
}

export function createPayloadPublisher(payload: any, user: any) {
  const auth = { user, overrideAccess: false }
  return {
    // Publish one staged draft ref. Collections: publishing the
    // latest draft version by updating with _status 'published'.
    // Globals: the draft version's fields are applied to the live
    // global — until this moment the live global still holds the
    // old values, so the confirmation gate is preserved.
    async publish(ref: { kind: string; collection?: string; id?: string; slug?: string }) {
      if (ref.kind === 'global') {
        const draft = await payload.findGlobal({ slug: ref.slug, draft: true, ...auth })
        const data: Record<string, unknown> = {}
        for (const field of ['siteName', 'contactPhone', 'contactEmail', 'contactAddress']) {
          if (draft?.[field] !== undefined) data[field] = draft[field]
        }
        await payload.updateGlobal({ slug: ref.slug, data, ...auth })
        return { ref, published: true }
      }
      const doc = await payload.update({
        collection: ref.collection,
        id: ref.id,
        data: { _status: 'published' },
        ...auth,
      })
      return { ref, published: true, status: doc?._status || 'published' }
    },
  }
}
