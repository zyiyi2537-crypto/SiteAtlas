// SiteAtlas O-12 (§7.4) — collections registered by the site
// operations plugin inside every delivered customer site.
//
// - products: the product collection the delivery schema plan
//   (payload-schema-v1) already specifies; the pinned website
//   template does not ship one, so the operations package registers
//   it — with draft versions enabled, like Pages/Posts.
// - ops-tasks: operations task records (the backend surface the
//   site owner and our operators work through).
// - ops-audit-events: the P-6 audit trail of every agent action.
//   API writes are closed; only server code (overrideAccess) writes.

import type { CollectionConfig } from 'payload'

const authenticated = ({ req }: { req: any }): boolean => Boolean(req.user)

// Same rule the template uses for Pages/Posts: signed-in users see
// everything, the public only sees published documents.
const authenticatedOrPublished = ({ req }: { req: any }): boolean | Record<string, unknown> => {
  if (req.user) return true
  return { _status: { equals: 'published' } }
}

export const Products: CollectionConfig = {
  slug: 'products',
  access: {
    create: authenticated,
    delete: authenticated,
    read: authenticatedOrPublished,
    update: authenticated,
  },
  admin: {
    defaultColumns: ['name', 'slug', 'updatedAt'],
    useAsTitle: 'name',
  },
  fields: [
    { name: 'name', type: 'text', required: true },
    { name: 'slug', type: 'text', required: true, unique: true, index: true },
    { name: 'summary', type: 'textarea' },
    {
      name: 'features',
      type: 'array',
      fields: [{ name: 'feature', type: 'text', required: true }],
    },
    { name: 'price', type: 'number', min: 0 },
    { name: 'image', type: 'upload', relationTo: 'media' },
  ],
  timestamps: true,
  versions: {
    drafts: true,
    maxPerDoc: 50,
  },
}

export const OpsTasks: CollectionConfig = {
  slug: 'ops-tasks',
  access: {
    create: authenticated,
    delete: authenticated,
    read: authenticated,
    update: authenticated,
  },
  admin: {
    defaultColumns: ['type', 'status', 'requestedBy', 'updatedAt'],
    useAsTitle: 'type',
  },
  fields: [
    {
      name: 'type',
      type: 'select',
      required: true,
      options: [
        { label: '新增产品 (add_product)', value: 'add_product' },
        { label: '更新产品 (update_product)', value: 'update_product' },
        { label: '更新页面 (update_page)', value: 'update_page' },
        { label: '修改联系方式 (update_contact)', value: 'update_contact' },
      ],
    },
    { name: 'instruction', type: 'textarea', required: true },
    { name: 'material', type: 'json' },
    { name: 'target', type: 'json' },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'received',
      options: [
        { label: 'received', value: 'received' },
        { label: 'running', value: 'running' },
        { label: 'awaiting_confirmation', value: 'awaiting_confirmation' },
        { label: 'needs_material', value: 'needs_material' },
        { label: 'published', value: 'published' },
        { label: 'rejected', value: 'rejected' },
        { label: 'failed', value: 'failed' },
      ],
      admin: { readOnly: true },
    },
    { name: 'missingFacts', type: 'json', admin: { readOnly: true } },
    { name: 'draftRefs', type: 'json', admin: { readOnly: true } },
    { name: 'resultSummary', type: 'textarea', admin: { readOnly: true } },
    { name: 'requestedBy', type: 'relationship', relationTo: 'users', admin: { readOnly: true } },
    { name: 'confirmedBy', type: 'relationship', relationTo: 'users', admin: { readOnly: true } },
  ],
  timestamps: true,
  versions: false,
}

export const OpsAuditEvents: CollectionConfig = {
  slug: 'ops-audit-events',
  access: {
    create: () => false,
    delete: () => false,
    read: authenticated,
    update: () => false,
  },
  admin: {
    defaultColumns: ['type', 'actor', 'taskId', 'at'],
    useAsTitle: 'type',
  },
  fields: [
    { name: 'eventId', type: 'text', required: true, index: true },
    { name: 'actor', type: 'text', required: true },
    { name: 'type', type: 'text', required: true, index: true },
    { name: 'taskId', type: 'text', index: true },
    { name: 'data', type: 'json' },
    { name: 'at', type: 'date', required: true },
  ],
  timestamps: true,
  versions: false,
}
