"use client";

import { useEffect, useMemo, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
  Upload,
} from "lucide-react";

import {
  assetById,
  assetUrl,
  dateText,
  fileToBase64,
  num,
  parseSpecs,
  sizeText,
  specsText,
  str,
} from "@/lib/site-admin";
import type {
  Asset,
  CmsItem,
  CollectionName,
  DraftContent,
  Product,
  SiteAdminViewProps,
} from "@/lib/site-admin";
import { STYLE_PRESETS, errMsg } from "@/lib/console";
import { Button } from "@/components/ui/button";

export const inputClass =
  "mt-2 block w-full min-w-0 rounded-2xl border border-border bg-white px-4 py-3 text-sm text-foreground shadow-sm outline-none transition placeholder:text-muted-foreground focus:border-primary focus:ring-4 focus:ring-primary/10 disabled:cursor-not-allowed disabled:opacity-60";

export const textareaClass =
  "mt-2 block w-full min-w-0 resize-y rounded-2xl border border-border bg-white px-4 py-3 text-sm text-foreground shadow-sm outline-none transition placeholder:text-muted-foreground focus:border-primary focus:ring-4 focus:ring-primary/10 disabled:cursor-not-allowed disabled:opacity-60";

export const selectClass =
  "mt-2 block w-full min-w-0 rounded-2xl border border-border bg-white px-4 py-3 text-sm text-foreground shadow-sm outline-none transition focus:border-primary focus:ring-4 focus:ring-primary/10 disabled:cursor-not-allowed disabled:opacity-60";

export const cardClass = "min-w-0 rounded-3xl border border-border bg-white p-5 sm:p-7";

export type PillTone = "neutral" | "success" | "warning" | "info";

export function Pill({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: PillTone;
}) {
  const toneClass: Record<PillTone, string> = {
    neutral: "bg-gray-100 text-gray-700",
    success: "bg-green-50 text-green-700",
    warning: "bg-amber-50 text-amber-800",
    info: "bg-blue-50 text-blue-700",
  };

  return (
    <span
      className={`inline-flex max-w-full items-center rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${toneClass[tone]}`}
    >
      {children}
    </span>
  );
}

export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <header className="mb-7 flex min-w-0 flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="break-words text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
          {title}
        </h1>
        <p className="mt-3 max-w-3xl break-words text-sm leading-6 text-muted-foreground sm:text-base">
          {description}
        </p>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </header>
  );
}

export function Field({
  label,
  hint,
  wide = false,
  children,
}: {
  label: string;
  hint?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <label className={`block min-w-0 ${wide ? "md:col-span-2" : ""}`}>
      <span className="text-sm font-medium text-foreground">{label}</span>
      {hint ? (
        <span className="mt-1 block break-words text-xs leading-5 text-muted-foreground">
          {hint}
        </span>
      ) : null}
      {children}
    </label>
  );
}

