// SiteAtlas console SPA — customer self-serve, founder does not execute.
// Flow: 登录/注册 → 项目 → 材料中心 → 生成 → 预览确认 → 发布托管 → 询盘 → GEO
"use strict";

const app = document.getElementById("app");
const topbarActions = document.getElementById("topbar-actions");
const state = {
  me: null,
  projects: [],
  order: null,
  project: null,
  tab: "materials",
  job: null,
  jobTimer: null,
  leads: [],
  health: null,
  geo: null,
  previewPage: "home",
  previewDevice: "desktop",
  authMode: "login",
};

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const STATUS_LABEL = {
  draft: "草稿", generating: "生成中", ready: "待确认", confirmed: "已确认",
  rejected: "已退回修改", published: "已上线托管",
};
const JOB_LABEL = { queued: "排队中", planning: "规划结构", generating: "生成页面", qa: "质量门禁", ready: "生成完成", failed: "生成失败" };
const JOB_PROGRESS = { queued: 10, planning: 30, generating: 60, qa: 85, ready: 100, failed: 100 };

function toast(message, isError = false) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.className = `toast${isError ? " error" : ""}`;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.hidden = true; }, 4200);
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  let body = options.body;
  if (body !== undefined && typeof body !== "string") {
    headers["content-type"] = "application/json";
    body = JSON.stringify(body);
  }
  if (state.me?.csrfToken && options.method && options.method !== "GET") {
    headers["x-csrf-token"] = state.me.csrfToken;
  }
  const response = await fetch(path, { ...options, headers, body, credentials: "same-origin" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `请求失败（${response.status}）`);
  return data;
}

const post = (path, body = {}) => api(path, { method: "POST", body });

// ---------------------------------------------------------------- auth view

function renderTopbar() {
  if (!state.me) { topbarActions.innerHTML = ""; return; }
  topbarActions.innerHTML = `<span>${esc(state.me.organization?.name || "")} · ${esc(state.me.user.email)}</span>
    <button class="btn btn-ghost btn-small" id="logout-btn" type="button">退出登录</button>`;
  document.getElementById("logout-btn").addEventListener("click", async () => {
    try { await post("/api/auth/logout"); } catch { /* session already gone */ }
    state.me = null; state.project = null;
    render();
  });
}

function renderAuth() {
  const registering = state.authMode === "register";
  app.innerHTML = `<div class="auth-wrap">
    <div class="card glass">
      <span class="eyebrow">全自动托管</span>
      <h1>${registering ? "注册并开通服务" : "登录控制台"}</h1>
      <p class="muted">下单、提交材料、生成官网、预览确认、一键发布与托管，全部自助完成，无需等待人工执行。</p>
      <form id="auth-form">
        ${registering ? `<label>公司名称<input name="companyName" required maxlength="200" autocomplete="organization" placeholder="与营业执照一致"></label>` : ""}
        <label>邮箱<input name="email" type="email" required maxlength="200" autocomplete="email"></label>
        <label>密码<input name="password" type="password" required minlength="8" autocomplete="${registering ? "new-password" : "current-password"}" placeholder="至少 8 位"></label>
        <button class="btn" type="submit" style="width:100%">${registering ? "注册并开通" : "登录"}</button>
      </form>
      <p class="small muted" style="margin-top:16px">${registering
        ? `已有账号？<a href="#" id="auth-switch">直接登录</a>`
        : `还没有账号？<a href="#" id="auth-switch">注册开通</a>`}</p>
      <p class="small muted">服务包价格：待定/开通后确认。当前自助体验开通，无在线支付。</p>
    </div>
  </div>`;
  document.getElementById("auth-switch").addEventListener("click", (event) => {
    event.preventDefault();
    state.authMode = registering ? "login" : "register";
    renderAuth();
  });
  document.getElementById("auth-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    const payload = Object.fromEntries(form.entries());
    try {
      state.me = await post(registering ? "/api/auth/register" : "/api/auth/login", payload);
      toast(registering ? "开通成功，欢迎使用 SiteAtlas" : "登录成功");
      await loadProjects();
      render();
    } catch (error) { toast(error.message, true); }
  });
}

