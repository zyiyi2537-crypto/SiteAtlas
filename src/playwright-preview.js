import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";

import { PolicyError } from "./core.js";
import { findScaffoldText, INQUIRY_FORM_FIELDS } from "./code-generator.js";

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost"]);

// The visual gate (LANFENG pilot review #2, findings 1, 2, 4, 5, 6):
// the structural checks all passed on a candidate that rendered as
// unstyled bare markup with the template's placeholder logo, no site
// navigation, a form with no submit path, and a scaffold sentence
// still on the home page — none of the five structural checks looks
// at what a visitor actually sees. This evaluation runs over the
// rendered-DOM observations inspect() captures and fails when any
// route: lacks the shared layout's header/nav/footer; lacks the
// site wordmark or still shows the template's placeholder branding;
// renders any scaffold/pipeline meta-language (code-generator's
// SCAFFOLD_MARKERS); shows no applied styling (no stylesheet rules,
// transparent body background, heading indistinguishable from body
// text — the bare-markup signature); or renders a form without a
// submit action. It is a pure function over observations so the
// gate's logic is unit-testable without a browser.
export function evaluateVisualChecks(observations = []) {
  const failures = [];
  if (!observations.length) return { passed: false, details: "visual: no observations" };
  for (const item of observations) {
    const at = `${item.route} @ ${item.viewport?.width}x${item.viewport?.height}`;
    const state = item.state || {};
    if (!state.header || !state.nav || !state.footer) failures.push(`${at}: shared layout incomplete (header=${Boolean(state.header)} nav=${Boolean(state.nav)} footer=${Boolean(state.footer)})`);
    if (!state.wordmark) failures.push(`${at}: site wordmark missing from the header`);
    const scaffold = findScaffoldText(`${state.bodyText || ""}\n${(state.chromeImgAlts || []).join("\n")}`);
    if (scaffold.length) failures.push(`${at}: scaffold/template text rendered: ${scaffold.join(" | ")}`);
    const styles = state.styles || {};
    if (!(styles.sheetRules > 0) || styles.bodyBackground === "rgba(0, 0, 0, 0)" || !(styles.headingFontSize > 0) || styles.headingFontSize === styles.bodyFontSize) {
      failures.push(`${at}: page renders without applied styling (sheetRules=${styles.sheetRules ?? 0}, bodyBackground=${styles.bodyBackground || "unknown"})`);
    }
    if ((state.formActions || []).some((action) => !action)) failures.push(`${at}: a form has no submit action`);
    // Field-set consistency (visual-fix leg, review finding 3): the
    // inquiry form is one shared component rendered from the product's
    // decided spec, so every rendered form must carry exactly the
    // spec's field names — a page rendering a variant (the delivered
    // child had four fields on four pages, six on Contact) fails here
    // instead of at independent review. Observations captured before
    // formFields existed carry no data and are not judged on it.
    const decidedFields = INQUIRY_FORM_FIELDS.map((field) => field.name).sort();
    for (const fields of state.formFields || []) {
      const rendered = [...new Set(fields)].sort();
      if (JSON.stringify(rendered) !== JSON.stringify(decidedFields)) failures.push(`${at}: inquiry form fields differ from the decided field set (rendered: ${rendered.join(", ") || "none"}; decided: ${decidedFields.join(", ")})`);
    }
  }
  // Rendered-copy repetition (2026-12-16 quality upgrade): the
  // delivered home repeated its hero sentence inside a card and all
  // five pages read as one page. Long sentences (>= 60 chars) may
  // render once per site; shared chrome/form legal lines are exempt.
  const exempt = [/we use the details you submit/i, /i agree that my details/i, /product photos and specifications are published/i, /send an inquiry and we will reply/i, /tell us which product line/i];
  const seen = new Map();
  const widest = new Map();
  for (const item of observations) {
    if (!widest.has(item.route) || item.viewport.width > widest.get(item.route).viewport.width) widest.set(item.route, item);
  }
  for (const item of widest.values()) {
    const sentences = String(item.state?.bodyText || "").split(/(?<=[.!?])\s+|\n+/).map((part) => part.trim().toLowerCase().replace(/\s+/g, " ")).filter((part) => part.length >= 60 && !exempt.some((rule) => rule.test(part)));
    for (const sentence of sentences) {
      if (seen.has(sentence)) failures.push(`${item.route}: rendered copy repeats verbatim (first on ${seen.get(sentence)}): "${sentence.slice(0, 80)}..."`);
      else seen.set(sentence, item.route);
    }
  }
  return { passed: failures.length === 0, details: failures.length ? `visual: ${failures.slice(0, 6).join("; ")}` : "visual: shared layout, wordmark, applied styling, no scaffold text, form submit actions present, no repeated copy" };
}

