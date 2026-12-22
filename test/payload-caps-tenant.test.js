// Burn5 payload-caps: caps configurability, Payload collections
// front-read wiring, tenant isolation. Payload is not deployed; these
// tests pin the code contract a shared Payload sync must honour.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { resolveSiteCaps, HARD_MAX_PRODUCTS, HARD_MAX_ASSETS_PER_PROJECT } from "../src/site-caps.js";
import {
  buildFrontCollections, filterTenantDocs, assertTenantDoc,
  PAYLOAD_COLLECTIONS, CMS_TO_PAYLOAD_COLLECTIONS,
} from "../src/payload-collections.js";
import { planPayloadSchema } from "../src/payload-schema.js";
import { PayloadSandboxAdapter, PayloadHttpSandboxBackend } from "../src/payload-adapter.js";
import { runDeliveryPipeline } from "../src/delivery-service.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ---------------------------------------------------------------- caps

test("caps: defaults 12/20, env override, project override wins, clamp + invalid fallback", () => {
  assert.deepEqual({ ...resolveSiteCaps({ env: {} }) },
    { maxProducts: 12, maxAssets: 20, source: { maxProducts: "default", maxAssets: "default" } });
  const env = { SITEATLAS_MAX_PRODUCTS: "30", SITEATLAS_MAX_ASSETS_PER_PROJECT: "60" };
  assert.equal(resolveSiteCaps({ env }).maxProducts, 30);
  assert.equal(resolveSiteCaps({ env }).source.maxAssets, "env");
  const project = { limits: { maxProducts: 25 } };
  const caps = resolveSiteCaps({ env, project });
  assert.equal(caps.maxProducts, 25);
  assert.equal(caps.source.maxProducts, "project");
  assert.equal(caps.maxAssets, 60); // per-field independence
  assert.equal(resolveSiteCaps({ env: { SITEATLAS_MAX_PRODUCTS: "99999" } }).maxProducts, HARD_MAX_PRODUCTS);
  assert.equal(resolveSiteCaps({ env: {}, project: { limits: { maxAssets: 99999 } } }).maxAssets,
    HARD_MAX_ASSETS_PER_PROJECT);
  for (const bad of ["0", "-3", "abc", "1.5", ""]) {
    assert.equal(resolveSiteCaps({ env: { SITEATLAS_MAX_PRODUCTS: bad } }).maxProducts, 12, bad);
  }
  // Invalid project override falls back to env, not to zero/unbounded.
  assert.equal(resolveSiteCaps({ env, project: { limits: { maxProducts: -1 } } }).maxProducts, 30);
});

// ------------------------------------------------------- front projection

function cmsProject(overrides = {}) {
  return {
    id: "prj_a", orgId: "org_a", slug: "acme", name: "Acme",
    assets: [
      { id: "ast_pub", fileName: "cover.jpg", alt: "封面", kind: "real", visibility: "public" },
      { id: "ast_int", fileName: "secret.jpg", alt: "内部", kind: "real", visibility: "internal" },
      { id: "ast_virt", fileName: "banner.jpg", alt: "横幅", kind: "virtual", visibility: "public" },
    ],
    cms: {
      articles: [
        { id: "art_pub", title: "已发布文章", slug: "pub", columnId: "col_news", tags: ["新闻"], summary: "摘要", body: "正文内容", coverAssetId: "ast_pub", status: "published" },
        { id: "art_draft", title: "草稿文章", status: "draft" },
        { id: "art_sched", title: "定时文章", status: "scheduled", scheduledAt: "2999-01-01T00:00:00.000Z" },
        { id: "art_intcover", title: "内部封面文章", status: "published", coverAssetId: "ast_int" },
        { id: "art_foreign", title: "外站封面文章", status: "published", coverAssetId: "ast_other_project" },
      ],
      columns: [
        { id: "col_news", name: "公司新闻", slug: "news", sort: 1, visible: true },
        { id: "col_hidden", name: "隐藏栏目", slug: "hidden", sort: 0, visible: false },
      ],
      tags: [{ id: "tag_1", name: "新闻" }],
      links: [
        { id: "lnk_1", name: "伙伴", url: "https://example.com", visible: true },
        { id: "lnk_2", name: "隐藏链接", url: "https://example.org", visible: false },
        { id: "lnk_3", name: "坏链接", url: "javascript:alert(1)", visible: true },
      ],
      banners: [
        { id: "ban_1", title: "横幅一", subtitle: "副", assetId: "ast_virt", linkUrl: "https://example.com", visible: true },
        { id: "ban_2", title: "隐藏横幅", visible: false },
      ],
      settings: {
        seoTitle: "标题", seoDescription: "描述", seoKeywords: "词一,词二",
        footerText: "页脚", icp: "苏ICP备1号", faviconAssetId: "ast_pub",
        contactVisibility: { email: false, phone: true, address: true },
      },
      agentConfig: { enabled: true, instructions: "内部指令不得外泄" },
    },
    ...overrides,
  };
}

