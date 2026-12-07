import type { Block } from 'payload'

export const HyperuiCodeHero: Block = {
  slug: 'hyperuiCodeHero',
  fields: [
    {
      name: 'eyebrow',
      type: 'text',
    },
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
      name: 'primaryLink',
      type: 'group',
      fields: [
        { name: 'label', type: 'text' },
        { name: 'href', type: 'text' },
      ],
    },
    {
      name: 'secondaryLink',
      type: 'group',
      fields: [
        { name: 'label', type: 'text' },
        { name: 'href', type: 'text' },
      ],
    },
    {
      name: 'installCommand',
      type: 'text',
    },
    {
      name: 'codeLabel',
      type: 'text',
    },
    {
      name: 'codeSample',
      type: 'textarea',
    },
  ],
  labels: {
    plural: 'HyperUI Code Hero Blocks',
    singular: 'HyperUI Code Hero',
  },
}
