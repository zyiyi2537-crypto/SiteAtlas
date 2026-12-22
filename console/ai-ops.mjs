// AI-assistant operations for the per-site CMS admin.
//
// The assistant never edits directly: natural-language instructions,
// bulk imports and batch actions are parsed (model first, deterministic
// fallback) into a whitelist of structured operations. Operations are
// previewed as a diff, the customer confirms, and only then are they
// applied to the DRAFT. Publishing still goes through the existing
// generate -> preview -> confirm -> fail-closed gates.
//
// Evidence rule: operations may only carry facts from the current
// draft/CMS, the customer instruction, or imported material. The
// server re-checks the resulting draft against those sources and
// rejects invented prices / certifications / numbers.

import zlib from "node:zlib";

const str = (v, max = 2000) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const arr = (v) => (Array.isArray(v) ? v : []);

export const CONTENT_PATHS = {
  "companyName": "公司名称",
  "brandLogoText": "品牌文字",
  "audience": "目标客户",
  "forbiddenContent": "禁止内容",
  "pages.home.heroTitle": "首页标题",
  "pages.home.heroIntro": "首页介绍",
  "pages.about.intro": "关于我们介绍",
  "contact.email": "联系邮箱",
  "contact.phone": "联系电话",
  "contact.address": "联系地址",
};
export const CMS_COLLECTION_NAMES = ["articles", "columns", "tags", "links", "banners"];
export const STYLE_NAME_TO_PRESET = {
  "现代商务": "modern", "简约清爽": "minimal", "工业专业": "industrial",
  "经典稳重": "classic", "活力零售": "retail", "深色科技": "tech",
  "集团动态": "corporate", "企业官网": "corporate", "奥克斯": "corporate",
  "暖陶拱窗": "clay", "黑白型录": "catalog", "明黄铭牌": "nameplate",
  "雾紫轻透": "frost", "空间画册": "vista",
  modern: "modern", minimal: "minimal", industrial: "industrial",
  classic: "classic", retail: "retail", tech: "tech", corporate: "corporate",
  clay: "clay", catalog: "catalog", nameplate: "nameplate",
  frost: "frost", vista: "vista",
};

function sanitizeSpecs(value) {
  if (typeof value === "string") {
    return value.split(/[\n;；]/).map((line) => {
      const m = line.match(/^([^:：=]+)[:：=]\s*(.*)$/);
      return m ? { label: str(m[1], 120), value: str(m[2], 300) } : null;
    }).filter((s) => s && (s.label || s.value)).slice(0, 20);
  }
  return arr(value).slice(0, 20)
    .map((s) => ({ label: str(s?.label, 120), value: str(s?.value, 300) }))
    .filter((s) => s.label || s.value);
}
function sanitizeProductInput(p = {}) {
  return {
    name: str(p.name, 200),
    description: str(p.description, 2000),
    specs: sanitizeSpecs(p.specs),
    imageAssetId: str(p.imageAssetId ?? p.assetId, 80),
    imageKind: ["real", "virtual"].includes(p.imageKind) ? p.imageKind : "",
    imageAlt: str(p.imageAlt, 200),
    visibility: p.visibility === "internal" ? "internal" : "public",
  };
}
function sanitizeCmsItemInput(collection, item = {}) {
  if (collection === "articles") return {
    title: str(item.title, 200), summary: str(item.summary, 1000),
    body: typeof item.body === "string" ? item.body.slice(0, 50000) : "",
    columnId: str(item.columnId, 80), coverAssetId: str(item.coverAssetId, 80),
    tags: arr(item.tags).map((t) => str(t, 60)).filter(Boolean).slice(0, 20),
    // scheduled = draft-side timing intent only (no auto-publish);
    // the server sanitizer drops it to draft without a valid date.
    status: ["published", "scheduled"].includes(item.status) ? item.status : "draft",
    scheduledAt: item.status === "scheduled" ? str(item.scheduledAt, 40) : "",
  };
  if (collection === "columns") return {
    name: str(item.name, 120), visible: item.visible !== false,
    sort: Number.isFinite(Number(item.sort)) ? Math.trunc(Number(item.sort)) : 0,
  };
  if (collection === "tags") return { name: str(item.name, 60) };
  if (collection === "links") return {
    name: str(item.name, 120), url: str(item.url, 500), visible: item.visible !== false,
    sort: Number.isFinite(Number(item.sort)) ? Math.trunc(Number(item.sort)) : 0,
  };
  return {
    title: str(item.title, 200), subtitle: str(item.subtitle, 500),
    assetId: str(item.assetId, 80), linkUrl: str(item.linkUrl, 500),
    visible: item.visible !== false,
    sort: Number.isFinite(Number(item.sort)) ? Math.trunc(Number(item.sort)) : 0,
  };
}

