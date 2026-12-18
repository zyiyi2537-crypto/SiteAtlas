// AI assistant full operation: NL ops, bulk import, batch, undo.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  parseInstruction, sanitizeOperations, applyOperations,
  clusterImportText, matchImportImages, extractDocxText,
} from "../console/ai-ops.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PNG_1PX = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";

test("ai-ops unit: NL parse, sanitize whitelist, apply, cluster, match", () => {
  const parsed = parseInstruction(
    "把首页标题改成：专注户外装备。新增产品：折叠椅，航空铝架。换成工业专业风格。新增横幅：春季新品｜全线上市",
    { products: [], banners: [] });
  const ops = sanitizeOperations(parsed.operations, { stylePresets: { industrial: {} } });
  assert.ok(ops.some((o) => o.type === "content.set" && o.value === "专注户外装备"));
  assert.ok(ops.some((o) => o.type === "product.add" && o.product.name === "折叠椅"));
  assert.ok(ops.some((o) => o.type === "style.set" && o.preset === "industrial"));
  assert.ok(ops.some((o) => o.type === "cms.add" && o.collection === "banners"));
  // Unknown / dangerous ops dropped.
  assert.equal(sanitizeOperations([{ type: "publish" }, { type: "content.set", path: "__proto__", value: "x" }]).length, 0);

  let n = 0;
  const applied = applyOperations({
    content: { pages: { home: { heroTitle: "旧" }, about: {} }, contact: {}, products: [], sellingPoints: [] },
    cms: { articles: [], columns: [], tags: [], links: [], banners: [], settings: {}, agentConfig: {} },
    style: "modern",
  }, ops, { newId: (p) => `${p}_${++n}` });
  assert.equal(applied.content.pages.home.heroTitle, "专注户外装备");
  assert.equal(applied.style, "industrial");
  assert.ok(applied.diff.length >= 4);

  const items = clusterImportText(
    "产品名称：折叠椅\n介绍：航空铝架\n承重：150kg\n---\n产品名称：蛋卷桌\n介绍：阳极氧化铝面", "p.txt");
  assert.equal(items.length, 2);
  assert.deepEqual(items[0].specs, [{ label: "承重", value: "150kg" }]);
  const csv = clusterImportText("名称,介绍,规格\n露营灯,Type-C快充,防护：IPX5", "p.csv");
  assert.equal(csv[0].name, "露营灯");
  matchImportImages(items, [{ id: "a1", fileName: "蛋卷桌.jpg", kind: "real" },
    { id: "a2", fileName: "chair.png", kind: "virtual" }]);
  assert.equal(items[1].imageAssetId, "a1");
  assert.equal(items[0].imageKind, "virtual");
});

function storedZip(entries) {
  // Minimal stored (no compression) ZIP for docx fixture.
  const chunks = [], central = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const nameBuf = Buffer.from(name), body = Buffer.from(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4);
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    chunks.push(local, nameBuf, body);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6);
    cen.writeUInt32LE(body.length, 20); cen.writeUInt32LE(body.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt32LE(offset, 42);
    central.push(cen, nameBuf);
    offset += 30 + nameBuf.length + body.length;
  }
  const centralBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, centralBuf, eocd]);
}

test("ai-ops unit: docx extraction", () => {
  const xml = '<?xml version="1.0"?><w:document xmlns:w="x"><w:body>'
    + "<w:p><w:r><w:t>产品名称：露营灯</w:t></w:r></w:p>"
    + "<w:p><w:r><w:t>介绍：Type-C快充</w:t></w:r></w:p></w:body></w:document>";
  const docx = storedZip([["word/document.xml", xml]]);
  assert.match(extractDocxText(docx), /露营灯/);
});

