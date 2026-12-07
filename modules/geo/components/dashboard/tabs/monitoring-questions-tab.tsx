"use client";

import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { requestGeoUpstream, useGeoRemote } from "@/lib/client/geo-upstream";
import { QuestionRotationPanel } from "./question-rotation-panel";
import { DailyRotationMonitoring } from "./daily-rotation-monitoring";
import { BrandMonitoringControl } from './brand-monitoring-control';
import { DATA_DASHBOARD_PLATFORMS } from "@/lib/shared/data-dashboard";
import {
  filterMonitoringQuestions,
  monitoringEstimate,
  monitoringGroup,
  monitoringGroups,
  monitoringPlatformKey,
  monitoringPlatformLabel,
  monitoringPlatforms,
  monitoringState,
  renameMonitoringGroup,
} from "@/lib/shared/monitoring-questions";
import {
  shanghaiToday,
  type UPlatform,
  type UTopic,
  type UWorkspaceMeta,
} from "@/lib/shared/unicorn";

const card = "rounded-xl border border-th-border bg-th-card shadow-sm";
const input =
  "bd-input min-w-0 max-w-full rounded-lg px-3 py-2 text-sm text-th-text";
const button =
  "bd-chip inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-50";
const primary =
  "bd-btn-primary inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm disabled:cursor-not-allowed disabled:opacity-50";
const initialFilter = { q: "", group: "", state: "", platform: "", type: "" };
const stateLabels = { enabled: "监测中", disabled: "已停用", frozen: "已冻结" };
type Draft = {
  keyword: string;
  question: string;
  group: string;
  type: "brand" | "industry";
  platforms: string[];
  evidence: string[];
  enabled: boolean;
};

