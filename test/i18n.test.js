// Generated-site i18n (burn7): English-version completeness
// (nav/forms/meta/pending), language switcher + hreflang, and the
// evidence copy translation guard. Core honesty rules under test:
// source-language prose never renders verbatim on the other
// language's pages; translated facts must preserve numbers and may
// not invent price/certification/superlative claims; untranslated
// core fields are reported pending (publish gate blocks on them).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { isSafeExtraPageFile, publicPathForFile } from "../src/article-routes.js";
import { runDeliveryPipeline } from "../src/delivery-service.js";
import { finalArtifactProblems } from "../src/final-artifact-guard.js";
import {
  assertedNumbers, detectFieldLanguage, needsTranslation,
  parseChineseNumeral, unsupportedClaims, validateTranslation,
} from "../src/i18n.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("guard: script detection and Chinese-numeral quantities", () => {
  assert.equal(detectFieldLanguage("苏州岚峰机械有限公司"), "zh");
  assert.equal(detectFieldLanguage("Suzhou Lanfeng Machinery"), "en");
  assert.equal(detectFieldLanguage("sales@example.com"), "neutral");
  assert.equal(detectFieldLanguage("+86 512 5555 0100"), "neutral");
  assert.equal(detectFieldLanguage("DN50 法兰"), "zh");
  assert.equal(needsTranslation("精密法兰", "en"), true);
  assert.equal(needsTranslation("Precision flange", "en"), false);
  assert.equal(parseChineseNumeral("十"), 10);
  assert.equal(parseChineseNumeral("二十五"), 25);
  assert.equal(parseChineseNumeral("三百"), 300);
  assert.equal(parseChineseNumeral("一万二千"), 12000);
  assert.deepEqual(assertedNumbers("十年经验，三家工厂，2 条产线"), ["2", "10", "3"]);
  assert.deepEqual(assertedNumbers("一般情况下一起合作"), []);
});

test("guard: translation validation bounds invention channels", () => {
  const ok = (source, translated, target = "en") =>
    validateTranslation({ source, translated, target });
  // Faithful translation incl. Chinese-numeral conversion passes.
  assert.deepEqual(ok("专注精密加工十年，服务设备制造商。",
    "Focused on precision machining for 10 years, serving equipment manufacturers."), []);
  // Evidence 认证 supports "certification"; silence does not.
  assert.deepEqual(ok("已通过质量体系认证。", "Certified under a quality management system."), []);
  assert.ok(ok("专注精密加工。", "ISO 9001 certified precision machining.")
    .some((p) => p.includes("certification")));
  assert.ok(ok("专注精密加工。", "The leading precision machining partner.")
    .some((p) => p.includes("superlative")));
  // Invented / dropped numbers, unit conversion changes the number.
  assert.ok(ok("年产法兰。", "Producing 50000 flanges a year.")
    .some((p) => p.includes("50000")));
  assert.ok(ok("公差 0.02 毫米。", "Tolerance of 0.02 mm.").length === 0);
  assert.ok(ok("公差 0.5 毫米。", "Tolerance of 0.02 inch.")
    .some((p) => p.includes("number")));
  // Protected tokens survive verbatim.
  assert.ok(ok("DN50 法兰，符合 ISO 9001 要求。", "Flange meeting ISO 9001 requirements.")
    .some((p) => p.includes("DN50")));
  // Script residue: retained proper noun ok, untranslated prose not.
  assert.deepEqual(ok("苏州岚峰机械有限公司", "Suzhou Lanfeng Machinery （苏州岚峰机械有限公司）"), []);
  assert.ok(ok("精密法兰", "Precision 精密零件 flange")
    .some((p) => p.includes("untranslated Chinese")));
  // Identical source, empty, HTML, forbidden.
  assert.ok(ok("精密法兰", "精密法兰").length > 0);
  assert.ok(ok("精密法兰", "").length > 0);
  assert.ok(ok("精密法兰", "<b>Flange</b>").length > 0);
  assert.ok(validateTranslation({
    source: "与竞对无关。", translated: "Nothing about competitor-x.",
    target: "en", forbidden: ["competitor-x"],
  }).some((p) => p.includes("forbidden")));
  // en -> zh direction.
  assert.deepEqual(ok("Precision flanges for equipment frames.",
    "用于设备框架的精密法兰。", "zh"), []);
  assert.ok(ok("Precision flanges.", "Precision flanges for frames.", "zh").length > 0);
});