// Whitelist-sanitize operations from any source (model / client /
// parser). Unknown types and fields are dropped, never executed.
export function sanitizeOperations(input, { stylePresets = {} } = {}) {
  const out = [];
  for (const raw of arr(input).slice(0, 100)) {
    if (!raw || typeof raw !== "object") continue;
    const type = str(raw.type, 40);
    if (type === "content.set" && Object.hasOwn(CONTENT_PATHS, raw.path)) {
      out.push({ type, path: raw.path, value: str(raw.value, 4000),
        label: `修改${CONTENT_PATHS[raw.path]}` });
    } else if (type === "sellingPoints.set") {
      const points = (Array.isArray(raw.value) ? raw.value : String(raw.value || "").split(/[\n,，、]/))
        .map((p) => str(p, 300)).filter(Boolean).slice(0, 10);
      out.push({ type, value: points, label: "更新卖点" });
    } else if (type === "product.add") {
      const product = sanitizeProductInput(raw.product || raw);
      if (product.name) out.push({ type, product, label: `新增产品「${product.name}」` });
    } else if (type === "product.update") {
      const fields = {};
      const src = raw.fields && typeof raw.fields === "object" ? raw.fields : raw;
      if (src.name !== undefined) fields.name = str(src.name, 200);
      if (src.description !== undefined) fields.description = str(src.description, 2000);
      if (src.specs !== undefined) fields.specs = sanitizeSpecs(src.specs);
      if (src.imageAssetId !== undefined) fields.imageAssetId = str(src.imageAssetId, 80);
      if (["real", "virtual"].includes(src.imageKind)) fields.imageKind = src.imageKind;
      if (src.imageAlt !== undefined) fields.imageAlt = str(src.imageAlt, 200);
      out.push({ type, id: str(raw.id, 80), name: str(raw.name ?? raw.productName, 200),
        fields, label: `更新产品「${str(raw.name ?? raw.productName, 200) || raw.id || ""}」` });
    } else if (type === "product.delete") {
      out.push({ type, id: str(raw.id, 80), name: str(raw.name ?? raw.productName, 200),
        label: `删除产品「${str(raw.name ?? raw.productName, 200) || raw.id || ""}」` });
    } else if (type === "cms.add" && CMS_COLLECTION_NAMES.includes(raw.collection)) {
      const item = sanitizeCmsItemInput(raw.collection, raw.item || raw);
      const title = item.title || item.name;
      if (title) out.push({ type, collection: raw.collection, item,
        label: `新增${{ articles: "文章", columns: "栏目", tags: "标签", links: "友情链接", banners: "横幅" }[raw.collection]}「${title}」` });
    } else if (type === "cms.update" && CMS_COLLECTION_NAMES.includes(raw.collection)) {
      const item = sanitizeCmsItemInput(raw.collection, raw.fields || raw.item || {});
      // Only forward fields the caller actually sent.
      const sent = raw.fields || raw.item || {};
      for (const key of Object.keys(item)) if (!(key in sent)) delete item[key];
      out.push({ type, collection: raw.collection, id: str(raw.id, 80),
        name: str(raw.name ?? raw.title, 200), fields: item,
        label: `更新${raw.collection}「${str(raw.name ?? raw.title, 200) || raw.id || ""}」` });
    } else if (type === "cms.delete" && CMS_COLLECTION_NAMES.includes(raw.collection)) {
      out.push({ type, collection: raw.collection, id: str(raw.id, 80),
        name: str(raw.name ?? raw.title, 200),
        label: `删除${raw.collection}「${str(raw.name ?? raw.title, 200) || raw.id || ""}」` });
    } else if (type === "cms.settings") {
      const src = raw.fields || raw;
      const fields = {};
      for (const key of ["seoTitle", "seoDescription", "seoKeywords", "footerText", "icp"]) {
        if (src[key] !== undefined) fields[key] = str(src[key], key === "seoDescription" ? 500 : 300);
      }
      out.push({ type, fields, label: "更新站点 SEO / 页脚设置" });
    } else if (type === "style.set") {
      const preset = STYLE_NAME_TO_PRESET[str(raw.preset ?? raw.value, 40)]
        || str(raw.preset ?? raw.value, 40);
      if (preset && (Object.keys(stylePresets).length === 0 || stylePresets[preset])) {
        out.push({ type, preset, label: `切换风格为「${preset}」` });
      }
    }
  }
  return out;
}

