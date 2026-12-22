// Generated-site performance budget (burn7, 2026-12-22).
//
// Honest scope: the zero-dependency console has NO image transcoder,
// so this module does not convert anything to WebP and does not
// invent srcset variants that do not exist on disk. It (1) measures
// what a generated site actually ships — inline CSS/JS/HTML bytes
// (raw + gzip), image count/bytes/dimensions/format, LCP hints —
// (2) grades it against an explicit budget, and (3) parses image
// dimensions from file headers so upload/render/audit can act on
// real sizes. WebP conversion + responsive variants at upload time
// remain the documented follow-up (docs/perf-budget-2026-12-22.md).
//
// Grading principle (astra design review, ledger in
// docs/burn7-perf-token-ledger.json): fail is reserved for
// deterministic product-contract violations our own renderer/upload
// controls (duplicate fetchpriority, preload pointing at a different
// image than the LCP img, lazy image marked high priority, CSS
// regression past the ceiling). Anything a legacy customer asset can
// trigger — a 2MB PNG hero, a 5000px camera photo — is a warning
// with a concrete fix, never a publish block: a budget must not make
// an existing site suddenly unpublishable. Unknown size/dimensions
// are reported as unknown (warn), never silently treated as a pass.

import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";

export const PERF_BUDGET = Object.freeze({
  // Inline CSS is duplicated into every page (no cross-page cache).
  // Measured baseline on main@83461dd: 52.4KB raw / 11.1KB gzip
  // (modern et al.) to 62.8KB / 13.0KB (gallery). Ceilings sit above
  // the worst current preset so they catch regressions, not presets.
  cssRawFailBytes: 75_000,
  cssGzipFailBytes: 16_000,
  cssGzipWarnBytes: 13_500,
  // Whole-page HTML (includes the inline CSS above; do not add the
  // two gzip numbers together as if they were separate transfers).
  htmlWarnBytes: 90_000,
  htmlGzipWarnBytes: 20_000,
  jsWarnBytes: 12_000,
  // Images. Upload already caps a single file at 2MB; the audit
  // warns well below that for the LCP slot, where bytes hurt most.
  lcpImageWarnBytes: 500_000,
  imageWarnBytes: 800_000,
  nonWebpWarnBytes: 300_000,
  pageImageTotalWarnBytes: 3_000_000,
  pageEagerImageWarnBytes: 800_000,
  // Display slots are ~1600w (hero / article cover) and ~1000w
  // (cards) at 2x; wider originals are wasted transfer. Warn only —
  // width is not transfer cost, and camera photos are legitimate.
  imageWidthWarnPx: 2_400,
  imageWidthStrongWarnPx: 4_000,
  // New uploads beyond this are rejected at the door (console),
  // where the customer can still fix the file; legacy files already
  // in a project are only warned about by the audit.
  uploadMaxDimensionPx: 6_000,
  maxFetchPriorityHighPerPage: 1,
  maxEagerImagesPerPage: 1,
});

const KB = (bytes) => `${Math.round(bytes / 1000)}KB`;