// ---------------------------------------------------------------- dashboard

async function loadProjects() {
  const data = await api("/api/projects");
  state.projects = data.projects;
  state.order = data.order;
}

function orderCard(order) {
  if (!order) return "";
  const items = order.package.items.map((item) =>
    `<li>${item.included ? "✓" : "○"} ${esc(item.label)}${item.status ? ` <span class="chip chip-warn">${esc(item.status)}</span>` : ""}</li>`).join("");
  return `<section class="card glass">
    <div class="row-between"><h2 style="margin:0">${esc(order.package.name)}</h2>
    <span class="chip">价格：${esc(order.priceStatus)}</span></div>
    <ul class="gap-list" style="list-style:none;padding:0;margin-top:14px">${items}</ul>
    <p class="small muted" style="margin-top:12px">${esc(order.activationGate.label)}（状态：${esc(order.activationGate.status)}）</p>
  </section>`;
}

function stepsHtml(project) {
  const steps = [
    ["提交材料", project.completeness.percent > 0],
    ["自动生成", Boolean(project.generatedAt)],
    ["预览确认", project.review.state === "confirmed"],
    ["发布托管", Boolean(project.publish)],
  ];
  return `<div class="steps">${steps.map(([label, done]) =>
    `<span class="step${done ? " done" : ""}">${done ? "✓ " : ""}${label}</span>`).join("")}</div>`;
}

function renderDashboard() {
  const cards = state.projects.map((project) => `<article class="card glass" style="margin:0">
      <div class="row-between"><h2 style="margin:0">${esc(project.name)}</h2>
      <span class="chip${project.status === "published" ? "" : " chip-warn"}">${esc(STATUS_LABEL[project.status] || project.status)}</span></div>
      <p class="muted small" style="margin-top:8px">站点地址：/sites/${esc(project.slug)}/ · 语言：${project.language === "en" ? "English" : "中文"} · 材料完整度 ${project.completeness.percent}%</p>
      ${stepsHtml(project)}
      <div class="row" style="margin-top:16px">
        <button class="btn btn-small" data-open-project="${esc(project.id)}" type="button">进入项目</button>
        ${project.publish ? `<a class="btn btn-ghost btn-small" href="${esc(project.siteUrl)}" target="_blank" rel="noopener">打开已上线站点</a>` : ""}
      </div>
    </article>`).join("");
  app.innerHTML = `
    <span class="eyebrow">客户自助 · 全自动托管</span>
    <h1>${esc(state.me.organization?.name || "我的项目")}</h1>
    <p class="muted">从材料到上线全部自动完成：您只需提交材料、预览确认、点击发布。</p>
    ${orderCard(state.order)}
    <section class="card glass">
      <h2>新建网站项目</h2>
      <form id="create-project-form">
        <div class="form-grid">
          <label>项目名称<input name="name" required maxlength="120" placeholder="例如：公司官网"></label>
          <label>站点地址（小写字母/数字/连字符）<input name="slug" required maxlength="63" pattern="[a-z0-9][a-z0-9-]*" placeholder="例如：my-company"></label>
          <label>站点语言<select name="language"><option value="zh">中文</option><option value="en">English</option></select></label>
          <label>风格<select name="style"><option>现代简约</option><option>专业稳重</option><option>清新自然</option><option>紧凑信息型</option></select></label>
          <label>主色<input name="primary" type="color" value="#14532d"></label>
          <label>背景色<input name="surface" type="color" value="#faf5eb"></label>
          <label>文字色<input name="text" type="color" value="#1c2a21"></label>
        </div>
        <button class="btn" type="submit">创建项目</button>
        <span class="small muted">发布后地址为 /sites/&lt;站点地址&gt;/</span>
      </form>
    </section>
    <h2 style="margin:8px 0 16px">我的项目</h2>
    ${state.projects.length ? `<div class="grid">${cards}</div>` : `<div class="card glass empty">暂无项目，先在上方创建第一个网站项目。</div>`}`;
  document.getElementById("create-project-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.target).entries());
    try {
      const { project } = await post("/api/projects", {
        name: form.name, slug: form.slug, language: form.language, style: form.style,
        colors: { primary: form.primary, surface: form.surface, text: form.text },
      });
      await loadProjects();
      await openProject(project.id);
      toast("项目已创建，请在材料中心补充资料");
    } catch (error) { toast(error.message, true); }
  });
  app.querySelectorAll("[data-open-project]").forEach((button) => {
    button.addEventListener("click", () => openProject(button.dataset.openProject));
  });
}

