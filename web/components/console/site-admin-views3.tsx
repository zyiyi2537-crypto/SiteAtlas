"use client";

import { useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";

import { Button } from "@/components/ui/button";
import {
  dateText,
  LEAD_STATUS,
  num,
  PROPOSAL_STATE,
  ROLE_LABEL,
  str,
} from "@/lib/site-admin";
import type {
  SiteAdminAuditEntry,
  SiteAdminData,
  SiteAdminMember,
  SiteAdminViewProps,
} from "@/lib/site-admin";
import { STYLE_PRESETS } from "@/lib/console";

type Fields = Record<string, unknown>;
import {
  cardClass,
  Field,
  inputClass,
  PageHeader,
  Pager,
  Pill,
  selectClass,
  textareaClass,
} from "./site-admin-views";

type RecordValue = Record<string, unknown>;

function record(value: unknown): RecordValue {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return value as RecordValue;
  }
  return {};
}

function EmptyState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="flex min-w-0 flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-gray-50 px-5 py-10 text-center">
      <h3 className="break-words text-base font-medium text-foreground">
        {title}
      </h3>
      <p className="mt-2 max-w-xl break-words text-sm leading-6 text-muted-foreground">
        {description}
      </p>
    </div>
  );
}

function TableScrollHint() {
  return (
    <p className="mb-2 text-xs text-muted-foreground sm:hidden">
      可左右滑动查看完整表格
    </p>
  );
}

function draftUpdatedByText(value: SiteAdminData["draftUpdatedBy"]): string {
  if (value === null) return "";
  if (typeof value === "string") return value;
  return str(value.email || value.name);
}

type SettingsFormValues = {
  seoTitle: string;
  seoKeywords: string;
  seoDescription: string;
  footerText: string;
  icp: string;
  faviconAssetId: string;
  showEmail: boolean;
  showPhone: boolean;
  showAddress: boolean;
};

function settingsFormValues(settings: Fields): SettingsFormValues {
  const visibility = record(settings.contactVisibility);

  return {
    seoTitle: str(settings.seoTitle),
    seoKeywords: str(settings.seoKeywords),
    seoDescription: str(settings.seoDescription),
    footerText: str(settings.footerText),
    icp: str(settings.icp),
    faviconAssetId: str(settings.faviconAssetId),
    showEmail: visibility.email !== false,
    showPhone: visibility.phone !== false,
    showAddress: visibility.address !== false,
  };
}

