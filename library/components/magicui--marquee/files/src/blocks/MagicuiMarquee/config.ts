import type { Block } from 'payload'

export const MagicuiMarquee: Block = {
  slug: 'magicuiMarquee',
  fields: [
    {
      name: 'items',
      type: 'array',
      required: true,
      minRows: 1,
      fields: [{ name: 'text', type: 'text', required: true }],
    },
    {
      name: 'pauseOnHover',
      type: 'checkbox',
      defaultValue: true,
    },
    {
      name: 'reverse',
      type: 'checkbox',
      defaultValue: false,
    },
  ],
  labels: {
    plural: 'MagicUI Marquee Blocks',
    singular: 'MagicUI Marquee',
  },
}
