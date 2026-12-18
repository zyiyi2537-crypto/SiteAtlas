// Component preview generation (PRD-SITEATLAS §4.4 C-1 preview gap).
//
// Every library entry currently ships preview.md as a structural
// description only ("本批次未附渲染截图，属已知缺口"). This script
// closes the mechanical half of that gap:
//
//   1. Generates one standalone preview HTML per component
//      (library/previews/<id>.html): a kind-based schematic mock with
//      clearly-labelled sample content plus the entry's C-1 metadata
//      (purpose, parameters, styles, source, license).
//   2. Screenshots each preview to library/previews/<id>.png with a
//      headless Chromium when one is available, and records the
//      honest per-entry status in library/previews/manifest.json.
//
// Honesty boundary: these are SCHEMATIC previews. Library components
// are Payload/Next TSX blocks; faithfully rendering one requires the
// pinned template build (ci/component-library-candidate.mjs proves
// they compile/register, it does not screenshot them). The preview
// page and the manifest both say so — a schematic must never be
// presented as the component's real render. When no Chromium is
// available the manifest marks screenshotStatus:"pending" with the
// reason instead of fabricating an image.
//
// Chromium discovery (first hit wins):
//   $CHROMIUM_BIN, then PATH: chromium, chromium-browser,
//   google-chrome, google-chrome-stable, chrome-headless-shell,
//   then a Playwright browser cache (~/.cache/ms-playwright).
// CI can install chromium the same way visual-review-service does
// (apt-get install chromium fonts-noto-cjk) or set CHROMIUM_BIN.
//
// Usage:
//   node ci/component-previews.mjs [--out library/previews]
//        [--only id[,id...]] [--no-screenshots]
//        [--require-screenshots] [--width 1200] [--height 1000]
//   node ci/component-previews.mjs --check [--out library/previews]
//        Verify manifest entries exist on disk with matching hashes;
//        exit 1 on any mismatch or (with --require-screenshots) any
//        pending screenshot. Regenerates nothing.
//
// This script never edits library/catalog.json or component.json:
// C-1 metadata stays owned by the library loader's validation, and
// the preview manifest is a separate, regenerable artifact.

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadComponentLibrary, defaultLibraryRoot } from "../src/component-library.js";

export const PREVIEW_MANIFEST_VERSION = "component-previews-v1";
export const SCHEMATIC_NOTICE = "示意预览（schematic）：按组件类别绘制的版式示意，非该 TSX 组件在 Payload 模板中的真实渲染截图。";

const esc = (value) => String(value ?? "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;").replaceAll("'", "&#39;");

