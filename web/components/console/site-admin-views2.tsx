"use client";

import { useMemo, useState } from "react";
import type { FormEvent } from "react";

import { Button } from "@/components/ui/button";
import {
  LEAD_STATUS,
  PROPOSAL_STATE,
  dateText,
  fileToBase64,
  num,
  specsText,
  str,
} from "@/lib/site-admin";
import type {
  CmsAgentConfig,
  SiteAdminLead,
  SiteAdminProposal,
  SiteAdminViewProps,
} from "@/lib/site-admin";
import {
  cardClass,
  Field,
  inputClass,
  PageHeader,
  Pager,
  Pill,
  selectClass,
  textareaClass,
} from "@/components/console/site-admin-views";

type LeadStatus = "all" | keyof typeof LEAD_STATUS;

type ImportDraftItem = {
  type: string;
  name: string;
  description: string;
  specs: string;
  imageAssetId: string;
  imageKind: string;
};

function EmptyState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-border bg-muted/30 px-5 py-10 text-center">
      <p className="break-words font-medium text-foreground">{title}</p>
      <p className="mx-auto mt-2 max-w-xl break-words text-sm leading-6 text-muted-foreground">
        {description}
      </p>
    </div>
  );
}

function MobileTableHint() {
  return (
    <p className="mb-2 text-xs text-muted-foreground sm:hidden">
      可左右滑动查看完整表格
    </p>
  );
}

function importDraftItems(proposal: SiteAdminProposal): ImportDraftItem[] {
  return (proposal.importItems ?? []).map((item) => ({
    type: str(item.type) || "product",
    name: str(item.name),
    description: str(item.description),
    specs: specsText(item.specs),
    imageAssetId: str(item.imageAssetId),
    imageKind: str(item.imageKind),
  }));
}

function proposalKey(proposal: SiteAdminProposal): string {
  return `${proposal.id}:${proposal.updatedAt ?? ""}:${JSON.stringify(
    proposal.importItems ?? [],
  )}`;
}

