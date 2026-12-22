#!/usr/bin/env node
// Calibration fixture generator (burn4/calibration-fixtures).
//
// Regenerates the 20 fictional calibration sites from fixture-spec.json
// + fixtures.json through the real delivery pipeline
// (src/delivery-service.js, chat=null => evidence-verbatim copy, so the
// build is deterministic and reproducible without a model), captures
// the exact evidence the visual gate sees (desktop+mobile full-page
// for all 5 routes + labeled hero first-viewport frames + hero motion
// probe, via visual-review-service captureScreenshots), and writes:
//
//   calibration/visual-review/manifest.json          protocol manifest,
//                                                    humanLabel stays null
//   calibration/visual-review/prescore-requests.json rubric prompts for
//                                                    scripts/calibration-astra.py
//   calibration/visual-review/sites/<id>/*.html      generated pages (gitignored)
//   calibration/visual-review/screenshots/<id>/*.png frames (gitignored)
//
// Screenshots are NOT committed (240 PNGs); the manifest binds labels to
// sha256 hashes and this script regenerates the frames. Full-page
// frames are reduced-motion and byte-stable across regenerations on the
// same Chromium; hero first-viewport frames are motion-enabled, so
// their animation phase (and hash) can differ between captures -- if a
// regenerated hero hash differs from the manifest, the regenerated set
// is a new site for labeling purposes (protocol README), not a relabel.
//
// humanLabel preservation: if manifest.json already carries labels for
// a site whose candidateHash is unchanged, labels are kept. If the
// candidate changed under existing labels, generation fails closed
// unless --force-new-sites is passed (which drops the labels and says
// so) -- silently rebinding labels to different frames is exactly what
// the protocol forbids.
//
//   node scripts/calibration-fixtures.mjs [--site site-01] [--no-capture]
//   node scripts/calibration-fixtures.mjs --finalize-prescores
//
// Chromium: CHROMIUM_BIN env, else a Playwright headless shell under
// ~/.cache/ms-playwright if present, else "chromium" on PATH.
// CALIB_CONCURRENCY (default 3) overlaps screenshot capture.

import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { DELIVERY_PAGES, runDeliveryPipeline } from "../src/delivery-service.js";
import {
  VISUAL_RUBRIC_VERSION,
  parseVisualVerdict,
  visualReviewPrompt,
  visualVerdictPassed,
} from "../src/visual-review.js";
import { captureScreenshots } from "../visual-review-service/server.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CAL = path.join(ROOT, "calibration", "visual-review");
const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");