function SettingsForm({
  props,
  settings,
  canManage,
}: {
  props: SiteAdminViewProps;
  settings: Fields;
  canManage: boolean;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [values, setValues] = useState(() => settingsFormValues(settings));
  const [busy, setBusy] = useState(false);

  function setValue<K extends keyof SettingsFormValues>(
    key: K,
    value: SettingsFormValues[K],
  ) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || busy) return;

    setBusy(true);
    try {
      await props.mutate(
        `${props.apiBase}/cms/settings`,
        {
          method: "PUT",
          body: {
            seoTitle: values.seoTitle.trim(),
            seoDescription: values.seoDescription.trim(),
            seoKeywords: values.seoKeywords.trim(),
            footerText: values.footerText.trim(),
            icp: values.icp.trim(),
            faviconAssetId: values.faviconAssetId,
            contactVisibility: {
              email: values.showEmail,
              phone: values.showPhone,
              address: values.showAddress,
            },
          },
        },
        "系统配置已保存（草稿）",
      );
    } catch {
      // mutate 已处理错误提示。
    } finally {
      setBusy(false);
    }
  }

  return (
    <form ref={formRef} onSubmit={handleSubmit} className="min-w-0">
      <input
        type="submit"
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
      />
      <div className="grid min-w-0 grid-cols-1 gap-5 md:grid-cols-2">
        <Field label="SEO 标题">
          <input
            className={inputClass}
            value={values.seoTitle}
            onChange={(event) => setValue("seoTitle", event.target.value)}
            placeholder="留空则用公司名称"
            disabled={!canManage || busy}
          />
        </Field>
        <Field label="SEO 关键词" hint="多个用逗号分隔">
          <input
            className={inputClass}
            value={values.seoKeywords}
            onChange={(event) => setValue("seoKeywords", event.target.value)}
            disabled={!canManage || busy}
          />
        </Field>
        <Field label="SEO 描述" wide>
          <textarea
            className={textareaClass}
            rows={2}
            value={values.seoDescription}
            onChange={(event) => setValue("seoDescription", event.target.value)}
            disabled={!canManage || busy}
          />
        </Field>
        <Field label="页脚文字" wide>
          <textarea
            className={textareaClass}
            rows={2}
            value={values.footerText}
            onChange={(event) => setValue("footerText", event.target.value)}
            disabled={!canManage || busy}
          />
        </Field>
        <Field label="备案号（ICP）">
          <input
            className={inputClass}
            value={values.icp}
            onChange={(event) => setValue("icp", event.target.value)}
            placeholder="如：苏ICP备xxxxxxxx号"
            disabled={!canManage || busy}
          />
        </Field>
        <Field label="站点图标（favicon）">
          <select
            className={selectClass}
            value={values.faviconAssetId}
            onChange={(event) =>
              setValue("faviconAssetId", event.target.value)
            }
            disabled={!canManage || busy}
          >
            <option value="">不选择图片</option>
            {props.data.assets.map((asset) => {
              const name = str(asset.originalName) || str(asset.fileName);
              const virtualLabel =
                asset.kind === "virtual"
                  ? " · 虚拟产品仅供浏览"
                  : "";

              return (
                <option key={asset.id} value={asset.id}>
                  {`${name}${virtualLabel}`}
                </option>
              );
            })}
          </select>
        </Field>
      </div>

      <h3 className="mt-6 text-sm font-semibold text-foreground">
        联系方式对外显示
      </h3>
      <div className="mt-3 flex min-w-0 flex-col gap-3">
        <label className="flex min-w-0 items-center gap-3 text-sm text-foreground">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={values.showEmail}
            onChange={(event) => setValue("showEmail", event.target.checked)}
            disabled={!canManage || busy}
          />
          <span>显示联系邮箱</span>
        </label>
        <label className="flex min-w-0 items-center gap-3 text-sm text-foreground">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={values.showPhone}
            onChange={(event) => setValue("showPhone", event.target.checked)}
            disabled={!canManage || busy}
          />
          <span>显示联系电话</span>
        </label>
        <label className="flex min-w-0 items-center gap-3 text-sm text-foreground">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={values.showAddress}
            onChange={(event) => setValue("showAddress", event.target.checked)}
            disabled={!canManage || busy}
          />
          <span>显示公司地址</span>
        </label>
      </div>

      {canManage ? (
        <Button
          type="button"
          className="mt-5"
          disabled={busy}
          onClick={() => formRef.current?.requestSubmit()}
        >
          {busy ? "处理中…" : "保存系统配置"}
        </Button>
      ) : null}
    </form>
  );
}

