"use strict";

const state = {
  me: null,
  projects: [],
  order: null,
  project: null,
  tab: "dashboard",
  job: null,
  jobTimer: null,
  leads: [],
  health: null,
  geo: null,
  seo: null,
  previewPage: "home",
  previewDevice: "desktop",
  authMode: "login",
  showCreate: false,
  sidebarOpen: false,
  unread: 0
};

let csrfToken = "";

const STATUS_LABEL = {
  draft: "待完善",
  generating: "生成中",
  ready: "待审核",
  confirmed: "已确认",
  rejected: "需修改",
  published: "已发布"
};

const JOB_LABEL = { queued:"排队中", evidence:"整理资料证据", planning:"规划结构", components:"选择组件", generating:"生成页面", review:"交付评审", qa:"质量门禁", ready:"生成完成", failed:"生成失败" };

const JOB_PROGRESS = { queued:5, evidence:15, planning:30, components:45, generating:65, review:80, qa:90, ready:100, failed:100 };


// Style presets: customers pick a look they can see, not raw colors.
// Each preset maps to theme tokens the generator already consumes.
const STYLE_PRESETS = [
  { value:"modern", title:"现代商务", suits:"咨询、金融与企业服务，可靠专业", radius:14, colors:{primary:"#2457a7",surface:"#f4f7fb",text:"#172b4d"} },
  { value:"minimal", title:"简约清爽", suits:"健康、美容与生活服务，清晰轻松", radius:18, colors:{primary:"#087e75",surface:"#f5f8f6",text:"#18332f"} },
  { value:"industrial", title:"工业专业", suits:"制造、工程与维修，突出规格能力", radius:6, colors:{primary:"#b84d16",surface:"#f5f1eb",text:"#2e2924"} },
  { value:"classic", title:"经典稳重", suits:"法律、会计与教育，传递长期口碑", radius:10, colors:{primary:"#1f3a5f",surface:"#f6f4ef",text:"#23272e"} },
  { value:"retail", title:"活力零售", suits:"零售、餐饮与消费品牌，吸引注意", radius:20, colors:{primary:"#a92748",surface:"#fff5f1",text:"#3b2025"} },
  { value:"tech", title:"深色科技", suits:"软件、科技与数字服务，创新感强", radius:14, colors:{primary:"#57c7b5",surface:"#15212b",text:"#f3f7fa"} },
  { value:"corporate", title:"集团动态", suits:"制造集团与大型企业，全幅横幅、动态展示与数据计数", radius:8, colors:{primary:"#0b4f8a",surface:"#f4f7fa",text:"#14212e"} }
];

function presetByValue(value){ return STYLE_PRESETS.find(p=>p.value===value) || STYLE_PRESETS[0]; }

// Mini rendered hero mockup in the preset's own palette/typography —
// the customer sees the look, not three color swatches.
function stylePresetCards(name, selectedValue){
  const selected = presetByValue(selectedValue).value;
  return `<div class="style-options" role="radiogroup" aria-label="网站风格">
    ${STYLE_PRESETS.map(preset=>`
    <label class="style-option preset-card">
      <input type="radio" name="${esc(name)}" value="${esc(preset.value)}"${preset.value===selected?" checked":""}>
      <span class="preset-preview preset-${esc(preset.value)}" style="--pp:${preset.colors.primary};--ps:${preset.colors.surface};--pt:${preset.colors.text};--pr:${preset.radius}px" aria-hidden="true">
        <span class="pp-nav"><i class="pp-logo"></i><i class="pp-link"></i><i class="pp-link"></i><i class="pp-link short"></i></span>
        <span class="pp-hero">
          <span class="pp-copy">
            <b>把企业实力<br>展示给更多客户</b>
            <i class="pp-line"></i><i class="pp-line short"></i>
            <em>发送询盘</em>
          </span>
          <span class="pp-card"><i></i><i class="short"></i><i></i></span>
        </span>
      </span>
      <strong>${esc(preset.title)}<span class="preset-chosen">已选择</span></strong>
      <span class="muted small">${esc(preset.suits)}</span>
    </label>`).join("")}
  </div>`;
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function toast(msg, isError = false) {
  let node = document.querySelector(".toast");
  if (!node) {
    node = document.createElement("div");
    node.className = "toast";
    node.setAttribute("role", "status");
    document.body.appendChild(node);
  }

  node.textContent = String(msg ?? "");
  node.classList.toggle("chip-bad", Boolean(isError));
  node.classList.toggle("chip-ok", !isError);
  node.hidden = false;

  clearTimeout(node._toastTimer);
  node._toastTimer = setTimeout(() => {
    node.hidden = true;
  }, 3200);
}

async function api(path, opts = {}) {
  const headers = new Headers(opts.headers || {});
  if (csrfToken) headers.set("x-csrf-token", csrfToken);

  const hasBody = opts.body !== undefined && opts.body !== null;
  if (hasBody && !(opts.body instanceof FormData) && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }

  const response = await fetch(path, {
    ...opts,
    headers,
    credentials: "same-origin"
  });

  const text = await response.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (!response.ok) {
    throw new Error(data.error || `请求失败（${response.status}）`);
  }
  return data;
}

function post(path, body = {}) {
  return api(path, {
    method: "POST",
    body: JSON.stringify(body)
  });
}

function shellHtml(active, crumb, inner) {
  const projectTabs = [
    ["materials", "材料中心"],
    ["generate", "生成与预览"],
    ["publish", "发布与托管"],
    ["leads", `询盘${state.unread ? ` (${state.unread})` : ""}`],
    ["geo", "GEO"],
    ["seo", "SEO"],
    ["sku", "服务器规格"]
  ];
  const projectName = state.project?.name || "选择项目";
  const navItem = (key, label, href = "#") =>
    `<a class="nav-item${active === key ? " active" : ""}" href="${esc(href)}" data-nav="${esc(key)}">${esc(label)}</a>`;

  return `<div class="layout">
    <aside class="sidebar${state.sidebarOpen ? " is-open" : ""}">
      <a class="brand" href="#" data-nav="dashboard">
        <svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="12.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 3.5c3.8 3.4 5.7 7.6 5.7 12.5S19.8 25.1 16 28.5c-3.8-3.4-5.7-7.6-5.7-12.5S12.2 6.9 16 3.5Z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M3.8 12.2c4 2 20.4 2 24.4 0M3.8 19.8c4-2 20.4-2 24.4 0" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>
        <span><strong>衡图</strong><small>全自动托管</small></span>
      </a>
      <nav class="nav" aria-label="主导航">
        ${navItem("dashboard", "总览")}
        <div class="nav-section-title">项目页签</div>
        <div class="nav-project-name">${esc(projectName)}</div>
        ${projectTabs.map(([key, label]) =>
          `<a class="nav-item${active === key ? " active" : ""}" href="#" data-nav="${esc(key)}">${esc(label)}</a>`
        ).join("")}
      </nav>
      <div class="sidebar-foot">
        <div class="package-name">${esc(state.order?.package?.name || "网站托管服务")}</div>
        <div class="small muted">${esc(state.me?.user?.email || "")}</div>
        <button class="btn btn-ghost btn-small" id="logout-btn" type="button">退出登录</button>
      </div>
    </aside>
    <div class="scrim${state.sidebarOpen ? " is-visible" : ""}" data-close-sidebar></div>
    <div class="main-wrap">
      <header class="topbar">
        <button class="menu-btn" id="menu-btn" type="button" aria-label="打开导航">☰</button>
        <div class="crumb">${esc(crumb || "衡图")}</div>
        <div class="account">
          <span class="account-org">${esc(state.me?.organization?.name || "")}</span>
          <span class="account-avatar">${esc((state.me?.user?.email || "S").slice(0, 1).toUpperCase())}</span>
        </div>
      </header>
      <main class="main">${inner || ""}</main>
    </div>
  </div>`;
}

function bindShell() {
  document.querySelector("#logout-btn")?.addEventListener("click", async () => {
    try {
      await post("/api/auth/logout", {});
      state.me = null;
      state.projects = [];
      state.project = null;
      csrfToken = "";
      render();
    } catch (error) {
      toast(error.message, true);
    }
  });

  document.querySelector("#menu-btn")?.addEventListener("click", () => {
    state.sidebarOpen = !state.sidebarOpen;
    render();
  });

  document.querySelector("[data-close-sidebar]")?.addEventListener("click", () => {
    state.sidebarOpen = false;
    render();
  });

  document.querySelectorAll("[data-nav]").forEach(link => {
    link.addEventListener("click", event => {
      event.preventDefault();
      const destination = link.dataset.nav;
      state.sidebarOpen = false;

      if (destination === "dashboard") {
        state.tab = "dashboard";
        render();
        return;
      }

      if (!state.project) {
        toast("请先选择一个项目");
        return;
      }

      state.tab = destination;
      render();
    });
  });
}

function renderAuth() {
  const isRegister = state.authMode === "register";

  document.getElementById("app").innerHTML = `<div class="auth-split">
    <section class="auth-visual">
      <a class="brand" href="/" aria-label="返回官网主页"><svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="12.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 3.5c3.8 3.4 5.7 7.6 5.7 12.5S19.8 25.1 16 28.5c-3.8-3.4-5.7-7.6-5.7-12.5S12.2 6.9 16 3.5Z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M3.8 12.2c4 2 20.4 2 24.4 0M3.8 19.8c4-2 20.4-2 24.4 0" fill="none" stroke="currentColor" stroke-width="1.5"/></svg><span><strong>衡图</strong><small>全自动托管</small></span></a>
      <div class="auth-hero">
        <div class="eyebrow">面向全球业务的官方网站</div>
        <h1>让好产品，<br>被世界看见。</h1>
        <p class="hero-note">从真实业务材料出发，快速构建、审核并托管您的多语言网站。</p>
        <div class="auth-flow">
          <div class="step"><span>01</span><strong>提交企业材料</strong><small>整理品牌与产品信息</small></div>
          <div class="step"><span>02</span><strong>生成网站初稿</strong><small>预览并确认网站内容</small></div>
          <div class="step"><span>03</span><strong>发布并持续运营</strong><small>集中管理网站与询盘</small></div>
        </div>
        <p class="small muted">内容以您提供的真实材料为依据，不编造企业信息。</p>
      </div>
    </section>
    <section class="auth-panel">
      <div class="auth-panel-inner">
        <a class="auth-home" href="/"><span aria-hidden="true">←</span> 返回官网主页</a>
        <div class="eyebrow">${isRegister ? "开始使用" : "欢迎回来"}</div>
        <h1>${isRegister ? "创建您的账户" : "登录衡图"}</h1>
        <p class="muted">${isRegister ? "创建账户，开始搭建企业官网。" : "登录以管理您的网站与业务询盘。"}</p>
        <form id="auth-form">
          ${isRegister ? `<label class="field">企业名称<input name="companyName" autocomplete="organization" required placeholder="例如：星海科技"></label>` : ""}
          <label class="field">邮箱地址<input name="email" type="email" autocomplete="email" required placeholder="name@company.com"></label>
          <label class="field">密码<input name="password" type="password" autocomplete="${isRegister ? "new-password" : "current-password"}" required minlength="8" placeholder="至少 8 位字符"></label>
          ${isRegister ? `<label class="field check-field"><input name="identityDeclaration" type="checkbox" required> 我声明有权代表该组织建站，知悉冒充投诉可导致站点下架</label>` : ""}
          <button class="btn btn-primary" type="submit" id="auth-submit">${isRegister ? "创建账户" : "登录"}</button>
        </form>
        ${isRegister ? "" : `<p class="auth-switch-line"><button class="btn btn-ghost" type="button" id="forgot-btn">忘记密码？</button></p>`}
        <p class="auth-switch-line">
          ${isRegister ? "已经有账户？" : "还没有账户？"}
          <button class="btn btn-ghost" type="button" id="auth-switch">${isRegister ? "返回登录" : "免费注册"}</button>
        </p>
      </div>
    </section>
  </div>`;

  document.querySelector("#forgot-btn")?.addEventListener("click", async () => {
    const email = document.querySelector('input[name="email"]')?.value?.trim();
    if (!email) { toast("请先填写邮箱", true); return; }
    try { const r = await post("/api/auth/forgot", { email }); toast(r.message || "如该邮箱已注册，重置链接已发送"); }
    catch (e) { toast(e.message, true); }
  });
  document.querySelector("#auth-switch")?.addEventListener("click", () => {
    state.authMode = isRegister ? "login" : "register";
    renderAuth();
  });

  document.querySelector("#auth-form")?.addEventListener("submit", async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const submit = document.querySelector("#auth-submit");
    const payload = Object.fromEntries(form.entries());

    submit.disabled = true;
    submit.textContent = isRegister ? "正在创建…" : "正在登录…";

    try {
      const result = isRegister
        ? await post("/api/auth/register", {
            companyName: payload.companyName,
            email: payload.email,
            password: payload.password,
            identityDeclaration: payload.identityDeclaration === "on"
          })
        : await post("/api/auth/login", {
            email: payload.email,
            password: payload.password
          });

      if (result.csrfToken) csrfToken = result.csrfToken;
      const next = safeNextPath();
      if (next) { location.href = next; return; }
      await loadProjects();
      render();
    } catch (error) {
      toast(error.message, true);
      submit.disabled = false;
      submit.textContent = isRegister ? "创建账户" : "登录";
    }
  });
}

function safeNextPath() {
  const next = new URLSearchParams(location.search).get("next") || "";
  return /^\/sites\/[a-z0-9-]+\/admin$/.test(next) ? next : "";
}

async function loadProjects() {
  const meResult = await api("/api/auth/me");
  state.me = meResult;
  csrfToken = meResult.csrfToken || csrfToken;

  try { const n = await api("/api/notifications"); state.unread = n.unread || 0; } catch { state.unread = 0; }
  const result = await api("/api/projects");
  state.projects = result.projects || [];
  state.order = result.order || null;
  // Landing: existing customers see their projects, not a create form.
  state.showCreate = state.projects.length === 0;

  if (state.project) {
    const refreshed = state.projects.find(project => project.id === state.project.id);
    if (!refreshed) state.project = null;
  }
}

function orderCard(order) {
  if (!order) return "";

  const pkg = order.package || {};
  const items = Array.isArray(pkg.items) ? pkg.items : [];
  const gate = order.activationGate || {};
  const ent = order.entitlement || {}; const usage = order.usage || {};

  return `
    <section class="card glass order-card">
      <div class="row row-between">
        <div>
          <div class="eyebrow">服务摘要</div>
          <h3>${esc(pkg.name || "网站建设与托管")}</h3>
        </div>
        ${order.priceStatus ? `<span class="chip">${esc(order.priceStatus)}</span>` : ""}
      </div>
      ${items.length ? `
        <ul class="checklist small">
          ${items.map(item => `
            <li>
              <span>${esc(item.label || "服务项目")}</span>
              <span class="muted">${esc(item.status || (item.included ? "已包含" : "未包含"))}</span>
            </li>
          `).join("")}
        </ul>
      ` : `<p class="muted small">套餐服务信息将在这里展示。</p>`}
      ${ent.sitesLimit ? `<div class="divider"></div><ul class="checklist small">
        <li><span>站点额度</span><span class="muted">${esc(usage.sitesUsed ?? 0)} / ${esc(ent.sitesLimit)} 个</span></li>
        <li><span>本月生成额度</span><span class="muted">已用 ${esc(usage.generationsUsedThisMonth ?? 0)} / ${esc(ent.generationsPerMonth)} 次</span></li>
        <li><span>托管期限</span><span class="muted">${esc(ent.hostingTermDays)} 天 · 到期 ${esc(String(ent.expiresAt||"").slice(0,10))}</span></li>
        <li><span>到期处理</span><span class="muted">${esc(ent.expiryPolicy || "")}</span></li>
      </ul>` : ""}
      ${order.skuSelection ? `
        <div class="divider"></div>
        <div class="row row-between small">
          <span>服务器规格：${esc(order.skuSelection.skuName || order.skuSelection.skuId || "")}${order.skuSelection.region ? ` · ${esc(order.skuSelection.region)}` : ""}</span>
          <span class="chip">${esc(order.skuSelection.priceNote || "价格待定/开通后确认")}</span>
        </div>
      ` : ""}
      ${gate.label || gate.status ? `
        <div class="divider"></div>
        <div class="row row-between small">
          <span>${esc(gate.label || "服务开通")}</span>
          <span class="chip">${esc({pending_confirmation:"待确认开通",active:"已开通"}[gate.status] || gate.status || "待确认")}</span>
        </div>
      ` : ""}
    </section>
  `;
}

function stepsHtml(project) {
  const status = project.status || "draft";
  const percent = Number(project.completeness?.percent) || 0;
  const published = status === "published" || Boolean(project.publish?.publishedAt);
  const confirmed = status === "confirmed" || project.review?.state === "confirmed";
  let current = 1;

  if (status === "generating") current = 2;
  else if (status === "ready" || status === "rejected") current = 3;
  else if (confirmed || published) current = 4;
  else if (percent >= 100) current = 2;

  return `
    <div class="steps" aria-label="网站建设进度">
      ${["建项目", "补材料", "生成", "预览确认", "发布托管"].map((label, index) => {
        const done = index < current || (index === 4 && published);
        const active = index === current && !published;
        return `
          <div class="step${done ? " done" : ""}${active ? " current" : ""}"
            ${active ? 'aria-current="step"' : ""}>
            <span class="dot">${done ? "✓" : esc(index + 1)}</span>
            <span>${esc(label)}</span>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

function nextStepFor(project) {
  const status = project.status || "draft";
  const percent = Number(project.completeness?.percent) || 0;

  if (status === "published" || project.publish?.publishedAt) {
    return {
      title: "查看网站托管状态",
      desc: "网站已上线，继续关注运行健康与客户询盘。",
      tab: "publish",
      cta: "查看托管"
    };
  }
  if (status === "generating") {
    return {
      title: "查看网站生成进度",
      desc: "网站正在生成，可以查看任务日志与检查结果。",
      tab: "generate",
      cta: "查看进度"
    };
  }
  if (status === "rejected" || project.review?.state === "rejected") {
    return {
      title: "根据反馈完善网站材料",
      desc: project.review?.comment || "完善材料后重新生成，再进行预览确认。",
      tab: "materials",
      cta: "修改材料"
    };
  }
  if (status === "confirmed" || project.review?.state === "confirmed") {
    return {
      title: "发布网站并开启托管",
      desc: "网站已确认，可以前往发布页面完成上线。",
      tab: "publish",
      cta: "前往发布"
    };
  }
  if (status === "ready") {
    return {
      title: "预览并确认网站",
      desc: "检查页面内容、产品信息与展示效果，确认后即可发布。",
      tab: "preview",
      cta: "预览网站"
    };
  }
  if (percent < 100) {
    return {
      title: "补齐网站基础材料",
      desc: "完善企业介绍、产品信息与联系方式，让网站内容更完整。",
      tab: "materials",
      cta: "继续填写"
    };
  }
  return {
    title: "生成网站初稿",
    desc: "基础材料已齐备，现在可以生成网站并查看检查报告。",
    tab: "generate",
    cta: "开始生成"
  };
}

// Org monthly report card: rollup across all of the org's sites.
// Draft preview writes nothing; freezing stores an immutable
// snapshot. Nothing is auto-sent. Null totals render as 暂无样本,
// GEO demo projects stay labelled and out of the real GEO sums.
function orgReportCardHtml() {
  const month = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 7);
  return `
    <section class="card" id="org-report-card">
      <div class="eyebrow">组织月报</div>
      <h2>全部站点的月度汇总</h2>
      <p class="muted small">汇总本组织所有站点的询盘、生成、托管健康与 GEO 状态。预览是草稿，不保存、不发送；冻结后保存为不可改的月度快照。</p>
      <div class="actions">
        <label class="field" style="min-width:160px"><span>报告月份</span>
          <input id="org-report-month" type="month" value="${month}"></label>
        <button id="org-report-preview" class="btn btn-ghost" type="button">预览组织月报</button>
        <button id="org-report-freeze" class="btn btn-primary" type="button">冻结本月快照</button>
      </div>
      <div id="org-report-body" aria-live="polite"></div>
    </section>`;
}