test("guard: unsupportedClaims equivalence + final artifact guard", () => {
  assert.deepEqual(unsupportedClaims("ISO certification", "已获认证"), []);
  assert.equal(unsupportedClaims("best price", "专注加工").length, 2);
  const project = {
    name: "岚峰", materials: { company: { intro: "十年加工经验，已获体系认证。" } },
    assets: [],
  };
  const enPage = "<html><head><title>Lanfeng</title></head><body>"
    + "<p>10 years of machining experience, system certification.</p></body></html>";
  assert.deepEqual(finalArtifactProblems(project, { home: enPage }), []);
  const invented = enPage.replace("10 years", "20 years");
  assert.ok(finalArtifactProblems(project, { home: invented })
    .some((p) => p.includes("20")));
});

function bilingualProject(overrides = {}) {
  return {
    id: "p1", slug: "lanfeng-i18n", name: "岚峰机械", language: "zh-en",
    style: "modern", colors: {},
    materials: {
      company: {
        name: "苏州岚峰机械有限公司",
        intro: "苏州岚峰机械有限公司专注精密零件加工十年，服务设备制造商，位于苏州工业园区。",
        contactEmail: "sales@example.com", phone: "+86 512 5555 0100",
        address: "苏州工业园区示例路12号",
      },
      brand: { logoText: "岚峰" },
      products: [{
        name: "精密法兰", description: "用于设备框架的机加工法兰，带钻孔安装面。",
        specs: [{ label: "材料", value: "铝合金" }], imageAlt: "", assetId: "",
      }],
      audience: "设备制造商与经销商",
      sellingPoints: ["小批量加工", "出厂检验"],
      forbiddenContent: "",
    },
    assets: [],
    ...overrides,
  };
}

// Faux model: copy slots echo evidence, review passes, translation
// from a fixed dictionary (unknown fields stay untranslated).
function fauxChat(dict) {
  const chat = async (prompt) => {
    if (prompt.startsWith("TASK: REVIEW")) return JSON.stringify({ findings: [] });
    if (prompt.startsWith("TASK: TRANSLATE")) {
      const fields = JSON.parse(prompt.match(/Fields:\n([\s\S]*?)\nReply/)[1]);
      const translations = {};
      for (const field of fields) {
        if (dict[field.text]) translations[field.id] = dict[field.text];
      }
      return JSON.stringify({ translations });
    }
    const evidence = JSON.parse(prompt.match(/Evidence:\n(\[[\s\S]*?\])\nSlots:/)[1]);
    const byId = new Map(evidence.map((record) => [record.id, record]));
    const slots = {};
    for (const line of prompt.split("\n")) {
      const match = line.match(/^- (\w+): max \d+ characters; allowed evidence ids: (.+)$/);
      if (!match) continue;
      const ids = match[2].split(", ");
      slots[match[1]] = { text: byId.get(ids[0]).text.slice(0, 140), evidenceIds: [ids[0]] };
    }
    return JSON.stringify({ slots });
  };
  chat.model = "faux-i18n";
  return chat;
}

const DICT = {
  "苏州岚峰机械有限公司": "Suzhou Lanfeng Machinery Co., Ltd.",
  "苏州岚峰机械有限公司专注精密零件加工十年，服务设备制造商，位于苏州工业园区。":
    "Suzhou Lanfeng Machinery has focused on precision parts machining for 10 years, serving equipment manufacturers in Suzhou Industrial Park.",
  "苏州工业园区示例路12号": "12 Example Road, Suzhou Industrial Park",
  "岚峰": "Lanfeng",
  "设备制造商与经销商": "Equipment manufacturers and distributors",
  "小批量加工": "Small-batch machining",
  "出厂检验": "Inspection before delivery",
  "精密法兰": "Precision flange",
  "用于设备框架的机加工法兰，带钻孔安装面。":
    "Machined flange for equipment frames with a drilled mounting face.",
  "材料": "Material",
  "铝合金": "Aluminium alloy",
};