// ------------------------------------------------------------ mock body
// One schematic per kind family. Sample copy is generic and labelled
// 示例 so a screenshot can never be mistaken for customer content.
function mockFor(entry) {
  const kind = entry.kind;
  const bar = (w, cls = "") => `<div class="bar ${cls}" style="width:${w}%"></div>`;
  const btn = (label) => `<span class="btn">${esc(label)}</span>`;
  const card = (title, lines = 2) => `<div class="card"><div class="card-t">${esc(title)}</div>${bar(88)}${lines > 1 ? bar(64) : ""}</div>`;

  if (kind === "hero") {
    return `<section class="mock hero"><div class="hero-copy"><div class="eyebrow">示例企业 · EXAMPLE</div>
      <h2>把产品与服务讲清楚<br>让客户一眼看懂</h2><p>示例说明文字：首屏标题、副标题与行动按钮的版式示意。</p>
      <div class="row">${btn("了解产品")}<span class="btn ghost">联系我们</span></div></div>
      <div class="hero-media"><span>示例图片区域</span><small>虚拟产品仅供浏览</small></div></section>`;
  }
  if (kind === "cta" || kind === "banner") {
    return `<section class="mock cta"><h2>准备好开始了吗？</h2><p>示例行动号召文案，按钮指向联系页。</p><div class="row center">${btn("立即咨询")}</div></section>`;
  }
  if (kind === "faq") {
    return `<section class="mock"><h2 class="sec-t">常见问题</h2>${["交付周期是多久？", "是否支持定制规格？", "售后如何保障？"]
      .map((q) => `<div class="qa"><div class="q">${esc(q)}</div>${bar(92)}${bar(58)}</div>`).join("")}</section>`;
  }
  if (kind === "stats") {
    return `<section class="mock"><h2 class="sec-t">数据概览（示例）</h2><div class="grid4">
      ${[["120+", "服务客户"], ["15 年", "行业经验"], ["98%", "客户满意度"], ["24h", "响应时效"]]
        .map(([n, l]) => `<div class="stat"><div class="stat-n">${esc(n)}</div><div class="stat-l">${esc(l)}</div></div>`).join("")}</div></section>`;
  }
  if (kind === "testimonials" || kind === "social-proof") {
    return `<section class="mock"><h2 class="sec-t">客户评价（示例）</h2><div class="grid3">
      ${["合作顺畅，交付准时。", "产品质量稳定，沟通高效。", "售后响应快，值得推荐。"]
        .map((t) => `<div class="card"><div class="stars">★★★★★</div><p class="quote">“${esc(t)}”</p><div class="who"><span class="avatar"></span>${bar(40)}</div></div>`).join("")}</div></section>`;
  }
  if (kind === "logo-cloud" || kind === "marquee") {
    return `<section class="mock"><h2 class="sec-t">合作伙伴（示例）</h2><div class="logos">
      ${["品牌 A", "品牌 B", "品牌 C", "品牌 D", "品牌 E", "品牌 F"].map((n) => `<span class="logo">${esc(n)}</span>`).join("")}</div></section>`;
  }
  if (kind.startsWith("product")) {
    return `<section class="mock"><h2 class="sec-t">产品中心（示例）</h2><div class="grid3">
      ${["示例产品一", "示例产品二", "示例产品三"].map((n) => `<div class="card product"><div class="thumb"><span>虚拟产品仅供浏览</span></div><div class="card-t">${esc(n)}</div>${bar(80)}${bar(52)}</div>`).join("")}</div></section>`;
  }
  if (kind === "contact-form") {
    return `<section class="mock"><h2 class="sec-t">联系我们</h2><div class="form">
      ${["姓名", "电话 / 邮箱", "公司名称"].map((l) => `<label>${esc(l)}<span class="input"></span></label>`).join("")}
      <label>留言<span class="input tall"></span></label><div class="row">${btn("提交询盘")}</div></div></section>`;
  }
  if (kind === "site-chrome" || kind === "footer") {
    const isFooter = kind === "footer" || /footer/i.test(entry.name);
    return isFooter
      ? `<section class="mock chrome foot"><div class="grid4">${["公司", "产品", "支持", "联系"].map((t) => `<div><div class="card-t">${esc(t)}</div>${bar(70)}${bar(54)}${bar(62)}</div>`).join("")}</div><div class="foot-line">© 示例企业 · 页脚示意</div></section>`
      : `<section class="mock chrome"><div class="nav"><span class="wordmark">示例企业</span><span class="links">首页&nbsp;&nbsp;产品&nbsp;&nbsp;关于我们&nbsp;&nbsp;联系我们</span>${btn("获取报价")}</div><p class="hint">站点导航（页眉）版式示意</p></section>`;
  }
  if (kind === "code") {
    return `<section class="mock"><h2 class="sec-t">代码示例</h2><pre class="code">const site = await build({\n  evidence: customerMaterials,\n  components: library.select(style),\n});</pre></section>`;
  }
  if (kind === "media") {
    return `<section class="mock"><div class="hero-media wide"><span>示例媒体区域（图片 / 视频）</span><small>虚拟产品仅供浏览</small></div><p class="hint">媒体区块版式示意，图注位于下方。</p></section>`;
  }
  if (kind === "archive" || kind === "related-posts" || kind === "content") {
    return `<section class="mock"><h2 class="sec-t">${kind === "content" ? "内容区块（示例）" : "文章列表（示例）"}</h2><div class="grid3">
      ${["示例文章标题一", "示例文章标题二", "示例文章标题三"].map((t) => card(t, 3)).join("")}</div></section>`;
  }
  // feature / feature-list / feature-grid and anything new: card grid.
  return `<section class="mock"><h2 class="sec-t">核心优势（示例）</h2><div class="grid3">
    ${["优势一", "优势二", "优势三"].map((t) => `<div class="card"><div class="icon"></div><div class="card-t">${esc(t)}</div>${bar(86)}${bar(60)}</div>`).join("")}</div></section>`;
}