// ---------------------------------------------------------------- project workspace

async function openProject(projectId) {
  const { project } = await api(`/api/projects/${projectId}`);
  state.project = project;
  state.tab = "materials";
  state.job = null;
  state.health = null;
  state.geo = null;
  render();
}

async function refreshProject() {
  const { project } = await api(`/api/projects/${state.project.id}`);
  state.project = project;
}

function renderProject() {
  const project = state.project;
  const tabs = [
    ["materials", "材料中心"], ["generate", "生成与预览"], ["publish", "发布与托管"],
    ["leads", "询盘收件箱"], ["geo", "GEO 报告"],
  ];
  app.innerHTML = `
    <button class="btn btn-ghost btn-small" id="back-btn" type="button">← 返回项目列表</button>
    <div class="row-between" style="margin-top:16px">
      <h1 style="margin:0">${esc(project.name)}</h1>
      <span class="chip${project.status === "published" ? "" : " chip-warn"}">${esc(STATUS_LABEL[project.status] || project.status)}</span>
    </div>
    <p class="muted">站点地址：/sites/${esc(project.slug)}/ · 材料完整度 ${project.completeness.percent}%</p>
    ${stepsHtml(project)}
    <nav class="tabs" role="tablist">${tabs.map(([key, label]) =>
      `<button class="tab" role="tab" aria-selected="${state.tab === key}" data-tab="${key}" type="button">${label}</button>`).join("")}</nav>
    <div id="tab-body"></div>`;
  document.getElementById("back-btn").addEventListener("click", async () => {
    stopJobPolling();
    state.project = null;
    await loadProjects();
    render();
  });
  app.querySelectorAll("[data-tab]").forEach((button) => {
    button.addEventListener("click", () => { state.tab = button.dataset.tab; renderProject(); });
  });
  const body = document.getElementById("tab-body");
  ({ materials: renderMaterials, generate: renderGenerate, publish: renderPublish, leads: renderLeads, geo: renderGeo }[state.tab])(body);
}

function gapsHtml(project) {
  const { gaps, percent } = project.completeness;
  return `<div class="card glass">
    <div class="row-between"><h2 style="margin:0">材料完整度 ${percent}%</h2>
    ${gaps.length ? `<span class="chip chip-warn">${gaps.length} 项待补充</span>` : `<span class="chip">材料齐全</span>`}</div>
    <div class="progress"><div style="width:${percent}%"></div></div>
    ${gaps.length
      ? `<p class="small muted">缺项会在生成页面中以 Pending 明确呈现，系统不会编造价格、认证、案例或图片。补齐后重新生成即可自动更新。</p>
         <ul class="gap-list">${gaps.map((gap) => `<li>${esc(gap.label)}${gap.severity === "required" ? ` <span class="chip chip-bad">必填</span>` : ""}</li>`).join("")}</ul>`
      : `<p class="muted">材料已齐全，可以生成站点。</p>`}
  </div>`;
}

