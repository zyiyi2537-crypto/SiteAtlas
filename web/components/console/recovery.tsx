"use client";

// Structured recovery guidance + repetition warnings rendering
// (2026-12-22). Data: delivery core report.recovery / report.repetition,
// normalized by console/server.mjs. This component never invents
// guidance: malformed or absent data renders nothing and the caller
// keeps its plain error/checks fallback.

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}
function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export type RecoveryAction = {
  kind: string;
  target: string | null;
  available: boolean;
  label: string;
};
export type RecoveryItem = {
  code: string;
  severity: "error" | "pending";
  retryable: boolean;
  unchangedRetry: string;
  happened: string;
  tried: string;
  avoid: string;
  action: RecoveryAction;
  page: string;
};
export type Recovery = {
  status: "blocked" | "pending" | "clear";
  items: RecoveryItem[];
};

export function parseRecovery(value: unknown, language: string): Recovery | null {
  const record = asRecord(value);
  const status = text(record.status);
  if (status !== "blocked" && status !== "pending" && status !== "clear") return null;
  if (!Array.isArray(record.items)) return null;
  const preferEn = language === "en" || text(record.locale) === "en";
  const items: RecoveryItem[] = [];
  for (const raw of record.items.slice(0, 12)) {
    const item = asRecord(raw);
    const guidance = asRecord(item.guidance);
    const localized = asRecord(preferEn ? guidance.en ?? guidance.zh : guidance.zh ?? guidance.en);
    const actionRecord = asRecord(localized.action);
    const happened = text(localized.happened);
    const label = text(actionRecord.label);
    if (!happened || !label) continue;
    const affected = Array.isArray(item.affected) ? item.affected : [];
    items.push({
      code: text(item.code) || "UNKNOWN",
      severity: text(item.severity) === "pending" ? "pending" : "error",
      retryable: item.retryable === true,
      unchangedRetry: text(item.unchangedRetry),
      happened,
      tried: text(localized.tried),
      avoid: text(localized.avoid),
      action: {
        kind: text(actionRecord.kind) || "contact_support",
        target: text(actionRecord.target) || null,
        available: actionRecord.available !== false,
        label,
      },
      page: text(asRecord(affected[0]).page),
    });
  }
  if (status !== "clear" && items.length === 0) return null;
  const seen = new Set<string>();
  const deduped = items.filter((item) => {
    const key = `${item.code}:${item.action.target ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { status, items: deduped };
}

export type Repetition = {
  index: number | null;
  findings: { kind: string; pages: string[]; similarity: number | null; detail: string }[];
  metrics: Record<string, number | null>;
  note: string;
};

export function parseRepetition(value: unknown): Repetition | null {
  if (!isRecord(value) || !Array.isArray(value.findings) || !isRecord(value.metrics)) return null;
  const findings = (Array.isArray(value.findings) ? value.findings : [])
    .slice(0, 20)
    .map((raw) => {
      const finding = asRecord(raw);
      return {
        kind: text(finding.kind),
        pages: (Array.isArray(finding.pages) ? finding.pages : [])
          .map(text)
          .filter(Boolean)
          .slice(0, 6),
        similarity: num(finding.similarity),
        detail: text(finding.detail),
      };
    })
    .filter((finding) => finding.detail);
  const metricsRecord = asRecord(value.metrics);
  const metrics: Record<string, number | null> = {};
  for (const key of [
    "nearDuplicateParagraphs",
    "duplicateHeadings",
    "duplicateMetaDescriptions",
    "componentReuseWithAlternatives",
    "duplicateH3Headings",
    "maxSectionSequenceSimilarity",
  ]) {
    metrics[key] = num(metricsRecord[key]);
  }
  return { index: num(value.index), findings, metrics, note: text(value.note) };
}

// Exact materials field for each guidance target. project.slug has no
// edit surface in the console today — no fake link is rendered for it.
const FIELD_LABEL: Record<string, string> = {
  "materials.company.intro": "公司简介",
  "materials.company.contactEmail": "联系邮箱",
  "materials.company.phone": "联系电话",
  "materials.audience": "目标客户",
  "materials.sellingPoints": "核心卖点",
  "materials.forbiddenContent": "禁止出现的内容",
  "materials.products": "产品与服务",
  "project.style": "网站风格",
};

const PAGE_LABEL: Record<string, string> = {
  home: "首页",
  about: "关于我们",
  products: "产品中心",
  "factory-quality": "工厂与品质",
  contact: "联系我们",
};

function fieldHref(projectId: string, target: string | null): string | null {
  if (!target || !Object.hasOwn(FIELD_LABEL, target)) return null;
  return `/console?project=${encodeURIComponent(projectId)}&tab=materials&field=${encodeURIComponent(target)}`;
}

function ActionLink({ projectId, action }: { projectId: string; action: RecoveryAction }) {
  const href = action.available ? fieldHref(projectId, action.target) : null;
  if (href && action.target) {
    return (
      <a
        href={href}
        className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-primary/30"
      >
        去填写：{FIELD_LABEL[action.target]}
      </a>
    );
  }
  if (action.target === "project.slug") {
    return (
      <p className="text-sm text-muted-foreground">
        当前控制台暂无修改项目标识的入口，无法从这里直达修改。
      </p>
    );
  }
  return null;
}

function GuidanceRows({
  projectId,
  item,
}: {
  projectId: string;
  item: RecoveryItem;
}) {
  return (
    <dl className="min-w-0 space-y-3">
      <div className="min-w-0">
        <dt className="text-xs font-medium text-muted-foreground">发生了什么</dt>
        <dd className="mt-0.5 break-words text-sm leading-6 text-foreground">{item.happened}</dd>
      </div>
      {item.tried ? (
        <div className="min-w-0">
          <dt className="text-xs font-medium text-muted-foreground">系统已尝试</dt>
          <dd className="mt-0.5 break-words text-sm leading-6 text-muted-foreground">{item.tried}</dd>
        </div>
      ) : null}
      <div className="min-w-0">
        <dt className="text-xs font-medium text-muted-foreground">你需要做</dt>
        <dd className="mt-0.5 break-words text-sm leading-6 text-foreground">{item.action.label}</dd>
        <div className="mt-2">
          <ActionLink projectId={projectId} action={item.action} />
        </div>
      </div>
      {item.avoid ? (
        <div className="min-w-0">
          <dt className="text-xs font-medium text-muted-foreground">请避免</dt>
          <dd className="mt-0.5 break-words text-sm leading-6 text-muted-foreground">{item.avoid}</dd>
        </div>
      ) : null}
    </dl>
  );
}

export function RecoveryGuidance({
  projectId,
  recovery,
  jobFailed = false,
}: {
  projectId: string;
  recovery: Recovery | null;
  jobFailed?: boolean;
}) {
  if (!recovery || recovery.status === "clear" || recovery.items.length === 0) return null;

  if (recovery.status === "blocked") {
    return (
      <section
        className="min-w-0 space-y-4 rounded-2xl border border-destructive/20 bg-destructive/5 p-4 sm:p-5"
        aria-label="生成失败处理指引"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-foreground" role="alert">本次生成未完成，按下面一步处理</h3>
          {recovery.items.every((item) => item.unchangedRetry === "may_succeed") ? (
            <span className="rounded-full border border-border bg-white px-2.5 py-0.5 text-xs text-muted-foreground">
              可直接重试
            </span>
          ) : (
            <span className="rounded-full border border-border bg-white px-2.5 py-0.5 text-xs text-muted-foreground">
              原样重试不会成功
            </span>
          )}
        </div>
        {recovery.items.map((item, index) => (
          <div key={`${item.code}-${index}`} className={index > 0 ? "border-t border-border pt-4" : ""}>
            <GuidanceRows projectId={projectId} item={item} />
          </div>
        ))}
      </section>
    );
  }

  // Pending gaps on an otherwise successful generation: honest Pending,
  // each with its exact field (or an honest "no intake yet").
  return (
    <section
      className="min-w-0 space-y-4 rounded-2xl border border-border bg-white p-4 sm:p-5"
      aria-label="待补充资料"
    >
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-foreground">
          待补充资料（{recovery.items.length} 项）
        </h3>
        <p className="mt-1 break-words text-sm leading-6 text-muted-foreground">
          {jobFailed
            ? "本次生成失败原因见上方检查；以下为同时存在的待补资料，补齐后重新生成。"
            : "以下部分因资料未提供以 Pending 呈现，系统没有编造内容。补齐后重新生成即可替换。"}
        </p>
      </div>
      <ul className="min-w-0 space-y-4">
        {recovery.items.map((item, index) => (
          <li
            key={`${item.code}-${index}`}
            className={index > 0 ? "border-t border-border pt-4" : ""}
          >
            <div className="mb-2 flex min-w-0 flex-wrap items-center gap-2">
              {item.page ? (
                <span className="rounded-full bg-[#f5f5f7] px-2.5 py-0.5 text-xs text-muted-foreground">
                  {Object.hasOwn(PAGE_LABEL, item.page) ? PAGE_LABEL[item.page] : item.page}
                </span>
              ) : null}
              {!item.action.available ? (
                <span className="rounded-full bg-[#f5f5f7] px-2.5 py-0.5 text-xs text-muted-foreground">
                  暂无录入入口，无需操作
                </span>
              ) : null}
            </div>
            <GuidanceRows projectId={projectId} item={item} />
          </li>
        ))}
      </ul>
    </section>
  );
}

const METRIC_LABEL: Record<string, string> = {
  nearDuplicateParagraphs: "近重复段落",
  duplicateHeadings: "重复标题",
  duplicateMetaDescriptions: "重复页面描述",
  componentReuseWithAlternatives: "可轮换却重复的组件",
  duplicateH3Headings: "重复小标题",
  maxSectionSequenceSimilarity: "区块序列高度相似",
};

export function RepetitionWarnings({ repetition }: { repetition: Repetition | null }) {
  if (!repetition) return null;
  const chips = Object.entries(repetition.metrics).filter(
    (entry): entry is [string, number] =>
      typeof entry[1] === "number" &&
      (entry[0] === "maxSectionSequenceSimilarity" ? entry[1] >= 0.8 : entry[1] > 0),
  );
  if (repetition.findings.length === 0 && chips.length === 0) {
    return (
      <section
        className="min-w-0 rounded-2xl border border-border bg-white px-4 py-3"
        aria-label="内容重复检查"
      >
        <p className="break-words text-sm text-muted-foreground">
          内容重复检查：未发现跨页重复提醒
          {repetition.index !== null
            ? `（内部索引 ${repetition.index}，不是评分）`
            : ""}
          。
        </p>
      </section>
    );
  }
  return (
    <section
      className="min-w-0 space-y-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 sm:p-5"
      aria-label="内容重复提醒"
    >
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-amber-950">
          内容重复提醒（仅提醒不阻断）
        </h3>
        <p className="mt-1 break-words text-sm leading-6 text-amber-900">
          {repetition.index !== null
            ? `内部索引 ${repetition.index}（不是评分，也不是视觉评审分数）。`
            : ""}
          多页文案或结构过于相似会显得单薄，可丰富对应页面资料后重新生成。
        </p>
      </div>
      {chips.length > 0 ? (
        <ul className="flex min-w-0 flex-wrap gap-2" aria-label="重复指标汇总">
          {chips.map(([key, count]) => (
            <li
              key={key}
              className="rounded-full border border-amber-300 bg-white px-2.5 py-0.5 text-xs text-amber-900"
            >
              {METRIC_LABEL[key] || key}{key === "maxSectionSequenceSimilarity" ? "" : ` ${count}`}
            </li>
          ))}
        </ul>
      ) : null}
      {repetition.findings.length > 0 ? (
        <ul className="min-w-0 space-y-2">
          {repetition.findings.slice(0, 5).map((finding, index) => (
            <li key={`${finding.kind}-${index}`} className="min-w-0 break-words text-sm leading-6 text-amber-950">
              {finding.detail}
              {finding.pages.length > 0 ? (
                <span className="text-amber-800">
                  （{finding.pages.map((page) => (Object.hasOwn(PAGE_LABEL, page) ? PAGE_LABEL[page] : page)).join("、")}）
                </span>
              ) : null}
            </li>
          ))}
        </ul>
            ) : null}
      {repetition.findings.length > 5 ? (
        <details className="min-w-0">
          <summary className="cursor-pointer text-sm font-medium text-amber-950">
            展开其余 {repetition.findings.length - 5} 项提示
          </summary>
          <ul className="mt-2 min-w-0 space-y-2">
            {repetition.findings.slice(5).map((finding, index) => (
              <li key={`${finding.kind}-more-${index}`} className="min-w-0 break-words text-sm leading-6 text-amber-950">
                {finding.detail}
                {finding.pages.length > 0 ? (
                  <span className="text-amber-800">
                    （{finding.pages.map((page) => (Object.hasOwn(PAGE_LABEL, page) ? PAGE_LABEL[page] : page)).join("、")}）
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {repetition.note ? (
        <p className="break-words text-xs leading-5 text-amber-800">{repetition.note}</p>
      ) : null}
    </section>
  );
}