// Deterministic synthetic product illustration (abstract geometry, no
// text, no fake photo). Rendered with the pipeline's 虚拟产品仅供浏览
// label because the asset kind is "virtual".
function productSvg(seedText, primary) {
  const seed = parseInt(sha256(seedText).slice(0, 8), 16);
  const rand = (n) => {
    const x = Math.sin(seed + n * 7919) * 10000;
    return x - Math.floor(x);
  };
  const hue = Math.floor(rand(1) * 360);
  const shapes = [];
  for (let i = 0; i < 7; i += 1) {
    const cx = Math.floor(80 + rand(i + 2) * 640);
    const cy = Math.floor(60 + rand(i + 20) * 380);
    const r = Math.floor(24 + rand(i + 40) * 90);
    const fill = `hsl(${(hue + i * 28) % 360} 45% ${38 + (i % 4) * 12}%)`;
    shapes.push(i % 2
      ? `<rect x="${cx - r}" y="${cy - r / 2}" width="${r * 2}" height="${r}" rx="14" fill="${fill}" opacity="0.75"/>`
      : `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" opacity="0.75"/>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500">`
    + `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">`
    + `<stop offset="0" stop-color="hsl(${hue} 40% 88%)"/>`
    + `<stop offset="1" stop-color="hsl(${(hue + 60) % 360} 45% 72%)"/></linearGradient></defs>`
    + `<rect width="800" height="500" fill="url(#g)"/>${shapes.join("")}`
    + `<rect x="0" y="452" width="800" height="48" fill="${primary}" opacity="0.85"/></svg>`;
}

// Which products get a (virtual) image, by completeness tier: full
// materials arrive with imagery, partial with some, sparse with none --
// the pending-photo state is part of what the rubric must judge.
function assetPlan(tier, productCount) {
  if (tier === "full") return productCount;
  if (tier === "partial") return Math.min(2, productCount);
  return 0;
}

export function buildProject(spec, site, materials) {
  const palette = spec.presetPalettes[site.preset];
  const products = structuredClone(materials.products || []);
  const withAssets = assetPlan(site.tier, products.length);
  const assets = [];
  const assetData = {};
  products.forEach((product, index) => {
    if (index < withAssets) {
      const fileName = `${site.id}-product-${index + 1}.svg`;
      const svg = productSvg(`${site.id}:${product.name}`, palette.primary);
      assets.push({
        id: `asset_${index + 1}`, fileName,
        alt: product.imageAlt || product.name, kind: "virtual",
      });
      assetData[fileName] = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
      product.assetId = `asset_${index + 1}`;
      product.imageKind = "virtual";
    } else {
      product.assetId = "";
      product.imageKind = "";
    }
  });
  return {
    project: {
      id: `calib_${site.id}`,
      slug: `calib-${site.id}`,
      name: materials.company?.name || site.id,
      language: site.language,
      style: site.preset,
      colors: palette,
      materials: { ...structuredClone(materials), products },
      assets,
    },
    assetData,
  };
}

function routeOf(page) {
  return page === "home" ? "/" : `/${page}`;
}

async function generateSite(spec, site, materials, { capture, chromiumBin }) {
  const { project, assetData } = buildProject(spec, site, materials);
  const { pages, report } = await runDeliveryPipeline({ project, chat: null });
  const candidateHash = sha256(JSON.stringify({
    site: site.id, preset: site.preset, tier: site.tier, materials,
    pages, assets: Object.fromEntries(
      Object.entries(assetData).map(([name, uri]) => [name, sha256(uri)])),
  }));
  const siteDir = path.join(CAL, "sites", site.id);
  await fsp.mkdir(siteDir, { recursive: true });
  for (const page of DELIVERY_PAGES) {
    await fsp.writeFile(path.join(siteDir, `${page}.html`), pages[page]);
  }
  let screenshots = [];
  let motion = [];
  if (capture) {
    const captured = await captureScreenshots(pages, assetData, { chromiumBin });
    motion = captured.motion.map(({ videos, ...entry }) => entry);
    const shotDir = path.join(CAL, "screenshots", site.id);
    await fsp.mkdir(shotDir, { recursive: true });
    for (const shot of captured.shots) {
      const png = Buffer.from(shot.dataUri.split(",")[1], "base64");
      const file = path.join("calibration", "visual-review", "screenshots", site.id,
        `${shot.route === "/" ? "home" : shot.route.slice(1)}-${shot.viewport}-${shot.kind}.png`);
      await fsp.writeFile(path.join(ROOT, file), png);
      screenshots.push({
        route: shot.route, viewport: shot.viewport, kind: shot.kind,
        sha256: sha256(png), bytes: png.length, file,
      });
    }
  }
  return { pages, report, candidateHash, screenshots, motion };
}

async function main(argv) {
  const args = new Set(argv);
  const siteArg = argv.includes("--site") ? argv[argv.indexOf("--site") + 1] : null;
  if (args.has("--finalize-prescores")) return finalizePrescores();

  const spec = JSON.parse(await fsp.readFile(path.join(CAL, "fixture-spec.json"), "utf8"));
  const fixtures = JSON.parse(await fsp.readFile(path.join(CAL, "fixtures.json"), "utf8"));
  const manifestPath = path.join(CAL, "manifest.json");
  const previous = fs.existsSync(manifestPath)
    ? JSON.parse(await fsp.readFile(manifestPath, "utf8")) : null;
  const previousById = new Map((previous?.sites || []).map((s) => [s.id, s]));
  // CHROMIUM_BIN wins; then a Playwright headless shell if installed
  // (the Muse VM's /opt/meta-chromium/chrome refuses headless startup
  // without its WebGL domain policy); then chromium on PATH.
  const playwrightShell = (() => {
    const base = path.join(process.env.HOME || "", ".cache", "ms-playwright");
    try {
      for (const entry of fs.readdirSync(base).sort().reverse()) {
        const candidate = path.join(base, entry,
          "chrome-headless-shell-linux64", "chrome-headless-shell");
        if (fs.existsSync(candidate)) return candidate;
      }
    } catch { /* not installed */ }
    return null;
  })();
  const chromiumBin = process.env.CHROMIUM_BIN || playwrightShell || "chromium";
  const capture = !args.has("--no-capture");
  const sites = spec.sites.filter((s) => !siteArg || s.id === siteArg);
  if (!sites.length) throw new Error(`unknown site ${siteArg}`);

  const manifestSites = new Array(sites.length);
  const prescoreRequests = new Array(sites.length);
  // Capture is mostly settle-waiting; a small pool overlaps it without
  // spawning 20 Chromiums at once. Order is preserved by index.
  const concurrency = Math.max(1, Number(process.env.CALIB_CONCURRENCY) || 3);
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < sites.length) {
      const index = nextIndex;
      nextIndex += 1;
      await processSite(sites[index], index);
    }
  }
  async function processSite(site, index) {
    const fixture = fixtures.sites[site.id];
    if (!fixture) throw new Error(`fixtures.json has no materials for ${site.id}`);
    const { report, candidateHash, screenshots, motion } =
      await generateSite(spec, site, fixture.materials, { capture, chromiumBin });
    const prev = previousById.get(site.id);
    let humanLabel = null;
    if (prev?.humanLabel) {
      if (prev.source?.candidateHash === candidateHash) {
        humanLabel = prev.humanLabel;
      } else if (!args.has("--force-new-sites")) {
        throw new Error(`${site.id}: candidate changed under existing human labels; `
          + "refusing to rebind labels to new frames (pass --force-new-sites to drop them explicitly)");
      } else {
        console.error(`${site.id}: WARNING dropping human labels, candidate changed (--force-new-sites)`);
      }
    }
    manifestSites[index] = {
      id: site.id,
      strata: {
        industry: site.industry,
        // Observed, not aspirational: derived from the motion probe's
        // declared counts. The delivery pipeline's hero is a
        // CSS-animated banner on most presets; the gallery collage
        // declares no hero motion (scroll-driven JS), so it records
        // static. Template heroTypes video/canvas are not realizable
        // from generated candidates today; see FIXTURES.md.
        heroType: (() => {
          const declared = (key) => motion.reduce(
            (sum, m) => sum + (m.declared?.[key] || 0), 0);
          if (!motion.length) return "css-animation";
          if (declared("video")) return "video";
          if (declared("canvas")) return "canvas";
          if (declared("cssAnimations") || declared("dataMotion")) return "css-animation";
          return "static";
        })(),
        expectedBand: site.expectedBand,
      },
      source: {
        kind: "generated-candidate",
        candidateHash,
        preset: site.preset,
        completenessTier: site.tier,
        language: site.language,
        fictional: true,
        pipeline: "src/delivery-service.js runDeliveryPipeline, chat=null (evidence-verbatim copy)",
        templateHeroType: site.templateHeroType,
        pendingCount: report.plan.pending.length,
        repetitionIndex: report.repetition?.index ?? null,
        note: "Fictional company, labeled 虚构校准样本 in its rendered name; materials in fixtures.json. humanLabel must come from two blind raters + adjudication (README.md); astra pre-scores in astra-prescores.json are model-vs-model only and must not be shown to raters or copied into humanLabel.",
      },
      screenshots,
      motion,
      humanLabel,
    };
    if (capture) {
      prescoreRequests[index] = {
        id: site.id,
        prompt: visualReviewPrompt({
          routes: DELIVERY_PAGES.map(routeOf),
          motion,
          shots: screenshots.map(({ route, viewport, kind }) => ({ route, viewport, kind })),
        }),
        shots: screenshots.map(({ route, viewport, kind, sha256: hash, file }) =>
          ({ route, viewport, kind, sha256: hash, file })),
      };
    }
    console.log(`${site.id} ${site.industry}/${site.preset}/${site.tier} `
      + `pending=${report.plan.pending.length} repetition=${report.repetition?.index ?? "n/a"} `
      + `shots=${screenshots.length} (${screenshots.reduce((a, s) => a + s.bytes, 0)} bytes) `
      + `motion=${motion.map((m) => `${m.viewport}:${m.state}(${(m.changedRatio ?? 0).toFixed(5)})`).join(",") || "not captured"}`);
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, sites.length) }, worker));

  if (!siteArg) {
    const manifest = {
      rubricVersion: VISUAL_RUBRIC_VERSION,
      protocol: "calibration/visual-review/README.md",
      generatedAt: new Date().toISOString(),
      note: "20 fictional fixture sites generated via the delivery pipeline (scripts/calibration-fixtures.mjs). Strata are the sampling plan, NOT labels; expectedBand is the selector's prior realized by materials completeness and must not be shown to raters. humanLabel stays null until two blind raters + adjudication complete. Screenshots are gitignored; hashes bind labels to frames, regenerate with the script. Hero-type composition gap: all generated heroes are css-animation (see FIXTURES.md), so the protocol's per-hero-type minimum is not yet met by this set alone.",
      sites: manifestSites,
    };
    await fsp.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    if (capture) {
      await fsp.writeFile(path.join(CAL, "prescore-requests.json"), `${JSON.stringify({
        rubricVersion: VISUAL_RUBRIC_VERSION,
        note: "Exact gate rubric prompts + labeled frames for scripts/calibration-astra.py prescore. Model pre-scores only; never human labels.",
        sites: prescoreRequests,
      }, null, 2)}\n`);
    }
    console.log(`manifest.json written: ${manifestSites.length} sites, `
      + `${manifestSites.reduce((a, s) => a + s.screenshots.length, 0)} screenshots, `
      + `humanLabel null on ${manifestSites.filter((s) => s.humanLabel === null).length}`);
  } else {
    console.log("single-site run: manifest.json not rewritten");
  }
  return 0;
}

