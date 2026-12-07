import type { Block } from 'payload'

export const MagicuiAvatarCircles: Block = {
  slug: 'magicuiAvatarCircles',
  fields: [
    {
      name: 'avatars',
      type: 'array',
      required: true,
      minRows: 1,
      fields: [
        {
          name: 'image',
          type: 'upload',
          relationTo: 'media',
          required: true,
        },
        { name: 'profileUrl', type: 'text' },
      ],
    },
    {
      name: 'numPeople',
      type: 'number',
      min: 0,
    },
  ],
  labels: {
    plural: 'MagicUI Avatar Circles Blocks',
    singular: 'MagicUI Avatar Circles',
  },
}