async function boot(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "siteatlas-aiops-test-"));
  const child = spawn(process.execPath, [path.join(repoRoot, "console", "server.mjs")], {
    cwd: repoRoot,
    env: { ...process.env, PORT: "0", HOST: "127.0.0.1", CONSOLE_DATA_DIR: dataDir,
      MODEL_API_URL: "", MODEL_API_KEY: "", MODEL_NAME: "",
      FALLBACK_MODEL_API_URL: "", FALLBACK_MODEL_API_KEY: "",
      VISUAL_REVIEW_URL: "", VISUAL_REVIEW_TOKEN: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => { child.kill("SIGTERM"); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await new Promise((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error(buf)), 10000);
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
    put: (p, b) => req("PUT", p, b) };
}

test("console AI assistant: NL edit, bulk import, batch, undo, evidence guard", async (t) => {
  const base = await boot(t);
  const alice = client(base);
  assert.equal((await alice.post("/api/auth/register", {
    email: "aiops@example.com", password: "password-123",
    companyName: "岚峰户外用品有限公司", identityDeclaration: true,
  })).status, 201);
  assert.equal((await alice.post("/api/projects",
    { name: "官网", slug: "aiops-demo", language: "zh", style: "modern" })).status, 201);
  const api = "/api/sites/aiops-demo/admin";

  // 1) Natural-language edit -> diff preview -> confirm draft only.
  const nl = await alice.post(`${api}/agent`, {
    instruction: "把首页标题改成：专注户外装备。联系邮箱改成 sales@example.com。新增横幅：春季新品｜全线上市",
  });
  assert.equal(nl.status, 201, nl.text);
  assert.ok(nl.json.proposal.diff.length >= 3);
  assert.equal(nl.json.draft.pages.home.heroTitle, ""); // not yet applied
  const nlConfirm = await alice.post(`${api}/agent/proposals/${nl.json.proposal.id}/confirm`);
  assert.equal(nlConfirm.status, 200, nlConfirm.text);
  assert.equal(nlConfirm.json.draft.pages.home.heroTitle, "专注户外装备");
  assert.equal(nlConfirm.json.draft.contact.email, "sales@example.com");
  assert.equal(nlConfirm.json.cms.banners.length, 1);
  assert.equal(nlConfirm.json.site.publish, null); // draft only

  // Undo restores.
  const undo = await alice.post(`${api}/agent/proposals/${nl.json.proposal.id}/undo`);
  assert.equal(undo.status, 200, undo.text);
  assert.equal(undo.json.draft.pages.home.heroTitle, "");
  assert.equal(undo.json.cms.banners.length, 0);

  // 2) Bulk import: 3 product images + text -> preview table -> edit -> confirm.
  const imp = await alice.post(`${api}/agent/import`, {
    instruction: "把这些产品补到官网",
    files: [
      { fileName: "折叠露营椅.png", kind: "image", imageKind: "real", dataBase64: PNG_1PX },
      { fileName: "铝合金蛋卷桌.png", kind: "image", imageKind: "real", dataBase64: PNG_1PX },
      { fileName: "露营灯.png", kind: "image", imageKind: "virtual", dataBase64: PNG_1PX },
      { fileName: "products.txt", kind: "text",
        dataBase64: Buffer.from([
          "产品名称：折叠露营椅", "介绍：航空铝架，收纳体积小", "承重：150kg", "---",
          "产品名称：铝合金蛋卷桌", "介绍：阳极氧化铝面，免工具安装", "---",
          "产品名称：露营灯", "介绍：Type-C快充，三档亮度", "防护：IPX5",
        ].join("\n")).toString("base64") },
    ],
  });
  assert.equal(imp.status, 201, imp.text);
  assert.equal(imp.json.proposal.importItems.length, 3);
  assert.ok(imp.json.proposal.importItems.every((i) => i.imageAssetId));
  assert.equal(imp.json.proposal.importItems[2].imageKind, "virtual");
  assert.equal(imp.json.draft.products.length, 0); // preview only

  const edited = imp.json.proposal.importItems.map((i) => ({ ...i }));
  edited[0].description = "航空铝架，收纳体积小，适合批发渠道";
  const editRes = await alice.put(
    `${api}/agent/proposals/${imp.json.proposal.id}/import-items`, { items: edited });
  assert.equal(editRes.status, 200, editRes.text);
  const impConfirm = await alice.post(`${api}/agent/proposals/${imp.json.proposal.id}/confirm`);
  assert.equal(impConfirm.status, 200, impConfirm.text);
  assert.equal(impConfirm.json.draft.products.length, 3);
  assert.match(impConfirm.json.draft.products[0].description, /批发渠道/);
  assert.equal(impConfirm.json.draft.products[2].imageKind, "virtual");
  assert.deepEqual(impConfirm.json.draft.products[0].specs, [{ label: "承重", value: "150kg" }]);

  // 3) Batch preset as one proposal.
  await alice.post(`${api}/cms/banners`, { title: "横幅一" });
  const batch = await alice.post(`${api}/agent/batch`, { preset: "hide-banners" });
  assert.equal(batch.status, 201, batch.text);
  const batchConfirm = await alice.post(`${api}/agent/proposals/${batch.json.proposal.id}/confirm`);
  assert.equal(batchConfirm.json.cms.banners[0].visible, false);

  // 4) Evidence guard: invented price/cert in instruction-only claim
  // with no source material is flagged, not silently written.
  const guard = await alice.post(`${api}/agent`, {
    instruction: "把首页介绍改成：我们通过了ISO 9001认证，价格全网最低",
  });
  assert.equal(guard.status, 201, guard.text);
  assert.ok(guard.json.proposal.needsMaterial.length > 0
    || guard.json.proposal.diff.length === 0, guard.text);

  // UI carries the new assistant surfaces.
  const js = await alice.get("/console/site-admin.js");
  for (const label of ["说一句话改站", "批量导入", "批量操作", "撤销本次写入", "虚拟产品仅供浏览"]) {
    assert.match(js.text, new RegExp(label));
  }
});