test("front collections: publish-intent only, tenant-stamped, asset refs resolved safely", () => {
  const front = buildFrontCollections(cmsProject());
  assert.deepEqual(front.articles.map((a) => a.title),
    ["已发布文章", "内部封面文章", "外站封面文章"]); // draft + scheduled excluded
  assert.equal(front.articles[0].columnName, "公司新闻");
  assert.equal(front.articles[0].cover.fileName, "cover.jpg");
  assert.equal(front.articles[1].cover, null); // internal asset never resolves
  assert.equal(front.articles[2].cover, null); // foreign asset id never resolves
  assert.deepEqual(front.columns.map((c) => c.name), ["公司新闻"]);
  assert.deepEqual(front.tags.map((t) => t.name), ["新闻"]);
  assert.deepEqual(front.links.map((l) => l.name), ["伙伴"]);
  assert.equal(front.banners.length, 1);
  assert.equal(front.banners[0].image.fileName, "banner.jpg");
  assert.equal(front.banners[0].image.kind, "virtual");
  assert.equal(front.settings.seoKeywords, "词一,词二");
  assert.equal(front.settings.favicon.fileName, "cover.jpg");
  assert.equal(front.settings.contactVisibility.email, false);
  assert.ok(!JSON.stringify(front).includes("内部指令不得外泄"));
  for (const doc of [...front.articles, ...front.columns, ...front.tags,
    ...front.links, ...front.banners, front.settings]) {
    assert.equal(doc.tenantId, "org_a");
    assert.equal(doc.projectId, "prj_a");
    assert.equal(doc.siteSlug, "acme");
  }
});

test("tenant guards: foreign/unstamped docs filtered on read, refused on write", () => {
  const scope = { tenantId: "org_a", projectId: "prj_a", siteSlug: "acme" };
  const docs = [
    { id: 1, tenantId: "org_a", projectId: "prj_a" },
    { id: 2, tenantId: "org_b", projectId: "prj_a" },
    { id: 3, tenantId: "org_a", projectId: "prj_b" },
    { id: 4 },
    null,
  ];
  assert.deepEqual(filterTenantDocs(docs, scope).map((d) => d.id), [1]);
  assert.throws(() => assertTenantDoc(docs[1], scope), /Tenant scope mismatch/);
  assert.throws(() => assertTenantDoc(docs[3], scope), /Tenant scope mismatch/);
  assert.equal(assertTenantDoc(docs[0], scope), docs[0]);
});

test("collection manifest: schema, CMS map and adapter allowlist agree", () => {
  const schema = planPayloadSchema({
    projectId: "prj_a", tenantId: "org_a", siteSlug: "acme",
    strategy: { pageHierarchy: ["home", "products", "cases"], blocks: [], locales: ["zh-CN"] },
  });
  for (const name of Object.values(CMS_TO_PAYLOAD_COLLECTIONS)) {
    assert.ok(PAYLOAD_COLLECTIONS.includes(name), name);
    assert.ok(schema.allCollections.includes(name), name);
  }
  assert.ok(schema.allCollections.includes("site-settings"));
  assert.ok(schema.allCollections.includes("media"));
  assert.equal(schema.rules.tenantScoped, true);
  for (const collection of [...schema.collections, ...schema.cmsCollections]) {
    const fields = Object.fromEntries(collection.fields.map((f) => [f.name, f]));
    assert.equal(fields.tenantId.required, true, collection.name);
    assert.equal(fields.projectId.required, true, collection.name);
  }
  const adapter = new PayloadSandboxAdapter({ backend: { apply: async () => ({ snapshotId: "x" }) } });
  assert.deepEqual([...adapter.allowedCollections].sort(), [...PAYLOAD_COLLECTIONS].sort());
});