function positiveInt(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

// ------------------------------------------------------ image headers
//
// Zero-dependency dimension parsing for the three formats the
// console accepts (PNG / JPEG / WebP). Returns
// { format, width, height } or null when the header is truncated,
// foreign, or a format variant we do not claim to understand —
// callers must treat null as "unknown", never as 0 or as a pass.
export function parseImageDimensions(buffer) {
  if (!buffer || typeof buffer.length !== "number" || buffer.length < 12) return null;
  const b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  // PNG: 8-byte signature, IHDR chunk with BE uint32 width/height.
  if (b.length >= 24
    && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
    && b.toString("ascii", 12, 16) === "IHDR") {
    const width = b.readUInt32BE(16);
    const height = b.readUInt32BE(20);
    if (width > 0 && height > 0) return { format: "png", width, height };
    return null;
  }
  // WebP: RIFF....WEBP + VP8 / VP8L / VP8X chunk.
  if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") {
    const chunk = b.toString("ascii", 12, 16);
    if (chunk === "VP8X" && b.length >= 30) {
      const width = 1 + (b[24] | (b[25] << 8) | (b[26] << 16));
      const height = 1 + (b[27] | (b[28] << 8) | (b[29] << 16));
      return { format: "webp", width, height };
    }
    if (chunk === "VP8L" && b.length >= 25 && b[20] === 0x2f) {
      const bits = b.readUInt32LE(21);
      const width = 1 + (bits & 0x3fff);
      const height = 1 + ((bits >> 14) & 0x3fff);
      return { format: "webp", width, height };
    }
    if (chunk === "VP8 " && b.length >= 30
      && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
      const width = b.readUInt16LE(26) & 0x3fff;
      const height = b.readUInt16LE(28) & 0x3fff;
      if (width > 0 && height > 0) return { format: "webp", width, height };
    }
    return null;
  }
  // JPEG: walk markers to a Start-Of-Frame (C0-CF except C4/C8/CC).
  if (b[0] === 0xff && b[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 <= b.length) {
      if (b[offset] !== 0xff) return null;
      let marker = b[offset + 1];
      // Skip padding 0xFF bytes and standalone markers (RSTn, SOI, TEM).
      while (marker === 0xff && offset + 2 < b.length) { offset += 1; marker = b[offset + 1]; }
      if (marker === 0xd9 || marker === 0xda) return null; // EOI / SOS before SOF
      if (marker >= 0xd0 && marker <= 0xd8 || marker === 0x01) { offset += 2; continue; }
      const length = b.readUInt16BE(offset + 2);
      if (length < 2 || offset + 2 + length > b.length + 2) return null;
      const isSof = marker >= 0xc0 && marker <= 0xcf
        && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) {
        // Declared segment must actually contain precision+height+
        // width+component-count (length >= 8 incl. length bytes);
        // a forged/truncated SOF must not let following bytes pose
        // as dimensions.
        if (length < 8 || offset + 9 > b.length) return null;
        const height = b.readUInt16BE(offset + 5);
        const width = b.readUInt16BE(offset + 7);
        if (width > 0 && height > 0) return { format: "jpeg", width, height };
        return null;
      }
      offset += 2 + length;
    }
    return null;
  }
  return null;
}

export function imageFormatOf(fileName, contentType = "") {
  const name = String(fileName || "").toLowerCase();
  if (name.endsWith(".webp") || contentType === "image/webp") return "webp";
  if (name.endsWith(".png") || contentType === "image/png") return "png";
  if (name.endsWith(".jpg") || name.endsWith(".jpeg") || contentType === "image/jpeg") return "jpeg";
  if (name.endsWith(".svg") || contentType === "image/svg+xml") return "svg";
  if (name.endsWith(".gif") || contentType === "image/gif") return "gif";
  return "";
}

// ------------------------------------------------------------- audit

function attrsOf(tag) {
  const attrs = {};
  for (const match of tag.matchAll(/([a-zA-Z-]+)(?:\s*=\s*"([^"]*)")?/g)) {
    if (match[1] && match[1].toLowerCase() !== "img" && match[1].toLowerCase() !== "link") {
      attrs[match[1].toLowerCase()] = match[2] ?? "";
    }
  }
  return attrs;
}

