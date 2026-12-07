import type { Block } from 'payload'

export const HyperuiHero: Block = {
  slug: 'hyperuiHero',
  fields: [
    {
      name: 'heading',
      type: 'text',
      required: true,
    },
    {
      name: 'description',
      type: 'textarea',
    },
    {
      name: 'link',
      type: 'group',
      fields: [
        { name: 'label', type: 'text' },
        { name: 'href', type: 'text' },
      ],
    },
    {
      name: 'image',
      type: 'upload',
      relationTo: 'media',
    },
  ],
  labels: {
    plural: 'HyperUI Hero Blocks',
    singular: 'HyperUI Hero',
  },
}
