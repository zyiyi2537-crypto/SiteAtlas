import type { Block } from 'payload';

export const RetailCategoryTiles: Block = {
  slug: 'retailCategoryTiles',
  labels: {
    plural: '零售分类图块',
    singular: '零售分类图块',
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
      name: 'tiles',
      type: 'array',
      minRows: 2,
      maxRows: 8,
      fields: [
        {
          name: 'name',
          type: 'text',
          required: true,
        },
        {
          name: 'note',
          type: 'text',
        },
        {
          name: 'href',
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
      ],
    },
    {
      name: 'virtualLabel',
      type: 'text',
      required: true,
    },
  ],
};
