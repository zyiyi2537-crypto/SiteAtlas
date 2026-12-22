import type { Block } from 'payload';

export const GalleryExhibitionList: Block = {
  slug: 'galleryExhibitionList',
  labels: {
    plural: '展览索引',
    singular: '展览索引',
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
      name: 'exhibitions',
      type: 'array',
      fields: [
        {
          name: 'title',
          type: 'text',
          required: true,
        },
        {
          name: 'venue',
          type: 'text',
        },
        {
          name: 'dateLabel',
          type: 'text',
          required: true,
        },
        {
          name: 'status',
          type: 'select',
          options: [
            { label: '展出中', value: 'ongoing' },
            { label: '即将开幕', value: 'upcoming' },
            { label: '已闭幕', value: 'closed' },
          ],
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
