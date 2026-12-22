import type { Block } from 'payload';

export const RetailStoreInfo: Block = {
  slug: 'retailStoreInfo',
  labels: {
    plural: '门店信息',
    singular: '门店信息',
  },
  fields: [
    {
      name: 'heading',
      type: 'text',
      required: true,
    },
    {
      name: 'stores',
      type: 'array',
      minRows: 1,
      maxRows: 6,
      fields: [
        {
          name: 'name',
          type: 'text',
          required: true,
        },
        {
          name: 'address',
          type: 'textarea',
          required: true,
        },
        {
          name: 'hours',
          type: 'text',
          required: true,
        },
        {
          name: 'phone',
          type: 'text',
        },
      ],
    },
    {
      name: 'note',
      type: 'textarea',
    },
  ],
};
