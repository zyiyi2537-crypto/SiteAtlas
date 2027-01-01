#!/usr/bin/env node
// Re-render the 13 style-preset preview images from the CURRENT
// generator (themeCss OKLCH scale, preset variants, press feedback),
// so the gallery customers pick from matches the site they get.
// Sample enterprise materials only — fictional, labeled as such in UI.
//
// Usage: node scripts/render-style-previews.mjs [--only clay,tech]
//        [--out web/public/style-previews]
// Preset values/colors/preview paths are read from
// web/lib/style-presets.ts (gallery source of truth; server colors in
// console/server.mjs STYLE_PRESETS must match — guarded by
// test/style-gallery-ui.test.js).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { runDeliveryPipeline } from "../src/delivery-service.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const OUT_DIR = path.resolve(repoRoot, opt("out", "web/public/style-previews"));
const ONLY = opt("only", "").split(",").map((s) => s.trim()).filter(Boolean);

function readPresets() {
  const src = fs.readFileSync(path.join(repoRoot, "web/lib/style-presets.ts"), "utf8");
  const presets = [];
  const re = /value: "([^"]+)"[\s\S]*?colors: \{\s*primary: "([^"]+)",\s*surface: "([^"]+)",\s*text: "([^"]+)",?\s*\}[\s\S]*?preview: "(\/style-previews\/[^"]+)"/g;
  for (const m of src.matchAll(re)) {
    presets.push({
      value: m[1],
      colors: { primary: m[2], surface: m[3], text: m[4] },
      preview: m[5],
    });
  }
  if (presets.length !== 13) throw new Error(`expected 13 presets, parsed ${presets.length}`);
  return presets;
}

function sampleProject(preset) {
  return {
    id: `project_preview_${preset.value}`,
    slug: "sample-manufacturing",
    name: "苏州示例制造有限公司",
    language: "zh",
    style: preset.value,
    colors: preset.colors,
    materials: {
      company: {
        name: "苏州示例制造有限公司",
        intro: "苏州示例制造有限公司专注精密零部件与整机设备的研发制造，服务华东地区的设备厂商与经销商，提供小批量定制与稳定交付。",
        contactEmail: "sales@sample.example",
        phone: "0512-5555-0100",
        address: "苏州市工业园区示例路 12 号",
      },
      history: { intro: "逐步建成精密加工与整机装配两条产线，服务华东地区设备厂商。", founded: "", milestones: [], team: [] },
      factory: { intro: "自有加工车间，配备数控加工中心与三坐标检测，出厂前逐批检验。", location: "苏州", processes: ["数控加工", "整机装配"], equipment: ["加工中心", "三坐标检测"], qualityChecks: ["出厂逐批检验"], certifications: [] },
      brand: { logoText: "示例制造", primaryColor: "" },
      products: [
        { name: "精密传动件 A 型", description: "用于设备传动机构的精密加工件，带定位安装面。", specs: [{ label: "材质", value: "铝合金" }], imageAlt: "", assetId: "" },
        { name: "输送导向件 B 型", description: "用于输送线导向的铸造件，耐磨表面处理。", specs: [], imageAlt: "", assetId: "" },
        { name: "整机设备 C 型", description: "面向中小产线的整机设备，支持按工况配置。", specs: [], imageAlt: "", assetId: "" },
      ],
      audience: "设备厂商与经销商，需要小批量精密零部件与整机设备。",
      sellingPoints: ["小批量定制", "出厂逐批检验", "华东地区稳定交付"],
      forbiddenContent: "",
    },
    assets: [],
  };
}

function findChromium() {
  const candidates = [
    process.env.CHROMIUM_BIN,
    "chromium", "chromium-browser", "google-chrome", "google-chrome-stable",
  ].filter(Boolean);
  const cacheRoot = path.join(os.homedir(), ".cache", "ms-playwright");
  try {
    for (const name of fs.readdirSync(cacheRoot).filter((n) => n.startsWith("chromium")).sort().reverse()) {
      for (const rel of [
        "chrome-headless-shell-linux64/chrome-headless-shell",
        "chrome-linux/chrome",
        "chrome-linux64/chrome",
      ]) {
        const p = path.join(cacheRoot, name, rel);
        if (fs.existsSync(p)) candidates.push(p);
      }
    }
  } catch { /* no playwright cache */ }
  return candidates;
}

function screenshot(bin, htmlPath, pngPath) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, [
      "--headless", "--disable-gpu", "--no-sandbox", "--hide-scrollbars",
      "--window-size=1280,960", "--force-device-scale-factor=0.5",
      "--virtual-time-budget=4000",
      `--screenshot=${pngPath}`,
      `file://${htmlPath}`,
    ], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (d) => { err += d; });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0 && fs.existsSync(pngPath) && fs.statSync(pngPath).size > 5000) resolve();
      else reject(new Error(`${bin} exit ${code}: ${err.slice(-400)}`));
    });
  });
}

// Faithful evidence-echo "model": fills copy slots (heroLede etc.) the
// way a real generation would, citing only sample-material evidence —
// previews must show the filled site customers get, not empty slots.
function echoChat() {
  const chat = async (prompt) => {
    if (prompt.startsWith("TASK: REVIEW")) return JSON.stringify({ findings: [] });
    const evidence = JSON.parse(prompt.match(/Evidence:\n(\[[\s\S]*?\])\nSlots:/)[1]);
    const byId = new Map(evidence.map((r) => [r.id, r]));
    const slots = {};
    for (const line of prompt.split("\n")) {
      const match = line.match(/^- (\w+): max (\d+) characters; allowed evidence ids: (.+)$/);
      if (!match) continue;
      const ids = match[3].split(", ");
      const max = Number(match[2]);
      slots[match[1]] = { text: byId.get(ids[0]).text.slice(0, Math.min(max, 90)), evidenceIds: [ids[0]] };
    }
    if (slots.heroLede) slots.heroLede.text = slots.heroLede.text.slice(0, 30);
    return JSON.stringify({ slots });
  };
  chat.model = "preview-evidence-echo";
  return chat;
}

const presets = readPresets().filter((p) => !ONLY.length || ONLY.includes(p.value));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "style-previews-"));
fs.mkdirSync(OUT_DIR, { recursive: true });
let bin = null;
for (const preset of presets) {
  const { pages } = await runDeliveryPipeline({ project: sampleProject(preset), chat: echoChat() });
  const htmlPath = path.join(tmp, `${preset.value}.html`);
  fs.writeFileSync(htmlPath, pages.home);
  const pngPath = path.join(OUT_DIR, path.basename(preset.preview));
  const bins = bin ? [bin] : findChromium();
  let lastErr = null;
  for (const candidate of bins) {
    try { await screenshot(candidate, htmlPath, pngPath); bin = candidate; lastErr = null; break; }
    catch (e) { lastErr = e; }
  }
  if (lastErr) throw lastErr;
  console.log(`${preset.value} -> ${path.relative(repoRoot, pngPath)} (${fs.statSync(pngPath).size}B)`);
}
console.log(`done: ${presets.length} previews, chromium=${bin}`);
