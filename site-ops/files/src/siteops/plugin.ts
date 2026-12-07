// SiteAtlas O-12 (§7.4) — the site operations plugin.
//
// Registered in the delivered site's Payload config by the delivery
// binding (src/site-ops-binding.js). It adds the operations layer
// to the site's own backend: the products collection, the task and
// audit collections, the site-settings global, and the /api/ops/*
// endpoints. The layer ships with the site itself and does not
// depend on the customer buying managed operations (代运维): the
// same agent serves the customer operating their own site and our
// operators during S5 — only the operator and their authorization
// differ (PRD §7.4, P-1 decision 4).

import type { Plugin } from 'payload'

import { OpsAuditEvents, OpsTasks, Products } from './collections'
import { opsEndpoints } from './endpoints'
import { SiteSettings } from './globals'

export const siteOpsPlugin = (): Plugin => {
  return (config) => ({
    ...config,
    collections: [...(config.collections || []), Products, OpsTasks, OpsAuditEvents],
    globals: [...(config.globals || []), SiteSettings],
    endpoints: [...(config.endpoints || []), ...opsEndpoints],
  })
}