test("bilingual without model: English chrome complete, facts pending, nothing mixed", async () => {
  const result = await runDeliveryPipeline({ project: bilingualProject() });
  assert.deepEqual(Object.keys(result.extraPages).sort(), [
    "en/about.html", "en/contact.html", "en/factory-quality.html",
    "en/index.html", "en/products.html",
  ]);
  const en = result.extraPages["en/index.html"];
  assert.match(en, /<html lang="en">/);
  assert.match(en, /aria-label="Primary"/);
  assert.match(en, />Home<\/a>/);
  assert.match(en, />Products<\/a>/);
  assert.match(en, /og:locale" content="en_US"/);
  // Source-language prose never renders on the English page; only
  // retained proper nouns + the switcher label may be Chinese.
  assert.doesNotMatch(en, /专注精密零件加工|小批量加工|用于设备框架/);
  assert.match(result.extraPages["en/about.html"], /Pending/);
  assert.match(result.extraPages["en/about.html"], /Company introduction to be supplied/);
  const enContact = result.extraPages["en/contact.html"];
  assert.match(enContact, /Send inquiry/);
  assert.match(enContact, /name="language" value="en"/);
  assert.match(enContact, /content: "Required"/);
  assert.doesNotMatch(enContact, /必填|发送询盘|联系人/);
  // Switcher links the same logical page; hreflang pair + x-default.
  assert.match(result.pages.about, /sp-lang-switch" href="\.\/en\/about" hreflang="en"/);
  assert.match(result.extraPages["en/about.html"], /sp-lang-switch" href="\.\.\/about" hreflang="zh-CN"/);
  assert.match(en, /hreflang="zh-CN"[^>]*href="\.\.\/"/);
  assert.match(en, /hreflang="x-default"/);
  // Chinese primary chrome is Chinese (aria labels localized too).
  assert.match(result.pages.home, /aria-label="主导航"/);
  assert.match(result.pages.home, /aria-label="菜单"/);
  // Accounting: core fields pending translation block publish.
  assert.equal(result.report.i18n.state, "not_configured");
  assert.ok(result.report.i18n.pendingCore.includes("en:materials.company.intro"));
  assert.equal(result.report.review.state, "passed");
});

test("bilingual with guard-passed translation: English version complete", async () => {
  const result = await runDeliveryPipeline({
    project: bilingualProject(), chat: fauxChat(DICT),
  });
  assert.equal(result.report.i18n.state, "passed");
  assert.deepEqual(result.report.i18n.pendingCore, []);
  const en = result.extraPages["en/index.html"];
  assert.match(en, /<title>Suzhou Lanfeng Machinery Co\., Ltd\.<\/title>/);
  assert.match(en, /precision parts machining for 10 years/);
  assert.match(en, /Small-batch machining/);
  assert.match(result.extraPages["en/products.html"], /Precision flange/);
  assert.match(result.extraPages["en/products.html"], /Aluminium alloy/);
  assert.match(result.extraPages["en/contact.html"], /12 Example Road/);
  // Only the switcher label remains Chinese on the English home.
  const cjk = [...new Set(en.match(/[一-鿿]+/g) || [])];
  assert.deepEqual(cjk, ["中文"]);
  assert.equal(result.report.review.state, "passed");
});

test("invented translation is rejected per-field and never renders", async () => {
  const bad = {
    ...DICT,
    "苏州岚峰机械有限公司专注精密零件加工十年，服务设备制造商，位于苏州工业园区。":
      "ISO 9001 certified leader with 20 years of precision machining for equipment manufacturers.",
  };
  const result = await runDeliveryPipeline({
    project: bilingualProject(), chat: fauxChat(bad),
  });
  assert.equal(result.report.i18n.state, "partial");
  assert.ok(result.report.i18n.pendingCore.includes("en:materials.company.intro"));
  const enAbout = result.extraPages["en/about.html"];
  assert.doesNotMatch(enAbout, /ISO 9001|20 years/);
  assert.match(enAbout, /Company introduction to be supplied/);
  // Other fields still translated (field-level isolation).
  assert.match(result.extraPages["en/products.html"], /Precision flange/);
});

test("single-language en from Chinese materials: prose pending, not mixed", async () => {
  const project = bilingualProject({ language: "en" });
  const result = await runDeliveryPipeline({ project });
  assert.deepEqual(result.extraPages, {});
  assert.match(result.pages.home, /<html lang="en">/);
  assert.doesNotMatch(result.pages.home, /专注精密零件加工|小批量加工/);
  assert.doesNotMatch(result.pages.home, /sp-lang-switch|hreflang/);
  assert.match(result.pages.contact, /content: "Required"/);
  assert.ok(result.report.i18n.pendingCore.length > 0);
});

test("single-language zh unchanged: no switcher, Chinese chrome", async () => {
  const project = bilingualProject({ language: "zh" });
  const result = await runDeliveryPipeline({ project });
  assert.deepEqual(result.extraPages, {});
  assert.doesNotMatch(result.pages.home, /sp-lang-switch|hreflang/);
  assert.match(result.pages.home, /专注精密零件加工十年/);
  assert.match(result.pages.contact, /content: "必填"/);
  assert.equal(result.report.i18n.state, "passed");
  assert.equal(result.report.i18n.secondaryLanguage, null);
});

test("en primary bilingual: Chinese version under /zh/", async () => {
  const project = {
    id: "p2", slug: "acme-i18n", name: "Acme", language: "en-zh",
    style: "modern", colors: {},
    materials: {
      company: {
        name: "Acme Widgets Ltd",
        intro: "Acme Widgets Ltd makes industrial widgets for equipment manufacturers.",
        contactEmail: "sales@acme.example", phone: "", address: "",
      },
      brand: { logoText: "ACME" },
      products: [{ name: "Widget A", description: "A machined widget for equipment frames.", specs: [] }],
      audience: "Equipment manufacturers",
      sellingPoints: ["Small-batch machining"],
      forbiddenContent: "",
    },
    assets: [],
  };
  const result = await runDeliveryPipeline({ project });
  assert.ok(result.extraPages["zh/index.html"]);
  assert.match(result.extraPages["zh/index.html"], /<html lang="zh-CN">/);
  assert.match(result.extraPages["zh/index.html"], />首页<\/a>/);
  assert.match(result.pages.home, /sp-lang-switch" href="\.\/zh" hreflang="zh-CN"/);
  assert.doesNotMatch(result.extraPages["zh/index.html"], /makes industrial widgets/);
});

test("bilingual articles: same slug both languages, depth-correct links", async () => {
  const project = bilingualProject({
    cms: {
      columns: [{ id: "c1", name: "公司新闻", slug: "news", visible: true }],
      articles: [{
        id: "art_1", title: "新产线投产", slug: "new-line", columnId: "c1",
        summary: "新产线正式投产运行。", body: "第一段正文。\n\n第二段正文。",
        status: "published", tags: ["新闻"], updatedAt: "2026-12-20T08:00:00.000Z",
        coverAssetId: "a1",
      }],
      banners: [], links: [], tags: [], settings: {},
    },
    assets: [{ id: "a1", fileName: "line.jpg", alt: "产线照片", kind: "real" }],
  });
  const result = await runDeliveryPipeline({ project, chat: fauxChat(DICT) });
  assert.ok(result.extraPages["articles/new-line.html"]);
  const enDetail = result.extraPages["en/articles/new-line.html"];
  assert.ok(enDetail, Object.keys(result.extraPages).join(","));
  assert.match(enDetail, /<html lang="en">/);
  assert.match(enDetail, /sp-lang-switch" href="\.\.\/\.\.\/articles\/new-line"/);
  assert.match(result.extraPages["articles/new-line.html"],
    /sp-lang-switch" href="\.\.\/en\/articles\/new-line"/);
  // Assets resolve from depth 2; nav stays inside the language tree.
  assert.match(enDetail, /src="\.\.\/\.\.\/assets\/line\.jpg"/);
  assert.match(enDetail, /href="\.\.\/about"/);
  assert.ok(result.extraPages["en/articles.html"]);
  // Untranslated article title is a core pending field (publish gate).
  assert.ok(result.report.i18n.pendingCore.includes("en:cms.articles[0].title"));
  assert.ok(result.extraPages["en/columns/news.html"]);
});

test("extra-page whitelist and public paths cover language trees", () => {
  for (const file of ["en/index.html", "en/about.html", "zh/contact.html",
    "en/articles.html", "en/articles/new-line.html", "zh/columns/news.html",
    "articles.html", "articles/new-line.html"]) {
    assert.equal(isSafeExtraPageFile(file), true, file);
  }
  for (const file of ["index.html", "about.html", "en/../db.html",
    "fr/index.html", "en/articles/../../x.html", "en/admin.html"]) {
    assert.equal(isSafeExtraPageFile(file), false, file);
  }
  assert.equal(publicPathForFile("en/index.html"), "/en");
  assert.equal(publicPathForFile("zh/index.html"), "/zh");
  assert.equal(publicPathForFile("en/about.html"), "/en/about");
  assert.equal(publicPathForFile("en/articles/new-line.html"), "/en/articles/new-line");
});

// ---- console e2e ---------------------------------------------------

async function boot(t, dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "siteatlas-i18n-test-"))) {
  const child = spawn(process.execPath, [path.join(repoRoot, "console", "server.mjs")], {
    cwd: repoRoot,
    env: { ...process.env, PORT: "0", HOST: "127.0.0.1", CONSOLE_DATA_DIR: dataDir,
      MODEL_API_URL: "", MODEL_API_KEY: "", MODEL_NAME: "", VISUAL_REVIEW_URL: "", VISUAL_REVIEW_TOKEN: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => { child.kill("SIGTERM"); });
  const port = await new Promise((resolve, reject) => {
    let buf = ""; const timer = setTimeout(() => reject(new Error(buf)), 10000);
    child.stdout.on("data", (c) => { buf += c;
      const line = buf.split("\n").find((l) => l.includes('"listening"'));
      if (line) { clearTimeout(timer); resolve(JSON.parse(line).port); } });
    child.stderr.on("data", (c) => { buf += c; });
  });
  return { base: `http://127.0.0.1:${port}`, dataDir,
    stop: async () => { child.kill("SIGTERM"); await new Promise((r) => setTimeout(r, 200)); } };
}
function client(base) {
  let cookie = "", csrf = "";
  async function req(method, p, body, extraHeaders = {}) {
    const headers = { ...extraHeaders };
    if (cookie) headers.cookie = cookie;
    if (csrf && method !== "GET") headers["x-csrf-token"] = csrf;
    let payload;
    if (body !== undefined) { headers["content-type"] = "application/json"; payload = JSON.stringify(body); }
    const r = await fetch(`${base}${p}`, { method, headers, body: payload, redirect: "manual" });
    const sc = r.headers.get("set-cookie"); if (sc) cookie = sc.split(";")[0];
    const text = await r.text(); let json = null;
    try { json = JSON.parse(text); } catch {}
    if (json?.csrfToken) csrf = json.csrfToken;
    return { status: r.status, json, text, headers: r.headers };
  }
  return { get: (p) => req("GET", p), post: (p, b = {}, h) => req("POST", p, b, h),
    put: (p, b) => req("PUT", p, b), patch: (p, b) => req("PATCH", p, b) };
}

test("console: bilingual generate, preview, publish sitemap/hreflang, inquiry language", async (t) => {
  const first = await boot(t);
  const alice = client(first.base);
  assert.equal((await alice.post("/api/auth/register", {
    email: "i18n@example.com", password: "password-123",
    companyName: "岚峰机械有限公司", identityDeclaration: true,
  })).status, 201);
  const created = await alice.post("/api/projects",
    { name: "岚峰官网", slug: "lanfeng-i18n", language: "zh-en", style: "modern" });
  assert.equal(created.status, 201, created.text);
  assert.equal(created.json.project.language, "zh");
  assert.equal(created.json.project.bilingual, true);
  const pid = created.json.project.id;
  // Partial updates touch only the submitted field (astra review):
  // bilingual alone must not reset primary language, plain language
  // alone must not switch bilingual off.
  const patched = await alice.patch(`/api/projects/${pid}`, { bilingual: true });
  assert.equal(patched.json.project.language, "zh");
  assert.equal(patched.json.project.bilingual, true);
  const patched2 = await alice.patch(`/api/projects/${pid}`, { language: "zh" });
  assert.equal(patched2.json.project.bilingual, true);
  assert.equal((await alice.put(`/api/projects/${pid}/materials`, {
    company: { name: "苏州岚峰机械有限公司",
      intro: "苏州岚峰机械有限公司专注精密零件加工十年，服务设备制造商，位于苏州工业园区。",
      contactEmail: "sales@example.com", phone: "", address: "" },
    brand: { logoText: "岚峰", primaryColor: "#2457a7" },
    products: [{ name: "精密法兰", description: "用于设备框架的机加工法兰，带钻孔安装面。",
      specs: [{ label: "材料", value: "铝合金" }] }],
    audience: "设备制造商与经销商", sellingPoints: ["小批量加工"], forbiddenContent: "无",
  })).status, 200);

  const started = await alice.post(`/api/projects/${pid}/generate`);
  assert.equal(started.status, 202, started.text);
  let job = started.json.job;
  const deadline = Date.now() + 20000;
  while (!["ready", "failed"].includes(job.state) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    job = (await alice.get(`/api/jobs/${job.id}`)).json.job;
  }
  assert.equal(job.state, "ready", JSON.stringify(job.report?.checks || job));
  const i18nCheck = job.report.checks.find((c) => c.key === "i18n_completeness");
  assert.equal(i18nCheck?.status, "pass", i18nCheck?.detail);
  assert.ok(job.report.extraPages.includes("en/index.html"));
  assert.ok(job.report.delivery.i18n.pendingCore.length > 0);

  for (const p of ["en", "en/about", "en/contact"]) {
    const preview = await alice.get(`/console/preview/${pid}/${p}`);
    assert.equal(preview.status, 200, p);
    assert.match(preview.text, /<html lang="en">/);
  }

  // Simulate publish (gates need a model): copy generated ->
  // published, mark published, reboot, then verify serving,
  // sitemap and absolute hreflang via the lazy SEO backfill.
  const generatedDir = path.join(first.dataDir, "generated", pid);
  const publishedDir = path.join(first.dataDir, "published", "lanfeng-i18n");
  fs.cpSync(generatedDir, publishedDir, { recursive: true });
  await first.stop();
  const dbFile = path.join(first.dataDir, "db.json");
  const db = JSON.parse(fs.readFileSync(dbFile, "utf8"));
  const project = db.projects.find((p) => p.id === pid);
  project.publish = { publishedAt: new Date().toISOString(),
    url: "https://lanfeng-i18n.atcode.asia/", versionHash: "test",
    snapshot: { cms: structuredClone(project.cms) }, previous: null };
  project.cmsPublished = structuredClone(project.cms);
  project.status = "published";
  fs.writeFileSync(dbFile, JSON.stringify(db, null, 2));

  const second = await boot(t, first.dataDir);
  t.after(() => fs.rmSync(first.dataDir, { recursive: true, force: true }));
  const anon = client(second.base);
  for (const p of ["/sites/lanfeng-i18n/en", "/sites/lanfeng-i18n/en/about",
    "/sites/lanfeng-i18n/en/contact"]) {
    const page = await anon.get(p);
    assert.equal(page.status, 200, p);
    assert.match(page.text, /<html lang="en">/);
  }
  const sitemap = await anon.get("/sites/lanfeng-i18n/sitemap.xml");
  assert.equal(sitemap.status, 200);
  for (const loc of ["https://lanfeng-i18n.atcode.asia/",
    "https://lanfeng-i18n.atcode.asia/en",
    "https://lanfeng-i18n.atcode.asia/en/about",
    "https://lanfeng-i18n.atcode.asia/en/contact"]) {
    assert.ok(sitemap.text.includes(`<loc>${loc}</loc>`), loc);
  }
  const enAbout = await anon.get("/sites/lanfeng-i18n/en/about");
  assert.match(enAbout.text,
    /hreflang="zh-CN" data-siteatlas-hreflang="1" href="https:\/\/lanfeng-i18n\.atcode\.asia\/about"/);
  assert.match(enAbout.text,
    /hreflang="en" data-siteatlas-hreflang="1" href="https:\/\/lanfeng-i18n\.atcode\.asia\/en\/about"/);
  assert.match(enAbout.text,
    /<link rel="canonical" href="https:\/\/lanfeng-i18n\.atcode\.asia\/en\/about">/);
  // Idempotent: a second backfill does not duplicate alternates.
  await anon.get("/sites/lanfeng-i18n/sitemap.xml");
  const enAbout2 = await anon.get("/sites/lanfeng-i18n/en/about");
  assert.equal((enAbout2.text.match(/data-siteatlas-hreflang/g) || []).length, 3);

  // Inquiry from the English form records its language.
  const inquiry = await anon.post("/api/sites/lanfeng-i18n/inquiry", {
    email: "buyer@example.com", message: "Please quote the flange.",
    consent: "yes", language: "en",
  });
  assert.equal(inquiry.status, 201, inquiry.text);
  await second.stop();
  const db2 = JSON.parse(fs.readFileSync(dbFile, "utf8"));
  assert.equal(db2.leads.at(-1).language, "en");
});