export function Pager({
  total,
  page,
  pageSize,
  onPageChange,
}: {
  total: number;
  page: number;
  pageSize: number;
  onPageChange: (nextPage: number) => void;
}) {
  if (total === 0) return null;

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(page, pageCount);

  return (
    <nav
      aria-label="分页"
      className="mt-5 flex min-w-0 flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="break-words text-sm text-muted-foreground">
        共 {total} 条 · 第 {currentPage}/{pageCount} 页
      </p>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={currentPage <= 1}
          onClick={() => onPageChange(Math.max(1, currentPage - 1))}
          aria-label="上一页"
        >
          <ChevronLeft aria-hidden="true" className="size-4" />
          上一页
        </Button>
        {Array.from({ length: pageCount }, (_, index) => index + 1).map(
          (pageNumber) => (
            <Button
              key={pageNumber}
              type="button"
              variant={pageNumber === currentPage ? "default" : "outline"}
              size="sm"
              className="min-w-9"
              aria-current={pageNumber === currentPage ? "page" : undefined}
              onClick={() => onPageChange(pageNumber)}
            >
              {pageNumber}
            </Button>
          ),
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={currentPage >= pageCount}
          onClick={() => onPageChange(Math.min(pageCount, currentPage + 1))}
          aria-label="下一页"
        >
          下一页
          <ChevronRight aria-hidden="true" className="size-4" />
        </Button>
      </div>
    </nav>
  );
}

function supportedImageFile(file: File): boolean {
  const supportedTypes = new Set([
    "image/png",
    "image/jpeg",
    "image/webp",
  ]);
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";

  return (
    supportedTypes.has(file.type) ||
    ["png", "jpg", "jpeg", "webp"].includes(extension)
  );
}

function validateImageFile(file: File): void {
  if (!supportedImageFile(file)) {
    throw new Error("图片须为 PNG、JPG 或 WebP 格式");
  }
  if (file.size > 2 * 1024 * 1024) {
    throw new Error("图片大小不能超过 2MB");
  }
}

function setNestedHomeField(
  draft: DraftContent,
  key: "heroTitle" | "heroIntro",
  value: string,
): DraftContent {
  return {
    ...draft,
    pages: {
      ...draft.pages,
      home: {
        ...draft.pages.home,
        [key]: value,
      },
    },
  };
}

function setNestedAboutIntro(
  draft: DraftContent,
  value: string,
): DraftContent {
  return {
    ...draft,
    pages: {
      ...draft.pages,
      about: {
        ...draft.pages.about,
        intro: value,
      },
    },
  };
}

function setContactField(
  draft: DraftContent,
  key: "email" | "phone" | "address",
  value: string,
): DraftContent {
  return {
    ...draft,
    contact: {
      ...draft.contact,
      [key]: value,
    },
  };
}

export function ContentView(props: SiteAdminViewProps) {
  const {
    data,
    draft,
    setDraft,
    draftDirty,
    saveDraft,
    mutate,
    toast,
    contentTab,
    setContentTab,
  } = props;
  const [busy, setBusy] = useState<string | null>(null);
  const [productFiles, setProductFiles] = useState<
    Record<string, File | undefined>
  >({});
  const [specTextByProduct, setSpecTextByProduct] = useState<
    Record<string, string>
  >({});

  const productIds = draft.products.map((product) => product.id).join("\u0000");

  useEffect(() => {
    setSpecTextByProduct(
      Object.fromEntries(
        draft.products.map((product) => [
          product.id,
          specsText(product.specs),
        ]),
      ),
    );
  }, [productIds]);

  async function run(action: () => Promise<void>): Promise<void> {
    if (busy) return;

    setBusy("action");
    try {
      await action();
    } catch (error) {
      toast(errMsg(error), true);
    } finally {
      setBusy(null);
    }
  }

  function updateProduct(id: string, patch: Partial<Product>): void {
    setDraft({
      ...draft,
      products: draft.products.map((product) =>
        product.id === id ? { ...product, ...patch } : product,
      ),
    });
  }

  function addProduct(): void {
    const product: Product = {
      id: `prod_${Date.now().toString(36)}`,
      name: "",
      description: "",
      specs: [],
      imageAssetId: "",
      imageKind: "",
      imageAlt: "",
    };

    setDraft({
      ...draft,
      products: [...draft.products, product],
    });
    setContentTab("products");
  }

  function removeProduct(product: Product): void {
    if (
      !window.confirm(
        `删除产品「${product.name || "未命名产品"}」？保存草稿并重新发布后，线上才会移除。`,
      )
    ) {
      return;
    }

    setDraft({
      ...draft,
      products: draft.products.filter((item) => item.id !== product.id),
    });
    setProductFiles((current) => {
      const next = { ...current };
      delete next[product.id];
      return next;
    });
    setSpecTextByProduct((current) => {
      const next = { ...current };
      delete next[product.id];
      return next;
    });
  }

  function uploadProductImage(product: Product): void {
    const file = productFiles[product.id];

    void run(async () => {
      if (!file) throw new Error("请先选择图片文件");
      validateImageFile(file);

      const kind = product.imageKind === "virtual" ? "virtual" : "real";
      await saveDraft();
      await mutate(
        `${props.apiBase}/products/${encodeURIComponent(product.id)}/image`,
        {
          method: "POST",
          body: {
            dataBase64: await fileToBase64(file),
            fileName: file.name,
            kind,
            alt: product.imageAlt.trim(),
          },
        },
        kind === "virtual"
          ? "虚拟图片已写入草稿（带标注）"
          : "真实照片已写入草稿，重新发布后虚拟标注消失",
      );
      setProductFiles((current) => ({
        ...current,
        [product.id]: undefined,
      }));
    });
  }

  const pageTabClass = (active: boolean) =>
    `rounded-full px-4 py-2 text-sm font-medium transition ${
      active
        ? "bg-white text-foreground shadow-sm"
        : "text-muted-foreground hover:text-foreground"
    }`;

  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        title="内容管理"
        description="页面、产品与文章都在草稿里编辑；保存不会影响线上站点，发布走工作台的发布流程。"
        action={
          <Button
            type="button"
            disabled={busy !== null}
            onClick={() =>
              void run(async () => {
                await saveDraft();
                toast("草稿已保存，线上站点不受影响");
              })
            }
          >
            保存草稿{draftDirty ? "（有未保存修改）" : ""}
          </Button>
        }
      />

      <div
        className="inline-flex max-w-full flex-wrap gap-1 rounded-full border border-border bg-gray-100/80 p-1"
        role="tablist"
        aria-label="内容管理分类"
      >
        <button
          type="button"
          role="tab"
          aria-selected={contentTab === "pages"}
          className={pageTabClass(contentTab === "pages")}
          disabled={busy !== null}
          onClick={() => setContentTab("pages")}
        >
          页面编辑
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={contentTab === "products"}
          className={pageTabClass(contentTab === "products")}
          disabled={busy !== null}
          onClick={() => setContentTab("products")}
        >
          产品（{draft.products.length}）
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={contentTab === "articles"}
          className={pageTabClass(contentTab === "articles")}
          disabled={busy !== null}
          onClick={() => setContentTab("articles")}
        >
          文章（{data.cms.articles.length}）
        </button>
      </div>

      <fieldset
        disabled={busy !== null}
        className="m-0 min-w-0 space-y-6 border-0 p-0"
      >
        {contentTab === "pages" ? (
          <div className="grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-2">
            <section className={cardClass}>
              <h2 className="mb-5 text-xl font-semibold text-foreground">
                首页
              </h2>
              <div className="space-y-5">
                <Field label="公司名称">
                  <input
                    className={inputClass}
                    value={draft.companyName}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        companyName: event.currentTarget.value,
                      })
                    }
                  />
                </Field>
                <Field label="品牌标识文字">
                  <input
                    className={inputClass}
                    value={draft.brandLogoText}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        brandLogoText: event.currentTarget.value,
                      })
                    }
                  />
                </Field>
                <Field label="首页主标题" hint="留空则用公司名称">
                  <input
                    className={inputClass}
                    value={draft.pages.home.heroTitle}
                    onChange={(event) =>
                      setDraft(
                        setNestedHomeField(
                          draft,
                          "heroTitle",
                          event.currentTarget.value,
                        ),
                      )
                    }
                  />
                </Field>
                <Field label="首页介绍">
                  <textarea
                    className={textareaClass}
                    rows={4}
                    value={draft.pages.home.heroIntro}
                    onChange={(event) =>
                      setDraft(
                        setNestedHomeField(
                          draft,
                          "heroIntro",
                          event.currentTarget.value,
                        ),
                      )
                    }
                  />
                </Field>
                <Field
                  label="卖点"
                  hint="每行一条，建议 3–5 条"
                >
                  <textarea
                    className={textareaClass}
                    rows={4}
                    value={draft.sellingPoints.join("\n")}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        sellingPoints: event.currentTarget.value.split(/\r?\n/),
                      })
                    }
                  />
                </Field>
              </div>
            </section>

            <section className={cardClass}>
              <h2 className="mb-5 text-xl font-semibold text-foreground">
                关于我们与联系方式
              </h2>
              <div className="space-y-5">
                <Field label="关于我们介绍">
                  <textarea
                    className={textareaClass}
                    rows={5}
                    value={draft.pages.about.intro}
                    onChange={(event) =>
                      setDraft(
                        setNestedAboutIntro(draft, event.currentTarget.value),
                      )
                    }
                  />
                </Field>
                <Field label="目标客户">
                  <input
                    className={inputClass}
                    value={draft.audience}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        audience: event.currentTarget.value,
                      })
                    }
                  />
                </Field>
                <Field label="联系邮箱">
                  <input
                    className={inputClass}
                    type="email"
                    value={draft.contact.email}
                    onChange={(event) =>
                      setDraft(
                        setContactField(
                          draft,
                          "email",
                          event.currentTarget.value,
                        ),
                      )
                    }
                  />
                </Field>
                <Field label="联系电话">
                  <input
                    className={inputClass}
                    value={draft.contact.phone}
                    onChange={(event) =>
                      setDraft(
                        setContactField(
                          draft,
                          "phone",
                          event.currentTarget.value,
                        ),
                      )
                    }
                  />
                </Field>
                <Field label="公司地址">
                  <input
                    className={inputClass}
                    value={draft.contact.address}
                    onChange={(event) =>
                      setDraft(
                        setContactField(
                          draft,
                          "address",
                          event.currentTarget.value,
                        ),
                      )
                    }
                  />
                </Field>
                <Field label="禁止出现的内容" hint="无禁忌请填「无」">
                  <input
                    className={inputClass}
                    value={draft.forbiddenContent}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        forbiddenContent: event.currentTarget.value,
                      })
                    }
                  />
                </Field>
              </div>
            </section>
          </div>
        ) : contentTab === "products" ? (
          <section className={cardClass}>
            <div className="mb-4 flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-xl font-semibold text-foreground">产品</h2>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={addProduct}
              >
                <Plus aria-hidden="true" className="size-4" />
                添加产品
              </Button>
            </div>
            <p className="mb-5 break-words text-sm leading-6 text-muted-foreground">
              虚拟图片会带「虚拟产品仅供浏览」标注；换成真实照片并重新发布后标注消失。不要把虚拟图当作真实产品照片。
            </p>

            {draft.products.length ? (
              <div className="space-y-5">
                {draft.products.map((product) => {
                  const imageAsset = assetById(data, product.imageAssetId);
                  const specValue =
                    specTextByProduct[product.id] ??
                    specsText(product.specs);

                  return (
                    <article
                      key={product.id}
                      className="min-w-0 rounded-2xl border border-border p-4 sm:p-5"
                    >
                      <div className="mb-4 flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <h3 className="min-w-0 break-words text-lg font-semibold text-foreground">
                          {product.name || "未命名产品"}
                        </h3>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="self-start text-red-600 hover:text-red-700 sm:self-auto"
                          onClick={() => removeProduct(product)}
                        >
                          <Trash2 aria-hidden="true" className="size-4" />
                          删除产品
                        </Button>
                      </div>

                      <div className="mb-5 flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start">
                        <div className="relative h-32 w-full shrink-0 overflow-hidden rounded-2xl bg-gray-100 sm:w-40">
                          {imageAsset ? (
                            <img
                              className="h-full w-full object-cover"
                              alt={product.imageAlt || product.name}
                              src={assetUrl(data, imageAsset)}
                              loading="lazy"
                            />
                          ) : (
                            <span className="flex h-full w-full items-center justify-center px-3 text-center text-sm text-muted-foreground">
                              暂无图片
                            </span>
                          )}
                          {product.imageKind === "virtual" ? (
                            <span className="absolute inset-x-2 bottom-2 rounded-full bg-black/75 px-2 py-1 text-center text-xs font-medium text-white">
                              虚拟产品仅供浏览
                            </span>
                          ) : null}
                        </div>

                        <div className="min-w-0 flex-1 space-y-4">
                          <Field label="产品图片类型">
                            <select
                              className={selectClass}
                              value={product.imageKind}
                              onChange={(event) => {
                                const value = event.currentTarget.value;
                                updateProduct(product.id, {
                                  imageKind:
                                    value === "real" || value === "virtual"
                                      ? value
                                      : "",
                                });
                              }}
                            >
                              <option value="real">真实照片</option>
                              <option value="virtual">
                                虚拟图片（标注「虚拟产品仅供浏览」）
                              </option>
                              <option value="">暂无图片</option>
                            </select>
                          </Field>
                          <Field
                            label="上传 / 替换图片（PNG/JPG/WebP，≤2MB）"
                          >
                            <input
                              className={`${inputClass} file:mr-3 file:rounded-full file:border-0 file:bg-gray-100 file:px-3 file:py-2 file:text-sm`}
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              onChange={(event) =>
                                setProductFiles((current) => ({
                                  ...current,
                                  [product.id]:
                                    event.currentTarget.files?.[0],
                                }))
                              }
                            />
                          </Field>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busy !== null}
                            onClick={() => uploadProductImage(product)}
                          >
                            <Upload aria-hidden="true" className="size-4" />
                            上传并替换草稿图片
                          </Button>
                          <p className="break-words text-xs leading-5 text-muted-foreground">
                            替换只改草稿；重新生成、确认并发布后线上图片与标注才会更新。上传真实照片并选「真实照片」后，虚拟标注会消失。
                          </p>
                        </div>
                      </div>

                      <div className="space-y-5">
                        <Field label="产品名称">
                          <input
                            className={inputClass}
                            value={product.name}
                            onChange={(event) =>
                              updateProduct(product.id, {
                                name: event.currentTarget.value,
                              })
                            }
                          />
                        </Field>
                        <Field label="产品介绍">
                          <textarea
                            className={textareaClass}
                            rows={3}
                            value={product.description}
                            onChange={(event) =>
                              updateProduct(product.id, {
                                description: event.currentTarget.value,
                              })
                            }
                          />
                        </Field>
                        <Field
                          label="规格参数"
                          hint="每行一条，格式：名称：值"
                        >
                          <textarea
                            className={textareaClass}
                            rows={3}
                            value={specValue}
                            onChange={(event) => {
                              const value = event.currentTarget.value;
                              setSpecTextByProduct((current) => ({
                                ...current,
                                [product.id]: value,
                              }));
                              updateProduct(product.id, {
                                specs: parseSpecs(value, product.specs),
                              });
                            }}
                          />
                        </Field>
                        <Field label="图片说明（alt）">
                          <input
                            className={inputClass}
                            value={product.imageAlt}
                            onChange={(event) =>
                              updateProduct(product.id, {
                                imageAlt: event.currentTarget.value,
                              })
                            }
                          />
                        </Field>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-border px-5 py-10 text-center">
                <p className="font-medium text-foreground">暂无产品</p>
                <p className="mt-2 break-words text-sm text-muted-foreground">
                  点击「添加产品」补充产品名称、介绍与规格。
                </p>
              </div>
            )}
          </section>
        ) : (
          <CollectionView name="articles" {...props} />
        )}
      </fieldset>
    </div>
  );
}