const PREVIEW_CSS = `
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,"PingFang SC","Noto Sans CJK SC","Microsoft YaHei",sans-serif;background:#f5f5f7;color:#1d1d1f}
.wrap{max-width:1120px;margin:0 auto;padding:28px 32px 36px}
.meta{display:flex;justify-content:space-between;gap:24px;align-items:flex-start;margin-bottom:18px}
.meta h1{font-size:26px;margin:0 0 6px;letter-spacing:-.01em}
.meta .id{color:#6e6e73;font-size:13px;font-family:ui-monospace,Menlo,monospace}
.purpose{color:#424245;font-size:15px;line-height:1.6;max-width:760px;margin:10px 0 0}
.tags{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end}
.tag{background:#fff;border:1px solid #d2d2d7;border-radius:999px;padding:4px 12px;font-size:12px;color:#424245}
.tag.kind{background:#0071e3;border-color:#0071e3;color:#fff}
.notice{background:#fff8e6;border:1px solid #f0d48a;color:#7a5b00;border-radius:14px;padding:10px 16px;font-size:13px;line-height:1.55;margin-bottom:18px}
.stage{background:#fff;border:1px solid #e3e3e8;border-radius:24px;padding:36px;box-shadow:0 12px 32px rgba(0,0,0,.06)}
.mock h2{font-size:34px;line-height:1.2;margin:0 0 14px;letter-spacing:-.01em}
.mock p{color:#6e6e73;line-height:1.65;margin:0 0 18px}
.sec-t{font-size:28px!important;text-align:center;margin-bottom:26px!important}
.hero{display:grid;grid-template-columns:1.1fr .9fr;gap:36px;align-items:center}
.eyebrow{color:#0071e3;font-size:13px;font-weight:600;letter-spacing:.08em;margin-bottom:14px}
.hero-media{background:linear-gradient(145deg,#dbeafe,#e0e7ff);border-radius:20px;min-height:260px;display:flex;flex-direction:column;gap:8px;align-items:center;justify-content:center;color:#33507a;font-size:15px}
.hero-media.wide{min-height:320px}
.hero-media small{background:rgba(255,255,255,.85);border-radius:999px;padding:3px 12px;font-size:12px;color:#7a5b00}
.row{display:flex;gap:12px}.row.center{justify-content:center}
.btn{background:#0071e3;color:#fff;border-radius:999px;padding:10px 24px;font-size:15px}
.btn.ghost{background:#fff;color:#0071e3;border:1px solid #0071e3}
.cta{text-align:center;padding:24px 0}
.grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}
.grid4{display:grid;grid-template-columns:repeat(4,1fr);gap:18px}
.card{background:#fbfbfd;border:1px solid #e3e3e8;border-radius:18px;padding:20px}
.card-t{font-weight:600;font-size:16px;margin-bottom:10px}
.bar{height:10px;border-radius:5px;background:#e8e8ed;margin:8px 0}
.icon{width:40px;height:40px;border-radius:12px;background:#e8f1fd;margin-bottom:14px}
.thumb{background:linear-gradient(145deg,#eef2f7,#dbeafe);border-radius:14px;height:130px;display:flex;align-items:flex-end;padding:10px;margin-bottom:14px}
.thumb span{background:rgba(255,255,255,.9);border-radius:999px;padding:3px 10px;font-size:11px;color:#7a5b00}
.qa{border-top:1px solid #e3e3e8;padding:16px 4px}.qa .q{font-weight:600;margin-bottom:6px}
.stat{text-align:center;padding:10px}.stat-n{font-size:38px;font-weight:700;color:#0071e3}.stat-l{color:#6e6e73;margin-top:6px}
.stars{color:#f5a623;letter-spacing:2px;margin-bottom:10px}.quote{color:#1d1d1f!important}
.who{display:flex;align-items:center;gap:10px}.avatar{width:34px;height:34px;border-radius:50%;background:#d2d2d7;flex:none}
.logos{display:flex;gap:14px;flex-wrap:wrap;justify-content:center}
.logo{border:1px solid #e3e3e8;border-radius:14px;padding:18px 28px;color:#6e6e73;font-weight:600;background:#fbfbfd}
.form{max-width:560px;margin:0 auto;display:grid;gap:14px}
.form label{font-size:14px;color:#424245;display:grid;gap:6px}
.input{display:block;height:42px;border:1px solid #d2d2d7;border-radius:12px;background:#fff}
.input.tall{height:96px}
.nav{display:flex;align-items:center;justify-content:space-between;gap:24px}
.wordmark{font-size:20px;font-weight:700}.links{color:#424245;font-size:15px}
.chrome.foot{background:#1d1d1f;color:#f5f5f7;border-radius:18px;padding:28px}
.chrome.foot .bar{background:#3a3a3c}.foot-line{border-top:1px solid #3a3a3c;margin-top:20px;padding-top:14px;color:#a1a1a6;font-size:13px}
.code{background:#1d1d1f;color:#e8e8ed;border-radius:18px;padding:24px;font-size:15px;line-height:1.7;overflow:hidden}
.hint{color:#6e6e73;font-size:13px;text-align:center;margin-top:14px}
.params{margin-top:22px;background:#fff;border:1px solid #e3e3e8;border-radius:20px;padding:20px 24px}
.params h3{margin:0 0 12px;font-size:16px}
.params table{width:100%;border-collapse:collapse;font-size:13px}
.params td,.params th{text-align:left;padding:7px 10px;border-top:1px solid #eeeef2;vertical-align:top}
.params th{border-top:0;color:#6e6e73;font-weight:500}
.params code{font-family:ui-monospace,Menlo,monospace;font-size:12px}
.source{margin-top:14px;color:#6e6e73;font-size:12px;line-height:1.7;font-family:ui-monospace,Menlo,monospace;word-break:break-all}
`;