function productEditor(product, index, assets) {
  const specs = (product.specs || []).map((s) => `${s.label}：${s.value}`).join("\n");
  const options = [`<option value="">不关联图片（显示待补充占位）</option>`]
    .concat(assets.map((a) => `<option value="${esc(a.id)}"${product.assetId === a.id ? " selected" : ""}>${esc(a.originalName || a.fileName)}</option>`)).join("");
  return `<div class="product-editor" data-product="${index}">
    <div class="row-between"><strong>产品 ${index + 1}</strong>
    <button class="btn btn-ghost btn-small" data-remove-product="${index}" type="button">删除</button></div>
    <div class="form-grid" style="margin-top:12px">
      <label>产品名称<input data-field="name" value="${esc(product.name)}" maxlength="200"></label>
      <label>关联图片<select data-field="assetId">${options}</select></label>
      <label>图片说明（alt）<input data-field="imageAlt" value="${esc(product.imageAlt)}" maxlength="200"></label>
    </div>
    <label>产品介绍<textarea data-field="description" rows="3" maxlength="2000">${esc(product.description)}</textarea></label>
    <label>规格参数（每行一条，格式：标签：值）<textarea data-field="specs" rows="3" placeholder="例如：材质：不锈钢">${esc(specs)}</textarea></label>
  </div>`;
}

function renderMaterials(body) {
  const project = state.project;
  const m = project.materials;
  body.innerHTML = `${gapsHtml(project)}
  <form id="materials-form" class="card glass">
    <h2>公司信息</h2>
    <div class="form-grid">
      <label>公司名称<input name="companyName" value="${esc(m.company.name)}" maxlength="200"></label>
      <label>联系邮箱<input name="contactEmail" type="email" value="${esc(m.company.contactEmail)}" maxlength="200"></label>
      <label>联系电话<input name="phone" value="${esc(m.company.phone)}" maxlength="60"></label>
      <label>公司地址<input name="address" value="${esc(m.company.address)}" maxlength="300"></label>
      <label>品牌标识文字（Logo 文字）<input name="logoText" value="${esc(m.brand.logoText)}" maxlength="80"></label>
      <label>品牌主色（留空则用项目主色）<input name="primaryColor" type="color" value="${esc(m.brand.primaryColor || project.colors.primary)}"></label>
    </div>
    <label>公司简介<textarea name="intro" rows="4" maxlength="4000" placeholder="300–500 字；只写真实信息，系统不会替您编造">${esc(m.company.intro)}</textarea></label>
    <label>目标客户<textarea name="audience" rows="2" maxlength="1000">${esc(m.audience)}</textarea></label>
    <label>卖点（每行一条，建议 3–5 条）<textarea name="sellingPoints" rows="3">${esc(m.sellingPoints.join("\n"))}</textarea></label>
    <label>禁止出现的内容（每行一条；如无禁忌请填「无」）<textarea name="forbiddenContent" rows="2">${esc(m.forbiddenContent)}</textarea></label>
    <h3>产品 / 服务（最多 12 项）</h3>
    <div id="products-editor">${m.products.map((p, i) => productEditor(p, i, project.assets)).join("")}</div>
    <button class="btn btn-ghost btn-small" id="add-product" type="button">＋ 添加产品</button>
    <div class="row" style="margin-top:20px">
      <button class="btn" type="submit">保存材料</button>
      <button class="btn btn-ghost" id="save-and-generate" type="button">保存并自动生成</button>
    </div>
  </form>
  <section class="card glass">
    <h2>图片素材</h2>
    <p class="muted small">支持 PNG / JPG / WebP，单张不超过 2MB，最多 20 张。没有图片时页面会显示设计的待补充占位，不会使用假图。</p>
    ${project.assets.length ? `<div class="asset-grid">${project.assets.map((a) => `<figure>
      <img src="/console/preview/${esc(project.id)}/assets/${esc(a.fileName)}" alt="${esc(a.alt || a.originalName)}">
      <figcaption class="small muted">${esc(a.originalName || a.fileName)}</figcaption>
      <button class="btn btn-ghost btn-small" data-delete-asset="${esc(a.id)}" type="button">删除</button>
    </figure>`).join("")}</div>` : `<p class="muted">暂无图片。</p>`}
    <div class="row" style="margin-top:16px">
      <input type="file" id="asset-file" accept="image/png,image/jpeg,image/webp" style="max-width:22rem">
      <button class="btn btn-small" id="upload-asset" type="button">上传图片</button>
    </div>
  </section>`;

  const collectProducts = () => [...body.querySelectorAll("[data-product]")].map((el) => {
    const get = (field) => el.querySelector(`[data-field="${field}"]`).value.trim();
    return {
      name: get("name"), description: get("description"), imageAlt: get("imageAlt"), assetId: get("assetId"),
      specs: get("specs").split("\n").map((line) => {
        const sep = line.search(/[:：]/);
        return sep > 0 ? { label: line.slice(0, sep).trim(), value: line.slice(sep + 1).trim() } : null;
      }).filter(Boolean),
    };
  }).filter((p) => p.name || p.description);

  const save = async () => {
    const form = Object.fromEntries(new FormData(document.getElementById("materials-form")).entries());
    const materials = {
      company: { name: form.companyName, intro: form.intro, contactEmail: form.contactEmail, phone: form.phone, address: form.address },
      brand: { logoText: form.logoText, primaryColor: form.primaryColor },
      products: collectProducts(),
      audience: form.audience,
      sellingPoints: form.sellingPoints.split("\n").map((s) => s.trim()).filter(Boolean),
      forbiddenContent: form.forbiddenContent,
    };
    const data = await api(`/api/projects/${project.id}/materials`, { method: "PUT", body: materials });
    state.project = data.project;
  };

  document.getElementById("materials-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    try { await save(); toast("材料已保存"); renderProject(); } catch (error) { toast(error.message, true); }
  });
  document.getElementById("save-and-generate").addEventListener("click", async () => {
    try {
      await save();
      state.tab = "generate";
      renderProject();
      await startGenerate();
    } catch (error) { toast(error.message, true); }
  });
  document.getElementById("add-product").addEventListener("click", () => {
    const editor = document.getElementById("products-editor");
    if (editor.children.length >= 12) return toast("产品最多 12 项", true);
    const wrapper = document.createElement("div");
    wrapper.innerHTML = productEditor({ name: "", description: "", specs: [], imageAlt: "", assetId: "" }, editor.children.length, project.assets);
    editor.appendChild(wrapper.firstElementChild);
    bindProductRemoval(body);
  });
  bindProductRemoval(body);
  document.getElementById("upload-asset").addEventListener("click", async () => {
    const input = document.getElementById("asset-file");
    const file = input.files?.[0];
    if (!file) return toast("请先选择图片", true);
    if (file.size > 2 * 1024 * 1024) return toast("图片不能超过 2MB", true);
    try {
      const dataBase64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      await post(`/api/projects/${project.id}/assets`, { fileName: file.name, contentType: file.type, dataBase64, alt: file.name.replace(/\.[^.]+$/, "") });
      await refreshProject();
      toast("图片已上传");
      renderProject();
    } catch (error) { toast(error.message, true); }
  });
  body.querySelectorAll("[data-delete-asset]").forEach((button) => {
    button.addEventListener("click", async () => {
      try {
        await api(`/api/projects/${project.id}/assets/${button.dataset.deleteAsset}`, { method: "DELETE" });
        await refreshProject();
        renderProject();
      } catch (error) { toast(error.message, true); }
    });
  });
}