interface CollectionDefinition {
  label: string;
  singular: string;
  intro: string;
  columns: string[];
}

const COLLECTIONS: Record<CollectionName, CollectionDefinition> = {
  articles: {
    label: "文章",
    singular: "文章",
      intro:
      "文章保存在草稿中；状态设为「待发布」且整站重新生成、确认、发布后，访客才能看到。「定时」只保存在草稿，到期需手动释放，不会自动上线。",
    columns: ["标题", "栏目", "标签", "状态", "更新时间"],
  },
  columns: {
    label: "栏目管理",
    singular: "栏目",
    intro:
      "栏目用来组织文章与站点导航；隐藏的栏目不会出现在对外站点中。排序数字越小越靠前。",
    columns: ["栏目名称", "地址标识", "排序", "显示", "更新时间"],
  },
  tags: {
    label: "标签管理",
    singular: "标签",
    intro: "标签用于给文章分类检索；在文章编辑里填写同名标签即可关联。",
    columns: ["标签名称", "使用文章数", "更新时间"],
  },
  links: {
    label: "友情链接",
    singular: "友情链接",
    intro:
      "显示在站点页脚等位置的外部链接；只添加您确认过的合作方地址。排序数字越小越靠前。",
    columns: ["名称", "链接地址", "排序", "显示", "更新时间"],
  },
  banners: {
    label: "广告管理",
    singular: "横幅",
    intro:
      "首页横幅（Banner）广告位；图片从媒体库选择，虚拟图片请勿冒充真实产品或场景。排序数字越小越靠前。",
    columns: ["横幅", "标题", "跳转链接", "排序", "显示"],
  },
};

type CmsFormValues = Record<string, string | boolean>;

interface CmsEditing {
  id: string | null;
  values: CmsFormValues;
}

function defaultCmsValues(name: CollectionName): CmsFormValues {
  switch (name) {
    case "articles":
      return {
        title: "",
        slug: "",
        columnId: "",
        tags: "",
        status: "draft",
        scheduledAt: "",
        summary: "",
        body: "",
        coverAssetId: "",
      };
    case "columns":
      return { name: "", slug: "", sort: "0", visible: true };
    case "tags":
      return { name: "" };
    case "links":
      return { name: "", url: "", sort: "0", visible: true };
    case "banners":
      return {
        title: "",
        subtitle: "",
        assetId: "",
        linkUrl: "",
        sort: "0",
        visible: true,
      };
  }
}

function cmsValuesFromItem(
  name: CollectionName,
  item: CmsItem,
): CmsFormValues {
  const text = (key: string) => str(item[key]);
  const sort = (item.sort ?? 0).toString();

  switch (name) {
    case "articles":
      return {
        title: text("title"),
        slug: text("slug"),
        columnId: text("columnId"),
        tags: Array.isArray(item.tags)
          ? item.tags.map((tag) => str(tag)).join("，")
          : "",
        status: ["published", "scheduled"].includes(str(item.status))
          ? str(item.status)
          : "draft",
        scheduledAt: str(item.scheduledAt).slice(0, 16),
        summary: text("summary"),
        body: text("body"),
        coverAssetId: text("coverAssetId"),
      };
    case "columns":
      return {
        name: text("name"),
        slug: text("slug"),
        sort,
        visible: item.visible !== false,
      };
    case "tags":
      return { name: text("name") };
    case "links":
      return {
        name: text("name"),
        url: text("url"),
        sort,
        visible: item.visible !== false,
      };
    case "banners":
      return {
        title: text("title"),
        subtitle: text("subtitle"),
        assetId: text("assetId"),
        linkUrl: text("linkUrl"),
        sort,
        visible: item.visible !== false,
      };
  }
}

function cmsValueText(values: CmsFormValues, key: string): string {
  const value = values[key];
  return typeof value === "string" ? value : "";
}

function cmsValueChecked(values: CmsFormValues, key: string): boolean {
  return values[key] === true;
}

function collectCmsValues(
  name: CollectionName,
  values: CmsFormValues,
): Record<string, unknown> {
  const text = (key: string) => cmsValueText(values, key);
  const sort = Number(text("sort")) || 0;
  const visible = cmsValueChecked(values, "visible");

  switch (name) {
    case "articles":
      return {
        title: text("title").trim(),
        slug: text("slug").trim().toLowerCase(),
        columnId: text("columnId"),
        tags: text("tags")
          .split(/[,，、]/)
          .map((tag) => tag.trim())
          .filter(Boolean),
        status: text("status"),
        scheduledAt:
          text("status") === "scheduled" && text("scheduledAt")
            ? new Date(text("scheduledAt")).toISOString()
            : "",
        summary: text("summary").trim(),
        body: text("body"),
        coverAssetId: text("coverAssetId"),
      };
    case "columns":
      return {
        name: text("name").trim(),
        slug: text("slug").trim().toLowerCase(),
        sort,
        visible,
      };
    case "tags":
      return { name: text("name").trim() };
    case "links":
      return {
        name: text("name").trim(),
        url: text("url").trim(),
        sort,
        visible,
      };
    case "banners":
      return {
        title: text("title").trim(),
        subtitle: text("subtitle").trim(),
        assetId: text("assetId"),
        linkUrl: text("linkUrl").trim(),
        sort,
        visible,
      };
  }
}