export function SettingsView(props: SiteAdminViewProps) {
  const { data, slug } = props;
  const site = data.site;
  const settings = data.cms.settings;
  const canManage = data.permissions.canManageSettings === true;
  const updatedBy = draftUpdatedByText(data.draftUpdatedBy);
  const draftVersion = data.draftUpdatedAt
    ? `${str(data.draftRevision ?? "—")} · ${dateText(data.draftUpdatedAt)}${
        updatedBy ? `（${updatedBy}）` : ""
      }`
    : str(data.draftRevision ?? "—");
  const currentStyle =
    STYLE_PRESETS.find(
      (preset) => preset.value === (site.stylePreset || site.style),
    )?.title ||
    site.style ||
    "—";

  const siteInfo: Array<[string, string]> = [
    ["站点名称", str(site.name)],
    ["站点地址", `/sites/${site.slug || slug}/`],
    ["后台地址", str(site.adminUrl || `/sites/${slug}/admin`)],
    ["语言", site.language === "en" ? "English" : "中文"],
    ["当前风格", currentStyle],
    [
      "发布状态",
      site.publish
        ? `已发布 · ${dateText(site.publish.publishedAt)}`
        : "尚未发布",
    ],
    ["草稿版本", draftVersion],
  ];

  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        title="系统配置"
        description="搜索引擎信息、页脚与联系方式的对外显示。保存只改草稿，整站重新发布后对外生效。"
      />

      <section className={`${cardClass} min-w-0`}>
        <h2 className="text-lg font-semibold text-foreground">站点信息</h2>
        <dl className="mt-5 grid min-w-0 grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
          {siteInfo.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs font-medium text-muted-foreground">
                {label}
              </dt>
              <dd className="mt-1 break-words text-sm text-foreground">
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <section className={`${cardClass} min-w-0`}>
        <h2 className="text-lg font-semibold text-foreground">SEO 与页脚</h2>
        {!canManage ? (
          <p className="mt-3 break-words text-sm leading-6 text-muted-foreground">
            您是组织成员，系统配置仅所有者可修改；以下为只读查看。
          </p>
        ) : null}
        <div className="mt-5 min-w-0">
          <SettingsForm
            key={JSON.stringify(settings) ?? ""}
            props={props}
            settings={settings}
            canManage={canManage}
          />
        </div>
      </section>
    </div>
  );
}