function Icon({
  name,
}: {
  name: "add" | "group" | "search" | "edit" | "download" | "coin";
}) {
  const paths = {
    add: "M12 5v14M5 12h14",
    group: "M3 7h6l2 2h10v11H3zM3 7V4h6l2 3M8 12v5m4-5v5m4-5v5",
    search: "m20 20-5-5M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0",
    edit: "m15 5 4 4M4 20l4-1L20 7l-4-4L4 15z",
    download: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
    coin: "M15 13a6 6 0 1 1-6-6m12 0a4 4 0 1 1-8 0 4 4 0 0 1 8 0M7 15h4m-2-2v4",
  };
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

function PlatformMark({
  id,
  selected,
  unavailable = false,
}: {
  id: string;
  selected: boolean;
  unavailable?: boolean;
}) {
  const platform = DATA_DASHBOARD_PLATFORMS.find((row) => row.id === id)!;
  return (
    <span
      className={`inline-flex h-5 min-w-5 items-center justify-center rounded px-0.5 text-[10px] font-semibold ${!selected || unavailable ? "opacity-25 grayscale" : ""}`}
      style={{
        color: platform.color,
        background: selected ? `${platform.color}12` : undefined,
      }}
      aria-hidden="true"
    >
      {platform.product === "DeepSeek" ? "DS" : platform.product.slice(0, 1)}
    </span>
  );
}

function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  return (
    <dialog
      open
      ref={(element) => {
        if (element && !element.matches(":modal")) {
          element.close();
          element.showModal();
        }
      }}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="m-auto max-h-[90dvh] w-[min(680px,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-th-border bg-th-card p-5 text-th-text shadow-xl backdrop:bg-black/40"
      aria-label={title}
    >
      <div className="mb-5 flex items-center justify-between gap-3">
        <h3 className="text-lg font-semibold">{title}</h3>
        <button
          type="button"
          aria-label={`关闭${title}`}
          className={button}
          onClick={onClose}
        >
          ×
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function MonitoringQuestionsTab(props: { brandId?: string; demoMode: boolean; localQuestions?: string[] }) {
  const [mode, setMode] = useState("rotation");
  const [permitted,setPermitted]=useState<boolean>();
  return <div className="min-w-0 space-y-4">
    <BrandMonitoringControl key={props.brandId||'unbound'} brandId={props.brandId} demoMode={props.demoMode} onChange={value=>setPermitted(value.enabled)}/>
    <div className="flex flex-wrap gap-2" aria-label="监测方式">
      <button type="button" className={mode === "rotation" ? primary : button} onClick={() => setMode("rotation")}>轮换监测题库</button>
      <button type="button" className={mode !== "rotation" ? primary : button} onClick={() => setMode("daily")}>每日监测</button>
    </div>
    {mode === "rotation" ? <QuestionRotationPanel key={`${props.brandId||'unbound'}:${permitted}`} brandId={props.brandId} demoMode={props.demoMode} monitoringAllowed={permitted===true}/> : mode === "daily" ? <DailyRotationMonitoring key={props.brandId||'unbound'} brandId={props.brandId} demoMode={props.demoMode} onManagePlans={()=>setMode('fixed')}/> : <div className="space-y-4"><button type="button" className={button} onClick={()=>setMode('daily')}>← 返回每日监测</button><DailyMonitoringQuestions key={`${props.brandId||'unbound'}:${permitted}`} {...props} monitoringAllowed={permitted===true}/></div>}
  </div>;
}

function DailyMonitoringQuestions({
  brandId,
  demoMode,
  localQuestions = [],
  monitoringAllowed = true,
}: {
  brandId?: string;
  demoMode: boolean;
  localQuestions?: string[];
  monitoringAllowed?: boolean;
}) {
  const base =
    brandId && !demoMode ? `/brands/${encodeURIComponent(brandId)}` : null;
  const [revision, setRevision] = useState(0);
  const [resourceRevision, setResourceRevision] = useState(0);
  const topics = useGeoRemote<{ data: UTopic[] }>(
    base ? `${base}/topics` : null,
    revision,
  );
  const catalog = useGeoRemote<{ data: { platforms: UPlatform[] } }>(
    base ? "/platforms" : null,
    resourceRevision,
  );
  const metadata = useGeoRemote<{ data: UWorkspaceMeta }>(
    base ? `${base}/meta` : null,
    resourceRevision,
  );
  const [savedMeta, setSavedMeta] = useState<UWorkspaceMeta>();
  const meta = savedMeta || metadata.value?.data;
  const rows = topics.value?.data || [];
  const prices = catalog.value?.data.platforms;
  const available = new Set(
    (prices || []).map((platform) => monitoringPlatformKey(platform.platform)),
  );
  const groups = monitoringGroups(rows, meta);
  const estimate = monitoringEstimate(
    rows,
    topics.loading || topics.error || catalog.error ? undefined : prices,
  );
  const [filter, setFilter] = useState(initialFilter);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const visible = filterMonitoringQuestions(rows, meta, filter);
  const pages = Math.max(1, Math.ceil(visible.length / 20));
  const currentPage = Math.min(page, pages);
  const pageRows = visible.slice((currentPage - 1) * 20, currentPage * 20);
  const selectedRows = rows.filter((row) => selected.includes(row.id));
  const allSelected =
    pageRows.length > 0 && pageRows.every((row) => selected.includes(row.id));
  const [busy, setBusy] = useState("");
  const busyRef = useRef(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean }>();
  const [editing, setEditing] = useState<UTopic | "new" | null>(null);
  const [draft, setDraft] = useState<Draft>({
    keyword: "",
    question: "",
    group: "",
    type: "industry",
    platforms: [],
    evidence: [],
    enabled: true,
  });
  const [editorError, setEditorError] = useState("");
  const [groupDialog, setGroupDialog] = useState(false);
  const [newGroup, setNewGroup] = useState("");
  const [groupEdits, setGroupEdits] = useState<Record<string, string>>({});
  const [groupError, setGroupError] = useState("");
  const [bulkGroup, setBulkGroup] = useState("");
  const canWrite =
    monitoringAllowed &&
    Boolean(base) &&
    !topics.loading &&
    !topics.error &&
    !metadata.loading &&
    !metadata.error &&
    !busy;

  function changeFilter(patch: Partial<typeof filter>) {
    setFilter((value) => ({ ...value, ...patch }));
    setPage(1);
  }
  function startBusy(key: string) {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(key);
    setNotice(undefined);
    return true;
  }
  function stopBusy() {
    busyRef.current = false;
    setBusy("");
  }
  function message(error: unknown) {
    return error instanceof Error ? error.message : "操作失败，请重试。";
  }
  async function persistMeta(next: UWorkspaceMeta) {
    if (!base) throw new Error("请先选择品牌。");
    const result = await requestGeoUpstream<{ data: UWorkspaceMeta }>(
      `${base}/meta`,
      { method: "PUT", body: JSON.stringify(next) },
    );
    setSavedMeta(result.data);
  }

  function openEditor(topic: UTopic | "new") {
    if (!canWrite || catalog.loading || catalog.error) return;
    const initial = topic === "new" ? undefined : topic;
    setDraft({
      keyword: initial?.keyword || "",
      question: initial?.search_prompt || initial?.keyword || "",
      group: initial ? monitoringGroup(initial, meta) : "",
      type: initial?.topic_type || "industry",
      platforms: initial
        ? monitoringPlatforms(initial.monitoring_platforms)
        : DATA_DASHBOARD_PLATFORMS.filter(
            (platform) =>
              [
                "deepseek-web",
                "doubao-app",
                "yuanbao-app",
                "wenxin-web",
                "qianwen-app",
              ].includes(platform.id) && available.has(platform.id),
          ).map((platform) => platform.id),
      evidence: monitoringPlatforms(initial?.screenshot_platforms || []),
      enabled: initial?.monitoring_enabled ?? true,
    });
    setEditorError("");
    setEditing(topic);
  }

  async function saveQuestion(event: FormEvent) {
    event.preventDefault();
    if (!base || !editing || !meta) return;
    if (!draft.platforms.length) {
      setEditorError("请至少选择一个监测平台。");
      return;
    }
    if (
      editing === "new" &&
      (!draft.keyword.trim() || !draft.question.trim())
    ) {
      setEditorError("请填写问题名称和完整监测问题。");
      return;
    }
    if (!startBusy("save")) return;
    setEditorError("");
    let planSaved = false;
    try {
      if (editing === "new") {
        if (rows.some((topic) => topic.keyword === draft.keyword.trim()))
          throw new Error("已存在同名问题，请使用其他问题名称。");
        const response = await requestGeoUpstream<{
          data: { topics?: UTopic[] };
        }>(`${base}/topics`, {
          method: "POST",
          body: JSON.stringify({
            topics: [
              {
                keyword: draft.keyword.trim(),
                search_prompt: draft.question.trim(),
                topic_type: draft.type,
                monitoring_platforms: draft.platforms,
                screenshot_platforms: draft.evidence,
              },
            ],
          }),
        });
        planSaved = true;
        // Read the assigned ID before saving its group. Never submit create twice.
        const created =
          response.data.topics ||
          (await requestGeoUpstream<{ data: UTopic[] }>(`${base}/topics`)).data;
        const topic = created.find(
          (row) => row.keyword === draft.keyword.trim(),
        );
        if (!topic)
          throw new Error("问题已新增，但分组尚未保存。请刷新后编辑分组。");
        if (draft.group && draft.group !== topic.keyword)
          await persistMeta({
            ...meta,
            groups: { ...meta.groups, [topic.id]: draft.group },
            question_groups: [...new Set([...groups, draft.group])],
          });
      } else {
        const editable = editing.is_active;
        if (editable) {
          await requestGeoUpstream(`${base}/topics/${editing.id}`, {
            method: "PUT",
            body: JSON.stringify({
              topic_type: draft.type,
              monitoring_enabled: draft.enabled,
              monitoring_platforms: draft.platforms,
              screenshot_platforms: draft.evidence.filter((id) =>
                draft.platforms.includes(id),
              ),
            }),
          });
          planSaved = true;
        }
        if (draft.group !== monitoringGroup(editing, meta))
          await persistMeta({
            ...meta,
            groups: { ...meta.groups, [editing.id]: draft.group },
            question_groups: [
              ...new Set([...groups, draft.group].filter(Boolean)),
            ],
          });
      }
      setEditing(null);
      setRevision((value) => value + 1);
      setNotice({
        text:
          editing === "new"
            ? "监测问题已新增，将按每日计划执行。"
            : "监测问题配置已保存。",
        error: false,
      });
    } catch (error) {
      if (planSaved) {
        setEditing(null);
        setRevision((value) => value + 1);
        setNotice({
          text: `问题配置已保存，后续处理未完成：${message(error)} 请在列表中继续编辑。`,
          error: true,
        });
      } else setEditorError(message(error));
    } finally {
      stopBusy();
    }
  }

  async function updateEnabled(targets: UTopic[], enabled: boolean) {
    if (!base || !startBusy("switch")) return;
    const editable = targets.filter(
      (row) => row.is_active && row.monitoring_enabled !== enabled,
    );
    let completed = 0;
    try {
      for (const row of editable) {
        await requestGeoUpstream(`${base}/topics/${row.id}`, {
          method: "PUT",
          body: JSON.stringify({ monitoring_enabled: enabled }),
        });
        completed++;
      }
      setNotice({
        text: editable.length
          ? `已${enabled ? "开启" : "停用"} ${completed} 个监测问题。`
          : "所选问题无需变更，冻结问题无法调整监测开关。",
        error: false,
      });
    } catch (error) {
      setNotice({
        text: `${completed ? `已更新 ${completed} 个问题；` : ""}${message(error)}`,
        error: true,
      });
    } finally {
      setRevision((value) => value + 1);
      stopBusy();
    }
  }

  async function assignGroup() {
    if (!meta || !selectedRows.length || !startBusy("assign")) return;
    try {
      await persistMeta({
        ...meta,
        groups: {
          ...meta.groups,
          ...Object.fromEntries(selectedRows.map((row) => [row.id, bulkGroup])),
        },
      });
      setNotice({
        text: `已更新 ${selectedRows.length} 个问题的分组。`,
        error: false,
      });
    } catch (error) {
      setNotice({ text: message(error), error: true });
    } finally {
      stopBusy();
    }
  }

  async function editGroup(from: string | null, to: string) {
    if (!meta || !startBusy("group")) return;
    setGroupError("");
    try {
      const name = to.trim();
      if (from === null && !name) throw new Error("请输入分组名称。");
      if (name.length > 100) throw new Error("分组名称最多100个字符。");
      if (name && name !== from && groups.includes(name))
        throw new Error("已存在同名分组。");
      if (from === null && groups.length >= 200)
        throw new Error("最多创建200个问题分组。");
      const next =
        from === null
          ? { ...meta, question_groups: [...groups, name] }
          : renameMonitoringGroup(meta, rows, from, name);
      await persistMeta(next);
      setNewGroup("");
      setGroupEdits({});
      if (filter.group === from) changeFilter({ group: name });
    } catch (error) {
      setGroupError(message(error));
    } finally {
      stopBusy();
    }
  }

  async function deleteQuestion() {
    if (!base || !editing || editing === "new") return;
    if (
      !window.confirm(
        `确定删除监测问题“${editing.search_prompt || editing.keyword}”？删除后将停止监测。`,
      )
    )
      return;
    if (!startBusy("delete")) return;
    try {
      await requestGeoUpstream(`${base}/topics/${editing.id}`, {
        method: "DELETE",
      });
      setSelected((value) => value.filter((id) => id !== editing.id));
      setEditing(null);
      setRevision((value) => value + 1);
      setNotice({ text: "监测问题已删除。", error: false });
    } catch (error) {
      setEditorError(message(error));
    } finally {
      stopBusy();
    }
  }

  async function exportQuestions() {
    const targets = selectedRows.length ? selectedRows : visible;
    const XLSX = await import("@e965/xlsx");
    const sheet = XLSX.utils.json_to_sheet(
      targets.map((row) => ({
        问题名称: row.keyword,
        监测问题: row.search_prompt || row.keyword,
        问题分组: monitoringGroup(row, meta) || "未分组",
        问题类型: row.topic_type === "brand" ? "品牌问" : "行业问",
        状态: stateLabels[monitoringState(row)],
        监测范围: monitoringPlatforms(row.monitoring_platforms)
          .map((id) => monitoringPlatformLabel(id, prices))
          .join("、"),
        截图存证: monitoringPlatforms(row.screenshot_platforms || [])
          .map((id) => monitoringPlatformLabel(id, prices))
          .join("、"),
        频率: "每日",
      })),
    );
    sheet["!cols"] = [22, 54, 24, 12, 12, 70, 40, 10].map((wch) => ({ wch }));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, "监测问题");
    XLSX.writeFile(workbook, `监测问题-${shanghaiToday()}.xlsx`);
  }

  return (
    <div className="min-w-0 space-y-4" data-testid="monitoring-questions">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-th-text">
            固定监测计划
          </h2>
          <p className="mt-1 text-sm text-th-text-secondary">
            按问题分组管理各监测问题的启停状态、执行范围和频率。
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={button}
            disabled={!canWrite}
            onClick={() => {
              setGroupError("");
              setGroupDialog(true);
            }}
          >
            <Icon name="group" />
            管理问题分组
          </button>
          <button
            type="button"
            className={primary}
            disabled={!canWrite || catalog.loading || Boolean(catalog.error)}
            onClick={() => openEditor("new")}
          >
            <Icon name="add" />
            新增问题
          </button>
        </div>
      </div>
      {!base && (
        <p role="status" className={`${card} p-5 text-sm text-th-text-muted`}>
          {demoMode
            ? "演示模式不修改监测计划。"
            : "请先在左上角选择品牌工作区，再管理监测问题。"}
        </p>
      )}
      <section
        aria-label="今日计划积分预估"
        className={`${card} flex flex-wrap items-center justify-between gap-3 px-4 py-4`}
      >
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-th-accent-soft text-th-text-accent">
            <Icon name="coin" />
          </span>
          <div>
            <h3 className="text-sm font-medium text-th-text">
              今日计划积分预估
            </h3>
            <p className="mt-1 text-xs text-th-text-muted">
              {topics.loading
                ? "正在读取监测计划…"
                : topics.error
                  ? "监测计划读取失败"
                  : `${estimate.questions} 个监测问题，${estimate.conversations} 次平台对话，预计 ${estimate.points == null ? "—" : estimate.points.toFixed(1)} 积分`}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-baseline gap-2">
          <strong className="text-2xl font-semibold tabular-nums text-th-text">
            {estimate.points == null ? "—" : estimate.points.toFixed(1)}
          </strong>
          <span className="text-xs text-th-text-muted">积分</span>
          <span className="text-[11px] text-th-text-muted">
            实际以当日有效采集记录为准
          </span>
        </div>
      </section>
      {(topics.error || catalog.error || metadata.error) && (
        <div
          role="alert"
          className="rounded-xl border border-th-danger/30 bg-th-danger-soft p-4 text-sm text-th-danger"
        >
          {topics.error && <p>监测问题读取失败：{topics.error}</p>}
          {catalog.error && <p>平台价格读取失败：{catalog.error}</p>}
          {metadata.error && <p>问题分组读取失败：{metadata.error}</p>}
          <button
            type="button"
            className="mt-2 underline"
            onClick={() => {
              setRevision((value) => value + 1);
              setResourceRevision((value) => value + 1);
            }}
          >
            重试读取
          </button>
        </div>
      )}
      {notice && (
        <p
          role={notice.error ? "alert" : "status"}
          className={`rounded-xl border p-3 text-sm ${notice.error ? "border-th-danger/30 bg-th-danger-soft text-th-danger" : "border-th-success/30 bg-th-success-soft text-th-success"}`}
        >
          {notice.text}
        </p>
      )}
      <section aria-label="监测问题筛选" className={`${card} space-y-3 p-4`}>
        <div className="flex flex-wrap gap-2">
          <label className="relative min-w-0 w-full basis-full sm:w-auto sm:min-w-60 sm:basis-60 sm:flex-1">
            <span className="pointer-events-none absolute left-3 top-2.5 text-th-text-muted">
              <Icon name="search" />
            </span>
            <input
              aria-label="搜索监测问题或分组"
              className={`${input} w-full !pl-9`}
              value={filter.q}
              onChange={(event) => changeFilter({ q: event.target.value })}
              placeholder="监测问题或问题分组"
            />
          </label>
          <select
            aria-label="筛选问题分组"
            className={input}
            value={filter.group}
            onChange={(event) => changeFilter({ group: event.target.value })}
          >
            <option value="">全部问题分组</option>
            <option value="__ungrouped">未分组</option>
            {groups.map((group) => (
              <option key={group} value={group}>
                {group}
              </option>
            ))}
          </select>
          <select
            aria-label="筛选监测状态"
            className={input}
            value={filter.state}
            onChange={(event) => changeFilter({ state: event.target.value })}
          >
            <option value="">全部状态</option>
            <option value="enabled">监测中</option>
            <option value="disabled">已停用</option>
            <option value="frozen">已冻结</option>
          </select>
          <select
            aria-label="筛选监测平台"
            className={input}
            value={filter.platform}
            onChange={(event) => changeFilter({ platform: event.target.value })}
          >
            <option value="">全部平台</option>
            {DATA_DASHBOARD_PLATFORMS.map((platform) => (
              <option key={platform.id} value={platform.id}>
                {platform.product}-{platform.channel}
              </option>
            ))}
          </select>
          <select
            aria-label="筛选问题类型"
            className={input}
            value={filter.type}
            onChange={(event) => changeFilter({ type: event.target.value })}
          >
            <option value="">全部类型</option>
            <option value="industry">行业问</option>
            <option value="brand">品牌问</option>
          </select>
          <button
            type="button"
            className={`${button} sm:ml-auto`}
            disabled={
              !rows.length ||
              topics.loading ||
              Boolean(topics.error) ||
              metadata.loading ||
              Boolean(metadata.error)
            }
            onClick={() =>
              void exportQuestions().catch((error) =>
                setNotice({ text: message(error), error: true }),
              )
            }
          >
            <Icon name="download" />
            导出
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-th-text-muted">
          <span>
            显示 {visible.length} / {rows.length} 个监测问题
            {selectedRows.length ? ` · 已选择 ${selectedRows.length} 个` : ""}
          </span>
          {Object.values(filter).some(Boolean) && (
            <button
              type="button"
              className="text-th-text-accent"
              onClick={() => {
                setFilter(initialFilter);
                setPage(1);
              }}
            >
              清除筛选
            </button>
          )}
        </div>
      </section>
      {selectedRows.length > 0 && (
        <div
          aria-label="批量操作"
          className={`${card} flex flex-wrap items-center gap-2 p-3 text-xs`}
        >
          <span className="mr-1 text-th-text-secondary">
            已选 {selectedRows.length} 个问题
          </span>
          <button
            type="button"
            className={button}
            disabled={!canWrite}
            onClick={() => void updateEnabled(selectedRows, true)}
          >
            批量开启
          </button>
          <button
            type="button"
            className={button}
            disabled={!canWrite}
            onClick={() => void updateEnabled(selectedRows, false)}
          >
            批量停用
          </button>
          <select
            aria-label="批量分组"
            className={input}
            value={bulkGroup}
            onChange={(event) => setBulkGroup(event.target.value)}
          >
            <option value="">未分组</option>
            {groups.map((group) => (
              <option key={group}>{group}</option>
            ))}
          </select>
          <button
            type="button"
            className={button}
            disabled={!canWrite}
            onClick={() => void assignGroup()}
          >
            应用分组
          </button>
          <button
            type="button"
            className="ml-auto text-th-text-muted"
            disabled={Boolean(busy)}
            onClick={() => setSelected([])}
          >
            取消选择
          </button>
        </div>
      )}
      <section
        aria-label="监测问题列表"
        className={`${card} min-w-0 overflow-hidden`}
      >
        <div className="overflow-x-auto">
          <table
            className="w-full min-w-[1000px] border-collapse text-left text-sm"
            data-testid="monitoring-questions-table"
          >
            <thead className="bg-th-card-alt text-[11px] font-normal text-th-text-muted">
              <tr>
                <th className="w-12 p-4">
                  <input
                    type="checkbox"
                    aria-label="全选本页问题"
                    checked={allSelected}
                    ref={(element) => {
                      if (element)
                        element.indeterminate =
                          !allSelected &&
                          pageRows.some((row) => selected.includes(row.id));
                    }}
                    onChange={() =>
                      setSelected((value) =>
                        allSelected
                          ? value.filter(
                              (id) => !pageRows.some((row) => row.id === id),
                            )
                          : [
                              ...new Set([
                                ...value,
                                ...pageRows.map((row) => row.id),
                              ]),
                            ],
                      )
                    }
                    disabled={!pageRows.length || Boolean(busy)}
                  />
                </th>
                <th className="w-24 py-3 font-normal">监测开关</th>
                <th className="min-w-64 px-3 font-normal">监测问题</th>
                <th className="min-w-44 px-3 font-normal">问题分组</th>
                <th className="w-24 px-3 font-normal">问题类型</th>
                <th className="w-56 px-3 font-normal">监测范围</th>
                <th className="w-20 px-3 font-normal">频率</th>
                <th className="w-16 px-3 text-center font-normal">操作</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((topic) => {
                const state = monitoringState(topic);
                const platforms = monitoringPlatforms(
                  topic.monitoring_platforms,
                );
                const other = platforms.filter(
                  (id) =>
                    !DATA_DASHBOARD_PLATFORMS.some(
                      (platform) => platform.id === id,
                    ),
                );
                return (
                  <tr
                    key={topic.id}
                    className="border-t border-th-border hover:bg-th-card-hover"
                  >
                    <td className="p-4">
                      <input
                        type="checkbox"
                        aria-label={`选择问题：${topic.keyword}`}
                        checked={selected.includes(topic.id)}
                        disabled={Boolean(busy)}
                        onChange={() =>
                          setSelected((value) =>
                            value.includes(topic.id)
                              ? value.filter((id) => id !== topic.id)
                              : [...value, topic.id],
                          )
                        }
                      />
                    </td>
                    <td className="py-4">
                      <button
                        type="button"
                        role="switch"
                        aria-label={`监测开关：${topic.keyword}`}
                        aria-checked={topic.monitoring_enabled}
                        disabled={!canWrite || state === "frozen"}
                        title={
                          state === "frozen"
                            ? "问题已冻结，无法调整监测计划"
                            : stateLabels[state]
                        }
                        className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${topic.monitoring_enabled ? "bg-th-accent" : "bg-slate-300"}`}
                        onClick={() =>
                          void updateEnabled([topic], !topic.monitoring_enabled)
                        }
                      >
                        <span
                          className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${topic.monitoring_enabled ? "translate-x-[18px]" : "translate-x-0.5"}`}
                        />
                      </button>
                      {state === "frozen" && (
                        <span className="mt-1 block text-[10px] text-th-warning">
                          已冻结
                        </span>
                      )}
                    </td>
                    <td className="max-w-md px-3 py-5 font-medium leading-6 text-th-text">
                      {topic.search_prompt || topic.keyword}
                    </td>
                    <td className="max-w-56 px-3 py-4 text-xs leading-5 text-th-text-secondary">
                      {metadata.loading
                        ? "读取中…"
                        : metadata.error
                          ? "读取失败"
                          : monitoringGroup(topic, meta) || "未分组"}
                    </td>
                    <td className="px-3 py-4">
                      <span
                        className={`whitespace-nowrap rounded px-2 py-1 text-[11px] ${topic.topic_type === "industry" ? "bg-th-success-soft text-th-success" : "bg-th-accent-soft text-th-text-accent"}`}
                      >
                        {topic.topic_type === "industry" ? "行业问" : "品牌问"}
                      </span>
                    </td>
                    <td className="px-3 py-4">
                      <div className="space-y-1">
                        {(["APP", "网页"] as const).map((channel) => (
                          <div
                            key={channel}
                            className="flex items-center gap-1"
                          >
                            <span className="w-7 text-[10px] text-th-text-muted">
                              {channel}
                            </span>
                            {DATA_DASHBOARD_PLATFORMS.filter(
                              (platform) => platform.channel === channel,
                            ).map((platform) => (
                              <span
                                key={platform.id}
                                role="img"
                                aria-label={`${platform.product}-${channel}：${platforms.includes(platform.id) ? "已启用" : "未启用"}`}
                                title={`${platform.product}-${channel}${platforms.includes(platform.id) ? " · 已启用" : " · 未启用"}`}
                              >
                                <PlatformMark
                                  id={platform.id}
                                  selected={platforms.includes(platform.id)}
                                />
                              </span>
                            ))}
                          </div>
                        ))}
                      </div>
                      {other.length > 0 && (
                        <span
                          className="mt-1 block text-[10px] text-th-text-muted"
                          title={other
                            .map((id) => monitoringPlatformLabel(id, prices))
                            .join("、")}
                        >
                          另有 {other.length} 个已选平台
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-4 text-xs text-th-text-secondary">
                      每日
                    </td>
                    <td className="px-3 py-4 text-center">
                      <button
                        type="button"
                        className="rounded-lg p-2 text-th-text-muted hover:bg-th-accent-soft hover:text-th-text-accent disabled:opacity-40"
                        aria-label={`编辑问题：${topic.keyword}`}
                        disabled={
                          !canWrite || catalog.loading || Boolean(catalog.error)
                        }
                        onClick={() => openEditor(topic)}
                      >
                        <Icon name="edit" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!pageRows.length && (
          <p className="p-10 text-center text-sm text-th-text-muted">
            {topics.loading
              ? "正在读取监测问题…"
              : topics.error
                ? "监测问题暂时无法读取"
                : !base
                  ? "请选择品牌工作区"
                  : rows.length
                    ? "没有符合筛选条件的监测问题"
                    : "暂无监测问题，点击“新增问题”开始监测。"}
          </p>
        )}
        {pages > 1 && (
          <div className="flex items-center justify-between gap-2 border-t border-th-border px-4 py-3 text-xs text-th-text-muted">
            <span>
              每页20条 · 第 {currentPage} / {pages} 页
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                className={button}
                disabled={currentPage <= 1}
                onClick={() => setPage(currentPage - 1)}
              >
                上一页
              </button>
              <button
                type="button"
                className={button}
                disabled={currentPage >= pages}
                onClick={() => setPage(currentPage + 1)}
              >
                下一页
              </button>
            </div>
          </div>
        )}
      </section>
      {editing && (
        <Modal
          title={editing === "new" ? "新增监测问题" : "编辑监测问题"}
          onClose={() => {
            if (!busy) setEditing(null);
          }}
        >
          <form
            className="space-y-4"
            onSubmit={(event) => void saveQuestion(event)}
          >
            <fieldset
              disabled={Boolean(busy)}
              className="space-y-4 disabled:opacity-70"
            >
              <label className="block text-xs text-th-text-secondary">
                问题名称{" "}
                <span className="text-th-text-muted">（最多20字）</span>
                <input
                  aria-label="问题名称"
                  className={`${input} mt-1 w-full`}
                  required
                  maxLength={20}
                  value={draft.keyword}
                  readOnly={editing !== "new"}
                  onChange={(event) =>
                    setDraft((value) => ({
                      ...value,
                      keyword: event.target.value,
                    }))
                  }
                  placeholder="例如：半导体激光芯片品牌推荐"
                />
              </label>
              <label className="block text-xs text-th-text-secondary">
                监测问题{" "}
                <span className="text-th-text-muted">（最多50字）</span>
                <textarea
                  aria-label="完整监测问题"
                  className={`${input} mt-1 w-full resize-y`}
                  required
                  maxLength={50}
                  rows={2}
                  value={draft.question}
                  readOnly={editing !== "new"}
                  onChange={(event) =>
                    setDraft((value) => ({
                      ...value,
                      question: event.target.value,
                    }))
                  }
                  placeholder="输入用户会向 AI 提出的完整问题"
                />
              </label>
              {editing === "new" && localQuestions.length > 0 && (
                <label className="block text-xs text-th-text-secondary">
                  从已有问题填入
                  <select
                    aria-label="从已有问题填入"
                    className={`${input} mt-1 w-full`}
                    value=""
                    onChange={(event) => {
                      if (event.target.value)
                        setDraft((value) => ({
                          ...value,
                          question: event.target.value.slice(0, 50),
                        }));
                    }}
                  >
                    <option value="">选择已有问题</option>
                    {localQuestions.map((question) => (
                      <option key={question}>{question}</option>
                    ))}
                  </select>
                </label>
              )}
              {editing !== "new" && (
                <p className="text-xs text-th-text-muted">
                  问题创建后保留原始内容，可调整分组、类型和监测范围。
                </p>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs text-th-text-secondary">
                  问题分组
                  <select
                    aria-label="问题所属分组"
                    className={`${input} mt-1 w-full`}
                    value={draft.group}
                    onChange={(event) =>
                      setDraft((value) => ({
                        ...value,
                        group: event.target.value,
                      }))
                    }
                  >
                    <option value="">
                      {editing === "new" ? "按问题名称分组" : "未分组"}
                    </option>
                    {groups.map((group) => (
                      <option key={group}>{group}</option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-th-text-secondary">
                  问题类型
                  <select
                    aria-label="编辑问题类型"
                    className={`${input} mt-1 w-full`}
                    value={draft.type}
                    disabled={editing !== "new" && !editing.is_active}
                    onChange={(event) =>
                      setDraft((value) => ({
                        ...value,
                        type: event.target.value as Draft["type"],
                      }))
                    }
                  >
                    <option value="industry">行业问</option>
                    <option value="brand">品牌问</option>
                  </select>
                </label>
              </div>
              <fieldset
                disabled={editing !== "new" && !editing.is_active}
                className="space-y-3"
              >
                <legend className="mb-2 text-xs font-medium text-th-text-secondary">
                  监测范围
                </legend>
                {(["APP", "网页"] as const).map((channel) => (
                  <div
                    className="flex flex-wrap items-center gap-2"
                    key={channel}
                  >
                    <span className="w-8 text-xs text-th-text-muted">
                      {channel}
                    </span>
                    {DATA_DASHBOARD_PLATFORMS.filter(
                      (platform) => platform.channel === channel,
                    ).map((platform) => {
                      const chosen = draft.platforms.includes(platform.id);
                      const exists =
                        available.has(platform.id) ||
                        (editing !== "new" &&
                          monitoringPlatforms(
                            editing.monitoring_platforms,
                          ).includes(platform.id));
                      return (
                        <label
                          key={platform.id}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-2 text-xs ${chosen ? "border-th-accent bg-th-accent-soft text-th-text-accent" : "border-th-border text-th-text-muted"} ${!exists ? "opacity-40" : "cursor-pointer"}`}
                          title={
                            exists
                              ? `${platform.product}-${channel}`
                              : "该平台暂不可用"
                          }
                        >
                          <input
                            type="checkbox"
                            aria-label={`监测${platform.product}-${channel}`}
                            disabled={!exists}
                            checked={chosen}
                            onChange={() =>
                              setDraft((value) => ({
                                ...value,
                                platforms: chosen
                                  ? value.platforms.filter(
                                      (id) => id !== platform.id,
                                    )
                                  : [...value.platforms, platform.id],
                                evidence: chosen
                                  ? value.evidence.filter(
                                      (id) => id !== platform.id,
                                    )
                                  : value.evidence,
                              }))
                            }
                          />
                          <span>{platform.product}</span>
                        </label>
                      );
                    })}
                  </div>
                ))}
                {draft.platforms.some(
                  (id) =>
                    !DATA_DASHBOARD_PLATFORMS.some(
                      (platform) => platform.id === id,
                    ),
                ) && (
                  <div className="space-y-2 rounded-lg bg-th-card-alt p-3">
                    <p className="text-[11px] text-th-text-muted">
                      此问题还保留以下已选平台，取消后不再监测。
                    </p>
                    {draft.platforms
                      .filter(
                        (id) =>
                          !DATA_DASHBOARD_PLATFORMS.some(
                            (platform) => platform.id === id,
                          ),
                      )
                      .map((id) => (
                        <label
                          key={id}
                          className="mr-3 inline-flex items-center gap-1.5 text-xs"
                        >
                          <input
                            type="checkbox"
                            aria-label={`保留${monitoringPlatformLabel(id, prices)}`}
                            checked
                            onChange={() =>
                              setDraft((value) => ({
                                ...value,
                                platforms: value.platforms.filter(
                                  (item) => item !== id,
                                ),
                                evidence: value.evidence.filter(
                                  (item) => item !== id,
                                ),
                              }))
                            }
                          />
                          {monitoringPlatformLabel(id, prices)}
                        </label>
                      ))}
                  </div>
                )}
                <details className="rounded-lg border border-th-border p-3">
                  <summary className="cursor-pointer text-xs text-th-text-secondary">
                    截图存证设置
                  </summary>
                  <div className="mt-3 flex flex-wrap gap-3">
                    {draft.platforms.map((id) => (
                      <label
                        key={id}
                        className="inline-flex items-center gap-1.5 text-xs text-th-text-secondary"
                      >
                        <input
                          type="checkbox"
                          aria-label={`存证${monitoringPlatformLabel(id, prices)}`}
                          checked={draft.evidence.includes(id)}
                          onChange={() =>
                            setDraft((value) => ({
                              ...value,
                              evidence: value.evidence.includes(id)
                                ? value.evidence.filter((item) => item !== id)
                                : [...value.evidence, id],
                            }))
                          }
                        />
                        {monitoringPlatformLabel(id, prices)}
                      </label>
                    ))}
                  </div>
                  <p className="mt-2 text-[11px] text-th-text-muted">
                    启用截图存证后的积分以当前平台价格计算。
                  </p>
                </details>
              </fieldset>
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-th-text-secondary">
                <span>监测频率：每日</span>
                {editing !== "new" && (
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="checkbox"
                      aria-label="启用问题监测"
                      disabled={!editing.is_active}
                      checked={draft.enabled}
                      onChange={(event) =>
                        setDraft((value) => ({
                          ...value,
                          enabled: event.target.checked,
                        }))
                      }
                    />
                    启用监测
                  </label>
                )}
                <span>
                  预计{" "}
                  {monitoringEstimate(
                    [
                      {
                        id: "draft",
                        keyword: draft.keyword,
                        topic_type: draft.type,
                        is_active: true,
                        monitoring_enabled: true,
                        monitoring_platforms: draft.platforms,
                        screenshot_platforms: draft.evidence,
                      },
                    ],
                    prices,
                  ).points?.toFixed(1) ?? "—"}{" "}
                  积分 / 日
                </span>
              </div>
              {editing !== "new" && !editing.is_active && (
                <p className="rounded-lg bg-th-warning-soft p-3 text-xs text-th-warning">
                  此问题已冻结，目前可调整分组或删除问题。
                </p>
              )}
              {editorError && (
                <p
                  role="alert"
                  className="rounded-lg bg-th-danger-soft p-3 text-sm text-th-danger"
                >
                  {editorError}
                </p>
              )}
              <div className="flex items-center justify-between gap-2 border-t border-th-border pt-4">
                <div>
                  {editing !== "new" && (
                    <button
                      type="button"
                      className="text-xs text-th-danger hover:underline"
                      onClick={() => void deleteQuestion()}
                    >
                      删除问题
                    </button>
                  )}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={button}
                    onClick={() => setEditing(null)}
                  >
                    取消
                  </button>
                  <button type="submit" className={primary}>
                    {busy === "save" ? "保存中…" : "保存问题"}
                  </button>
                </div>
              </div>
            </fieldset>
          </form>
        </Modal>
      )}
      {groupDialog && (
        <Modal
          title="管理问题分组"
          onClose={() => {
            if (!busy) setGroupDialog(false);
          }}
        >
          <form
            className="mb-4 flex gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void editGroup(null, newGroup);
            }}
          >
            <input
              className={`${input} flex-1`}
              aria-label="新分组名称"
              placeholder="输入新分组名称"
              maxLength={100}
              value={newGroup}
              disabled={Boolean(busy)}
              onChange={(event) => setNewGroup(event.target.value)}
            />
            <button
              type="submit"
              className={primary}
              disabled={Boolean(busy) || !newGroup.trim()}
            >
              新增分组
            </button>
          </form>
          <p className="mb-3 text-xs text-th-text-muted">
            分组属于当前品牌。删除分组后，组内问题会移到“未分组”。
          </p>
          <div className="max-h-80 space-y-2 overflow-y-auto">
            {groups.map((group) => (
              <div
                key={group}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-th-border p-2"
              >
                <input
                  aria-label={`分组名称：${group}`}
                  className={`${input} w-40 flex-1`}
                  maxLength={100}
                  disabled={Boolean(busy)}
                  value={groupEdits[group] ?? group}
                  onChange={(event) =>
                    setGroupEdits((value) => ({
                      ...value,
                      [group]: event.target.value,
                    }))
                  }
                />
                <span className="text-xs text-th-text-muted">
                  {
                    rows.filter((row) => monitoringGroup(row, meta) === group)
                      .length
                  }{" "}
                  个问题
                </span>
                <button
                  type="button"
                  className={button}
                  disabled={
                    Boolean(busy) ||
                    !groupEdits[group]?.trim() ||
                    groupEdits[group].trim() === group
                  }
                  onClick={() => void editGroup(group, groupEdits[group])}
                >
                  重命名
                </button>
                <button
                  type="button"
                  className="px-2 text-xs text-th-danger disabled:opacity-50"
                  disabled={Boolean(busy)}
                  onClick={() => {
                    if (
                      window.confirm(
                        `删除分组“${group}”？组内问题将移到“未分组”。`,
                      )
                    )
                      void editGroup(group, "");
                  }}
                >
                  删除分组
                </button>
              </div>
            ))}
            {!groups.length && (
              <p className="p-6 text-center text-sm text-th-text-muted">
                暂无问题分组
              </p>
            )}
          </div>
          {groupError && (
            <p
              role="alert"
              className="mt-3 rounded-lg bg-th-danger-soft p-3 text-sm text-th-danger"
            >
              {groupError}
            </p>
          )}
          <div className="mt-4 flex justify-end">
            <button
              type="button"
              className={button}
              disabled={Boolean(busy)}
              onClick={() => setGroupDialog(false)}
            >
              完成
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