function setPath(obj, path, value) {
  const parts = path.split(".");
  let cur = obj;
  for (const part of parts.slice(0, -1)) cur = cur[part] ??= {};
  cur[parts.at(-1)] = value;
}
function getPath(obj, path) {
  return path.split(".").reduce((cur, part) => cur?.[part], obj);
}

// Apply sanitized operations to cloned draft + cms. Returns the new
// state plus human diff lines. Pure: callers persist/audit.
export function applyOperations({ content, cms, style }, operations, { newId }) {
  const nextContent = structuredClone(content);
  const nextCms = structuredClone(cms);
  let nextStyle = style;
  const diff = [];
  const skipped = [];
  for (const op of operations) {
    if (op.type === "content.set") {
      const before = getPath(nextContent, op.path) || "";
      setPath(nextContent, op.path, op.value);
      diff.push({ label: op.label, before: String(before).slice(0, 200), after: op.value.slice(0, 200) });
    } else if (op.type === "sellingPoints.set") {
      diff.push({ label: op.label, before: (nextContent.sellingPoints || []).join("、"),
        after: op.value.join("、") });
      nextContent.sellingPoints = op.value;
    } else if (op.type === "product.add") {
      const existing = nextContent.products.find((p) => p.name === op.product.name);
      if (existing) {
        Object.assign(existing, { ...op.product, id: existing.id,
          imageAssetId: op.product.imageAssetId || existing.imageAssetId,
          imageKind: op.product.imageKind || existing.imageKind });
        diff.push({ label: `更新已有产品「${op.product.name}」`, before: "", after: op.product.description.slice(0, 200) });
      } else {
        nextContent.products.push({ id: newId("prod"), ...op.product });
        diff.push({ label: op.label, before: "", after: op.product.description.slice(0, 200) });
      }
    } else if (op.type === "product.update") {
      const product = nextContent.products.find((p) => (op.id && p.id === op.id)
        || (op.name && p.name === op.name));
      if (!product) { skipped.push(`产品「${op.name || op.id}」不存在，已跳过`); continue; }
      const before = product.description || product.name;
      Object.assign(product, op.fields);
      diff.push({ label: op.label, before: String(before).slice(0, 200),
        after: String(product.description || product.name).slice(0, 200) });
    } else if (op.type === "product.delete") {
      const idx = nextContent.products.findIndex((p) => (op.id && p.id === op.id)
        || (op.name && p.name === op.name));
      if (idx < 0) { skipped.push(`产品「${op.name || op.id}」不存在，已跳过`); continue; }
      diff.push({ label: op.label, before: nextContent.products[idx].name, after: "（删除）" });
      nextContent.products.splice(idx, 1);
    } else if (op.type === "cms.add") {
      const item = { id: newId(op.collection.slice(0, 3)), ...op.item };
      nextCms[op.collection].push(item);
      diff.push({ label: op.label, before: "", after: String(item.summary || item.subtitle || item.url || "").slice(0, 200) });
    } else if (op.type === "cms.update") {
      const item = nextCms[op.collection].find((x) => (op.id && x.id === op.id)
        || (op.name && (x.name === op.name || x.title === op.name)));
      if (!item) { skipped.push(`${op.collection}「${op.name || op.id}」不存在，已跳过`); continue; }
      Object.assign(item, op.fields);
      diff.push({ label: op.label, before: "", after: String(item.title || item.name || "").slice(0, 200) });
    } else if (op.type === "cms.delete") {
      const idx = nextCms[op.collection].findIndex((x) => (op.id && x.id === op.id)
        || (op.name && (x.name === op.name || x.title === op.name)));
      if (idx < 0) { skipped.push(`${op.collection}「${op.name || op.id}」不存在，已跳过`); continue; }
      diff.push({ label: op.label, before: nextCms[op.collection][idx].title || nextCms[op.collection][idx].name || "", after: "（删除）" });
      nextCms[op.collection].splice(idx, 1);
    } else if (op.type === "cms.settings") {
      Object.assign(nextCms.settings, op.fields);
      diff.push({ label: op.label, before: "", after: Object.entries(op.fields)
        .map(([k, v]) => `${k}: ${v}`).join("；").slice(0, 200) });
    } else if (op.type === "style.set") {
      diff.push({ label: op.label, before: nextStyle || "", after: op.preset });
      nextStyle = op.preset;
    }
  }
  return { content: nextContent, cms: nextCms, style: nextStyle, diff, skipped };
}

