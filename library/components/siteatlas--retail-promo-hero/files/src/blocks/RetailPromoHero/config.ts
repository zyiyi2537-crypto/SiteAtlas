import type { Block } from 'payload';

export const RetailPromoHero: Block = {
  slug: 'retailPromoHero',
  labels: {
    plural: '零售活动主视觉',
    singular: '零售活动主视觉',
  },
  fields: [
    {
      name: 'eyebrow',
      type: 'text',
    },
    {
      name: 'title',
      type: 'text',
      required: true,
    },
    {
      name: 'description',
      type: 'textarea',
    },
    {
      name: 'primaryLabel',
      type: 'text',
      required: true,
    },
    {
      name: 'primaryHref',
      type: 'text',
      required: true,
    },
    {
      name: 'secondaryLabel',
      type: 'text',
    },
    {
      name: 'secondaryHref',
      type: 'text',
    },
    {
      name: 'badge',
      type: 'text',
    },
    {
      name: 'image',
      type: 'group',
      fields: [
        {
          name: 'src',
          type: 'text',
          required: true,
        },
        {
          name: 'alt',
          type: 'text',
          required: true,
        },
        {
          name: 'kind',
          type: 'select',
          defaultValue: 'image',
          options: [
            { label: '图片', value: 'image' },
            { label: '虚拟预览', value: 'virtual' },
          ],
        },
      ],
    },
    {
      name: 'virtualLabel',
      type: 'text',
      required: true,
    },
  ],
};
