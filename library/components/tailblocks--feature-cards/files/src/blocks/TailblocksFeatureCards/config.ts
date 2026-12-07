import type { Block } from 'payload'

export const TailblocksFeatureCards: Block = {
  slug: 'tailblocksFeatureCards',
  fields: [
    {
      name: 'features',
      type: 'array',
      required: true,
      minRows: 1,
      maxRows: 4,
      fields: [
        { name: 'title', type: 'text', required: true },
        { name: 'description', type: 'textarea' },
        {
          name: 'icon',
          type: 'select',
          defaultValue: 'activity',
          options: [
            { label: 'Activity', value: 'activity' },
            { label: 'User', value: 'user' },
          ],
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
    },
  ],
  labels: {
    plural: 'Tailblocks Feature Card Blocks',
    singular: 'Tailblocks Feature Cards',
  },
}
