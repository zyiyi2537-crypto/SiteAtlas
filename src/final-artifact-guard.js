// Final-artifact evidence guard (gpt-6.3 P0 2026-12-18).
// Copy-slot citations are not enough: numbers/prices/certs can leak via
// <title>, meta/OG, alt text, JSON-LD, counters or images. This scans
// the exact rendered pages that would be published.

const PRICE_CERT_WORDS = [
  "price", "pricing", "certified", "certification", "certificate", "iso 9001", "ce certified",
  "价格", "报价", "认证", "证书", "资质证书",
];

function decodeEntities(text) {
  return String(text || "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

export function artifactText(html) {
  const src = String(html || "");
  const parts = [];
  // JSON-LD structured data is a factual claim surface.
  for (const m of src.matchAll(/<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) parts.push(m[1]);
  const withoutCode = src
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ");
  // Attribute claim surfaces: title/meta/OG/alt/aria-label.
  for (const m of withoutCode.matchAll(/<title[^>]*>([\s\S]*?)<\/title>/gi)) parts.push(m[1]);
  for (const m of withoutCode.matchAll(/<meta[^>]+content="([^"]*)"/gi)) parts.push(m[1]);
  for (const m of withoutCode.matchAll(/\b(?:alt|aria-label|title)="([^"]*)"/gi)) parts.push(m[1]);
  parts.push(withoutCode.replace(/<[^>]+>/g, " "));
  return decodeEntities(parts.join("\n")).replace(/\s+/g, " ").trim();
}

function numbersIn(text) {
  return new Set((String(text).match(/\d+(?:[.,]\d+)?%?/g) || [])
    .map((n) => n.replace(/%$/, "").replace(/,/g, "")));
}

// Numbers that are page chrome, not factual claims.
const CHROME_NUMBERS = new Set(["404"]);

export function finalArtifactProblems(project, pages) {
  const problems = [];
  const materials = project.materials || {};
  // Internal-only material is never evidence for public claims.
  const publicMaterials = structuredClone(materials);
  delete publicMaterials.internalNotes;
  if (Array.isArray(publicMaterials.products)) {
    publicMaterials.products = publicMaterials.products.filter((p) => p.visibility !== "internal");
  }
  const evidenceText = JSON.stringify({
    name: project.name, materials: publicMaterials,
    assets: (project.assets || []).filter((a) => a.visibility !== "internal")
      .map((a) => ({ alt: a.alt, originalName: "" })),
  }).toLowerCase();
  const evidenceNumbers = numbersIn(evidenceText);
  const allText = Object.values(pages || {}).map(artifactText).join("\n");
  const lower = allText.toLowerCase();

  for (const word of PRICE_CERT_WORDS) {
    if (lower.includes(word) && !evidenceText.includes(word)) {
      problems.push(`最终成品含材料外价格/认证表述「${word}」（含 title/meta/alt/结构化数据）`);
    }
  }
  for (const token of numbersIn(allText)) {
    if (CHROME_NUMBERS.has(token)) continue;
    // Single digits are usually list/step chrome (01/02 steps, page
    // roles); multi-digit / decimal / percent figures are claims.
    if (/^\d$/.test(token)) continue;
    if (!evidenceNumbers.has(token)) {
      problems.push(`最终成品数字 ${token} 无材料证据（含数字卡片/meta/结构化数据）`);
    }
  }
  // Internal material must not leak into the artifact at all.
  const internalTexts = [
    materials.internalNotes,
    ...(materials.products || []).filter((p) => p.visibility === "internal")
      .flatMap((p) => [p.name, p.description]),
  ].filter((t) => typeof t === "string" && t.trim().length >= 4);
  for (const text of internalTexts) {
    if (lower.includes(text.trim().toLowerCase())) {
      problems.push("仅供 AI 理解的内部资料泄漏到最终成品");
      break;
    }
  }
  // Deleted products must not resurrect.
  for (const tomb of project.deletedProducts || []) {
    if (tomb.name && lower.includes(String(tomb.name).toLowerCase())) {
      problems.push(`已删除产品「${tomb.name}」在最终成品中复活`);
    }
  }
  // Images: virtual imagery labeled at display position; external
  // images need recorded license provenance; internal assets banned.
  const assetsByFile = new Map((project.assets || []).map((a) => [a.fileName, a]));
  for (const [page, html] of Object.entries(pages || {})) {
    const src = String(html);
    const virtualImgs = [];
    for (const m of src.matchAll(/<img[^>]+src="([^"]+)"[^>]*>/gi)) {
      const imgSrc = decodeEntities(m[1]);
      if (/^https?:\/\//i.test(imgSrc)) {
        const licensed = (project.assets || []).some((a) =>
          a.provenance?.sourceUrl === imgSrc && a.provenance?.license && a.provenance?.rightsConfirmed);
        if (!licensed) problems.push(`${page}: 外部图片无版权许可来源记录（${imgSrc.slice(0, 80)}）`);
        continue;
      }
      const file = imgSrc.replace(/^.*assets\//, "");
      const asset = assetsByFile.get(file);
      if (asset?.visibility === "internal") problems.push(`${page}: 内部图片被公开使用`);
      if (asset && (asset.kind === "virtual" || asset.provenance?.source === "ai_generated")) virtualImgs.push(file);
      if (asset?.provenance?.source === "public_web"
          && !(asset.provenance.license && asset.provenance.sourceUrl && asset.provenance.rightsConfirmed)) {
        problems.push(`${page}: 网络图片缺许可证/来源/权利确认`);
      }
    }
    const labels = (src.match(/sp-virtual-label/g) || []).length;
    if (labels < virtualImgs.length) {
      problems.push(`${page}: ${virtualImgs.length} 张虚拟产品图只有 ${labels} 处「虚拟产品仅供浏览」标注`);
    }
  }
  return [...new Set(problems)];
}
