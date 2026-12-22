import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

import {
  PERF_BUDGET, parseImageDimensions, auditGeneratedSite,
} from "../src/perf-budget.js";
import { runDeliveryPipeline } from "../src/delivery-service.js";

// Minimal synthetic headers (not decodable images — the parser only
// reads dimension fields, which is exactly what upload/audit do).
function pngHeader(width, height) {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "ascii");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}
function jpegHeader(width, height) {
  // SOI + APP0 + SOF0
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, ...Buffer.alloc(14)]);
  const sof = Buffer.alloc(19);
  sof[0] = 0xff; sof[1] = 0xc0;
  sof.writeUInt16BE(17, 2);
  sof[4] = 8;
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof]);
}
function webpVp8x(width, height) {
  const b = Buffer.alloc(30);
  b.write("RIFF", 0, "ascii"); b.write("WEBP", 8, "ascii"); b.write("VP8X", 12, "ascii");
  const w = width - 1; const h = height - 1;
  b[24] = w & 0xff; b[25] = (w >> 8) & 0xff; b[26] = (w >> 16) & 0xff;
  b[27] = h & 0xff; b[28] = (h >> 8) & 0xff; b[29] = (h >> 16) & 0xff;
  return b;
}
function webpVp8l(width, height) {
  const b = Buffer.alloc(25);
  b.write("RIFF", 0, "ascii"); b.write("WEBP", 8, "ascii"); b.write("VP8L", 12, "ascii");
  b[20] = 0x2f;
  b.writeUInt32LE(((height - 1) << 14) | (width - 1), 21);
  return b;
}

test("parseImageDimensions reads PNG/JPEG/WebP headers, null on garbage", () => {
  assert.deepEqual(parseImageDimensions(pngHeader(1600, 1200)),
    { format: "png", width: 1600, height: 1200 });
  assert.deepEqual(parseImageDimensions(jpegHeader(4032, 3024)),
    { format: "jpeg", width: 4032, height: 3024 });
  assert.deepEqual(parseImageDimensions(webpVp8x(1920, 1080)),
    { format: "webp", width: 1920, height: 1080 });
  assert.deepEqual(parseImageDimensions(webpVp8l(800, 600)),
    { format: "webp", width: 800, height: 600 });
  assert.equal(parseImageDimensions(Buffer.from("not an image at all")), null);
  assert.equal(parseImageDimensions(Buffer.alloc(4)), null);
  assert.equal(parseImageDimensions(null), null);
  // Truncated JPEG (SOS before SOF) is unknown, never a guess.
  assert.equal(parseImageDimensions(Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0])), null);
});

const page = (body, head = "") =>
  `<!doctype html><html><head><title>t</title>${head}<style>body{margin:0}</style></head><body>${body}</body></html>`;

test("audit passes a lean page and reports measured bytes", () => {
  const report = auditGeneratedSite({
    pages: {
      home: page(
        '<img src="assets/hero.webp" alt="h" width="1600" height="1200" loading="eager" fetchpriority="high">'
        + '<img src="assets/card.webp" alt="c" width="1000" height="750" loading="lazy" decoding="async">',
        '<link rel="preload" as="image" href="assets/hero.webp" fetchpriority="high" type="image/webp">',
      ),
    },
    assets: [
      { fileName: "hero.webp", size: 240_000, width: 1600, height: 1200 },
      { fileName: "card.webp", size: 120_000, width: 1000, height: 750 },
    ],
  });
  assert.equal(report.passed, true);
  assert.equal(report.warnCount, 0, JSON.stringify(report.findings));
  assert.equal(report.pages[0].imageCount, 2);
  assert.equal(report.pages[0].eagerImageBytes, 240_000);
  assert.equal(report.pages[0].knownImageBytes, 360_000);
});

test("oversized legacy PNG hero warns with WebP/sizing fix, never fails", () => {
  const report = auditGeneratedSite({
    pages: {
      home: page(
        '<img src="assets/hero.png" alt="h" loading="eager" fetchpriority="high">',
        '<link rel="preload" as="image" href="assets/hero.png" fetchpriority="high" type="image/png">',
      ),
    },
    assets: [{ fileName: "hero.png", size: 1_900_000, width: 4032, height: 3024 }],
  });
  assert.equal(report.passed, true, "legacy asset must not block publish");
  const rules = report.findings.map((f) => f.rule);
  assert.ok(rules.includes("lcp_image_size"), rules.join(","));
  assert.ok(rules.includes("image_format"), rules.join(","));
  assert.ok(rules.includes("image_dimensions"), rules.join(","));
  assert.ok(report.findings.every((f) => f.severity === "warn" && f.fix));
});