function bindProductRemoval(body) {
  body.querySelectorAll("[data-remove-product]").forEach((button) => {
    button.onclick = () => button.closest("[data-product]").remove();
  });
}

// ---------------------------------------------------------------- generate & preview

function stopJobPolling() {
  if (state.jobTimer) clearInterval(state.jobTimer);
  state.jobTimer = null;
}

async function startGenerate() {
  const { job } = await post(`/api/projects/${state.project.id}/generate`);
  state.job = job;
  renderProject();
  pollJob();
}

function pollJob() {
  stopJobPolling();
  state.jobTimer = setInterval(async () => {
    try {
      const { job } = await api(`/api/projects/${state.project.id}/generate`);
      state.job = job;
      if (!job || ["ready", "failed"].includes(job.state)) {
        stopJobPolling();
        await refreshProject();
        if (job?.state === "ready") toast("生成完成，请预览确认");
        if (job?.state === "failed") toast(job.error || "生成失败", true);
      }
      if (state.tab === "generate" && state.project) renderProject();
    } catch { stopJobPolling(); }
  }, 800);
}

function jobHtml(job) {
  if (!job) return "";
  const log = job.log.map((line) => `[${new Date(line.at).toLocaleTimeString()}] ${line.message}`).join("\n");
  const checks = job.report?.checks?.map((check) => {
    const chip = check.status === "pass" ? `<span class="chip">通过</span>`
      : check.status === "fail" ? `<span class="chip chip-bad">未通过</span>`
        : `<span class="chip chip-warn">未配置，未执行</span>`;
    return `<li>${esc(check.label)} ${chip}${check.detail ? ` <span class="small muted">${esc(check.detail)}</span>` : ""}</li>`;
  }).join("");
  return `<div class="card glass">
    <div class="row-between"><h2 style="margin:0">生成进度：${esc(JOB_LABEL[job.state] || job.state)}</h2>
    ${job.state === "failed" ? `<span class="chip chip-bad">可修正材料后重试</span>` : ""}</div>
    <div class="progress"><div style="width:${JOB_PROGRESS[job.state] || 0}%"></div></div>
    <div class="log">${esc(log)}</div>
    ${checks ? `<h3>质量门禁报告</h3><ul class="gap-list">${checks}</ul>` : ""}
  </div>`;
}

