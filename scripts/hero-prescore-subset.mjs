#!/usr/bin/env node
// Burn5 hero subset re-calibration (model-vs-model only).
//
// Regenerates a representative subset of the burn4 calibration
// fixtures through the current delivery pipeline (same materials,
// presets, tiers, synthetic virtual imagery; chat=null), captures the
// exact gate evidence (12 frames/site + hero motion probe), and
// writes prescore requests for scripts/hero-astra.py. The burn4
// manifest/prescores are NOT touched: these are new candidates, and
// the comparison in burn5-hero/comparison.json is model-vs-model
// (same model, same rubric prompt shape), never human calibration.
//
//   node scripts/hero-prescore-subset.mjs            generate+capture
//   node scripts/hero-prescore-subset.mjs --finalize parse raw replies
//                                                    + write comparison
//
// Subset: worst heroes + one unchanged control (gallery, whose hero
// this branch does not modify) to expose model scoring variance.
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
import { buildProject } from "./calibration-fixtures.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CAL = path.join(ROOT, "calibration", "visual-review");
const OUT = path.join(CAL, "burn5-hero");
export const SUBSET = [
  "site-01", // modern/full, hero 5, empty gradient
  "site-04", // frost/sparse, hero 4, dark-on-dark
  "site-06", // vista/full, hero 3, CTA at edge
  "site-08", // minimal/sparse, hero 5, no media/value prop
  "site-10", // catalog/full, hero 2, mobile 3
  "site-11", // clay/sparse, hero 3, dark-on-dark
  "site-13", // gallery/full, hero 7, CONTROL (hero untouched)
  "site-18", // vista/partial, hero 3, mobile 6
];
const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");
const routeOf = (page) => (page === "home" ? "/" : `/${page}`);

function chromiumBin() {
  if (process.env.CHROMIUM_BIN) return process.env.CHROMIUM_BIN;
  const base = path.join(process.env.HOME || "", ".cache", "ms-playwright");
  try {
    for (const entry of fs.readdirSync(base).sort().reverse()) {
      const candidate = path.join(base, entry,
        "chrome-headless-shell-linux64", "chrome-headless-shell");
      if (fs.existsSync(candidate)) return candidate;
    }
  } catch { /* not installed */ }
  return "chromium";
}

async function generate() {
  const spec = JSON.parse(await fsp.readFile(path.join(CAL, "fixture-spec.json"), "utf8"));
  const fixtures = JSON.parse(await fsp.readFile(path.join(CAL, "fixtures.json"), "utf8"));
  await fsp.mkdir(OUT, { recursive: true });
  const requests = [];
  const sitesMeta = [];
  for (const id of SUBSET) {
    const site = spec.sites.find((s) => s.id === id);
    const { project, assetData } = buildProject(spec, site, fixtures.sites[id].materials);
    const { pages, report } = await runDeliveryPipeline({ project, chat: null });
    const siteDir = path.join(OUT, "sites", id);
    await fsp.mkdir(siteDir, { recursive: true });
    for (const page of DELIVERY_PAGES) {
      await fsp.writeFile(path.join(siteDir, `${page}.html`), pages[page]);
    }
    const captured = await captureScreenshots(pages, assetData, { chromiumBin: chromiumBin() });
    const motion = captured.motion.map(({ videos, ...entry }) => entry);
    const shots = [];
    for (const shot of captured.shots) {
      const png = Buffer.from(shot.dataUri.split(",")[1], "base64");
      const file = path.join("calibration", "visual-review", "burn5-hero",
        "screenshots", id,
        `${shot.route === "/" ? "home" : shot.route.slice(1)}-${shot.viewport}-${shot.kind}.png`);
      await fsp.mkdir(path.dirname(path.join(ROOT, file)), { recursive: true });
      await fsp.writeFile(path.join(ROOT, file), png);
      shots.push({
        route: shot.route, viewport: shot.viewport, kind: shot.kind,
        sha256: sha256(png), bytes: png.length, file,
      });
    }
    requests.push({
      id,
      prompt: visualReviewPrompt({
        routes: DELIVERY_PAGES.map(routeOf), motion,
        shots: shots.map(({ route, viewport, kind }) => ({ route, viewport, kind })),
      }),
      shots,
    });
    sitesMeta.push({
      id, preset: site.preset, tier: site.tier, language: site.language,
      candidateHash: sha256(JSON.stringify({ id, pages })),
      pendingCount: report.plan.pending.length,
      repetitionIndex: report.repetition?.index ?? null,
      motion,
    });
    console.log(`${id} ${site.preset}/${site.tier} shots=${shots.length} `
      + `motion=${motion.map((m) => `${m.viewport}:${m.state}(${(m.changedRatio ?? 0).toFixed(5)})`).join(",")}`);
  }
  await fsp.writeFile(path.join(OUT, "prescore-requests.json"), `${JSON.stringify({
    rubricVersion: VISUAL_RUBRIC_VERSION,
    note: "Burn5 hero subset: exact gate rubric prompts + labeled frames for scripts/hero-astra.py prescore. Model-vs-model only; never human labels. Burn4 manifest/prescores untouched.",
    sites: requests,
  }, null, 2)}\n`);
  await fsp.writeFile(path.join(OUT, "subset.json"), `${JSON.stringify({
    generatedAt: new Date().toISOString(),
    pipeline: "src/delivery-service.js runDeliveryPipeline, chat=null (evidence-verbatim copy)",
    subset: SUBSET,
    note: "site-13 gallery is the unchanged-hero control for model scoring variance.",
    sites: sitesMeta,
  }, null, 2)}\n`);
  console.log(`subset written: ${requests.length} sites`);
}

