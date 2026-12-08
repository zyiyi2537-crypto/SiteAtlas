import crypto from "node:crypto";

import { PolicyError } from "./core.js";

function planHash(plan) {
  return crypto.createHash("sha256").update(JSON.stringify(plan.routes)).digest("hex");
}

function designForPlan(plan, designDraft) {
  if (!designDraft) return null;
  if (typeof designDraft.id !== "string" || typeof designDraft.designHash !== "string" || !Array.isArray(designDraft.pageTree)) {
    throw new PolicyError("Design draft is incomplete", "SCHEMA_REJECTED");
  }
  if (designDraft.pageTree.length !== plan.routes.length) throw new PolicyError("Design draft routes do not match page plan", "STALE_REVISION");
  const pages = designDraft.pageTree.map((page) => {
    const route = plan.routes.find((item) => item.page === page.page && item.route === page.route);
    if (!route || page.components.length !== route.components.length) throw new PolicyError("Design draft routes do not match page plan", "STALE_REVISION");
    const components = page.components.map((component) => {
      const planned = route.components.find((item) => item.registryId === component.registryId);
      if (!planned || planned.name !== component.name || JSON.stringify(planned.source) !== JSON.stringify(component.source)) throw new PolicyError("Design draft components do not match page plan", "STALE_REVISION");
      return { instanceId: component.instanceId, registryId: component.registryId, name: component.name, props: component.props || {} };
    });
    return { page: page.page, route: page.route, components };
  });
  return { id: designDraft.id, designHash: designDraft.designHash, parentId: designDraft.parentId || null, designTokens: designDraft.designTokens || {}, pageTree: pages };
}

function componentName(page) {
  const value = String(page).split(/[^A-Za-z0-9]+/).filter(Boolean).map((part) => part[0].toUpperCase() + part.slice(1)).join("");
  return /^[A-Za-z]/.test(value) ? value : `Page${value}`;
}

// SEO metadata for a generated page shell (LANFENG pilot finding
// F-seo-path): the approved content model is the single source for a
// page's metaTitle/metaDescription, but the generated static shells
// are the QA'd frontend routes and neither they nor the template
// layout carried those fields into the rendered <title> / meta
// description — the Payload CMS path (payload-template.js) consumes
// them only for CMS pages. The product therefore emits a Next.js
// `metadata` export into the shell itself, populated strictly from
// the content model: fields the model does not carry produce no
// export and no invented defaults.
export function pageMetadata(content) {
  if (!content || typeof content !== "object" || Array.isArray(content)) return null;
  const meta = {};
  if (typeof content.metaTitle === "string" && content.metaTitle.trim()) meta.title = content.metaTitle.trim();
  if (typeof content.metaDescription === "string" && content.metaDescription.trim()) meta.description = content.metaDescription.trim();
  return Object.keys(meta).length ? meta : null;
}

export function pageMetadataExport(content) {
  const meta = pageMetadata(content);
  return meta ? `export const metadata = ${JSON.stringify(meta)};` : "";
}

const METADATA_EXPORT_LINE = /^export const metadata = \{[^\n]*\};\n?/m;

// Insert or refresh the product-managed metadata export in a page
// shell source. Idempotent: a previously emitted export (the exact
// canonical single-line form above) is replaced, so re-applying an
// amended content model never duplicates it, and a model that no
// longer carries SEO fields removes the stale export instead of
// leaving metadata the current model does not approve.
export function applyPageMetadata(source, content) {
  const text = String(source).replace(METADATA_EXPORT_LINE, "");
  const line = pageMetadataExport(content);
  if (!line) return text;
  const marker = "export default function";
  const index = text.indexOf(marker);
  if (index >= 0) return `${text.slice(0, index)}${line}\n${text.slice(index)}`;
  return `${line}\n${text}`;
}

