import type { Block } from 'payload'

export const MagicuiMeteorsHero: Block = {
  slug: 'magicuiMeteorsHero',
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
      name: 'meteorCount',
      type: 'number',
      min: 0,
      max: 60,
      defaultValue: 20,
    },
  ],
  labels: {
    plural: 'MagicUI Meteors Hero Blocks',
    singular: 'MagicUI Meteors Hero',
  },
}
