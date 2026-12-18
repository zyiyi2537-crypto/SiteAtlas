import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { loadComponentLibrary } from "../src/component-library.js";
import {
  SCHEMATIC_NOTICE,
  checkPreviews,
  generatePreviews,
  renderPreviewHtml,
} from "../ci/component-previews.mjs";

test("preview HTML is a labelled schematic with C-1 metadata and escaped content", () => {
  const library = loadComponentLibrary();
  const entry = library.entries.find((e) => e.id === "hyperui--hero");
  const html = renderPreviewHtml(entry, library.taxonomy);
  assert.ok(html.includes(SCHEMATIC_NOTICE));
  assert.ok(html.includes("虚拟产品仅供浏览"));
  assert.ok(html.includes(entry.source.commit));
  assert.ok(html.includes("heading"));
  assert.ok(!html.includes("<script"));
  // Deterministic: same entry, same bytes (hash-stable manifest).
  assert.equal(html, renderPreviewHtml(entry, library.taxonomy));

  const hostile = { ...entry, purpose: '<img src=x onerror="alert(1)">' };
  assert.ok(!renderPreviewHtml(hostile, library.taxonomy).includes("<img src=x"));
});

test("generatePreviews without Chromium marks screenshots pending honestly, check verifies hashes", async (t) => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "component-previews-"));
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));

  const manifest = await generatePreviews({
    outDir,
    only: ["hyperui--hero", "ducksss--faq-grid"],
    chromiumBin: null,
  });
  assert.deepEqual(manifest.summary, { total: 2, captured: 0, pending: 2 });
  assert.equal(manifest.chromium, null);
  for (const entry of manifest.entries) {
    assert.equal(entry.screenshotStatus, "pending");
    assert.equal(entry.screenshot, null);
    assert.ok(entry.screenshotPendingReason.length > 0);
    assert.equal(entry.schematic, true);
    assert.ok(fs.existsSync(path.join(outDir, entry.previewHtml)));
  }
  assert.deepEqual(await checkPreviews(outDir), []);
  const problems = await checkPreviews(outDir, { requireScreenshots: true });
  assert.equal(problems.length, 2);

  // Tampering with a preview is caught by the hash check.
  fs.appendFileSync(path.join(outDir, "hyperui--hero.html"), "<!-- tampered -->");
  assert.ok((await checkPreviews(outDir)).some((p) => p.includes("hyperui--hero")));
});

test("generatePreviews rejects unknown component ids", async (t) => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "component-previews-"));
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));
  await assert.rejects(
    () => generatePreviews({ outDir, only: ["nope--missing"], screenshots: false }),
    /Unknown component id/,
  );
});