function renderGenerate(body) {
  const project = state.project;
  const pages = [["home", "首页"], ["about", "关于我们"], ["products", "产品中心"], ["factory-quality", "工厂与品质"], ["contact", "联系我们"]];
  body.innerHTML = `
    ${gapsHtml(project)}
    <section class="card glass">
      <div class="row-between"><h2 style="margin:0">自动生成官网</h2>
      <button class="btn" id="generate-btn" type="button" ${project.status === "generating" ? "disabled" : ""}>
        ${project.generatedAt ? "重新生成" : "开始生成"}</button></div>
      <p class="muted small" style="margin-top:10px">系统只使用您提交的材料生成 5 个页面；缺项以 Pending 呈现，不编造价格、认证、案例与图片。生成后请预览确认，再一键发布。</p>
      ${project.review.state === "rejected" ? `<p><span class="chip chip-bad">已退回</span> 修改意见：${esc(project.review.comment)}</p>` : ""}
      ${project.review.state === "confirmed" ? `<p><span class="chip">已确认</span> 可在「发布与托管」一键上线。</p>` : ""}
    </section>
    <div id="job-slot">${jobHtml(state.job)}</div>
    ${project.generatedAt ? `<section class="card glass">
      <div class="row-between"><h2 style="margin:0">预览</h2>
        <div class="row">
          <select id="preview-page" style="width:auto">${pages.map(([key, label]) =>
            `<option value="${key}"${state.previewPage === key ? " selected" : ""}>${label}</option>`).join("")}</select>
          <button class="btn btn-ghost btn-small" data-device="desktop" type="button">桌面</button>
          <button class="btn btn-ghost btn-small" data-device="mobile" type="button">移动</button>
        </div>
      </div>
      <div class="preview-shell" style="margin-top:16px">
        <iframe class="preview-frame${state.previewDevice === "mobile" ? " mobile" : ""}" title="站点预览"
          src="/console/preview/${esc(project.id)}/${esc(state.previewPage)}"></iframe>
      </div>
      <div class="row" style="margin-top:18px">
        <button class="btn" id="confirm-btn" type="button">确认无误</button>
        <input id="reject-comment" placeholder="退回修改意见（必填）" maxlength="1000" style="flex:1;min-width:14rem">
        <button class="btn btn-ghost" id="reject-btn" type="button">退回修改</button>
      </div>
    </section>` : `<div class="card glass empty">尚未生成。补齐材料后点击「开始生成」，这里会出现可预览的站点。</div>`}`;

  document.getElementById("generate-btn").addEventListener("click", async () => {
    try { await startGenerate(); } catch (error) { toast(error.message, true); }
  });
  if (project.status === "generating" && !state.jobTimer) {
    api(`/api/projects/${project.id}/generate`).then(({ job }) => { state.job = job; pollJob(); }).catch(() => {});
  }
  const pageSelect = document.getElementById("preview-page");
  if (pageSelect) pageSelect.addEventListener("change", () => { state.previewPage = pageSelect.value; renderProject(); });
  body.querySelectorAll("[data-device]").forEach((button) => {
    button.addEventListener("click", () => { state.previewDevice = button.dataset.device; renderProject(); });
  });
  const confirmBtn = document.getElementById("confirm-btn");
  if (confirmBtn) confirmBtn.addEventListener("click", async () => {
    try {
      const { project: updated } = await post(`/api/projects/${project.id}/confirm`, {});
      state.project = updated;
      toast("已确认，可一键发布");
      state.tab = "publish";
      renderProject();
    } catch (error) { toast(error.message, true); }
  });
  const rejectBtn = document.getElementById("reject-btn");
  if (rejectBtn) rejectBtn.addEventListener("click", async () => {
    const comment = document.getElementById("reject-comment").value.trim();
    if (!comment) return toast("退回时请填写修改意见", true);
    try {
      const { project: updated } = await post(`/api/projects/${project.id}/reject`, { comment });
      state.project = updated;
      toast("已退回，请修改材料后重新生成");
      renderProject();
    } catch (error) { toast(error.message, true); }
  });
}

