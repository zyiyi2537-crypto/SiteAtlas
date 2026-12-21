import type { Block } from "payload";

export const GalleryCollageHero: Block = {
  slug: "galleryCollageHero",
  interfaceName: "GalleryCollageHeroBlock",
  fields: [
    {
      name: "eyebrow",
      type: "text",
      defaultValue: "GALLERY",
    },
    {
      name: "title",
      type: "text",
      required: true,
    },
    {
      name: "description",
      type: "textarea",
    },
    {
      name: "primaryLabel",
      type: "text",
      required: true,
    },
    {
      name: "primaryHref",
      type: "text",
      required: true,
    },
    {
      name: "secondaryLabel",
      type: "text",
      required: true,
    },
    {
      name: "secondaryHref",
      type: "text",
      required: true,
    },
    {
      name: "virtualLabel",
      type: "text",
      required: true,
    },
    {
      name: "images",
      type: "array",
      fields: [
        {
          name: "src",
          type: "text",
          required: true,
        },
        {
          name: "alt",
          type: "text",
          required: true,
        },
        {
          name: "kind",
          type: "select",
          defaultValue: "image",
          options: [
            { label: "图片", value: "image" },
            { label: "虚拟产品", value: "virtual" },
          ],
        },
      ],
    },
  ],
};