function pageSource(route, plan, content) {
  const components = route.components.map((component) => {
    const source = `${component.source.repository}:${component.source.path}@${component.source.commit}`;
    const marker = `data-component="${component.name}" data-source="${source}"`;
    const blocks = {
      Hero: `<section ${marker} aria-labelledby="sitepilot-hero-title"><p data-eyebrow="true">SitePilot draft</p><h1 id="sitepilot-hero-title">A clear starting point for your website</h1><p data-copy="hero">Content will be replaced with approved customer facts.</p><a href="#contact">Talk to our team</a></section>`,
      ProductGrid: `<section ${marker} aria-labelledby="sitepilot-products-title"><h2 id="sitepilot-products-title">Products</h2><div data-grid="products"><article><h3>Product overview</h3><p>Approved product information will appear here.</p></article></div></section>`,
      TechnicalProof: `<section ${marker} aria-labelledby="sitepilot-proof-title"><h2 id="sitepilot-proof-title">Technical proof</h2><ul><li data-proof="pending">Evidence-backed specifications pending review</li></ul></section>`,
      ContactForm: `<section ${marker} id="contact" aria-labelledby="sitepilot-contact-title"><h2 id="sitepilot-contact-title">Contact</h2><form><label htmlFor="sitepilot-email">Email</label><input id="sitepilot-email" name="email" type="email" required autoComplete="email" /><button type="submit">Send inquiry</button></form></section>`,
      FAQ: `<section ${marker} aria-labelledby="sitepilot-faq-title"><h2 id="sitepilot-faq-title">FAQ</h2><details><summary>Frequently asked question</summary><p>Answer requires approved customer content.</p></details></section>`,
      CTA: `<section ${marker} aria-labelledby="sitepilot-cta-title"><h2 id="sitepilot-cta-title">Ready to continue?</h2><a href="#contact">Contact us</a></section>`,
    };
    return blocks[component.name] || `<section ${marker} aria-labelledby="sitepilot-${component.name}-title"><h2 id="sitepilot-${component.name}-title">${component.name}</h2><p data-content-status="pending">Approved content is required.</p></section>`;
  }).join("\n");
  const metadata = pageMetadataExport(content);
  return `// Generated by SitePilot from ${plan.planVersion}; source manifest: ${plan.sourceManifestHash}\n${metadata ? `${metadata}\n` : ""}export default function ${componentName(route.page)}Page() {\n  return (\n    <main data-sitepilot-page="${route.page}">\n${components}\n    </main>\n  );\n}\n`;
}

export async function materializePagePlan({ plan, worktree, grant, expectedSourceManifestHash, sourceResolver, designDraft, contentByPage } = {}) {
  if (!plan || !Array.isArray(plan.routes)) throw new PolicyError("A page plan is required", "INVALID_INPUT");
  if (contentByPage !== undefined && contentByPage !== null && (typeof contentByPage !== "object" || Array.isArray(contentByPage))) throw new PolicyError("Content model must be a page map", "SCHEMA_REJECTED");
  if (!worktree || typeof worktree.applyPatch !== "function") throw new PolicyError("A worktree policy is required", "CONFIG_REQUIRED");
  if (grant?.level !== "L2") throw new PolicyError("Writing generated code requires an L2 grant", "POLICY_DENIED");
  if (plan.writesAllowed !== false) throw new PolicyError("Only reviewed page plans can be materialized", "POLICY_DENIED");
  if (expectedSourceManifestHash && expectedSourceManifestHash !== plan.sourceManifestHash) {
    throw new PolicyError("Page plan source manifest is stale", "STALE_REVISION");
  }
  if (planHash(plan) !== plan.sourceManifestHash) throw new PolicyError("Page plan source manifest is invalid", "STALE_REVISION");
  const design = designForPlan(plan, designDraft);
  const files = Object.fromEntries(plan.routes.map((route) => [route.file, pageSource(route, plan, contentByPage?.[route.page])]));
  const sources = [];
  if (sourceResolver !== undefined && typeof sourceResolver !== "function") throw new PolicyError("Source resolver must be a function", "CONFIG_REQUIRED");
  if (sourceResolver) {
    const unique = new Map(plan.routes.flatMap((route) => route.components).map((component) => [JSON.stringify(component.source), component.source]));
    for (const source of unique.values()) {
      const fetched = await sourceResolver(source);
      if (!fetched || fetched.repository !== source.repository || fetched.commit !== source.commit || fetched.path !== source.path || typeof fetched.content !== "string") {
        throw new PolicyError("Resolved component source does not match the frozen plan", "STALE_REVISION");
      }
      const safeName = `${source.repository}-${source.path}`.replace(/[^A-Za-z0-9_.-]+/g, "_");
      const file = `src/generated/sources/${safeName}`;
      files[file] = fetched.content;
      sources.push({ ...source, file });
    }
  }
  files["src/generated/sitepilot-manifest.json"] = `${JSON.stringify({
    planVersion: plan.planVersion,
    projectId: plan.projectId,
    runId: plan.runId,
    sourceManifestHash: plan.sourceManifestHash,
    routes: plan.routes,
    sources,
    design,
  }, null, 2)}\n`;
  files["SOURCES.md"] = `${sources.length ? sources.map((source) => `- ${source.repository} ${source.commit} ${source.path} (CodeAtlas evidence; review required)`).join("\n") : "- No external component source was materialized."}\n`;
  const result = await worktree.applyPatch(files);
  return Object.freeze({
    files: result.files,
    sourceManifestHash: plan.sourceManifestHash,
    designDraftId: design?.id || null,
    designHash: design?.designHash || null,
    generated: true,
  });
}
