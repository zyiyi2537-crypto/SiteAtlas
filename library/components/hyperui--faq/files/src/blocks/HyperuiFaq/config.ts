import type { Block } from 'payload'

export const HyperuiFaq: Block = {
  slug: 'hyperuiFaq',
  fields: [
    {
      name: 'items',
      type: 'array',
      required: true,
      minRows: 1,
      fields: [
        { name: 'question', type: 'text', required: true },
        { name: 'answer', type: 'textarea', required: true },
      ],
    },
  ],
  labels: {
    plural: 'HyperUI FAQ Blocks',
    singular: 'HyperUI FAQ',
  },
}
