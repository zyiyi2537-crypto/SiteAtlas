// SiteAtlas O-12 (§7.4) — the site-settings global.
//
// The pinned website template's Header/Footer globals carry only
// navigation items; there is no carrier for the site's contact
// information. This global (named after the delivery schema plan's
// siteSettings global in payload-schema-v1) holds it, with draft
// versions enabled so the operations agent can stage contact
// changes as drafts behind the same confirmation gate as content.

import type { GlobalConfig } from 'payload'

const authenticated = ({ req }: { req: any }): boolean => Boolean(req.user)

export const SiteSettings: GlobalConfig = {
  slug: 'site-settings',
  access: {
    read: () => true,
    update: authenticated,
  },
  fields: [
    { name: 'siteName', type: 'text' },
    { name: 'contactPhone', type: 'text' },
    { name: 'contactEmail', type: 'email' },
    { name: 'contactAddress', type: 'textarea' },
  ],
  versions: {
    drafts: true,
  },
}