// Resolve an img/preload src like "assets/a.jpg" or "../assets/a.jpg"
// to the asset file name it references, or null for external/data URIs.
function assetFileNameOf(src) {
  const clean = String(src || "").split(/[?#]/)[0];
  const match = clean.match(/(?:^|\/)assets\/([^/]+)$/);
  return match ? decodeURIComponent(match[1]) : null;
}

export function auditGeneratedSite({ pages = {}, extraPages = {}, assets = [], budget = PERF_BUDGET } = {}) {
  const assetByFile = new Map();
  for (const asset of Array.isArray(assets) ? assets : []) {
    if (asset && typeof asset.fileName === "string" && asset.fileName) {
      assetByFile.set(asset.fileName, {
        fileName: asset.fileName,
        size: positiveInt(asset.size),
        width: positiveInt(asset.width),
        height: positiveInt(asset.height),
        format: imageFormatOf(asset.fileName, asset.contentType || ""),
      });
    }
  }
  const findings = [];
  const add = (severity, page, rule, detail, fix) =>
    findings.push({ severity, page, rule, detail, fix });
  const pageReports = [];
  const cssHashes = new Map(); // hash -> { gzipBytes, pages }

  const allPages = { ...pages, ...extraPages };
  for (const [page, htmlRaw] of Object.entries(allPages)) {
    const html = String(htmlRaw || "");
    const htmlBytes = Buffer.byteLength(html);
    const htmlGzipBytes = gzipSync(html).length;
    const css = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n");
    const cssBytes = Buffer.byteLength(css);
    const cssGzipBytes = css ? gzipSync(css).length : 0;
    if (css) {
      const hash = createHash("sha256").update(css).digest("hex");
      const entry = cssHashes.get(hash) || { gzipBytes: cssGzipBytes, pages: 0 };
      entry.pages += 1;
      cssHashes.set(hash, entry);
    }
    const js = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
      .map((m) => m[1]).join("\n");
    const jsBytes = Buffer.byteLength(js);

    if (cssBytes > budget.cssRawFailBytes || cssGzipBytes > budget.cssGzipFailBytes) {
      add("fail", page, "css_budget",
        `内联 CSS ${KB(cssBytes)}（gzip ${KB(cssGzipBytes)}）超过预算 ${KB(budget.cssRawFailBytes)}/gzip ${KB(budget.cssGzipFailBytes)}`,
        "精简主题 CSS 或拆分预设样式；不要把新样式无上限塞进每页内联样式。");
    } else if (cssGzipBytes > budget.cssGzipWarnBytes) {
      add("warn", page, "css_budget",
        `内联 CSS gzip ${KB(cssGzipBytes)} 接近预算上限 ${KB(budget.cssGzipFailBytes)}（每页重复传输，无跨页缓存）`,
        "留意新增样式体积；长期方案是内容哈希外链 CSS + 长缓存（见性能预算文档）。");
    }
    if (htmlBytes > budget.htmlWarnBytes || htmlGzipBytes > budget.htmlGzipWarnBytes) {
      add("warn", page, "html_size",
        `整页 HTML ${KB(htmlBytes)}（gzip ${KB(htmlGzipBytes)}，含内联 CSS）偏大`,
        "检查是否有超长正文/重复区块；文章正文长属正常内容时可忽略。");
    }
    if (jsBytes > budget.jsWarnBytes) {
      add("warn", page, "js_size", `内联 JS ${KB(jsBytes)} 偏大`,
        "动效脚本应保持轻量；大脚本考虑按页加载而非全站内联。");
    }
    // Third-party resources: generated sites ship zero by design.
    // (Friend-link <a href> is navigation, not a resource load.)
    for (const match of html.matchAll(/<(?:script|img|iframe|source|video|audio)[^>]*\bsrc="(https?:\/\/[^"]+)"/gi)) {
      add("warn", page, "third_party_resource", `引用第三方资源 ${match[1].slice(0, 120)}`,
        "第三方请求拖慢首屏且不受本站缓存控制；能自托管就自托管。");
    }
    for (const match of html.matchAll(/<link[^>]*\bhref="(https?:\/\/[^"]+)"/gi)) {
      add("warn", page, "third_party_resource", `引用第三方样式/字体 ${match[1].slice(0, 120)}`,
        "字体优先系统栈；确需自定义字体用自托管 WOFF2 + font-display:swap。");
    }
    if (/@font-face|fonts\.googleapis|fonts\.gstatic/i.test(css)) {
      add("warn", page, "web_font", "CSS 含 @font-face/网络字体",
        "确认字体确有必要且自托管 WOFF2、font-display:swap，避免与 LCP 图争带宽。");
    }

    // ---- images & LCP hints ----
    const imgs = [...html.matchAll(/<img\b[^>]*>/gi)].map((m) => attrsOf(m[0]));
    const preloads = [...html.matchAll(/<link\b[^>]*>/gi)]
      .map((m) => attrsOf(m[0]))
      .filter((a) => (a.rel || "").toLowerCase() === "preload" && (a.as || "").toLowerCase() === "image");
    const highPriority = imgs.filter((a) => (a.fetchpriority || "").toLowerCase() === "high");
    const eager = imgs.filter((a) => (a.loading || "").toLowerCase() !== "lazy");
    let knownImageBytes = 0;
    let eagerImageBytes = 0;
    let unknownSizeCount = 0;
    const seenOnPage = new Set();

    if (highPriority.length > budget.maxFetchPriorityHighPerPage) {
      add("fail", page, "lcp_fetchpriority",
        `${highPriority.length} 张图带 fetchpriority="high"（预算每页至多 ${budget.maxFetchPriorityHighPerPage} 张 LCP 图）`,
        "只给首屏最大图（hero/文章封面）标 high，其余 lazy。");
    }
    if (eager.length > budget.maxEagerImagesPerPage) {
      add("fail", page, "eager_images",
        `${eager.length} 张图非 lazy 加载（预算每页至多 ${budget.maxEagerImagesPerPage} 张）`,
        "首屏外图片全部 loading=\"lazy\"，避免与 LCP 图抢带宽。");
    }
    for (const img of imgs) {
      const isHigh = (img.fetchpriority || "").toLowerCase() === "high";
      const isLazy = (img.loading || "").toLowerCase() === "lazy";
      if (isHigh && isLazy) {
        add("fail", page, "lcp_lazy_conflict",
          `LCP 图 ${img.src || ""} 同时 lazy 与 fetchpriority="high"`,
          "LCP 图必须 eager + fetchpriority=\"high\"，二选一矛盾会延迟首屏。");
      }
      if (!isHigh && !isLazy && imgs.length > 1) {
        // Covered by eager_images count when >1; single eager img on
        // a page with no LCP marking is a hint gap, not a failure.
      }
      const fileName = assetFileNameOf(img.src);
      if (!fileName) continue;
      const asset = assetByFile.get(fileName);
      if (!asset) {
        add("warn", page, "image_unknown_asset",
          `图片 ${fileName} 不在资产清单中，无法核体积/尺寸`,
          "确认图片已上传且在资产库中；审计无法为未知文件背书。");
        unknownSizeCount += 1;
        continue;
      }
      if (!seenOnPage.has(fileName)) {
        seenOnPage.add(fileName);
        if (asset.size) {
          knownImageBytes += asset.size;
          if (!isLazy) eagerImageBytes += asset.size;
        } else unknownSizeCount += 1;
      }
      const label = isHigh ? "LCP 图" : "图片";
      if (asset.size && isHigh && asset.size > budget.lcpImageWarnBytes) {
        add("warn", page, "lcp_image_size",
          `${label} ${fileName} ${KB(asset.size)}，超过 LCP 建议 ${KB(budget.lcpImageWarnBytes)}`,
          "把首屏图压到约 1600px 宽并转 WebP（质量约 80），通常可降到 200-400KB。");
      } else if (asset.size && asset.size > budget.imageWarnBytes) {
        add("warn", page, "image_size",
          `${label} ${fileName} ${KB(asset.size)} 偏大`,
          "按展示位缩放（卡片约 1000px 宽）并转 WebP。");
      }
      if (asset.size && asset.format && asset.format !== "webp" && asset.format !== "svg"
        && asset.size > budget.nonWebpWarnBytes) {
        add("warn", page, "image_format",
          `${fileName} 是 ${asset.format.toUpperCase()} 且 ${KB(asset.size)}，未用 WebP`,
          "照片类图片转 WebP 通常省 25-35% 体积；透明图/线条图先确认 WebP 效果再换。");
      }
      if (asset.width && asset.width > budget.imageWidthStrongWarnPx) {
        add("warn", page, "image_dimensions",
          `${fileName} 宽 ${asset.width}px，远超展示位（hero/封面约 1600px、卡片约 1000px）`,
          "上传前按展示位缩放原图；大尺寸只增加下载与解码成本。");
      } else if (asset.width && asset.width > budget.imageWidthWarnPx) {
        add("warn", page, "image_dimensions",
          `${fileName} 宽 ${asset.width}px，超过建议上限 ${budget.imageWidthWarnPx}px`,
          "考虑缩放到约 1600px 宽（2x 展示位足够）。");
      }
      if (!asset.width || !asset.height) {
        add("warn", page, "image_dimensions_unknown",
          `${fileName} 宽高未知（存量图片未记录尺寸）`,
          "重新上传该图即可记录宽高，渲染会写入 width/height 防布局偏移。");
      } else if (!img.width || !img.height) {
        add("warn", page, "image_missing_size_attrs",
          `${fileName} 已知宽高 ${asset.width}x${asset.height} 但 <img> 未写 width/height`,
          "渲染应写入 width/height，让浏览器提前占位（与容器 aspect-ratio 并存）。");
      }
    }
    if (knownImageBytes > budget.pageImageTotalWarnBytes) {
      add("warn", page, "page_image_total",
        `本页图片已知总字节 ${KB(knownImageBytes)}（含 lazy）超过建议 ${KB(budget.pageImageTotalWarnBytes)}`,
        "优先压缩大图/转 WebP；lazy 图不挡首屏，但整页流量仍影响移动用户。");
    }
    if (eagerImageBytes > budget.pageEagerImageWarnBytes) {
      add("warn", page, "page_eager_image_total",
        `本页首屏（非 lazy）图片 ${KB(eagerImageBytes)} 超过建议 ${KB(budget.pageEagerImageWarnBytes)}`,
        "首屏只保留一张 LCP 图并压缩到 500KB 内。");
    }
    // Preload must point at the LCP img, exactly once. A preload for
    // a different/absent image wastes bandwidth or double-downloads.
    if (preloads.length > 1) {
      add("fail", page, "lcp_preload", `${preloads.length} 个图片 preload（预算每页至多 1 个）`,
        "只 preload LCP 图一张。");
    }
    for (const preload of preloads) {
      const preloadFile = assetFileNameOf(preload.href);
      const lcpFile = highPriority.length ? assetFileNameOf(highPriority[0].src) : null;
      // Exact relative path, not just basename: "../assets/a.webp"
      // vs "assets/a.webp" resolve differently from a nested page
      // and the wrong one 404s / double-downloads.
      const exactPath = highPriority.length
        && String(preload.href || "").split(/[?#]/)[0]
          === String(highPriority[0].src || "").split(/[?#]/)[0];
      if (!preloadFile || preloadFile !== lcpFile || !exactPath) {
        add("fail", page, "lcp_preload_mismatch",
          `preload 指向 ${preload.href || "(空)"}，与 fetchpriority="high" 的 LCP 图 ${lcpFile || "(无)"} 不一致`,
          "preload 与 LCP <img> 必须是同一文件、同一相对路径，否则重复下载。");
      }
    }
    if (highPriority.length === 1 && preloads.length === 0) {
      add("warn", page, "lcp_preload_missing",
        `LCP 图 ${assetFileNameOf(highPriority[0].src) || highPriority[0].src || ""} 有 fetchpriority="high" 但无 preload`,
        "在 <head> 加 <link rel=\"preload\" as=\"image\" fetchpriority=\"high\"> 让浏览器更早发现首屏图。");
    }

    pageReports.push({
      page, htmlBytes, htmlGzipBytes, cssBytes, cssGzipBytes, jsBytes,
      imageCount: imgs.length,
      eagerImageCount: eager.length,
      fetchPriorityHighCount: highPriority.length,
      preloadCount: preloads.length,
      knownImageBytes, eagerImageBytes, unknownSizeCount,
    });
  }

  // Repeated inline CSS cost: what cross-page navigation re-downloads
  // because the same stylesheet is inlined into every page instead of
  // one cacheable file. Reported, not graded — the fix is a separate
  // publish/cache design (see docs).
  let cssRepeatedGzipBytes = 0;
  for (const entry of cssHashes.values()) {
    cssRepeatedGzipBytes += entry.gzipBytes * Math.max(0, entry.pages - 1);
  }

  const failCount = findings.filter((f) => f.severity === "fail").length;
  const warnCount = findings.filter((f) => f.severity === "warn").length;
  return {
    passed: failCount === 0,
    failCount,
    warnCount,
    findings,
    pages: pageReports,
    totals: {
      pageCount: pageReports.length,
      cssRepeatedGzipBytes,
      uniqueCssCount: cssHashes.size,
      knownImageBytes: pageReports.reduce((sum, p) => sum + p.knownImageBytes, 0),
    },
    budget: { ...budget },
    note: "静态字节/标记审计，不等于真实 LCP：LCP/CLS 仍需移动端 Lighthouse 或真实用户数据测量（PRD QA-004）。",
  };
}