/** Standalone schematic preview page for one library entry. Deterministic. */
export function renderPreviewHtml(entry, taxonomy = []) {
  const styleLabel = new Map(taxonomy.map((s) => [s.id, s.label]));
  const tags = [
    `<span class="tag kind">${esc(entry.kind)}</span>`,
    ...entry.styles.map((s) => `<span class="tag">${esc(styleLabel.get(s) || s)}</span>`),
  ].join("");
  const params = entry.parameters.map((p) => `<tr><td><code>${esc(p.name)}</code></td><td>${esc(p.type)}</td><td>${p.required ? "必填" : "可选"}</td><td>${esc(p.description)}</td><td>${esc(p.range)}</td></tr>`).join("");
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(entry.name)} · 组件预览（示意）</title><style>${PREVIEW_CSS}</style></head>
<body><div class="wrap">
<header class="meta"><div><h1>${esc(entry.name)}</h1><div class="id">${esc(entry.id)}</div>
<p class="purpose">${esc(entry.purpose)}</p></div><div class="tags">${tags}</div></header>
<div class="notice">${esc(SCHEMATIC_NOTICE)}</div>
<main class="stage">${mockFor(entry)}</main>
<section class="params"><h3>参数（C-1）</h3><table><tr><th>参数</th><th>类型</th><th>必填</th><th>说明</th><th>取值范围</th></tr>${params}</table>
<div class="source">source: ${esc(entry.source.repository)} @ ${esc(entry.source.commit)}<br>path: ${esc(entry.source.path)} · license: ${esc(entry.source.license)}</div></section>
</div></body></html>
`;
}

// ------------------------------------------------------------- chromium
function onPath(name) {
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch { /* keep looking */ }
  }
  return null;
}

export function findChromium(env = process.env) {
  if (env.CHROMIUM_BIN) return env.CHROMIUM_BIN;
  for (const name of ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "chrome-headless-shell"]) {
    const found = onPath(name);
    if (found) return found;
  }
  const cache = path.join(os.homedir(), ".cache", "ms-playwright");
  try {
    const builds = fs.readdirSync(cache).sort().reverse();
    for (const build of builds) {
      for (const rel of [
        "chrome-headless-shell-linux64/chrome-headless-shell",
        "chrome-linux/chrome",
        "chrome-linux64/chrome",
      ]) {
        const candidate = path.join(cache, build, rel);
        try {
          fs.accessSync(candidate, fs.constants.X_OK);
          return candidate;
        } catch { /* next */ }
      }
    }
  } catch { /* no playwright cache */ }
  return null;
}

function run(bin, args, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("error", (error) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: String(error.message) }); });
    child.on("exit", (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}

async function chromiumVersion(bin) {
  const { code, stdout } = await run(bin, ["--version"], 10000);
  return code === 0 ? stdout.trim().split("\n")[0].slice(0, 120) : null;
}

async function screenshot(bin, htmlFile, pngFile, { width, height }) {
  const isHeadlessShell = path.basename(bin).includes("headless-shell");
  const args = [
    ...(isHeadlessShell ? [] : ["--headless=new"]),
    "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
    "--hide-scrollbars", "--force-prefers-reduced-motion",
    `--window-size=${width},${height}`,
    `--screenshot=${pngFile}`,
    `file://${htmlFile}`,
  ];
  const { code, stderr } = await run(bin, args, 60000);
  if (code !== 0) throw new Error(`chromium exited ${code}: ${stderr.trim().split("\n").pop()?.slice(0, 300) || "no stderr"}`);
  const png = await fsp.readFile(pngFile);
  if (png.length < 1000 || png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
    throw new Error("screenshot output is not a valid PNG");
  }
  return png;
}

