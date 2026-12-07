import type { Block } from 'payload'

export const TailblocksCta: Block = {
  slug: 'tailblocksCta',
  fields: [
    {
      name: 'heading',
      type: 'text',
      required: true,
    },
    {
      name: 'link',
      type: 'group',
      fields: [
        { name: 'label', type: 'text' },
        { name: 'href', type: 'text' },
      ],
    },
  ],
  labels: {
    plural: 'Tailblocks CTA Blocks',
    singular: 'Tailblocks CTA',
  },
}