// ---------------------------------------------------------------- publish / leads / geo

function renderPublish(body) {
  const project = state.project;
  const publish = project.publish;
  body.innerHTML = `<section class="card glass">
    <h2>发布与全自动托管</h2>
    ${publish ? `
      <p><span class="chip">已上线托管</span> 上线时间：${esc(new Date(publish.publishedAt).toLocaleString())}</p>
      <p>站点地址：<a href="${esc(publish.url)}" target="_blank" rel="noopener">${esc(location.origin + publish.url)}</a></p>
      <h3>站点后台账号</h3>
      <div class="table-wrap"><table><tbody>
        <tr><th>用户名</th><td>${esc(publish.siteAdmin.username)}</td></tr>
        <tr><th>角色</th><td>${esc(publish.siteAdmin.role)}</td></tr>
        <tr><th>开通时间</th><td>${esc(new Date(publish.siteAdmin.provisionedAt).toLocaleString())}</td></tr>
      </tbody></table></div>
      <p class="small muted">日常运营（改材料、重新生成、看询盘）都在本控制台自助完成，发布动作始终由您确认。</p>
      <div class="row" style="margin-top:16px">
        <button class="btn" id="republish-btn" type="button">重新发布最新确认版</button>
        <button class="btn btn-danger" id="unpublish-btn" type="button">下线站点</button>
      </div>`
    : `
      <p class="muted">${project.review.state === "confirmed"
        ? "站点已确认，点击下方按钮一键发布并开通托管。"
        : "发布前需要先在「生成与预览」中预览并确认站点（发布动作始终由您确认，系统不会自动上线未确认内容）。"}</p>
      <button class="btn" id="publish-btn" type="button" ${project.review.state === "confirmed" ? "" : "disabled"}>一键发布</button>`}
  </section>
  <section class="card glass"><div class="row-between"><h2 style="margin:0">健康状态</h2>
    <button class="btn btn-ghost btn-small" id="health-btn" type="button">刷新检查</button></div>
    <div id="health-slot" style="margin-top:14px">${state.health ? healthHtml(state.health) : `<p class="muted">点击刷新检查已发布文件与最近询盘。</p>`}</div>
  </section>`;

  const doPublish = async () => {
    try {
      const { project: updated } = await post(`/api/projects/${project.id}/publish`);
      state.project = updated;
      state.health = await api(`/api/projects/${project.id}/health`);
      toast("已发布上线，托管已开通");
      renderProject();
    } catch (error) { toast(error.message, true); }
  };
  document.getElementById("publish-btn")?.addEventListener("click", doPublish);
  document.getElementById("republish-btn")?.addEventListener("click", doPublish);
  document.getElementById("unpublish-btn")?.addEventListener("click", async () => {
    try {
      const { project: updated } = await post(`/api/projects/${project.id}/unpublish`);
      state.project = updated;
      state.health = null;
      toast("站点已下线");
      renderProject();
    } catch (error) { toast(error.message, true); }
  });
  document.getElementById("health-btn").addEventListener("click", async () => {
    try {
      state.health = await api(`/api/projects/${project.id}/health`);
      renderProject();
    } catch (error) { toast(error.message, true); }
  });
  if (!state.health) {
    api(`/api/projects/${project.id}/health`).then((health) => {
      state.health = health;
      if (state.tab === "publish" && state.project) renderProject();
    }).catch(() => {});
  }
}