function assetOptionLabel(asset: Asset): string {
  return `${asset.originalName || asset.fileName}${
    asset.kind === "virtual" ? "（虚拟图）" : ""
  }`;
}

function collectionItemName(name: CollectionName, item: CmsItem): string {
  switch (name) {
    case "articles":
      return str(item.title) || "未命名文章";
    case "columns":
    case "tags":
    case "links":
      return str(item.name);
    case "banners":
      return str(item.title) || "未命名横幅";
  }
}

function CollectionCells({
  name,
  item,
  data,
}: {
  name: CollectionName;
  item: CmsItem;
  data: SiteAdminViewProps["data"];
}) {
  const columnName =
    data.cms.columns.find((column) => column.id === item.columnId)?.name ??
    "未分类";

  switch (name) {
    case "articles": {
      const tags = Array.isArray(item.tags)
        ? item.tags.map((tag) => str(tag)).filter(Boolean)
        : [];

      return (
        <>
          <td className="min-w-44">
            <strong className="break-words font-semibold text-foreground">
              {str(item.title) || "未命名文章"}
            </strong>
            {item.slug ? (
              <div className="mt-1 break-words text-xs text-muted-foreground">
                /{str(item.slug)}
              </div>
            ) : null}
          </td>
          <td className="break-words">{str(columnName) || "未分类"}</td>
          <td>
            <div className="flex min-w-24 flex-wrap gap-1.5">
              {tags.length
                ? tags.map((tag) => (
                    <Pill key={tag} tone="info">
                      {tag}
                    </Pill>
                  ))
                : "—"}
            </div>
          </td>
          <td>
            {item.status === "published" ? (
              <Pill tone="success">待发布</Pill>
            ) : item.status === "scheduled" ? (
              <Pill tone="info">定时 {dateText(item.scheduledAt)}</Pill>
            ) : (
              <Pill tone="warning">草稿</Pill>
            )}
          </td>
          <td className="whitespace-nowrap text-muted-foreground">
            {dateText(item.updatedAt)}
          </td>
        </>
      );
    }
    case "columns":
      return (
        <>
          <td>
            <strong className="break-words font-semibold text-foreground">
              {str(item.name)}
            </strong>
          </td>
          <td className="break-words">
            {item.slug ? `/${str(item.slug)}` : "—"}
          </td>
          <td>{num(item.sort)}</td>
          <td>
            {item.visible ? (
              <Pill tone="success">显示</Pill>
            ) : (
              <Pill>隐藏</Pill>
            )}
          </td>
          <td className="whitespace-nowrap text-muted-foreground">
            {dateText(item.updatedAt)}
          </td>
        </>
      );
    case "tags": {
      const tagName = str(item.name);
      const usageCount = data.cms.articles.filter((article) =>
        Array.isArray(article.tags)
          ? article.tags.some((tag) => str(tag) === tagName)
          : false,
      ).length;

      return (
        <>
          <td>
            <Pill tone="info">{tagName}</Pill>
          </td>
          <td>{usageCount}</td>
          <td className="whitespace-nowrap text-muted-foreground">
            {dateText(item.updatedAt)}
          </td>
        </>
      );
    }
    case "links":
      return (
        <>
          <td>
            <strong className="break-words font-semibold text-foreground">
              {str(item.name)}
            </strong>
          </td>
          <td className="max-w-72 break-words">
            {item.url ? (
              <a
                className="break-all text-primary underline-offset-4 hover:underline"
                href={str(item.url)}
                target="_blank"
                rel="noopener noreferrer"
              >
                {str(item.url)}
              </a>
            ) : (
              "—"
            )}
          </td>
          <td>{num(item.sort)}</td>
          <td>
            {item.visible ? (
              <Pill tone="success">显示</Pill>
            ) : (
              <Pill>隐藏</Pill>
            )}
          </td>
          <td className="whitespace-nowrap text-muted-foreground">
            {dateText(item.updatedAt)}
          </td>
        </>
      );
    case "banners": {
      const asset = assetById(data, item.assetId);

      return (
        <>
          <td>
            {asset ? (
              <span className="relative block h-14 w-24 overflow-hidden rounded-xl bg-gray-100">
                <img
                  className="h-full w-full object-cover"
                  alt={str(item.title)}
                  src={assetUrl(data, asset)}
                  loading="lazy"
                />
                {asset.kind === "virtual" ? (
                  <span className="absolute inset-x-1 bottom-1 rounded-full bg-black/75 px-1 py-0.5 text-center text-[10px] text-white">
                    虚拟图片
                  </span>
                ) : null}
              </span>
            ) : (
              <span className="text-sm text-muted-foreground">未选图片</span>
            )}
          </td>
          <td className="min-w-36">
            <strong className="break-words font-semibold text-foreground">
              {str(item.title) || "未命名横幅"}
            </strong>
            {item.subtitle ? (
              <div className="mt-1 break-words text-xs text-muted-foreground">
                {str(item.subtitle)}
              </div>
            ) : null}
          </td>
          <td className="max-w-56 break-all">{str(item.linkUrl) || "—"}</td>
          <td>{num(item.sort)}</td>
          <td>
            {item.visible ? (
              <Pill tone="success">显示</Pill>
            ) : (
              <Pill>隐藏</Pill>
            )}
          </td>
        </>
      );
    }
  }
}

