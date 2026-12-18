// SiteAtlas per-site backend admin (/sites/<slug>/admin).
// Shared multi-tenant console service: login is the console account,
// all data comes from the tenant-isolated /api/sites/<slug>/admin API.
// Draft edits never touch the live site; publishing goes through
// generate -> preview -> confirm -> fail-closed gates. The agent only
// drafts proposals for customer confirmation and cannot publish.
(function () {
  const slug = decodeURIComponent(location.pathname.split("/").filter(Boolean)[1] || "");
  const apiBase = `/api/sites/${encodeURIComponent(slug)}/admin`;
  let csrfToken = "";
  let data = null;

  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
  ));
  const dateText = (value) => {
    if (!value) return "暂无";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString("zh-CN", { hour12: false });
  };

  function toast(message, isError = false) {
    const el = document.getElementById("toast");
    el.textContent = message;
    el.hidden = false;
    el.classList.toggle("error", Boolean(isError));
    setTimeout(() => { el.hidden = true; }, 4200);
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

  function specsText(specs) {
    return (specs || []).map((spec) => `${spec.label}：${spec.value}`).join("\n");
  }
  function parseSpecs(text) {
    return String(text || "").split("\n").map((line) => {
      const match = line.match(/^([^:：]+)[:：]\s*(.*)$/);
      return match ? { label: match[1].trim(), value: match[2].trim() } : null;
    }).filter((spec) => spec && (spec.label || spec.value));
  }

  function collectDraft() {
    const draft = structuredClone(data.draft);
    const value = (id) => document.getElementById(id)?.value.trim() ?? "";
    draft.companyName = value("sa-company-name");
    draft.brandLogoText = value("sa-brand");
    draft.pages.home.heroTitle = value("sa-hero-title");
    draft.pages.home.heroIntro = value("sa-hero-intro");
    draft.pages.about.intro = value("sa-about-intro");
    draft.contact.email = value("sa-contact-email");
    draft.contact.phone = value("sa-contact-phone");
    draft.contact.address = value("sa-contact-address");
    draft.audience = value("sa-audience");
    draft.sellingPoints = value("sa-selling-points").split("\n").map((line) => line.trim()).filter(Boolean);
    draft.forbiddenContent = value("sa-forbidden");
    draft.products = [...document.querySelectorAll(".sa-product")].map((card) => {
      const before = data.draft.products.find((p) => p.id === card.dataset.productId) || {};
      return {
        ...before,
        id: card.dataset.productId,
        name: card.querySelector(".sa-p-name").value.trim(),
        description: card.querySelector(".sa-p-desc").value.trim(),
        specs: parseSpecs(card.querySelector(".sa-p-specs").value),
        imageKind: card.querySelector(".sa-p-kind").value,
        imageAlt: card.querySelector(".sa-p-alt").value.trim(),
      };
    }).filter((product) => product.name || product.description);
    return draft;
  }

  function productCard(product) {
    const asset = data.assets.find((a) => a.id === product.imageAssetId);
    const thumb = asset
      ? `<span class="sa-thumb-wrap"><img class="sa-thumb" alt="${esc(product.imageAlt || product.name)}"
           src="/console/preview/${encodeURIComponent(data.site.projectId)}/assets/${encodeURIComponent(asset.fileName)}">
         ${product.imageKind === "virtual" ? '<span class="sa-virtual">虚拟产品仅供浏览</span>' : ""}</span>`
      : `<span class="sa-thumb-wrap"><span class="sa-thumb" style="display:grid;place-items:center;background:var(--brand-soft)">暂无图片</span>
         ${product.imageKind === "virtual" ? '<span class="sa-virtual">虚拟产品仅供浏览</span>' : ""}</span>`;
    return `<section class="sa-product" data-product-id="${esc(product.id)}">
      <div class="sa-product-head"><h3>${esc(product.name || "未命名产品")}</h3>
        <button type="button" class="btn btn-ghost btn-small sa-p-remove">删除产品</button></div>
      <div class="sa-row" style="align-items:flex-start">${thumb}
        <div style="flex:1;min-width:240px">
          <label class="field">产品图片类型
            <select class="sa-p-kind">
              <option value="real" ${product.imageKind === "real" ? "selected" : ""}>真实照片</option>
              <option value="virtual" ${product.imageKind === "virtual" ? "selected" : ""}>虚拟图片（标注「虚拟产品仅供浏览」）</option>
              <option value="" ${!product.imageKind ? "selected" : ""}>暂无图片</option>
            </select></label>
          <label class="field">上传 / 替换图片（PNG/JPG/WebP，≤2MB）
            <input type="file" class="sa-p-file" accept="image/png,image/jpeg,image/webp"></label>
          <button type="button" class="btn btn-ghost btn-small sa-p-upload">上传并替换草稿图片</button>
          <p class="muted small">替换只改草稿；重新生成、确认并发布后线上图片与标注才会更新。上传真实照片并选「真实照片」后，虚拟标注会消失。</p>
        </div>
      </div>
      <label class="field">产品名称<input class="sa-p-name" value="${esc(product.name)}"></label>
      <label class="field">产品介绍<textarea class="sa-p-desc" rows="3">${esc(product.description)}</textarea></label>
      <label class="field">规格参数（每行一条，格式：名称：值）
        <textarea class="sa-p-specs sa-specs">${esc(specsText(product.specs))}</textarea></label>
      <label class="field">图片说明（alt）<input class="sa-p-alt" value="${esc(product.imageAlt)}"></label>
    </section>`;
  }

  function proposalHtml(proposal) {
    const pending = proposal.state === "pending";
    const changed = pending && proposal.content
      ? JSON.stringify(proposal.content) !== JSON.stringify(data.draft) : false;
    return `<section class="sa-product">
      <p><strong>${esc(proposal.summary || "助手提案")}</strong>
        <span class="chip">${esc({ pending: "待您确认", confirmed: "已确认写入草稿", rejected: "已拒绝" }[proposal.state] || proposal.state)}</span></p>
      <p class="muted small">指令：${esc(proposal.instruction)} · ${esc(dateText(proposal.createdAt))} · 来源：${esc(proposal.source === "agent-model" ? "模型拟定" : "安全整理（无模型）")}</p>
      ${proposal.needsMaterial?.length ? `<p>待补充材料：</p><ul class="sa-list">${proposal.needsMaterial.map((item) => `<li>${esc(item)}</li>`).join("")}</ul>` : ""}
      ${pending ? `<p class="muted small">${changed ? "确认后仅写入草稿，不会直接发布；仍需生成预览、确认并通过发布门禁。" : "本提案不改变草稿内容（材料不足时助手不会编造）。"}</p>
      <div class="sa-row">
        <button type="button" class="btn btn-primary btn-small" data-proposal-confirm="${esc(proposal.id)}">确认写入草稿</button>
        <button type="button" class="btn btn-ghost btn-small" data-proposal-reject="${esc(proposal.id)}">拒绝并丢弃</button>
      </div>` : ""}
    </section>`;
  }

  function render() {
    const { site, draft } = data;
    const published = Boolean(site.publish);
    document.title = `${site.name} · 站点后台`;
    document.getElementById("sa-app").innerHTML = `
      <header class="sa-head">
        <div>
          <p class="eyebrow">站点后台 · /sites/${esc(site.slug)}/admin</p>
          <h1>${esc(draft.companyName || site.name)}</h1>
          <p class="muted">草稿版本 ${data.draftRevision} · 已发布版本 ${data.publishedRevision || "暂无"}
            · ${published ? `线上站点 <a href="${esc(site.siteUrl)}" target="_blank" rel="noopener noreferrer">${esc(site.siteUrl)}</a>（${esc(dateText(site.publish.publishedAt))} 发布）` : "尚未发布"}
            ${data.hasUnpublishedChanges ? ' · <span class="chip chip-warn">草稿有未发布修改</span>' : ' · <span class="chip chip-ok">草稿与线上一致</span>'}</p>
        </div>
        <div class="sa-row">
          <a class="btn btn-ghost" href="/console">返回控制台</a>
          ${published ? `<a class="btn btn-ghost" href="${esc(site.siteUrl)}" target="_blank" rel="noopener noreferrer">查看线上站点</a>` : ""}
        </div>
      </header>

      <section class="card sa-card">
        <h2>发布流程</h2>
        <p class="muted">保存草稿不会影响线上站点。流程：保存草稿 → 生成预览 → 预览确认 → 发布（视觉评审、交付评审、模型文案三道门禁全部通过才可发布，未配置/未通过会被拦截并说明原因）。</p>
        <div class="sa-row">
          <button id="sa-save" class="btn btn-primary" type="button">保存草稿</button>
          <button id="sa-generate" class="btn btn-ghost" type="button">生成预览</button>
          <a class="btn btn-ghost" href="/console/preview/${encodeURIComponent(site.projectId)}/home" target="_blank" rel="noopener noreferrer">打开预览</a>
          <button id="sa-confirm" class="btn btn-ghost" type="button">确认预览</button>
          <button id="sa-publish" class="btn btn-primary" type="button">发布到线上</button>
          ${site.rollbackAvailable ? '<button id="sa-rollback" class="btn btn-ghost" type="button">回滚上一版本</button>' : ""}
        </div>
        <p id="sa-flow-status" class="sa-status muted" role="status">
          ${site.materialsChangedSinceGeneration ? "草稿已在生成后变更，请重新生成预览后再确认发布。" : ""}
          审核状态：${esc(site.review?.state || "暂无")}</p>
      </section>

      <div class="sa-grid">
        <section class="card sa-card">
          <h2>首页</h2>
          <label class="field">公司名称<input id="sa-company-name" value="${esc(draft.companyName)}"></label>
          <label class="field">品牌标识文字<input id="sa-brand" value="${esc(draft.brandLogoText)}"></label>
          <label class="field">首页主标题（留空则用公司名称）<input id="sa-hero-title" value="${esc(draft.pages.home.heroTitle)}"></label>
          <label class="field">首页介绍<textarea id="sa-hero-intro" rows="4">${esc(draft.pages.home.heroIntro)}</textarea></label>
          <label class="field">卖点（每行一条）<textarea id="sa-selling-points" rows="4">${esc(draft.sellingPoints.join("\n"))}</textarea></label>
        </section>
        <section class="card sa-card">
          <h2>关于我们与联系方式</h2>
          <label class="field">关于我们介绍<textarea id="sa-about-intro" rows="5">${esc(draft.pages.about.intro)}</textarea></label>
          <label class="field">目标客户<input id="sa-audience" value="${esc(draft.audience)}"></label>
          <label class="field">联系邮箱<input id="sa-contact-email" type="email" value="${esc(draft.contact.email)}"></label>
          <label class="field">联系电话<input id="sa-contact-phone" value="${esc(draft.contact.phone)}"></label>
          <label class="field">公司地址<input id="sa-contact-address" value="${esc(draft.contact.address)}"></label>
          <label class="field">禁止出现的内容（无禁忌请填「无」）<input id="sa-forbidden" value="${esc(draft.forbiddenContent)}"></label>
        </section>
      </div>

      <section class="card sa-card">
        <div class="sa-product-head"><h2>产品</h2>
          <button id="sa-add-product" class="btn btn-ghost btn-small" type="button">添加产品</button></div>
        <div id="sa-products">${draft.products.map(productCard).join("") || '<p class="muted">暂无产品，点击「添加产品」补充。</p>'}</div>
      </section>

      <section class="card sa-card">
        <h2>运营助手（只拟草稿，不发布）</h2>
        <p class="muted">例如：「把首页标题改成：专注精密连接件」「整理卖点和首页介绍」。助手只用现有资料拟定提案，不编造价格、认证和数字；提案经您确认后才写入草稿，发布仍走上面的流程。提问前请先保存草稿，助手以已保存的草稿为准。</p>
        <label class="field">给助手的指令<textarea id="sa-agent-instruction" rows="3" placeholder="请描述想修改的内容…"></textarea></label>
        <button id="sa-agent-run" class="btn btn-primary" type="button">让助手拟定提案</button>
        <div id="sa-proposals" style="margin-top:16px">${data.proposals.map(proposalHtml).join("") || '<p class="muted">暂无助手提案。</p>'}</div>
      </section>

      <section class="card sa-card">
        <h2>询盘收件箱（${data.leads.length}）</h2>
        ${data.leads.length ? data.leads.map((lead) => `
          <section class="sa-product">
            <p><strong>${esc(lead.company || "未填公司")}</strong> · ${esc(lead.contactPerson || "")}
              · ${esc(lead.email || "")} · ${esc(dateText(lead.createdAt))}</p>
            <p class="muted small">${esc(lead.countryRegion || "")} ${esc(lead.productLine || "")}</p>
            <p>${esc(lead.message || "")}</p>
          </section>`).join("") : '<p class="muted">暂无询盘。访客在站点联系页提交后会出现在这里。</p>'}
      </section>

      <section class="card sa-card">
        <h2>操作记录</h2>
        <ul class="sa-list sa-audit">
          ${data.audit.map((entry) => `<li>${esc(dateText(entry.at))} · ${esc(entry.actor)} · ${esc(entry.action)}
            ${entry.fields?.length ? `· 字段：${esc(entry.fields.join(", "))}` : ""} · 来源：${esc(entry.source)}</li>`).join("") || "<li>暂无记录</li>"}
        </ul>
      </section>`;
    bind();
  }

  async function refresh(message) {
    data = await api(apiBase);
    render();
    if (message) toast(message);
  }

  async function saveDraft() {
    data = await api(`${apiBase}/draft`, { method: "PUT", body: { content: collectDraft() } });
    render();
    return data;
  }

  function flowStatus(message, isError = false) {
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
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    throw new Error("生成超时，请稍后刷新查看");
  }

  function bind() {
    const on = (id, event, handler) => document.getElementById(id)?.addEventListener(event, handler);
    const guard = (fn) => async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try { await fn(event); } catch (error) { flowStatus(error.message, true); }
      finally { button.disabled = false; }
    };

    on("sa-save", "click", guard(async () => { await saveDraft(); toast("草稿已保存，线上站点不受影响"); }));
    on("sa-generate", "click", guard(async () => {
      await saveDraft();
      const { job } = await api(`${apiBase}/generate`, { method: "POST", body: {} });
      await pollJob(job.id);
      await refresh("预览已生成，请打开预览检查后确认");
    }));
    on("sa-confirm", "click", guard(async () => {
      await api(`${apiBase}/confirm`, { method: "POST", body: {} });
      await refresh("预览已确认，可以发布");
    }));
    on("sa-publish", "click", guard(async () => {
      await api(`${apiBase}/publish`, { method: "POST", body: {} });
      await refresh("已发布到线上");
    }));
    on("sa-rollback", "click", guard(async () => {
      await api(`${apiBase}/rollback`, { method: "POST", body: {} });
      await refresh("已回滚到上一版本");
    }));

    on("sa-add-product", "click", () => {
      data.draft = collectDraft();
      data.draft.products.push({
        id: `prod_${Date.now().toString(36)}`, name: "", description: "",
        specs: [], imageAssetId: "", imageKind: "", imageAlt: "",
      });
      render();
    });
    document.querySelectorAll(".sa-p-remove").forEach((button) => {
      button.addEventListener("click", () => {
        const card = button.closest(".sa-product");
        data.draft = collectDraft();
        data.draft.products = data.draft.products.filter((p) => p.id !== card.dataset.productId);
        render();
      });
    });
    document.querySelectorAll(".sa-p-upload").forEach((button) => {
      button.addEventListener("click", guard(async () => {
        const card = button.closest(".sa-product");
        const file = card.querySelector(".sa-p-file").files[0];
        if (!file) throw new Error("请先选择图片文件");
        const kind = card.querySelector(".sa-p-kind").value === "virtual" ? "virtual" : "real";
        await saveDraft(); // keep other edits before the image replace reloads state
        const dataBase64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        data = await api(`${apiBase}/products/${encodeURIComponent(card.dataset.productId)}/image`, {
          method: "POST",
          body: { dataBase64, fileName: file.name, kind, alt: card.querySelector(".sa-p-alt").value.trim() },
        });
        render();
        toast(kind === "virtual" ? "虚拟图片已写入草稿（带标注）" : "真实照片已写入草稿，重新发布后虚拟标注消失");
      }));
    });

    on("sa-agent-run", "click", guard(async () => {
      const instruction = document.getElementById("sa-agent-instruction").value.trim();
      if (!instruction) throw new Error("请填写给助手的指令");
      data = await api(`${apiBase}/agent`, { method: "POST", body: { instruction } });
      render();
      toast("助手提案已生成，请确认或拒绝");
    }));
    document.querySelectorAll("[data-proposal-confirm]").forEach((button) => {
      button.addEventListener("click", guard(async () => {
        data = await api(`${apiBase}/agent/proposals/${encodeURIComponent(button.dataset.proposalConfirm)}/confirm`,
          { method: "POST", body: {} });
        render();
        toast("提案已写入草稿（未发布）");
      }));
    });
    document.querySelectorAll("[data-proposal-reject]").forEach((button) => {
      button.addEventListener("click", guard(async () => {
        data = await api(`${apiBase}/agent/proposals/${encodeURIComponent(button.dataset.proposalReject)}/reject`,
          { method: "POST", body: {} });
        render();
        toast("提案已拒绝并丢弃");
      }));
    });
  }

  (async function boot() {
    try {
      const me = await api("/api/auth/me");
      csrfToken = me.csrfToken || csrfToken;
      await refresh();
    } catch (error) {
      document.getElementById("sa-app").innerHTML = `
        <section class="card sa-card">
          <h1>站点后台</h1>
          <p>${esc(error.message)}</p>
          <p><a class="btn btn-primary" href="/console?next=${encodeURIComponent(location.pathname)}">前往登录</a></p>
        </section>`;
    }
  })();
})();