// Turn raw astra replies into astra-prescores.json using the gate's own
// parser/thresholds. Unparsable replies are recorded as errors with no
// invented scores. The output is explicitly model-vs-model only and is
// deliberately NOT results.json (the calibration harness input).
async function finalizePrescores() {
  const manifest = JSON.parse(await fsp.readFile(path.join(CAL, "manifest.json"), "utf8"));
  const raw = JSON.parse(await fsp.readFile(path.join(CAL, "astra-prescores.raw.json"), "utf8"));
  const routes = DELIVERY_PAGES.map(routeOf);
  const sites = [];
  for (const site of manifest.sites) {
    const entry = raw.sites[site.id];
    if (!entry) {
      sites.push({ id: site.id, error: "no astra pre-score recorded" });
      continue;
    }
    const verdict = parseVisualVerdict(entry.reply, { routes });
    if (!verdict) {
      sites.push({ id: site.id, error: "unparsable verdict (fail closed, no scores invented)",
        scoredAt: entry.scoredAt, screenshotHashes: entry.screenshotHashes });
      continue;
    }
    const motionPass = (site.motion || []).length === 2
      && site.motion.every((m) => m.pass === true);
    sites.push({
      id: site.id,
      scores: verdict.scores,
      overall: verdict.overall,
      deliverable: verdict.deliverable,
      findings: verdict.findings,
      rubricPassed: visualVerdictPassed(verdict),
      passed: visualVerdictPassed(verdict) && motionPass,
      motion: site.motion,
      screenshotHashes: entry.screenshotHashes,
      hashesMatchManifest: JSON.stringify([...entry.screenshotHashes].sort())
        === JSON.stringify(site.screenshots.map((s) => s.sha256).sort()),
      scoredAt: entry.scoredAt,
    });
  }
  const out = {
    rubricVersion: VISUAL_RUBRIC_VERSION,
    model: raw.model,
    generatedAt: new Date().toISOString(),
    modelVsModelOnly: true,
    notForCalibration: "These are gpt-6.3-astra pre-scores of the fixture screenshots, recorded so a future human labeling round can compare model-vs-model agreement and so threshold behavior can be eyeballed before raters are recruited. They are NOT human labels, NOT gate results.json, and must not be shown to raters, copied into humanLabel, or quoted as calibration evidence. The rubric remains uncalibrated until the README protocol runs on blind human labels.",
    sites,
  };
  await fsp.writeFile(path.join(CAL, "astra-prescores.json"), `${JSON.stringify(out, null, 2)}\n`);
  const scored = sites.filter((s) => s.scores);
  console.log(`astra-prescores.json: ${scored.length}/${sites.length} scored, `
    + `${scored.filter((s) => s.passed).length} passed gate thresholds+motion`);
  for (const s of sites) {
    console.log(s.scores
      ? `${s.id} overall=${s.overall} deliverable=${s.deliverable} passed=${s.passed} findings=${s.findings.length}`
      : `${s.id} ERROR ${s.error}`);
  }
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = await main(process.argv.slice(2));
}