export function CollectionView(
  props: SiteAdminViewProps & {
    name: CollectionName;
    withHead?: boolean;
  },
) {
  const { data, name, withHead = false, apiBase, mutate, toast } = props;
  const definition = COLLECTIONS[name];
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<CmsEditing | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [bulkChoice, setBulkChoice] = useState(
    name === "articles" ? "status:published" : name === "tags" ? "delete" : "visible:true",
  );

  const items = useMemo(
    () =>
      [...data.cms[name]].sort(
        (left, right) =>
          num(left.sort) - num(right.sort) ||
          str(right.updatedAt).localeCompare(str(left.updatedAt)),
      ),
    [data.cms, name],
  );

  useEffect(() => {
    setPage(1);
    setEditing(null);
    setSelected(new Set());
  }, [name]);

  const pageCount = Math.max(1, Math.ceil(items.length / 10));
  const currentPage = Math.min(page, pageCount);
  const pageItems = items.slice((currentPage - 1) * 10, currentPage * 10);

  async function run(action: () => Promise<void>): Promise<void> {
    if (busy) return;

    setBusy(true);
    try {
      await action();
    } catch (error) {
      toast(errMsg(error), true);
    } finally {
      setBusy(false);
    }
  }

  function beginCreate(): void {
    setEditing({
      id: null,
      values: defaultCmsValues(name),
    });
  }

  function beginEdit(item: CmsItem): void {
    setEditing({
      id: item.id,
      values: cmsValuesFromItem(name, item),
    });
  }

  function setValue(key: string, value: string | boolean): void {
    setEditing((current) =>
      current
        ? {
            ...current,
            values: {
              ...current.values,
              [key]: value,
            },
          }
        : current,
    );
  }

  function submitCms(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const current = editing;
    if (!current) return;

    void run(async () => {
      const body = collectCmsValues(name, current.values);
      const id = current.id;
      await mutate(
        id
          ? `${apiBase}/cms/${name}/${encodeURIComponent(id)}`
          : `${apiBase}/cms/${name}`,
        {
          method: id ? "PUT" : "POST",
          body,
        },
        id
          ? `${definition.singular}已保存（草稿）`
          : `${definition.singular}已创建（草稿）`,
      );
      setEditing(null);
    });
  }

  function deleteItem(item: CmsItem): void {
    const itemName = collectionItemName(name, item);
    if (
      !window.confirm(
        `删除${definition.singular}「${itemName}」？删除只改草稿，重新发布后对外生效。`,
      )
    ) {
      return;
    }

    void run(async () => {
      await mutate(
        `${apiBase}/cms/${name}/${encodeURIComponent(item.id)}`,
        { method: "DELETE" },
        `${definition.singular}已删除（草稿）`,
      );
      if (editing?.id === item.id) setEditing(null);
    });
  }

  function toggleSelected(id: string, checked: boolean): void {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function runBulk(): void {
    const ids = [...selected];
    if (!ids.length) return;
    const [action, value] = bulkChoice.split(":");
    if (
      action === "delete" &&
      !window.confirm(
        `批量删除所选 ${ids.length} 条${definition.singular}？删除只改草稿，可在最近操作中撤销。`,
      )
    ) {
      return;
    }
    const fields =
      action === "status"
        ? { status: value }
        : action === "visible"
          ? { visible: value === "true" }
          : {};
    void run(async () => {
      await mutate(
        `${apiBase}/cms/${name}/bulk`,
        { method: "POST", body: { action, ids, fields } },
        "批量操作已执行（草稿），可在最近操作中撤销",
      );
      setSelected(new Set());
    });
  }

  const bulkActions: Array<[string, string]> =
    name === "articles"
      ? [
          ["status:draft", "批量设为草稿"],
          ["status:published", "批量设为待发布"],
          ["delete", "批量删除"],
        ]
      : name === "tags"
        ? [["delete", "批量删除"]]
        : [
            ["visible:true", "批量显示"],
            ["visible:false", "批量隐藏"],
            ["delete", "批量删除"],
          ];
  const operations = data.cmsOperations.filter(
    (op) => op.collection === name,
  );

  const currentValues = editing?.values ?? {};
  const valueText = (key: string) => cmsValueText(currentValues, key);

  const editor =
    editing !== null ? (
      <section className={`${cardClass} space-y-5`}>
        <h2 className="text-xl font-semibold text-foreground">
          {editing.id ? `编辑${definition.singular}` : `新增${definition.singular}`}
        </h2>
        <form onSubmit={submitCms}>
          <fieldset
            disabled={busy}
            className="m-0 min-w-0 space-y-5 border-0 p-0"
          >
            <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
              {name === "articles" ? (
                <>
                  <Field label="标题" wide>
                    <input
                      className={inputClass}
                      name="title"
                      required
                      value={valueText("title")}
                      onChange={(event) =>
                        setValue("title", event.currentTarget.value)
                      }
                    />
                  </Field>
                  <Field
                    label="地址标识（slug）"
                    hint="小写字母、数字与连字符，如 company-news"
                  >
                    <input
                      className={inputClass}
                      name="slug"
                      value={valueText("slug")}
                      onChange={(event) =>
                        setValue("slug", event.currentTarget.value)
                      }
                    />
                  </Field>
                  <Field label="所属栏目">
                    <select
                      className={selectClass}
                      name="columnId"
                      value={valueText("columnId")}
                      onChange={(event) =>
                        setValue("columnId", event.currentTarget.value)
                      }
                    >
                      <option value="">未分类</option>
                      {data.cms.columns.map((column) => (
                        <option key={column.id} value={column.id}>
                          {str(column.name)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="标签" hint="多个标签用逗号分隔">
                    <input
                      className={inputClass}
                      name="tags"
                      value={valueText("tags")}
                      onChange={(event) =>
                        setValue("tags", event.currentTarget.value)
                      }
                    />
                  </Field>
                  <Field label="状态">
                    <select
                      className={selectClass}
                      name="status"
                      value={valueText("status")}
                      onChange={(event) =>
                        setValue("status", event.currentTarget.value)
                      }
                    >
                      <option value="draft">草稿（不对外）</option>
                      <option value="scheduled">
                        定时（草稿，到期手动释放）
                      </option>
                      <option value="published">
                        待发布（随整站发布上线）
                      </option>
                    </select>
                  </Field>
                  <Field
                    label="定时时间"
                    hint="仅「定时」时填写；到时不会自动上线，需在后台释放并走发布流程"
                  >
                    <input
                      className={inputClass}
                      type="datetime-local"
                      name="scheduledAt"
                      value={valueText("scheduledAt")}
                      onChange={(event) =>
                        setValue("scheduledAt", event.currentTarget.value)
                      }
                    />
                  </Field>
                  <Field label="摘要" wide>
                    <textarea
                      className={textareaClass}
                      name="summary"
                      rows={2}
                      value={valueText("summary")}
                      onChange={(event) =>
                        setValue("summary", event.currentTarget.value)
                      }
                    />
                  </Field>
                  <Field label="正文" wide>
                    <textarea
                      className={textareaClass}
                      name="body"
                      rows={10}
                      value={valueText("body")}
                      onChange={(event) =>
                        setValue("body", event.currentTarget.value)
                      }
                    />
                  </Field>
                  <Field label="封面图片">
                    <select
                      className={selectClass}
                      name="coverAssetId"
                      value={valueText("coverAssetId")}
                      onChange={(event) =>
                        setValue("coverAssetId", event.currentTarget.value)
                      }
                    >
                      <option value="">不选择图片</option>
                      {data.assets.map((asset) => (
                        <option key={asset.id} value={asset.id}>
                          {assetOptionLabel(asset)}
                        </option>
                      ))}
                    </select>
                  </Field>
                </>
              ) : null}

              {name === "columns" ? (
                <>
                  <Field label="栏目名称">
                    <input
                      className={inputClass}
                      name="name"
                      required
                      value={valueText("name")}
                      onChange={(event) =>
                        setValue("name", event.currentTarget.value)
                      }
                    />
                  </Field>
                  <Field
                    label="地址标识（slug）"
                    hint="小写字母、数字与连字符"
                  >
                    <input
                      className={inputClass}
                      name="slug"
                      value={valueText("slug")}
                      onChange={(event) =>
                        setValue("slug", event.currentTarget.value)
                      }
                    />
                  </Field>
                  <Field label="排序">
                    <input
                      className={inputClass}
                      name="sort"
                      type="number"
                      value={valueText("sort")}
                      onChange={(event) =>
                        setValue("sort", event.currentTarget.value)
                      }
                    />
                  </Field>
                  <label className="flex min-w-0 items-center gap-3 self-end rounded-2xl border border-border px-4 py-3 text-sm text-foreground">
                    <input
                      className="size-4 accent-primary"
                      type="checkbox"
                      name="visible"
                      checked={cmsValueChecked(currentValues, "visible")}
                      onChange={(event) =>
                        setValue("visible", event.currentTarget.checked)
                      }
                    />
                    在站点中显示
                  </label>
                </>
              ) : null}

              {name === "tags" ? (
                <Field label="标签名称" wide>
                  <input
                    className={inputClass}
                    name="name"
                    required
                    value={valueText("name")}
                    onChange={(event) =>
                      setValue("name", event.currentTarget.value)
                    }
                  />
                </Field>
              ) : null}

              {name === "links" ? (
                <>
                  <Field label="名称">
                    <input
                      className={inputClass}
                      name="name"
                      required
                      value={valueText("name")}
                      onChange={(event) =>
                        setValue("name", event.currentTarget.value)
                      }
                    />
                  </Field>
                  <Field label="链接地址">
                    <input
                      className={inputClass}
                      name="url"
                      type="url"
                      required
                      placeholder="https://…"
                      value={valueText("url")}
                      onChange={(event) =>
                        setValue("url", event.currentTarget.value)
                      }
                    />
                  </Field>
                  <Field label="排序">
                    <input
                      className={inputClass}
                      name="sort"
                      type="number"
                      value={valueText("sort")}
                      onChange={(event) =>
                        setValue("sort", event.currentTarget.value)
                      }
                    />
                  </Field>
                  <label className="flex min-w-0 items-center gap-3 self-end rounded-2xl border border-border px-4 py-3 text-sm text-foreground">
                    <input
                      className="size-4 accent-primary"
                      type="checkbox"
                      name="visible"
                      checked={cmsValueChecked(currentValues, "visible")}
                      onChange={(event) =>
                        setValue("visible", event.currentTarget.checked)
                      }
                    />
                    在站点中显示
                  </label>
                </>
              ) : null}

              {name === "banners" ? (
                <>
                  <Field label="标题">
                    <input
                      className={inputClass}
                      name="title"
                      required
                      value={valueText("title")}
                      onChange={(event) =>
                        setValue("title", event.currentTarget.value)
                      }
                    />
                  </Field>
                  <Field label="副标题">
                    <input
                      className={inputClass}
                      name="subtitle"
                      value={valueText("subtitle")}
                      onChange={(event) =>
                        setValue("subtitle", event.currentTarget.value)
                      }
                    />
                  </Field>
                  <Field
                    label="横幅图片"
                    hint="从媒体库选择；没有图片先去媒体库上传"
                  >
                    <select
                      className={selectClass}
                      name="assetId"
                      value={valueText("assetId")}
                      onChange={(event) =>
                        setValue("assetId", event.currentTarget.value)
                      }
                    >
                      <option value="">不选择图片</option>
                      {data.assets.map((asset) => (
                        <option key={asset.id} value={asset.id}>
                          {assetOptionLabel(asset)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="跳转链接" hint="可留空">
                    <input
                      className={inputClass}
                      name="linkUrl"
                      placeholder="https://… 或 /products"
                      value={valueText("linkUrl")}
                      onChange={(event) =>
                        setValue("linkUrl", event.currentTarget.value)
                      }
                    />
                  </Field>
                  <Field label="排序">
                    <input
                      className={inputClass}
                      name="sort"
                      type="number"
                      value={valueText("sort")}
                      onChange={(event) =>
                        setValue("sort", event.currentTarget.value)
                      }
                    />
                  </Field>
                  <label className="flex min-w-0 items-center gap-3 self-end rounded-2xl border border-border px-4 py-3 text-sm text-foreground">
                    <input
                      className="size-4 accent-primary"
                      type="checkbox"
                      name="visible"
                      checked={cmsValueChecked(currentValues, "visible")}
                      onChange={(event) =>
                        setValue("visible", event.currentTarget.checked)
                      }
                    />
                    在站点中显示
                  </label>
                </>
              ) : null}
            </div>

            <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center">
              <Button type="submit" disabled={busy}>
                {editing.id ? "保存修改" : `创建${definition.singular}`}
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => setEditing(null)}
              >
                取消
              </Button>
              <span className="break-words text-xs leading-5 text-muted-foreground">
                保存只改草稿，整站重新发布后对外生效。
              </span>
            </div>
          </fieldset>
        </form>
      </section>
    ) : null;

  const table = (
    <section className={cardClass}>
      <div className="mb-5 flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="break-words text-xl font-semibold text-foreground">
          {definition.label}（{items.length}）
        </h2>
        <Button
          type="button"
          size="sm"
          disabled={busy}
          onClick={beginCreate}
        >
          <Plus aria-hidden="true" className="size-4" />
          新增{definition.singular}
        </Button>
      </div>

      {items.length ? (
        <>
          <div className="mb-4 flex min-w-0 flex-wrap items-center gap-3">
            <span className="text-sm text-muted-foreground">
              已选 {selected.size} 条（批量操作整批校验、整批执行，可撤销）
            </span>
            <select
              className={`${selectClass} w-auto`}
              aria-label="批量操作"
              value={bulkChoice}
              onChange={(event) => setBulkChoice(event.currentTarget.value)}
            >
              {bulkActions.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy || selected.size === 0}
              onClick={runBulk}
            >
              执行批量操作
            </Button>
            {name === "articles" && num(data.scheduling.scheduled) > 0 ? (
              <>
                <span className="text-sm text-muted-foreground">
                  定时文章 {num(data.scheduling.scheduled)} 篇 · 已到期{" "}
                  {num(data.scheduling.due)} 篇（不会自动上线）
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy || num(data.scheduling.due) === 0}
                  onClick={() =>
                    void run(async () => {
                      await mutate(
                        `${apiBase}/cms/articles/release-due`,
                        { method: "POST", body: {} },
                        "到期文章已设为待发布（草稿），仍需生成、确认并发布整站",
                      );
                    })
                  }
                >
                  释放到期文章为待发布
                </Button>
              </>
            ) : null}
          </div>
          <div className="min-w-0 overflow-x-auto rounded-2xl border border-border">
            <table className="w-full min-w-[720px] border-collapse text-left text-sm">
              <thead className="bg-gray-50 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-3" aria-label="选择" />
                  {definition.columns.map((column) => (
                    <th key={column} className="px-4 py-3">
                      {column}
                    </th>
                  ))}
                  <th className="px-4 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {pageItems.map((item) => (
                  <tr key={item.id} className="align-middle">
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        aria-label="选择该条"
                        checked={selected.has(item.id)}
                        onChange={(event) =>
                          toggleSelected(item.id, event.currentTarget.checked)
                        }
                      />
                    </td>
                    <CollectionCells
                      name={name}
                      item={item}
                      data={data}
                    />
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          onClick={() => beginEdit(item)}
                        >
                          编辑
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="text-red-600 hover:text-red-700"
                          disabled={busy}
                          onClick={() => deleteItem(item)}
                        >
                          删除
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager
            total={items.length}
            page={currentPage}
            pageSize={10}
            onPageChange={setPage}
          />
        </>
      ) : (
        <div className="rounded-2xl border border-dashed border-border px-5 py-10 text-center">
          <p className="font-medium text-foreground">
            暂无{definition.singular}
          </p>
          <p className="mx-auto mt-2 max-w-2xl break-words text-sm leading-6 text-muted-foreground">
            {definition.intro}
          </p>
          <Button
            type="button"
            className="mt-5"
            disabled={busy}
            onClick={beginCreate}
          >
            <Plus aria-hidden="true" className="size-4" />
            新增{definition.singular}
          </Button>
        </div>
      )}
    </section>
  );

  return (
    <div className="min-w-0 space-y-5">
      {withHead ? (
        <PageHeader
          title={definition.label}
          description={definition.intro}
        />
      ) : null}
      {editor}
      {table}
      {operations.length ? (
        <section className={cardClass}>
          <h2 className="mb-4 text-xl font-semibold text-foreground">
            最近操作（可撤销）
          </h2>
          <div className="space-y-2">
            {operations.slice(0, 8).map((op) => (
              <div
                key={op.id}
                className="flex min-w-0 flex-wrap items-center justify-between gap-3"
              >
                <span className="min-w-0 break-words text-sm text-foreground">
                  {op.label}
                  <span className="text-muted-foreground">
                    {" "}
                    · {dateText(op.at)}
                    {op.actor ? ` · ${op.actor}` : ""}
                    {op.undoneAt ? " · 已撤销" : ""}
                  </span>
                </span>
                {op.undoable ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      if (
                        !window.confirm(
                          "撤销该操作？草稿恢复到操作前状态（线上不受影响）。",
                        )
                      ) {
                        return;
                      }
                      void run(async () => {
                        await mutate(
                          `${apiBase}/cms/undo`,
                          { method: "POST", body: { operationId: op.id } },
                          "已撤销，草稿恢复",
                        );
                      });
                    }}
                  >
                    撤销
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
          <p className="mt-3 text-sm text-muted-foreground">
            仅保留最近 30 条操作；条目在操作后又被修改时撤销会被拦截，不会覆盖新修改。
          </p>
        </section>
      ) : null}
    </div>
  );
}

export function StyleView(props: SiteAdminViewProps) {
  const { data, apiBase, mutate, toast } = props;
  const current =
    data.site.stylePreset || data.site.style || "modern";
  const [selectedChoice, setSelectedChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const choice = selectedChoice || current;

  async function applyStyle(): Promise<void> {
    if (busy || choice === current) return;

    setBusy(true);
    try {
      await mutate(
        `${apiBase}/style`,
        {
          method: "PUT",
          body: { stylePreset: choice },
        },
        "风格已应用到草稿，请重新生成预览、确认并发布",
      );
      setSelectedChoice("");
    } catch (error) {
      toast(errMsg(error), true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        title="风格管理"
        description="选一种看得见的整体风格，不用自己配颜色。应用后需要重新生成预览、确认并发布，线上站点才会换装。"
      />

      <section className={cardClass}>
        <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {STYLE_PRESETS.map((preset) => {
            const selected = preset.value === choice;
            const isCurrent = preset.value === current;

            return (
              <button
                key={preset.value}
                type="button"
                aria-pressed={selected}
                disabled={busy}
                onClick={() => setSelectedChoice(preset.value)}
                className={`min-w-0 rounded-3xl border p-3 text-left transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-60 ${
                  selected
                    ? "border-primary ring-2 ring-primary/20"
                    : "border-border hover:border-gray-400"
                }`}
              >
                <span
                  className="block min-h-40 overflow-hidden rounded-2xl p-4"
                  style={{
                    backgroundColor: preset.colors.surface,
                    color: preset.colors.text,
                    borderRadius: preset.radius,
                  }}
                >
                  <span className="flex items-center justify-between gap-2 border-b border-current/10 pb-3 text-[10px]">
                    <span className="max-w-[45%] truncate font-semibold">
                      {data.draft.companyName || "公司名称"}
                    </span>
                    <span className="shrink-0">首页　产品　联系</span>
                  </span>
                  <span className="mt-4 block text-sm font-semibold leading-5">
                    让客户一眼
                    <br />
                    看懂您做什么
                  </span>
                  <span className="mt-3 block h-1 w-full rounded-full bg-current/15" />
                  <span className="mt-2 block h-1 w-2/3 rounded-full bg-current/10" />
                  <span
                    className="mt-4 inline-flex rounded-full px-3 py-1.5 text-[10px] font-semibold text-white"
                    style={{ backgroundColor: preset.colors.primary }}
                  >
                    联系我们
                  </span>
                </span>
                <span className="mt-4 flex min-w-0 flex-wrap items-center gap-2">
                  <span className="break-words font-semibold text-foreground">
                    {preset.title}
                  </span>
                  {isCurrent ? <Pill tone="info">当前风格</Pill> : null}
                </span>
                <span className="mt-2 block break-words text-sm leading-6 text-muted-foreground">
                  {preset.suits}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-6 flex min-w-0 flex-col gap-3 border-t border-border pt-5 sm:flex-row sm:items-center">
          <Button
            type="button"
            disabled={busy || choice === current}
            onClick={() => void applyStyle()}
          >
            {choice === current
              ? "已是当前风格"
              : `应用「${
                  STYLE_PRESETS.find((preset) => preset.value === choice)
                    ?.title || choice
                }」`}
          </Button>
          <span className="break-words text-xs leading-5 text-muted-foreground">
            应用只改草稿主题；重新生成、确认并通过发布门禁后线上才更新。
          </span>
        </div>
      </section>
    </div>
  );
}

const PROVENANCE_SOURCE_LABELS: Record<string, string> = {
  customer_upload: "自己上传",
  ai_generated: "AI 生成",
  licensed: "已获授权",
  public_web: "网络图片",
};

type MediaKindFilter = "all" | "real" | "virtual";

export function MediaView(props: SiteAdminViewProps) {
  const { data, apiBase, mutate, toast } = props;
  const [busy, setBusy] = useState(false);
  const [mediaKind, setMediaKind] = useState<MediaKindFilter>("all");
  const [page, setPage] = useState(1);
  const [selectedAssets, setSelectedAssets] = useState<ReadonlySet<string>>(
    new Set(),
  );

  const all = data.assets;
  const items = useMemo(
    () =>
      all.filter(
        (asset) => mediaKind === "all" || asset.kind === mediaKind,
      ),
    [all, mediaKind],
  );
  const pageCount = Math.max(1, Math.ceil(items.length / 12));
  const currentPage = Math.min(page, pageCount);
  const pageItems = items.slice((currentPage - 1) * 12, currentPage * 12);

  async function run(action: () => Promise<void>): Promise<void> {
    if (busy) return;

    setBusy(true);
    try {
      await action();
    } catch (error) {
      toast(errMsg(error), true);
    } finally {
      setBusy(false);
    }
  }

  function uploadAssets(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);

    void run(async () => {
      const fileValue = formData.get("file");
      if (!(fileValue instanceof File) || fileValue.size === 0) {
        throw new Error("请先选择图片文件");
      }
      validateImageFile(fileValue);

      await mutate(
        `${apiBase}/assets`,
        {
          method: "POST",
          body: {
            dataBase64: await fileToBase64(fileValue),
            fileName: fileValue.name,
            kind: formData.get("kind"),
            alt: str(formData.get("alt")).trim(),
            visibility: formData.get("visibility"),
            provenance: {
              source: formData.get("source"),
              license: str(formData.get("license")).trim(),
              sourceUrl: str(formData.get("sourceUrl")).trim(),
              rightsConfirmed:
                formData.get("rightsConfirmed") === "on",
            },
          },
        },
        "图片已上传到媒体库",
      );
      form.reset();
      setPage(1);
    });
  }

  function deleteAsset(asset: Asset): void {
    if (
      !window.confirm(
        `删除图片「${
          asset.originalName || asset.fileName
        }」？正在线上站点或草稿内容中使用的图片会被服务端拦截。`,
      )
    ) {
      return;
    }

    void run(async () => {
      await mutate(
        `${apiBase}/assets/${encodeURIComponent(asset.id)}`,
        { method: "DELETE" },
        "图片已删除",
      );
    });
  }

  const usageLabels = (asset: Asset): string[] => {
    const labels: string[] = [];
    for (const prod of data.draft.products) {
      if (prod.imageAssetId === asset.id) labels.push(`产品「${prod.name || ""}」`);
    }
    for (const banner of data.cms.banners) {
      if (banner.assetId === asset.id) labels.push(`横幅「${str(banner.title)}」`);
    }
    for (const article of data.cms.articles) {
      if (article.coverAssetId === asset.id) {
        labels.push(`文章「${str(article.title)}」封面`);
      }
    }
    if (data.cms.settings.faviconAssetId === asset.id) labels.push("站点图标");
    return labels;
  };

  function bulkDeleteAssets(): void {
    const ids = [...selectedAssets];
    if (!ids.length) return;
    if (
      !window.confirm(
        `批量删除所选 ${ids.length} 张图片？正在使用的图片会整批拦截；文件删除不可恢复。`,
      )
    ) {
      return;
    }
    void run(async () => {
      await mutate(
        `${apiBase}/assets/bulk-delete`,
        { method: "POST", body: { ids } },
        "所选图片已删除",
      );
      setSelectedAssets(new Set());
    });
  }

  function saveAssetMeta(
    event: FormEvent<HTMLFormElement>,
    asset: Asset,
  ): void {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    void run(async () => {
      await mutate(
        `${apiBase}/assets/${encodeURIComponent(asset.id)}`,
        {
          method: "PATCH",
          body: {
            alt: str(formData.get("alt")).trim(),
            visibility: formData.get("visibility"),
          },
        },
        "图片说明/可见范围已保存",
      );
    });
  }

  const segmentClass = (active: boolean) =>
    `rounded-full px-3 py-2 text-sm font-medium transition ${
      active
        ? "bg-white text-foreground shadow-sm"
        : "text-muted-foreground hover:text-foreground"
    }`;

  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        title="媒体库"
        description="本站全部图片。虚拟图片必须标注「虚拟产品仅供浏览」，不能冒充真实照片；网络图片必须记录许可证与来源。图片按原图保存与发布，CDN 与自动压缩/转码尚未接通。"
      />

      <section className={cardClass}>
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <span className="text-sm text-foreground">
            共 {num(data.media.total ?? all.length)} 张 · 未使用{" "}
            {num(data.media.unused)} 张 · 上限 {num(data.media.limit ?? 20)}{" "}
            张（剩余 {num(data.media.remaining)}）
          </span>
          <span className="text-sm text-muted-foreground">
            已选 {selectedAssets.size} 张（批量删除整批校验，文件删除不可恢复）
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy || selectedAssets.size === 0}
            onClick={bulkDeleteAssets}
          >
            批量删除所选
          </Button>
        </div>
      </section>

      <section className={cardClass}>
        <h2 className="mb-5 text-xl font-semibold text-foreground">
          上传图片
        </h2>
        <form onSubmit={uploadAssets}>
          <fieldset
            disabled={busy}
            className="m-0 min-w-0 space-y-5 border-0 p-0"
          >
            <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
              <Field label="图片文件" hint="PNG / JPG / WebP，≤2MB">
                <input
                  className={`${inputClass} file:mr-3 file:rounded-full file:border-0 file:bg-gray-100 file:px-3 file:py-2 file:text-sm`}
                  type="file"
                  name="file"
                  required
                  accept="image/png,image/jpeg,image/webp"
                />
              </Field>
              <Field label="图片类型">
                <select className={selectClass} name="kind" defaultValue="real">
                  <option value="real">真实照片</option>
                  <option value="virtual">虚拟图片（带标注）</option>
                </select>
              </Field>
              <Field label="图片说明（alt）">
                <input className={inputClass} name="alt" />
              </Field>
              <Field label="可见范围">
                <select
                  className={selectClass}
                  name="visibility"
                  defaultValue="public"
                >
                  <option value="public">公开（可用于站点）</option>
                  <option value="internal">内部（不对外）</option>
                </select>
              </Field>
              <Field label="图片来源">
                <select
                  className={selectClass}
                  name="source"
                  defaultValue="customer_upload"
                >
                  <option value="customer_upload">自己拍摄 / 拥有</option>
                  <option value="ai_generated">AI 生成（虚拟图）</option>
                  <option value="licensed">已获授权素材</option>
                  <option value="public_web">
                    网络图片（须填许可证与来源）
                  </option>
                </select>
              </Field>
              <Field label="许可证" hint="网络 / 授权图片填写">
                <input className={inputClass} name="license" />
              </Field>
              <Field label="来源链接">
                <input
                  className={inputClass}
                  name="sourceUrl"
                  placeholder="https://…"
                />
              </Field>
              <label className="flex min-w-0 items-center gap-3 self-end rounded-2xl border border-border px-4 py-3 text-sm text-foreground">
                <input
                  className="size-4 accent-primary"
                  type="checkbox"
                  name="rightsConfirmed"
                />
                我确认有权在本站使用这张图片
              </label>
            </div>
            <Button type="submit" disabled={busy}>
              <Upload aria-hidden="true" className="size-4" />
              上传到媒体库
            </Button>
          </fieldset>
        </form>
      </section>

      <section className={cardClass}>
        <div className="mb-5 flex min-w-0 flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-xl font-semibold text-foreground">
            全部图片（{all.length}）
          </h2>
          <div
            className="inline-flex max-w-full flex-wrap gap-1 rounded-full border border-border bg-gray-100/80 p-1"
            aria-label="图片分类"
          >
            {(
              [
                ["all", "全部"],
                ["real", "真实照片"],
                ["virtual", "虚拟图片"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={segmentClass(mediaKind === value)}
                aria-pressed={mediaKind === value}
                onClick={() => {
                  setMediaKind(value);
                  setPage(1);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {items.length ? (
          <>
            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {pageItems.map((asset) => (
                <article
                  key={asset.id}
                  className="min-w-0 overflow-hidden rounded-2xl border border-border bg-white"
                >
                  <div className="relative aspect-[4/3] min-w-0 overflow-hidden bg-gray-100">
                    <img
                      className="h-full w-full object-cover"
                      alt={asset.alt || asset.originalName || ""}
                      src={assetUrl(data, asset)}
                      loading="lazy"
                    />
                    {asset.kind === "virtual" ? (
                      <span className="absolute inset-x-3 bottom-3 rounded-full bg-black/75 px-3 py-1.5 text-center text-xs font-medium text-white">
                        虚拟产品仅供浏览
                      </span>
                    ) : null}
                  </div>
                  <div className="min-w-0 space-y-3 p-4">
                    <label className="flex items-center gap-2 text-sm text-foreground">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        checked={selectedAssets.has(asset.id)}
                        onChange={(event) =>
                          setSelectedAssets((current) => {
                            const next = new Set(current);
                            if (event.currentTarget.checked) next.add(asset.id);
                            else next.delete(asset.id);
                            return next;
                          })
                        }
                      />
                      选择
                    </label>
                    <strong className="block break-words text-sm font-semibold text-foreground">
                      {asset.originalName || asset.fileName}
                    </strong>
                    <div className="flex min-w-0 flex-wrap gap-2">
                      {asset.kind === "virtual" ? (
                        <Pill tone="warning">虚拟图片</Pill>
                      ) : (
                        <Pill tone="success">真实照片</Pill>
                      )}
                      {asset.visibility === "internal" ? (
                        <Pill>内部</Pill>
                      ) : (
                        <Pill tone="info">公开</Pill>
                      )}
                    </div>
                    <p className="break-words text-sm text-muted-foreground">
                      {sizeText(asset.size)} · {dateText(asset.createdAt)}
                    </p>
                    {asset.alt ? (
                      <p className="break-words text-sm leading-5 text-muted-foreground">
                        {asset.alt}
                      </p>
                    ) : null}
                    {asset.provenance?.source ? (
                      <p className="break-words text-sm leading-5 text-muted-foreground">
                        来源：
                        {PROVENANCE_SOURCE_LABELS[asset.provenance.source] ||
                          asset.provenance.source}
                        {asset.provenance.license
                          ? ` · ${asset.provenance.license}`
                          : ""}
                      </p>
                    ) : null}
                    <p className="break-words text-sm leading-5 text-muted-foreground">
                      {usageLabels(asset).length
                        ? `使用中：${usageLabels(asset).join("、")}`
                        : "未使用"}
                    </p>
                    <form
                      onSubmit={(event) => saveAssetMeta(event, asset)}
                      className="space-y-2"
                    >
                      <Field label="图片说明（alt）">
                        <input
                          className={inputClass}
                          name="alt"
                          defaultValue={asset.alt || ""}
                        />
                      </Field>
                      <Field label="可见范围">
                        <select
                          className={selectClass}
                          name="visibility"
                          defaultValue={asset.visibility || "public"}
                        >
                          <option value="public">公开（可用于站点）</option>
                          <option value="internal">内部（不对外）</option>
                        </select>
                      </Field>
                      <Button
                        type="submit"
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                      >
                        保存说明/可见范围
                      </Button>
                    </form>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="text-red-600 hover:text-red-700"
                      disabled={busy}
                      onClick={() => deleteAsset(asset)}
                    >
                      <Trash2 aria-hidden="true" className="size-4" />
                      删除图片
                    </Button>
                  </div>
                </article>
              ))}
            </div>
            <Pager
              total={items.length}
              page={currentPage}
              pageSize={12}
              onPageChange={setPage}
            />
          </>
        ) : (
          <div className="rounded-2xl border border-dashed border-border px-5 py-10 text-center">
            <p className="font-medium text-foreground">
              {all.length ? "这个分类下暂无图片" : "媒体库还是空的"}
            </p>
            <p className="mx-auto mt-2 max-w-2xl break-words text-sm leading-6 text-muted-foreground">
              {all.length
                ? "换个分类看看，或上传新图片。"
                : "上传产品与公司照片后，可在产品、文章封面与横幅中选用。"}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