function ProposalCard({
  proposal,
  props,
}: {
  proposal: SiteAdminProposal;
  props: SiteAdminViewProps;
}) {
  const pending = proposal.state === "pending";
  const [items, setItems] = useState<ImportDraftItem[]>(() =>
    importDraftItems(proposal),
  );
  const [busy, setBusy] = useState<string | null>(null);
  const diff = proposal.diff ?? [];
  const changed =
    pending &&
    (diff.length > 0 ||
      (Boolean(proposal.content) &&
        JSON.stringify(proposal.content) !== JSON.stringify(props.data.draft)));

  const updateItem = (
    index: number,
    update: Partial<ImportDraftItem>,
  ) => {
    setItems((current) =>
      current.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...update } : item,
      ),
    );
  };

  const saveImportItems = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    const payloadItems = items
      .filter((item) => item.name.trim())
      .map((item) => ({
        type: item.type,
        name: item.name,
        description: item.description,
        specs: item.specs,
        imageAssetId: item.imageAssetId,
      }));

    setBusy("save");
    try {
      await props.mutate(
        `${props.apiBase}/agent/proposals/${encodeURIComponent(proposal.id)}/import-items`,
        { method: "PUT", body: { items: payloadItems } },
        "预览表已保存",
      );
    } catch {
      // mutate 已显示错误提示。
    } finally {
      setBusy(null);
    }
  };

  const runProposalAction = async (
    action: "confirm" | "reject" | "undo",
  ) => {
    if (busy) return;

    const confirmText: Record<typeof action, string> = {
      confirm: "确认将这份提案写入草稿？不会直接发布。",
      reject: "确定拒绝并丢弃这份提案？",
      undo: "撤销本次 AI 写入？草稿恢复到确认前状态（线上不受影响）。",
    };

    if (!window.confirm(confirmText[action])) return;

    const toastText: Record<typeof action, string> = {
      confirm: "提案已写入草稿（未发布）",
      reject: "提案已拒绝并丢弃",
      undo: "已撤销，草稿恢复",
    };

    setBusy(action);
    try {
      await props.mutate(
        `${props.apiBase}/agent/proposals/${encodeURIComponent(proposal.id)}/${action}`,
        { method: "POST", body: {} },
        toastText[action],
      );
    } catch {
      // mutate 已显示错误提示。
    } finally {
      setBusy(null);
    }
  };

  const kindLabel: Record<string, string> = {
    nl: "指令修改",
    import: "批量导入",
    batch: "批量操作",
  };

  return (
    <section className="min-w-0 rounded-2xl border border-border bg-white p-4 sm:p-5">
      <div className="flex min-w-0 flex-col gap-3">
        <div className="min-w-0 grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
          <p className="min-w-0 break-words font-semibold text-foreground">
            {proposal.summary || "助手提案"}
          </p>
          <div className="flex flex-wrap gap-2">
            <Pill
              tone={
                pending
                  ? "warning"
                  : proposal.state === "confirmed"
                    ? "success"
                    : "neutral"
              }
            >
              {PROPOSAL_STATE[proposal.state] || proposal.state}
            </Pill>
          {proposal.kind ? (
            <Pill>{kindLabel[proposal.kind] || proposal.kind}</Pill>
          ) : null}
          {pending &&
          props.data.approvals.find((a) => a.id === proposal.id)?.stale ? (
            <Pill tone="warning">
              已过期：
              {props.data.approvals.find((a) => a.id === proposal.id)
                ?.staleReason || "草稿已变更"}
            </Pill>
          ) : null}
          {proposal.undoneAt ? <Pill>已撤销</Pill> : null}
          </div>
        </div>

        <p className="break-words text-xs leading-5 text-muted-foreground">
          指令：{str(proposal.instruction)} · {dateText(proposal.createdAt)} ·
          来源：{str(proposal.source).includes("model") ? "模型拟定" : "安全整理"}
          {proposal.createdBy ? ` · 提出人：${proposal.createdBy}` : ""}
          {proposal.decidedAt
            ? ` · 处理：${dateText(proposal.decidedAt)}${
                proposal.decidedBy ? `（${proposal.decidedBy}）` : ""
              }`
            : ""}
        </p>

        {proposal.needsMaterial?.length ? (
          <p className="break-words text-sm leading-6 text-foreground">
            待补充/注意：{proposal.needsMaterial.join("；")}
          </p>
        ) : null}

        {diff.length ? (
          <div className="space-y-2 rounded-2xl bg-muted/40 p-3">
            {diff.map((item, index) => (
              <div
                key={`${item.label ?? "diff"}-${index}`}
                className="grid min-w-0 gap-1 border-b border-border/70 pb-2 last:border-0 last:pb-0 sm:grid-cols-[minmax(7rem,0.4fr)_minmax(0,1fr)]"
              >
                <strong className="break-words text-sm">
                  {item.label || "内容"}
                </strong>
                <div className="min-w-0 space-y-1 text-sm">
                  {item.before ? (
                    <p className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 text-muted-foreground">
                      <span className="self-start whitespace-nowrap rounded bg-muted px-1.5 py-0.5 text-xs font-medium">
                        修改前
                      </span>
                      <span className="min-w-0 break-words">{item.before}</span>
                    </p>
                  ) : null}
                  {item.after ? (
                    <p className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 text-foreground">
                      <span className="self-start whitespace-nowrap rounded bg-muted px-1.5 py-0.5 text-xs font-medium">
                        修改后
                      </span>
                      <span className="min-w-0 break-words">{item.after}</span>
                    </p>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        ) : null}

        {pending && proposal.kind === "import" && items.length ? (
          <form className="min-w-0 space-y-3" onSubmit={saveImportItems}>
            <div className="grid min-w-0 gap-3">
              {items.map((item, index) => {
                const selectedAsset = props.data.assets.find(
                  (asset) => asset.id === item.imageAssetId,
                );
                const isVirtual =
                  item.imageKind === "virtual" ||
                  selectedAsset?.kind === "virtual";

                return (
                  <div
                    key={`${proposal.id}-import-${index}`}
                    className="grid min-w-0 gap-3 rounded-2xl border border-border bg-muted/20 p-4"
                  >
                    <Field label="类型">
                      <select
                        className={selectClass}
                        value={item.type}
                        onChange={(event) =>
                          updateItem(index, { type: event.target.value })
                        }
                      >
                        <option value="product">产品</option>
                        <option value="article">文章</option>
                        <option value="page">页面</option>
                      </select>
                    </Field>

                    <Field label="名称">
                      <input
                        className={inputClass}
                        value={item.name}
                        onChange={(event) =>
                          updateItem(index, { name: event.target.value })
                        }
                      />
                    </Field>

                    <Field label="介绍">
                      <textarea
                        className={textareaClass}
                        rows={3}
                        value={item.description}
                        onChange={(event) =>
                          updateItem(index, {
                            description: event.target.value,
                          })
                        }
                      />
                    </Field>

                    <Field label="规格（每行 名称：值）">
                      <textarea
                        className={textareaClass}
                        rows={3}
                        value={item.specs}
                        onChange={(event) =>
                          updateItem(index, { specs: event.target.value })
                        }
                      />
                    </Field>

                    <Field label="图片">
                      <select
                        className={selectClass}
                        value={item.imageAssetId}
                        onChange={(event) => {
                          const asset = props.data.assets.find(
                            (candidate) => candidate.id === event.target.value,
                          );
                          updateItem(index, {
                            imageAssetId: event.target.value,
                            imageKind: asset?.kind ?? "",
                          });
                        }}
                      >
                        <option value="">无图片</option>
                        {props.data.assets.map((asset) => (
                          <option key={asset.id} value={asset.id}>
                            {asset.originalName || asset.fileName}
                            {asset.kind === "virtual" ? "（虚拟图）" : ""}
                          </option>
                        ))}
                      </select>
                      {isVirtual ? (
                        <span className="mt-2 block break-words text-xs text-muted-foreground">
                          虚拟产品仅供浏览
                        </span>
                      ) : null}
                    </Field>

                    <div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={Boolean(busy)}
                        onClick={() =>
                          setItems((current) =>
                            current.filter(
                              (_currentItem, itemIndex) =>
                                itemIndex !== index,
                            ),
                          )
                        }
                      >
                        移除
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>

            <Button type="submit" variant="ghost" disabled={Boolean(busy)}>
              {busy === "save" ? "处理中…" : "保存预览表修改"}
            </Button>
          </form>
        ) : null}

        {pending ? (
          <>
            <p className="break-words text-xs leading-5 text-muted-foreground">
              {props.data.approvals.find((a) => a.id === proposal.id)?.stale
                ? "该提案已过期：确认会覆盖之后的修改，已被拦截。请拒绝后让助手重新拟定。"
                : changed
                  ? "确认后仅写入草稿，不会直接发布；仍需生成预览、确认并通过发布门禁。确认后可撤销。"
                  : "本提案不改变草稿内容（材料不足时助手不会编造）。"}
            </p>
            <div className="flex min-w-0 flex-wrap gap-2">
              <Button
                type="button"
                disabled={
                  Boolean(busy) ||
                  Boolean(
                    props.data.approvals.find((a) => a.id === proposal.id)
                      ?.stale,
                  )
                }
                onClick={() => void runProposalAction("confirm")}
              >
                {busy === "confirm" ? "处理中…" : "确认写入草稿"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={Boolean(busy)}
                onClick={() => void runProposalAction("reject")}
              >
                {busy === "reject" ? "处理中…" : "拒绝并丢弃"}
              </Button>
            </div>
          </>
        ) : null}

        {proposal.state === "confirmed" && !proposal.undoneAt ? (
          <div>
            <Button
              type="button"
              variant="ghost"
              disabled={Boolean(busy)}
              onClick={() => void runProposalAction("undo")}
            >
              {busy === "undo" ? "处理中…" : "撤销本次写入"}
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function LeadStatusForm({
  lead,
  props,
}: {
  lead: SiteAdminLead;
  props: SiteAdminViewProps;
}) {
  const [status, setStatus] = useState(lead.status || "new");
  const [note, setNote] = useState(lead.note || "");
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    setBusy(true);
    try {
      await props.mutate(
        `${props.apiBase}/leads/${encodeURIComponent(lead.id)}/status`,
        {
          method: "POST",
          body: { status, note: note.trim() },
        },
        "询盘跟进状态已保存",
      );
    } catch {
      // mutate 已显示错误提示。
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="mt-5 min-w-0 space-y-4" onSubmit={submit}>
      <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
        <Field label="跟进状态">
          <select
            className={selectClass}
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            {Object.entries(LEAD_STATUS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="跟进备注">
          <input
            className={inputClass}
            value={note}
            placeholder="如：已电话沟通，等客户发规格"
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>
      </div>
      <Button type="submit" disabled={busy}>
        {busy ? "处理中…" : "保存跟进状态"}
      </Button>
    </form>
  );
}

export function LeadsView(props: SiteAdminViewProps) {
  const [leadStatus, setLeadStatus] = useState<LeadStatus>("all");
  const [leadQuery, setLeadQuery] = useState("");
  const [page, setPage] = useState(1);
  const [detailId, setDetailId] = useState<string | null>(null);

  const query = leadQuery.trim().toLowerCase();
  const items = useMemo(
    () =>
      props.data.leads.filter((lead) => {
        const status = lead.status || "new";
        const matchesStatus = leadStatus === "all" || status === leadStatus;
        const matchesQuery =
          !query ||
          [
            lead.company,
            lead.contactPerson,
            lead.email,
            lead.message,
            lead.productLine,
          ].some((value) => str(value).toLowerCase().includes(query));
        return matchesStatus && matchesQuery;
      }),
    [leadStatus, props.data.leads, query],
  );

  const pageCount = Math.max(1, Math.ceil(items.length / 10));
  const currentPage = Math.min(page, pageCount);
  const pageItems = items.slice((currentPage - 1) * 10, currentPage * 10);
  const detail = props.data.leads.find((lead) => lead.id === detailId);

  return (
    <div className="min-w-0">
      <PageHeader
        title="询盘管理"
        description="访客在站点联系页提交的留言。标记状态、写跟进备注，方便团队接力。"
      />

      <section className={cardClass}>
        <div className="flex min-w-0 flex-col gap-4">
          <div className="-mx-1 flex min-w-0 gap-2 overflow-x-auto px-1 pb-1">
            {[
              ["all", `全部 ${props.data.leads.length}`] as const,
              ...Object.entries(LEAD_STATUS).map(([value, label]) => [
                value,
                `${label} ${
                  props.data.leads.filter(
                    (lead) => (lead.status || "new") === value,
                  ).length
                }`,
              ] as const),
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={`shrink-0 rounded-full px-4 py-2 text-sm font-medium transition ${
                  leadStatus === value
                    ? "bg-primary text-white"
                    : "border border-border bg-white text-foreground hover:bg-muted"
                }`}
                onClick={() => {
                  setLeadStatus(value);
                  setPage(1);
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <input
            type="search"
            className={inputClass}
            placeholder="搜索公司、联系人、邮箱或留言"
            aria-label="搜索询盘"
            value={leadQuery}
            onChange={(event) => {
              setLeadQuery(event.target.value);
              setPage(1);
            }}
          />

          {items.length ? (
            <>
              <MobileTableHint />
              <div className="min-w-0 overflow-x-auto">
                <table className="w-full min-w-[920px] border-collapse text-left text-sm">
                  <thead className="border-b border-border text-muted-foreground">
                    <tr>
                      <th className="px-3 py-3 font-medium">公司 / 联系人</th>
                      <th className="px-3 py-3 font-medium">邮箱</th>
                      <th className="px-3 py-3 font-medium">意向产品</th>
                      <th className="px-3 py-3 font-medium">留言摘要</th>
                      <th className="px-3 py-3 font-medium">时间</th>
                      <th className="px-3 py-3 font-medium">状态</th>
                      <th className="px-3 py-3 text-right font-medium">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageItems.map((lead) => {
                      const status = lead.status || "new";
                      const message = str(lead.message);
                      return (
                        <tr
                          key={lead.id}
                          className="border-b border-border/70 last:border-0"
                        >
                          <td className="max-w-56 px-3 py-4">
                            <strong className="block break-words">
                              {lead.company || "未填公司"}
                            </strong>
                            <span className="mt-1 block break-words text-xs text-muted-foreground">
                              {str(lead.contactPerson)}{" "}
                              {str(lead.countryRegion)}
                            </span>
                          </td>
                          <td className="max-w-48 min-w-44 break-words px-3 py-4">
                            {str(lead.email)}
                          </td>
                          <td className="max-w-40 break-words px-3 py-4">
                            {lead.productLine || "—"}
                          </td>
                          <td className="max-w-64 break-words px-3 py-4">
                            {message.slice(0, 48)}
                            {message.length > 48 ? "…" : ""}
                          </td>
                          <td className="whitespace-nowrap px-3 py-4">
                            {dateText(lead.createdAt)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-4">
                            <Pill
                              tone={
                                status === "new"
                                  ? "warning"
                                  : status === "replied"
                                    ? "success"
                                    : "neutral"
                              }
                            >
                              {LEAD_STATUS[status] || "未读"}
                            </Pill>
                          </td>
                          <td className="px-3 py-4 text-right">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setDetailId((current) =>
                                  current === lead.id ? null : lead.id,
                                )
                              }
                            >
                              {detailId === lead.id ? "收起" : "查看详情"}
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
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
            <EmptyState
              title={props.data.leads.length ? "没有符合条件的询盘" : "暂无询盘"}
              description={
                props.data.leads.length
                  ? "换个状态或清空搜索词试试。"
                  : "站点发布后，访客在联系页提交的留言会出现在这里。"
              }
            />
          )}

          {detail ? (
            <div className="min-w-0 border-t border-border pt-5">
              <h2 className="text-lg font-semibold">询盘详情</h2>
              <dl className="mt-4 grid min-w-0 grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-[minmax(8rem,auto)_minmax(0,1fr)]">
                <dt className="text-sm text-muted-foreground">公司</dt>
                <dd className="min-w-0 break-words text-sm">
                  {detail.company || "未填"}
                </dd>
                <dt className="text-sm text-muted-foreground">联系人</dt>
                <dd className="min-w-0 break-words text-sm">
                  {detail.contactPerson || "未填"}
                </dd>
                <dt className="text-sm text-muted-foreground">邮箱</dt>
                <dd className="min-w-0 break-all text-sm">
                  {detail.email ? (
                    <a
                      className="text-primary underline-offset-4 hover:underline"
                      href={`mailto:${detail.email}`}
                    >
                      {detail.email}
                    </a>
                  ) : (
                    "未填"
                  )}
                </dd>
                <dt className="text-sm text-muted-foreground">国家 / 地区</dt>
                <dd className="min-w-0 break-words text-sm">
                  {detail.countryRegion || "未填"}
                </dd>
                <dt className="text-sm text-muted-foreground">意向产品</dt>
                <dd className="min-w-0 break-words text-sm">
                  {detail.productLine || "未填"}
                </dd>
                <dt className="text-sm text-muted-foreground">提交时间</dt>
                <dd className="min-w-0 break-words text-sm">
                  {dateText(detail.createdAt)}
                </dd>
                <dt className="text-sm text-muted-foreground">留言</dt>
                <dd className="min-w-0 break-words text-sm">
                  {str(detail.message)}
                </dd>
                {detail.note ? (
                  <>
                    <dt className="text-sm text-muted-foreground">跟进备注</dt>
                    <dd className="min-w-0 break-words text-sm">
                      {detail.note}
                    </dd>
                  </>
                ) : null}
              </dl>

              {detail.statusHistory?.length ? (
                <p className="mt-4 break-words text-xs leading-5 text-muted-foreground">
                  状态记录：
                  {detail.statusHistory
                    .map((history) => {
                      const status = str(history.status);
                      return `${dateText(history.at)} ${
                        LEAD_STATUS[status] || status
                      }${history.by ? `（${history.by}）` : ""}`;
                    })
                    .join(" · ")}
                </p>
              ) : null}

              <LeadStatusForm
                key={`${detail.id}:${detail.status || "new"}:${detail.note || ""}`}
                lead={detail}
                props={props}
              />
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}

function ProposalList({
  proposals,
  props,
}: {
  proposals: SiteAdminProposal[];
  props: SiteAdminViewProps;
}) {
  if (!proposals.length) return null;

  return (
    <div className="mt-4 grid min-w-0 gap-4">
      {proposals.map((proposal) => (
        <ProposalCard
          key={proposalKey(proposal)}
          proposal={proposal}
          props={props}
        />
      ))}
    </div>
  );
}

function validateImageFile(file: File): void {
  const extension = file.name.toLowerCase().split(".").pop() || "";
  const expectedMime: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
  };

  if (!expectedMime[extension] || (file.type && file.type !== expectedMime[extension])) {
    throw new Error(
      `图片文件「${file.name}」格式不受支持，请选择 PNG、JPG 或 WebP 图片。`,
    );
  }

  if (file.size > 2 * 1024 * 1024) {
    throw new Error(`图片文件「${file.name}」超过 2MB，请压缩后重试。`);
  }
}

function validateDocumentFile(file: File): void {
  const extension = file.name.toLowerCase().split(".").pop() || "";
  const accepted = ["txt", "md", "markdown", "csv", "docx"];

  if (!accepted.includes(extension)) {
    throw new Error(
      `资料文件「${file.name}」格式不受支持，请选择 txt、md、markdown、csv 或 docx 文件。`,
    );
  }
}

function selectedFiles(form: HTMLFormElement, name: string): File[] {
  return new FormData(form)
    .getAll(name)
    .filter((entry): entry is File => entry instanceof File && Boolean(entry.name));
}

export function AgentView(props: SiteAdminViewProps) {
  const [instruction, setInstruction] = useState("");
  const [imageKind, setImageKind] = useState<"real" | "virtual">("real");
  const [importInstruction, setImportInstruction] = useState("");
  const [importText, setImportText] = useState("");
  const [imageFileNames, setImageFileNames] = useState("");
  const [docFileNames, setDocFileNames] = useState("");

  const selectedFileNames = (files: FileList | null) =>
    Array.from(files ?? [], (file) => file.name).join("、");

  const renderFileSelection = (names: string) => (
    <>
      <span className="inline-flex shrink-0 cursor-pointer items-center rounded-lg border border-border bg-white px-3 py-2 text-sm font-medium text-foreground hover:bg-muted peer-focus-visible:ring-2 peer-focus-visible:ring-foreground peer-focus-visible:ring-offset-2">
        选择文件
      </span>
      <span
        className="min-w-0 flex-1 break-words text-sm text-muted-foreground"
        aria-live="polite"
      >
        {names || "未选择文件"}
      </span>
    </>
  );
  const [preset, setPreset] = useState("hide-banners");
  const [busy, setBusy] = useState<string | null>(null);

  const submitInstruction = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    setBusy("instruction");
    try {
      await props.mutate(
        `${props.apiBase}/agent`,
        {
          method: "POST",
          body: { instruction: instruction.trim() },
        },
        "助手提案已生成，请确认或拒绝",
      );
      setInstruction("");
    } catch {
      // mutate 已显示错误提示。
    } finally {
      setBusy(null);
    }
  };

  const submitImport = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    const form = event.currentTarget;
    const images = selectedFiles(form, "images");
    const documents = selectedFiles(form, "docs");

    let files: Array<{
      fileName: string;
      kind: "image" | "text";
      imageKind?: "real" | "virtual";
      dataBase64: string;
    }>;

    try {
      images.forEach(validateImageFile);
      documents.forEach(validateDocumentFile);
      files = await Promise.all([
        ...images.map(async (file) => ({
          fileName: file.name,
          kind: "image" as const,
          imageKind,
          dataBase64: await fileToBase64(file),
        })),
        ...documents.map(async (file) => ({
          fileName: file.name,
          kind: "text" as const,
          dataBase64: await fileToBase64(file),
        })),
      ]);
    } catch (error) {
      props.toast(
        error instanceof Error ? error.message : "文件读取失败",
        true,
      );
      return;
    }

    setBusy("import");
    try {
      await props.mutate(
        `${props.apiBase}/agent/import`,
        {
          method: "POST",
          body: {
            files,
            text: importText,
            instruction: importInstruction.trim(),
          },
        },
        "导入预览已生成，请检查预览表后确认",
      );
      form.reset();
      setImageKind("real");
      setImportInstruction("");
      setImportText("");
    } catch {
      // mutate 已显示错误提示。
    } finally {
      setBusy(null);
    }
  };

  const submitBatch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    setBusy("batch");
    try {
      await props.mutate(
        `${props.apiBase}/agent/batch`,
        { method: "POST", body: { preset } },
        "批量操作预览已生成，请确认或拒绝",
      );
      setPreset("hide-banners");
    } catch {
      // mutate 已显示错误提示。
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="min-w-0">
      <PageHeader
        title="AI 助手"
        description="全部交给助手：说一句话改站、批量导入产品图片和资料、批量操作。助手只用您给的资料拟定提案并预览差异，不编造价格、认证和数字；确认后才写入草稿，发布仍走发布流程。"
      />

      <div className="grid min-w-0 gap-5">
        {props.data.agentStatus.enabled === false ? (
          <section className={cardClass}>
            <strong className="text-foreground">AI 助手已被所有者关闭。</strong>
            <span className="text-muted-foreground">
              在「Agent
              配置」中重新启用后才能拟定/确认提案；拒绝提案与直接编辑内容不受影响。
            </span>
          </section>
        ) : null}
        {props.data.agentStatus.autoDraft ? (
          <section className={cardClass}>
            <span className="text-muted-foreground">
              主动拟稿尚未接通后台定时任务：助手不会自行生成提案，仍需您在下方发起。
            </span>
          </section>
        ) : null}
        <section className={cardClass}>
          <h2 className="text-xl font-semibold">说一句话改站</h2>
          <p className="mt-2 break-words text-sm leading-6 text-muted-foreground">
            例如：「把首页标题改成：专注精密连接件」「新增产品：折叠椅，航空铝架，承重150kg」「写一篇文章：新产线投产，……」「换成工业专业风格」「新增横幅：春季新品｜全线上市」。
          </p>
          <form className="mt-4 min-w-0 space-y-4" onSubmit={submitInstruction}>
            <Field label="给助手的指令">
              <textarea
                className={textareaClass}
                rows={3}
                required
                placeholder="请描述想怎么改…"
                value={instruction}
                onChange={(event) => setInstruction(event.target.value)}
              />
            </Field>
            <Button type="submit" disabled={Boolean(busy)}>
              {busy === "instruction" ? "处理中…" : "让助手拟定提案"}
            </Button>
          </form>
        </section>

        <section className={cardClass}>
          <h2 className="text-xl font-semibold">批量导入产品 / 文章</h2>
          <p className="mt-2 break-words text-sm leading-6 text-muted-foreground">
            一次选很多图片 + 资料文件（txt / md / csv / docx），或直接粘贴文本。助手会自动分拣成产品和文章、把图片配到对应产品、填好介绍和规格，先出可编辑预览表，您确认后才写入草稿。虚拟图片会标注「虚拟产品仅供浏览」。
          </p>
          <form
            className="mt-4 min-w-0 space-y-4"
            onSubmit={submitImport}
            onReset={() => {
              setImageFileNames("");
              setDocFileNames("");
            }}
          >
            <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
              <Field label="图片文件（可多选）">
                <span className="flex min-w-0 cursor-pointer items-center gap-3">
                  <input
                    className="sr-only peer"
                    type="file"
                    name="images"
                    accept="image/png,image/jpeg,image/webp"
                    multiple
                    onChange={(event) =>
                      setImageFileNames(selectedFileNames(event.currentTarget.files))
                    }
                  />
                  {renderFileSelection(imageFileNames)}
                </span>
              </Field>
              <Field label="图片类型">
                <select
                  className={selectClass}
                  value={imageKind}
                  onChange={(event) =>
                    setImageKind(event.target.value as "real" | "virtual")
                  }
                >
                  <option value="real">真实照片</option>
                  <option value="virtual">AI 生成（虚拟图，带标注）</option>
                </select>
              </Field>
              <Field label="资料文件（可多选）">
                <span className="flex min-w-0 cursor-pointer items-center gap-3">
                  <input
                    className="sr-only peer"
                    type="file"
                    name="docs"
                    accept=".txt,.md,.markdown,.csv,.docx"
                    multiple
                    onChange={(event) =>
                      setDocFileNames(selectedFileNames(event.currentTarget.files))
                    }
                  />
                  {renderFileSelection(docFileNames)}
                </span>
              </Field>
              <Field label="补充说明（可选）">
                <input
                  className={inputClass}
                  value={importInstruction}
                  placeholder="如：这些都是户外产品，文章单独成栏目"
                  onChange={(event) =>
                    setImportInstruction(event.target.value)
                  }
                />
              </Field>
            </div>

            <Field
              label="或粘贴资料文本"
              hint="每个产品一段，用 --- 分隔；可写「产品名称：…」「介绍：…」「材质：…」"
            >
              <textarea
                className={textareaClass}
                rows={5}
                value={importText}
                placeholder={
                  "产品名称：折叠露营椅\n介绍：航空铝架，收纳体积小\n承重：150kg\n---\n产品名称：铝合金蛋卷桌\n介绍：阳极氧化铝面，免工具安装"
                }
                onChange={(event) => setImportText(event.target.value)}
              />
            </Field>

            <Button type="submit" disabled={Boolean(busy)}>
              {busy === "import" ? "处理中…" : "导入并生成预览"}
            </Button>
          </form>
        </section>

        <section className={cardClass}>
          <h2 className="text-xl font-semibold">批量操作</h2>
          <form className="mt-4 min-w-0 space-y-4" onSubmit={submitBatch}>
            <Field label="选择批量操作">
              <select
                className={selectClass}
                value={preset}
                onChange={(event) => setPreset(event.target.value)}
              >
                <option value="hide-banners">隐藏全部横幅</option>
                <option value="show-banners">显示全部横幅</option>
                <option value="hide-links">隐藏全部友情链接</option>
                <option value="show-links">显示全部友情链接</option>
                <option value="publish-articles">全部草稿文章设为待发布</option>
                <option value="delete-draft-articles">删除全部草稿文章</option>
              </select>
            </Field>
            <Button
              type="submit"
              variant="ghost"
              disabled={Boolean(busy)}
            >
              {busy === "batch" ? "处理中…" : "生成批量操作预览"}
            </Button>
          </form>
        </section>

        <section className={cardClass}>
          <h2 className="text-xl font-semibold">
            助手提案（{props.data.proposals.length}）
          </h2>
          {props.data.proposals.length ? (
            <ProposalList
              proposals={props.data.proposals}
              props={props}
            />
          ) : (
            <div className="mt-4">
              <EmptyState
                title="暂无助手提案"
                description="在上方输入指令或批量导入，助手会拟定一份可确认、可拒绝、可撤销的修改提案。"
              />
            </div>
          )}
        </section>

        <section className={cardClass}>
          <h2 className="text-xl font-semibold">
            助手任务历史（最近 {props.data.agentTasks.length} 条）
          </h2>
          {props.data.agentTasks.length ? (
            <>
              <div className="mt-4 min-w-0 overflow-x-auto rounded-2xl border border-border">
                <table className="w-full min-w-[640px] border-collapse text-left text-sm">
                  <thead className="bg-gray-50 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3">任务</th>
                      <th className="px-4 py-3">状态</th>
                      <th className="px-4 py-3">提出时间</th>
                      <th className="px-4 py-3">处理</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {props.data.agentTasks.map((task) => (
                      <tr key={task.id} className="align-middle">
                        <td className="px-4 py-3">
                          <strong className="break-words font-semibold text-foreground">
                            {task.summary || "助手任务"}
                          </strong>
                          <div className="mt-1 break-words text-xs text-muted-foreground">
                            {task.instruction || ""}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <Pill
                            tone={
                              task.state === "pending"
                                ? "warning"
                                : task.state === "confirmed"
                                  ? "success"
                                  : "neutral"
                            }
                          >
                            {PROPOSAL_STATE[task.state] || task.state}
                          </Pill>
                          {task.undoneAt ? <Pill>已撤销</Pill> : null}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                          {dateText(task.createdAt)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                          {dateText(task.decidedAt)}
                          {task.decidedBy ? `（${task.decidedBy}）` : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-3 text-sm text-muted-foreground">
                任务历史自本功能上线起记录（上限 200
                条）；更早的提案仅能回填现存的最近 50 份。
              </p>
            </>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              暂无任务历史。助手拟定提案后，每次任务与处理结果都会记录在这里。
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

export function ApprovalsView(props: SiteAdminViewProps) {
  const pending = props.data.proposals.filter(
    (proposal) => proposal.state === "pending",
  );
  const decided = props.data.proposals.filter(
    (proposal) => proposal.state !== "pending",
  );
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(decided.length / 10));
  const currentPage = Math.min(page, pageCount);
  const pageItems = decided.slice((currentPage - 1) * 10, currentPage * 10);

  return (
    <div className="min-w-0">
      <PageHeader
        title="审批管理"
        description="所有需要您拍板的事项集中在这里。目前审批对象是 AI 助手提案（单阶段人工确认，多级审批未接通）：确认只写入草稿，发布永远需要您走完发布流程。不支持批量确认——确认一份后草稿版本变化，其余需逐份核对。"
      />

      <div className="grid min-w-0 gap-5">
        <section className={cardClass}>
          <h2 className="text-xl font-semibold">待审批（{pending.length}）</h2>
          {num(props.data.approvalsMeta.stale) > 0 ? (
            <div className="mt-3 flex min-w-0 flex-wrap items-center gap-3">
              <span className="text-sm text-muted-foreground">
                {num(props.data.approvalsMeta.stale)}{" "}
                条提案已过期（草稿/CMS 已变更，确认会被拦截）
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (
                    !window.confirm(
                      "批量拒绝全部过期提案？过期提案确认会被拦截，拒绝后可让助手重新拟定。",
                    )
                  ) {
                    return;
                  }
                  void props.mutate(
                    `${props.apiBase}/agent/proposals/bulk-reject`,
                    { method: "POST", body: { staleOnly: true } },
                    "过期提案已批量拒绝",
                  );
                }}
              >
                批量拒绝过期提案
              </Button>
            </div>
          ) : null}
          {pending.length ? (
            <ProposalList proposals={pending} props={props} />
          ) : (
            <div className="mt-4">
              <EmptyState
                title="没有待审批事项"
                description="AI 助手的新提案会出现在这里等您确认。"
              />
            </div>
          )}
        </section>

        <section className={cardClass}>
          <h2 className="text-xl font-semibold">已处理（{decided.length}）</h2>
          {decided.length ? (
            <div className="mt-4 min-w-0">
              <MobileTableHint />
              <div className="min-w-0 overflow-x-auto">
                <table className="w-full min-w-[720px] border-collapse text-left text-sm">
                  <thead className="border-b border-border text-muted-foreground">
                    <tr>
                      <th className="px-3 py-3 font-medium">提案</th>
                      <th className="px-3 py-3 font-medium">结果</th>
                      <th className="px-3 py-3 font-medium">提出时间</th>
                      <th className="px-3 py-3 font-medium">处理时间</th>
                      <th className="px-3 py-3 font-medium">处理人</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageItems.map((proposal) => (
                      <tr
                        key={proposal.id}
                        className="border-b border-border/70 last:border-0"
                      >
                        <td className="max-w-80 px-3 py-4">
                          <strong className="block break-words">
                            {proposal.summary || "助手提案"}
                          </strong>
                          <span className="mt-1 block break-words text-xs text-muted-foreground">
                            {str(proposal.instruction)}
                          </span>
                        </td>
                        <td className="px-3 py-4">
                          <Pill
                            tone={
                              proposal.state === "confirmed"
                                ? "success"
                                : "neutral"
                            }
                          >
                            {PROPOSAL_STATE[proposal.state] || proposal.state}
                          </Pill>
                        </td>
                        <td className="whitespace-nowrap px-3 py-4">
                          {dateText(proposal.createdAt)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-4">
                          {dateText(proposal.decidedAt)}
                        </td>
                        <td className="max-w-40 break-words px-3 py-4">
                          {proposal.decidedBy || "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager
                total={decided.length}
                page={currentPage}
                pageSize={10}
                onPageChange={setPage}
              />
            </div>
          ) : (
            <div className="mt-4">
              <EmptyState
                title="暂无已处理记录"
                description="确认或拒绝过的提案会留档在这里。"
              />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function Meter({
  label,
  value,
  total,
}: {
  label: string;
  value: number;
  total: number;
}) {
  const percent = total
    ? Math.round((num(value) / num(total)) * 100)
    : 0;

  return (
    <div className="grid min-w-0 grid-cols-[minmax(5rem,auto)_minmax(0,1fr)_auto] items-center gap-3 py-2">
      <span className="break-words text-sm text-foreground">{label}</span>
      <div
        className="h-2 min-w-0 overflow-hidden rounded-full bg-primary/10"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.max(0, Math.min(100, percent))}
      >
        <div
          className="h-full rounded-full bg-primary"
          style={{ width: `${Math.max(0, Math.min(100, percent))}%` }}
        />
      </div>
      <span className="text-sm tabular-nums text-foreground">{value}</span>
    </div>
  );
}

export function StatsView(props: SiteAdminViewProps) {
  const stats = props.data.stats;
  const leads = stats.leads;
  const proposals = stats.proposals;
  const generation = stats.generation;
  const assets = stats.assets;
  const articles = stats.articles;

  const leadTotal = leads?.total ?? props.data.leads.length;
  const proposalTotal = proposals?.total ?? props.data.proposals.length;
  const pendingCount =
    proposals?.pending ??
    props.data.proposals.filter((proposal) => proposal.state === "pending")
      .length;
  const confirmedCount =
    proposals?.confirmed ??
    props.data.proposals.filter((proposal) => proposal.state === "confirmed")
      .length;
  const rejectedCount =
    proposals?.rejected ??
    props.data.proposals.filter((proposal) => proposal.state === "rejected")
      .length;
  const articleTotal = articles?.total ?? props.data.cms.articles.length;
  const publishedArticles =
    articles?.published ??
    props.data.cms.articles.filter((article) => article.status === "published")
      .length;

  const collectionStats = [
    {
      label: "栏目",
      total:
        stats.columns?.total ?? props.data.cms.columns.length,
      detail: `显示中 ${
        stats.columns?.visible ??
        props.data.cms.columns.filter((item) => item.visible).length
      }`,
    },
    {
      label: "标签",
      total: stats.tags?.total ?? props.data.cms.tags.length,
      detail: "文章分类标签",
    },
    {
      label: "友情链接",
      total: stats.links?.total ?? props.data.cms.links.length,
      detail: `显示中 ${
        stats.links?.visible ??
        props.data.cms.links.filter((item) => item.visible).length
      }`,
    },
    {
      label: "横幅广告",
      total: stats.banners?.total ?? props.data.cms.banners.length,
      detail: `显示中 ${
        stats.banners?.visible ??
        props.data.cms.banners.filter((item) => item.visible).length
      }`,
    },
  ];

  return (
    <div className="min-w-0">
      <PageHeader
        title="AI 统计"
        description="只统计后台里真实发生过的事情：询盘、提案、生成与内容数量。访问量未接入统计，不会显示估算数字。"
      />

      <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <div className={cardClass}>
          <strong className="block break-words text-3xl font-semibold tabular-nums">
            {leadTotal}
          </strong>
          <span className="mt-2 block break-words text-sm text-muted-foreground">
            询盘总数
            {leads?.lastInquiryAt
              ? ` · 最近 ${dateText(leads.lastInquiryAt)}`
              : ""}
          </span>
        </div>
        <div className={cardClass}>
          <strong className="block break-words text-3xl font-semibold tabular-nums">
            {proposalTotal}
          </strong>
          <span className="mt-2 block break-words text-sm text-muted-foreground">
            助手提案 · 待确认 {pendingCount}
          </span>
        </div>
        <div className={cardClass}>
          <strong className="block break-words text-3xl font-semibold tabular-nums">
            {generation?.total ?? 0}
          </strong>
          <span className="mt-2 block break-words text-sm text-muted-foreground">
            累计生成次数
            {generation?.thisMonth !== undefined
              ? ` · 本月 ${generation.thisMonth}`
              : ""}
          </span>
        </div>
        <div className={cardClass}>
          <strong className="block break-words text-3xl font-semibold tabular-nums">
            {articleTotal}
          </strong>
          <span className="mt-2 block break-words text-sm text-muted-foreground">
            文章 · 已设为发布 {publishedArticles}
          </span>
        </div>
        <div className={cardClass}>
          <strong className="block break-words text-3xl font-semibold">
            未接入
          </strong>
          <span className="mt-2 block break-words text-sm text-muted-foreground">
            访问量统计尚未接入，无数据可显示
          </span>
        </div>
      </div>

      <div className="mt-5 grid min-w-0 grid-cols-1 gap-5 lg:grid-cols-2">
        <section className={cardClass}>
          <h2 className="text-xl font-semibold">询盘跟进分布</h2>
          {leadTotal ? (
            <div className="mt-4">
              {Object.entries(LEAD_STATUS).map(([status, label]) => (
                <Meter
                  key={status}
                  label={label}
                  value={
                    leads?.[status] !== undefined
                      ? num(leads[status])
                      : props.data.leads.filter(
                          (lead) => (lead.status || "new") === status,
                        ).length
                  }
                  total={num(leadTotal)}
                />
              ))}
            </div>
          ) : (
            <div className="mt-4">
              <EmptyState
                title="暂无询盘数据"
                description="收到第一条询盘后，这里会显示跟进分布。"
              />
            </div>
          )}
        </section>

        <section className={cardClass}>
          <h2 className="text-xl font-semibold">助手提案结果</h2>
          {proposalTotal ? (
            <div className="mt-4">
              <Meter
                label="待确认"
                value={num(pendingCount)}
                total={num(proposalTotal)}
              />
              <Meter
                label="已确认"
                value={num(confirmedCount)}
                total={num(proposalTotal)}
              />
              <Meter
                label="已拒绝"
                value={num(rejectedCount)}
                total={num(proposalTotal)}
              />
            </div>
          ) : (
            <div className="mt-4">
              <EmptyState
                title="暂无提案数据"
                description="让 AI 助手拟定第一份提案后，这里会显示结果分布。"
              />
            </div>
          )}
        </section>
      </div>

      <section className={`${cardClass} mt-5`}>
        <h2 className="text-xl font-semibold">内容与生成明细</h2>
        <div className="mt-4 min-w-0">
          <MobileTableHint />
          <div className="min-w-0 overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse text-left text-sm">
              <thead className="border-b border-border text-muted-foreground">
                <tr>
                  <th className="px-3 py-3 font-medium">项目</th>
                  <th className="px-3 py-3 font-medium">数量</th>
                  <th className="px-3 py-3 font-medium">说明</th>
                </tr>
              </thead>
              <tbody>
                {collectionStats.map((item) => (
                  <tr
                    key={item.label}
                    className="border-b border-border/70 last:border-0"
                  >
                    <td className="px-3 py-3">{item.label}</td>
                    <td className="px-3 py-3 tabular-nums">{item.total}</td>
                    <td className="break-words px-3 py-3 text-muted-foreground">
                      {item.detail}
                    </td>
                  </tr>
                ))}
                <tr className="border-b border-border/70">
                  <td className="px-3 py-3">媒体图片</td>
                  <td className="px-3 py-3 tabular-nums">
                    {assets?.total ?? props.data.assets.length}
                  </td>
                  <td className="break-words px-3 py-3 text-muted-foreground">
                    真实照片{" "}
                    {assets?.real ??
                      props.data.assets.filter(
                        (asset) => asset.kind !== "virtual",
                      ).length}{" "}
                    · 虚拟图片{" "}
                    {assets?.virtual ??
                      props.data.assets.filter(
                        (asset) => asset.kind === "virtual",
                      ).length}
                  </td>
                </tr>
                <tr className="border-b border-border/70">
                  <td className="px-3 py-3">最近生成</td>
                  <td className="px-3 py-3" colSpan={2}>
                    {dateText(
                      generation?.lastGeneratedAt ||
                        props.data.site.generatedAt,
                    )}
                  </td>
                </tr>
                {generation?.orgLimitPerMonth !== null &&
                generation?.orgLimitPerMonth !== undefined ? (
                  <tr className="border-b border-border/70">
                    <td className="px-3 py-3">本月生成额度</td>
                    <td className="break-words px-3 py-3" colSpan={2}>
                      已用 {generation.orgUsedThisMonth ?? 0} /{" "}
                      {generation.orgLimitPerMonth} 次（组织共享）· 剩余{" "}
                      {generation.orgRemainingThisMonth ?? "—"} 次
                    </td>
                  </tr>
                ) : null}
                <tr>
                  <td className="px-3 py-3">资料完整度</td>
                  <td className="px-3 py-3" colSpan={2}>
                    {stats.completenessPercent ??
                      props.data.completeness.percent ??
                      0}
                    %
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}

function AgentConfigForm({
  config,
  props,
}: {
  config: CmsAgentConfig;
  props: SiteAdminViewProps;
}) {
  const [enabled, setEnabled] = useState(config.enabled !== false);
  const [autoDraft, setAutoDraft] = useState(config.autoDraft === true);
  const [tone, setTone] = useState(config.tone ?? "");
  const [forbiddenTopics, setForbiddenTopics] = useState(
    config.forbiddenTopics.join("，"),
  );
  const [instructions, setInstructions] = useState(config.instructions ?? "");
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    setBusy(true);
    try {
      await props.mutate(
        `${props.apiBase}/cms/agent-config`,
        {
          method: "PUT",
          body: {
            enabled,
            autoDraft,
            tone: tone.trim(),
            forbiddenTopics: forbiddenTopics
              .split(/[,，、]/)
              .map((topic) => topic.trim())
              .filter(Boolean),
            instructions: instructions.trim(),
            requireApproval: true,
          },
        },
        "Agent 配置已保存",
      );
    } catch {
      // mutate 已显示错误提示。
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={cardClass}>
      <h2 className="text-xl font-semibold">助手行为</h2>
      <form className="mt-4 min-w-0 space-y-4" onSubmit={submit}>
        <label className="flex min-w-0 items-start gap-3 text-sm">
          <input
            className="mt-1 size-4 shrink-0 accent-primary"
            type="checkbox"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
          />
          <span className="break-words">启用 AI 助手</span>
        </label>

        <label className="flex min-w-0 items-start gap-3 text-sm">
          <input
            className="mt-1 size-4 shrink-0 accent-primary"
            type="checkbox"
            checked={autoDraft}
            onChange={(event) => setAutoDraft(event.target.checked)}
          />
          <span className="break-words">
            允许助手主动整理草稿提案（仍需您确认）
          </span>
        </label>

        <p className="break-words text-sm leading-6 text-muted-foreground">
          主动拟稿尚未接通后台定时任务：开启后助手也不会自行生成提案，仍需您在「AI
          助手」页发起。关闭「启用 AI
          助手」后，新的提案拟定与确认会被拦截（拒绝与直接编辑不受影响）。禁止话题为短语拦截，不是语义级保证。
        </p>

        <label className="flex min-w-0 items-start gap-3 text-sm text-muted-foreground">
          <input
            className="mt-1 size-4 shrink-0"
            type="checkbox"
            checked
            disabled
            readOnly
          />
          <span className="break-words">
            所有提案必须经您确认（固定开启，不可关闭）
          </span>
        </label>

        <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
          <Field label="文案语气" hint="如：专业稳重、亲切简洁">
            <input
              className={inputClass}
              value={tone}
              onChange={(event) => setTone(event.target.value)}
            />
          </Field>
          <Field
            label="禁止话题"
            hint="多个用逗号分隔，如：价格承诺，认证资质"
          >
            <input
              className={inputClass}
              value={forbiddenTopics}
              onChange={(event) => setForbiddenTopics(event.target.value)}
            />
          </Field>
          <Field label="给助手的长期指令" wide>
            <textarea
              className={textareaClass}
              rows={4}
              placeholder="如：介绍产品时先讲应用场景，不要出现未经证实的数据。"
              value={instructions}
              onChange={(event) => setInstructions(event.target.value)}
            />
          </Field>
        </div>

        <Button type="submit" disabled={busy}>
          {busy ? "处理中…" : "保存 Agent 配置"}
        </Button>
      </form>
    </section>
  );
}

export function AgentConfigView(props: SiteAdminViewProps) {
  const config = props.data.cms.agentConfig;

  return (
    <div className="min-w-0">
      <PageHeader
        title="Agent 配置"
        description="决定 AI 助手的工作方式。无论怎么配置，助手都只能拟定提案：写入草稿要您确认，发布要走完发布流程，这一条不能关闭。"
      />
      <AgentConfigForm
        key={JSON.stringify(config)}
        config={config}
        props={props}
      />
    </div>
  );
}
