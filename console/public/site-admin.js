// SiteAtlas per-site CMS backend (/sites/<slug>/admin).
// BAFANG-style grouped sidebar IA in Apple variant A dress.
// Login is the console account; all data comes from the
// tenant-isolated /api/sites/<slug>/admin API. Draft edits (page
// content, products, CMS collections) never touch the live site:
// publishing goes generate -> preview -> confirm -> fail-closed
// gates. The agent only drafts proposals for customer confirmation
// and cannot publish. No invented data: visit analytics are not
// connected and say so; every count comes from the payload.
(function () {
  "use strict";
  const slug = decodeURIComponent(location.pathname.split("/").filter(Boolean)[1] || "");
  const apiBase = `/api/sites/${encodeURIComponent(slug)}/admin`;
  let csrfToken = "";
  let data = null;

  const state = {
    view: "dashboard",
    tabs: ["dashboard"],          // open views, dashboard pinned
    closedGroups: new Set(),
    navOpen: false,
    contentTab: "pages",          // pages | products | articles
    draftDirty: false,
    flowMessage: "",
    pages: {},                    // listKey -> page number
    leadStatus: "all",
    leadQuery: "",
    leadDetailId: "",
    auditQuery: "",
    mediaKind: "all",
    selected: {},                 // collection -> Set of ids (bulk ops)
    selectedAssets: new Set(),
    editing: null,                // { collection, id|null }
    styleChoice: "",
  };

  /* ---------------- helpers ---------------- */
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (ch) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  const arr = (v) => (Array.isArray(v) ? v : []);
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const dateText = (v) => {
    if (!v) return "暂无";
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString("zh-CN", { hour12: false });
  };
  const sizeText = (n) => (!n ? "—" : n < 1024 ? `${n} B` : n < 1048576
    ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`);
  const assetUrl = (asset) => asset
    ? `/console/preview/${encodeURIComponent(data.site.projectId)}/assets/${encodeURIComponent(asset.fileName)}` : "";
  const assetById = (id) => arr(data.assets).find((a) => a.id === id) || null;
  const cms = () => obj(data.cms);
  const collection = (name) => arr(cms()[name]);

  function toast(message, isError = false) {
    const el = document.getElementById("toast");
    el.textContent = message;
    el.hidden = false;
    el.classList.toggle("error", Boolean(isError));
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { el.hidden = true; }, 4200);
  }

  async function api(path, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (csrfToken && (opts.method || "GET") !== "GET") headers["x-csrf-token"] = csrfToken;
    let body;
    if (opts.body !== undefined) {
      headers["content-type"] = "application/json";
      headers.accept = "application/json";
      body = JSON.stringify(opts.body);
    }
    const response = await fetch(path, { method: opts.method || "GET", headers, body });
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* html */ }
    if (json?.csrfToken) csrfToken = json.csrfToken;
    if (!response.ok) throw new Error(json?.error || `请求失败（${response.status}）`);
    return json;
  }

  // Mutations may return the full payload or a partial result; either
  // way the UI re-renders from server truth, never from local guesses.
  async function mutate(path, opts, message) {
    const result = await api(path, opts);
    if (result && result.site && result.draft) data = normalize(result);
    else data = normalize(await api(apiBase));
    render();
    if (message) toast(message);
    return result;
  }

  function normalize(payload) {
    const p = obj(payload);
    const draft = obj(p.draft);
    draft.pages = obj(draft.pages);
    draft.pages.home = obj(draft.pages.home);
    draft.pages.about = obj(draft.pages.about);
    draft.contact = obj(draft.contact);
    draft.products = arr(draft.products);
    draft.sellingPoints = arr(draft.sellingPoints);
    const c = obj(p.cms);
    for (const name of ["articles", "columns", "tags", "links", "banners"]) c[name] = arr(c[name]);
    c.settings = { contactVisibility: {}, ...obj(c.settings) };
    c.settings.contactVisibility = { email: true, phone: true, address: true, ...obj(c.settings.contactVisibility) };
    c.agentConfig = { forbiddenTopics: [], requireApproval: true, ...obj(c.agentConfig) };
    return {
      ...p,
      site: obj(p.site), draft, cms: c,
      proposals: arr(p.proposals), audit: arr(p.audit),
      approvals: arr(p.approvals), approvalsMeta: obj(p.approvalsMeta),
      agentTasks: arr(p.agentTasks), agentStatus: obj(p.agentStatus),
      cmsOperations: arr(p.cmsOperations), scheduling: obj(p.scheduling),
      media: obj(p.media), capabilities: obj(p.capabilities),
      leads: arr(p.leads), assets: arr(p.assets),
      members: arr(p.members), stats: obj(p.stats),
      completeness: obj(p.completeness),
    };
  }

  /* ---------------- navigation model ---------------- */
  const ICONS = {
    home: "M3 10.5 12 3l9 7.5M5 9.5V21h14V9.5",
    doc: "M6 2h9l5 5v15H6zM14 2v6h6M9 13h6M9 17h6",
    folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
    model: "M4 4h16v16H4zM4 9h16M9 9v11",
    dict: "M4 3h13a3 3 0 0 1 3 3v15H7a3 3 0 0 1-3-3zM4 18a3 3 0 0 1 3-3h13",
    tag: "M3 3h8l10 10-8 8L3 11zM7.5 7.5h.01",
    link: "M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1.7-1.7",
    banner: "M3 5h18v11H3zM3 20h18M8 16l3-4 3 3 2-2 2 3",
    style: "M12 3a9 9 0 1 0 0 18c1.5 0 2-1 2-2s-.5-1.5.5-2.5S17 15 19 15a4 4 0 0 0 2-3.6C20.6 7 16.7 3 12 3zM7.5 10h.01M12 7.5h.01M16.5 10h.01",
    image: "M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M8.5 9h.01",
    inbox: "M3 13h6l2 3h2l2-3h6M4 5h16l1 8v6H3v-6z",
    spark: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 15l.9 2.6L22.5 18.5l-2.6.9L19 22l-.9-2.6-2.6-.9 2.6-.9z",
    chart: "M4 20V10M10 20V4M16 20v-8M22 20H2",
    bot: "M5 9h14v10H5zM12 9V4M8 4h8M9 14h.01M15 14h.01M9.5 17h5",
    gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6A7 7 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z",
    log: "M5 3h14v18H5zM9 8h6M9 12h6M9 16h4",
    check: "M4 12.5 9.5 18 20 6.5",
    users: "M16 20v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 20v-2a4 4 0 0 0-3-3.9M15.5 3.1a4 4 0 0 1 0 7.8",
    shield: "M12 3l8 3v6c0 4.5-3.4 7.7-8 9-4.6-1.3-8-4.5-8-9V6zM9 12l2 2 4-4",
  };
  const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[name] || ICONS.doc}"/></svg>`;

  const pendingCount = () => data.proposals.filter((p) => p.state === "pending").length;
  const newLeadCount = () => data.leads.filter((l) => (l.status || "new") === "new").length;

  const GROUPS = [
    { title: "仪表盘与概览", items: [{ view: "dashboard", label: "工作台", icon: "home" }] },
    { title: "内容管理", items: [
      { view: "content", label: "内容管理", icon: "doc" },
      { view: "columns", label: "栏目管理", icon: "folder" },
      { view: "model", label: "数据模型", icon: "model" },
      { view: "dict", label: "数据字典", icon: "dict" },
      { view: "tags", label: "标签管理", icon: "tag" },
      { view: "links", label: "友情链接", icon: "link" },
      { view: "banners", label: "广告管理", icon: "banner" },
      { view: "style", label: "风格管理", icon: "style" },
      { view: "media", label: "媒体库", icon: "image" },
      { view: "leads", label: "询盘管理", icon: "inbox", badge: () => newLeadCount() },
    ] },
    { title: "AI 助手", items: [
      { view: "agent", label: "AI 助手", icon: "spark", badge: () => pendingCount() },
      { view: "stats", label: "AI 统计", icon: "chart" },
      { view: "agent-config", label: "Agent 配置", icon: "bot" },
    ] },
    { title: "系统设置", items: [
      { view: "settings", label: "系统配置", icon: "gear" },
      { view: "audit", label: "日志审计", icon: "log" },
      { view: "approvals", label: "审批管理", icon: "check", badge: () => pendingCount() },
    ] },
    { title: "用户与权限", items: [
      { view: "members", label: "用户管理", icon: "users" },
      { view: "permissions", label: "权限配置", icon: "shield" },
    ] },
  ];
  const VIEW_LABELS = Object.fromEntries(GROUPS.flatMap((g) => g.items.map((i) => [i.view, i.label])));

  const LEAD_STATUS = { new: "未读", read: "已读", replied: "已回复", archived: "已归档" };
  const PROPOSAL_STATE = { pending: "待您确认", confirmed: "已确认写入草稿", rejected: "已拒绝" };
  const PRESETS = [
    { value: "modern", title: "现代商务", suits: "咨询、金融与企业服务，可靠专业", primary: "#2457a7", surface: "#f4f7fb", text: "#172b4d" },
    { value: "minimal", title: "简约清爽", suits: "健康、美容与生活服务，清晰轻松", primary: "#087e75", surface: "#f5f8f6", text: "#18332f" },
    { value: "industrial", title: "工业专业", suits: "制造、工程与维修，突出规格能力", primary: "#b84d16", surface: "#f5f1eb", text: "#2e2924" },
    { value: "classic", title: "经典稳重", suits: "法律、会计与教育，传递长期口碑", primary: "#1f3a5f", surface: "#f6f4ef", text: "#23272e" },
    { value: "retail", title: "活力零售", suits: "零售、餐饮与消费品牌，吸引注意", primary: "#a92748", surface: "#fff5f1", text: "#3b2025" },
    { value: "tech", title: "深色科技", suits: "软件、科技与数字服务，创新感强", primary: "#57c7b5", surface: "#15212b", text: "#f3f7fa" },
    { value: "corporate", title: "企业官网", suits: "全幅横幅首屏与动态版式，适合综合型企业官网", primary: "#0b4f8a", surface: "#f4f7fa", text: "#14212e" },
  ];

  /* ---------------- shared fragments ---------------- */
  const pageHead = (title, sub, actions = "") => `
    <div class="sa-page-head"><div><h1>${esc(title)}</h1>${sub ? `<p>${sub}</p>` : ""}</div>
    ${actions ? `<div class="sa-head-actions">${actions}</div>` : ""}</div>`;
  const empty = (title, sub, action = "") => `
    <div class="sa-empty"><strong>${esc(title)}</strong><span>${esc(sub)}</span>${action}</div>`;
  const pill = (text, kind = "") => `<span class="sa-pill ${kind}">${esc(text)}</span>`;

  function paginate(key, items, perPage = 10) {
    const totalPages = Math.max(1, Math.ceil(items.length / perPage));
    let page = Math.min(Math.max(1, state.pages[key] || 1), totalPages);
    state.pages[key] = page;
    const slice = items.slice((page - 1) * perPage, page * perPage);
    const nums = [];
    for (let n = 1; n <= totalPages; n++) {
      if (n === 1 || n === totalPages || Math.abs(n - page) <= 2) nums.push(n);
      else if (nums[nums.length - 1] !== "…") nums.push("…");
    }
    const pager = items.length > perPage ? `<div class="sa-pager">
      <span>共 ${items.length} 条 · 第 ${page} / ${totalPages} 页</span><span class="spacer"></span>
      <button type="button" class="sa-page-btn" data-action="page" data-key="${key}" data-page="${page - 1}" ${page <= 1 ? "disabled" : ""}>上一页</button>
      ${nums.map((n) => n === "…" ? "<span>…</span>"
        : `<button type="button" class="sa-page-btn ${n === page ? "active" : ""}" data-action="page" data-key="${key}" data-page="${n}">${n}</button>`).join("")}
      <button type="button" class="sa-page-btn" data-action="page" data-key="${key}" data-page="${page + 1}" ${page >= totalPages ? "disabled" : ""}>下一页</button>
    </div>` : (items.length ? `<div class="sa-pager"><span>共 ${items.length} 条</span></div>` : "");
    return { slice, pager };
  }

  /* ---------------- draft (page content + products) ---------------- */
  const specsText = (specs) => arr(specs).map((s) => `${s.label}：${s.value}`).join("\n");
  const parseSpecs = (text) => String(text || "").split("\n").map((line) => {
    const m = line.match(/^([^:：]+)[:：]\s*(.*)$/);
    return m ? { label: m[1].trim(), value: m[2].trim() } : null;
  }).filter((s) => s && (s.label || s.value));

  // Pull unsaved form edits into data.draft so switching views (or
  // opening another tab) never silently drops typed content.
  function collectDraft() {
    const nameEl = document.getElementById("sa-company-name");
    if (!nameEl && !document.querySelector(".sa-product[data-product-id]")) return false;
    const draft = structuredClone(data.draft);
    const value = (id) => document.getElementById(id)?.value.trim() ?? "";
    if (nameEl) {
      draft.companyName = value("sa-company-name");
      draft.brandLogoText = value("sa-brand");
      draft.pages.home.heroTitle = value("sa-hero-title");
      draft.pages.home.heroIntro = value("sa-hero-intro");
      draft.pages.about.intro = value("sa-about-intro");
      draft.contact.email = value("sa-contact-email");
      draft.contact.phone = value("sa-contact-phone");
      draft.contact.address = value("sa-contact-address");
      draft.audience = value("sa-audience");
      draft.sellingPoints = value("sa-selling-points").split("\n").map((l) => l.trim()).filter(Boolean);
      draft.forbiddenContent = value("sa-forbidden");
    }
    const cards = [...document.querySelectorAll(".sa-product[data-product-id]")];
    if (cards.length || state.contentTab === "products") {
      draft.products = cards.map((card) => {
        const before = data.draft.products.find((p) => p.id === card.dataset.productId) || {};
        return {
          ...before, id: card.dataset.productId,
          name: card.querySelector(".sa-p-name").value.trim(),
          description: card.querySelector(".sa-p-desc").value.trim(),
          specs: parseSpecs(card.querySelector(".sa-p-specs").value),
          imageKind: card.querySelector(".sa-p-kind").value,
          imageAlt: card.querySelector(".sa-p-alt").value.trim(),
        };
      }).filter((p) => p.name || p.description);
    }
    const changed = JSON.stringify(draft) !== JSON.stringify(data.draft);
    data.draft = draft;
    if (changed) state.draftDirty = true;
    return true;
  }

  async function saveDraft() {
    collectDraft();
    data = normalize(await api(`${apiBase}/draft`, { method: "PUT", body: { content: data.draft } }));
    state.draftDirty = false;
    render();
  }

  function flowStatus(message, isError = false) {
    state.flowMessage = message;
    const el = document.getElementById("sa-flow-status");
    if (el) el.textContent = message;
    toast(message, isError);
  }

  async function pollJob(jobId) {
    const deadline = Date.now() + 180000;
    while (Date.now() < deadline) {
      const { job } = await api(`/api/jobs/${encodeURIComponent(jobId)}`);
      flowStatus(`生成状态：${job.state}${job.log?.at(-1)?.message ? ` · ${job.log.at(-1).message}` : ""}`);
      if (job.state === "ready") return job;
      if (job.state === "failed") throw new Error(job.error || "生成失败");
      await new Promise((r) => setTimeout(r, 1500));
    }
    throw new Error("生成超时，请稍后刷新查看");
  }

  const publishFlowHtml = () => {
    const site = data.site;
    const published = Boolean(site.publish);
    const review = site.review?.state || "";
    const step = published && !data.hasUnpublishedChanges && !data.cmsHasUnpublishedChanges ? 4
      : review === "confirmed" || review === "approved" ? 3
      : site.generatedAt && !site.materialsChangedSinceGeneration ? 2 : 1;
    const steps = [
      ["保存草稿", "编辑内容、产品与文章，保存只改草稿，不影响线上站点。"],
      ["生成预览", "按草稿重新生成整站，先看效果再决定。"],
      ["确认预览", "打开预览逐页检查，确认无误后锁定这一版。"],
      ["发布上线", "视觉评审、交付评审、模型文案三道门禁全部通过才可发布。"],
    ];
    return `<section class="sa-card"><h2>发布流程</h2>
      <p class="sa-muted sa-small">草稿版本 ${esc(data.draftRevision ?? "—")} · 已发布版本 ${esc(data.publishedRevision || "暂无")}
      ${published ? ` · 上次发布 ${esc(dateText(site.publish.publishedAt))}` : " · 尚未发布"}
      · 审核状态：${esc({none:"未审核",pending:"待确认",confirmed:"已确认",approved:"已确认",rejected:"已退回",invalidated:"确认已失效"}[review] || review || "未审核")}
      ${site.materialsChangedSinceGeneration ? " · 草稿已在生成后变更，请重新生成预览" : ""}</p>
      <div class="sa-steps">${steps.map(([t, d], i) => `
        <div class="sa-step ${i + 1 < step ? "done" : i + 1 === step ? "now" : ""}">
          <b><i>${i + 1 < step ? "✓" : i + 1}</i>${esc(t)}</b><p>${esc(d)}</p></div>`).join("")}
      </div>
      <div class="sa-row">
        <button type="button" class="btn ${step===1?"btn-primary":"btn-ghost"}" data-action="save-draft">保存草稿${state.draftDirty ? "（有未保存修改）" : ""}</button>
        <button type="button" class="btn ${step===2?"btn-primary":"btn-ghost"}" data-action="generate">生成预览</button>
        <a class="btn btn-ghost" href="/console/preview/${encodeURIComponent(site.projectId)}/home" target="_blank" rel="noopener noreferrer">打开预览</a>
        <button type="button" class="btn ${step===2?"btn-primary":"btn-ghost"}" data-action="confirm" ${step<2?'disabled title="先生成预览"':""}>确认预览</button>
        <button type="button" class="btn ${step>=3?"btn-primary":"btn-ghost"}" data-action="publish" ${step<3?'disabled title="先确认预览，门禁全部通过后可发布"':""}>发布到线上</button>
        ${site.rollbackAvailable ? '<button type="button" class="btn btn-ghost" data-action="rollback">回滚上一版本</button>' : ""}
      </div>
      <p id="sa-flow-status" class="sa-flow-status" role="status">${esc(state.flowMessage)}</p>
    </section>`;
  };

  /* ---------------- 工作台 ---------------- */
  function viewDashboard() {
    const site = data.site;
    const published = Boolean(site.publish);
    const gaps = arr(data.completeness.gaps);
    const percent = data.completeness.percent ?? data.stats.completenessPercent ?? 0;
    const todos = [];
    if (pendingCount()) todos.push({ text: `${pendingCount()} 条 AI 助手提案待您确认`, sub: "确认后只写入草稿，不会直接发布", view: "approvals", label: "去审批" });
    if (newLeadCount()) todos.push({ text: `${newLeadCount()} 条新询盘未读`, sub: "访客在站点联系页提交的留言", view: "leads", label: "查看询盘" });
    if (data.hasUnpublishedChanges || data.cmsHasUnpublishedChanges) {
      todos.push({ text: "草稿有未发布修改", sub: "生成预览、确认并通过门禁后才会更新线上站点", view: "content", label: "继续编辑" });
    }
    for (const gap of gaps.slice(0, 5)) {
      todos.push({ text: gap.label, sub: gap.severity === "required" ? "必填资料，缺了会影响生成质量" : "建议补充，资料越完整网站越可信", view: "content", label: "去补充" });
    }
    if (!published) todos.push({ text: "站点尚未发布", sub: "完成下面的发布流程后，访客才能打开您的网站", view: "content", label: "查看内容" });
    const recentLeads = data.leads.slice(0, 4);
    const recentAudit = data.audit.slice(0, 5);
    return `
      ${pageHead("工作台", "")}
      <div class="sa-stats">
        <div class="sa-stat"><b>${published ? "已发布" : "未发布"}</b><span>${published ? `${esc(dateText(site.publish.publishedAt))} 发布` : "完成发布流程后访客可见"}</span></div>
        <div class="sa-stat"><b>${esc(percent)}%</b><span>资料完整度${gaps.length ? ` · 还缺 ${gaps.length} 项` : " · 资料齐全"}</span></div>
        <div class="sa-stat"><b>${data.leads.length}</b><span>询盘总数${newLeadCount() ? ` · ${newLeadCount()} 条未读` : ""}</span>
          <br><button type="button" class="sa-link-btn" data-action="nav" data-view="leads">询盘管理</button></div>
        <div class="sa-stat"><b>${pendingCount()}</b><span>待审批提案</span>
          <br><button type="button" class="sa-link-btn" data-action="nav" data-view="approvals">审批管理</button></div>
        <div class="sa-stat"><b>${collection("articles").length}</b><span>文章 · ${collection("articles").filter((a) => a.status === "published").length} 篇待随站发布</span>
          <br><button type="button" class="sa-link-btn" data-action="nav" data-view="content" data-tab="articles">文章管理</button></div>
      </div>
      ${publishFlowHtml()}
      <div class="sa-grid">
        <section class="sa-card"><h2>待办事项</h2>
          ${todos.length ? `<div class="sa-todo">${todos.map((t) => `
            <div class="sa-todo-item"><div class="grow"><strong>${esc(t.text)}</strong>
            <div class="sa-muted sa-small">${esc(t.sub)}</div></div>
            <button type="button" class="btn btn-ghost btn-small" data-action="nav" data-view="${t.view}">${esc(t.label)}</button></div>`).join("")}</div>`
          : empty("暂无待办", "资料齐全、没有未读询盘和待审批提案。")}
        </section>
        <section class="sa-card"><h2>访问统计</h2>
          ${empty("未接入统计", "本站尚未接入访问量统计，这里不会显示估算或示例数字。接入后将显示真实访问数据。")}
          <h3 style="margin-top:8px">最近询盘</h3>
          ${recentLeads.length ? `<div class="sa-todo">${recentLeads.map((lead) => `
            <div class="sa-todo-item"><div class="grow"><strong>${esc(lead.company || lead.email || "未填公司")}</strong>
            <div class="sa-muted sa-small">${esc(dateText(lead.createdAt))} · ${esc(String(lead.message || "").slice(0, 60))}</div></div>
            ${pill(LEAD_STATUS[lead.status] || "未读", lead.status === "new" ? "warn" : "")}</div>`).join("")}</div>`
          : '<p class="sa-muted sa-small">暂无询盘。访客在站点联系页提交后会出现在这里。</p>'}
        </section>
      </div>
      <section class="sa-card"><h2>最近操作</h2>
        ${recentAudit.length ? `<div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>时间</th><th>操作人</th><th>操作</th><th>来源</th></tr></thead>
          <tbody>${recentAudit.map((e) => `<tr><td>${esc(dateText(e.at))}</td><td>${esc(e.actor)}</td>
            <td>${esc(e.action)}${arr(e.fields).length ? ` <span class="sa-muted sa-small">${esc(e.fields.join(", "))}</span>` : ""}</td>
            <td>${esc(e.source)}</td></tr>`).join("")}</tbody></table></div>`
        : empty("暂无操作记录", "保存草稿、发布、审批等操作会记录在这里。")}
        <p style="margin-top:10px"><button type="button" class="sa-link-btn" data-action="nav" data-view="audit">查看全部日志审计</button></p>
      </section>`;
  }

  /* ---------------- 内容管理：页面 / 产品 / 文章 ---------------- */
  function productCard(product) {
    const asset = assetById(product.imageAssetId);
    const thumb = asset
      ? `<span class="sa-thumb-wrap"><img class="sa-thumb" alt="${esc(product.imageAlt || product.name)}" src="${esc(assetUrl(asset))}">
         ${product.imageKind === "virtual" ? '<span class="sa-virtual">虚拟产品仅供浏览</span>' : ""}</span>`
      : `<span class="sa-thumb-wrap"><span class="sa-thumb sa-thumb-empty">暂无图片</span>
         ${product.imageKind === "virtual" ? '<span class="sa-virtual">虚拟产品仅供浏览</span>' : ""}</span>`;
    return `<section class="sa-product" data-product-id="${esc(product.id)}">
      <div class="sa-product-head"><h3>${esc(product.name || "未命名产品")}</h3>
        <button type="button" class="btn btn-ghost btn-small" data-action="product-remove" data-id="${esc(product.id)}">删除产品</button></div>
      <div class="sa-row" style="align-items:flex-start">${thumb}
        <div style="flex:1;min-width:240px">
          <label class="sa-field">产品图片类型
            <select class="sa-p-kind">
              <option value="real" ${product.imageKind === "real" ? "selected" : ""}>真实照片</option>
              <option value="virtual" ${product.imageKind === "virtual" ? "selected" : ""}>虚拟图片（标注「虚拟产品仅供浏览」）</option>
              <option value="" ${!product.imageKind ? "selected" : ""}>暂无图片</option>
            </select></label>
          <label class="sa-field">上传 / 替换图片（PNG/JPG/WebP，≤2MB）
            <input type="file" class="sa-p-file" accept="image/png,image/jpeg,image/webp"></label>
          <button type="button" class="btn btn-ghost btn-small" data-action="product-upload" data-id="${esc(product.id)}">上传并替换草稿图片</button>
          <p class="sa-muted sa-small" style="margin-top:8px">替换只改草稿；重新生成、确认并发布后线上图片与标注才会更新。上传真实照片并选「真实照片」后，虚拟标注会消失。</p>
        </div>
      </div>
      <label class="sa-field">产品名称<input class="sa-p-name" value="${esc(product.name)}"></label>
      <label class="sa-field">产品介绍<textarea class="sa-p-desc" rows="3">${esc(product.description)}</textarea></label>
      <label class="sa-field">规格参数<span class="hint">每行一条，格式：名称：值</span>
        <textarea class="sa-p-specs" rows="3">${esc(specsText(product.specs))}</textarea></label>
      <label class="sa-field">图片说明（alt）<input class="sa-p-alt" value="${esc(product.imageAlt)}"></label>
    </section>`;
  }

  function viewContent() {
    const draft = data.draft;
    const tab = state.contentTab;
    const seg = `<div class="sa-seg" role="tablist">
      ${[["pages", "页面编辑"], ["products", `产品（${draft.products.length}）`], ["articles", `文章（${collection("articles").length}）`]]
        .map(([v, label]) => `<button type="button" class="${tab === v ? "active" : ""}" data-action="content-tab" data-tab="${v}">${esc(label)}</button>`).join("")}
    </div>`;
    let body = "";
    if (tab === "pages") {
      body = `<div class="sa-grid">
        <section class="sa-card"><h2>首页</h2>
          <label class="sa-field">公司名称<input id="sa-company-name" value="${esc(draft.companyName)}"></label>
          <label class="sa-field">品牌标识文字<input id="sa-brand" value="${esc(draft.brandLogoText)}"></label>
          <label class="sa-field">首页主标题<span class="hint">留空则用公司名称</span><input id="sa-hero-title" value="${esc(draft.pages.home.heroTitle)}"></label>
          <label class="sa-field">首页介绍<textarea id="sa-hero-intro" rows="4">${esc(draft.pages.home.heroIntro)}</textarea></label>
          <label class="sa-field">卖点<span class="hint">每行一条，建议 3–5 条</span><textarea id="sa-selling-points" rows="4">${esc(draft.sellingPoints.join("\n"))}</textarea></label>
        </section>
        <section class="sa-card"><h2>关于我们与联系方式</h2>
          <label class="sa-field">关于我们介绍<textarea id="sa-about-intro" rows="5">${esc(draft.pages.about.intro)}</textarea></label>
          <label class="sa-field">目标客户<input id="sa-audience" value="${esc(draft.audience)}"></label>
          <label class="sa-field">联系邮箱<input id="sa-contact-email" type="email" value="${esc(draft.contact.email)}"></label>
          <label class="sa-field">联系电话<input id="sa-contact-phone" value="${esc(draft.contact.phone)}"></label>
          <label class="sa-field">公司地址<input id="sa-contact-address" value="${esc(draft.contact.address)}"></label>
          <label class="sa-field">禁止出现的内容<span class="hint">无禁忌请填「无」</span><input id="sa-forbidden" value="${esc(draft.forbiddenContent)}"></label>
        </section>
      </div>`;
    } else if (tab === "products") {
      body = `<section class="sa-card">
        <div class="sa-product-head"><h2>产品</h2>
          <button type="button" class="btn btn-ghost btn-small" data-action="product-add">添加产品</button></div>
        <p class="sa-muted sa-small" style="margin-bottom:16px">虚拟图片会带「虚拟产品仅供浏览」标注；换成真实照片并重新发布后标注消失。不要把虚拟图当作真实产品照片。</p>
        ${draft.products.map(productCard).join("") || empty("暂无产品", "点击「添加产品」补充产品名称、介绍与规格。")}
      </section>`;
    } else {
      body = collectionView("articles");
    }
    return `${pageHead("内容管理", "页面、产品与文章都在草稿里编辑；保存不会影响线上站点，发布走工作台的发布流程。",
      `<button type="button" class="btn btn-primary" data-action="save-draft">保存草稿${state.draftDirty ? "（有未保存修改）" : ""}</button>`)}
      <div style="margin-bottom:20px">${seg}</div>${body}`;
  }

  /* ---------------- CMS collections: generic CRUD ---------------- */
  const columnName = (id) => collection("columns").find((c) => c.id === id)?.name || "未分类";
  const assetOptions = (selected) => `<option value="">不选择图片</option>` + data.assets.map((a) =>
    `<option value="${esc(a.id)}" ${a.id === selected ? "selected" : ""}>${esc(a.originalName || a.fileName)}${a.kind === "virtual" ? "（虚拟图）" : ""}</option>`).join("");

  const COLLECTIONS = {
    articles: {
      label: "文章", singular: "文章",
      intro: "文章保存在草稿中；状态设为「发布」且整站重新生成、确认、发布后，访客才能看到。",
      columns: ["标题", "栏目", "标签", "状态", "更新时间"],
      row: (a) => `<td><strong>${esc(a.title || "未命名文章")}</strong>${a.slug ? `<div class="sa-muted sa-small">/${esc(a.slug)}</div>` : ""}</td>
        <td>${esc(columnName(a.columnId))}</td><td>${arr(a.tags).map((t) => pill(t)).join(" ") || "—"}</td>
        <td>${a.status === "published" ? pill("待发布", "ok")
          : a.status === "scheduled" ? pill(`定时 ${dateText(a.scheduledAt)}`, "blue")
          : pill("草稿", "warn")}</td><td>${esc(dateText(a.updatedAt))}</td>`,
      fields: (a) => `
        <label class="sa-field wide">标题<input name="title" required value="${esc(a.title)}"></label>
        <label class="sa-field">地址标识（slug）<span class="hint">小写字母、数字与连字符，如 company-news</span><input name="slug" value="${esc(a.slug)}"></label>
        <label class="sa-field">所属栏目<select name="columnId"><option value="">未分类</option>
          ${collection("columns").map((c) => `<option value="${esc(c.id)}" ${c.id === a.columnId ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>
        <label class="sa-field">标签<span class="hint">多个标签用逗号分隔</span><input name="tags" value="${esc(arr(a.tags).join("，"))}"></label>
        <label class="sa-field">状态<select name="status">
          <option value="draft" ${a.status === "draft" || !a.status ? "selected" : ""}>草稿（不对外）</option>
          <option value="scheduled" ${a.status === "scheduled" ? "selected" : ""}>定时（草稿，到期手动释放）</option>
          <option value="published" ${a.status === "published" ? "selected" : ""}>待发布（随整站发布上线）</option></select></label>
        <label class="sa-field">定时时间<span class="hint">仅「定时」时填写；到时不会自动上线，需在后台释放并走发布流程</span>
          <input type="datetime-local" name="scheduledAt" value="${esc(a.scheduledAt ? String(a.scheduledAt).slice(0, 16) : "")}"></label>
        <label class="sa-field wide">摘要<textarea name="summary" rows="2">${esc(a.summary)}</textarea></label>
        <label class="sa-field wide">正文<textarea name="body" rows="10">${esc(a.body)}</textarea></label>
        <label class="sa-field">封面图片<select name="coverAssetId">${assetOptions(a.coverAssetId)}</select></label>`,
      collect: (fd) => ({
        title: fd.get("title").trim(), slug: fd.get("slug").trim().toLowerCase(),
        columnId: fd.get("columnId"), tags: fd.get("tags").split(/[,，、]/).map((t) => t.trim()).filter(Boolean),
        status: fd.get("status"),
        scheduledAt: fd.get("status") === "scheduled" && fd.get("scheduledAt")
          ? new Date(fd.get("scheduledAt")).toISOString() : "",
        summary: fd.get("summary").trim(),
        body: fd.get("body"), coverAssetId: fd.get("coverAssetId"),
      }),
      nameOf: (a) => a.title || "未命名文章",
    },
    columns: {
      label: "栏目管理", singular: "栏目",
      intro: "栏目用来组织文章与站点导航；隐藏的栏目不会出现在对外站点中。排序数字越小越靠前。",
      columns: ["栏目名称", "地址标识", "排序", "显示", "更新时间"],
      row: (c) => `<td><strong>${esc(c.name)}</strong></td><td>${c.slug ? `/${esc(c.slug)}` : "—"}</td>
        <td>${esc(c.sort ?? 0)}</td><td>${c.visible ? pill("显示", "ok") : pill("隐藏")}</td><td>${esc(dateText(c.updatedAt))}</td>`,
      fields: (c) => `
        <label class="sa-field">栏目名称<input name="name" required value="${esc(c.name)}"></label>
        <label class="sa-field">地址标识（slug）<span class="hint">小写字母、数字与连字符</span><input name="slug" value="${esc(c.slug)}"></label>
        <label class="sa-field">排序<input name="sort" type="number" value="${esc(c.sort ?? 0)}"></label>
        <label class="sa-check"><input type="checkbox" name="visible" ${c.visible !== false ? "checked" : ""}>在站点中显示</label>`,
      collect: (fd) => ({ name: fd.get("name").trim(), slug: fd.get("slug").trim().toLowerCase(),
        sort: Number(fd.get("sort")) || 0, visible: fd.get("visible") === "on" }),
      nameOf: (c) => c.name,
    },
    tags: {
      label: "标签管理", singular: "标签",
      intro: "标签用于给文章分类检索；在文章编辑里填写同名标签即可关联。",
      columns: ["标签名称", "使用文章数", "更新时间"],
      row: (t) => `<td>${pill(t.name, "blue")}</td>
        <td>${collection("articles").filter((a) => arr(a.tags).includes(t.name)).length}</td><td>${esc(dateText(t.updatedAt))}</td>`,
      fields: (t) => `<label class="sa-field wide">标签名称<input name="name" required value="${esc(t.name)}"></label>`,
      collect: (fd) => ({ name: fd.get("name").trim() }),
      nameOf: (t) => t.name,
    },
    links: {
      label: "友情链接", singular: "友情链接",
      intro: "显示在站点页脚等位置的外部链接；只添加您确认过的合作方地址。排序数字越小越靠前。",
      columns: ["名称", "链接地址", "排序", "显示", "更新时间"],
      row: (l) => `<td><strong>${esc(l.name)}</strong></td>
        <td><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer" style="color:var(--sa-accent)">${esc(l.url)}</a></td>
        <td>${esc(l.sort ?? 0)}</td><td>${l.visible ? pill("显示", "ok") : pill("隐藏")}</td><td>${esc(dateText(l.updatedAt))}</td>`,
      fields: (l) => `
        <label class="sa-field">名称<input name="name" required value="${esc(l.name)}"></label>
        <label class="sa-field">链接地址<input name="url" type="url" required placeholder="https://…" value="${esc(l.url)}"></label>
        <label class="sa-field">排序<input name="sort" type="number" value="${esc(l.sort ?? 0)}"></label>
        <label class="sa-check"><input type="checkbox" name="visible" ${l.visible !== false ? "checked" : ""}>在站点中显示</label>`,
      collect: (fd) => ({ name: fd.get("name").trim(), url: fd.get("url").trim(),
        sort: Number(fd.get("sort")) || 0, visible: fd.get("visible") === "on" }),
      nameOf: (l) => l.name,
    },
    banners: {
      label: "广告管理", singular: "横幅",
      intro: "首页横幅（Banner）广告位；图片从媒体库选择，虚拟图片请勿冒充真实产品或场景。排序数字越小越靠前。",
      columns: ["横幅", "标题", "跳转链接", "排序", "显示"],
      row: (b) => {
        const asset = assetById(b.assetId);
        return `<td>${asset ? `<span class="sa-thumb-wrap"><img class="sa-thumb" style="width:96px;height:56px" alt="${esc(b.title)}" src="${esc(assetUrl(asset))}">
          ${asset.kind === "virtual" ? '<span class="sa-virtual">虚拟图片</span>' : ""}</span>` : '<span class="sa-muted">未选图片</span>'}</td>
          <td><strong>${esc(b.title || "未命名横幅")}</strong>${b.subtitle ? `<div class="sa-muted sa-small">${esc(b.subtitle)}</div>` : ""}</td>
          <td>${b.linkUrl ? esc(b.linkUrl) : "—"}</td><td>${esc(b.sort ?? 0)}</td>
          <td>${b.visible ? pill("显示", "ok") : pill("隐藏")}</td>`;
      },
      fields: (b) => `
        <label class="sa-field">标题<input name="title" required value="${esc(b.title)}"></label>
        <label class="sa-field">副标题<input name="subtitle" value="${esc(b.subtitle)}"></label>
        <label class="sa-field">横幅图片<span class="hint">从媒体库选择；没有图片先去媒体库上传</span><select name="assetId">${assetOptions(b.assetId)}</select></label>
        <label class="sa-field">跳转链接<span class="hint">可留空</span><input name="linkUrl" placeholder="https://… 或 /products" value="${esc(b.linkUrl)}"></label>
        <label class="sa-field">排序<input name="sort" type="number" value="${esc(b.sort ?? 0)}"></label>
        <label class="sa-check"><input type="checkbox" name="visible" ${b.visible !== false ? "checked" : ""}>在站点中显示</label>`,
      collect: (fd) => ({ title: fd.get("title").trim(), subtitle: fd.get("subtitle").trim(),
        assetId: fd.get("assetId"), linkUrl: fd.get("linkUrl").trim(),
        sort: Number(fd.get("sort")) || 0, visible: fd.get("visible") === "on" }),
      nameOf: (b) => b.title || "未命名横幅",
    },
  };

  function collectionView(name, withHead = false) {
    const def = COLLECTIONS[name];
    const items = [...collection(name)].sort((a, b) =>
      (a.sort ?? 0) - (b.sort ?? 0) || String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
    const { slice, pager } = paginate(name, items, 10);
    const editing = state.editing?.collection === name ? state.editing : null;
    const editingItem = editing ? (editing.id ? items.find((i) => i.id === editing.id) || {} : {}) : null;
    const editor = editing ? `<section class="sa-card sa-editor">
      <h2>${editing.id ? `编辑${def.singular}` : `新增${def.singular}`}</h2>
      <form data-form="cms" data-collection="${name}" data-id="${esc(editing.id || "")}">
        <div class="sa-form-grid">${def.fields(editingItem)}</div>
        <div class="sa-row">
          <button type="submit" class="btn btn-primary">${editing.id ? "保存修改" : `创建${def.singular}`}</button>
          <button type="button" class="btn btn-ghost" data-action="cms-cancel">取消</button>
          <span class="sa-muted sa-small">保存只改草稿，整站重新发布后对外生效。</span>
        </div>
      </form></section>` : "";
    const selected = state.selected[name] || new Set();
    const bulkActions = name === "articles"
      ? [["status:draft", "批量设为草稿"], ["status:published", "批量设为待发布"],
         ["delete", "批量删除"]]
      : name === "tags" ? [["delete", "批量删除"]]
      : [["visible:true", "批量显示"], ["visible:false", "批量隐藏"], ["delete", "批量删除"]];
    const sched = obj(data.scheduling);
    const bulkBar = items.length ? `<div class="sa-row" style="margin-bottom:12px">
      <span class="sa-muted sa-small">已选 ${selected.size} 条（批量操作整批校验、整批执行，可撤销）</span>
      <select id="sa-bulk-action-${name}" aria-label="批量操作">
        ${bulkActions.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select>
      <button type="button" class="btn btn-ghost btn-small" data-action="cms-bulk" data-collection="${name}" ${selected.size ? "" : "disabled"}>执行批量操作</button>
      ${name === "articles" && sched.scheduled ? `<span class="sa-muted sa-small">定时文章 ${esc(sched.scheduled)} 篇 · 已到期 ${esc(sched.due || 0)} 篇（不会自动上线）</span>
        <button type="button" class="btn btn-ghost btn-small" data-action="release-due" ${sched.due ? "" : "disabled"}>释放到期文章为待发布</button>` : ""}
    </div>` : "";
    const ops = arr(data.cmsOperations).filter((o) => o.collection === name);
    const opsHtml = ops.length ? `<section class="sa-card"><h2>最近操作（可撤销）</h2>
      ${ops.slice(0, 8).map((o) => `<div class="sa-row" style="justify-content:space-between">
        <span>${esc(o.label)}<span class="sa-muted sa-small"> · ${esc(dateText(o.at))}${o.actor ? ` · ${esc(o.actor)}` : ""}${o.undoneAt ? " · 已撤销" : ""}</span></span>
        ${o.undoable ? `<button type="button" class="sa-link-btn" data-action="cms-undo" data-id="${esc(o.id)}">撤销</button>` : ""}
      </div>`).join("")}
      <p class="sa-muted sa-small">仅保留最近 30 条操作；条目在操作后又被修改时撤销会被拦截，不会覆盖新修改。</p>
    </section>` : "";
    const card = `<section class="sa-card">
      <div class="sa-product-head"><h2>${esc(def.label)}（${items.length}）</h2>
        <button type="button" class="btn btn-primary btn-small" data-action="cms-new" data-collection="${name}">新增${def.singular}</button></div>
      ${bulkBar}
      ${items.length ? `<div class="sa-table-wrap"><table class="sa-table"><thead><tr>
        <th aria-label="选择"></th>${def.columns.map((c) => `<th>${esc(c)}</th>`).join("")}<th style="text-align:right">操作</th></tr></thead>
        <tbody>${slice.map((item) => `<tr><td><input type="checkbox" data-select-collection="${name}" data-id="${esc(item.id)}" ${selected.has(item.id) ? "checked" : ""} aria-label="选择该条"></td>${def.row(item)}<td class="ops">
          <button type="button" class="sa-link-btn" data-action="cms-edit" data-collection="${name}" data-id="${esc(item.id)}">编辑</button>
          <button type="button" class="sa-link-btn danger" data-action="cms-delete" data-collection="${name}" data-id="${esc(item.id)}">删除</button>
        </td></tr>`).join("")}</tbody></table></div>${pager}`
      : empty(`暂无${def.singular}`, def.intro,
          `<br><button type="button" class="btn btn-primary" data-action="cms-new" data-collection="${name}">新增${def.singular}</button>`)}
    </section>`;
    return (withHead ? pageHead(def.label, def.intro) : "") + editor + card + opsHtml;
  }

  /* ---------------- 风格管理 ---------------- */
  function viewStyle() {
    const current = data.site.stylePreset || data.site.style || "modern";
    const choice = state.styleChoice || current;
    return `${pageHead("风格管理", "选一种看得见的整体风格，不用自己配颜色。应用后需要重新生成预览、确认并发布，线上站点才会换装。")}
    <section class="sa-card">
      <div class="sa-presets">${PRESETS.map((p) => `
        <button type="button" class="sa-preset ${p.value === choice ? "selected" : ""}" data-action="style-pick" data-value="${p.value}" aria-pressed="${p.value === choice}">
          <span class="sa-preset-preview" style="background:${p.surface};color:${p.text};display:block">
            <span class="pp-nav"><span>${esc(data.draft.companyName || "公司名称")}</span><span>首页 产品 联系</span></span>
            <span class="pp-title" style="display:block">让客户一眼<br>看懂您做什么</span>
            <span class="pp-line" style="display:block"></span><span class="pp-line short" style="display:block"></span>
            <span class="pp-cta" style="background:${p.primary}">联系我们</span>
          </span>
          <h3>${esc(p.title)} ${p.value === current ? pill("当前风格", "blue") : ""}</h3>
          <p>${esc(p.suits)}</p>
        </button>`).join("")}
      </div>
      <div class="sa-row" style="margin-top:20px">
        <button type="button" class="btn btn-primary" data-action="style-apply" ${choice === current ? "disabled" : ""}>
          ${choice === current ? "已是当前风格" : `应用「${esc(PRESETS.find((p) => p.value === choice)?.title || choice)}」`}</button>
        <span class="sa-muted sa-small">应用只改草稿主题；重新生成、确认并通过发布门禁后线上才更新。</span>
      </div>
    </section>`;
  }

  /* ---------------- 媒体库 ---------------- */
  const assetUsageLabels = (asset) => {
    const labels = [];
    for (const prod of arr(data.draft.products)) {
      if (prod.imageAssetId === asset.id) labels.push(`产品「${prod.name || ""}」`);
    }
    for (const b of collection("banners")) if (b.assetId === asset.id) labels.push(`横幅「${b.title || ""}」`);
    for (const a of collection("articles")) if (a.coverAssetId === asset.id) labels.push(`文章「${a.title || ""}」封面`);
    if (cms().settings?.faviconAssetId === asset.id) labels.push("站点图标");
    return labels;
  };
  function viewMedia() {
    const all = data.assets;
    const items = all.filter((a) => state.mediaKind === "all" || (a.kind || "real") === state.mediaKind);
    const { slice, pager } = paginate("media", items, 12);
    const media = obj(data.media);
    return `${pageHead("媒体库", "本站全部图片。虚拟图片必须标注「虚拟产品仅供浏览」，不能冒充真实照片；网络图片必须记录许可证与来源。图片按原图保存与发布，CDN 与自动压缩/转码尚未接通。")}
    <section class="sa-card"><div class="sa-row">
      <span>共 ${esc(media.total ?? all.length)} 张 · 未使用 ${esc(media.unused ?? "—")} 张 · 上限 ${esc(media.limit ?? 20)} 张（剩余 ${esc(media.remaining ?? "—")}）</span>
      <span class="grow"></span>
      <span class="sa-muted sa-small">已选 ${state.selectedAssets.size} 张（批量删除整批校验，文件删除不可恢复）</span>
      <button type="button" class="btn btn-ghost btn-small" data-action="asset-bulk-delete" ${state.selectedAssets.size ? "" : "disabled"}>批量删除所选</button>
    </div></section>
    <section class="sa-card"><h2>上传图片</h2>
      <form data-form="asset-upload">
        <div class="sa-form-grid">
          <label class="sa-field">图片文件<span class="hint">PNG / JPG / WebP，≤2MB</span>
            <input type="file" name="file" required accept="image/png,image/jpeg,image/webp"></label>
          <label class="sa-field">图片类型<select name="kind">
            <option value="real">真实照片</option>
            <option value="virtual">虚拟图片（带标注）</option></select></label>
          <label class="sa-field">图片说明（alt）<input name="alt"></label>
          <label class="sa-field">可见范围<select name="visibility">
            <option value="public">公开（可用于站点）</option>
            <option value="internal">内部（不对外）</option></select></label>
          <label class="sa-field">图片来源<select name="source">
            <option value="customer_upload">自己拍摄 / 拥有</option>
            <option value="ai_generated">AI 生成（虚拟图）</option>
            <option value="licensed">已获授权素材</option>
            <option value="public_web">网络图片（须填许可证与来源）</option></select></label>
          <label class="sa-field">许可证<span class="hint">网络 / 授权图片填写</span><input name="license"></label>
          <label class="sa-field">来源链接<input name="sourceUrl" placeholder="https://…"></label>
          <label class="sa-check"><input type="checkbox" name="rightsConfirmed">我确认有权在本站使用这张图片</label>
        </div>
        <button type="submit" class="btn btn-primary">上传到媒体库</button>
      </form>
    </section>
    <section class="sa-card">
      <div class="sa-toolbar"><h2 style="font-size:19px">全部图片（${all.length}）</h2><span class="grow"></span>
        <div class="sa-seg">${[["all", "全部"], ["real", "真实照片"], ["virtual", "虚拟图片"]]
          .map(([v, l]) => `<button type="button" class="${state.mediaKind === v ? "active" : ""}" data-action="media-kind" data-kind="${v}">${l}</button>`).join("")}
        </div></div>
      ${items.length ? `<div class="sa-media-grid">${slice.map((a) => `
        <article class="sa-media">
          <span class="sa-thumb-wrap"><img alt="${esc(a.alt || a.originalName || "")}" src="${esc(assetUrl(a))}" loading="lazy">
          ${a.kind === "virtual" ? '<span class="sa-virtual">虚拟产品仅供浏览</span>' : ""}</span>
          <div class="sa-media-body"><label class="sa-check"><input type="checkbox" data-select-asset="${esc(a.id)}" ${state.selectedAssets.has(a.id) ? "checked" : ""}>选择</label>
            <strong>${esc(a.originalName || a.fileName)}</strong>
            ${a.kind === "virtual" ? pill("虚拟图片", "warn") : pill("真实照片", "ok")}
            ${a.visibility === "internal" ? pill("内部") : pill("公开", "blue")}
            <div style="margin-top:6px">${esc(sizeText(a.size))} · ${esc(dateText(a.createdAt))}</div>
            ${a.alt ? `<div>${esc(a.alt)}</div>` : ""}
            ${a.provenance?.source ? `<div>来源：${esc({ customer_upload: "自己上传", ai_generated: "AI 生成", licensed: "已获授权", public_web: "网络图片" }[a.provenance.source] || a.provenance.source)}${a.provenance.license ? ` · ${esc(a.provenance.license)}` : ""}</div>` : ""}
            <div>${assetUsageLabels(a).length
              ? `使用中：${esc(assetUsageLabels(a).join("、"))}` : pill("未使用", "blue")}</div>
            <form data-form="asset-meta" data-id="${esc(a.id)}">
              <label class="sa-field">图片说明（alt）<input name="alt" value="${esc(a.alt || "")}"></label>
              <label class="sa-field">可见范围<select name="visibility">
                <option value="public" ${a.visibility !== "internal" ? "selected" : ""}>公开（可用于站点）</option>
                <option value="internal" ${a.visibility === "internal" ? "selected" : ""}>内部（不对外）</option></select></label>
              <button type="submit" class="btn btn-ghost btn-small">保存说明/可见范围</button>
            </form>
            <button type="button" class="sa-link-btn danger" data-action="asset-delete" data-id="${esc(a.id)}">删除图片</button>
          </div>
        </article>`).join("")}</div>${pager}`
      : empty(all.length ? "这个分类下暂无图片" : "媒体库还是空的",
          all.length ? "换个分类看看，或上传新图片。" : "上传产品与公司照片后，可在产品、文章封面与横幅中选用。")}
    </section>`;
  }

  /* ---------------- 询盘管理 ---------------- */
  function viewLeads() {
    const q = state.leadQuery.trim().toLowerCase();
    const items = data.leads.filter((l) =>
      (state.leadStatus === "all" || (l.status || "new") === state.leadStatus)
      && (!q || [l.company, l.contactPerson, l.email, l.message, l.productLine]
        .some((v) => String(v || "").toLowerCase().includes(q))));
    const { slice, pager } = paginate("leads", items, 10);
    const detail = data.leads.find((l) => l.id === state.leadDetailId);
    return `${pageHead("询盘管理", "访客在站点联系页提交的留言。标记状态、写跟进备注，方便团队接力。")}
    <section class="sa-card">
      <div class="sa-toolbar">
        <div class="sa-seg">${[["all", `全部 ${data.leads.length}`], ...Object.entries(LEAD_STATUS)
          .map(([v, l]) => [v, `${l} ${data.leads.filter((x) => (x.status || "new") === v).length}`])]
          .map(([v, l]) => `<button type="button" class="${state.leadStatus === v ? "active" : ""}" data-action="lead-filter" data-status="${v}">${esc(l)}</button>`).join("")}
        </div><span class="grow"></span>
        <input class="sa-search" type="search" placeholder="搜索公司、联系人、邮箱或留言" value="${esc(state.leadQuery)}" data-input="lead-query" aria-label="搜索询盘">
      </div>
      ${items.length ? `<div class="sa-table-wrap"><table class="sa-table"><thead><tr>
        <th>公司 / 联系人</th><th>邮箱</th><th>意向产品</th><th>留言摘要</th><th>时间</th><th>状态</th><th style="text-align:right">操作</th></tr></thead>
        <tbody>${slice.map((l) => `<tr>
          <td><strong>${esc(l.company || "未填公司")}</strong><div class="sa-muted sa-small">${esc(l.contactPerson || "")} ${esc(l.countryRegion || "")}</div></td>
          <td>${esc(l.email)}</td><td>${esc(l.productLine || "—")}</td>
          <td>${esc(String(l.message || "").slice(0, 48))}${String(l.message || "").length > 48 ? "…" : ""}</td>
          <td>${esc(dateText(l.createdAt))}</td>
          <td>${pill(LEAD_STATUS[l.status] || "未读", l.status === "new" ? "warn" : l.status === "replied" ? "ok" : "")}</td>
          <td class="ops"><button type="button" class="sa-link-btn" data-action="lead-detail" data-id="${esc(l.id)}">${state.leadDetailId === l.id ? "收起" : "查看详情"}</button></td>
        </tr>`).join("")}</tbody></table></div>${pager}`
      : empty(data.leads.length ? "没有符合条件的询盘" : "暂无询盘",
          data.leads.length ? "换个状态或清空搜索词试试。" : "站点发布后，访客在联系页提交的留言会出现在这里。")}
      ${detail ? `<div class="sa-detail"><h3 style="font-size:17px;margin-bottom:12px">询盘详情</h3>
        <dl class="sa-kv">
          <dt>公司</dt><dd>${esc(detail.company || "未填")}</dd>
          <dt>联系人</dt><dd>${esc(detail.contactPerson || "未填")}</dd>
          <dt>邮箱</dt><dd>${detail.email ? `<a href="mailto:${esc(detail.email)}" style="color:var(--sa-accent)">${esc(detail.email)}</a>` : "未填"}</dd>
          <dt>国家 / 地区</dt><dd>${esc(detail.countryRegion || "未填")}</dd>
          <dt>意向产品</dt><dd>${esc(detail.productLine || "未填")}</dd>
          <dt>提交时间</dt><dd>${esc(dateText(detail.createdAt))}</dd>
          <dt>留言</dt><dd>${esc(detail.message || "")}</dd>
          ${detail.note ? `<dt>跟进备注</dt><dd>${esc(detail.note)}</dd>` : ""}
        </dl>
        ${arr(detail.statusHistory).length ? `<p class="sa-muted sa-small" style="margin-top:12px">状态记录：${detail.statusHistory
          .map((h) => `${esc(dateText(h.at))} ${esc(LEAD_STATUS[h.status] || h.status)}${h.by ? `（${esc(h.by)}）` : ""}`).join(" · ")}</p>` : ""}
        <form data-form="lead-status" data-id="${esc(detail.id)}" style="margin-top:16px">
          <div class="sa-form-grid">
            <label class="sa-field">跟进状态<select name="status">
              ${Object.entries(LEAD_STATUS).map(([v, l]) =>
                `<option value="${v}" ${v === (detail.status || "new") ? "selected" : ""}>${l}</option>`).join("")}
            </select></label>
            <label class="sa-field">跟进备注<input name="note" value="${esc(detail.note || "")}" placeholder="如：已电话沟通，等客户发规格"></label>
          </div>
          <button type="submit" class="btn btn-primary">保存跟进状态</button>
        </form></div>` : ""}
    </section>`;
  }

  /* ---------------- AI 助手 / 审批 ---------------- */
  function proposalCard(p) {
    const pending = p.state === "pending";
    const approval = arr(data.approvals).find((a) => a.id === p.id);
    const stale = pending && approval?.stale;
    const changed = pending && (arr(p.diff).length
      || (p.content && JSON.stringify(p.content) !== JSON.stringify(data.draft)));
    const diffHtml = arr(p.diff).length ? `<div class="sa-diff">${p.diff.map((d) => `
      <div class="sa-diff-row"><strong>${esc(d.label)}</strong>
      ${d.before ? `<span class="sa-diff-before">${esc(d.before)}</span>` : ""}
      ${d.after ? `<span class="sa-diff-after">${esc(d.after)}</span>` : ""}</div>`).join("")}</div>` : "";
    const importHtml = pending && p.kind === "import" && arr(p.importItems).length ? `
      <form data-form="import-items" data-id="${esc(p.id)}">
      <div class="sa-table-wrap"><table class="sa-table sa-import-table"><thead><tr>
        <th>类型</th><th>名称</th><th>介绍</th><th>规格（每行 名称：值）</th><th>图片</th><th></th></tr></thead>
        <tbody>${p.importItems.map((item, i) => `<tr data-import-row>
          <td><select class="sa-i-type">
            <option value="product" ${item.type === "product" ? "selected" : ""}>产品</option>
            <option value="article" ${item.type === "article" ? "selected" : ""}>文章</option>
            <option value="page" ${item.type === "page" ? "selected" : ""}>页面</option></select></td>
          <td><input class="sa-i-name" value="${esc(item.name)}"></td>
          <td><textarea class="sa-i-desc" rows="2">${esc(item.description)}</textarea></td>
          <td><textarea class="sa-i-specs" rows="2">${esc(arr(item.specs).map((x) => `${x.label}：${x.value}`).join("\n"))}</textarea></td>
          <td><select class="sa-i-image"><option value="">无图片</option>
            ${data.assets.map((a) => `<option value="${esc(a.id)}" ${a.id === item.imageAssetId ? "selected" : ""}>${esc(a.originalName || a.fileName)}${a.kind === "virtual" ? "（虚拟图）" : ""}</option>`).join("")}</select>
            ${item.imageKind === "virtual" ? '<div class="sa-small">虚拟产品仅供浏览</div>' : ""}</td>
          <td><button type="button" class="sa-link-btn danger" data-action="import-row-remove">移除</button></td>
        </tr>`).join("")}</tbody></table></div>
      <button type="submit" class="btn btn-ghost btn-small">保存预览表修改</button>
      </form>` : "";
    return `<section class="sa-product">
      <p><strong>${esc(p.summary || "助手提案")}</strong>
        ${pill(PROPOSAL_STATE[p.state] || p.state, pending ? "warn" : p.state === "confirmed" ? "ok" : "")}
        ${p.kind ? pill({ nl: "指令修改", import: "批量导入", batch: "批量操作" }[p.kind] || p.kind) : ""}
        ${stale ? pill(`已过期：${approval.staleReason || "草稿已变更"}`, "warn") : ""}
        ${p.undoneAt ? pill("已撤销") : ""}</p>
      <p class="sa-muted sa-small" style="margin:6px 0">指令：${esc(p.instruction)} · ${esc(dateText(p.createdAt))}
        · 来源：${esc(String(p.source || "").includes("model") ? "模型拟定" : "安全整理")}
        ${p.createdBy ? ` · 提出人：${esc(p.createdBy)}` : ""}
        ${p.decidedAt ? ` · 处理：${esc(dateText(p.decidedAt))}${p.decidedBy ? `（${esc(p.decidedBy)}）` : ""}` : ""}</p>
      ${arr(p.needsMaterial).length ? `<p class="sa-small">待补充/注意：${p.needsMaterial.map(esc).join("；")}</p>` : ""}
      ${diffHtml}${importHtml}
      ${pending ? `<p class="sa-muted sa-small" style="margin:8px 0">${stale
        ? "该提案已过期：确认会覆盖之后的修改，已被拦截。请拒绝后让助手重新拟定。"
        : changed
        ? "确认后仅写入草稿，不会直接发布；仍需生成预览、确认并通过发布门禁。确认后可撤销。"
        : "本提案不改变草稿内容（材料不足时助手不会编造）。"}</p>
      <div class="sa-row">
        <button type="button" class="btn btn-primary btn-small" data-action="proposal-confirm" data-id="${esc(p.id)}" ${stale ? "disabled" : ""}>确认写入草稿</button>
        <button type="button" class="btn btn-ghost btn-small" data-action="proposal-reject" data-id="${esc(p.id)}">拒绝并丢弃</button>
      </div>` : ""}
      ${p.state === "confirmed" && !p.undoneAt ? `<div class="sa-row">
        <button type="button" class="btn btn-ghost btn-small" data-action="proposal-undo" data-id="${esc(p.id)}">撤销本次写入</button>
      </div>` : ""}
    </section>`;
  }

  function viewAgent() {
    const status = obj(data.agentStatus);
    const tasks = arr(data.agentTasks);
    return `${pageHead("AI 助手", "全部交给助手：说一句话改站、批量导入产品图片和资料、批量操作。助手只用您给的资料拟定提案并预览差异，不编造价格、认证和数字；确认后才写入草稿，发布仍走发布流程。")}
    ${status.enabled === false ? `<section class="sa-card"><strong>AI 助手已被所有者关闭。</strong>
      <span class="sa-muted">在「Agent 配置」中重新启用后才能拟定/确认提案；拒绝提案与直接编辑内容不受影响。</span></section>` : ""}
    ${status.autoDraft ? `<section class="sa-card"><span class="sa-muted">主动拟稿尚未接通后台定时任务：助手不会自行生成提案，仍需您在下方发起。</span></section>` : ""}
    <section class="sa-card"><h2>说一句话改站</h2>
      <p class="sa-muted sa-small" style="margin-bottom:12px">例如：「把首页标题改成：专注精密连接件」「新增产品：折叠椅，航空铝架，承重150kg」「写一篇文章：新产线投产，……」「换成工业专业风格」「新增横幅：春季新品｜全线上市」。</p>
      <form data-form="agent">
        <label class="sa-field">给助手的指令<textarea name="instruction" rows="3" required placeholder="请描述想怎么改…"></textarea></label>
        <button type="submit" class="btn btn-primary">让助手拟定提案</button>
      </form>
    </section>
    <section class="sa-card"><h2>批量导入产品 / 文章</h2>
      <p class="sa-muted sa-small" style="margin-bottom:12px">一次选很多图片 + 资料文件（txt / md / csv / docx），或直接粘贴文本。助手会自动分拣成产品和文章、把图片配到对应产品、填好介绍和规格，先出可编辑预览表，您确认后才写入草稿。虚拟图片会标注「虚拟产品仅供浏览」。</p>
      <form data-form="agent-import">
        <div class="sa-form-grid">
          <label class="sa-field">图片文件（可多选）<input type="file" name="images" accept="image/png,image/jpeg,image/webp" multiple></label>
          <label class="sa-field">图片类型<select name="imageKind">
            <option value="real">真实照片</option><option value="virtual">AI 生成（虚拟图，带标注）</option></select></label>
          <label class="sa-field">资料文件（可多选）<input type="file" name="docs" accept=".txt,.md,.markdown,.csv,.docx" multiple></label>
          <label class="sa-field">补充说明（可选）<input name="instruction" placeholder="如：这些都是户外产品，文章单独成栏目"></label>
        </div>
        <label class="sa-field">或粘贴资料文本<span class="hint">每个产品一段，用 --- 分隔；可写「产品名称：…」「介绍：…」「材质：…」</span>
          <textarea name="text" rows="5" placeholder="产品名称：折叠露营椅&#10;介绍：航空铝架，收纳体积小&#10;承重：150kg&#10;---&#10;产品名称：铝合金蛋卷桌&#10;介绍：阳极氧化铝面，免工具安装"></textarea></label>
        <button type="submit" class="btn btn-primary">导入并生成预览</button>
      </form>
    </section>
    <section class="sa-card"><h2>批量操作</h2>
      <form data-form="agent-batch">
        <label class="sa-field">选择批量操作<select name="preset">
          <option value="hide-banners">隐藏全部横幅</option>
          <option value="show-banners">显示全部横幅</option>
          <option value="hide-links">隐藏全部友情链接</option>
          <option value="show-links">显示全部友情链接</option>
          <option value="publish-articles">全部草稿文章设为待发布</option>
          <option value="delete-draft-articles">删除全部草稿文章</option>
        </select></label>
        <button type="submit" class="btn btn-ghost">生成批量操作预览</button>
      </form>
    </section>
    <section class="sa-card"><h2>助手提案（${data.proposals.length}）</h2>
      ${data.proposals.length ? data.proposals.map(proposalCard).join("")
        : empty("暂无助手提案", "在上方输入指令或批量导入，助手会拟定一份可确认、可拒绝、可撤销的修改提案。")}
    </section>
    <section class="sa-card"><h2>助手任务历史（最近 ${tasks.length} 条）</h2>
      ${tasks.length ? `<div class="sa-table-wrap"><table class="sa-table"><thead><tr>
        <th>任务</th><th>类型</th><th>状态</th><th>提出时间</th><th>处理</th></tr></thead>
        <tbody>${tasks.map((task) => `<tr><td><strong>${esc(task.summary || "助手任务")}</strong>
          <div class="sa-muted sa-small">${esc(task.instruction || "")}</div></td>
          <td>${esc({ nl: "指令修改", import: "批量导入", batch: "批量操作" }[task.kind] || task.kind || "")}</td>
          <td>${pill(PROPOSAL_STATE[task.state] || task.state, task.state === "pending" ? "warn" : task.state === "confirmed" ? "ok" : "")}${task.undoneAt ? pill("已撤销") : ""}</td>
          <td>${esc(dateText(task.createdAt))}</td>
          <td>${esc(dateText(task.decidedAt))}${task.decidedBy ? `（${esc(task.decidedBy)}）` : ""}</td></tr>`).join("")}
        </tbody></table></div>
        <p class="sa-muted sa-small">任务历史自本功能上线起记录（上限 200 条）；更早的提案仅能回填现存的最近 50 份。</p>`
      : empty("暂无任务历史", "助手拟定提案后，每次任务与处理结果都会记录在这里。")}
    </section>`;
  }

  function viewApprovals() {
    const pending = data.proposals.filter((p) => p.state === "pending");
    const decided = data.proposals.filter((p) => p.state !== "pending");
    const { slice, pager } = paginate("approvals", decided, 10);
    const staleCount = obj(data.approvalsMeta).stale || 0;
    return `${pageHead("审批管理", "所有需要您拍板的事项集中在这里。目前审批对象是 AI 助手提案（单阶段人工确认，多级审批未接通）：确认只写入草稿，发布永远需要您走完发布流程。不支持批量确认——确认一份后草稿版本变化，其余需逐份核对。")}
    <section class="sa-card"><h2>待审批（${pending.length}）</h2>
      ${staleCount ? `<div class="sa-row" style="margin-bottom:12px"><span class="sa-muted sa-small">${esc(staleCount)} 条提案已过期（草稿/CMS 已变更，确认会被拦截）</span>
        <button type="button" class="btn btn-ghost btn-small" data-action="bulk-reject-stale">批量拒绝过期提案</button></div>` : ""}
      ${pending.length ? pending.map(proposalCard).join("")
        : empty("没有待审批事项", "AI 助手的新提案会出现在这里等您确认。")}
    </section>
    <section class="sa-card"><h2>已处理（${decided.length}）</h2>
      ${decided.length ? `<div class="sa-table-wrap"><table class="sa-table"><thead><tr>
        <th>提案</th><th>结果</th><th>提出时间</th><th>处理时间</th><th>处理人</th></tr></thead>
        <tbody>${slice.map((p) => `<tr><td><strong>${esc(p.summary || "助手提案")}</strong>
          <div class="sa-muted sa-small">${esc(p.instruction || "")}</div></td>
          <td>${pill(PROPOSAL_STATE[p.state] || p.state, p.state === "confirmed" ? "ok" : "")}</td>
          <td>${esc(dateText(p.createdAt))}</td><td>${esc(dateText(p.decidedAt))}</td><td>${esc(p.decidedBy || "—")}</td></tr>`).join("")}
        </tbody></table></div>${pager}`
      : empty("暂无已处理记录", "确认或拒绝过的提案会留档在这里。")}
    </section>`;
  }

  /* ---------------- AI 统计 ---------------- */
  function viewStats() {
    const s = data.stats;
    const leads = obj(s.leads), proposals = obj(s.proposals), gen = obj(s.generation);
    const assets = obj(s.assets), articles = obj(s.articles);
    const leadTotal = leads.total ?? data.leads.length;
    const meter = (label, value, total) => `<div class="sa-meter-row"><span>${esc(label)}</span>
      <span class="sa-bar"><i style="width:${total ? Math.round((value / total) * 100) : 0}%"></i></span>
      <span>${esc(value)}</span></div>`;
    return `${pageHead("AI 统计", "只统计后台里真实发生过的事情：询盘、提案、生成与内容数量。访问量未接入统计，不会显示估算数字。")}
    <div class="sa-stats">
      <div class="sa-stat"><b>${esc(leadTotal)}</b><span>询盘总数${leads.lastInquiryAt ? ` · 最近 ${esc(dateText(leads.lastInquiryAt))}` : ""}</span></div>
      <div class="sa-stat"><b>${esc(proposals.total ?? data.proposals.length)}</b><span>助手提案 · 待确认 ${esc(proposals.pending ?? pendingCount())}</span></div>
      <div class="sa-stat"><b>${esc(gen.total ?? 0)}</b><span>累计生成次数${gen.thisMonth !== undefined ? ` · 本月 ${esc(gen.thisMonth)}` : ""}</span></div>
      <div class="sa-stat"><b>${esc(articles.total ?? collection("articles").length)}</b><span>文章 · 已设为发布 ${esc(articles.published ?? collection("articles").filter((a) => a.status === "published").length)}</span></div>
      <div class="sa-stat"><b>未接入</b><span>访问量统计尚未接入，无数据可显示</span></div>
    </div>
    <div class="sa-grid">
      <section class="sa-card"><h2>询盘跟进分布</h2>
        ${leadTotal ? Object.entries(LEAD_STATUS).map(([k, label]) =>
          meter(label, leads[k] ?? data.leads.filter((l) => (l.status || "new") === k).length, leadTotal)).join("")
        : empty("暂无询盘数据", "收到第一条询盘后，这里会显示跟进分布。")}
      </section>
      <section class="sa-card"><h2>助手提案结果</h2>
        ${(proposals.total ?? data.proposals.length) ? [
          meter("待确认", proposals.pending ?? pendingCount(), proposals.total ?? data.proposals.length),
          meter("已确认", proposals.confirmed ?? data.proposals.filter((p) => p.state === "confirmed").length, proposals.total ?? data.proposals.length),
          meter("已拒绝", proposals.rejected ?? data.proposals.filter((p) => p.state === "rejected").length, proposals.total ?? data.proposals.length),
        ].join("") : empty("暂无提案数据", "让 AI 助手拟定第一份提案后，这里会显示结果分布。")}
      </section>
    </div>
    <section class="sa-card"><h2>内容与生成明细</h2>
      <div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>项目</th><th>数量</th><th>说明</th></tr></thead><tbody>
        <tr><td>栏目</td><td>${esc(obj(s.columns).total ?? collection("columns").length)}</td><td class="sa-muted">显示中 ${esc(obj(s.columns).visible ?? collection("columns").filter((c) => c.visible).length)}</td></tr>
        <tr><td>标签</td><td>${esc(obj(s.tags).total ?? collection("tags").length)}</td><td class="sa-muted">文章分类标签</td></tr>
        <tr><td>友情链接</td><td>${esc(obj(s.links).total ?? collection("links").length)}</td><td class="sa-muted">显示中 ${esc(obj(s.links).visible ?? collection("links").filter((l) => l.visible).length)}</td></tr>
        <tr><td>横幅广告</td><td>${esc(obj(s.banners).total ?? collection("banners").length)}</td><td class="sa-muted">显示中 ${esc(obj(s.banners).visible ?? collection("banners").filter((b) => b.visible).length)}</td></tr>
        <tr><td>媒体图片</td><td>${esc(assets.total ?? data.assets.length)}</td><td class="sa-muted">真实照片 ${esc(assets.real ?? data.assets.filter((a) => a.kind !== "virtual").length)} · 虚拟图片 ${esc(assets.virtual ?? data.assets.filter((a) => a.kind === "virtual").length)}</td></tr>
        <tr><td>最近生成</td><td colspan="2">${esc(dateText(gen.lastGeneratedAt || data.site.generatedAt))}</td></tr>
        ${gen.orgLimitPerMonth !== null && gen.orgLimitPerMonth !== undefined
          ? `<tr><td>本月生成额度</td><td colspan="2">已用 ${esc(gen.orgUsedThisMonth ?? 0)} / ${esc(gen.orgLimitPerMonth)} 次（组织共享）· 剩余 ${esc(gen.orgRemainingThisMonth ?? "—")} 次</td></tr>` : ""}
        <tr><td>资料完整度</td><td colspan="2">${esc(s.completenessPercent ?? data.completeness.percent ?? 0)}%</td></tr>
      </tbody></table></div>
    </section>`;
  }

  /* ---------------- Agent 配置 / 系统配置 ---------------- */
  function viewAgentConfig() {
    const cfg = cms().agentConfig || {};
    return `${pageHead("Agent 配置", "决定 AI 助手的工作方式。无论怎么配置，助手都只能拟定提案：写入草稿要您确认，发布要走完发布流程，这一条不能关闭。")}
    <section class="sa-card"><h2>助手行为</h2>
      <form data-form="agent-config">
        <label class="sa-check"><input type="checkbox" name="enabled" ${cfg.enabled ? "checked" : ""}>启用 AI 助手</label>
        <label class="sa-check"><input type="checkbox" name="autoDraft" ${cfg.autoDraft ? "checked" : ""}>允许助手主动整理草稿提案（仍需您确认）</label>
        <p class="sa-muted sa-small">主动拟稿尚未接通后台定时任务：开启后助手也不会自行生成提案，仍需您在「AI 助手」页发起。关闭「启用 AI 助手」后，新的提案拟定与确认会被拦截（拒绝与直接编辑不受影响）。禁止话题为短语拦截，不是语义级保证。</p>
        <label class="sa-check"><input type="checkbox" checked disabled>所有提案必须经您确认（固定开启，不可关闭）</label>
        <div class="sa-form-grid" style="margin-top:14px">
          <label class="sa-field">文案语气<span class="hint">如：专业稳重、亲切简洁</span><input name="tone" value="${esc(cfg.tone)}"></label>
          <label class="sa-field">禁止话题<span class="hint">多个用逗号分隔，如：价格承诺，认证资质</span>
            <input name="forbiddenTopics" value="${esc(arr(cfg.forbiddenTopics).join("，"))}"></label>
          <label class="sa-field wide">给助手的长期指令<textarea name="instructions" rows="4"
            placeholder="如：介绍产品时先讲应用场景，不要出现未经证实的数据。">${esc(cfg.instructions)}</textarea></label>
        </div>
        <button type="submit" class="btn btn-primary">保存 Agent 配置</button>
      </form>
    </section>`;
  }

  function viewSettings() {
    const site = data.site;
    const settings = cms().settings || {};
    const cv = settings.contactVisibility || {};
    const canManage = data.permissions ? data.permissions.canManageSettings : true;
    return `${pageHead("系统配置", "搜索引擎信息、页脚与联系方式的对外显示。保存只改草稿，整站重新发布后对外生效。")}
    <section class="sa-card"><h2>站点信息</h2>
      <dl class="sa-kv">
        <dt>站点名称</dt><dd>${esc(site.name || "")}</dd>
        <dt>站点地址</dt><dd>/sites/${esc(site.slug || slug)}/</dd>
        <dt>后台地址</dt><dd>${esc(site.adminUrl || `/sites/${slug}/admin`)}</dd>
        <dt>语言</dt><dd>${site.bilingual ? (site.language === "en" ? "English + 中文双语" : "中英双语") : site.language === "en" ? "English" : "中文"}</dd>
        <dt>当前风格</dt><dd>${esc(PRESETS.find((p) => p.value === (site.stylePreset || site.style))?.title || site.style || "—")}</dd>
        <dt>发布状态</dt><dd>${site.publish ? `已发布 · ${esc(dateText(site.publish.publishedAt))}` : "尚未发布"}</dd>
        <dt>草稿版本</dt><dd>${esc(data.draftRevision ?? "—")}${data.draftUpdatedAt ? ` · ${esc(dateText(data.draftUpdatedAt))}${data.draftUpdatedBy ? `（${esc(data.draftUpdatedBy)}）` : ""}` : ""}</dd>
      </dl>
    </section>
    <section class="sa-card"><h2>SEO 与页脚</h2>
      ${canManage ? "" : '<p class="sa-muted sa-small" style="margin-bottom:12px">您是组织成员，系统配置仅所有者可修改；以下为只读查看。</p>'}
      <form data-form="settings">
        <div class="sa-form-grid">
          <label class="sa-field">SEO 标题<input name="seoTitle" ${canManage ? "" : "disabled"} value="${esc(settings.seoTitle)}" placeholder="留空则用公司名称"></label>
          <label class="sa-field">SEO 关键词<span class="hint">多个用逗号分隔</span><input name="seoKeywords" ${canManage ? "" : "disabled"} value="${esc(settings.seoKeywords)}"></label>
          <label class="sa-field wide">SEO 描述<textarea name="seoDescription" rows="2" ${canManage ? "" : "disabled"}>${esc(settings.seoDescription)}</textarea></label>
          <label class="sa-field wide">页脚文字<textarea name="footerText" rows="2" ${canManage ? "" : "disabled"}>${esc(settings.footerText)}</textarea></label>
          <label class="sa-field">备案号（ICP）<input name="icp" ${canManage ? "" : "disabled"} value="${esc(settings.icp)}" placeholder="如：苏ICP备xxxxxxxx号"></label>
          <label class="sa-field">站点图标（favicon）<select name="faviconAssetId" ${canManage ? "" : "disabled"}>${assetOptions(settings.faviconAssetId)}</select></label>
        </div>
        <h3 style="margin:8px 0 4px">联系方式对外显示</h3>
        <label class="sa-check"><input type="checkbox" name="showEmail" ${cv.email !== false ? "checked" : ""} ${canManage ? "" : "disabled"}>显示联系邮箱</label>
        <label class="sa-check"><input type="checkbox" name="showPhone" ${cv.phone !== false ? "checked" : ""} ${canManage ? "" : "disabled"}>显示联系电话</label>
        <label class="sa-check"><input type="checkbox" name="showAddress" ${cv.address !== false ? "checked" : ""} ${canManage ? "" : "disabled"}>显示公司地址</label>
        ${canManage ? '<button type="submit" class="btn btn-primary" style="margin-top:14px">保存系统配置</button>' : ""}
      </form>
    </section>`;
  }

  /* ---------------- 日志审计 ---------------- */
  function viewAudit() {
    const q = state.auditQuery.trim().toLowerCase();
    const items = data.audit.filter((e) => !q
      || [e.actor, e.action, e.source, ...arr(e.fields)].some((v) => String(v || "").toLowerCase().includes(q)));
    const { slice, pager } = paginate("audit", items, 15);
    return `${pageHead("日志审计", "谁在什么时候改了什么，逐条留档。日志只记录不修改，方便追溯。")}
    <section class="sa-card">
      <div class="sa-toolbar"><h2 style="font-size:19px">操作日志（${data.audit.length}）</h2><span class="grow"></span>
        <input class="sa-search" type="search" placeholder="搜索操作人、操作或字段" value="${esc(state.auditQuery)}" data-input="audit-query" aria-label="搜索日志">
      </div>
      ${items.length ? `<div class="sa-table-wrap"><table class="sa-table"><thead><tr>
        <th>时间</th><th>操作人</th><th>操作</th><th>变更字段</th><th>来源</th></tr></thead>
        <tbody>${slice.map((e) => `<tr><td>${esc(dateText(e.at))}</td><td>${esc(e.actor)}</td>
          <td><code class="sa-code">${esc(e.action)}</code></td>
          <td class="sa-muted sa-small">${esc(arr(e.fields).join(", ") || "—")}</td><td>${esc(e.source)}</td></tr>`).join("")}
        </tbody></table></div>${pager}`
      : empty(data.audit.length ? "没有符合条件的日志" : "暂无操作日志",
          data.audit.length ? "换个关键词试试。" : "保存草稿、发布、审批等操作会记录在这里。")}
    </section>`;
  }

  /* ---------------- 数据模型 / 数据字典（真实字段说明） ---------------- */
  const SCHEMA = [
    ["页面内容（草稿）", "内容管理 · 页面编辑", [
      ["companyName", "文本 ≤200", "公司名称", "必填"],
      ["brandLogoText", "文本 ≤80", "品牌标识文字", "建议"],
      ["pages.home.heroTitle / heroIntro", "文本 ≤200 / ≤2000", "首页主标题与介绍", ""],
      ["pages.about.intro", "文本 ≤4000", "关于我们介绍", ""],
      ["sellingPoints[]", "文本数组 ≤10 条", "卖点，每行一条", "建议 3–5 条"],
      ["audience", "文本 ≤1000", "目标客户说明", "建议"],
      ["contact.email / phone / address", "文本", "联系邮箱、电话、地址", "邮箱或电话必填"],
      ["forbiddenContent", "文本 ≤2000", "禁止出现的内容，无禁忌填「无」", "建议"],
    ]],
    ["产品 products[]", "内容管理 · 产品", [
      ["name / description", "文本 ≤200 / ≤2000", "产品名称与介绍", "名称或介绍必填"],
      ["specs[] {label, value}", "键值数组 ≤20", "规格参数", ""],
      ["imageAssetId", "媒体引用", "产品图片（媒体库）", ""],
      ["imageKind", "枚举 real / virtual", "真实照片或虚拟图片（带标注）", ""],
      ["imageAlt", "文本 ≤200", "图片说明（alt）", ""],
    ]],
    ["文章 articles[]（上限 200）", "内容管理 · 文章", [
      ["title / slug", "文本 ≤200 / 标识", "标题与地址标识", "标题必填"],
      ["columnId", "栏目引用", "所属栏目", ""],
      ["tags[]", "文本数组 ≤20", "标签", ""],
      ["summary / body", "文本 ≤1000 / ≤50000", "摘要与正文", ""],
      ["coverAssetId", "媒体引用", "封面图片", ""],
      ["status", "枚举 draft / published", "草稿不对外，发布随整站上线", ""],
    ]],
    ["栏目 columns[]（上限 50）", "栏目管理", [
      ["name / slug", "文本 ≤120 / 标识", "栏目名称与地址标识", "名称必填"],
      ["sort / visible", "整数 / 布尔", "排序（越小越靠前）与是否显示", ""],
    ]],
    ["标签 tags[]（上限 200）", "标签管理", [
      ["name", "文本 ≤60", "标签名称，与文章标签同名关联", "必填"],
    ]],
    ["友情链接 links[]（上限 100）", "友情链接", [
      ["name / url", "文本 ≤120 / ≤500", "链接名称与地址", "必填"],
      ["sort / visible", "整数 / 布尔", "排序与是否显示", ""],
    ]],
    ["横幅 banners[]（上限 20）", "广告管理", [
      ["title / subtitle", "文本 ≤200 / ≤500", "横幅标题与副标题", "标题必填"],
      ["assetId / linkUrl", "媒体引用 / 文本 ≤500", "横幅图片与跳转链接", ""],
      ["sort / visible", "整数 / 布尔", "排序与是否显示", ""],
    ]],
    ["系统设置 settings", "系统配置", [
      ["seoTitle / seoDescription / seoKeywords", "文本", "搜索引擎标题、描述与关键词", ""],
      ["footerText / icp", "文本 ≤1000 / ≤100", "页脚文字与备案号", ""],
      ["faviconAssetId", "媒体引用", "站点图标", ""],
      ["contactVisibility {email, phone, address}", "布尔", "联系方式是否对外显示", ""],
    ]],
    ["Agent 配置 agentConfig", "Agent 配置", [
      ["enabled / autoDraft", "布尔", "是否启用助手、是否主动拟稿", ""],
      ["tone / instructions", "文本 ≤100 / ≤2000", "文案语气与长期指令", ""],
      ["forbiddenTopics[]", "文本数组 ≤20", "禁止话题", ""],
      ["requireApproval", "布尔（固定 true）", "提案必须经您确认，不可关闭", "固定"],
    ]],
    ["询盘 leads[]", "询盘管理（访客提交）", [
      ["company / contactPerson / email", "文本", "公司、联系人与邮箱", "邮箱必填"],
      ["countryRegion / productLine / message", "文本", "地区、意向产品与留言", "留言必填"],
      ["status / note / statusHistory[]", "枚举 + 文本 + 记录", "跟进状态、备注与状态历史", ""],
    ]],
    ["媒体 assets[]", "媒体库", [
      ["fileName / originalName / size", "文件信息", "文件名与大小（≤2MB，PNG/JPG/WebP）", ""],
      ["kind / visibility", "枚举 real|virtual / public|internal", "真实或虚拟、公开或内部", ""],
      ["provenance {source, license, sourceUrl, rightsConfirmed}", "来源记录", "图片来源与使用权确认，网络图必填", "网络图必填"],
    ]],
  ];

  function viewModel() {
    return `${pageHead("数据模型", "本站后台真实使用的数据结构说明：每个集合有哪些字段、什么类型、哪里维护。这里是只读说明，改数据请去对应管理页。")}
    ${SCHEMA.map(([title, where, fields]) => `<section class="sa-card">
      <div class="sa-product-head"><h2>${esc(title)}</h2>${pill(where)}</div>
      <div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>字段</th><th>类型</th><th>说明</th><th>要求</th></tr></thead>
      <tbody>${fields.map(([f, t, d, req]) => `<tr><td><code class="sa-code">${esc(f)}</code></td>
        <td>${esc(t)}</td><td>${esc(d)}</td><td>${req ? pill(req, req === "必填" || req === "固定" ? "warn" : "") : "—"}</td></tr>`).join("")}
      </tbody></table></div></section>`).join("")}`;
  }

  function viewDict() {
    const groups = [
      ["询盘跟进状态 leads.status", Object.entries(LEAD_STATUS).map(([k, v]) => [k, v, {
        new: "访客刚提交，尚未查看", read: "已查看，待回复", replied: "已联系客户", archived: "处理完毕，归档留存",
      }[k]])],
      ["文章状态 articles.status", [
        ["draft", "草稿", "只在后台可见，不随站点对外"],
        ["published", "发布", "整站重新生成并发布后对外可见"],
      ]],
      ["助手提案状态 proposals.state", Object.entries(PROPOSAL_STATE).map(([k, v]) => [k, v, {
        pending: "等您确认或拒绝", confirmed: "已写入草稿（未发布）", rejected: "已丢弃，不改变草稿",
      }[k]])],
      ["图片类型 kind / imageKind", [
        ["real", "真实照片", "实拍图片，可正常展示"],
        ["virtual", "虚拟图片", "AI 生成或示意图，必须标注「虚拟产品仅供浏览」"],
      ]],
      ["图片可见范围 assets.visibility", [
        ["public", "公开", "可用于对外站点"],
        ["internal", "内部", "只在后台，不对外"],
      ]],
      ["图片来源 provenance.source", [
        ["customer_upload", "自己上传", "自己拍摄或拥有的图片"],
        ["ai_generated", "AI 生成", "虚拟图片，须带标注"],
        ["licensed", "已获授权", "购买或获授权的素材，记录许可证"],
        ["public_web", "网络图片", "必须记录许可证、来源链接并确认使用权"],
      ]],
      ["风格预设 stylePreset", PRESETS.map((p) => [p.value, p.title, p.suits])],
      ["成员角色 role", [
        ["owner", "所有者", "全部权限：发布、系统配置、成员管理"],
        ["member", "成员", "编辑内容、生成与确认预览；不能发布与管理成员"],
      ]],
      ["资料完整度 severity", [
        ["required", "必填", "缺了会影响站点生成与可信度"],
        ["recommended", "建议补充", "补齐后网站更完整"],
      ]],
    ];
    return `${pageHead("数据字典", "后台里所有状态与枚举的统一说法，避免同一个状态有几种叫法。")}
    ${groups.map(([title, rows]) => `<section class="sa-card"><h2>${esc(title)}</h2>
      <div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>取值</th><th>显示名称</th><th>含义</th></tr></thead>
      <tbody>${rows.map(([k, v, d]) => `<tr><td><code class="sa-code">${esc(k)}</code></td>
        <td><strong>${esc(v)}</strong></td><td class="sa-muted">${esc(d)}</td></tr>`).join("")}</tbody></table></div>
    </section>`).join("")}`;
  }

  /* ---------------- 用户与权限 ---------------- */
  const ROLE_LABEL = { owner: "所有者", member: "成员" };
  function viewMembers() {
    const canManage = data.permissions ? data.permissions.canManageMembers : true;
    const me = data.currentUser || {};
    return `${pageHead("用户管理", "同组织的成员共用这个站点后台。邀请时为对方设置初始密码，请通过安全渠道告知本人，登录后尽快修改。")}
    ${canManage ? `<section class="sa-card"><h2>邀请成员</h2>
      <form data-form="member-invite"><div class="sa-form-grid">
        <label class="sa-field">成员邮箱<input name="email" type="email" required placeholder="name@company.com"></label>
        <label class="sa-field">初始密码<span class="hint">至少 8 位</span><input name="password" type="password" required minlength="8" autocomplete="new-password"></label>
      </div><button type="submit" class="btn btn-primary">创建成员账号</button></form>
    </section>` : `<section class="sa-card">${empty("仅所有者可邀请成员", "您是组织成员，可以编辑内容；邀请与移除成员请联系组织所有者。")}</section>`}
    <section class="sa-card"><h2>组织成员（${data.members.length}）</h2>
      ${data.members.length ? `<div class="sa-table-wrap"><table class="sa-table"><thead><tr>
        <th>邮箱</th><th>角色</th><th>加入时间</th><th style="text-align:right">操作</th></tr></thead>
        <tbody>${data.members.map((m) => `<tr><td><strong>${esc(m.email)}</strong>${m.id === me.id ? ` ${pill("您", "blue")}` : ""}</td>
          <td>${pill(ROLE_LABEL[m.role] || m.role, m.role === "owner" ? "blue" : "")}</td>
          <td>${esc(dateText(m.createdAt))}</td>
          <td class="ops">${canManage && m.role !== "owner" && m.id !== me.id
            ? `<button type="button" class="sa-link-btn danger" data-action="member-delete" data-id="${esc(m.id)}" data-email="${esc(m.email)}">移除成员</button>`
            : '<span class="sa-muted sa-small">—</span>'}</td></tr>`).join("")}
        </tbody></table></div>`
      : empty("暂无成员信息", "成员列表未能加载，请刷新页面重试。")}
    </section>`;
  }

  function viewPermissions() {
    const me = data.currentUser || {};
    const perms = data.permissions || {};
    const rows = [
      ["编辑页面、产品、文章等内容", true, true],
      ["上传与管理媒体图片", true, true],
      ["生成预览、确认预览", true, true],
      ["使用 AI 助手并确认提案", true, true],
      ["处理询盘跟进状态", true, true],
      ["发布到线上 / 回滚版本", true, false],
      ["修改系统配置（SEO、页脚）", true, false],
      ["邀请与移除成员", true, false],
    ];
    return `${pageHead("权限配置", "权限按角色划分，由服务端强制校验；这里展示的是真实生效的规则。")}
    <section class="sa-card"><h2>我的账号</h2>
      <dl class="sa-kv">
        <dt>邮箱</dt><dd>${esc(me.email || "—")}</dd>
        <dt>角色</dt><dd>${esc(ROLE_LABEL[me.role] || me.role || "—")}</dd>
        <dt>可发布</dt><dd>${perms.canPublish ? "是" : "否（仅所有者）"}</dd>
        <dt>可改系统配置</dt><dd>${perms.canManageSettings ? "是" : "否（仅所有者）"}</dd>
        <dt>可管理成员</dt><dd>${perms.canManageMembers ? "是" : "否（仅所有者）"}</dd>
      </dl>
    </section>
    <section class="sa-card"><h2>角色权限对照</h2>
      <div class="sa-table-wrap"><table class="sa-table"><thead><tr><th>能力</th><th>所有者</th><th>成员</th></tr></thead>
      <tbody>${rows.map(([label, owner, member]) => `<tr><td>${esc(label)}</td>
        <td>${owner ? pill("允许", "ok") : pill("不允许", "bad")}</td>
        <td>${member ? pill("允许", "ok") : pill("不允许", "bad")}</td></tr>`).join("")}
      </tbody></table></div>
      <p class="sa-muted sa-small" style="margin-top:12px">AI 助手不属于任何角色：它只能拟定提案，确认与发布永远由人完成。</p>
    </section>`;
  }

  const VIEWS = {
    dashboard: viewDashboard,
    content: viewContent,
    columns: () => collectionView("columns", true),
    tags: () => collectionView("tags", true),
    links: () => collectionView("links", true),
    banners: () => collectionView("banners", true),
    style: viewStyle,
    media: viewMedia,
    leads: viewLeads,
    agent: viewAgent,
    stats: viewStats,
    "agent-config": viewAgentConfig,
    settings: viewSettings,
    audit: viewAudit,
    approvals: viewApprovals,
    model: viewModel,
    dict: viewDict,
    members: viewMembers,
    permissions: viewPermissions,
  };

  /* ---------------- shell ---------------- */
  function render() {
    const site = data.site;
    const published = Boolean(site.publish);
    const unpublished = data.hasUnpublishedChanges || data.cmsHasUnpublishedChanges;
    document.title = `${site.name || slug} · 站点后台`;
    document.getElementById("sa-app").innerHTML = `
    <div class="sa-shell ${state.navOpen ? "nav-open" : ""}">
      <div class="sa-scrim" data-action="nav-close"></div>
      <aside class="sa-side">
        <div class="sa-brand">
          <div class="sa-brand-name">Site<span>Atlas</span></div>
          <div class="sa-brand-site">${esc(data.draft.companyName || site.name || slug)}</div>
          <div class="sa-brand-slug">/sites/${esc(site.slug || slug)}/admin</div>
        </div>
        <nav class="sa-nav" aria-label="站点后台导航">
          ${GROUPS.map((group) => `
          <div class="sa-group ${state.closedGroups.has(group.title) ? "closed" : ""}">
            <button type="button" class="sa-group-head" data-action="group-toggle" data-group="${esc(group.title)}"
              aria-expanded="${!state.closedGroups.has(group.title)}">${esc(group.title)}<span class="sa-chev">▾</span></button>
            <div class="sa-group-items">${group.items.map((item) => {
              const badge = item.badge ? item.badge() : 0;
              return `<button type="button" class="sa-nav-item ${state.view === item.view ? "active" : ""}"
                data-action="nav" data-view="${item.view}" ${state.view === item.view ? 'aria-current="page"' : ""}>
                ${icon(item.icon)}<span>${esc(item.label)}</span>${badge ? `<span class="sa-badge">${badge}</span>` : ""}</button>`;
            }).join("")}</div>
          </div>`).join("")}
        </nav>
        <div class="sa-side-foot">
          ${data.currentUser?.email ? `<div>${esc(data.currentUser.email)} · ${esc(ROLE_LABEL[data.currentUser.role] || "")}</div>` : ""}
          <a href="/console">返回控制台</a>
        </div>
      </aside>
      <div class="sa-main">
        <header class="sa-top">
          <button type="button" class="btn btn-ghost btn-small sa-menu-btn" data-action="nav-open" aria-label="打开菜单">菜单</button>
          <div class="sa-top-status"><span class="sa-dot ${published ? (unpublished ? "warn" : "ok") : ""}" aria-hidden="true"></span>
            ${published ? (unpublished ? "已上线 · 有待发布修改" : "已上线 · 与线上一致") : "未发布"}
            <span class="sa-top-meta">草稿 v${esc(data.draftRevision ?? "—")} · ${data.publishedRevision ? `已发布 v${esc(data.publishedRevision)}` : "尚未发布"}</span></div>
          <div class="sa-top-actions">
            <a class="btn btn-ghost btn-small" href="/console/preview/${encodeURIComponent(site.projectId)}/home" target="_blank" rel="noopener noreferrer">预览</a>
            ${published ? `<a class="btn btn-ghost btn-small" href="${esc(site.siteUrl)}" target="_blank" rel="noopener noreferrer">查看站点</a>` : ""}
          </div>
        </header>
        ${state.tabs.length > 1 ? `<div class="sa-tabs" role="tablist" aria-label="已打开的页面">
          ${state.tabs.map((view) => `<span class="sa-tab ${view === state.view ? "active" : ""}">
            <button type="button" class="sa-tab-x" style="color:inherit;font:inherit;padding:0" data-action="nav" data-view="${view}">${esc(VIEW_LABELS[view] || view)}</button>
            ${view !== "dashboard" ? `<button type="button" class="sa-tab-x" data-action="tab-close" data-view="${view}" aria-label="关闭${esc(VIEW_LABELS[view] || view)}">×</button>` : ""}
          </span>`).join("")}
        </div>` : ""}
        <main class="sa-view">${(VIEWS[state.view] || viewDashboard)()}</main>
      </div>
    </div>`;
  }

  function goto(view, tab) {
    collectDraft();
    if (tab) state.contentTab = tab;
    state.view = view;
    if (!state.tabs.includes(view)) state.tabs.push(view);
    state.navOpen = false;
    render();
    window.scrollTo({ top: 0 });
  }

  /* ---------------- actions ---------------- */
  const fileToBase64 = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

  async function handleAction(action, el) {
    const id = el.dataset.id;
    switch (action) {
      case "nav": goto(el.dataset.view, el.dataset.tab); return;
      case "nav-open": state.navOpen = true; render(); return;
      case "nav-close": state.navOpen = false; render(); return;
      case "group-toggle": {
        const g = el.dataset.group;
        state.closedGroups.has(g) ? state.closedGroups.delete(g) : state.closedGroups.add(g);
        render(); return;
      }
      case "tab-close": {
        const view = el.dataset.view;
        state.tabs = state.tabs.filter((v) => v !== view);
        if (state.view === view) state.view = state.tabs[state.tabs.length - 1] || "dashboard";
        render(); return;
      }
      case "page": state.pages[el.dataset.key] = Number(el.dataset.page); render(); return;
      case "content-tab": collectDraft(); state.contentTab = el.dataset.tab; render(); return;
      case "lead-filter": state.leadStatus = el.dataset.status; state.pages.leads = 1; render(); return;
      case "lead-detail": state.leadDetailId = state.leadDetailId === id ? "" : id; render(); return;
      case "media-kind": state.mediaKind = el.dataset.kind; state.pages.media = 1; render(); return;
      case "style-pick": state.styleChoice = el.dataset.value; render(); return;
      case "cms-new": state.editing = { collection: el.dataset.collection, id: null }; render(); return;
      case "cms-edit": state.editing = { collection: el.dataset.collection, id }; render(); return;
      case "cms-cancel": state.editing = null; render(); return;
      case "cms-bulk": {
        const name = el.dataset.collection;
        const ids = [...(state.selected[name] || [])];
        if (!ids.length) throw new Error("请先勾选要批量操作的记录");
        const choice = document.getElementById(`sa-bulk-action-${name}`)?.value || "delete";
        const [action, value] = choice.split(":");
        const fields = action === "status" ? { status: value }
          : action === "visible" ? { visible: value === "true" } : {};
        if (action === "delete" && !confirm(`批量删除所选 ${ids.length} 条${COLLECTIONS[name].singular}？删除只改草稿，可在最近操作中撤销。`)) return;
        await mutate(`${apiBase}/cms/${name}/bulk`,
          { method: "POST", body: { action, ids, fields } },
          "批量操作已执行（草稿），可在最近操作中撤销");
        state.selected[name] = new Set();
        render(); return;
      }
      case "cms-undo":
        if (!confirm("撤销该操作？草稿恢复到操作前状态（线上不受影响）。")) return;
        await mutate(`${apiBase}/cms/undo`, { method: "POST", body: { operationId: id } },
          "已撤销，草稿恢复"); return;
      case "release-due":
        await mutate(`${apiBase}/cms/articles/release-due`, { method: "POST", body: {} },
          "到期文章已设为待发布（草稿），仍需生成、确认并发布整站"); return;
      case "asset-bulk-delete": {
        const ids = [...state.selectedAssets];
        if (!confirm(`批量删除所选 ${ids.length} 张图片？正在使用的图片会整批拦截；文件删除不可恢复。`)) return;
        await mutate(`${apiBase}/assets/bulk-delete`, { method: "POST", body: { ids } },
          "所选图片已删除");
        state.selectedAssets = new Set();
        render(); return;
      }
      case "bulk-reject-stale":
        if (!confirm("批量拒绝全部过期提案？过期提案确认会被拦截，拒绝后可让助手重新拟定。")) return;
        await mutate(`${apiBase}/agent/proposals/bulk-reject`,
          { method: "POST", body: { staleOnly: true } }, "过期提案已批量拒绝"); return;

      case "save-draft": await saveDraft(); toast("草稿已保存，线上站点不受影响"); return;
      case "generate": {
        if (state.draftDirty || document.getElementById("sa-company-name")
          || document.querySelector(".sa-product[data-product-id]")) await saveDraft();
        const { job } = await api(`${apiBase}/generate`, { method: "POST", body: {} });
        await pollJob(job.id);
        data = normalize(await api(apiBase));
        render();
        flowStatus("预览已生成，请打开预览检查后确认");
        return;
      }
      case "confirm":
        await mutate(`${apiBase}/confirm`, { method: "POST", body: {} }, "预览已确认，可以发布");
        state.flowMessage = "预览已确认，可以发布"; render(); return;
      case "publish": {
        collectDraft();
        if (state.draftDirty && !confirm("草稿有未保存修改，未保存的内容不会发布。仍要发布已确认的版本吗？")) return;
        await mutate(`${apiBase}/publish`, { method: "POST", body: {} }, "已发布到线上");
        state.flowMessage = "已发布到线上"; render(); return;
      }
      case "rollback":
        if (!confirm("回滚到上一发布版本？当前线上内容会被上一版本替换。")) return;
        await mutate(`${apiBase}/rollback`, { method: "POST", body: {} }, "已回滚到上一版本"); return;

      case "product-add":
        collectDraft();
        data.draft.products.push({ id: `prod_${Date.now().toString(36)}`, name: "", description: "",
          specs: [], imageAssetId: "", imageKind: "", imageAlt: "" });
        state.draftDirty = true; render(); return;
      case "product-remove": {
        collectDraft();
        const product = data.draft.products.find((p) => p.id === id);
        if (!confirm(`删除产品「${product?.name || "未命名产品"}」？保存草稿并重新发布后，线上才会移除。`)) return;
        data.draft.products = data.draft.products.filter((p) => p.id !== id);
        state.draftDirty = true; render(); return;
      }
      case "product-upload": {
        const card = el.closest(".sa-product");
        const file = card.querySelector(".sa-p-file").files[0];
        if (!file) throw new Error("请先选择图片文件");
        const kind = card.querySelector(".sa-p-kind").value === "virtual" ? "virtual" : "real";
        await saveDraft(); // keep other edits before the image replace reloads state
        await mutate(`${apiBase}/products/${encodeURIComponent(id)}/image`, {
          method: "POST",
          body: { dataBase64: await fileToBase64(file), fileName: file.name, kind,
            alt: card.querySelector(".sa-p-alt").value.trim() },
        }, kind === "virtual" ? "虚拟图片已写入草稿（带标注）" : "真实照片已写入草稿，重新发布后虚拟标注消失");
        return;
      }
      case "proposal-confirm":
        await mutate(`${apiBase}/agent/proposals/${encodeURIComponent(id)}/confirm`,
          { method: "POST", body: {} }, "提案已写入草稿（未发布）"); return;
      case "proposal-undo":
        if (!confirm("撤销本次 AI 写入？草稿恢复到确认前状态（线上不受影响）。")) return;
        await mutate(`${apiBase}/agent/proposals/${encodeURIComponent(id)}/undo`,
          { method: "POST", body: {} }, "已撤销，草稿恢复"); return;
      case "import-row-remove":
        el.closest("[data-import-row]")?.remove(); return;
      case "proposal-reject":
        await mutate(`${apiBase}/agent/proposals/${encodeURIComponent(id)}/reject`,
          { method: "POST", body: {} }, "提案已拒绝并丢弃"); return;
      case "cms-delete": {
        const name = el.dataset.collection;
        const item = collection(name).find((i) => i.id === id);
        if (!confirm(`删除${COLLECTIONS[name].singular}「${item ? COLLECTIONS[name].nameOf(item) : ""}」？删除只改草稿，重新发布后对外生效。`)) return;
        if (state.editing?.id === id) state.editing = null;
        await mutate(`${apiBase}/cms/${name}/${encodeURIComponent(id)}`,
          { method: "DELETE" }, `${COLLECTIONS[name].singular}已删除（草稿）`);
        return;
      }
      case "asset-delete": {
        const asset = assetById(id);
        if (!confirm(`删除图片「${asset?.originalName || asset?.fileName || ""}」？正在线上站点或草稿内容中使用的图片会被服务端拦截。`)) return;
        await mutate(`${apiBase}/assets/${encodeURIComponent(id)}`, { method: "DELETE" }, "图片已删除");
        return;
      }
      case "style-apply": {
        const choice = state.styleChoice || data.site.stylePreset || data.site.style;
        await mutate(`${apiBase}/style`, { method: "PUT", body: { stylePreset: choice } },
          "风格已应用到草稿，请重新生成预览、确认并发布");
        state.styleChoice = "";
        render(); return;
      }
      case "member-delete":
        if (!confirm(`移除成员「${el.dataset.email}」？对方将立即无法登录本组织后台。`)) return;
        await api(`/api/org/members/${encodeURIComponent(id)}`, { method: "DELETE" });
        data = normalize(await api(apiBase));
        render(); toast("成员已移除"); return;
      default: return;
    }
  }

  async function handleForm(form) {
    const kind = form.dataset.form;
    const fd = new FormData(form);
    if (kind === "cms") {
      const name = form.dataset.collection;
      const body = COLLECTIONS[name].collect(fd);
      const id = form.dataset.id;
      state.editing = null;
      await mutate(id ? `${apiBase}/cms/${name}/${encodeURIComponent(id)}` : `${apiBase}/cms/${name}`,
        { method: id ? "PUT" : "POST", body },
        id ? `${COLLECTIONS[name].singular}已保存（草稿）` : `${COLLECTIONS[name].singular}已创建（草稿）`);
    } else if (kind === "agent") {
      const instruction = String(fd.get("instruction") || "").trim();
      if (!instruction) throw new Error("请填写给助手的指令");
      await mutate(`${apiBase}/agent`, { method: "POST", body: { instruction } },
        "助手提案已生成，请确认或拒绝");
    } else if (kind === "agent-import") {
      const files = [];
      const imageKind = String(fd.get("imageKind") || "real");
      for (const file of form.querySelector('[name="images"]').files) {
        files.push({ fileName: file.name, kind: "image", imageKind, dataBase64: await fileToBase64(file) });
      }
      for (const file of form.querySelector('[name="docs"]').files) {
        files.push({ fileName: file.name, kind: "text", dataBase64: await fileToBase64(file) });
      }
      await mutate(`${apiBase}/agent/import`, { method: "POST", body: {
        files, text: String(fd.get("text") || ""),
        instruction: String(fd.get("instruction") || "").trim(),
      } }, "导入预览已生成，请检查预览表后确认");
    } else if (kind === "agent-batch") {
      await mutate(`${apiBase}/agent/batch`, { method: "POST", body: { preset: fd.get("preset") } },
        "批量操作预览已生成，请确认或拒绝");
    } else if (kind === "import-items") {
      const items = [...form.querySelectorAll("[data-import-row]")].map((row) => ({
        type: row.querySelector(".sa-i-type").value,
        name: row.querySelector(".sa-i-name").value.trim(),
        description: row.querySelector(".sa-i-desc").value.trim(),
        specs: row.querySelector(".sa-i-specs").value,
        imageAssetId: row.querySelector(".sa-i-image").value,
      })).filter((item) => item.name);
      await mutate(`${apiBase}/agent/proposals/${encodeURIComponent(form.dataset.id)}/import-items`,
        { method: "PUT", body: { items } }, "预览表已保存");
    } else if (kind === "agent-config") {
      await mutate(`${apiBase}/cms/agent-config`, { method: "PUT", body: {
        enabled: fd.get("enabled") === "on",
        autoDraft: fd.get("autoDraft") === "on",
        tone: String(fd.get("tone") || "").trim(),
        forbiddenTopics: String(fd.get("forbiddenTopics") || "").split(/[,，、]/).map((t) => t.trim()).filter(Boolean),
        instructions: String(fd.get("instructions") || "").trim(),
        requireApproval: true,
      } }, "Agent 配置已保存");
    } else if (kind === "settings") {
      await mutate(`${apiBase}/cms/settings`, { method: "PUT", body: {
        seoTitle: String(fd.get("seoTitle") || "").trim(),
        seoDescription: String(fd.get("seoDescription") || "").trim(),
        seoKeywords: String(fd.get("seoKeywords") || "").trim(),
        footerText: String(fd.get("footerText") || "").trim(),
        icp: String(fd.get("icp") || "").trim(),
        faviconAssetId: String(fd.get("faviconAssetId") || ""),
        contactVisibility: {
          email: fd.get("showEmail") === "on",
          phone: fd.get("showPhone") === "on",
          address: fd.get("showAddress") === "on",
        },
      } }, "系统配置已保存（草稿）");
    } else if (kind === "lead-status") {
      await mutate(`${apiBase}/leads/${encodeURIComponent(form.dataset.id)}/status`,
        { method: "POST", body: { status: fd.get("status"), note: String(fd.get("note") || "").trim() } },
        "询盘跟进状态已保存");
    } else if (kind === "asset-upload") {
      const file = fd.get("file");
      if (!file || !file.size) throw new Error("请先选择图片文件");
      await mutate(`${apiBase}/assets`, { method: "POST", body: {
        dataBase64: await fileToBase64(file), fileName: file.name,
        kind: fd.get("kind"), alt: String(fd.get("alt") || "").trim(),
        visibility: fd.get("visibility"),
        provenance: {
          source: fd.get("source"),
          license: String(fd.get("license") || "").trim(),
          sourceUrl: String(fd.get("sourceUrl") || "").trim(),
          rightsConfirmed: fd.get("rightsConfirmed") === "on",
        },
      } }, "图片已上传到媒体库");
    } else if (kind === "asset-meta") {
      await mutate(`${apiBase}/assets/${encodeURIComponent(form.dataset.id)}`, {
        method: "PATCH",
        body: { alt: String(fd.get("alt") || "").trim(), visibility: fd.get("visibility") },
      }, "图片说明/可见范围已保存");
    } else if (kind === "member-invite") {
      await api("/api/org/members", { method: "POST", body: {
        email: String(fd.get("email") || "").trim(),
        password: String(fd.get("password") || ""),
      } });
      data = normalize(await api(apiBase));
      render();
      toast("成员账号已创建，请通过安全渠道把初始密码告知本人");
    }
  }

  document.getElementById("sa-app").addEventListener("click", async (event) => {
    const el = event.target.closest("[data-action]");
    if (!el || el.disabled) return;
    el.disabled = true;
    try { await handleAction(el.dataset.action, el); }
    catch (error) { flowStatus(error.message, true); }
    finally { if (el.isConnected) el.disabled = false; }
  });
  document.getElementById("sa-app").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target.closest("[data-form]");
    if (!form) return;
    const submit = form.querySelector('[type="submit"]');
    if (submit) submit.disabled = true;
    try { await handleForm(form); }
    catch (error) { toast(error.message, true); }
    finally { if (submit?.isConnected) submit.disabled = false; }
  });
  // Search inputs re-render the list but keep focus and caret.
  document.getElementById("sa-app").addEventListener("input", (event) => {
    const el = event.target.closest("[data-input]");
    if (!el) return;
    if (el.dataset.input === "lead-query") { state.leadQuery = el.value; state.pages.leads = 1; }
    if (el.dataset.input === "audit-query") { state.auditQuery = el.value; state.pages.audit = 1; }
    const start = el.selectionStart;
    render();
    const next = document.querySelector(`[data-input="${el.dataset.input}"]`);
    if (next) { next.focus(); next.setSelectionRange(start, start); }
  });
  // Any draft-field typing marks the draft dirty for the publish guard.
  document.getElementById("sa-app").addEventListener("change", (event) => {
    if (event.target.closest(".sa-product, #sa-company-name")) state.draftDirty = true;
    const select = event.target.closest("[data-select-collection]");
    if (select) {
      const name = select.dataset.selectCollection;
      state.selected[name] = state.selected[name] || new Set();
      select.checked ? state.selected[name].add(select.dataset.id)
        : state.selected[name].delete(select.dataset.id);
      render();
    }
    const assetSelect = event.target.closest("[data-select-asset]");
    if (assetSelect) {
      assetSelect.checked ? state.selectedAssets.add(assetSelect.dataset.selectAsset)
        : state.selectedAssets.delete(assetSelect.dataset.selectAsset);
      render();
    }
  });

  (async function boot() {
    try {
      const me = await api("/api/auth/me");
      csrfToken = me.csrfToken || csrfToken;
      data = normalize(await api(apiBase));
      render();
    } catch (error) {
      document.getElementById("sa-app").innerHTML = `
        <section class="sa-card sa-login"><h1 style="font-size:24px;margin-bottom:8px">站点后台</h1>
          <p class="sa-muted" style="margin-bottom:16px">${esc(error.message)}</p>
          <a class="btn btn-primary" href="/console?next=${encodeURIComponent(location.pathname)}">前往登录</a>
        </section>`;
    }
  })();
})();