// ---------------------------------------------------------------- adapter

test("adapter: trusted tenant required, stamps injected, foreign stamp refused", async () => {
  let intent;
  const adapter = new PayloadSandboxAdapter({
    backend: { apply: async (input) => { intent = input; return { snapshotId: "snap_1", recordRefs: [], diff: [] }; } },
  });
  const base = {
    candidateId: "cand_1", expectedCmsSnapshot: "snap_0", idempotencyKey: "k1",
    pageOperations: [{ type: "upsert_cms", collection: "articles", data: { title: "文章" } }],
  };
  await assert.rejects(() => adapter.createDraft(base), /Trusted tenant context/);
  const receipt = await adapter.createDraft({ ...base, tenant: { tenantId: "org_a", projectId: "prj_a", siteSlug: "acme" } });
  assert.equal(receipt.tenantId, "org_a");
  assert.equal(intent.operations[0].data.tenantId, "org_a");
  assert.equal(intent.operations[0].data.projectId, "prj_a");
  await assert.rejects(() => adapter.createDraft({
    ...base, idempotencyKey: "k2", tenant: { tenantId: "org_a", projectId: "prj_a" },
    pageOperations: [{ type: "upsert_cms", collection: "articles", data: { title: "x", tenantId: "org_b", projectId: "prj_a" } }],
  }), /Tenant scope mismatch/);
  await assert.rejects(() => adapter.createDraft({
    ...base, idempotencyKey: "k3", tenant: { tenantId: "org_a", projectId: "prj_a" },
    pageOperations: [{ type: "upsert_cms", collection: "posts", data: { title: "x" } }],
  }), /collection is not allowed/);
});

test("http backend: readback with foreign tenant is refused", async () => {
  const backend = new PayloadHttpSandboxBackend({
    baseUrl: "https://payload-sandbox.example.test", token: "test-token",
    fetchImpl: async (_url, options) => options.method === "POST"
      ? { ok: true, json: async () => ({ doc: { id: "art_1" } }) }
      : { ok: true, json: async () => ({ id: "art_1", title: "x", tenantId: "org_b", projectId: "prj_a", _status: "draft" }) },
  });
  await assert.rejects(() => backend.apply({
    tenant: { tenantId: "org_a", projectId: "prj_a" },
    candidateId: "c", expectedCmsSnapshot: "s", requestHash: "h",
    operations: [{ type: "upsert_cms", collection: "articles", data: { title: "x" } }],
  }), /Tenant scope mismatch/);
});

// ---------------------------------------------------------------- delivery

function deliveryProject(overrides = {}) {
  const base = cmsProject();
  return {
    ...base,
    language: "zh", style: "modern",
    colors: { primary: "#2457a7", surface: "#f4f7fb", text: "#172b4d" },
    materials: {
      company: {
        name: "Acme 有限公司", intro: "Acme 为设备厂商制造工业部件并从苏州车间发货。",
        contactEmail: "sales@acme.example", phone: "0512-0000", address: "苏州工业园区",
      },
      brand: { logoText: "ACME", primaryColor: "" },
      products: [{ name: "部件A", description: "机加工部件。", specs: [], imageAlt: "", assetId: "" }],
      audience: "设备厂商", sellingPoints: ["小批量"], forbiddenContent: "",
    },
    ...overrides,
  };
}

