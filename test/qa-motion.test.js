import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import test from "node:test";

import { PlaywrightPreviewAdapter } from "../src/playwright-preview.js";

// Real-Chrome integration for the QA hero-motion producer. Skips when
// no Chrome is available (QA_CHROME_BIN overrides the default path,
// e.g. a Playwright headless-shell build).
const CHROME = process.env.QA_CHROME_BIN || "/usr/bin/google-chrome";

function page(hero) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Probe Co</title>
<meta name="description" content="probe"><style>body{margin:0;font-family:sans-serif}
header,footer{background:#123;color:#fff;padding:12px}.hero{height:70vh;padding:40px;background:#e8f0e8}
@keyframes slide{from{transform:translateX(0)}to{transform:translateX(220px)}}
.mover{width:180px;height:180px;background:#14532d;animation:slide 0.9s ease-in-out infinite alternate}
</style></head><body><header><span data-sitepilot-wordmark>Probe Co</span><nav><a href="/">Home</a></nav></header>
<section class="hero"><h1>Probe supplier</h1>${hero}</section>
<form action="/inquiry"><label>Name<input name="name"></label><button>Send</button></form>
<footer>Probe Co</footer></body></html>`;
}

const PAGES = {
  static: page("<p>Static hero, real facts.</p>"),
  animated: page('<div class="mover" data-motion></div>'),
  // Declared canvas painted once: motion claimed, frames identical.
  frozenCanvas: page(`<canvas width="600" height="300"></canvas>
<script>const c=document.querySelector('canvas').getContext('2d');
const g=c.createLinearGradient(0,0,600,300);g.addColorStop(0,'#14532d');g.addColorStop(1,'#d9a441');
c.fillStyle=g;c.fillRect(0,0,600,300);</script>`),
  // Declared canvas never painted: blank hero.
  blankCanvas: page('<canvas width="600" height="300"></canvas>'),
};

async function inspectSite(t, html, viewports = [{ width: 390, height: 844 }]) {
  try { await fsp.access(CHROME); } catch { t.skip(`Chrome unavailable at ${CHROME}`); return null; }
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(html);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const root = await fsp.mkdtemp("/tmp/sitepilot-qa-motion-");
  try {
    const qa = new PlaywrightPreviewAdapter({
      previews: { local: { baseUrl: `http://127.0.0.1:${server.address().port}/`, candidateHash: "cand-1" } },
      artifactRoot: root,
      executablePath: CHROME,
      motionFrameGapMs: 700,
    });
    return await qa.inspect({
      qaPreviewId: "local", candidateHash: "cand-1",
      routes: ["/"], locales: ["en"], viewports, testMode: "read-only",
    });
  } finally {
    server.close();
    await fsp.rm(root, { recursive: true, force: true });
  }
}

test("QA inspect produces desktop+mobile motion evidence for a static hero (mobile-only viewports)", async (t) => {
  const result = await inspectSite(t, PAGES.static);
  if (!result) return;
  assert.deepEqual(result.motion.map((m) => m.viewport), ["desktop", "mobile"],
    "desktop evidence produced even though structural QA asked only for mobile");
  assert.ok(result.motion.every((m) => m.state === "not_applicable" && m.pass === true));
  assert.equal(result.heroShots.length, 2);
  assert.ok(result.heroShots.every((s) => s.kind === "hero-first-viewport"));
});

test("QA motion probe: animated hero moves, frozen/blank declared canvas fails closed", async (t) => {
  const animated = await inspectSite(t, PAGES.animated);
  if (!animated) return;
  assert.ok(animated.motion.every((m) => m.state === "moving" && m.pass === true),
    `animated hero: ${JSON.stringify(animated.motion.map((m) => [m.viewport, m.state, m.changedRatio]))}`);

  const frozen = await inspectSite(t, PAGES.frozenCanvas);
  assert.ok(frozen.motion.every((m) => m.pass === false && m.state === "static"),
    `frozen canvas: ${JSON.stringify(frozen.motion.map((m) => [m.viewport, m.state]))}`);

  const blank = await inspectSite(t, PAGES.blankCanvas);
  assert.ok(blank.motion.every((m) => m.pass === false),
    `blank canvas: ${JSON.stringify(blank.motion.map((m) => [m.viewport, m.state]))}`);
});

test("QA motion probe probes home hero even when caller routes omit it", async (t) => {
  try { await fsp.access(CHROME); } catch { t.skip(`Chrome unavailable at ${CHROME}`); return; }
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(PAGES.static);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const root = await fsp.mkdtemp("/tmp/sitepilot-qa-motion-");
  try {
    const qa = new PlaywrightPreviewAdapter({
      previews: { local: { baseUrl: `http://127.0.0.1:${server.address().port}/`, candidateHash: "cand-1" } },
      artifactRoot: root, executablePath: CHROME, motionFrameGapMs: 100,
    });
    const result = await qa.inspect({
      qaPreviewId: "local", candidateHash: "cand-1",
      routes: ["/about"], locales: ["en"],
      viewports: [{ width: 1280, height: 800 }, { width: 390, height: 844 }],
      testMode: "read-only",
    });
    assert.equal(result.motion.length, 2);
    assert.ok(result.motion.every((m) => m.state === "not_applicable" && m.pass === true && m.route === "/"),
      "home hero probed despite routes=[/about]");
    assert.equal(result.heroShots.length, 2);
    assert.ok(result.heroShots.every((shot) => /^[a-f0-9]{64}$/.test(shot.sha256)));
    assert.ok(fs.existsSync(root));
  } finally {
    server.close();
    await fsp.rm(root, { recursive: true, force: true });
  }
});