// ------------------------------------------------ deterministic NL parse
export function parseInstruction(text, { products = [], banners = [] } = {}) {
  const ops = [];
  const needsMaterial = [];
  const t = String(text || "").trim();
  const after = (pattern) => {
    const m = t.match(pattern);
    if (!m) return "";
    // Multi-sentence instructions: cut the value where the next
    // instruction begins instead of swallowing the rest.
    return m[1].trim()
      .split(/。(?=(?:把|新增|添加|加一个|换成|切换|删除|下架|写一|联系|公司名称|目标客户|卖点|SEO|首页|关于))/)
      .at(0).replace(/[。；;]$/, "").trim();
  };
  const setOp = (path, value) => { if (value) ops.push({ type: "content.set", path, value }); };

  setOp("pages.home.heroTitle",
    after(/(?:首页标题|主标题|hero\s*title)[^:：\n]*[:：]\s*(.+)/i)
    || after(/(?:首页标题|主标题)(?:改成|改为|换成|设为)\s*[「《"]?([^」》"\n]+)/));
  setOp("pages.home.heroIntro",
    after(/(?:首页介绍|首页简介)[^:：\n]*[:：]\s*(.+)/)
    || after(/(?:首页介绍|首页简介)(?:改成|改为|换成|设为)\s*(.+)/));
  setOp("pages.about.intro",
    after(/(?:关于我们介绍|关于介绍|公司简介|公司介绍)[^:：\n]*[:：]\s*(.+)/)
    || after(/(?:关于我们介绍|关于介绍|公司简介|公司介绍)(?:改成|改为|换成|设为)\s*(.+)/));
  setOp("companyName", after(/(?:公司名称|公司名)(?:改成|改为|换成|设为|[:：])\s*(.+)/));
  setOp("audience", after(/(?:目标客户|客户群体)(?:改成|改为|换成|设为|[:：])\s*(.+)/));
  if (/邮箱|email/i.test(t)) {
    const email = t.match(/[^\s@，。；;]+@[^\s@，。；;]+\.[^\s@，。；;]+/);
    if (email) setOp("contact.email", email[0]);
  }
  if (/电话|phone/i.test(t)) {
    const phone = t.match(/(?:\+?\d[\d\s-]{6,}\d)/);
    if (phone) setOp("contact.phone", phone[0].trim());
  }
  setOp("contact.address", after(/(?:公司地址|联系地址|地址)[^:：\n]*[:：]\s*(.+)/)
    || after(/(?:公司地址|联系地址|地址)(?:改成|改为|换成|设为)\s*(.+)/));

  const selling = after(/卖点(?:改成|改为|换成|设为|[:：])\s*(.+)/);
  if (selling) ops.push({ type: "sellingPoints.set", value: selling });

  // Style switch by preset name.
  for (const [name, preset] of Object.entries(STYLE_NAME_TO_PRESET)) {
    if (name.length >= 3 && t.includes(name) && /风格|样式|换|切换|改/.test(t)) {
      ops.push({ type: "style.set", preset });
      break;
    }
  }

  // Add product: 新增产品：名称，介绍… / 加一个产品「名称」…
  const addProduct = t.match(/(?:新增|添加|加一个|加个|上架)产品\s*[:：]?\s*[「《"]?([^」》"，,：:\n]+)[」》"]?\s*(?:[:：，,]\s*([\s\S]+))?/);
  if (addProduct) {
    const rest = (addProduct[2] || "").trim()
      .split(/。(?=(?:把|新增|添加|换成|切换|删除|写一|联系|首页|关于))/).at(0);
    const specLines = rest.split(/\n/).filter((l) => /[:：]/.test(l) && l.length < 80);
    const description = rest.split(/\n/).filter((l) => !specLines.includes(l)).join(" ").trim();
    ops.push({ type: "product.add", product: {
      name: addProduct[1].trim(), description,
      specs: sanitizeSpecs(specLines.join("\n")),
    } });
    if (!description) needsMaterial.push(`产品「${addProduct[1].trim()}」缺介绍，请补充产品说明或批量导入资料`);
  }
  const deleteProduct = t.match(/(?:删除|下架|移除)产品\s*[:：]?\s*[「《"]?([^」》"，,。\n]+)/);
  if (deleteProduct) ops.push({ type: "product.delete", name: deleteProduct[1].trim() });
  for (const product of products) {
    if (!product.name || !t.includes(product.name) || addProduct?.[1]?.trim() === product.name) continue;
    const desc = after(new RegExp(
      `${product.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^:：\\n]*(?:介绍|描述)[^:：\\n]*[:：]\\s*(.+)`));
    if (desc) ops.push({ type: "product.update", name: product.name, fields: { description: desc } });
  }

  // Banner add / retitle.
  const addBanner = t.match(/(?:新增|添加|加一个|加个)(?:横幅|Banner|banner|广告)\s*[:：]?\s*([^|｜\n]+)(?:[|｜]\s*([^\n]+))?/);
  if (addBanner) {
    ops.push({ type: "cms.add", collection: "banners",
      item: { title: addBanner[1].trim(), subtitle: (addBanner[2] || "").trim(), visible: true } });
  } else if (/(?:横幅|Banner|banner)/.test(t) && banners.length) {
    const title = after(/(?:横幅|Banner|banner)(?:标题)?(?:改成|改为|换成|设为|[:：])\s*(.+)/);
    if (title) ops.push({ type: "cms.update", collection: "banners",
      id: banners[0].id, name: banners[0].title, fields: { title } });
  }

  // Article: 写一篇文章：标题，正文… / 新增文章《标题》…
  const addArticle = t.match(/(?:写一?篇|新增|添加|发布一?篇)文章\s*[:：]?\s*[《「"]?([^》」"，,：:\n]+)[》」"]?\s*(?:[:：，,]\s*([\s\S]+))?/);
  if (addArticle) {
    const body = (addArticle[2] || "").trim();
    ops.push({ type: "cms.add", collection: "articles", item: {
      title: addArticle[1].trim(), summary: body.split(/[。！？.!?]/)[0]?.slice(0, 200) || "",
      body, status: "draft",
    } });
    if (!body) needsMaterial.push(`文章「${addArticle[1].trim()}」缺正文，请补充内容，助手不会编造`);
  }

  const addColumn = t.match(/(?:新增|添加|加一个)栏目\s*[:：]?\s*[「《"]?([^」》"，,。\n]+)/);
  if (addColumn) ops.push({ type: "cms.add", collection: "columns", item: { name: addColumn[1].trim() } });
  const addTag = t.match(/(?:新增|添加|加一个)标签\s*[:：]?\s*[「《"]?([^」》"，,。\n]+)/);
  if (addTag) ops.push({ type: "cms.add", collection: "tags", item: { name: addTag[1].trim() } });
  const addLink = t.match(/(?:新增|添加|加一个)友情链接\s*[:：]?\s*[「《"]?([^」》"，,：:\n]+)[」》"]?\s*(https?:\/\/[^\s，。]+)?/);
  if (addLink) {
    if (addLink[2]) ops.push({ type: "cms.add", collection: "links",
      item: { name: addLink[1].trim(), url: addLink[2] } });
    else needsMaterial.push("友情链接缺网址，请补充链接地址");
  }

  const seoTitle = after(/(?:SEO标题|搜索标题)(?:改成|改为|换成|设为|[:：])\s*(.+)/i);
  const seoDesc = after(/(?:SEO描述|搜索描述)(?:改成|改为|换成|设为|[:：])\s*(.+)/i);
  if (seoTitle || seoDesc) {
    ops.push({ type: "cms.settings", fields: {
      ...(seoTitle ? { seoTitle } : {}), ...(seoDesc ? { seoDescription: seoDesc } : {}),
    } });
  }

  if (/价格|报价|认证|证书|资质/.test(t) && !ops.length) {
    needsMaterial.push("价格/认证资料未在指令中给出：请提供真实价格或认证材料，助手不会编造");
  }
  return { operations: ops, needsMaterial };
}