function orgReportHtml(report, frozenInfo) {
  const num = value => value === null || value === undefined ? "暂无样本" : esc(value);
  const cmp = report.comparison?.inquiries || {};
  const geo = report.geo || {};
  const demoNote = (geo.demoProjects || []).length
    ? `；含 ${(geo.demoProjects || []).length} 个 GEO 演示项目（未接通独角兽GEO，演示数据不计入真实汇总）`
    : "";
  const rows = (report.projects || []).map(p => `
    <tr>
      <td>${esc(p.projectName || p.slug || p.projectId)}</td>
      <td>${num(p.inquiries?.total)}</td>
      <td>${num(p.generation?.succeeded)} / ${num(p.generation?.jobsInMonth)}</td>
      <td>${p.hosting?.published ? "已发布" : "未发布"} · 健康 ${esc(p.hosting?.health?.status || "unknown")}</td>
      <td>${p.geo?.demo ? "GEO 演示数据" : p.geo?.status === "connected" ? "GEO 已接通" : "GEO 未接通"}</td>
      <td>${p.frozen ? "已冻结" : "草稿"}</td>
    </tr>`).join("");
  return `
    <dl class="kv">
      <dt>月份</dt><dd>${esc(report.month)}${report.frozen ? `（已冻结快照 ${esc(report.snapshotId || "")}）` : "（草稿预览）"}</dd>
      <dt>纳入站点</dt><dd>${esc(report.sample?.projectReportsIncluded ?? 0)} 个${report.sample?.partial ? `，${esc(report.sample.projectReportsMissing)} 个项目报告缺失（部分汇总，缺失不按 0 计算）` : ""}</dd>
      <dt>本月询盘</dt><dd>${num(report.inquiries?.total)} 条</dd>
      <dt>本月生成</dt><dd>${num(report.generation?.jobsInMonth)} 次，成功 ${num(report.generation?.succeeded)}，失败 ${num(report.generation?.failed)}</dd>
      <dt>托管健康</dt><dd>已发布 ${esc(report.hosting?.publishedProjects ?? 0)} 个，未发布 ${esc(report.hosting?.unpublishedProjects ?? 0)} 个；健康未知 ${esc(report.hosting?.health?.unknownProjects ?? 0)} 个</dd>
      <dt>GEO</dt><dd>已接通 ${esc(geo.statusCounts?.connected ?? 0)}，演示 ${esc(geo.statusCounts?.demo ?? 0)}，未接通 ${esc(geo.statusCounts?.not_connected ?? 0)}；真实品牌提及 ${num(geo.real?.brandMentions)}，引用 ${num(geo.real?.citations)}${esc(demoNote)}</dd>
      <dt>询盘环比</dt><dd>${cmp.current === null || cmp.current === undefined
        ? "暂无共同样本（上月月初已存在的站点）"
        : `共同样本 ${esc(report.comparison?.commonSampleProjects ?? 0)} 个站点：本月 ${esc(cmp.current)}，上月 ${esc(cmp.previous)}，变化 ${esc(cmp.delta)}${cmp.deltaPct === null ? "（上月为 0，不计算百分比）" : `（${esc(cmp.deltaPct)}%）`}`}</dd>
      ${frozenInfo ? `<dt>已冻结快照</dt><dd>${esc(frozenInfo.snapshotId)} · ${esc(dateText(frozenInfo.frozenAt))}</dd>` : ""}
    </dl>
    ${rows ? `<div class="table-wrap"><table>
      <thead><tr><th>站点</th><th>询盘</th><th>生成成功/总</th><th>托管</th><th>GEO</th><th>报告</th></tr></thead>
      <tbody>${rows}</tbody></table></div>` : ""}
    <p class="muted small">${esc(report.deliveryNote || "")}</p>`;
}

function bindOrgReport() {
  const body = document.getElementById("org-report-body");
  if (!body) return;
  const monthOf = () => document.getElementById("org-report-month")?.value || "";
  document.getElementById("org-report-preview")?.addEventListener("click", async () => {
    body.textContent = "正在生成组织月报预览…";
    try {
      const { report, frozenSnapshot } = await api(
        `/api/org/monthly-reports/${encodeURIComponent(monthOf())}/preview`);
      body.innerHTML = orgReportHtml(report, frozenSnapshot);
    } catch (error) {
      body.innerHTML = `<p role="alert">预览失败：${esc(errorText(error))}</p>`;
    }
  });
  document.getElementById("org-report-freeze")?.addEventListener("click", async () => {
    body.textContent = "正在冻结组织月报（先冻结各站点月报）…";
    try {
      const { report, created } = await post(
        `/api/org/monthly-reports/${encodeURIComponent(monthOf())}/freeze`, {});
      body.innerHTML = orgReportHtml(report, null)
        + `<p class="muted small">${created ? "已冻结保存。" : "该月已冻结，返回已有快照，未重复生成。"}</p>`;
      toast(created ? "组织月报已冻结" : "该月组织月报已冻结");
    } catch (error) {
      body.innerHTML = `<p role="alert">冻结失败：${esc(errorText(error))}</p>`;
    }
  });
}

function renderDashboard() {
  const projects = Array.isArray(state.projects) ? state.projects : [];
  const organizationName = state.me?.organization?.name || "您的团队";
  const isPublished = project =>
    project.status === "published" || Boolean(project.publish?.publishedAt);
  const completeness = project =>
    Math.max(0, Math.min(100, Number(project.completeness?.percent) || 0));
  const publishedCount = projects.filter(isPublished).length;
  const incompleteCount = projects.filter(project => completeness(project) < 100).length;
  const average = projects.length
    ? Math.round(projects.reduce((sum, project) => sum + completeness(project), 0) / projects.length)
    : 0;
  const pendingProject = projects.find(project => !isPublished(project));
  const next = pendingProject ? nextStepFor(pendingProject) : null;
  const statusClass = status => {
    if (status === "published" || status === "confirmed") return "chip-ok";
    if (status === "rejected") return "chip-bad";
    if (status === "generating" || status === "ready") return "chip-warn";
    return "";
  };
  const inner = `
    <div class="page-head">
      <div>
        <h1>${projects.length ? "我的网站项目" : "第一步：创建您的网站项目"}</h1>
        <p class="muted">${projects.length
          ? `${esc(organizationName)}，在这里查看项目状态、继续填写材料或新建项目。`
          : "您还没有网站项目。先创建项目并选好风格，接下来填写企业与产品材料。"}</p>
      </div>
      <button class="btn btn-primary" id="toggle-create" type="button"${projects.length ? "" : " hidden"}
        aria-controls="create-card" aria-expanded="${esc(Boolean(state.showCreate))}">
        ${state.showCreate ? "收起创建表单" : "新建项目"}
      </button>
    </div>

    ${projects.length ? `<section class="stat-grid" aria-label="项目概况">
      ${[
        ["网站项目数", projects.length, "所有网站项目"],
        ["已上线托管", publishedCount, "已发布的网站"],
        ["待补材料", incompleteCount, "材料尚未完整的项目"],
        ["平均材料完整度", `${average}%`, "全部项目的平均进度"]
      ].map(([label, value, hint]) => `
        <div class="stat-card">
          <div class="muted small">${esc(label)}</div>
          <div class="kpi-num">${esc(value)}</div>
          <div class="muted small">${esc(hint)}</div>
        </div>
      `).join("")}
    </section>` : ""}

    <section class="card" id="create-card"${state.showCreate ? "" : " hidden"}>
      <div class="eyebrow">创建网站</div>
      <h2>先为您的网站建立项目</h2>
      <p class="muted">创建后即可填写企业与产品材料，逐步完成网站上线。</p>
      <form id="create-project-form">
        <div class="form-grid">
          <label>项目名称
            <input name="name" required maxlength="120" placeholder="例如 Atlas 企业官网">
          </label>
          <label>网站标识
            <input name="slug" required maxlength="63"
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              placeholder="例如 atlas-industrial" aria-describedby="slug-hint">
            <span class="field-hint" id="slug-hint">使用小写英文字母、数字和中划线，不能以中划线开头或结尾。</span>
          </label>
          <label>网站语言
            <select name="language">
              <option value="zh">简体中文</option>
              <option value="en">English</option>
              <option value="zh-en">中英双语（中文为主，英文版 /en/）</option>
              <option value="en-zh">English + 中文（English primary, 中文版 /zh/）</option>
            </select>
          </label>
        </div>
        <h3 id="create-style-label">选择网站风格</h3>
        <p class="muted small">不用自己配色，选一个看起来顺眼的例子，网站会按这个样子生成。</p>
        ${stylePresetCards("style", "modern")}
        <div class="divider"></div>
        <button class="btn btn-primary" type="submit">创建并填写材料</button>
      </form>
    </section>

    ${next ? `
      <section class="card next-step">
        <div>
          <div class="eyebrow">下一步 · ${esc(pendingProject.name)}</div>
          <h2>${esc(next.title)}</h2>
          <p class="muted">${esc(next.desc)}</p>
        </div>
        <button class="btn btn-primary" type="button"
          data-open="${esc(pendingProject.id)}" data-tab="${esc(next.tab)}">${esc(next.cta)}</button>
      </section>
    ` : ""}

    ${projects.length ? `
      <section>
        <div class="page-head"><h2>网站项目</h2><span class="muted small">共 ${esc(projects.length)} 个项目</span></div>
        <div class="project-grid">
          ${projects.map(project => {
            const url = project.publish?.url || project.siteUrl || "";
            const safeUrl = /^https?:\/\//i.test(String(url)) ? url : "";
            const percent = completeness(project);
            return `
              <article class="card project-card">
                <div class="row row-between">
                  <h3>${esc(project.name || "未命名项目")}</h3>
                  <span class="chip ${esc(statusClass(project.status))}">${esc(STATUS_LABEL[project.status] || project.status || "草稿")}</span>
                </div>
                <p class="muted small">${esc(url || project.slug || "地址待生成")} · ${esc(project.language || "未设置语言")}</p>
                <div class="row row-between small"><span>材料完整度</span><strong>${esc(percent)}%</strong></div>
                <div class="progress" role="progressbar" aria-label="材料完整度"
                  aria-valuemin="0" aria-valuemax="100" aria-valuenow="${esc(percent)}">
                  <div style="width:${esc(percent)}%"></div>
                </div>
                ${stepsHtml(project)}
                <div class="row">
                  <button class="btn btn-primary btn-small" type="button" data-open="${esc(project.id)}">进入项目</button>
                  ${safeUrl && isPublished(project) ? `<a class="btn btn-ghost btn-small" href="${esc(safeUrl)}" target="_blank" rel="noopener noreferrer">打开站点</a>` : ""}
                </div>
              </article>
            `;
          }).join("")}
        </div>
      </section>
    ` : `
      <section class="card empty">
        <div class="eyebrow">接下来</div>
        <h2>创建之后会发生什么</h2>
        <p class="muted">准备企业介绍、产品信息和品牌素材，即可开始建设网站。</p>
        <ol class="checklist">
          <li><strong>建立项目</strong><span class="muted">选择语言和喜欢的网站风格。</span></li>
          <li><strong>补充材料</strong><span class="muted">填写企业资料并上传产品图片。</span></li>
          <li><strong>生成与确认</strong><span class="muted">预览网站，检查内容与展示效果。</span></li>
          <li><strong>发布与托管</strong><span class="muted">上线网站，持续查看健康状态与询盘。</span></li>
        </ol>
        
      </section>
    `}
    ${projects.length ? orgReportCardHtml() : ""}
    ${orderCard(state.order)}
  `;

  document.getElementById("app").innerHTML = shellHtml("dashboard", "总览", inner);
  bindShell();
  bindOrgReport();

  document.getElementById("toggle-create").addEventListener("click", () => {
    state.showCreate = !state.showCreate;
    renderDashboard();
    if (state.showCreate) document.querySelector('#create-project-form [name="name"]')?.focus();
  });
  document.querySelector("[data-create-first]")?.addEventListener("click", () => {
    state.showCreate = true;
    renderDashboard();
    document.getElementById("create-card")?.scrollIntoView({ behavior: "smooth", block: "start" });
    document.querySelector('#create-project-form [name="name"]')?.focus();
  });
  document.querySelectorAll("[data-open]").forEach(button => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await openProject(button.dataset.open, button.dataset.tab || "materials");
      } catch (error) {
        toast(error.message || String(error), true);
      } finally {
        button.disabled = false;
      }
    });
  });
  document.getElementById("create-project-form").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    if (form.dataset.submitting === "true" || !form.reportValidity()) return;
    const values = new FormData(form);
    const button = form.querySelector('[type="submit"]');
    form.dataset.submitting = "true";
    button.disabled = true;
    try {
      const result = await post("/api/projects", {
        name: String(values.get("name") || "").trim(),
        slug: String(values.get("slug") || "").trim(),
        language: values.get("language"),
        style: values.get("style"),
        colors: presetByValue(values.get("style")).colors
      });
      state.showCreate = false;
      await loadProjects();
      await openProject(result.project.id);
      toast("网站项目已创建");
    } catch (error) {
      toast(error.message || String(error), true);
    } finally {
      delete form.dataset.submitting;
      button.disabled = false;
    }
  });
}

async function openProject(id, tab = "materials") {
  const { project } = await api(`/api/projects/${encodeURIComponent(id)}`);
  if (state.jobTimer != null) clearTimeout(state.jobTimer);
  state.project = project;
  state.tab = tab;
  state.job = null;
  state.jobTimer = null;
  state.health = null;
  state.geo = null;
  state.seo = null;
  state.leads = [];
  renderProject();
}

async function refreshProject() {
  if (!state.project?.id) return;
  const id = state.project.id;
  const { project } = await api(`/api/projects/${encodeURIComponent(id)}`);
  if (state.project?.id !== id) return;
  state.project = project;
  renderProject();
}

function gapsHtml(project) {
  const completeness = project.completeness || {};
  const gaps = Array.isArray(completeness.gaps) ? completeness.gaps : [];
  const checklist = Array.isArray(completeness.checklist) ? completeness.checklist : [];
  const percent = Math.max(0, Math.min(100, Number(completeness.percent) || 0));
  // L-1 客户资料清单：状态由服务端按真实材料推导；「线下确认」表示
  // 控制台暂无录入入口（证照/案例等），不会被误标为已提供。
  const statusChip = (status) => ({
    provided: '<span class="chip chip-ok">已提供</span>',
    missing: '<span class="chip chip-warn">待补充</span>',
    manual: '<span class="chip">线下确认</span>',
  }[status] || '<span class="chip">待确认</span>');
  const checklistHtml = checklist.length ? `
      <h3>客户资料清单</h3>
      <p class="muted small">按清单逐项准备即可，可以分批提供；暂时没有的先空着，缺项我们会明确标出确认，不会自行编造。标「线下确认」的项目（证照、案例等）请通过双方约定渠道提供。</p>
      ${checklist.map((group) => `
        <div class="checklist-group">
          <h4>${esc(group.section || "")}</h4>
          <ul class="checklist">
            ${(Array.isArray(group.items) ? group.items : []).map((entry) => `
              <li>${statusChip(entry.status)}
                <span><strong>${esc(entry.label || "")}</strong>
                ${entry.hint ? `<span class="muted small checklist-hint">${esc(entry.hint)}</span>` : ""}</span>
              </li>`).join("")}
          </ul>
        </div>`).join("")}` : "";

  return `
    <section class="card">
      <div class="row row-between">
        <div>
          <h2>资料完整度</h2>
          <p class="muted small">补充资料有助于生成更完整的网站。</p>
        </div>
        <strong>${percent}%</strong>
      </div>
      <div class="progress" role="progressbar" aria-valuenow="${percent}" aria-valuemin="0" aria-valuemax="100">
        <span style="width:${percent}%"></span>
      </div>
      ${
        gaps.length
          ? `<div class="checklist gap-list">${gaps
              .map((gap) => {
                const required = String(gap.severity || "").toLowerCase() === "required";
                return `
                  <div class="row">
                    <span class="${required ? "chip chip-bad" : "chip chip-warn"}">${required ? "必填" : "建议"}</span>
                    <span>${esc(gap.label || "")}</span>
                  </div>`;
              })
              .join("")}</div>`
          : `<div class="empty">资料齐全，可以继续下一步。</div>`
      }
      ${checklistHtml}
    </section>`;
}