function healthHtml(health) {
  const label = { live: "正常运行", degraded: "文件不完整", not_published: "尚未发布" }[health.status] || health.status;
  const chip = health.status === "live" ? "chip" : health.status === "degraded" ? "chip chip-bad" : "chip chip-warn";
  return `<p><span class="${chip}">${esc(label)}</span>
    页面文件：${Object.entries(health.files).map(([page, ok]) => `${esc(page)} ${ok ? "✓" : "✗"}`).join(" · ")}</p>
    <p class="muted small">图片 ${health.assetsCount} 张 · 累计询盘 ${health.leadsCount} 条 ·
    最近询盘：${health.lastInquiryAt ? esc(new Date(health.lastInquiryAt).toLocaleString()) : "暂无"} ·
    检查时间：${esc(new Date(health.checkedAt).toLocaleString())}</p>`;
}

function renderLeads(body) {
  body.innerHTML = `<section class="card glass"><h2>询盘收件箱</h2><div id="leads-slot"><p class="muted">正在加载…</p></div></section>`;
  api(`/api/projects/${state.project.id}/leads`).then(({ leads }) => {
    const slot = document.getElementById("leads-slot");
    if (!slot) return;
    slot.innerHTML = leads.length ? `<div class="table-wrap"><table>
      <thead><tr><th>时间</th><th>公司 / 联系人</th><th>邮箱</th><th>国家/地区</th><th>意向产品</th><th>留言</th></tr></thead>
      <tbody>${leads.map((lead) => `<tr>
        <td>${esc(new Date(lead.createdAt).toLocaleString())}</td>
        <td>${esc(lead.company)}${lead.contactPerson ? `<br><span class="muted">${esc(lead.contactPerson)}</span>` : ""}</td>
        <td><a href="mailto:${esc(lead.email)}">${esc(lead.email)}</a></td>
        <td>${esc(lead.countryRegion)}</td><td>${esc(lead.productLine)}</td><td>${esc(lead.message)}</td>
      </tr>`).join("")}</tbody></table></div>`
      : `<div class="empty">暂无询盘。站点发布后，访客提交的询盘会出现在这里。</div>`;
  }).catch((error) => toast(error.message, true));
}

function renderGeo(body) {
  body.innerHTML = `<section class="card glass"><h2>GEO 监测报告</h2><div id="geo-slot"><p class="muted">正在加载…</p></div></section>`;
  api(`/api/projects/${state.project.id}/geo`).then((geo) => {
    const slot = document.getElementById("geo-slot");
    if (!slot) return;
    slot.innerHTML = geo.status === "not_connected"
      ? `<div class="empty"><p><span class="chip chip-warn">尚未开通</span></p>
         <p>${esc(geo.reason)}，因此暂无监测数据。</p>
         <p class="small">GEO 开通后，这里会展示品牌在 AI 搜索中的可见度与引用情况；开通前不会展示任何示例或估算数据。</p></div>`
      : `<pre class="log">${esc(JSON.stringify(geo, null, 2))}</pre>`;
  }).catch((error) => toast(error.message, true));
}

// ---------------------------------------------------------------- boot

function render() {
  renderTopbar();
  if (!state.me) return renderAuth();
  if (state.project) return renderProject();
  return renderDashboard();
}

(async () => {
  try {
    state.me = await api("/api/auth/me");
    await loadProjects();
  } catch {
    state.me = null;
  }
  render();
})();