async function finalize() {
  const subset = JSON.parse(await fsp.readFile(path.join(OUT, "subset.json"), "utf8"));
  const raw = JSON.parse(await fsp.readFile(path.join(OUT, "prescores.raw.json"), "utf8"));
  const before = JSON.parse(await fsp.readFile(path.join(CAL, "astra-prescores.json"), "utf8"));
  const beforeById = new Map(before.sites.map((s) => [s.id, s]));
  const routes = DELIVERY_PAGES.map(routeOf);
  const sites = [];
  for (const meta of subset.sites) {
    const entry = raw.sites[meta.id];
    const verdict = entry ? parseVisualVerdict(entry.reply, { routes }) : null;
    const motionPass = meta.motion.length === 2 && meta.motion.every((m) => m.pass === true);
    const prev = beforeById.get(meta.id);
    sites.push({
      id: meta.id, preset: meta.preset, tier: meta.tier,
      control: meta.id === "site-13",
      before: prev ? {
        scores: prev.scores, overall: prev.overall, deliverable: prev.deliverable,
        motion: prev.motion.map((m) => ({ viewport: m.viewport, state: m.state, changedRatio: m.changedRatio ?? null })),
      } : null,
      after: verdict ? {
        scores: verdict.scores, overall: verdict.overall,
        deliverable: verdict.deliverable, findings: verdict.findings,
        rubricPassed: visualVerdictPassed(verdict),
        motionPass, passed: visualVerdictPassed(verdict) && motionPass,
      } : { error: entry ? "unparsable verdict (fail closed)" : "no prescore recorded", motionPass },
      motion: meta.motion,
      scoredAt: entry?.scoredAt || null,
      screenshotHashes: entry?.screenshotHashes || [],
    });
  }
  const scored = sites.filter((s) => s.after.scores && s.before);
  const mean = (list, pick) => (list.length
    ? Math.round((list.reduce((a, s) => a + pick(s), 0) / list.length) * 100) / 100 : null);
  const dims = ["trust", "hero", "hierarchy", "whitespace", "repetition", "placeholder", "mobile", "form"];
  const comparison = {
    rubricVersion: VISUAL_RUBRIC_VERSION,
    model: "gpt-6.3-astra",
    generatedAt: new Date().toISOString(),
    modelVsModelOnly: true,
    notForCalibration: "Burn5 subset pre-scores vs burn4 pre-scores, same model/rubric/materials, hero pipeline changed. NOT human labels, NOT calibration evidence; trust remains contaminated by fictional markers (see FIXTURES.md). site-13 gallery hero untouched = scoring-variance control.",
    subset: SUBSET,
    means: {
      before: Object.fromEntries([...dims.map((d) => [d, mean(scored, (s) => s.before.scores[d])]),
        ["overall", mean(scored, (s) => s.before.overall)]]),
      after: Object.fromEntries([...dims.map((d) => [d, mean(scored, (s) => s.after.scores[d])]),
        ["overall", mean(scored, (s) => s.after.overall)]]),
      heroExcludingControl: {
        before: mean(scored.filter((s) => !s.control), (s) => s.before.scores.hero),
        after: mean(scored.filter((s) => !s.control), (s) => s.after.scores.hero),
      },
    },
    motion: {
      before: `${sites.flatMap((s) => s.before?.motion || []).filter((m) => m.state === "static").length}`
        + `/${sites.flatMap((s) => s.before?.motion || []).length} static`,
      after: `${sites.flatMap((s) => s.motion).filter((m) => m.state === "static").length}`
        + `/${sites.flatMap((s) => s.motion).length} static`,
    },
    sites,
  };
  await fsp.writeFile(path.join(OUT, "comparison.json"), `${JSON.stringify(comparison, null, 2)}\n`);
  for (const s of sites) {
    console.log(`${s.id} ${s.preset}/${s.tier}${s.control ? " CONTROL" : ""} `
      + `hero ${s.before?.scores.hero} -> ${s.after.scores?.hero ?? "ERR"} `
      + `overall ${s.before?.overall} -> ${s.after.overall ?? "ERR"} `
      + `motion ${s.motion.map((m) => `${m.viewport}:${m.state}`).join(",")}`);
  }
  console.log(`means hero ${comparison.means.before.hero} -> ${comparison.means.after.hero}`
    + ` (excl control ${comparison.means.heroExcludingControl.before} -> ${comparison.means.heroExcludingControl.after})`
    + ` motion static ${comparison.motion.before} -> ${comparison.motion.after}`);
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const run = process.argv.includes("--finalize") ? finalize : generate;
  run().catch((error) => { console.error(error); process.exit(1); });
}