export function AuditView({ data }: SiteAdminViewProps) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const normalizedQuery = query.trim().toLowerCase();

  const filtered = useMemo(() => {
    if (!normalizedQuery) return data.audit;

    return data.audit.filter((entry) => {
      const fields = Array.isArray(entry.fields) ? entry.fields : [];
      const searchable = [
        entry.actor,
        entry.action,
        entry.source,
        ...fields,
      ];
      return searchable.some((value) =>
        (value ? str(value) : "").toLowerCase().includes(normalizedQuery),
      );
    });
  }, [data.audit, normalizedQuery]);

  const visible = filtered.slice((page - 1) * 15, page * 15);

  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        title="日志审计"
        description="谁在什么时候改了什么，逐条留档。日志只记录不修改，方便追溯。"
      />

      <section className={`${cardClass} min-w-0`}>
        <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-center">
          <h2 className="min-w-0 break-words text-lg font-semibold text-foreground">
            操作日志（{data.audit.length}）
          </h2>
          <input
            type="search"
            className={`${inputClass} mt-0 sm:ml-auto sm:max-w-sm`}
            placeholder="搜索操作人、操作或字段"
            aria-label="搜索日志"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
            }}
          />
        </div>

        {filtered.length > 0 ? (
          <div className="mt-5 min-w-0">
            <TableScrollHint />
            <div className="min-w-0 overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th className="px-3 py-3 font-medium">时间</th>
                    <th className="px-3 py-3 font-medium">操作人</th>
                    <th className="px-3 py-3 font-medium">操作</th>
                    <th className="px-3 py-3 font-medium">变更字段</th>
                    <th className="px-3 py-3 font-medium">来源</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((entry, index) => {
                    const fields = Array.isArray(entry.fields)
                      ? entry.fields
                      : [];
                    const fieldText = fields.map((field) => str(field)).join(", ");

                    return (
                      <tr
                        key={entry.id || `${entry.action}-${index}`}
                        className="border-b border-border last:border-0"
                      >
                        <td className="whitespace-nowrap px-3 py-4 text-foreground">
                          {dateText(entry.at)}
                        </td>
                        <td className="max-w-56 break-words px-3 py-4 text-foreground">
                          {str(entry.actor)}
                        </td>
                        <td className="px-3 py-4">
                          <code className="break-all rounded-lg bg-gray-100 px-2 py-1 text-xs text-foreground">
                            {str(entry.action)}
                          </code>
                        </td>
                        <td className="max-w-64 break-words px-3 py-4 text-xs text-muted-foreground">
                          {fieldText || "—"}
                        </td>
                        <td className="max-w-48 break-words px-3 py-4 text-foreground">
                          {str(entry.source)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pager
              total={filtered.length}
              page={page}
              pageSize={15}
              onPageChange={setPage}
            />
          </div>
        ) : (
          <div className="mt-5">
            <EmptyState
              title={
                data.audit.length
                  ? "没有符合条件的日志"
                  : "暂无操作日志"
              }
              description={
                data.audit.length
                  ? "换个关键词试试。"
                  : "保存草稿、发布、审批等操作会记录在这里。"
              }
            />
          </div>
        )}
      </section>
    </div>
  );
}

type SchemaField = [string, string, string, string];

type SchemaGroup = {
  title: string;
  where: string;
  fields: SchemaField[];
};

const SCHEMA: SchemaGroup[] = [
  {
    title: "页面内容（草稿）",
    where: "内容管理 · 页面编辑",
    fields: [
      ["companyName", "文本 ≤200", "公司名称", "必填"],
      ["brandLogoText", "文本 ≤80", "品牌标识文字", "建议"],
      [
        "pages.home.heroTitle / heroIntro",
        "文本 ≤200 / ≤2000",
        "首页主标题与介绍",
        "",
      ],
      ["pages.about.intro", "文本 ≤4000", "关于我们介绍", ""],
      ["sellingPoints[]", "文本数组 ≤10 条", "卖点，每行一条", "建议 3–5 条"],
      ["audience", "文本 ≤1000", "目标客户说明", "建议"],
      [
        "contact.email / phone / address",
        "文本",
        "联系邮箱、电话、地址",
        "邮箱或电话必填",
      ],
      [
        "forbiddenContent",
        "文本 ≤2000",
        "禁止出现的内容，无禁忌填「无」",
        "建议",
      ],
    ],
  },
  {
    title: "产品 products[]",
    where: "内容管理 · 产品",
    fields: [
      ["name / description", "文本 ≤200 / ≤2000", "产品名称与介绍", "名称或介绍必填"],
      ["specs[] {label, value}", "键值数组 ≤20", "规格参数", ""],
      ["imageAssetId", "媒体引用", "产品图片（媒体库）", ""],
      ["imageKind", "枚举 real / virtual", "真实照片或虚拟图片（带标注）", ""],
      ["imageAlt", "文本 ≤200", "图片说明（alt）", ""],
    ],
  },
  {
    title: "文章 articles[]（上限 200）",
    where: "内容管理 · 文章",
    fields: [
      ["title / slug", "文本 ≤200 / 标识", "标题与地址标识", "标题必填"],
      ["columnId", "栏目引用", "所属栏目", ""],
      ["tags[]", "文本数组 ≤20", "标签", ""],
      ["summary / body", "文本 ≤1000 / ≤50000", "摘要与正文", ""],
      ["coverAssetId", "媒体引用", "封面图片", ""],
      ["status", "枚举 draft / published", "草稿不对外，发布随整站上线", ""],
    ],
  },
  {
    title: "栏目 columns[]（上限 50）",
    where: "栏目管理",
    fields: [
      ["name / slug", "文本 ≤120 / 标识", "栏目名称与地址标识", "名称必填"],
      ["sort / visible", "整数 / 布尔", "排序（越小越靠前）与是否显示", ""],
    ],
  },
  {
    title: "标签 tags[]（上限 200）",
    where: "标签管理",
    fields: [["name", "文本 ≤60", "标签名称，与文章标签同名关联", "必填"]],
  },
  {
    title: "友情链接 links[]（上限 100）",
    where: "友情链接",
    fields: [
      ["name / url", "文本 ≤120 / ≤500", "链接名称与地址", "必填"],
      ["sort / visible", "整数 / 布尔", "排序与是否显示", ""],
    ],
  },
  {
    title: "横幅 banners[]（上限 20）",
    where: "广告管理",
    fields: [
      ["title / subtitle", "文本 ≤200 / ≤500", "横幅标题与副标题", "标题必填"],
      ["assetId / linkUrl", "媒体引用 / 文本 ≤500", "横幅图片与跳转链接", ""],
      ["sort / visible", "整数 / 布尔", "排序与是否显示", ""],
    ],
  },
  {
    title: "系统设置 settings",
    where: "系统配置",
    fields: [
      [
        "seoTitle / seoDescription / seoKeywords",
        "文本",
        "搜索引擎标题、描述与关键词",
        "",
      ],
      ["footerText / icp", "文本 ≤1000 / ≤100", "页脚文字与备案号", ""],
      ["faviconAssetId", "媒体引用", "站点图标", ""],
      [
        "contactVisibility {email, phone, address}",
        "布尔",
        "联系方式是否对外显示",
        "",
      ],
    ],
  },
  {
    title: "Agent 配置 agentConfig",
    where: "Agent 配置",
    fields: [
      ["enabled / autoDraft", "布尔", "是否启用助手、是否主动拟稿", ""],
      ["tone / instructions", "文本 ≤100 / ≤2000", "文案语气与长期指令", ""],
      ["forbiddenTopics[]", "文本数组 ≤20", "禁止话题", ""],
      ["requireApproval", "布尔（固定 true）", "提案必须经您确认，不可关闭", "固定"],
    ],
  },
  {
    title: "询盘 leads[]",
    where: "询盘管理（访客提交）",
    fields: [
      ["company / contactPerson / email", "文本", "公司、联系人与邮箱", "邮箱必填"],
      ["countryRegion / productLine / message", "文本", "地区、意向产品与留言", "留言必填"],
      ["status / note / statusHistory[]", "枚举 + 文本 + 记录", "跟进状态、备注与状态历史", ""],
    ],
  },
  {
    title: "媒体 assets[]",
    where: "媒体库",
    fields: [
      [
        "fileName / originalName / size",
        "文件信息",
        "文件名与大小（≤2MB，PNG/JPG/WebP）",
        "",
      ],
      ["kind / visibility", "枚举 real|virtual / public|internal", "真实或虚拟、公开或内部", ""],
      [
        "provenance {source, license, sourceUrl, rightsConfirmed}",
        "来源记录",
        "图片来源与使用权确认，网络图必填",
        "网络图必填",
      ],
    ],
  },
];

export function ModelView() {
  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        title="数据模型"
        description="本站后台真实使用的数据结构说明：每个集合有哪些字段、什么类型、哪里维护。这里是只读说明，改数据请去对应管理页。"
      />

      {SCHEMA.map((group) => (
        <section key={group.title} className={`${cardClass} min-w-0`}>
          <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="min-w-0 break-words text-lg font-semibold text-foreground">
              {group.title}
            </h2>
            <Pill tone="info">{group.where}</Pill>
          </div>
          <div className="mt-5 min-w-0">
            <TableScrollHint />
            <div className="min-w-0 overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th className="px-3 py-3 font-medium">字段</th>
                    <th className="px-3 py-3 font-medium">类型</th>
                    <th className="px-3 py-3 font-medium">说明</th>
                    <th className="px-3 py-3 font-medium">要求</th>
                  </tr>
                </thead>
                <tbody>
                  {group.fields.map(([field, type, description, requirement]) => (
                    <tr
                      key={field}
                      className="border-b border-border last:border-0"
                    >
                      <td className="px-3 py-4">
                        <code className="break-all rounded-lg bg-gray-100 px-2 py-1 text-xs text-foreground">
                          {field}
                        </code>
                      </td>
                      <td className="max-w-56 break-words px-3 py-4 text-foreground">
                        {type}
                      </td>
                      <td className="max-w-lg break-words px-3 py-4 text-foreground">
                        {description}
                      </td>
                      <td className="px-3 py-4">
                        {requirement ? (
                          <Pill
                            tone={
                              requirement === "必填" || requirement === "固定"
                                ? "warning"
                                : "neutral"
                            }
                          >
                            {requirement}
                          </Pill>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      ))}
    </div>
  );
}

type DictRow = [string, string, string];

type DictGroup = {
  title: string;
  rows: DictRow[];
};

const LEAD_STATUS_MEANING: Record<string, string> = {
  new: "访客刚提交，尚未查看",
  read: "已查看，待回复",
  replied: "已联系客户",
  archived: "处理完毕，归档留存",
};

const PROPOSAL_STATE_MEANING: Record<string, string> = {
  pending: "等您确认或拒绝",
  confirmed: "已写入草稿（未发布）",
  rejected: "已丢弃，不改变草稿",
};

const DICT_GROUPS: DictGroup[] = [
  {
    title: "询盘跟进状态 leads.status",
    rows: Object.entries(LEAD_STATUS).map(([key, label]) => [
      key,
      label,
      LEAD_STATUS_MEANING[key] ?? "",
    ]),
  },
  {
    title: "文章状态 articles.status",
    rows: [
      ["draft", "草稿", "只在后台可见，不随站点对外"],
      ["published", "发布", "整站重新生成并发布后对外可见"],
    ],
  },
  {
    title: "助手提案状态 proposals.state",
    rows: Object.entries(PROPOSAL_STATE).map(([key, label]) => [
      key,
      str(label),
      PROPOSAL_STATE_MEANING[key] ?? "",
    ]),
  },
  {
    title: "图片类型 kind / imageKind",
    rows: [
      ["real", "真实照片", "实拍图片，可正常展示"],
      ["virtual", "虚拟图片", "AI 生成或示意图，必须标注「虚拟产品仅供浏览」"],
    ],
  },
  {
    title: "图片可见范围 assets.visibility",
    rows: [
      ["public", "公开", "可用于对外站点"],
      ["internal", "内部", "只在后台，不对外"],
    ],
  },
  {
    title: "图片来源 provenance.source",
    rows: [
      ["customer_upload", "自己上传", "自己拍摄或拥有的图片"],
      ["ai_generated", "AI 生成", "虚拟图片，须带标注"],
      ["licensed", "已获授权", "购买或获授权的素材，记录许可证"],
      ["public_web", "网络图片", "必须记录许可证、来源链接并确认使用权"],
    ],
  },
  {
    title: "风格预设 stylePreset",
    rows: STYLE_PRESETS.map((preset) => [
      str(preset.value),
      str(preset.title),
      str(preset.suits),
    ]),
  },
  {
    title: "成员角色 role",
    rows: [
      ["owner", "所有者", "全部权限：发布、系统配置、成员管理"],
      ["member", "成员", "编辑内容、生成与确认预览；不能发布与管理成员"],
    ],
  },
  {
    title: "资料完整度 severity",
    rows: [
      ["required", "必填", "缺了会影响站点生成与可信度"],
      ["recommended", "建议补充", "补齐后网站更完整"],
    ],
  },
];

export function DictView() {
  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        title="数据字典"
        description="后台里所有状态与枚举的统一说法，避免同一个状态有几种叫法。"
      />

      {DICT_GROUPS.map((group) => (
        <section key={group.title} className={`${cardClass} min-w-0`}>
          <h2 className="break-words text-lg font-semibold text-foreground">
            {group.title}
          </h2>
          <div className="mt-5 min-w-0">
            <TableScrollHint />
            <div className="min-w-0 overflow-x-auto">
              <table className="w-full min-w-[620px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th className="px-3 py-3 font-medium">取值</th>
                    <th className="px-3 py-3 font-medium">显示名称</th>
                    <th className="px-3 py-3 font-medium">含义</th>
                  </tr>
                </thead>
                <tbody>
                  {group.rows.map(([value, label, meaning]) => (
                    <tr
                      key={value}
                      className="border-b border-border last:border-0"
                    >
                      <td className="px-3 py-4">
                        <code className="break-all rounded-lg bg-gray-100 px-2 py-1 text-xs text-foreground">
                          {value}
                        </code>
                      </td>
                      <td className="px-3 py-4 font-semibold text-foreground">
                        {label}
                      </td>
                      <td className="max-w-2xl break-words px-3 py-4 text-muted-foreground">
                        {meaning}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      ))}
    </div>
  );
}

const MEMBER_ROLE_LABEL: Record<string, string> = {
  owner: "所有者",
  member: "成员",
};

function MemberInviteForm({ mutate }: SiteAdminViewProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    setBusy(true);
    try {
      await mutate(
        "/api/org/members",
        {
          method: "POST",
          body: {
            email: email.trim(),
            password,
          },
        },
        "成员账号已创建，请通过安全渠道把初始密码告知本人",
      );
      setEmail("");
      setPassword("");
    } catch {
      // mutate 已处理错误提示。
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      className="mt-5 grid min-w-0 grid-cols-1 gap-5 md:grid-cols-2"
    >
      <input
        type="submit"
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
      />
      <Field label="成员邮箱">
        <input
          className={inputClass}
          type="email"
          required
          placeholder="name@company.com"
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          disabled={busy}
        />
      </Field>
      <Field label="初始密码" hint="至少 8 位">
        <input
          className={inputClass}
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          disabled={busy}
        />
      </Field>
      <div className="min-w-0 md:col-span-2">
        <Button
          type="button"
          disabled={busy}
          onClick={() => formRef.current?.requestSubmit()}
        >
          {busy ? "处理中…" : "创建成员账号"}
        </Button>
      </div>
    </form>
  );
}

export function MembersView(props: SiteAdminViewProps) {
  const { data, mutate } = props;
  const canManage = data.permissions.canManageMembers === true;
  const me = data.currentUser;
  const [deletingId, setDeletingId] = useState<string | null>(null);

  async function removeMember(member: SiteAdminMember) {
    const email = str(member.email);
    if (
      !member.id ||
      !canManage ||
      member.role === "owner" ||
      member.id === me?.id ||
      deletingId !== null
    ) {
      return;
    }

    if (
      !window.confirm(
        `移除成员「${email}」？对方将立即无法登录本组织后台。`,
      )
    ) {
      return;
    }

    setDeletingId(member.id);
    try {
      await mutate(
        `/api/org/members/${encodeURIComponent(member.id)}`,
        { method: "DELETE" },
        "成员已移除",
      );
    } catch {
      // mutate 已处理错误提示。
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        title="用户管理"
        description="同组织的成员共用这个站点后台。邀请时为对方设置初始密码，请通过安全渠道告知本人，登录后尽快修改。"
      />

      {canManage ? (
        <section className={`${cardClass} min-w-0`}>
          <h2 className="text-lg font-semibold text-foreground">邀请成员</h2>
          <MemberInviteForm {...props} />
        </section>
      ) : (
        <section className={`${cardClass} min-w-0`}>
          <EmptyState
            title="仅所有者可邀请成员"
            description="您是组织成员，可以编辑内容；邀请与移除成员请联系组织所有者。"
          />
        </section>
      )}

      <section className={`${cardClass} min-w-0`}>
        <h2 className="break-words text-lg font-semibold text-foreground">
          组织成员（{data.members.length}）
        </h2>

        {data.members.length > 0 ? (
          <div className="mt-5 min-w-0">
            <TableScrollHint />
            <div className="min-w-0 overflow-x-auto">
              <table className="w-full min-w-[680px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th className="px-3 py-3 font-medium">邮箱</th>
                    <th className="px-3 py-3 font-medium">角色</th>
                    <th className="px-3 py-3 font-medium">加入时间</th>
                    <th className="px-3 py-3 text-right font-medium">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {data.members.map((member, index) => {
                    const isCurrentUser = member.id === me?.id;
                    const role = str(member.role);
                    const isDeleting = deletingId === member.id;
                    const canRemove =
                      canManage &&
                      Boolean(member.id) &&
                      role !== "owner" &&
                      !isCurrentUser;

                    return (
                      <tr
                        key={member.id || member.email || index}
                        className="border-b border-border last:border-0"
                      >
                        <td className="max-w-72 break-all px-3 py-4">
                          <strong className="font-semibold text-foreground">
                            {str(member.email)}
                          </strong>
                          {isCurrentUser ? (
                            <span className="ml-2">
                              <Pill tone="info">您</Pill>
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-4">
                          <Pill tone={role === "owner" ? "info" : "neutral"}>
                            {MEMBER_ROLE_LABEL[role] || role}
                          </Pill>
                        </td>
                        <td className="whitespace-nowrap px-3 py-4 text-foreground">
                          {dateText(member.createdAt)}
                        </td>
                        <td className="px-3 py-4 text-right">
                          {canRemove ? (
                            <Button
                              type="button"
                              variant="ghost"
                              className="text-red-600 hover:text-red-700"
                              disabled={deletingId !== null}
                              onClick={() => void removeMember(member)}
                            >
                              {isDeleting ? "处理中…" : "移除成员"}
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              —
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="mt-5">
            <EmptyState
              title="暂无成员信息"
              description="成员列表未能加载，请刷新页面重试。"
            />
          </div>
        )}
      </section>
    </div>
  );
}

type PermissionRow = {
  label: string;
  owner: boolean;
  member: boolean;
};

const PERMISSION_ROWS: PermissionRow[] = [
  { label: "编辑页面、产品、文章等内容", owner: true, member: true },
  { label: "上传与管理媒体图片", owner: true, member: true },
  { label: "生成预览、确认预览", owner: true, member: true },
  { label: "使用 AI 助手并确认提案", owner: true, member: true },
  { label: "处理询盘跟进状态", owner: true, member: true },
  { label: "发布到线上 / 回滚版本", owner: true, member: false },
  { label: "修改系统配置（SEO、页脚）", owner: true, member: false },
  { label: "邀请与移除成员", owner: true, member: false },
];

export function PermissionsView({ data }: SiteAdminViewProps) {
  const me = data.currentUser;
  const permissions = data.permissions;
  const role = str(me?.role);

  const accountInfo: Array<[string, string]> = [
    ["邮箱", str(me?.email) || "—"],
    ["角色", MEMBER_ROLE_LABEL[role] || role || "—"],
    ["可发布", permissions.canPublish ? "是" : "否（仅所有者）"],
    [
      "可改系统配置",
      permissions.canManageSettings ? "是" : "否（仅所有者）",
    ],
    [
      "可管理成员",
      permissions.canManageMembers ? "是" : "否（仅所有者）",
    ],
  ];

  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        title="权限配置"
        description="权限按角色划分，由服务端强制校验；这里展示的是真实生效的规则。"
      />

      <section className={`${cardClass} min-w-0`}>
        <h2 className="text-lg font-semibold text-foreground">我的账号</h2>
        <dl className="mt-5 grid min-w-0 grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
          {accountInfo.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs font-medium text-muted-foreground">
                {label}
              </dt>
              <dd className="mt-1 break-words text-sm text-foreground">
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <section className={`${cardClass} min-w-0`}>
        <h2 className="text-lg font-semibold text-foreground">角色权限对照</h2>
        <div className="mt-5 min-w-0">
          <TableScrollHint />
          <div className="min-w-0 overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-muted-foreground">
                  <th className="px-3 py-3 font-medium">能力</th>
                  <th className="px-3 py-3 font-medium">所有者</th>
                  <th className="px-3 py-3 font-medium">成员</th>
                </tr>
              </thead>
              <tbody>
                {PERMISSION_ROWS.map((row) => (
                  <tr
                    key={row.label}
                    className="border-b border-border last:border-0"
                  >
                    <td className="max-w-lg break-words px-3 py-4 text-foreground">
                      {row.label}
                    </td>
                    <td className="px-3 py-4">
                      <Pill tone={row.owner ? "success" : "neutral"}>
                        {row.owner ? "允许" : "不允许"}
                      </Pill>
                    </td>
                    <td className="px-3 py-4">
                      <Pill tone={row.member ? "success" : "neutral"}>
                        {row.member ? "允许" : "不允许"}
                      </Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <p className="mt-4 break-words text-xs leading-5 text-muted-foreground">
          AI 助手不属于任何角色：它只能拟定提案，确认与发布永远由人完成。
        </p>
      </section>
    </div>
  );
}