function productEditor(product = {}, index, assets = []) {
  const specs = Array.isArray(product.specs) ? product.specs : [];
  const asset = assets.find((item) => item.id === product.assetId);
  const imageUrl = asset
    ? `/console/preview/${encodeURIComponent(state.project.id)}/assets/${encodeURIComponent(asset.fileName)}`
    : "";

  return `
    <article class="card product-editor" data-product-index="${index}">
      <div class="row row-between">
        <h3>产品或服务 ${index + 1}</h3>
        <button class="btn btn-ghost btn-small" type="button" data-remove-product="${index}">删除</button>
      </div>
      <div class="form-grid">
        <label class="field">
          <span>名称</span>
          <input name="name" data-field="name" value="${esc(product.name || "")}" maxlength="120">
        </label>
        <label class="field">
          <span>图片替代文本</span>
          <input name="imageAlt" data-field="imageAlt" value="${esc(product.imageAlt || "")}" maxlength="240">
        </label>
        <label class="field" style="grid-column:1/-1">
          <span>产品或服务介绍</span>
          <textarea name="description" data-field="description" rows="3">${esc(product.description || "")}</textarea>
        </label>
        <div class="field" style="grid-column:1/-1">
          <span>规格参数</span>
          <div class="spec-list">
            ${
              specs.length
                ? specs
                    .map(
                      (spec, specIndex) => `
                        <div class="row spec-row">
                          <input aria-label="规格名称" data-spec-label value="${esc(spec.label || "")}" placeholder="规格名称">
                          <input aria-label="规格值" data-spec-value value="${esc(spec.value || "")}" placeholder="规格值">
                          <button type="button" class="btn btn-ghost btn-small" data-remove-spec="${specIndex}">删除</button>
                        </div>`
                    )
                    .join("")
                : `<p class="muted small">尚未添加规格。</p>`
            }
          </div>
          <button type="button" class="btn btn-ghost btn-small" data-add-spec>添加规格</button>
        </div>
        ${
          imageUrl
            ? `<div class="field" style="grid-column:1/-1"><img src="${esc(imageUrl)}" alt="${esc(product.imageAlt || "")}" style="max-width:180px;max-height:120px"></div>`
            : ""
        }
        <input type="hidden" data-field="assetId" value="${esc(product.assetId || "")}">
      </div>
    </article>`;
}

function renderProject() {
  const project = state.project;
  if (!project) {
    return;
  }

  const status = STATUS_LABEL[project.status] || project.status || "草稿";
  const percent = Number(project.completeness?.percent) || 0;
  const inner = `
    <header class="page-head">
      <div>
        <p class="eyebrow">项目</p>
        <div class="row">
          <h1>${esc(project.name || "未命名项目")}</h1>
          <span class="chip">${esc(status)}</span>
        </div>
        <p class="muted small">
          ${esc(project.siteUrl || "")}
          ${project.siteUrl ? " · " : ""}
          ${esc(project.language || "")}
          ${project.language ? " · " : ""}
          完整度 ${percent}%
        </p>
      </div>
      <div class="row">
        <a class="btn btn-ghost" href="/sites/${esc(project.slug)}/admin">站点后台</a>
        <button id="back-btn" class="btn btn-ghost" type="button">返回列表</button>
      </div>
    </header>
    ${stepsHtml(project)}
    <nav class="tabs" aria-label="项目页面">
      <button class="tab ${state.tab === "materials" ? "active" : ""}" data-tab="materials">材料中心</button>
      <button class="tab ${state.tab === "generate" ? "active" : ""}" data-tab="generate">生成与预览</button>
      <button class="tab ${state.tab === "publish" ? "active" : ""}" data-tab="publish">发布与托管</button>
      <button class="tab ${state.tab === "leads" ? "active" : ""}" data-tab="leads">询盘${state.unread ? ` (${state.unread})` : ""}</button>
      <button class="tab ${state.tab === "geo" ? "active" : ""}" data-tab="geo">GEO 报告</button>
      <button class="tab ${state.tab === "seo" ? "active" : ""}" data-tab="seo">SEO 优化</button>
      <button class="tab ${state.tab === "sku" ? "active" : ""}" data-tab="sku">服务器规格</button>
    </nav>
    <div id="tab-body"></div>`;

  document.getElementById("app").innerHTML = shellHtml(state.tab, project.name || "项目", inner); bindShell();
  document.querySelector("#back-btn")?.addEventListener("click", () => {
    state.project = null;
    state.tab = "projects";
    refreshProject();
  });
  document.querySelectorAll("[data-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      state.tab = button.dataset.tab;
      renderProject();
    });
  });

  const body = document.querySelector("#tab-body");
  if (!body) return;
  if (state.tab === "materials") renderMaterials(body);
  else if (state.tab === "generate") renderGenerate(body);
  else if (state.tab === "publish") renderPublish(body);
  else if (state.tab === "leads") renderLeads(body);
  else if (state.tab === "geo") renderGeo(body);
  else if (state.tab === "seo") renderSeo(body);
  else if (state.tab === "sku") renderSku(body);
}


// burn9-materials-helpers:start
// History/factory line formats (materials center): one entry per
// line, optional " — 说明" suffix carries the description so
// object entries round-trip without data loss. Team lines ending
// in （不公开） stay visibility=internal and are never rendered.
function oneLine(value) {
  // Descriptions may carry newlines (API/other editors); a raw
  // newline would split one entry into two lines on backfill and
  // could turn an internal team member public (astra diff review).
  return String(value ?? "").replace(/\s*\n\s*/g, " ").trim();
}
function namedEntriesToLines(list) {
  return (Array.isArray(list) ? list : []).map((item) => {
    if (typeof item === "string") return item;
    const name = oneLine(item?.name ?? item?.title ?? "");
    const description = oneLine(item?.description ?? "");
    return description ? `${name} — ${description}` : name;
  }).filter(Boolean).join("\n");
}
function splitLineDescription(line) {
  const match = String(line).match(/^(.*?)\s+—\s+(.+)$/);
  return match
    ? { head: match[1].trim(), description: match[2].trim() }
    : { head: String(line).trim(), description: "" };
}
function linesToNamedEntries(text, cap) {
  return String(text || "").split("\n").map((line) => line.trim()).filter(Boolean)
    .slice(0, cap)
    .map((line) => {
      const { head, description } = splitLineDescription(line);
      return { name: head, description };
    })
    .filter((item) => item.name || item.description);
}
function milestonesToLines(list) {
  return (Array.isArray(list) ? list : []).map((item) => {
    if (typeof item === "string") return item;
    const head = [item?.period ?? item?.year, item?.title ?? item?.name]
      .map((part) => oneLine(part ?? "")).filter(Boolean).join(" ");
    const description = oneLine(item?.description ?? "");
    return description ? `${head} — ${description}` : head;
  }).filter(Boolean).join("\n");
}
function linesToMilestones(text) {
  return String(text || "").split("\n").map((line) => line.trim()).filter(Boolean)
    .slice(0, 20)
    .map((line) => {
      const { head, description } = splitLineDescription(line);
      const match = head.match(/^(\d{4}\s*年(?:\d{1,2}月)?|\d{4}\s*[-–—~至]\s*\d{2,4}\s*年?)\s+(.+)$/);
      return match
        ? { period: match[1], title: match[2].trim(), description }
        : { period: "", title: head, description };
    })
    .filter((item) => item.period || item.title || item.description);
}
function teamToLines(list) {
  return (Array.isArray(list) ? list : []).map((item) => {
    if (typeof item === "string") return item;
    const head = [item?.name, item?.role]
      .map((part) => oneLine(part ?? "")).filter(Boolean).join(" ");
    const description = oneLine(item?.description ?? "");
    const line = description ? `${head} — ${description}` : head;
    return item?.visibility === "internal" ? `${line}（不公开）` : line;
  }).filter(Boolean).join("\n");
}
function linesToTeam(text) {
  return String(text || "").split("\n").map((line) => line.trim()).filter(Boolean)
    .slice(0, 20)
    .map((line) => {
      const internal = /[（(]不公开[）)]$/.test(line);
      const clean = line.replace(/\s*[（(]不公开[）)]$/, "");
      const { head, description } = splitLineDescription(clean);
      const match = head.match(/^(\S+)\s+(.+)$/);
      return {
        name: match ? match[1] : head,
        role: match ? match[2].trim() : "",
        description,
        visibility: internal ? "internal" : "public",
      };
    })
    .filter((item) => item.name || item.role || item.description);
}
// burn9-materials-helpers:end

function renderMaterials(body) {
  const project = state.project;
  const materials = project.materials || {};
  const company = materials.company || {};
  const brand = materials.brand || {};
  const products = Array.isArray(materials.products) ? materials.products : [];
  const history = materials.history || {};
  const factory = materials.factory || {};
  const maxProducts = Number(project.limits?.maxProducts) > 0 ? Number(project.limits.maxProducts) : 12;
  const assets = Array.isArray(project.assets) ? project.assets : [];
  const documents = Array.isArray(project.documents) ? project.documents : [];

  const percent = Math.max(0, Math.min(100, Number(project.completeness?.percent) || 0));
  body.innerHTML = `
    ${gapsHtml(project)}
    <form id="materials-form">
      <div class="materials-progress" aria-label="资料完整度进度">
        <span class="materials-progress-label">资料完整度 ${percent}%</span>
        <span class="progress materials-progress-bar" role="progressbar" aria-valuenow="${percent}" aria-valuemin="0" aria-valuemax="100"><span style="width:${percent}%"></span></span>
        <button class="btn btn-primary btn-small" type="submit">保存资料</button>
      </div>
      <details class="card mat-section" open data-mat-section="company">
        <summary><h2>公司信息</h2></summary>
        <div class="form-grid">
          <label class="field">
            <span>公司名称</span>
            <input name="companyName" value="${esc(company.name || "")}" maxlength="160">
          </label>
          <label class="field">
            <span>联系邮箱</span>
            <input name="contactEmail" type="email" value="${esc(company.contactEmail || "")}" maxlength="254">
          </label>
          <label class="field">
            <span>联系电话</span>
            <input name="phone" value="${esc(company.phone || "")}" maxlength="80">
          </label>
          <label class="field">
            <span>公司地址</span>
            <input name="address" value="${esc(company.address || "")}" maxlength="240">
          </label>
          <label class="field" style="grid-column:1/-1">
            <span>公司简介</span>
            <textarea name="intro" rows="4">${esc(company.intro || "")}</textarea>
          </label>
        </div>
      </details>

      <details class="card mat-section" open data-mat-section="audience">
        <summary><h2>目标客户与卖点</h2></summary>
        <div class="form-grid">
          <label class="field" style="grid-column:1/-1">
            <span>目标客户</span>
            <textarea name="audience" rows="3">${esc(materials.audience || "")}</textarea>
          </label>
          <label class="field" style="grid-column:1/-1">
            <span>核心卖点，每行一项</span>
            <textarea name="sellingPoints" rows="4">${esc((materials.sellingPoints || []).join("\n"))}</textarea>
          </label>
          <label class="field" style="grid-column:1/-1">
            <span>禁止出现的内容，每行一项</span>
            <textarea name="forbiddenContent" rows="3">${esc(Array.isArray(materials.forbiddenContent) ? materials.forbiddenContent.join("\n") : (materials.forbiddenContent || ""))}</textarea>
          </label>
        </div>
      </details>


      <details class="card mat-section" open data-mat-section="history" data-materials-field="materials.history">
        <summary><h2>公司历程</h2></summary>
        <p class="muted small">用于「关于我们」页。只填真实经历，平台不会替您编造；留空时该页会显示待补充，生成可能无法通过检查。</p>
        <div class="form-grid">
          <label class="field">
            <span>创立时间</span>
            <input name="historyFounded" value="${esc(history.founded || "")}" maxlength="60" placeholder="如 2015 年">
          </label>
          <label class="field" style="grid-column:1/-1">
            <span>公司历程简介</span>
            <textarea name="historyIntro" rows="3" maxlength="4000">${esc(history.intro || "")}</textarea>
          </label>
          <label class="field" style="grid-column:1/-1">
            <span>发展里程碑，每行一条「年份 事项」，最多 20 条</span>
            <textarea name="historyMilestones" rows="4" placeholder="2018 年 扩建生产车间&#10;2021 年 上线新的检验流程">${esc(milestonesToLines(history.milestones))}</textarea>
          </label>
          <label class="field" style="grid-column:1/-1">
            <span>团队成员，每行一条「姓名 岗位」，最多 20 人</span>
            <textarea name="historyTeam" rows="4" placeholder="张工 生产负责人">${esc(teamToLines(history.team))}</textarea>
            <span class="muted small">填写即视为同意在网站公开姓名与岗位；未取得本人同意的，在行尾加（不公开），仅内部保存、不在网站展示。</span>
          </label>
        </div>
      </details>

      <details class="card mat-section" open data-mat-section="factory" data-materials-field="materials.factory">
        <summary><h2>工厂与品质</h2></summary>
        <p class="muted small">用于「工厂与品质」页。没有自有工厂的服务型企业不要编造工厂：可填写实际的服务流程、交付方式与质量把控方法，所在地填实际办公/服务地点。留空时该页会显示待补充，生成可能无法通过检查。</p>
        <div class="form-grid">
          <label class="field">
            <span>工厂/服务所在地</span>
            <input name="factoryLocation" value="${esc(factory.location || "")}" maxlength="300" placeholder="如 苏州工业园区">
          </label>
          <label class="field" style="grid-column:1/-1">
            <span>工厂与品质简介</span>
            <textarea name="factoryIntro" rows="3" maxlength="4000">${esc(factory.intro || "")}</textarea>
          </label>
          <label class="field" style="grid-column:1/-1">
            <span>生产工艺/服务流程，每行一条，最多 12 条</span>
            <textarea name="factoryProcesses" rows="4" placeholder="CNC 加工">${esc(namedEntriesToLines(factory.processes))}</textarea>
          </label>
          <label class="field" style="grid-column:1/-1">
            <span>设备，每行一条，最多 12 条（无自有设备可留空）</span>
            <textarea name="factoryEquipment" rows="3">${esc(namedEntriesToLines(factory.equipment))}</textarea>
          </label>
          <label class="field" style="grid-column:1/-1">
            <span>质量检测/质检方式，每行一条，最多 12 条</span>
            <textarea name="factoryQualityChecks" rows="3" placeholder="出货前逐项检验并留存记录">${esc(namedEntriesToLines(factory.qualityChecks))}</textarea>
          </label>
          <label class="field" style="grid-column:1/-1">
            <span>资质认证，每行一条，最多 8 条</span>
            <textarea name="factoryCertifications" rows="3">${esc(namedEntriesToLines(factory.certifications))}</textarea>
            <span class="muted small">只填写已经实际取得的认证，勿填写证书编号；平台不核验，未取得的不要填写。</span>
          </label>
        </div>
      </details>

      <details class="card mat-section" open data-mat-section="products">
        <summary><h2>产品与服务</h2><span class="muted small">最多 ${maxProducts} 项</span></summary>
        <div class="row row-between">
          <p class="muted small">逐项填写名称、介绍与规格；图片在下方「图片素材」上传后关联。</p>
          <button id="add-product" class="btn btn-ghost" type="button" ${products.length >= maxProducts ? "disabled" : ""}>添加产品或服务</button>
        </div>
        <div id="products-editor" class="grid">
          ${
            products.length
              ? products.map((product, index) => productEditor(product, index, assets)).join("")
              : `<div class="empty">尚未添加产品或服务。</div>`
          }
        </div>
      </details>

      <details class="card mat-section" open data-mat-section="brand">
        <summary><h2>品牌与联系</h2></summary>
        <div class="form-grid">
          <label class="field">
            <span>品牌文字</span>
            <input name="logoText" value="${esc(brand.logoText || "")}" maxlength="80">
          </label>
        </div>
        <h3>网站风格</h3>
        <p class="muted small">换一个风格例子，重新生成后网站配色随之更新。</p>
        ${stylePresetCards("stylePreset", project.style)}
      </details>

      <div class="row materials-savebar">
        <button class="btn btn-primary" type="submit">保存资料</button>
        <button class="btn btn-ghost" type="button" id="save-generate">保存并生成</button>
      </div>
    </form>

    <details class="card mat-section" open data-mat-section="assets">
      <summary><h2>图片素材</h2></summary>
      <div class="asset-grid">
        ${
          assets.length
            ? assets
                .map((asset) => {
                  const src = `/console/preview/${encodeURIComponent(project.id)}/assets/${encodeURIComponent(asset.fileName)}`;
                  return `
                    <article class="card">
                      <img src="${esc(src)}" alt="${esc(asset.alt || "")}" style="max-width:100%;max-height:180px">
                      <p>${esc(asset.originalName || asset.fileName || "")}</p>
                      <p class="muted small">${esc(asset.alt || "")}</p>
                      <button class="btn btn-danger btn-small" type="button" data-delete-asset="${esc(asset.id)}">删除</button>
                    </article>`;
                })
                .join("")
            : `<p class="empty">尚未上传图片。</p>`
        }
      </div>
      <div class="upload-drop">
        <label class="field">
          <span>选择图片，最大 2 MB</span>
          <input id="asset-file" type="file" accept="image/*">
        </label>
        <label class="field">
          <span>图片替代文本</span>
          <input id="asset-alt" maxlength="240" placeholder="简要描述图片内容">
        </label>
        <button id="upload-asset" class="btn btn-ghost" type="button">上传图片</button>
      </div>
    </details>

    <details class="card mat-section" open data-mat-section="documents">
      <summary><h2>公司文档</h2><span class="muted small">PDF / Word，最多 10 份</span></summary>
      <p class="muted small">上传公司介绍、产品手册等 PDF 或 .docx，系统提取文字作为建站资料。扫描件、加密文件会明确提示处理方式，不会假装提取成功。</p>
      <div class="grid">
        ${
          documents.length
            ? documents.map((doc) => `
              <article class="card">
                <p>${esc(doc.fileName || "未命名文件")} <span class="muted small">${esc(String(doc.kind || "").toUpperCase())} · ${Number(doc.charCount) || 0} 字${doc.pageCount ? ` · ${doc.pageCount} 页` : ""}</span></p>
                <p class="muted small">${esc(doc.preview || "")}</p>
                ${(doc.warnings || []).map((w) => `<p class="muted small">${esc(w)}</p>`).join("")}
                <button class="btn btn-danger btn-small" type="button" data-delete-document="${esc(doc.id)}">删除</button>
              </article>`).join("")
            : `<p class="empty">尚未上传公司文档。</p>`
        }
      </div>
      <div class="upload-drop">
        <label class="field">
          <span>选择文档，最大 8 MB</span>
          <input id="document-file" type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document">
        </label>
        <button id="upload-document" class="btn btn-ghost" type="button">上传文档</button>
      </div>
    </details>`;

  if (window.matchMedia("(max-width: 640px)").matches) {
    body.querySelectorAll(".mat-section").forEach((section, index) => {
      if (index > 0) section.removeAttribute("open");
    });
  }
  const editor = body.querySelector("#products-editor");
  const addProduct = body.querySelector("#add-product");
  addProduct?.addEventListener("click", () => {
    addProduct.closest(".mat-section")?.setAttribute("open", "");
    const current = collectProducts(editor);
    if (current.length >= maxProducts) {
      toast(`最多添加 ${maxProducts} 项`, true);
      return;
    }
    current.push({ name: "", description: "", specs: [], imageAlt: "", assetId: "" });
    editor.innerHTML = current.map((product, index) => productEditor(product, index, assets)).join("");
    bindProductRemoval(editor);
  });
  bindProductRemoval(editor);

  const form = body.querySelector("#materials-form");
  form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    await saveMaterials(form, editor);
  });
  body.querySelector("#save-generate")?.addEventListener("click", async () => {
    if (await saveMaterials(form, editor)) {
      await startGeneration();
    }
  });
  body.querySelectorAll("[data-delete-asset]").forEach((button) => {
    button.addEventListener("click", async () => {
      try {
        await api(`/api/projects/${encodeURIComponent(project.id)}/assets/${encodeURIComponent(button.dataset.deleteAsset)}`, { method: "DELETE" });
        await openProject(project.id);
        toast("图片已删除");
      } catch (error) {
        toast(error.message, true);
      }
    });
  });
  body.querySelector("#upload-asset")?.addEventListener("click", uploadAsset);
  body.querySelector("#upload-document")?.addEventListener("click", uploadDocument);
  body.querySelectorAll("[data-delete-document]").forEach((button) => {
    button.addEventListener("click", async () => {
      try {
        await api(`/api/projects/${encodeURIComponent(project.id)}/documents/${encodeURIComponent(button.dataset.deleteDocument)}`, { method: "DELETE" });
        await openProject(project.id);
        toast("文档已删除");
      } catch (error) {
        toast(error.message, true);
      }
    });
  });
}

