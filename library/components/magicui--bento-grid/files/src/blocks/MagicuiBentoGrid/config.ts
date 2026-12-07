import type { Block } from 'payload'

export const MagicuiBentoGrid: Block = {
  slug: 'magicuiBentoGrid',
  fields: [
    {
      name: 'features',
      type: 'array',
      required: true,
      minRows: 1,
      maxRows: 5,
      fields: [
        { name: 'name', type: 'text', required: true },
        { name: 'description', type: 'textarea' },
        {
          name: 'icon',
          type: 'select',
          defaultValue: 'file-text',
          options: [
            { label: 'Bell', value: 'bell' },
            { label: 'Calendar', value: 'calendar' },
            { label: 'File Text', value: 'file-text' },
            { label: 'Globe', value: 'globe' },
            { label: 'Share', value: 'share-2' },
          ],
        },
        {
          name: 'image',
          type: 'upload',
          relationTo: 'media',
        },
        { name: 'href', type: 'text' },
        { name: 'cta', type: 'text' },
        {
          name: 'span',
          type: 'select',
          defaultValue: 'standard',
          options: [
            { label: 'Standard (1 column)', value: 'standard' },
            { label: 'Wide (2 columns)', value: 'wide' },
          ],
        },
      ],
    },
  ],
  labels: {
    plural: 'MagicUI Bento Grid Blocks',
    singular: 'MagicUI Bento Grid',
  },
}