export class PlaywrightPreviewAdapter {
  constructor({ previews = {}, executablePath = "/usr/bin/google-chrome", artifactRoot } = {}) {
    if (!artifactRoot || !path.isAbsolute(artifactRoot)) throw new PolicyError("QA artifact directory must be absolute", "CONFIG_REQUIRED");
    this.artifactRoot = path.resolve(artifactRoot);
    this.executablePath = executablePath;
    this.previews = new Map(Object.entries(previews));
    for (const [id, preview] of this.previews) {
      if (!preview || typeof preview.baseUrl !== "string" || typeof preview.candidateHash !== "string" || !preview.candidateHash) throw new PolicyError("QA preview must bind a candidate hash", "CONFIG_REQUIRED");
      const url = new URL(preview.baseUrl);
      if (!id || url.protocol !== "http:" || !LOCAL_HOSTS.has(url.hostname) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new PolicyError("QA previews must be fixed localhost HTTP origins", "POLICY_DENIED");
    }
  }

  async inspect({ qaPreviewId, candidateHash, routes, locales, viewports, testMode }) {
    const preview = this.previews.get(qaPreviewId);
    if (!preview) throw new PolicyError("QA preview ID is not registered", "RESOURCE_NOT_FOUND");
    if (preview.expiresAt && preview.expiresAt <= Date.now()) throw new PolicyError("QA preview session has expired", "RESOURCE_NOT_FOUND");
    if (preview.candidateHash !== candidateHash) throw new PolicyError("QA preview does not match candidate", "STALE_REVISION");
    const baseUrl = preview.baseUrl;
    if (testMode !== "read-only") throw new PolicyError("Browser QA only supports read-only mode", "POLICY_DENIED");
    if (!Array.isArray(routes) || !routes.length || routes.length > 20 || routes.some((route) => typeof route !== "string" || !/^\/[A-Za-z0-9/_-]*$/.test(route) || route.includes(".."))) throw new PolicyError("QA routes are invalid", "INVALID_INPUT");
    if (!Array.isArray(viewports) || !viewports.length || viewports.length > 4 || viewports.some(({ width, height }) => !Number.isInteger(width) || !Number.isInteger(height) || width < 320 || width > 2560 || height < 400 || height > 1600)) throw new PolicyError("QA viewports are invalid", "INVALID_INPUT");
    if (!Array.isArray(locales) || !locales.length || locales.length > 4 || locales.some((locale) => !/^[a-z]{2}(?:-[A-Z]{2})?$/.test(locale))) throw new PolicyError("QA locales are invalid", "INVALID_INPUT");
    const origin = new URL(baseUrl).origin;
    const browser = await chromium.launch({ executablePath: this.executablePath, headless: true });
    const observations = [];
    try {
      await fs.mkdir(this.artifactRoot, { recursive: true });
      for (const route of routes) for (const viewport of viewports) {
        const context = await browser.newContext({ viewport, serviceWorkers: "block", acceptDownloads: false });
        await context.route("**/*", (request) => {
          const url = new URL(request.request().url());
          return url.origin === origin && ["GET", "HEAD"].includes(request.request().method()) ? request.continue() : request.abort();
        });
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        const response = await page.goto(new URL(route, origin).href, { waitUntil: "domcontentloaded", timeout: 15_000 });
        const state = await page.evaluate(() => ({
          title: document.title.trim(),
          lang: document.documentElement.lang,
          overflow: document.documentElement.scrollWidth > window.innerWidth + 2,
          links: [...document.querySelectorAll("a[href]")].map((a) => a.getAttribute("href")),
          forms: [...document.forms].map((form) => ({ controls: [...form.querySelectorAll("input,select,textarea")].filter((el) => el.type !== "hidden").map((el) => ({ labelled: Boolean(el.labels?.length || el.getAttribute("aria-label") || el.getAttribute("aria-labelledby")) })) })),
          description: Boolean(document.querySelector('meta[name="description"]')?.content),
          heading: Boolean(document.querySelector("h1")),
          // Visual-gate observations (see evaluateVisualChecks): the
          // generated shell's chrome, wordmark, applied styling and
          // rendered text, captured from the live DOM.
          header: Boolean(document.querySelector("header")),
          nav: Boolean(document.querySelector("header nav")),
          footer: Boolean(document.querySelector("footer")),
          wordmark: document.querySelector("[data-sitepilot-wordmark]")?.textContent?.trim() || "",
          chromeImgAlts: [...document.querySelectorAll("header img, footer img")].map((img) => img.getAttribute("alt") || img.getAttribute("src") || ""),
          formActions: [...document.forms].map((form) => form.getAttribute("action") || ""),
          formFields: [...document.forms].map((form) => [...form.querySelectorAll("input,select,textarea")].filter((el) => el.type !== "hidden").map((el) => el.getAttribute("name")).filter(Boolean)),
          bodyText: (document.body?.innerText || "").slice(0, 50_000),
          styles: (() => {
            let sheetRules = 0;
            for (const sheet of document.styleSheets) {
              try { sheetRules += sheet.cssRules?.length || 0; } catch { /* cross-origin sheet: not countable, not required */ }
            }
            const body = getComputedStyle(document.body);
            const h1 = document.querySelector("h1");
            const heading = h1 ? getComputedStyle(h1) : null;
            return {
              sheetRules,
              bodyBackground: body.backgroundColor,
              bodyFontSize: Number.parseFloat(body.fontSize) || 0,
              headingFontSize: heading ? Number.parseFloat(heading.fontSize) || 0 : 0,
            };
          })(),
        }));
        const brokenLinks = [];
        const internalLinks = [...new Set(state.links.filter((link) => link && !link.startsWith("#") && !link.startsWith("mailto:") && !link.startsWith("tel:")).map((link) => new URL(link, origin)).filter((url) => url.origin === origin).map((url) => `${url.origin}${url.pathname}${url.search}`))];
        if (internalLinks.length > 30) brokenLinks.push("too many links to check");
        for (const href of internalLinks.slice(0, 30)) {
          try {
            const linked = await context.request.get(href, { maxRedirects: 0, timeout: 5000 });
            if (linked.status() >= 400 || linked.status() >= 300 && linked.status() < 400) brokenLinks.push(`${href}: HTTP ${linked.status()}`);
          } catch { brokenLinks.push(`${href}: request failed`); }
        }
        const name = `${qaPreviewId.replace(/[^A-Za-z0-9_-]/g, "_")}-${route.replace(/[^A-Za-z0-9_-]/g, "_")}-${viewport.width}x${viewport.height}.png`;
        const screenshot = path.join(this.artifactRoot, name);
        await page.screenshot({ path: screenshot, fullPage: true });
        observations.push({ route, viewport, status: response?.status() || 0, finalUrl: page.url(), state, errors, brokenLinks, screenshot });
        await context.close();
      }
    } finally { await browser.close(); }
    const all = (predicate) => observations.every(predicate);
    const checks = {
      links: { passed: all((item) => item.status === 200 && item.finalUrl.startsWith(origin) && !item.brokenLinks.length && item.state.links.every((link) => link?.startsWith("#") || link?.startsWith("/") || link?.startsWith("mailto:") || link?.startsWith("tel:") || (link?.startsWith("http") && new URL(link).origin === origin))), details: "HTTP responses and link targets" },
      locale: { passed: all((item) => locales.some((locale) => item.state.lang === locale)), details: "HTML language" },
      responsive: { passed: all((item) => !item.state.overflow && !item.errors.length), details: "Viewport overflow and page errors" },
      form: { passed: observations.some((item) => item.state.forms.length > 0) && all((item) => item.state.forms.every((form) => form.controls.length > 0 && form.controls.every((control) => control.labelled))), details: "Inquiry form present on conversion pages; controls labelled" },
      seo: { passed: all((item) => item.state.title && item.state.description && item.state.heading), details: "Title, description and H1" },
      visual: evaluateVisualChecks(observations),
    };
    return { checks, observations };
  }

  registerPreview({ id, baseUrl, candidateHash, expiresAt } = {}) {
    if (!id || typeof id !== "string" || id.length > 128 || !candidateHash || typeof candidateHash !== "string" || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      throw new PolicyError("QA preview registration is invalid", "INVALID_INPUT");
    }
    const url = new URL(baseUrl);
    if (url.protocol !== "http:" || !LOCAL_HOSTS.has(url.hostname) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
      throw new PolicyError("QA previews must be fixed localhost HTTP origins", "POLICY_DENIED");
    }
    this.previews.set(id, Object.freeze({ baseUrl: url.href, candidateHash, expiresAt }));
    return id;
  }

  unregisterPreview(id) {
    return this.previews.delete(id);
  }

  hasPreview(id) {
    const preview = this.previews.get(id);
    return Boolean(preview && (!preview.expiresAt || preview.expiresAt > Date.now()));
  }

  matchesPreview(id, candidateHash) {
    const preview = this.previews.get(id);
    return Boolean(preview && preview.candidateHash === candidateHash && (!preview.expiresAt || preview.expiresAt > Date.now()));
  }
}