function collectProducts(editor) {
  return [...(editor?.querySelectorAll(".product-editor") || [])].map((card) => {
    const value = (field) => card.querySelector(`[data-field="${field}"]`)?.value.trim() || "";
    const specs = [...card.querySelectorAll(".spec-row")]
      .map((row) => ({
        label: row.querySelector("[data-spec-label]")?.value.trim() || "",
        value: row.querySelector("[data-spec-value]")?.value.trim() || ""
      }))
      .filter((spec) => spec.label || spec.value);

    return {
      name: value("name"),
      description: value("description"),
      specs,
      imageAlt: value("imageAlt"),
      assetId: value("assetId") || null
    };
  });
}

async function saveMaterials(form, editor) {
  const project = state.project;
  const data = new FormData(form);
  const lines = (value) => String(value || "").split("\n").map((item) => item.trim()).filter(Boolean);
  const payload = {
    company: {
      name: data.get("companyName").trim(),
      intro: data.get("intro").trim(),
      contactEmail: data.get("contactEmail").trim(),
      phone: data.get("phone").trim(),
      address: data.get("address").trim()
    },
    brand: {
      logoText: data.get("logoText").trim(),
      primaryColor: presetByValue(data.get("stylePreset")).colors.primary
    },
    stylePreset: data.get("stylePreset"),
    products: collectProducts(editor),
    audience: data.get("audience").trim(),
    sellingPoints: lines(data.get("sellingPoints")),
    // Server stores forbiddenContent as a string (sanitizeMaterials);
    // sending the lines array silently dropped it on save.
    forbiddenContent: lines(data.get("forbiddenContent")).join("\n"),
    // History/factory (burn9): without these keys a materials save
    // wiped both groups server-side (sanitize defaults to empty),
    // so about/factory-quality stayed pending forever.
    history: {
      intro: data.get("historyIntro").trim(),
      founded: data.get("historyFounded").trim(),
      milestones: linesToMilestones(data.get("historyMilestones")),
      team: linesToTeam(data.get("historyTeam"))
    },
    factory: {
      intro: data.get("factoryIntro").trim(),
      location: data.get("factoryLocation").trim(),
      processes: linesToNamedEntries(data.get("factoryProcesses"), 12),
      equipment: linesToNamedEntries(data.get("factoryEquipment"), 12),
      qualityChecks: linesToNamedEntries(data.get("factoryQualityChecks"), 12),
      certifications: linesToNamedEntries(data.get("factoryCertifications"), 8)
    }
  };

  try {
    await api(`/api/projects/${encodeURIComponent(project.id)}/materials`, {
      method: "PUT",
      body: JSON.stringify(payload)
    });
    await openProject(project.id);
    toast("资料已保存");
    return true;
  } catch (error) {
    toast(error.message, true);
    return false;
  }
}

function bindProductRemoval(editor) {
  if (!editor) return;
  editor.querySelectorAll("[data-remove-product]").forEach((button) => {
    button.addEventListener("click", () => {
      const products = collectProducts(editor);
      products.splice(Number(button.dataset.removeProduct), 1);
      editor.innerHTML = products.length
        ? products.map((product, index) => productEditor(product, index, state.project.assets || [])).join("")
        : `<div class="empty">尚未添加产品或服务。</div>`;
      bindProductRemoval(editor);
    });
  });
  editor.querySelectorAll("[data-add-spec]").forEach((button) => {
    button.addEventListener("click", () => {
      const list = button.closest(".field").querySelector(".spec-list");
      if (!list.querySelector(".spec-row")) list.innerHTML = "";
      const row = document.createElement("div");
      row.className = "row spec-row";
      row.innerHTML = `
        <input aria-label="规格名称" data-spec-label placeholder="规格名称">
        <input aria-label="规格值" data-spec-value placeholder="规格值">
        <button type="button" class="btn btn-ghost btn-small" data-remove-spec>删除</button>`;
      list.append(row);
      row.querySelector("[data-remove-spec]")?.addEventListener("click", () => row.remove());
    });
  });
  editor.querySelectorAll("[data-remove-spec]").forEach((button) => {
    button.addEventListener("click", () => button.closest(".spec-row")?.remove());
  });
}

async function uploadAsset() {
  const project = state.project;
  const file = document.querySelector("#asset-file")?.files?.[0];
  if (!file) {
    toast("请先选择图片", true);
    return;
  }
  if (file.size > 2 * 1024 * 1024) {
    toast("图片不能超过 2 MB", true);
    return;
  }

  try {
    const dataBase64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
      reader.onerror = () => reject(new Error("读取图片失败"));
      reader.readAsDataURL(file);
    });
    await api(`/api/projects/${encodeURIComponent(project.id)}/assets`, {
      method: "POST",
      body: JSON.stringify({
        fileName: file.name,
        contentType: file.type || "application/octet-stream",
        dataBase64,
        alt: document.querySelector("#asset-alt")?.value.trim() || ""
      })
    });
    await openProject(project.id);
    toast("图片已上传");
  } catch (error) {
    toast(error.message, true);
  }
}

async function uploadDocument() {
  const project = state.project;
  const file = document.querySelector("#document-file")?.files?.[0];
  if (!file) {
    toast("请先选择 PDF 或 Word 文档", true);
    return;
  }
  if (file.size > 8 * 1024 * 1024) {
    toast("单份文档不能超过 8 MB，请压缩或拆分后上传", true);
    return;
  }
  try {
    const dataBase64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
      reader.onerror = () => reject(new Error("读取文档失败"));
      reader.readAsDataURL(file);
    });
    const result = await api(`/api/projects/${encodeURIComponent(project.id)}/documents`, {
      method: "POST",
      body: JSON.stringify({ fileName: file.name, dataBase64 })
    });
    await openProject(project.id);
    const warnings = result.document?.warnings || [];
    toast(warnings.length ? `文档已上传并提取 ${result.document.charCount} 字。${warnings[0]}` : `文档已上传并提取 ${result.document?.charCount || 0} 字`);
  } catch (error) {
    toast(error.message, true);
  }
}

async function startGeneration() {
  try {
    await api(`/api/projects/${encodeURIComponent(state.project.id)}/generate`, {
      method: "POST",
      body: JSON.stringify({})
    });
    state.tab = "generate";
    await openProject(state.project.id);
    toast("已开始生成");
  } catch (error) {
    toast(error.message, true);
  }
}

let jobPollTimer = null;
let jobPollVersion = 0;
let generateBusy = false;
let reviewBusy = false;
let previewPage = 'home';
let previewDevice = 'desktop';

const PREVIEW_PAGES = {
  home: '首页',
  about: '关于我们',
  products: '产品中心',
  'factory-quality': '工厂与品质',
  contact: '联系我们'
};
const ACTIVE_JOB_STATES = new Set(['queued','evidence','planning','components','generating','review','qa']);
const SUCCESS_JOB_STATES = new Set(['ready']);
const FAILED_JOB_STATES = new Set(['failed', 'error', 'cancelled']);

function stopJobPolling() {
  clearTimeout(jobPollTimer);
  jobPollTimer = null;
  jobPollVersion += 1;
}

function projectPath(id) {
  return `/api/projects/${encodeURIComponent(id)}`;
}

function jobIsActive(job) {
  return !!job && !SUCCESS_JOB_STATES.has(job.state) &&
    !FAILED_JOB_STATES.has(job.state);
}

function jobHtml(job) {
  if (!job) return '';
  const status = String(job.state || 'pending');
  const progressValue = Number(JOB_PROGRESS[status]);
  const progress = Number.isFinite(progressValue)
    ? Math.min(100, Math.max(0, progressValue))
    : SUCCESS_JOB_STATES.has(status) ? 100 : 0;
  const logs = Array.isArray(job.log) ? job.log : [];
  const checks = Array.isArray(job.report?.checks) ? job.report.checks : [];
  const delivery = job.report?.delivery || null;
  const gateText = gate => ({passed:'已通过',not_configured:'未配置，未执行',failed:'未通过'}[gate?.state] || (gate?.state ? `状态：${gate.state}` : '暂无数据'));
  const stageOrder = ['evidence','planning','components','generating','review','qa'];
  const reportedStages = new Set((Array.isArray(delivery?.stages) ? delivery.stages : [])
    .map(item => typeof item === 'string' ? item : item?.stage).filter(Boolean));
  const currentStage = stageOrder.indexOf(status);
  const stagesHtml = `
      <ol class="pipeline-stages" aria-label="生成流水线">
        ${stageOrder.map((stage, index) => {
          const done = status === 'ready' || reportedStages.has(stage)
            || (currentStage > index);
          const active = status === stage;
          return `<li class="${done ? 'done' : ''}${active ? ' active' : ''}">${esc(JOB_LABEL[stage] || stage)}</li>`;
        }).join('')}
      </ol>`;
  const components = Array.isArray(delivery?.componentsUsed) ? delivery.componentsUsed : [];
  const deliveryHtml = delivery ? `
      <div class="delivery-summary">
        <h4>交付报告</h4>
        <dl>
          <div><dt>资料证据</dt><dd>${esc(String(delivery.evidenceCount ?? 0))} 条</dd></div>
          <div><dt>所用组件</dt><dd>${components.length} 个${delivery.libraryVersion ? `（组件库 ${esc(String(delivery.libraryVersion))}）` : ''}</dd></div>
          <div><dt>交付评审</dt><dd>${esc(gateText(delivery.review))}</dd></div>
          <div><dt>模型文案</dt><dd>${esc(gateText(delivery.modelCopy))}</dd></div>
        </dl>
        ${components.length ? `<p class="muted small">${esc(components.slice(0, 12).join('、'))}${components.length > 12 ? ` 等 ${components.length} 个` : ''}</p>` : ''}
        ${(delivery.review?.state !== 'passed' || delivery.modelCopy?.state !== 'passed')
          ? '<p class="muted small">评审或模型文案未实际通过时可以预览确认，但发布会被拦截，不会冒充通过。</p>' : ''}
      </div>` : '';
  return `
    <section class="job-card" aria-live="polite">
      <div class="job-heading">
        <strong>${esc(JOB_LABEL[status] || status)}</strong>
        <span>${progress}%</span>
      </div>
      <progress class="job-progress" max="100" value="${progress}">
        ${progress}%
      </progress>
      ${job.error ? `<p class="error">${esc(
        typeof job.error === 'string' ? job.error : job.error.message || '生成失败'
      )}</p>` : ''}
      ${stagesHtml}
      ${deliveryHtml}
      <details class="job-logs">
        <summary>生成日志（${logs.length}）</summary>
        ${logs.length ? `<ol>${logs.map(item => `
          <li><time>${esc(item.at || '')}</time>
          <span>${esc(item.message || '')}</span></li>
        `).join('')}</ol>` : '<p class="muted">等待任务日志…</p>'}
      </details>
      ${checks.length ? `
        <div class="job-checks">
          <h4>发布门禁检查</h4>
          <ul>${checks.map(check => `
            <li>
              <strong>${esc(check.label || '')}</strong>
              <span class="check-status">${esc({pass:'通过',fail:'未通过',not_configured:'未配置，未执行'}[check.status] || check.status || '待检查')}</span>
              ${check.detail ? `<p>${esc(check.key==='visual_review' && check.status==='not_configured' ? '视觉评审服务未开通，本次未执行，不视为通过；不影响您预览确认，但发布会被拦截。' : check.detail)}</p>` : ''}
            </li>
          `).join('')}</ul>
        </div>
      ` : ''}
    </section>
  `;
}

function updateJobSlot() {
  const slot = document.getElementById('job-slot');
  if (!slot) return;
  const expanded = slot.querySelector('.job-logs')?.open;
  slot.innerHTML = jobHtml(state.job);
  if (expanded) slot.querySelector('.job-logs')?.setAttribute('open', '');
}

async function startGenerate() {
  const project = state.project;
  if (!project || generateBusy || jobIsActive(state.job)) return;
  const id = project.id;
  stopJobPolling();
  const version = jobPollVersion;
  generateBusy = true;
  renderProject();
  try {
    const result = await post(`${projectPath(id)}/generate`, {});
    if (version !== jobPollVersion || state.project?.id !== id) return;
    state.job = result.job;
    if (!state.job) throw new Error('生成接口未返回任务');
    generateBusy = false;
    renderProject();
    if (jobIsActive(state.job)) {
      pollJob(id);
    } else {
      await refreshProject();
    }
  } catch (error) {
    if (state.project?.id === id && version === jobPollVersion) {
      toast(error.message || '启动生成失败');
    }
  } finally {
    generateBusy = false;
    if (state.project?.id === id) renderProject();
  }
}

function pollJob(id = state.project?.id) {
  stopJobPolling();
  if (id == null) return;
  const version = jobPollVersion;
  const current = () => version === jobPollVersion && state.project?.id === id;
  const tick = async () => {
    jobPollTimer = null;
    if (!current()) return;
    try {
      const result = await api(`${projectPath(id)}/generate`);
      if (!current()) return;
      if (!result.job) throw new Error('查询接口未返回任务');
      state.job = result.job;
      updateJobSlot();
      if (jobIsActive(state.job)) {
        jobPollTimer = setTimeout(tick, 800);
        return;
      }
      await refreshProject();
      if (current()) renderProject();
    } catch (error) {
      if (!current()) return;
      toast(error.message || '查询生成进度失败，请重试');
      renderProject();
    }
  };
  jobPollTimer = setTimeout(tick, 800);
}

async function submitReview(action, comment = '') {
  const id = state.project?.id;
  if (id == null || reviewBusy) return;
  if (action === 'reject' && !comment.trim()) {
    toast('请填写退回原因');
    document.getElementById('reject-comment')?.focus();
    return;
  }
  reviewBusy = true;
  document.querySelectorAll('#confirm-btn, #reject-btn').forEach(button => {
    button.disabled = true;
  });
  try {
    await post(`${projectPath(id)}/${action}`,
      action === 'reject' ? { comment: comment.trim() } : {});
    if (state.project?.id !== id) return;
    await refreshProject();
    if (state.project?.id !== id) return;
    toast(action === 'confirm' ? '已确认网站' : '已退回修改');
  } catch (error) {
    if (state.project?.id === id) toast(error.message || '提交审核失败');
  } finally {
    reviewBusy = false;
    if (state.project?.id === id) renderProject();
  }
}

function renderGenerate(body) {
  const project = state.project;
  if (!project) {
    body.innerHTML = '<div class="empty">请先选择一个项目。</div>';
    return;
  }
  const busy = generateBusy || jobIsActive(state.job);
  const hasPreview = Boolean(project.generatedAt);
  const review = project.review || {};
  const statusText = busy ? '正在生成网站，请稍候。'
    : review.state === 'confirmed' ? '网站已确认。'
    : review.state === 'rejected' ? '网站已退回，请完善资料后重新生成。'
    : hasPreview ? '网站已生成，请预览各页面并提交审核。'
    : '完善项目资料后，即可生成网站预览。';
  body.innerHTML = `
    ${gapsHtml(project)}
    <section class="card generate-card">
      <h3>生成网站</h3>
      <p>根据当前项目资料生成五个页面，完成后可切换设备预览。</p>
      <button id="generate-btn" class="btn btn-primary" type="button" ${busy || reviewBusy ? 'disabled' : ''}>
        ${busy ? '生成中…' : hasPreview ? '重新生成' : '开始生成'}
      </button>
      <p class="status-hint" role="status">${esc(statusText)}</p>
      ${review.comment ? `<p>审核意见：${esc(review.comment)}</p>` : ''}
      <div id="job-slot">${jobHtml(state.job)}</div>
    </section>
    ${hasPreview ? `
      <section class="card preview-card">
        <h3>网站预览</h3>
        <div class="preview-toolbar">
          <label for="preview-page">预览页面</label>
          <select id="preview-page">${Object.entries(PREVIEW_PAGES).map(([key, label]) => `
            <option value="${key}" ${previewPage === key ? 'selected' : ''}>${label}</option>
          `).join('')}</select>
          <div class="segmented" role="group" aria-label="预览设备">
            ${[['desktop', '桌面'], ['mobile', '移动']].map(([device, label]) => `
              <button type="button" data-device="${device}"
                class="${previewDevice === device ? 'active' : ''}"
                aria-pressed="${previewDevice === device}">${label}</button>
            `).join('')}
          </div>
        </div>
        <div class="preview-shell">
          <iframe class="preview-frame${previewDevice === 'mobile' ? ' mobile' : ''}"
            title="网站预览" src="/console/preview/${encodeURIComponent(project.id)}/${previewPage}"></iframe>
        </div>
        <div class="review-actions">
          <button id="confirm-btn" class="btn btn-primary" type="button" ${busy || reviewBusy ? 'disabled' : ''}>确认网站</button>
          <label for="reject-comment">退回原因（退回时必填）</label>
          <textarea id="reject-comment" placeholder="请说明需要修改的内容">${esc(review.comment || '')}</textarea>
          <button id="reject-btn" class="btn btn-ghost" type="button" ${busy || reviewBusy ? 'disabled' : ''}>退回修改</button>
        </div>
      </section>
    ` : '<div class="empty">暂无网站预览。请补充资料，点击“开始生成”。</div>'}
  `;
  body.querySelector('#generate-btn').addEventListener('click', startGenerate);
  body.querySelector('#preview-page')?.addEventListener('change', event => {
    previewPage = event.target.value;
    body.querySelector('.preview-frame').src =
      `/console/preview/${encodeURIComponent(project.id)}/${previewPage}`;
  });
  body.querySelectorAll('[data-device]').forEach(button => {
    button.addEventListener('click', () => {
      previewDevice = button.dataset.device;
      body.querySelector('.preview-frame')?.classList.toggle('mobile', previewDevice === 'mobile');
      body.querySelectorAll('[data-device]').forEach(item => {
        const active = item.dataset.device === previewDevice;
        item.classList.toggle('active', active);
        item.setAttribute('aria-pressed', String(active));
      });
    });
  });
  body.querySelector('#confirm-btn')?.addEventListener('click', () => submitReview('confirm'));
  body.querySelector('#reject-btn')?.addEventListener('click', () => {
    submitReview('reject', body.querySelector('#reject-comment').value);
  });
}

