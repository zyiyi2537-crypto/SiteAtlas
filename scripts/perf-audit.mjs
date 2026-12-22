#!/usr/bin/env node
// Audit a generated site directory against the performance budget
// (src/perf-budget.js): inline CSS/JS/HTML bytes (raw + gzip), image
// bytes/dimensions/format from the actual files under assets/, and
// LCP hints (fetchpriority / preload / lazy) in the markup.
//
//   node scripts/perf-audit.mjs <site-dir> [--json] [--strict]
//
// Exit code: 1 when any severity:"fail" finding exists; with
// --strict, warnings also exit 1. Unknown image size/dimensions are
// warnings, never a silent pass. This is a static byte/markup audit,
// not a real LCP measurement (that needs Lighthouse / field data).

import fs from "node:fs";
import path from "node:path";
import { auditGeneratedSite, parseImageDimensions } from "../src/perf-budget.js";

const args = process.argv.slice(2);
const json = args.includes("--json");
const strict = args.includes("--strict");
const dir = args.find((a) => !a.startsWith("--"));
if (!dir) {
  console.error("用法: node scripts/perf-audit.mjs <生成站目录> [--json] [--strict]");
  process.exit(2);
}
const root = path.resolve(dir);
if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
  console.error(`目录不存在: ${root}`);
  process.exit(2);
}

// Collect HTML pages recursively (core pages + articles/columns),
// keyed by site-relative path without extension for core pages to
// match the delivery report's page names.
const pages = {};
const extraPages = {};
function walk(current, depth) {
  if (depth > 4) return;
  for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(current, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "assets" && entry.name !== "node_modules") walk(full, depth + 1);
    } else if (entry.isFile() && entry.name.endsWith(".html")) {
      const rel = path.relative(root, full).split(path.sep).join("/");
      const html = fs.readFileSync(full, "utf8");
      if (!rel.includes("/")) pages[rel.replace(/\.html$/, "")] = html;
      else extraPages[rel] = html;
    }
  }
}
walk(root, 0);
if (!Object.keys(pages).length && !Object.keys(extraPages).length) {
  console.error(`目录下没有 HTML 页面: ${root}`);
  process.exit(2);
}

// Assets: real bytes + header-parsed dimensions from disk. Only the
// file head is read for dimensions; size comes from stat.
const assets = [];
const assetsDir = path.join(root, "assets");
if (fs.existsSync(assetsDir)) {
  // Refuse a symlinked assets/ escaping the audited root: auditing
  // an untrusted build artifact must not read outside it.
  const realAssets = fs.realpathSync(assetsDir);
  const realRoot = fs.realpathSync(root);
  if (realAssets !== realRoot && !realAssets.startsWith(realRoot + path.sep)) {
    console.error(`assets 目录符号链接指向审计目录外，拒绝审计: ${realAssets}`);
    process.exit(2);
  }
  for (const entry of fs.readdirSync(assetsDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = path.join(assetsDir, entry.name);
    const { size } = fs.statSync(full);
    const fd = fs.openSync(full, "r");
    const head = Buffer.alloc(Math.min(size, 262_144));
    fs.readSync(fd, head, 0, head.length, 0);
    fs.closeSync(fd);
    const dims = parseImageDimensions(head);
    assets.push({
      fileName: entry.name, size,
      width: dims?.width ?? null, height: dims?.height ?? null,
    });
  }
}

const report = auditGeneratedSite({ pages, extraPages, assets });
if (json) {
  console.log(JSON.stringify({ dir: root, assets, ...report }, null, 2));
} else {
  const kb = (n) => `${Math.round(n / 1000)}KB`;
  console.log(`性能预算审计: ${root}`);
  for (const p of report.pages) {
    console.log(
      `  ${p.page}: HTML ${kb(p.htmlBytes)}/gzip ${kb(p.htmlGzipBytes)}`
      + ` CSS ${kb(p.cssBytes)}/gzip ${kb(p.cssGzipBytes)} JS ${kb(p.jsBytes)}`
      + ` 图片 ${p.imageCount} 张（首屏 ${p.eagerImageCount}，已知 ${kb(p.knownImageBytes)}，首屏 ${kb(p.eagerImageBytes)}）`,
    );
  }
  console.log(
    `  合计 ${report.totals.pageCount} 页；内联 CSS 跨页重复传输约 gzip ${kb(report.totals.cssRepeatedGzipBytes)}`
    + `（${report.totals.uniqueCssCount} 份唯一 CSS）`,
  );
  for (const f of report.findings) {
    console.log(`  ${f.severity === "fail" ? "✗ FAIL" : "△ WARN"} [${f.page}] ${f.rule}: ${f.detail}`);
    console.log(`         修复: ${f.fix}`);
  }
  console.log(report.passed
    ? `结果: 通过（${report.warnCount} 条提醒）`
    : `结果: 不通过（${report.failCount} 条 fail，${report.warnCount} 条提醒）`);
  console.log(`注: ${report.note}`);
}
process.exit(report.passed && (!strict || report.warnCount === 0) ? 0 : 1);