test("delivery front-read: CMS collections render, scheduled/draft/hidden contact never leak", async () => {
  const { pages, extraPages } = await runDeliveryPipeline({ project: deliveryProject(), chat: null });
  const home = pages.home;
  assert.ok(home.includes("已发布文章"));
  assert.ok(home.includes("公司新闻")); // column chip + article column
  // Body lives on the article detail route now (burn6), home links it.
  const detail = Object.values(extraPages).find((html) => html.includes("正文内容"));
  assert.ok(detail, "article body renders on its detail page");
  assert.match(home, /href="\.\/articles\//);
  assert.ok(home.includes('src="assets/cover.jpg"')); // article cover
  assert.ok(home.includes('src="assets/banner.jpg"')); // banner image
  assert.ok(home.includes("虚拟产品仅供浏览")); // virtual banner label
  assert.ok(home.includes('name="keywords"'));
  assert.ok(home.includes('rel="icon" href="assets/cover.jpg"'));
  assert.ok(!home.includes("草稿文章"));
  assert.ok(!home.includes("定时文章"));
  assert.ok(!home.includes("隐藏栏目"));
  assert.ok(!home.includes("secret.jpg"));
  for (const page of [...Object.values(pages), ...Object.values(extraPages)]) {
    assert.ok(!page.includes("sales@acme.example"), "hidden email must not appear in any page");
    assert.ok(!page.includes("草稿文章") && !page.includes("定时文章"));
  }
  assert.ok(pages.contact.includes("0512-0000")); // phone still visible
});

test("delivery caps: raised cap keeps 13+ products, over-cap fails explicitly", async () => {
  const products = Array.from({ length: 15 }, (_, i) => ({
    name: `产品${i + 1}`, description: `产品${i + 1}介绍。`, specs: [], imageAlt: "", assetId: "",
  }));
  const raised = deliveryProject({ limits: { maxProducts: 20 } });
  raised.materials = { ...raised.materials, products };
  const { pages } = await runDeliveryPipeline({ project: raised, chat: null });
  assert.ok(pages.products.includes("产品15"));
  const over = deliveryProject();
  over.materials = { ...over.materials, products };
  await assert.rejects(() => runDeliveryPipeline({ project: over, chat: null }),
    (error) => error.code === "CAP_EXCEEDED" && /cap of 12/.test(error.message)
      && error.recovery?.items?.[0]?.code === "CAP_EXCEEDED");
});

// ---------------------------------------------------------------- console API

async function boot(t, env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "siteatlas-burn5-test-"));
  const child = spawn(process.execPath, [path.join(repoRoot, "console", "server.mjs")], {
    cwd: repoRoot,
    env: { ...process.env, PORT: "0", HOST: "127.0.0.1", CONSOLE_DATA_DIR: dataDir,
      MODEL_API_URL: "", MODEL_API_KEY: "", MODEL_NAME: "",
      VISUAL_REVIEW_URL: "", VISUAL_REVIEW_TOKEN: "", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => { child.kill("SIGTERM"); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await new Promise((resolve, reject) => {
    let buf = ""; const timer = setTimeout(() => reject(new Error(buf)), 10000);
    child.stdout.on("data", (c) => { buf += c;
      const line = buf.split("\n").find((l) => l.includes('"listening"'));
      if (line) { clearTimeout(timer); resolve(JSON.parse(line).port); } });
    child.stderr.on("data", (c) => { buf += c; });
  });
  return `http://127.0.0.1:${port}`;
}
function client(base) {
  let cookie = "", csrf = "";
  async function req(method, p, body) {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (csrf && method !== "GET") headers["x-csrf-token"] = csrf;
    let payload;
    if (body !== undefined) { headers["content-type"] = "application/json"; payload = JSON.stringify(body); }
    const r = await fetch(`${base}${p}`, { method, headers, body: payload, redirect: "manual" });
    const sc = r.headers.get("set-cookie"); if (sc) cookie = sc.split(";")[0];
    const text = await r.text(); let json = null;
    try { json = JSON.parse(text); } catch {}
    if (json?.csrfToken) csrf = json.csrfToken;
    return { status: r.status, json, text };
  }
  return { get: (p) => req("GET", p), post: (p, b = {}) => req("POST", p, b),
    put: (p, b) => req("PUT", p, b), patch: (p, b) => req("PATCH", p, b),
    delete: (p) => req("DELETE", p) };
}
async function register(base, email, companyName) {
  const c = client(base);
  const r = await c.post("/api/auth/register", {
    email, password: "password-123", companyName, identityDeclaration: true,
  });
  assert.equal(r.status, 201, r.text);
  return c;
}

test("console tenant isolation: cross-org project/CMS/assets are indistinguishable 404", async (t) => {
  const base = await boot(t);
  const alice = await register(base, "alice@burn5.example", "甲公司");
  const bob = await register(base, "bob@burn5.example", "乙公司");
  const created = await alice.post("/api/projects", { name: "官网", slug: "alice-site", language: "zh", style: "modern" });
  assert.equal(created.status, 201, created.text);
  const projectId = created.json.project.id;
  assert.equal(created.json.project.limits.maxProducts, 12);
  assert.equal(created.json.project.limits.maxAssets, 20);
  const art = await alice.post("/api/sites/alice-site/admin/cms/articles",
    { title: "甲的文章", status: "published", body: "正文" });
  assert.equal(art.status, 201, art.text);

  for (const [method, p, body] of [
    ["get", `/api/projects/${projectId}`],
    ["put", `/api/projects/${projectId}/materials`, { products: [] }],
    ["get", `/api/projects/${projectId}/assets`],
    ["get", "/api/sites/alice-site/admin"],
    ["post", "/api/sites/alice-site/admin/cms/articles", { title: "乙的注入" }],
    ["delete", `/api/sites/alice-site/admin/cms/articles/${art.json.item.id}`],
    ["get", "/api/sites/alice-site/admin/assets"],
  ]) {
    const r = await bob[method](p, body);
    assert.equal(r.status, 404, `${method} ${p} -> ${r.status} ${r.text}`);
    assert.ok(!r.text.includes("甲的文章"));
  }
  // Alice's article untouched by Bob's attempts.
  const payload = await alice.get("/api/sites/alice-site/admin");
  assert.equal(payload.json.cms.articles.length, 1);
  assert.equal(payload.json.limits.maxProducts, 12);
});

test("console caps: env cap enforced explicitly, client cannot raise own limits", async (t) => {
  const base = await boot(t, { SITEATLAS_MAX_PRODUCTS: "3", SITEATLAS_MAX_ASSETS_PER_PROJECT: "2" });
  const alice = await register(base, "caps@burn5.example", "上限公司");
  const created = await alice.post("/api/projects", {
    name: "官网", slug: "caps-site", language: "zh", style: "modern",
    limits: { maxProducts: 999, maxAssets: 999 },
  });
  assert.equal(created.status, 201, created.text);
  assert.equal(created.json.project.limits.maxProducts, 3); // env, not client 999
  assert.equal(created.json.project.limits.maxAssets, 2);
  const projectId = created.json.project.id;
  const patched = await alice.patch(`/api/projects/${projectId}`, { limits: { maxProducts: 999 } });
  assert.equal(patched.json.project.limits.maxProducts, 3);

  const products = (n) => Array.from({ length: n }, (_, i) => ({ name: `产品${i + 1}`, description: "介绍" }));
  const over = await alice.put(`/api/projects/${projectId}/materials`, { products: products(4) });
  assert.equal(over.status, 400, over.text);
  assert.match(over.text, /最多 3 项/);
  const ok = await alice.put(`/api/projects/${projectId}/materials`, { products: products(3) });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json.project.materials.products.length, 3);

  // Asset cap: 1x1 PNG uploads, third must be refused with the env cap.
  const png = Buffer.from(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000000020001e221bc330000000049454e44ae426082",
    "hex").toString("base64");
  for (let i = 0; i < 2; i += 1) {
    const up = await alice.post(`/api/projects/${projectId}/assets`, { dataBase64: png, alt: `图${i}` });
    assert.equal(up.status, 201, up.text);
  }
  const third = await alice.post(`/api/projects/${projectId}/assets`, { dataBase64: png, alt: "图3" });
  assert.equal(third.status, 400, third.text);
  assert.match(third.text, /图片最多 2 张/);
});