const projPath = (suffix = '') =>
  `/api/projects/${encodeURIComponent(state.project.id)}${suffix}`;

const dateText = value => {
  if (!value) return '暂无';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '时间未知'
    : date.toLocaleString('zh-CN', { hour12: false });
};

const errorText = error => error?.message || '请求失败，请稍后重试';
const cellText = value => esc(String(value ?? '').trim() || '—');
let panelVersion = 0;

function safeSiteUrl(value) {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

function healthHtml(health) {
  if (!health) {
    return '<div class="empty">正在读取健康状态…</div>';
  }
  const labels = {
    healthy: '运行正常',
    ok: '运行正常',
    degraded: '需要关注',
    unhealthy: '检查异常',
    unpublished: '尚未发布',
    unknown: '发布后开始检测', not_published: '发布后开始检测', live: '运行正常'
  };
  const count = value =>
    Number.isInteger(value) && value >= 0 ? String(value) : '暂无数据';
  const files = health.files;
  let filesHtml = '<p class="muted">暂无文件检查结果</p>';
  if (Array.isArray(files)) {
    filesHtml = files.length
      ? `<ul class="health-files">${files.map(file => {
          if (typeof file === 'string') return `<li>${esc(file)}</li>`;
          return `<li><span>${cellText(file?.path ?? file?.name)}</span>
            <span>${cellText(file?.status)}</span></li>`;
        }).join('')}</ul>`
      : '<p class="muted">未返回文件检查项</p>';
  } else if (files && typeof files === 'object') {
    filesHtml = `<ul class="health-files">${Object.entries(files)
      .map(([name, value]) => {
        const detail = typeof value === 'boolean'
          ? (value ? '可用' : '不可用')
          : (typeof value === 'object' ? value?.status : value);
        return `<li><span>${esc(name)}</span><span>${cellText(detail)}</span></li>`;
      }).join('')}</ul>`;
  } else if (Number.isInteger(files)) {
    filesHtml = `<p>文件数量：${count(files)}</p>`;
  }
  const status = labels[health.status] || '状态未知';
  return `
    <div class="health-summary">
      <strong>${esc(status)}</strong>
      <span class="muted">检查时间：${esc(dateText(health.checkedAt))}</span>
    </div>
    <div class="stats-grid">
      <div class="stat"><span>资源数量</span><strong>${count(health.assetsCount)}</strong></div>
      <div class="stat"><span>询盘数量</span><strong>${count(health.leadsCount)}</strong></div>
      <div class="stat"><span>最近询盘</span><strong>${esc(dateText(health.lastInquiryAt))}</strong></div>
    </div>
    <details><summary>文件检查结果</summary>${filesHtml}</details>`;
}

function renderPublish(body) {
  const version = ++panelVersion;
  const project = state.project;
  const publish = project.publish || {};
  const published = Boolean(publish.publishedAt);
  const siteUrl = safeSiteUrl(publish.url);
  const admin = publish.siteAdmin;
  const reviewStates = {
    pending: '待审核', approved: '已通过', rejected: '未通过', draft: '草稿',
    confirmed: '已确认', none: '尚未生成'
  };
  const delivery = project.generatedVersion?.delivery || null;
  const gateText = gate => ({passed:'已通过',not_configured:'未配置，未执行',failed:'未通过'}[gate?.state] || (gate?.state ? `状态：${gate.state}` : '暂无数据'));
  const gatesHtml = delivery ? `
      <h3>发布门禁</h3>
      <dl class="detail-list">
        <dt>视觉评审</dt><dd>${esc(gateText(delivery.visualReview))}</dd>
        <dt>交付评审</dt><dd>${esc(gateText(delivery.review))}</dd>
        <dt>模型文案</dt><dd>${esc(gateText(delivery.modelCopy))}</dd>
      </dl>
      ${(delivery.visualReview?.state === 'passed' && delivery.review?.state === 'passed' && delivery.modelCopy?.state === 'passed')
        ? '<p class="muted small">三道门禁已全部实际通过，可以发布。</p>'
        : '<p class="muted small">门禁未全部实际通过时发布会被拦截并说明原因；预览与确认不受影响，补齐配置后重新生成即可。</p>'}` : '';
  body.innerHTML = `
    <section class="card publish-card">
      <h2>站点发布</h2>
      <p>${published ? '站点已发布，可查看线上地址或重新发布最新内容。' : '发布后，访客可以通过站点地址查看内容并提交询盘。'}</p>
      <dl class="detail-list">
        <dt>审核状态</dt><dd>${esc(reviewStates[project.review?.state] || project.review?.state || '暂无')}</dd>
        <dt>发布时间</dt><dd>${esc(dateText(publish.publishedAt))}</dd>
        <dt>访问地址</dt><dd>${siteUrl
          ? `<a href="${esc(siteUrl)}" target="_blank" rel="noopener noreferrer">${esc(siteUrl)}</a>`
          : '暂无可用地址'}</dd>
      </dl>
      ${gatesHtml}
      <h3>站点地址（slug）</h3>
      <p class="muted">当前地址标识：<strong>${esc(project.slug || '暂无')}</strong>${project.slug ? `（${esc(project.slug)}.atcode.asia）` : ''}</p>
      ${published || project.slugLocked
        ? `<p class="muted small" role="status">${esc(project.slugLockReason || '站点已发布，站点地址是线上访问地址，不能直接修改；先取消发布再修改，旧地址会自动跳转到新地址。')}</p>`
        : `<p class="muted small">修改后旧地址会保留并自动跳转到新地址，不会被其他站点占用；已生成的内容需要重新生成并确认后才能发布。使用小写英文字母、数字和中划线。</p>
      <div class="row">
        <input id="slug-input" maxlength="63" pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="例如 atlas-industrial" aria-label="新的站点地址标识" style="flex:1;min-width:200px">
        <button id="slug-rename-btn" class="btn btn-ghost" type="button">修改站点地址</button>
      </div>
      <p id="slug-error" role="alert"></p>`}
      ${(project.slugHistory || []).length
        ? `<p class="muted small">历史地址（仍保留并跳转到当前地址）：${esc((project.slugHistory || []).map(h => h.slug).filter(Boolean).join('、'))}</p>` : ''}
      ${publish.previous ? `<p class="muted small">上一版本发布时间：${esc(dateText(publish.previous.publishedAt))}，可一键回滚（再次回滚可换回当前版本）。</p>` : ''}
      <h3>站点后台</h3>
      <p class="muted">每站后台（草稿编辑、产品图片、询盘、运营助手）：<a href="/sites/${esc(project.slug)}/admin">/sites/${esc(project.slug)}/admin</a>，使用当前控制台账号登录。</p>
      ${admin ? `<h3>站点管理员</h3><dl class="detail-list">
        <dt>用户名</dt><dd>${cellText(admin.username)}</dd>
        <dt>角色</dt><dd>${cellText(admin.role)}</dd>
        <dt>开通时间</dt><dd>${esc(dateText(admin.provisionedAt))}</dd>
      </dl>` : '<p class="muted">暂无站点管理员开通信息。</p>'}
      <div class="actions">
        ${published
          ? `<button id="republish-btn" class="btn btn-primary" type="button">重新发布</button>${project.rollbackAvailable ? '<button id="rollback-btn" class="btn btn-ghost" type="button">回滚上一版本</button>' : ''}<button id="unpublish-btn" type="button" class="btn btn-danger">取消发布</button>`
          : `<button id="publish-btn" class="btn btn-primary" type="button" ${project.review?.state === 'confirmed' ? '' : 'disabled'}>发布站点</button>${project.review?.state === 'confirmed' ? '' : '<p class="small muted">发布前需先在「生成与预览」确认网站，确认后这里可一键发布。<button class="btn btn-ghost btn-small" type="button" data-goto-generate>去预览确认</button></p>'}`}
      </div>
      <p id="publish-error" role="alert"></p>
    </section>
    <section class="card health-card">
      <div class="card-header"><h2>站点健康</h2>
        <button id="health-btn" type="button" class="btn btn-ghost">刷新检查</button>
      </div>
      <div id="health-content" aria-live="polite">${healthHtml(null)}</div>
    </section>
    <section class="card" id="domain-card">
      <h2>自定义域名</h2>
      <div id="domain-body" aria-live="polite"></div>
    </section>
    <section class="card" id="services-card">
      <h2>数据导出与月度报告</h2>
      <p class="muted small">导出包含项目资料、站点内容、图片（base64 内嵌）与全部询盘，JSON 格式，随时可下载带走。</p>
      <div class="actions">
        <button id="export-btn" class="btn btn-ghost" type="button">导出我的数据（JSON）</button>
        <label class="field" style="min-width:160px"><span>报告月份</span>
          <input id="report-month" type="month" value="${new Date().toISOString().slice(0, 7)}"></label>
        <button id="report-btn" class="btn btn-ghost" type="button">生成月度报告</button>
      </div>
      <div id="report-body" aria-live="polite"></div>
      <h3>续费与到期</h3>
      <div id="renewal-body" aria-live="polite"></div>
    </section>`;
  const active = () => version === panelVersion && body.isConnected && state.project?.id === project.id;
  body.querySelector('[data-goto-generate]')?.addEventListener('click',()=>{state.tab='generate';renderProject();});
  const healthButton = body.querySelector('#health-btn');
  const healthContent = body.querySelector('#health-content');
  async function loadHealth() {
    healthButton.disabled = true;
    healthContent.setAttribute('aria-busy', 'true');
    try {
      const health = await api(`/api/projects/${encodeURIComponent(project.id)}/health`);
      if (active()) healthContent.innerHTML = healthHtml(health);
    } catch (error) {
      if (active()) healthContent.innerHTML = `<p role="alert">健康检查失败：${esc(errorText(error))}</p>`;
    } finally {
      if (active()) {
        healthButton.disabled = false;
        healthContent.removeAttribute('aria-busy');
      }
    }
  }
  let busy = false;
  async function changePublication(action) {
    if (busy) return;
    busy = true;
    const buttons = [...body.querySelectorAll('.publish-card button')];
    buttons.forEach(button => { button.disabled = true; });
    const feedback = body.querySelector('#publish-error');
    feedback.textContent = '';
    try {
      const result = await post(`/api/projects/${encodeURIComponent(project.id)}/${action}`, {});
      if (!result?.project) throw new Error('服务未返回项目数据，请刷新确认发布状态');
      if (!active()) return;
      state.project = result.project;
      toast(action === 'unpublish' ? '已取消发布' : action === 'rollback' ? '已回滚到上一版本' : '发布成功');
      renderPublish(body);
    } catch (error) {
      if (active()) feedback.textContent = errorText(error);
    } finally {
      busy = false;
      if (active()) buttons.forEach(button => { button.disabled = false; });
    }
  }
  body.querySelector('#slug-rename-btn')?.addEventListener('click', async () => {
    const input = body.querySelector('#slug-input');
    const next = String(input?.value || '').trim().toLowerCase();
    const errorEl = body.querySelector('#slug-error');
    if (!next || next === project.slug) return;
    const button = body.querySelector('#slug-rename-btn');
    button.disabled = true;
    try {
      const result = await api(`/api/projects/${encodeURIComponent(project.id)}`, {
        method: 'PATCH', body: JSON.stringify({ slug: next }) });
      if (!result?.project) throw new Error('服务未返回项目数据，请刷新确认站点地址');
      if (!active()) return;
      state.project = result.project;
      toast('站点地址已修改，旧地址会自动跳转；请重新生成并确认后再发布');
      renderProject();
    } catch (error) {
      if (errorEl) errorEl.textContent = errorText(error);
      button.disabled = false;
    }
  });
  body.querySelector('#publish-btn')?.addEventListener('click', () => changePublication('publish'));
  body.querySelector('#republish-btn')?.addEventListener('click', () => changePublication('publish'));
  body.querySelector('#unpublish-btn')?.addEventListener('click', () => changePublication('unpublish'));
  body.querySelector('#rollback-btn')?.addEventListener('click', () => changePublication('rollback'));
  healthButton.addEventListener('click', loadHealth);
  void loadHealth();
  // ---- custom domain / export / monthly report / renewal (P1) ----
  const domainBody = body.querySelector('#domain-body');
  function renderDomain(domain) {
    if (!domainBody) return;
    if (!domain) {
      domainBody.innerHTML = `
        <p class="muted small">绑定您自己的域名（如 www.example.com）。绑定后按提示添加 DNS 记录并验证；验证通过前站点继续通过平台地址访问。</p>
        <div class="row">
          <input id="domain-input" placeholder="www.example.com" autocomplete="off" style="flex:1;min-width:200px">
          <button id="domain-bind" class="btn btn-primary" type="button">绑定域名</button>
        </div><p id="domain-error" role="alert"></p>`;
      domainBody.querySelector('#domain-bind')?.addEventListener('click', async () => {
        const value = domainBody.querySelector('#domain-input').value.trim();
        try {
          const r = await api(`/api/projects/${encodeURIComponent(project.id)}/domain`,
            { method: 'PUT', body: JSON.stringify({ domain: value }) });
          state.project.domain = r.domain;
          renderDomain(r.domain);
          toast('域名已绑定，请按提示添加 DNS 记录');
        } catch (error) {
          domainBody.querySelector('#domain-error').textContent = errorText(error);
        }
      });
      return;
    }
    const records = (domain.instructions?.records || []).map(r => `
      <li><strong>${esc(r.type)}</strong> 主机记录 <code>${esc(r.host)}</code> → 值 <code>${esc(r.value)}</code>
      <span class="muted small">（${esc(r.purpose)}）</span></li>`).join('');
    domainBody.innerHTML = `
      <dl class="detail-list">
        <dt>域名</dt><dd>${esc(domain.domain)}</dd>
        <dt>状态</dt><dd>${esc(domain.stateLabel || domain.state)}</dd>
        ${domain.lastCheckNote ? `<dt>最近检查</dt><dd>${esc(domain.lastCheckNote)}</dd>` : ''}
      </dl>
      <p class="muted small">请在您的域名服务商处添加以下 DNS 记录：</p>
      <ul>${records}</ul>
      <p class="muted small">${esc(domain.instructions?.note || '')}</p>
      <div class="actions">
        <button id="domain-verify" class="btn btn-primary" type="button">我已添加，立即验证</button>
        <button id="domain-unbind" class="btn btn-danger" type="button">解绑</button>
      </div><p id="domain-error" role="alert"></p>`;
    domainBody.querySelector('#domain-verify')?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      try {
        const r = await post(`/api/projects/${encodeURIComponent(project.id)}/domain/verify`, {});
        state.project.domain = r.domain;
        renderDomain(r.domain);
        toast(r.verified ? '域名验证通过' : '尚未验证通过，请看最近检查说明', !r.verified);
      } catch (error) {
        domainBody.querySelector('#domain-error').textContent = errorText(error);
        e.target.disabled = false;
      }
    });
    domainBody.querySelector('#domain-unbind')?.addEventListener('click', async () => {
      try {
        await api(`/api/projects/${encodeURIComponent(project.id)}/domain`, { method: 'DELETE' });
        state.project.domain = null;
        renderDomain(null);
        toast('域名已解绑');
      } catch (error) { toast(errorText(error), true); }
    });
  }
  renderDomain(project.domain || null);

  body.querySelector('#export-btn')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(project.id)}/export`,
        { credentials: 'same-origin' });
      if (!response.ok) throw new Error(`导出失败（${response.status}）`);
      const blob = await response.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `siteatlas-export-${project.slug}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      toast('数据已导出');
    } catch (error) { toast(errorText(error), true); }
    finally { e.target.disabled = false; }
  });

  body.querySelector('#report-btn')?.addEventListener('click', async () => {
    const month = body.querySelector('#report-month')?.value || '';
    const reportBody = body.querySelector('#report-body');
    reportBody.textContent = '正在生成报告…';
    try {
      const { report } = await api(
        `/api/projects/${encodeURIComponent(project.id)}/report?month=${encodeURIComponent(month)}`);
      const geo = report.geo?.status === 'connected'
        ? `已开通（镜像同步 ${esc(dateText(report.geo.syncedAt))}，品牌提及 ${esc(report.geo.brandMentions ?? '—')}，引用 ${esc(report.geo.citations ?? '—')}）`
        : `未开通：${esc(report.geo?.reason || '')}。报告不含示例或估算数据。`;
      reportBody.innerHTML = `
        <dl class="detail-list">
          <dt>月份</dt><dd>${esc(report.month)}</dd>
          <dt>托管状态</dt><dd>${esc(report.hosting.health.status)}${report.hosting.published ? `，已发布（${esc(dateText(report.hosting.publishedAt))}）` : '，尚未发布'}</dd>
          <dt>本月询盘</dt><dd>${esc(report.inquiries.total)} 条（累计 ${esc(report.inquiries.cumulativeTotal)} 条）</dd>
          <dt>本月生成</dt><dd>${esc(report.generation.jobsInMonth)} 次，成功 ${esc(report.generation.succeeded)}，失败 ${esc(report.generation.failed)}</dd>
          <dt>GEO</dt><dd>${geo}</dd>
          <dt>SEO</dt><dd>${report.seo?.status === 'ok'
            ? `健康分 ${esc(report.seo.score ?? '—')}/100（${esc(report.seo.checks?.pass ?? 0)} 项通过、${esc(report.seo.checks?.warn ?? 0)} 项待优化、${esc(report.seo.checks?.fail ?? 0)} 项需修复）；关键词排名未接入 Search Console，不含估算数据。`
            : '暂无 SEO 数据（尚未生成页面或未运行审计），不含估算数据。'}</dd>
          <dt>续费状态</dt><dd>${esc(report.renewal?.statusLabel || '—')}${report.renewal?.expiresAt ? `，到期 ${esc(dateText(report.renewal.expiresAt))}` : ''}</dd>
        </dl>`;
    } catch (error) {
      reportBody.innerHTML = `<p role="alert">报告生成失败：${esc(errorText(error))}</p>`;
    }
  });

  const renewalBody = body.querySelector('#renewal-body');
  function renderRenewal(renewal) {
    if (!renewalBody) return;
    const pending = renewal?.status === 'pending_confirmation';
    renewalBody.innerHTML = `
      <dl class="detail-list">
        <dt>状态</dt><dd>${esc(renewal?.statusLabel || '暂无记录')}</dd>
        <dt>到期日</dt><dd>${renewal?.expiresAt ? esc(dateText(renewal.expiresAt)) : '无（体验开通）'}</dd>
        ${renewal?.daysRemaining !== null && renewal?.daysRemaining !== undefined
          ? `<dt>剩余天数</dt><dd>${esc(renewal.daysRemaining)} 天${renewal.expiringSoon ? '（即将到期）' : ''}</dd>` : ''}
      </dl>
      <p class="muted small">${esc(renewal?.note || '')}</p>
      <div class="row">
        <select id="renewal-months" ${pending ? 'disabled' : ''} aria-label="续费周期">
          <option value="1">1 个月</option><option value="3">3 个月</option>
          <option value="6">6 个月</option><option value="12" selected>12 个月</option>
        </select>
        <button id="renewal-request" class="btn btn-ghost" type="button" ${pending ? 'disabled' : ''}>
          ${pending ? '续费申请待确认' : '提交续费申请'}</button>
      </div>`;
    renewalBody.querySelector('#renewal-request')?.addEventListener('click', async () => {
      try {
        const months = Number(renewalBody.querySelector('#renewal-months').value);
        const r = await post(`/api/projects/${encodeURIComponent(project.id)}/renewal`, { months });
        state.project.renewal = r.renewal;
        renderRenewal(r.renewal);
        toast('续费申请已提交，等待服务方确认');
      } catch (error) { toast(errorText(error), true); }
    });
  }
  renderRenewal(project.renewal || null);
}