test("structural LCP violations fail: duplicate high, preload mismatch, lazy LCP", () => {
  const dup = auditGeneratedSite({
    pages: {
      home: page(
        '<img src="assets/a.webp" alt="" width="10" height="10" loading="eager" fetchpriority="high">'
        + '<img src="assets/b.webp" alt="" width="10" height="10" loading="lazy" fetchpriority="high">',
      ),
    },
    assets: [
      { fileName: "a.webp", size: 1000, width: 10, height: 10 },
      { fileName: "b.webp", size: 1000, width: 10, height: 10 },
    ],
  });
  assert.equal(dup.passed, false);
  assert.ok(dup.findings.some((f) => f.rule === "lcp_fetchpriority" && f.severity === "fail"));
  assert.ok(dup.findings.some((f) => f.rule === "lcp_lazy_conflict" && f.severity === "fail"));

  const mismatch = auditGeneratedSite({
    pages: {
      home: page(
        '<img src="assets/a.webp" alt="" width="10" height="10" loading="eager" fetchpriority="high">',
        '<link rel="preload" as="image" href="assets/other.webp" fetchpriority="high">',
      ),
    },
    assets: [{ fileName: "a.webp", size: 1000, width: 10, height: 10 }],
  });
  assert.equal(mismatch.passed, false);
  assert.ok(mismatch.findings.some((f) => f.rule === "lcp_preload_mismatch"));
});

test("CSS regression past the ceiling fails; unknown image metadata warns", () => {
  const bigCss = page("").replace("body{margin:0}", "x".repeat(PERF_BUDGET.cssRawFailBytes + 1000));
  const cssReport = auditGeneratedSite({ pages: { home: bigCss }, assets: [] });
  assert.equal(cssReport.passed, false);
  assert.ok(cssReport.findings.some((f) => f.rule === "css_budget" && f.severity === "fail"));

  const unknown = auditGeneratedSite({
    pages: { home: page('<img src="assets/legacy.jpg" alt="" loading="lazy" decoding="async">') },
    assets: [{ fileName: "legacy.jpg" }],
  });
  assert.equal(unknown.passed, true);
  assert.ok(unknown.findings.some((f) => f.rule === "image_dimensions_unknown"));
  assert.equal(unknown.pages[0].unknownSizeCount, 1);
});

test("third-party resources and web fonts are flagged", () => {
  const report = auditGeneratedSite({
    pages: {
      home: page('<script src="https://cdn.example.com/x.js"></script>',
        '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=X">'),
    },
    assets: [],
  });
  assert.ok(report.findings.filter((f) => f.rule === "third_party_resource").length >= 2);
});

function projectWithAssets(overrides = {}) {
  return {
    id: "project_perf", slug: "perf-co", name: "Perf Co", language: "zh",
    style: "modern", colors: {},
    materials: {
      company: {
        name: "性能部件有限公司", intro: "生产工业部件，服务设备制造商。",
        contactEmail: "sales@perf.example", phone: "+86 512 5555 0100", address: "苏州工业园区",
      },
      brand: { logoText: "PERF", primaryColor: "" },
      products: [{
        name: "部件 A", description: "机加工部件。", specs: [{ label: "材质", value: "铝" }],
        imageAlt: "部件 A 照片", assetId: "asset_1",
      }],
      audience: "设备制造商", sellingPoints: ["小批量机加工"], forbiddenContent: "",
    },
    assets: [
      { id: "asset_1", fileName: "hero.webp", alt: "部件 A 照片", size: 240_000, width: 1600, height: 1200, contentType: "image/webp" },
      { id: "asset_2", fileName: "card.jpg", alt: "车间", size: 900_000, width: 3000, height: 2000, contentType: "image/jpeg" },
    ],
    ...overrides,
  };
}

