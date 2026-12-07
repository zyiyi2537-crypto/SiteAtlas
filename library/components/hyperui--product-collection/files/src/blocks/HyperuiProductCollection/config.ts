import type { Block } from 'payload'

export const HyperuiProductCollection: Block = {
  slug: 'hyperuiProductCollection',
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
      name: 'products',
      type: 'array',
      required: true,
      minRows: 1,
      fields: [
        { name: 'name', type: 'text', required: true },
        { name: 'price', type: 'text' },
        {
          name: 'image',
          type: 'upload',
          relationTo: 'media',
        },
        { name: 'href', type: 'text' },
      ],
    },
  ],
  labels: {
    plural: 'HyperUI Product Collection Blocks',
    singular: 'HyperUI Product Collection',
  },
}