function renderLeads(body) {
  const version = ++panelVersion;
  const projectId = state.project.id;
  body.innerHTML = `
    <section class="card">
      <div class="card-header"><h2>客户询盘</h2>
        <button id="leads-refresh" type="button" class="secondary">刷新</button>
      </div>
      <p class="muted">查看访客提交的采购需求与联系信息，安排后续跟进。</p>
      <div id="leads-content" aria-live="polite">正在加载询盘…</div>
    </section>`;
  const button = body.querySelector('#leads-refresh');
  const content = body.querySelector('#leads-content');
  const active = () => version === panelVersion && body.isConnected && state.project?.id === projectId;
  async function load() {
    button.disabled = true;
    content.setAttribute('aria-busy', 'true');
    try {
      const result = await api(`/api/projects/${encodeURIComponent(projectId)}/leads`); post('/api/notifications/read', {}).then(() => { state.unread = 0; }).catch(() => {});
      if (!active()) return;
      if (!Array.isArray(result?.leads)) throw new Error('询盘数据格式异常');
      const leads = result.leads.filter(item => item && typeof item === 'object');
      const timestamps = leads.map(lead => new Date(lead.createdAt).getTime()).filter(Number.isFinite);
      const latest = timestamps.length ? new Date(Math.max(...timestamps)) : null;
      content.innerHTML = `
        <div class="stats-grid">
          <div class="stat"><span>已加载询盘</span><strong>${leads.length}</strong></div>
          <div class="stat"><span>最近提交</span><strong>${esc(dateText(latest))}</strong></div>
        </div>
        ${leads.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="询盘列表">
          <table><thead><tr>
            <th scope="col">提交时间</th><th scope="col">公司</th>
            <th scope="col">联系人</th><th scope="col">邮箱</th>
            <th scope="col">国家 / 地区</th><th scope="col">产品线</th>
            <th scope="col">需求详情</th>
          </tr></thead><tbody>${leads.map(lead => `<tr>
            <td>${esc(dateText(lead.createdAt))}</td>
            <td>${cellText(lead.company)}</td><td>${cellText(lead.contactPerson)}</td>
            <td>${cellText(lead.email)}</td><td>${cellText(lead.countryRegion)}</td>
            <td>${cellText(lead.productLine)}</td>
            <td style="white-space:pre-wrap;overflow-wrap:anywhere">${cellText(lead.message)}</td>
          </tr>`).join('')}</tbody></table></div>` : `
          <div class="empty leads-empty">
            <h3>还没有收到询盘</h3>
            <p>访客通过站点询盘表单提交需求后，会在这里显示公司、联系方式和采购信息。</p>
            <ul><li>确认站点已发布且访问地址可用。</li>
              <li>检查产品介绍与询盘入口是否清晰。</li>
              <li>提交真实测试询盘后，点击刷新确认接收情况。</li></ul>
            <p class="muted">这里仅展示服务端返回的真实询盘。</p>
          </div>`}`;
    } catch (error) {
      if (active()) content.innerHTML = `<p role="alert">加载失败：${esc(errorText(error))}</p>`;
    } finally {
      if (active()) {
        button.disabled = false;
        content.removeAttribute('aria-busy');
      }
    }
  }
  button.addEventListener('click', load);
  void load();
}

const GEO_PLATFORMS = [
  ["doubao", "豆包"], ["kimi", "Kimi"], ["deepseek", "DeepSeek"],
  ["wenxin", "文心一言"], ["qianwen", "千问"], ["yuanbao", "元宝"]
];

function renderGeo(body) {
  const version = ++panelVersion;
  const projectId = state.project.id;
  const base = `/api/projects/${encodeURIComponent(projectId)}/geo`;
  const active = () => version === panelVersion && body.isConnected && state.project?.id === projectId;
  let preserved = { topic: "", month: "" };

  const arr = v => (Array.isArray(v) ? v : []);
  const obj = v => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const num = v => { const n = Number(v); return Number.isFinite(n) ? n : null; };
  const fmt = v => { const n = num(v); return n === null ? "—" : n.toLocaleString("zh-CN"); };
  const pct = v => {
    const n = num(v); if (n === null) return "—";
    return `${(Math.abs(n) <= 1 ? n * 100 : n).toFixed(1).replace(/\.0$/, "")}%`;
  };
  const pctVal = v => { const n = num(v); return n === null ? 0 : Math.min(100, Math.max(0, Math.abs(n) <= 1 ? n * 100 : n)); };
  const lines = v => arr(v).map(x => String(x ?? "").trim()).filter(Boolean);
  const splitLines = (v, commas) => String(v ?? "").split(commas ? /[\n,，、;；]+/ : /\n+/).map(s => s.trim()).filter(Boolean);
  const platformName = p => {
    const raw = String(p?.name || p?.platform || p?.id || "未知平台");
    const articleNames={zhihu:"知乎",xiaohongshu:"小红书",wechat:"微信公众号",baijiahao:"百家号",toutiao:"头条号"};
    return p?.platformName || articleNames[raw.toLowerCase()] || GEO_PLATFORMS.find(([id, name]) => id === raw.toLowerCase() || name === raw)?.[1] || raw;
  };

  // Defensive normalization: backend fields may nest under data/mirror/geo.
  function normalize(raw) {
    const geo = obj(raw?.geo || raw);
    const data = obj(geo.data || geo.mirror || geo);
    const config = obj(geo.config || data.config);
    const ledger = obj(geo.ledger || data.ledger || geo.points || data.points);
    const sentiment = obj(data.sentiment || geo.sentiment);
    const trend = arr(data.trend || data.trendData || geo.trend);
    const platforms = arr(data.platforms || geo.platformRows || (Array.isArray(geo.platforms) && geo.platforms[0]?.mentions !== undefined ? geo.platforms : []));
    const sum = (list, key) => list.reduce((s, x) => s + (num(x?.[key]) || 0), 0);
    const avg = (list, key) => {
      const vals = list.map(x => num(x?.[key])).filter(v => v !== null);
      return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    };
    return {
      demo: geo.demo === true || geo.status === "demo" || data.demo === true,
      status: geo.status || (geo.demo ? "demo" : ""),
      provider: geo.provider || data.provider || "独角兽GEO",
      source: geo.source || data.source || "",
      syncedAt: geo.syncedAt || data.syncedAt || geo.lastSyncAt || null,
      brandMentions: num(geo.brandMentions ?? data.brandMentions ?? geo.mentions ?? data.mentions) ?? (platforms.length ? sum(platforms, "mentions") : null),
      citations: num(geo.citations ?? data.citations ?? data.citationCount) ?? (platforms.length ? sum(platforms, "citations") : null),
      queries: num(geo.queries ?? data.queries ?? data.queryCount),
      visibility: num(geo.visibility ?? data.visibility ?? data.visibilityScore) ?? avg(trend, "visibility") ?? avg(platforms, "visibility"),
      config: {
        brandName: config.brandName || config.brand || "",
        keywords: lines(config.keywords),
        questions: lines(config.questions),
        competitors: lines(config.competitors),
        platforms: lines(config.platforms)
      },
      trend, platforms,
      competitors: arr(data.competitors || geo.competitorRows),
      citationSources: arr(data.citationSources || data.sources || geo.citationSources),
      sentiment,
      questions: arr(data.questions || geo.questionRows),
      ledger: {
        quota: num(ledger.quota ?? ledger.total),
        used: num(ledger.used),
        balance: num(ledger.balance ?? ledger.remaining),
        entries: arr(ledger.entries || ledger.records)
      },
      articles: arr(geo.articles || data.articles),
      reports: arr(geo.reports || data.reports)
    };
  }

  function trendSvg(trend) {
    const pts = trend.filter(p => num(p?.mentions) !== null || num(p?.citations) !== null);
    if (pts.length < 2) return `<div class="geo-empty-inline">趋势数据不足，同步后将在这里显示提及与引用走势。</div>`;
    const W = 720, H = 240, L = 44, R = 16, T = 16, B = 34;
    const max = Math.max(1, ...pts.flatMap(p => [num(p.mentions) || 0, num(p.citations) || 0])) * 1.15;
    const x = i => L + (W - L - R) * (i / (pts.length - 1));
    const y = v => T + (H - T - B) * (1 - (num(v) || 0) / max);
    const line = key => pts.map((p, i) => `${x(i).toFixed(1)},${y(p[key]).toFixed(1)}`).join(" ");
    const area = `${L},${H - B} ${line("mentions")} ${x(pts.length - 1).toFixed(1)},${H - B}`;
    const grid = [0, .25, .5, .75, 1].map(f => {
      const gy = T + (H - T - B) * (1 - f);
      return `<line x1="${L}" y1="${gy}" x2="${W - R}" y2="${gy}" class="geo-grid"/><text x="${L - 8}" y="${gy + 4}" text-anchor="end" class="geo-axis">${Math.round(max * f)}</text>`;
    }).join("");
    const dots = (key, cls) => pts.map((p, i) =>
      `<circle cx="${x(i).toFixed(1)}" cy="${y(p[key]).toFixed(1)}" r="3" class="${cls}"><title>${esc(p.date || "")} ${key === "mentions" ? "提及" : "引用"} ${esc(fmt(p[key]))}</title></circle>`).join("");
    const labelIdx = [...new Set([0, Math.floor((pts.length - 1) / 2), pts.length - 1])];
    const labels = labelIdx.map(i =>
      `<text x="${x(i).toFixed(1)}" y="${H - 10}" text-anchor="${i === 0 ? "start" : i === pts.length - 1 ? "end" : "middle"}" class="geo-axis">${esc(String(pts[i].date || "").slice(5) || pts[i].date || "")}</text>`).join("");
    return `<svg class="geo-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="品牌提及与引用趋势折线图">
      ${grid}<polygon points="${area}" class="geo-area"/>
      <polyline points="${line("mentions")}" class="geo-line geo-line-mentions"/>
      <polyline points="${line("citations")}" class="geo-line geo-line-citations"/>
      ${dots("mentions", "geo-dot-mentions")}${dots("citations", "geo-dot-citations")}${labels}</svg>
      <div class="geo-legend"><span><i class="geo-swatch geo-swatch-mentions"></i>品牌提及</span><span><i class="geo-swatch geo-swatch-citations"></i>引用次数</span></div>`;
  }

  function sentimentHtml(s) {
    const pos = num(s.positive) || 0, neu = num(s.neutral) || 0, neg = num(s.negative) || 0;
    const total = pos + neu + neg;
    if (!total && num(s.score) === null) return `<div class="geo-empty-inline">暂无情感数据，同步后显示正 / 中 / 负分布。</div>`;
    const frac = v => total ? v / total : 0;
    const C = 2 * Math.PI * 52;
    let offset = 0;
    const seg = (v, cls) => {
      const len = frac(v) * C;
      const el = `<circle cx="70" cy="70" r="52" class="geo-donut-seg ${cls}" stroke-dasharray="${Math.max(0, len - 2).toFixed(1)} ${(C - len + 2).toFixed(1)}" stroke-dashoffset="${(-offset).toFixed(1)}"/>`;
      offset += len; return el;
    };
    const bar = (label, v, cls) => `<div class="geo-bar-row"><span>${label}</span>
      <div class="geo-bar"><i class="${cls}" style="width:${(frac(v) * 100).toFixed(1)}%"></i></div>
      <strong>${total ? pct(frac(v)) : "—"}</strong></div>`;
    const keywords = lines(s.keywords);
    return `<div class="geo-sentiment">
      <svg class="geo-donut" viewBox="0 0 140 140" role="img" aria-label="情感分布环形图">
        <circle cx="70" cy="70" r="52" class="geo-donut-bg"/>
        ${seg(pos, "geo-seg-pos")}${seg(neu, "geo-seg-neu")}${seg(neg, "geo-seg-neg")}
        <text x="70" y="68" text-anchor="middle" class="geo-donut-score">${esc(num(s.score) === null ? "—" : String(Math.round(num(s.score))))}</text>
        <text x="70" y="88" text-anchor="middle" class="geo-axis">情感分</text></svg>
      <div class="geo-sentiment-side">
        ${bar("正面", pos, "geo-fill-pos")}${bar("中性", neu, "geo-fill-neu")}${bar("负面", neg, "geo-fill-neg")}
        ${keywords.length ? `<div class="geo-keywords">${keywords.map(k => `<span class="chip">${esc(k)}</span>`).join("")}</div>` : ""}
      </div></div>`;
  }

  const emptyRow = (cols, text) => `<tr><td colspan="${cols}" class="muted">${esc(text)}</td></tr>`;

  function draw(g) {
    const cfg = g.config;
    const selected = new Set(cfg.platforms.map(p => p.toLowerCase()));
    const isChecked = ([id, name]) => !cfg.platforms.length || selected.has(id) || selected.has(name.toLowerCase());
    const maxShare = Math.max(1, ...g.competitors.map(c => pctVal(c.share)));
    const maxCite = Math.max(1, ...g.citationSources.map(c => num(c.count) || 0));
    const quotaPct = g.ledger.quota ? Math.min(100, ((g.ledger.used || 0) / g.ledger.quota) * 100) : 0;
    const now = new Date();
    const defaultMonth = preserved.month || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const typeLabel = t => ({ sync: "数据同步", article: "文章草稿", report: "月度报告", grant: "额度发放", recharge: "充值", deduct: "扣减", refund: "退回" }[t] || t || "积分变动");
    const statusLabel = s => ({ draft: "草稿", ready: "待发布", published: "已发布", pending: "生成中" }[s] || s || "草稿");

    body.innerHTML = `<div class="geo-wrap">
      <section class="card geo-head">
        <div class="row row-between geo-head-row"><div>
          <h2>GEO 监测与报告</h2>
          <p class="muted small">监测品牌在 AI 搜索回答中的提及与引用 · 数据源：${esc(g.provider)}${g.source ? `（${esc(g.source)}）` : ""}${g.syncedAt ? ` · 最近同步 ${esc(dateText(g.syncedAt))}` : ""}</p>
        </div><div class="geo-head-actions">
          <span class="chip ${g.demo ? "chip-warn" : "chip-ok"}">${g.demo ? "演示模式" : "已接通"}</span>
          <button class="btn btn-ghost btn-small" type="button" id="geo-sync">立即同步</button>
        </div></div>
        ${g.demo ? `<div class="geo-demo-banner" role="note"><strong>演示数据</strong><span>演示数据 · 未接通独角兽GEO，配置 API key 后自动切换真实数据。下方数字仅用于预览界面效果，请勿用于经营决策。</span></div>` : ""}
      </section>

      <section class="geo-kpis" aria-label="GEO 核心指标">
        ${[["品牌提及", fmt(g.brandMentions), g.queries !== null ? `监测问题 ${fmt(g.queries)} 个` : "AI 回答中出现次数"],
           ["引用次数", fmt(g.citations), "官网 / 内容被引为来源"],
           ["可见度", pct(g.visibility), "提及覆盖与排名综合"],
           ["情感分", num(g.sentiment.score) === null ? "—" : String(Math.round(num(g.sentiment.score))), "越高代表口碑越正面"]
          ].map(([label, value, hint]) => `<article class="card geo-kpi"><span class="muted small">${label}</span><strong>${esc(value)}</strong><span class="muted small">${esc(hint)}</span></article>`).join("")}
      </section>

      <section class="card"><div class="row row-between"><h3>提及与引用趋势</h3><span class="muted small">按日</span></div>${trendSvg(g.trend)}</section>

      <div class="geo-cols">
        <section class="card"><h3>各平台表现</h3><div class="table-wrap geo-table-wrap"><table class="table geo-table">
          <thead><tr><th>平台</th><th>提及</th><th>引用</th><th>平均排名</th><th>可见度</th></tr></thead>
          <tbody>${g.platforms.length ? g.platforms.map(p => `<tr><td><strong>${esc(platformName(p))}</strong></td>
            <td>${esc(fmt(p.mentions))}</td><td>${esc(fmt(p.citations))}</td>
            <td>${num(p.avgRank) === null ? "—" : esc(num(p.avgRank).toFixed(1))}</td><td>${esc(pct(p.visibility))}</td></tr>`).join("")
            : emptyRow(5, "暂无平台数据，同步后显示。")}</tbody></table></div></section>

        <section class="card"><h3>竞品提及份额</h3>
          ${g.competitors.length ? g.competitors.map(c => `<div class="geo-bar-row geo-comp-row">
            <span title="${esc(c.name || "")}">${esc(c.name || "未命名")}</span>
            <div class="geo-bar"><i class="geo-fill-comp" style="width:${(pctVal(c.share) / maxShare * 100).toFixed(1)}%"></i></div>
            <strong>${esc(pct(c.share))}</strong><span class="muted small">${esc(fmt(c.mentions))} 次</span></div>`).join("")
            : `<div class="geo-empty-inline">暂无竞品数据，在下方配置竞品后同步可见。</div>`}
        </section>
      </div>

      <div class="geo-cols">
        <section class="card"><h3>引用来源</h3>
          ${g.citationSources.length ? `<ul class="geo-sources">${g.citationSources.map(c => {
            const url = safeSiteUrl(c.url || "");
            return `<li><div class="geo-source-main">
              ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(c.name || url)}</a>` : `<span>${esc(c.name || "未知来源")}</span>`}
              ${c.isOwn ? `<span class="chip chip-ok">本站</span>` : ""}
              <span class="muted small geo-source-count">引用 ${esc(fmt(c.count))} 次</span></div>
              <div class="geo-bar"><i class="${c.isOwn ? "geo-fill-pos" : "geo-fill-comp"}" style="width:${((num(c.count) || 0) / maxCite * 100).toFixed(1)}%"></i></div></li>`;
          }).join("")}</ul>` : `<div class="geo-empty-inline">暂无引用来源，同步后显示 AI 回答引用的站点。</div>`}
        </section>
        <section class="card"><h3>情感分析</h3>${sentimentHtml(g.sentiment)}</section>
      </div>

      <section class="card"><h3>监测问题表现</h3><div class="table-wrap geo-table-wrap"><table class="table geo-table">
        <thead><tr><th>监测问题</th><th>提及次数</th><th>是否被引用</th></tr></thead>
        <tbody>${g.questions.length ? g.questions.map(q => `<tr><td>${esc(q.question || q.text || "—")}</td>
          <td>${esc(fmt(q.mentions))}</td>
          <td>${q.cited === true || num(q.cited) > 0 ? `<span class="chip chip-ok">已引用${num(q.cited) > 0 ? ` ${esc(fmt(q.cited))} 次` : ""}</span>` : `<span class="muted">未引用</span>`}</td></tr>`).join("")
          : emptyRow(3, "暂无监测问题，在下方配置后同步可见。")}</tbody></table></div></section>

      <section class="card"><h3>监测配置</h3>
        <p class="muted small">每行填写一项。保存后下一次同步按新配置监测。</p>
        <form id="geo-config-form" class="geo-form">
          <label class="field"><span>品牌名</span><input id="geo-brand" type="text" value="${esc(cfg.brandName)}" placeholder="例如：蓝枫家居" autocomplete="off"></label>
          <label class="field"><span>关键词（每行一个）</span><textarea id="geo-keywords" rows="3" placeholder="品牌词&#10;产品词">${esc(cfg.keywords.join("\n"))}</textarea></label>
          <label class="field geo-form-wide"><span>监测问题（每行一个）</span><textarea id="geo-questions" rows="4" placeholder="苏州哪家全屋定制比较好？">${esc(cfg.questions.join("\n"))}</textarea></label>
          <label class="field"><span>竞品（每行一个）</span><textarea id="geo-competitors" rows="3" placeholder="竞品品牌名">${esc(cfg.competitors.join("\n"))}</textarea></label>
          <fieldset class="field geo-form-wide geo-platforms"><legend>监测平台</legend>
            <div class="geo-checks">${GEO_PLATFORMS.map(p => `<label class="geo-check">
              <input type="checkbox" name="geo-platform" value="${esc(p[0])}"${isChecked(p) ? " checked" : ""}><span>${esc(p[1])}</span></label>`).join("")}</div>
          </fieldset>
          <div class="geo-form-actions"><button class="btn btn-primary" type="submit" id="geo-config-save">保存配置</button>
          <span class="muted small" id="geo-config-msg" aria-live="polite"></span></div>
        </form></section>

      <section class="card"><h3>文章草稿</h3>
        <p class="muted small">输入选题，一次生成豆包 / Kimi / DeepSeek / 文心一言 / 千问等平台适配的草稿。我们只出草稿不代发，请审核后自行发布到各平台。</p>
        <div class="geo-inline-form">
          <input id="geo-topic" type="text" value="${esc(preserved.topic)}" placeholder="选题，例如：全屋定制避坑指南" aria-label="文章选题">
          <button class="btn btn-primary" type="button" id="geo-article-gen">生成草稿</button>
        </div>
        <div id="geo-articles">${g.articles.length ? g.articles.map((a, i) => `
          <details class="geo-draft"${i === 0 ? " open" : ""}>
            <summary><span class="chip">${esc(platformName(a))}</span><strong>${esc(a.title || "未命名草稿")}</strong>
              <span class="muted small">${esc(statusLabel(a.status))}${a.createdAt ? ` · ${esc(dateText(a.createdAt))}` : ""}</span></summary>
            <div class="geo-draft-body"><p>${esc(a.body || a.content || "（草稿内容为空）")}</p>
              <button class="btn btn-ghost btn-small" type="button" data-geo-copy="${i}">复制全文</button></div>
          </details>`).join("") : `<div class="geo-empty-inline">还没有草稿，输入选题后点击「生成草稿」。</div>`}
        </div></section>

      <div class="geo-cols">
        <section class="card"><h3>月度报告</h3>
          <div class="geo-inline-form">
            <input id="geo-month" type="month" value="${esc(defaultMonth)}" aria-label="报告月份">
            <button class="btn btn-primary" type="button" id="geo-report-gen">生成报告</button>
          </div>
          <div id="geo-reports">${g.reports.length ? g.reports.map((r, i) => `
            <details class="geo-draft"${i === 0 ? " open" : ""}>
              <summary><strong>${esc(r.month || "月度报告")}</strong>
                ${r.demo ? `<span class="chip chip-warn">演示</span>` : ""}
                <span class="muted small">${r.createdAt ? esc(dateText(r.createdAt)) : ""}</span></summary>
              <div class="geo-draft-body"><p>${esc(r.summary || r.content || "（报告内容为空）")}</p></div>
            </details>`).join("") : `<div class="geo-empty-inline">还没有月度报告，选择月份后点击「生成报告」。</div>`}
          </div></section>

        <section class="card"><h3>积分账本</h3>
          <div class="geo-ledger-head">
            <div><span class="muted small">剩余额度</span><strong>${esc(fmt(g.ledger.balance ?? (g.ledger.quota !== null ? g.ledger.quota - (g.ledger.used || 0) : null)))}</strong></div>
            <div><span class="muted small">已用 / 总额度</span><strong>${esc(fmt(g.ledger.used))} / ${esc(fmt(g.ledger.quota))}</strong></div>
          </div>
          <div class="progress geo-quota" role="progressbar" aria-label="积分使用进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(quotaPct)}">
            <div style="width:${quotaPct.toFixed(1)}%"></div></div>
          <p class="muted small">同步、生成草稿与报告会消耗积分${g.demo ? "（演示模式下为演示账目）" : ""}。</p>
          <div class="table-wrap geo-table-wrap"><table class="table geo-table">
            <thead><tr><th>时间</th><th>类型</th><th>积分</th><th>说明</th></tr></thead>
            <tbody>${g.ledger.entries.length ? g.ledger.entries.map(e => `<tr>
              <td class="muted small">${esc(dateText(e.at || e.createdAt))}</td>
              <td>${esc(typeLabel(e.type))}${e.demo ? ` <span class="chip chip-warn">演示</span>` : ""}</td>
              <td class="${num(e.points) < 0 ? "geo-points-neg" : "geo-points-pos"}">${num(e.points) === null ? "—" : `${num(e.points) > 0 ? "+" : ""}${esc(fmt(e.points))}`}</td>
              <td class="muted">${esc(e.note || "—")}</td></tr>`).join("")
              : emptyRow(4, "暂无积分流水。")}</tbody></table></div>
        </section>
      </div>
      <p class="geo-error" id="geo-error" role="alert"></p>
    </div>`;
    bind(g);
  }

  function setBusy(button, busy, label) {
    if (!button) return;
    if (busy) { button.dataset.label = button.textContent; button.textContent = label || "处理中…"; }
    else if (button.dataset.label) button.textContent = button.dataset.label;
    button.disabled = busy;
  }
  function showError(error) {
    const node = body.querySelector("#geo-error");
    if (node) node.textContent = errorText(error);
    toast(errorText(error), true);
  }
  function captureInputs() {
    preserved = {
      topic: body.querySelector("#geo-topic")?.value || preserved.topic,
      month: body.querySelector("#geo-month")?.value || preserved.month
    };
  }

  async function reload() {
    const raw = await api(base);
    if (!active()) return;
    state.geo = raw;
    draw(normalize(raw));
  }

  function bind(g) {
    body.querySelector("#geo-sync")?.addEventListener("click", async event => {
      const button = event.currentTarget; captureInputs(); setBusy(button, true, "同步中…");
      try {
        const result = await post(`${base}/sync`, {});
        if (!active()) return;
        toast(result?.demo || g.demo ? "已同步演示数据" : "同步完成");
        if (result && (result.data || result.config || result.status)) { state.geo = result; draw(normalize(result)); }
        else await reload();
      } catch (error) { if (active()) { showError(error); setBusy(button, false); } }
    });

    body.querySelector("#geo-config-form")?.addEventListener("submit", async event => {
      event.preventDefault(); captureInputs();
      const button = body.querySelector("#geo-config-save");
      const payload = {
        brandName: body.querySelector("#geo-brand").value.trim(),
        keywords: splitLines(body.querySelector("#geo-keywords").value, true),
        questions: splitLines(body.querySelector("#geo-questions").value, false),
        competitors: splitLines(body.querySelector("#geo-competitors").value, true),
        platforms: [...body.querySelectorAll('input[name="geo-platform"]:checked')].map(i => i.value)
      };
      setBusy(button, true, "保存中…");
      try {
        const result = await api(`${base}/config`, { method: "PUT", body: JSON.stringify(payload) });
        if (!active()) return;
        toast("GEO 配置已保存");
        if (result && (result.data || result.config || result.status)) { state.geo = result; draw(normalize(result)); }
        else await reload();
      } catch (error) { if (active()) { showError(error); setBusy(button, false); } }
    });

    body.querySelector("#geo-article-gen")?.addEventListener("click", async event => {
      const button = event.currentTarget; captureInputs();
      const topic = preserved.topic.trim();
      if (!topic) { showError(new Error("请先输入文章选题")); body.querySelector("#geo-topic")?.focus(); return; }
      setBusy(button, true, "生成中…");
      try {
        const result = await post(`${base}/articles`, { topic });
        if (!active()) return;
        const fresh = arr(result?.articles || result?.drafts || (result?.article ? [result.article] : []));
        toast(fresh.length ? `已生成 ${fresh.length} 篇平台草稿（只出草稿，不代发）` : "草稿已生成");
        if (result && (result.data || result.config || result.status)) { state.geo = result; draw(normalize(result)); }
        else if (fresh.length) draw({ ...g, articles: [...fresh, ...g.articles] });
        else await reload();
      } catch (error) { if (active()) { showError(error); setBusy(button, false); } }
    });

    body.querySelector("#geo-report-gen")?.addEventListener("click", async event => {
      const button = event.currentTarget; captureInputs();
      const month = preserved.month;
      if (!/^\d{4}-\d{2}$/.test(month || "")) { showError(new Error("请选择报告月份")); return; }
      setBusy(button, true, "生成中…");
      try {
        const result = await post(`${base}/report`, { month });
        if (!active()) return;
        const fresh = arr(result?.reports || (result?.report ? [result.report] : []));
        toast("月度报告已生成");
        if (result && (result.data || result.config || result.status)) { state.geo = result; draw(normalize(result)); }
        else if (fresh.length) draw({ ...g, reports: [...fresh, ...g.reports] });
        else await reload();
      } catch (error) { if (active()) { showError(error); setBusy(button, false); } }
    });

    body.querySelectorAll("[data-geo-copy]").forEach(button => {
      button.addEventListener("click", async () => {
        const article = g.articles[Number(button.dataset.geoCopy)];
        const text = [article?.title, article?.body || article?.content].filter(Boolean).join("\n\n");
        try {
          if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
          else {
            const ta = document.createElement("textarea");
            ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
            document.body.appendChild(ta); ta.select();
            document.execCommand("copy"); ta.remove();
          }
          toast("草稿已复制，请到对应平台粘贴发布");
        } catch { toast("复制失败，请手动选中文本复制", true); }
      });
    });
  }

  body.innerHTML = `<section class="card" aria-busy="true">
    <div class="row row-between"><div><h2>GEO 监测与报告</h2>
    <p class="muted small">监测品牌在 AI 搜索回答中的提及与引用（数据源：独角兽GEO）。</p></div>
    <span class="chip">读取中</span></div>
    <div class="geo-loading"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>
    <p class="muted small">正在读取 GEO 数据…</p></section>`;

  void (async () => {
    try { await reload(); }
    catch (error) {
      if (!active()) return;
      body.innerHTML = `<section class="card"><h2>GEO 监测与报告</h2>
        <div class="empty geo-empty"><h3>GEO 数据加载失败</h3>
        <p role="alert">${esc(errorText(error))}</p>
        <p class="muted">请检查网络后重试；若持续失败，可能是服务尚未配置。</p>
        <button class="btn btn-primary" type="button" id="geo-retry">重新加载</button></div></section>`;
      body.querySelector("#geo-retry")?.addEventListener("click", () => { if (active()) renderGeo(body); });
    }
  })();
}