// ------------------------------------------------ bulk import parsing
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  const src = String(text || "").replace(/\r\n/g, "\n");
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

const CSV_HEADERS = {
  name: ["名称", "产品名称", "产品名", "标题", "name", "title", "product"],
  description: ["介绍", "描述", "说明", "产品介绍", "description", "desc", "summary", "摘要"],
  specs: ["规格", "参数", "specs", "spec", "规格参数"],
  image: ["图片", "图片文件", "image", "photo", "文件名"],
  type: ["类型", "type", "类别"],
  body: ["正文", "内容", "body", "content"],
};
function csvItems(text, sourceFile) {
  const rows = parseCsv(text);
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = {};
  for (const [key, names] of Object.entries(CSV_HEADERS)) {
    col[key] = header.findIndex((h) => names.some((n) => n.toLowerCase() === h));
  }
  if (col.name < 0) return [];
  return rows.slice(1).map((r) => ({
    type: /文章|article|新闻/.test(r[col.type] || "") ? "article" : "product",
    name: str(r[col.name], 200),
    description: col.description >= 0 ? str(r[col.description], 2000) : "",
    body: col.body >= 0 ? String(r[col.body] || "").slice(0, 50000) : "",
    specs: col.specs >= 0 ? sanitizeSpecs(r[col.specs]) : [],
    imageFileName: col.image >= 0 ? str(r[col.image], 200) : "",
    sourceFile,
  })).filter((item) => item.name);
}

