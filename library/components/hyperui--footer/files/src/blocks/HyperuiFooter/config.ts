import type { Block } from 'payload'

export const HyperuiFooter: Block = {
  slug: 'hyperuiFooter',
  fields: [
    {
      name: 'brandName',
      type: 'text',
      required: true,
    },
    {
      name: 'navItems',
      type: 'array',
      fields: [
        { name: 'label', type: 'text', required: true },
        { name: 'href', type: 'text', required: true },
      ],
    },
    {
      name: 'socials',
      type: 'array',
      fields: [
        {
          name: 'network',
          type: 'select',
          required: true,
          options: [
            { label: 'Facebook', value: 'facebook' },
            { label: 'Instagram', value: 'instagram' },
            { label: 'Twitter', value: 'twitter' },
            { label: 'GitHub', value: 'github' },
          ],
        },
        { name: 'href', type: 'text', required: true },
      ],
    },
    {
      name: 'copyrightText',
      type: 'text',
    },
  ],
  labels: {
    plural: 'HyperUI Footer Blocks',
    singular: 'HyperUI Footer',
  },
}
