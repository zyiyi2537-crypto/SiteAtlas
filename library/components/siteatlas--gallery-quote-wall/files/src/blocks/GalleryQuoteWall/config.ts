import type { Block } from 'payload';

export const GalleryQuoteWall: Block = {
  slug: 'galleryQuoteWall',
  labels: {
    plural: '引言墙',
    singular: '引言墙',
  },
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
      name: 'quotes',
      type: 'array',
      minRows: 1,
      maxRows: 6,
      fields: [
        {
          name: 'quote',
          type: 'textarea',
          required: true,
        },
        {
          name: 'attribution',
          type: 'text',
          required: true,
        },
        {
          name: 'role',
          type: 'text',
        },
      ],
    },
  ],
};