function textBlockItems(text, sourceFile) {
  const blocks = String(text || "").split(/\n\s*(?:-{3,}|={3,})\s*\n/)
    .map((b) => b.trim()).filter(Boolean);
  const items = [];
  for (const block of blocks) {
    const lines = block.split(/\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    const field = (names) => {
      for (const line of lines) {
        const m = line.match(/^([^:：]{1,12})[:：]\s*(.*)$/);
        if (m && names.includes(m[1].trim())) return m[2].trim();
      }
      return "";
    };
    const heading = lines[0].replace(/^#+\s*/, "");
    const typeField = field(["类型", "类别"]);
    const isArticle = /文章|新闻|article/i.test(typeField)
      || /^(?:文章|新闻)[:：]/.test(lines[0]);
    const name = field(["产品名称", "产品名", "名称", "标题", "文章标题"])
      || heading.replace(/^(?:产品|文章|新闻)[:：]\s*/, "");
    if (!name || name.length > 200) continue;
    const specLines = lines.filter((l) => /^[^:：]{1,12}[:：]/.test(l)
      && !/^(产品名称|产品名|名称|标题|文章标题|类型|类别|介绍|描述|说明|摘要|图片|正文|内容)[:：]/.test(l));
    const description = field(["介绍", "描述", "说明", "产品介绍", "摘要"])
      || lines.slice(1).filter((l) => !specLines.includes(l)
        && !/^[^:：]{1,12}[:：]/.test(l)).join(" ").trim();
    items.push({
      type: isArticle ? "article" : "product",
      name: str(name, 200),
      description: str(description, 2000),
      body: isArticle ? (field(["正文", "内容"]) || lines.slice(1).join("\n")) : "",
      specs: sanitizeSpecs(specLines.join("\n")),
      imageFileName: field(["图片", "图片文件", "文件名"]),
      sourceFile,
    });
  }
  return items;
}

// Cluster imported text into product/article items. CSV with a name
// column wins; otherwise --- separated blocks / headings.
export function clusterImportText(text, sourceFile = "") {
  const fromCsv = csvItems(text, sourceFile);
  if (fromCsv.length) return fromCsv;
  return textBlockItems(text, sourceFile);
}

// Match images to items: explicit filename reference first, then
// filename containing the item name, then remaining in order.
export function matchImportImages(items, images) {
  const used = new Set();
  const base = (name) => String(name || "").split(/[\\/]/).at(-1).toLowerCase();
  for (const item of items) {
    let image = null;
    if (item.imageFileName) {
      image = images.find((img) => !used.has(img.id)
        && base(img.fileName) === base(item.imageFileName));
    }
    if (!image && item.name) {
      image = images.find((img) => !used.has(img.id)
        && base(img.fileName).includes(item.name.toLowerCase()));
    }
    if (image) {
      used.add(image.id);
      item.imageAssetId = image.id;
      item.imageKind = image.kind === "virtual" ? "virtual" : "real";
      item.imageFileName = image.fileName;
    }
  }
  const rest = images.filter((img) => !used.has(img.id));
  for (const item of items) {
    if (item.imageAssetId || !rest.length) continue;
    const image = rest.shift();
    item.imageAssetId = image.id;
    item.imageKind = image.kind === "virtual" ? "virtual" : "real";
    item.imageFileName = image.fileName;
  }
  return items;
}

export function importItemsToOperations(items) {
  const ops = [];
  for (const item of arr(items).slice(0, 60)) {
    if (!str(item.name, 200)) continue;
    if (item.type === "article") {
      ops.push({ type: "cms.add", collection: "articles", item: {
        title: str(item.name, 200), summary: str(item.description, 1000),
        body: typeof item.body === "string" ? item.body.slice(0, 50000) : str(item.description, 2000),
        coverAssetId: str(item.imageAssetId, 80), status: "draft",
        tags: arr(item.tags).map((t) => str(t, 60)).filter(Boolean),
      } });
    } else if (item.type === "page") {
      if (item.name === "首页标题") ops.push({ type: "content.set", path: "pages.home.heroTitle", value: str(item.description, 200) });
      else if (item.name === "关于我们") ops.push({ type: "content.set", path: "pages.about.intro", value: str(item.description, 4000) });
      else ops.push({ type: "cms.add", collection: "articles", item: {
        title: str(item.name, 200), summary: str(item.description, 1000),
        body: str(item.description, 2000), status: "draft" } });
    } else {
      ops.push({ type: "product.add", product: {
        name: str(item.name, 200), description: str(item.description, 2000),
        specs: sanitizeSpecs(item.specs),
        imageAssetId: str(item.imageAssetId, 80),
        imageKind: ["real", "virtual"].includes(item.imageKind) ? item.imageKind : "",
        imageAlt: str(item.name, 200),
      } });
    }
  }
  return ops;
}

// ------------------------------------------------ docx text extraction
// Minimal ZIP reader (stored + deflate) for word/document.xml; no deps.
export function extractDocxText(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  // Find End Of Central Directory.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("不是有效的 docx 文件");
  const count = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n += 1) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localOffset = buf.readUInt32LE(offset + 42);
    const name = buf.toString("utf8", offset + 46, offset + 46 + nameLen);
    if (name === "word/document.xml") {
      const localNameLen = buf.readUInt16LE(localOffset + 26);
      const localExtraLen = buf.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + localNameLen + localExtraLen;
      const compressed = buf.subarray(dataStart, dataStart + compressedSize);
      const xml = (method === 8 ? zlib.inflateRawSync(compressed) : compressed)
        .toString("utf8");
      return xml
        .replace(/<w:tab[^>]*\/>/g, "\t")
        .replace(/<\/w:p>/g, "\n")
        .replace(/<[^>]+>/g, "")
        .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&")
        .split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
    }
    offset += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error("docx 中未找到正文（word/document.xml）");
}

export function extractTextFile(fileName, buffer) {
  const ext = String(fileName || "").toLowerCase().split(".").at(-1);
  if (ext === "docx") return extractDocxText(buffer);
  if (["txt", "md", "markdown", "csv"].includes(ext)) {
    return Buffer.from(buffer || []).toString("utf8").replace(/^\uFEFF/, "");
  }
  throw new Error(`不支持的文本文件类型 .${ext}（支持 txt / md / csv / docx）`);
}