// SEO tab: audit of the published / generated pages, keyword config,
// one-click fixes (preview diff -> confirm applies to the draft only),
// and a content checker. Search Console is not connected, so no
// ranking / click numbers are ever shown or estimated.
function renderSeo(body) {
  const version = ++panelVersion;
  const projectId = state.project.id;
  const base = `/api/projects/${encodeURIComponent(projectId)}/seo`;
  const active = () => version === panelVersion && body.isConnected && state.project?.id === projectId;
  let preserved = { keywords: null, title: "", keyword: "", content: "" };
  let contentResult = null;
  let fixNote = "";

  const arr = v => (Array.isArray(v) ? v : []);
  const obj = v => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const num = v => { const n = Number(v); return Number.isFinite(n) ? n : null; };
  const STATUS = {
    pass: ["通过", "chip-ok"], warn: ["待优化", "chip-warn"], fail: ["需修复", "chip-bad"]
  };
  const statusChip = status => {
    const [label, cls] = STATUS[status] || [status || "未知", ""];
    return `<span class="chip ${cls}">${esc(label)}</span>`;
  };
  const FIELD_LABEL = {
    title: "页面标题", metaDescription: "Meta 描述", h1: "H1 标题",
    canonical: "Canonical 规范链接", ogTitle: "og:title", ogDescription: "og:description",
    ogUrl: "og:url", ogType: "og:type", structuredData: "结构化数据 (JSON-LD)",
    imageAlt: "图片 Alt 文本", lang: "页面语言", viewport: "移动端 Viewport",
    sitemap: "Sitemap 清单", robots: "Robots.txt",
    hreflang: "多语言 hreflang", internalLink: "内链建议（草稿）"
  };
  const formatValue = value => {
    if (value === null || value === undefined || value === "") return "（无）";
    if (Array.isArray(value)) return value.map(item =>
      (item && typeof item === "object" ? JSON.stringify(item) : String(item))).join("\n");
    if (typeof value === "object") return JSON.stringify(value, null, 2);
    return String(value);
  };

  function normalize(raw) {
    const data = obj(raw?.seo || raw);
    const audit = obj(data.audit);
    const provider = obj(data.keywordProvider);
    return {
      source: data.source || "none",
      sourceLabel: data.sourceLabel || "尚未生成页面",
      siteUrl: data.siteUrl || audit.siteUrl || "",
      score: num(data.score ?? audit.score),
      summary: obj(data.summary || audit.summary),
      checks: arr(data.checks || audit.checks),
      pages: arr(data.pages || audit.pages),
      keywords: arr(data.keywords || data.config?.keywords),
      provider: {
        status: provider.status || "not_connected",
        configured: provider.configured === true,
        note: provider.note || "未接入 Google Search Console，本页不包含排名/点击数据，不做估算。",
        rankings: arr(provider.rankings)
      },
      pendingFixes: data.pendingFixes || null,
      lastAudit: data.lastAudit || null,
      lastFixes: data.lastFixes || null,
      draftNote: data.draft?.note || ""
    };
  }

  function scoreRing(score) {
    const value = score === null ? 0 : Math.max(0, Math.min(100, score));
    const r = 52;
    const c = 2 * Math.PI * r;
    const cls = score === null ? "seo-ring-none"
      : value >= 80 ? "seo-ring-good" : value >= 50 ? "seo-ring-warn" : "seo-ring-bad";
    return `<svg class="seo-ring" viewBox="0 0 140 140" role="img"
      aria-label="SEO 健康分 ${score === null ? "暂无" : `${Math.round(value)} 分`}">
      <circle cx="70" cy="70" r="${r}" class="seo-ring-bg"/>
      <circle cx="70" cy="70" r="${r}" class="seo-ring-value ${cls}"
        stroke-dasharray="${(c * value / 100).toFixed(1)} ${c.toFixed(1)}"/>
      <text x="70" y="72" text-anchor="middle" class="seo-ring-score">${score === null ? "—" : Math.round(value)}</text>
      <text x="70" y="94" text-anchor="middle" class="seo-ring-label">健康分 / 100</text>
    </svg>`;
  }

  function capture() {
    preserved = {
      keywords: body.querySelector("#seo-keywords")?.value ?? preserved.keywords,
      title: body.querySelector("#seo-content-title")?.value ?? preserved.title,
      keyword: body.querySelector("#seo-content-keyword")?.value ?? preserved.keyword,
      content: body.querySelector("#seo-content-body")?.value ?? preserved.content
    };
  }

  function draw(raw) {
    if (!active()) return;
    capture();
    const d = normalize(raw);
    const summary = d.summary;
    const rank = { fail: 0, warn: 1, pass: 2 };
    const checks = [...d.checks].sort((a, b) => (rank[a.status] ?? 3) - (rank[b.status] ?? 3));
    const pending = d.pendingFixes && Array.isArray(d.pendingFixes.fixes) ? d.pendingFixes : null;
    const keywordsText = preserved.keywords !== null && preserved.keywords !== undefined
      ? preserved.keywords : d.keywords.join("\n");
    const contentKeyword = preserved.keyword || d.keywords[0] || "";

    body.innerHTML = `<div class="seo-wrap">
      <section class="card seo-head">
        <div class="row row-between seo-head-row"><div>
          <h2>SEO 优化</h2>
          <p class="muted small">审计${esc(d.sourceLabel)}的标题、描述、结构化数据、站内链接等搜索可见性问题，一键修复先预览、确认后写入草稿。</p>
        </div><div class="seo-head-actions">
          <span class="chip">${esc(d.sourceLabel)}</span>
          <button class="btn btn-ghost btn-small" type="button" id="seo-audit">重新审计</button>
          <button class="btn btn-primary btn-small" type="button" id="seo-fix-preview">一键修复</button>
        </div></div>
        ${d.provider.status !== "connected" ? `<div class="seo-banner" role="note">
          <strong>未接入 Search Console</strong>
          <span>${esc(d.provider.note)}下方只展示本站页面自身的审计结果，不显示关键词排名、点击或曝光。</span>
        </div>` : ""}
        ${d.lastAudit ? `<p class="muted small seo-last-audit">上次审计：${esc(dateText(d.lastAudit.at))} · 健康分 ${esc(d.lastAudit.score ?? "—")} · 审计 ${esc(d.lastAudit.pageCount ?? 0)} 页</p>` : ""}
      </section>

      <section class="seo-kpis" aria-label="SEO 核心指标">
        <article class="card seo-score-card">${scoreRing(d.score)}
          <div><strong>${d.pages.length ? `已审计 ${d.pages.length} 页` : "尚未生成页面"}</strong>
          <p class="muted small">${d.pages.length
            ? "分数由下方检查项通过情况计算，先处理「需修复」项。"
            : "先在「生成与预览」生成网站，再回来审计；当前分数为无页面时的审计结果。"}</p></div>
        </article>
        ${[
          ["通过", summary.pass ?? 0, "检查项达标"],
          ["待优化", summary.warn ?? 0, "建议改进"],
          ["需修复", summary.fail ?? 0, "优先处理"],
          ["核心关键词", d.keywords[0] || "未配置", d.keywords.length ? `共 ${d.keywords.length} 个目标词` : "在下方填写后审计标题"]
        ].map(([label, value, hint]) => `<article class="card seo-kpi">
          <span class="muted small">${esc(label)}</span><strong>${esc(value)}</strong>
          <span class="muted small">${esc(hint)}</span></article>`).join("")}
      </section>

      <section class="card"><h3>检查结果</h3>
        ${checks.length ? `<ul class="seo-checks">${checks.map(check => `<li>
          ${statusChip(check.status)}
          <div><strong>${esc(check.label || check.id || "")}</strong>
          <p>${esc(check.detail || "")}</p>
          ${check.status !== "pass" && check.fix ? `<p class="muted small">修复建议：${esc(check.fix)}</p>` : ""}
          </div></li>`).join("")}</ul>`
        : `<div class="seo-empty-inline">暂无检查结果，点击「重新审计」后显示。</div>`}
      </section>

      <section class="card"><h3>逐页情况</h3>
        ${d.pages.length ? `<div class="table-wrap seo-table-wrap"><table class="table seo-table">
          <thead><tr><th>页面</th><th>分数</th><th>标题</th><th>Meta 描述</th><th>H1</th><th>缺 Alt 图片</th><th>正文字数</th></tr></thead>
          <tbody>${d.pages.map(page => `<tr>
            <td><code>${esc(page.path || "/")}</code></td>
            <td><strong>${esc(page.score ?? "—")}</strong></td>
            <td>${cellText(page.title)}</td>
            <td class="seo-cell-clamp">${cellText(page.metaDescription)}</td>
            <td>${esc(page.h1Count ?? "—")}</td>
            <td>${esc(page.imagesMissingAlt ?? 0)} / ${esc(page.imagesTotal ?? 0)}</td>
            <td>${esc(page.wordCount ?? "—")}</td>
          </tr>`).join("")}</tbody></table></div>`
        : `<div class="seo-empty-inline">还没有可审计的页面。生成网站后，这里会逐页显示标题、描述与内容情况。</div>`}
      </section>

      <div class="seo-cols">
        <section class="card"><h3>目标关键词</h3>
          <p class="muted small">每行一个，第一个为核心关键词，用于核对首页标题是否包含核心词。排名数据需接入 Google Search Console 后才有，本页不估算。</p>
          <form id="seo-config-form" class="seo-form">
            <label class="field"><span>关键词（每行一个）</span>
              <textarea id="seo-keywords" rows="4" placeholder="例如：精密零部件加工&#10;自动化设备制造">${esc(keywordsText)}</textarea></label>
            <div class="seo-form-actions">
              <button class="btn btn-primary" type="submit" id="seo-config-save">保存关键词</button>
              <span class="muted small" id="seo-config-msg" aria-live="polite"></span>
            </div>
          </form>
          ${d.provider.rankings.length ? `<ul class="seo-rankings">${d.provider.rankings.map(item => `<li>
            <span>${esc(item.keyword)}</span>
            <span class="muted small">排名 ${item.position === null || item.position === undefined ? "未接入" : esc(item.position)}</span>
          </li>`).join("")}</ul>` : ""}
        </section>

        <section class="card"><h3>一键修复</h3>
          <p class="muted small">根据您的真实资料拟定修复（不编造公司信息）。先预览差异，确认后只写入草稿；重新生成、预览确认并发布后生效，已发布站点不会被直接修改。</p>
          ${fixNote ? `<p class="seo-note" role="status">${esc(fixNote)}</p>` : ""}
          ${pending && pending.fixes.length ? `
            <p class="muted small">待确认修复 ${pending.fixes.length} 项（预览于 ${esc(dateText(pending.at))}，尚未写入草稿）：</p>
            <ul class="seo-fixes">${pending.fixes.map(fix => `<li>
              <div class="seo-fix-head"><strong>${esc(FIELD_LABEL[fix.field] || fix.field)}</strong>
                ${fix.page ? `<code>${esc(fix.page)}</code>` : `<span class="chip">全站</span>`}</div>
              <div class="seo-diff">
                <div class="seo-diff-before"><span>现在</span><pre>${esc(formatValue(fix.before))}</pre></div>
                <div class="seo-diff-after"><span>修复后（草稿）</span><pre>${esc(formatValue(fix.after))}</pre></div>
              </div>
              ${fix.reason ? `<p class="muted small">${esc(fix.reason)}</p>` : ""}
            </li>`).join("")}</ul>
            <div class="seo-form-actions">
              <button class="btn btn-primary" type="button" id="seo-fix-apply">确认应用到草稿</button>
              <button class="btn btn-ghost" type="button" id="seo-fix-cancel">取消预览</button>
            </div>`
          : pending ? `<div class="seo-empty-inline">没有可自动修复的项目，或已确认的修复已在草稿中。发布后重新审计可见效果。</div>
            <div class="seo-form-actions"><button class="btn btn-ghost" type="button" id="seo-fix-cancel">关闭预览</button></div>`
          : `<div class="seo-form-actions">
              <button class="btn btn-primary" type="button" id="seo-fix-preview-2">生成修复预览</button>
            </div>`}
          ${d.lastFixes ? `<p class="muted small seo-last-fixes">上次应用：${esc(dateText(d.lastFixes.at))}，共 ${esc(d.lastFixes.count ?? 0)} 项已写入草稿${d.lastFixes.skipped?.length ? `，${d.lastFixes.skipped.length} 项未应用` : ""}。</p>` : ""}
          ${d.draftNote ? `<p class="muted small">${esc(d.draftNote)}</p>` : ""}
        </section>
      </div>

      <section class="card"><h3>内容 SEO 检查</h3>
        <p class="muted small">写文章或产品介绍前先检查标题、关键词布局与正文长度；检查结果仅供修改参考，不会自动改动您的内容。</p>
        <form id="seo-content-form" class="seo-form seo-content-form">
          <label class="field"><span>标题</span>
            <input id="seo-content-title" type="text" value="${esc(preserved.title)}" placeholder="例如：精密零部件加工厂家 - 公司名称" autocomplete="off"></label>
          <label class="field"><span>目标关键词</span>
            <input id="seo-content-keyword" type="text" value="${esc(contentKeyword)}" placeholder="例如：精密零部件加工" autocomplete="off"></label>
          <label class="field seo-form-wide"><span>正文</span>
            <textarea id="seo-content-body" rows="7" placeholder="粘贴要检查的正文（纯文本、Markdown 或 HTML 均可）">${esc(preserved.content)}</textarea></label>
          <div class="seo-form-actions">
            <button class="btn btn-primary" type="submit" id="seo-content-check">开始检查</button>
            <span class="muted small" aria-live="polite">${contentResult ? `内容分 ${esc(contentResult.score ?? "—")}/100 · 正文约 ${esc(contentResult.metrics?.wordCount ?? "—")} 词 · 关键词出现 ${esc(contentResult.metrics?.keywordOccurrences ?? "—")} 次` : ""}</span>
          </div>
        </form>
        ${contentResult ? `<ul class="seo-checks seo-content-checks">${arr(contentResult.checks).map(check => `<li>
          ${statusChip(check.status)}
          <div><strong>${esc(check.label || check.id || "")}</strong>
          <p>${esc(check.detail || "")}</p>
          ${check.status !== "pass" && check.fix ? `<p class="muted small">建议：${esc(check.fix)}</p>` : ""}
          </div></li>`).join("")}</ul>` : ""}
      </section>
      <p class="seo-error" id="seo-error" role="alert"></p>
    </div>`;

    const showError = error => {
      const node = body.querySelector("#seo-error");
      if (node) node.textContent = errorText(error);
    };
    const busy = (button, fn) => async event => {
      event?.preventDefault();
      if (button) button.disabled = true;
      try { await fn(); }
      catch (error) { if (active()) { showError(error); if (button) button.disabled = false; } }
    };
    const reload = async () => {
      const result = await api(base);
      if (!active()) return;
      state.seo = result;
      draw(result);
    };
    const previewFixes = async () => {
      const result = await post(`${base}/fixes/preview`, {});
      if (!active()) return;
      fixNote = result.note || "";
      state.seo = result;
      draw(result);
      body.querySelector(".seo-fixes, .seo-empty-inline")?.scrollIntoView({ block: "nearest" });
    };

    body.querySelector("#seo-audit")?.addEventListener("click",
      busy(body.querySelector("#seo-audit"), async () => {
        const result = await post(`${base}/audit`, {});
        if (!active()) return;
        state.seo = result;
        draw(result);
        toast("SEO 审计已更新");
      }));
    for (const id of ["#seo-fix-preview", "#seo-fix-preview-2"]) {
      body.querySelector(id)?.addEventListener("click",
        busy(body.querySelector(id), previewFixes));
    }
    body.querySelector("#seo-fix-apply")?.addEventListener("click",
      busy(body.querySelector("#seo-fix-apply"), async () => {
        const result = await post(`${base}/fixes/apply`, {});
        if (!active()) return;
        fixNote = result.note || "";
        state.seo = result;
        draw(result);
        toast(`已应用 ${result.applied?.length ?? 0} 项修复到草稿`);
      }));
    body.querySelector("#seo-fix-cancel")?.addEventListener("click",
      busy(body.querySelector("#seo-fix-cancel"), async () => {
        const result = await post(`${base}/fixes/apply`, { fixes: [] });
        if (!active()) return;
        fixNote = result.note || "";
        state.seo = result;
        draw(result);
      }));
    body.querySelector("#seo-config-form")?.addEventListener("submit",
      busy(body.querySelector("#seo-config-save"), async () => {
        capture();
        const keywords = String(preserved.keywords || "")
          .split(/[\n,，;；]+/).map(item => item.trim()).filter(Boolean);
        const result = await api(`${base}/config`, {
          method: "PUT", body: JSON.stringify({ keywords })
        });
        if (!active()) return;
        preserved.keywords = null;
        state.seo = result;
        draw(result);
        toast("目标关键词已保存");
      }));
    body.querySelector("#seo-content-form")?.addEventListener("submit",
      busy(body.querySelector("#seo-content-check"), async () => {
        capture();
        if (!preserved.title.trim() && !preserved.content.trim()) {
          throw new Error("请填写要检查的标题或正文");
        }
        contentResult = await post(`${base}/content-check`, {
          title: preserved.title, body: preserved.content, keyword: preserved.keyword
        });
        if (!active()) return;
        draw(state.seo || raw);
      }));
  }

  body.innerHTML = `<section class="card" aria-busy="true">
    <div class="row row-between"><div><h2>SEO 优化</h2>
    <p class="muted small">审计已发布 / 生成页面的搜索可见性问题。</p></div>
    <span class="chip">读取中</span></div>
    <div class="seo-loading"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>
    <p class="muted small">正在审计页面…</p></section>`;

  void (async () => {
    try {
      const result = await api(base);
      if (!active()) return;
      state.seo = result;
      draw(result);
    } catch (error) {
      if (!active()) return;
      body.innerHTML = `<section class="card"><h2>SEO 优化</h2>
        <div class="empty seo-empty"><h3>SEO 数据加载失败</h3>
        <p role="alert">${esc(errorText(error))}</p>
        <p class="muted">请检查网络后重试。</p>
        <button class="btn btn-primary" type="button" id="seo-retry">重新加载</button></div></section>`;
      body.querySelector("#seo-retry")?.addEventListener("click", () => { if (active()) renderSeo(body); });
    }
  })();
}

