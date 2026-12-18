// CMS bridge (Payload-mirroring collections) + BAFANG-style admin shell.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runDeliveryPipeline } from "../src/delivery-service.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function boot(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "siteatlas-cms-test-"));
  const child = spawn(process.execPath, [path.join(repoRoot, "console", "server.mjs")], {
    cwd: repoRoot,
    env: { ...process.env, PORT: "0", HOST: "127.0.0.1", CONSOLE_DATA_DIR: dataDir,
      MODEL_API_URL: "", MODEL_API_KEY: "", MODEL_NAME: "", VISUAL_REVIEW_URL: "", VISUAL_REVIEW_TOKEN: "" },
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
    put: (p, b) => req("PUT", p, b), delete: (p) => req("DELETE", p) };
}

test("cms collections CRUD, stats, style, settings, shell", async (t) => {
  const base = await boot(t);
  const alice = client(base);
  assert.equal((await alice.post("/api/auth/register", {
    email: "cms@example.com", password: "password-123", companyName: "CMS示例有限公司", identityDeclaration: true,
  })).status, 201);
  const created = await alice.post("/api/projects", { name: "官网", slug: "cms-demo", language: "zh", style: "modern" });
  assert.equal(created.status, 201, created.text);
  const api = "/api/sites/cms-demo/admin";

  const payload = await alice.get(api);
  assert.equal(payload.status, 200);
  assert.deepEqual(payload.json.cms.articles, []);
  assert.ok(payload.json.stats);
  assert.ok(payload.json.members.length >= 1);
  assert.equal(payload.json.permissions.isOwner, true);

  const col = await alice.post(`${api}/cms/columns`, { name: "公司新闻", slug: "news" });
  assert.equal(col.status, 201, col.text);
  const art = await alice.post(`${api}/cms/articles`, {
    title: "新产线投产", columnId: col.json.item.id, summary: "新产线正式投产运行。",
    body: "正文", status: "published", tags: ["新闻"],
  });
  assert.equal(art.status, 201, art.text);
  assert.equal((await alice.post(`${api}/cms/articles`, { title: "x", columnId: "missing" })).status, 400);
  assert.equal((await alice.post(`${api}/cms/links`, { name: "坏链接", url: "javascript:alert(1)" })).status, 400);
  assert.equal((await alice.post(`${api}/cms/links`, { name: "伙伴", url: "https://example.com" })).status, 201);
  assert.equal((await alice.post(`${api}/cms/banners`, { title: "横幅标题", subtitle: "副标题" })).status, 201);
  assert.equal((await alice.delete(`${api}/cms/columns/${col.json.item.id}`)).status, 409);

  const settings = await alice.put(`${api}/cms/settings`, { seoTitle: "CMS示例官网", icp: "苏ICP备00000000号" });
  assert.equal(settings.status, 200, settings.text);
  const style = await alice.put(`${api}/style`, { stylePreset: "corporate" });
  assert.equal(style.status, 200, style.text);
  assert.equal(style.json.site.style, "corporate");

  const stats = await alice.get(`${api}/stats`);
  assert.equal(stats.json.stats.articles.published, 1);
  assert.equal(stats.json.stats.links.total, 1);

  // Shell assets: BAFANG groups + Apple palette css served.
  const js = await alice.get("/console/site-admin.js");
  for (const label of ["工作台", "内容管理", "栏目管理", "数据模型", "标签管理", "友情链接", "广告管理", "风格管理", "AI 统计", "Agent 配置", "日志审计", "审批管理", "用户管理"]) {
    assert.match(js.text, new RegExp(label));
  }
  const css = await alice.get("/console/site-admin.css");
  assert.equal(css.status, 200);
  assert.match(css.text, /#0071e3|0071e3/);
});

test("delivery renders cms articles, banners, links, seo", async () => {
  const result = await runDeliveryPipeline({
    project: {
      id: "p1", slug: "cms-render", name: "渲染示例", language: "zh", style: "corporate",
      colors: { primary: "#0b4f8a", surface: "#f4f7fa", text: "#14212e" },
      materials: {
        company: { name: "渲染示例有限公司", intro: "渲染示例有限公司生产工业连接件，服务装备制造客户。", contactEmail: "a@example.com" },
        brand: { logoText: "渲染示例" }, audience: "装备制造客户",
        sellingPoints: ["按图纸生产"], forbiddenContent: "无",
        products: [{ name: "连接件", description: "工业连接件。", specs: [{ label: "材质", value: "不锈钢" }] }],
      },
      assets: [],
      cms: {
        articles: [{ title: "新产线投产", summary: "新产线正式投产运行。", status: "published", tags: ["新闻"] },
                   { title: "草稿文章", summary: "不应出现", status: "draft" }],
        banners: [{ title: "横幅标题", subtitle: "副标题", visible: true }],
        links: [{ name: "伙伴站", url: "https://example.com", visible: true }],
        settings: { seoTitle: "渲染示例官网", footerText: "页脚文字", icp: "苏ICP备00000000号" },
      },
    },
    chat: null,
  });
  assert.match(result.pages.home, /新产线投产/);
  assert.doesNotMatch(result.pages.home, /草稿文章/);
  assert.match(result.pages.home, /横幅标题/);
  assert.match(result.pages.home, /伙伴站/);
  assert.match(result.pages.home, /渲染示例官网/);
  assert.match(result.pages.home, /苏ICP备00000000号/);
});