const sha256 = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");

// ----------------------------------------------------------------- main
export async function generatePreviews({
  libraryRoot = defaultLibraryRoot(),
  outDir = path.join(defaultLibraryRoot(), "previews"),
  only = null,
  screenshots = true,
  width = 1200,
  height = 1000,
  chromiumBin = undefined, // undefined = discover; null = force none
  now = () => new Date(),
} = {}) {
  const library = loadComponentLibrary(libraryRoot);
  let entries = [...library.entries].sort((a, b) => a.id.localeCompare(b.id));
  if (only?.length) {
    const wanted = new Set(only);
    const unknown = only.filter((id) => !entries.some((e) => e.id === id));
    if (unknown.length) throw new Error(`Unknown component id(s): ${unknown.join(", ")}`);
    entries = entries.filter((e) => wanted.has(e.id));
  }
  await fsp.mkdir(outDir, { recursive: true });

  const bin = screenshots ? (chromiumBin === undefined ? findChromium() : chromiumBin) : null;
  const version = bin ? await chromiumVersion(bin) : null;
  const pendingReason = !screenshots
    ? "screenshots disabled (--no-screenshots)"
    : !bin
      ? "no headless Chromium found (set CHROMIUM_BIN or install chromium; see visual-review-service/Dockerfile)"
      : null;

  const manifestEntries = [];
  for (const entry of entries) {
    const htmlName = `${entry.id}.html`;
    const pngName = `${entry.id}.png`;
    const html = renderPreviewHtml(entry, library.taxonomy);
    await fsp.writeFile(path.join(outDir, htmlName), html, "utf8");

    let screenshotStatus = "pending";
    let reason = pendingReason;
    let pngHash = null;
    let pngBytes = null;
    if (bin) {
      try {
        const png = await screenshot(bin, path.join(outDir, htmlName), path.join(outDir, pngName), { width, height });
        screenshotStatus = "captured";
        reason = null;
        pngHash = sha256(png);
        pngBytes = png.length;
      } catch (error) {
        reason = `screenshot failed: ${error.message}`;
        await fsp.rm(path.join(outDir, pngName), { force: true }).catch(() => {});
      }
    }

    manifestEntries.push({
      id: entry.id,
      name: entry.name,
      kind: entry.kind,
      styles: entry.styles,
      previewHtml: htmlName,
      previewHtmlSha256: sha256(Buffer.from(html, "utf8")),
      screenshot: screenshotStatus === "captured" ? pngName : null,
      screenshotStatus,
      ...(reason ? { screenshotPendingReason: reason } : {}),
      ...(pngHash ? { screenshotSha256: pngHash, screenshotBytes: pngBytes } : {}),
      schematic: true,
      source: `${entry.source.repository}@${entry.source.commit}`,
      license: entry.source.license,
    });
  }

  const captured = manifestEntries.filter((e) => e.screenshotStatus === "captured").length;
  const manifest = {
    version: PREVIEW_MANIFEST_VERSION,
    generatedAt: now().toISOString(),
    notice: SCHEMATIC_NOTICE,
    libraryVersion: library.version,
    viewport: { width, height },
    chromium: bin ? { binary: path.basename(bin), version } : null,
    summary: { total: manifestEntries.length, captured, pending: manifestEntries.length - captured },
    entries: manifestEntries,
  };
  await fsp.writeFile(path.join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return manifest;
}

/** Verify an existing manifest against files on disk. Returns problem list. */
export async function checkPreviews(outDir, { requireScreenshots = false } = {}) {
  const problems = [];
  let manifest;
  try {
    manifest = JSON.parse(await fsp.readFile(path.join(outDir, "manifest.json"), "utf8"));
  } catch {
    return [`manifest.json missing or invalid in ${outDir}`];
  }
  if (manifest.version !== PREVIEW_MANIFEST_VERSION) problems.push(`manifest version ${manifest.version} != ${PREVIEW_MANIFEST_VERSION}`);
  for (const entry of manifest.entries || []) {
    const htmlFile = path.join(outDir, entry.previewHtml || "");
    try {
      const html = await fsp.readFile(htmlFile);
      if (sha256(html) !== entry.previewHtmlSha256) problems.push(`${entry.id}: preview HTML hash mismatch (regenerate)`);
    } catch {
      problems.push(`${entry.id}: preview HTML missing (${entry.previewHtml})`);
    }
    if (entry.screenshotStatus === "captured") {
      try {
        const png = await fsp.readFile(path.join(outDir, entry.screenshot));
        if (sha256(png) !== entry.screenshotSha256) problems.push(`${entry.id}: screenshot hash mismatch (regenerate)`);
      } catch {
        problems.push(`${entry.id}: screenshot missing (${entry.screenshot})`);
      }
    } else if (requireScreenshots) {
      problems.push(`${entry.id}: screenshot pending (${entry.screenshotPendingReason || "unknown reason"})`);
    }
  }
  return problems;
}

function parseArgs(argv) {
  const opts = { screenshots: true, requireScreenshots: false, check: false, width: 1200, height: 1000 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--no-screenshots") opts.screenshots = false;
    else if (arg === "--require-screenshots") opts.requireScreenshots = true;
    else if (arg === "--check") opts.check = true;
    else if (arg === "--out") opts.outDir = path.resolve(argv[++i]);
    else if (arg === "--library") opts.libraryRoot = path.resolve(argv[++i]);
    else if (arg === "--only") opts.only = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--width") opts.width = Number(argv[++i]);
    else if (arg === "--height") opts.height = Number(argv[++i]);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!Number.isInteger(opts.width) || opts.width < 320 || opts.width > 2560) throw new Error("--width must be 320..2560");
  if (!Number.isInteger(opts.height) || opts.height < 320 || opts.height > 2560) throw new Error("--height must be 320..2560");
  return opts;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const outDir = opts.outDir || path.join(opts.libraryRoot || defaultLibraryRoot(), "previews");
    if (opts.check) {
      const problems = await checkPreviews(outDir, { requireScreenshots: opts.requireScreenshots });
      if (problems.length) {
        console.error(`component-previews check FAILED (${problems.length}):\n- ${problems.join("\n- ")}`);
        process.exit(1);
      }
      console.log(`component-previews check OK: ${outDir}`);
    } else {
      const manifest = await generatePreviews({ ...opts, outDir });
      console.log(JSON.stringify({
        event: "component-previews",
        outDir,
        ...manifest.summary,
        chromium: manifest.chromium,
      }));
      if (manifest.summary.pending > 0) {
        console.error(`warning: ${manifest.summary.pending} screenshot(s) pending — see manifest.json screenshotPendingReason`);
        if (opts.requireScreenshots) process.exit(1);
      }
    }
  } catch (error) {
    console.error(`component-previews failed: ${error.message}`);
    process.exit(1);
  }
}