const SKU_REGION_LABEL = {
  'cn-hangzhou': '华东（杭州）', 'cn-shanghai': '华东（上海）',
  'cn-beijing': '华北（北京）', 'cn-shenzhen': '华南（深圳）',
};

// Server SKU selection skeleton: prices are undecided (null in the
// catalog), so every card says 价格待定/开通后确认 and selecting only
// records the choice on the org order — no payment, no provisioning.
function renderSku(body) {
  const version = ++panelVersion;
  const projectId = state.project.id;
  body.innerHTML = `<section class="card">
      <h2>服务器规格</h2>
      <p class="muted small">为网站托管选择服务器规格与地域。价格待定/开通后确认：现在选择仅记录您的规格意向，不产生支付、不会开通服务器；价格与开通条件确认后，服务方会再与您确认。</p>
      <div id="sku-body" aria-live="polite">正在读取规格…</div>
    </section>`;
  const content = body.querySelector('#sku-body');
  const active = () => version === panelVersion && body.isConnected && state.project?.id === projectId;
  function draw(data) {
    const skus = Array.isArray(data?.skus) ? data.skus : [];
    const selection = data?.selection || null;
    if (!skus.length) {
      content.innerHTML = '<div class="empty">暂无可选规格，请联系服务方。</div>';
      return;
    }
    content.innerHTML = `
      ${selection ? `<p class="muted small">当前已记录选择：<strong>${esc(selection.skuName || selection.skuId)}</strong>${selection.region ? ` · ${esc(SKU_REGION_LABEL[selection.region] || selection.region)}` : ''} · ${esc(selection.priceNote || '价格待定/开通后确认')}（记录于 ${esc(dateText(selection.selectedAt))}）</p>` : '<p class="muted small">尚未选择规格。</p>'}
      <div class="grid sku-grid">
        ${skus.map((sku) => {
          const chosen = selection?.skuId === sku.id;
          const regions = Array.isArray(sku.regions) ? sku.regions : [];
          return `<article class="card sku-card${chosen ? ' sku-chosen' : ''}">
            <div class="row row-between"><h3>${esc(sku.name || sku.id)}</h3>
              <span class="chip${chosen ? ' chip-ok' : ''}">${chosen ? '已选择' : esc(sku.priceNote || '价格待定/开通后确认')}</span></div>
            <p class="muted small">${esc(sku.purpose || '')}</p>
            <dl class="detail-list">
              <dt>CPU</dt><dd>${esc(sku.vcpu)} vCPU</dd>
              <dt>内存</dt><dd>${esc(sku.memoryGb)} GB</dd>
              <dt>磁盘</dt><dd>${esc(sku.diskGb)} GB</dd>
              <dt>价格</dt><dd>${sku.price == null ? '价格待定/开通后确认' : esc(sku.price)}</dd>
            </dl>
            <label class="field"><span>地域</span>
              <select data-sku-region="${esc(sku.id)}" aria-label="${esc(sku.name || sku.id)}地域">
                ${regions.map((region) => `<option value="${esc(region)}"${chosen && selection.region === region ? ' selected' : ''}>${esc(SKU_REGION_LABEL[region] || region)}</option>`).join('')}
              </select></label>
            <button class="btn ${chosen ? 'btn-ghost' : 'btn-primary'}" type="button" data-sku-select="${esc(sku.id)}">
              ${chosen ? '更新地域选择' : '选择此规格'}</button>
          </article>`;
        }).join('')}
      </div>
      <p class="muted small">选择会记录到您的服务订单（未定价草稿），不构成账单；正式开通前服务方会确认价格与条件。</p>
      <p id="sku-error" role="alert"></p>`;
    content.querySelectorAll('[data-sku-select]').forEach((button) => {
      button.addEventListener('click', async () => {
        const skuId = button.dataset.skuSelect;
        const region = content.querySelector(`[data-sku-region="${CSS.escape(skuId)}"]`)?.value || null;
        button.disabled = true;
        try {
          const result = await api('/api/org/sku-selection', {
            method: 'PUT',
            body: JSON.stringify({ skuId, region, projectId }),
          });
          if (!active()) return;
          if (state.order) state.order.skuSelection = result.selection;
          toast('规格选择已记录（价格待定/开通后确认）');
          draw(result);
        } catch (error) {
          if (active()) {
            content.querySelector('#sku-error').textContent = errorText(error);
            button.disabled = false;
          }
        }
      });
    });
  }
  void (async () => {
    try {
      const data = await api('/api/skus');
      if (active()) draw(data);
    } catch (error) {
      if (active()) content.innerHTML = `<p role="alert">规格读取失败：${esc(errorText(error))}</p>`;
    }
  })();
}

function render() {
  ++panelVersion;
  if (!state.me) return renderAuth();
  if (state.project) return renderProject();
  return renderDashboard();
}

(async function boot() {
  const resetToken = new URLSearchParams(location.search).get("reset");
  if (resetToken) {
    const pw = prompt("设置新密码（至少 8 位）");
    if (pw) {
      try { await post("/api/auth/reset", { token: resetToken, password: pw }); toast("密码已重置，请登录"); }
      catch (e) { toast(e.message, true); }
    }
    history.replaceState(null, "", location.pathname);
  }
  try {
    state.me = await api('/api/auth/me');
    if (state.me?.csrfToken) csrfToken = state.me.csrfToken;
    const next = safeNextPath();
    if (next) { location.href = next; return; }
    await loadProjects();
    render();
  } catch (error) {
    state.me = null;
    state.project = null;
    render();
  }
})();
