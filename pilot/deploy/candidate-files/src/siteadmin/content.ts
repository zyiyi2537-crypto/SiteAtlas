import config from '@payload-config'
import { getPayload } from 'payload'

import { defaultSiteContent, normalizeSiteContent, type SiteContent } from './defaults'

export async function getPublishedSiteContent(): Promise<SiteContent> {
  try {
    const payload = await getPayload({ config })
    const doc = await payload.findGlobal({
      slug: 'site-content',
      draft: false,
      depth: 1,
      overrideAccess: true,
    } as never)
    return normalizeSiteContent(doc)
  } catch (error) {
    console.error('[siteadmin] published content unavailable, using generated defaults:', error)
    return defaultSiteContent
  }
}