test("generated home: one LCP img + matching preload, dims written, rest lazy", async () => {
  const { pages, report } = await runDeliveryPipeline({ project: projectWithAssets(), chat: null });
  const home = pages.home;
  assert.equal((home.match(/fetchpriority="high"/g) || []).length, 2,
    "one on the LCP img, one on its preload");
  assert.ok(home.includes('<link rel="preload" as="image" href="assets/hero.webp" fetchpriority="high" type="image/webp">'));
  assert.ok(home.includes('width="1600" height="1200" loading="eager" fetchpriority="high"'));
  // Non-LCP images: lazy + async + dims, no second eager.
  assert.ok(!/card\.jpg"[^>]*loading="eager"/.test(home));
  assert.ok(home.includes('width="3000" height="2000" loading="lazy" decoding="async"'));
  // Report carries the audit; the big JPEG card warns, nothing fails.
  assert.equal(report.performance.passed, true, JSON.stringify(report.performance.findings));
  assert.ok(report.performance.findings.some((f) => f.rule === "image_format"));
  assert.ok(report.performance.totals.cssRepeatedGzipBytes > 0,
    "repeated inline CSS cost is quantified");
  for (const [name, html] of Object.entries(pages)) {
    const highs = (html.match(/<img[^>]*fetchpriority="high"/g) || []).length;
    assert.ok(highs <= 1, `${name} has ${highs} high-priority imgs`);
  }
});

test("article detail cover is the LCP img with ../ preload; cards stay lazy", async () => {
  const project = projectWithAssets();
  project.cms = {
    articles: [{
      id: "art_1", title: "交付说明", slug: "delivery", status: "published",
      summary: "说明摘要。", body: "正文第一段。\n\n正文第二段。",
      coverAssetId: "asset_1", columnId: "", tags: [], updatedAt: "2026-12-22T00:00:00.000Z",
    }],
    columns: [], tags: [], links: [], banners: [], settings: {},
  };
  const { extraPages, report } = await runDeliveryPipeline({ project, chat: null });
  const detail = extraPages["articles/delivery.html"];
  assert.ok(detail, Object.keys(extraPages).join(","));
  assert.ok(detail.includes('<link rel="preload" as="image" href="../assets/hero.webp" fetchpriority="high" type="image/webp">'));
  assert.ok(detail.includes('src="../assets/hero.webp"'));
  assert.ok(/width="1600" height="1200" loading="eager" fetchpriority="high"/.test(detail));
  assert.equal(report.performance.passed, true, JSON.stringify(report.performance.findings));
});

test("perf-audit script audits a site directory from disk", async () => {
  const { pages, extraPages } = await runDeliveryPipeline({ project: projectWithAssets(), chat: null });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "perf-audit-"));
  try {
    fs.mkdirSync(path.join(dir, "assets"));
    fs.writeFileSync(path.join(dir, "index.html"), pages.home);
    fs.writeFileSync(path.join(dir, "about.html"), pages.about);
    for (const [file, html] of Object.entries(extraPages)) {
      fs.mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), html);
    }
    // Real header + padding to a realistic size.
    const hero = Buffer.concat([webpVp8x(1600, 1200), Buffer.alloc(240_000)]);
    fs.writeFileSync(path.join(dir, "assets", "hero.webp"), hero);
    const card = Buffer.concat([jpegHeader(3000, 2000), Buffer.alloc(900_000)]);
    fs.writeFileSync(path.join(dir, "assets", "card.jpg"), card);

    const out = execFileSync("node",
      ["scripts/perf-audit.mjs", dir, "--json"],
      { cwd: path.resolve(import.meta.dirname, ".."), encoding: "utf8" });
    const parsed = JSON.parse(out);
    assert.equal(parsed.passed, true, JSON.stringify(parsed.findings));
    const heroAsset = parsed.assets.find((a) => a.fileName === "hero.webp");
    assert.deepEqual([heroAsset.width, heroAsset.height], [1600, 1200]);
    assert.ok(parsed.findings.some((f) => f.rule === "image_format"),
      "900KB JPEG on disk is flagged for WebP");
    // --strict turns warnings into a non-zero exit.
    assert.throws(() => execFileSync("node",
      ["scripts/perf-audit.mjs", dir, "--strict"],
      { cwd: path.resolve(import.meta.dirname, ".."), encoding: "utf8", stdio: "pipe" }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("regressions from astra diff review: stray >, preload depth, forged SOF", async () => {
  // No literal ">" text node after any generated <img>.
  const project = projectWithAssets();
  project.cms = {
    articles: [{
      id: "art_1", title: "交付说明", slug: "delivery", status: "published",
      summary: "摘要。", body: "正文。", coverAssetId: "asset_1",
      columnId: "", tags: [], updatedAt: "2026-12-22T00:00:00.000Z",
    }],
    columns: [], tags: [], links: [],
    banners: [{ id: "ban_1", title: "横幅", subtitle: "", assetId: "asset_2", visible: true }],
    settings: {},
  };
  const { pages, extraPages } = await runDeliveryPipeline({ project, chat: null });
  for (const [name, html] of Object.entries({ ...pages, ...extraPages })) {
    assert.ok(!/<img[^>]*>>/.test(html), `${name} has stray ">" after an img`);
  }
  // Preload with the right basename but wrong relative depth fails.
  const wrongDepth = auditGeneratedSite({
    pages: {
      "articles/x.html": page(
        '<img src="../assets/a.webp" alt="" width="10" height="10" loading="eager" fetchpriority="high">',
        '<link rel="preload" as="image" href="assets/a.webp" fetchpriority="high">',
      ),
    },
    assets: [{ fileName: "a.webp", size: 1000, width: 10, height: 10 }],
  });
  assert.equal(wrongDepth.passed, false);
  assert.ok(wrongDepth.findings.some((f) => f.rule === "lcp_preload_mismatch"));
  // Forged JPEG SOF declaring a too-short segment: unknown, not dims.
  const forged = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x04, 8, 0, 100, 0, 100, 1, 1, 0x11, 0]);
  assert.equal(parseImageDimensions(forged), null);
});
