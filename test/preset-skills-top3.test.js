import assert from "node:assert/strict";
import test from "node:test";

import { derivePalette, contrastRatio, parseHex } from "../src/color-scale.js";
import { themeCss } from "../src/code-generator.js";

// The 13 style presets (console/server.mjs STYLE_PRESETS).
const PRESETS = {
  modern: ["#2457a7", "#f4f7fb", "#172b4d"],
  minimal: ["#087e75", "#f5f8f6", "#18332f"],
  industrial: ["#b84d16", "#f5f1eb", "#2e2924"],
  classic: ["#1f3a5f", "#f6f4ef", "#23272e"],
  retail: ["#a92748", "#fff5f1", "#3b2025"],
  tech: ["#57c7b5", "#15212b", "#f3f7fa"],
  corporate: ["#0b4f8a", "#f4f7fa", "#14212e"],
  clay: ["#91452e", "#fbf6ee", "#30261f"],
  catalog: ["#171717", "#ffffff", "#202020"],
  nameplate: ["#2b3025", "#ffeea6", "#20231d"],
  frost: ["#5845a8", "#f0ecff", "#252239"],
  vista: ["#40543e", "#f5f6f2", "#242b25"],
  gallery: ["#705a48", "#f5f2ec", "#252420"],
};

test("contrast gate passes for every preset's derived text pairs", () => {
  for (const [name, [primary, surface, text]] of Object.entries(PRESETS)) {
    const { report } = derivePalette({ primary, surface, text });
    for (const row of report) {
      assert.ok(row.pass, `${name} ${row.pair} ratio ${row.ratio} < ${row.min}`);
    }
  }
});

test("gate fixes a failing pair by stepping the derived color only", () => {
  // Light teal primary: white label fails on it, so the button
  // background (primary-strong) must darken while primary is fixed.
  const { vars, report } = derivePalette({ primary: "#57c7b5", surface: "#ffffff", text: "#15212b" });
  const row = report.find((r) => r.pair.startsWith("on-primary"));
  assert.ok(row.pass && row.adjusted);
  assert.notEqual(vars["--sp-primary-strong"], "#57c7b5");
  assert.ok(contrastRatio(parseHex(vars["--sp-on-primary"]), parseHex(vars["--sp-primary-strong"])) >= 4.5);
});

test("themeCss bakes the scale in and drops root color-mix guesses", () => {
  const css = themeCss({ color: { primary: "#a92748", surface: "#fff5f1", text: "#3b2025" } }, "retail");
  assert.match(css, /--sp-pine: #[0-9a-f]{6};/);
  assert.match(css, /--sp-muted: #[0-9a-f]{6};/);
  assert.doesNotMatch(css, /--sp-(pine|muted|line|cream-2|card): color-mix/);
  assert.match(css, /--sp-spring: cubic-bezier\(0\.34, 1\.56, 0\.64, 1\);/);
});

test("press feedback: 0.97 / 160ms, resting transition, no hover gate", () => {
  for (const style of Object.keys(PRESETS)) {
    const [primary, surface, text] = PRESETS[style];
    const css = themeCss({ color: { primary, surface, text } }, style);
    assert.match(css, /\.sp-button:active[^{]*\{ transform: scale\(0\.97\); \}/, style);
    assert.match(css, /transition: transform 160ms var\(--sp-ease\)/, style);
    // Variant transition overrides must not drop transform.
    for (const line of css.split("\n")) {
      if (line.includes("transition:") && line.includes("180ms")) {
        assert.match(line, /transform 160ms/, `${style}: ${line.trim()}`);
      }
    }
    // Whole-image links fade instead of scaling.
    assert.match(css, /a:has\(> img\):active \{ opacity: 0\.92; \}/, style);
  }
});

test("spring checkbox, 0.95 menu pop, reduced-motion cancels end states", () => {
  const css = themeCss({}, "modern");
  assert.match(css, /input\[type="checkbox"\]:checked \{ transform: scale\(1\.12\); \}/);
  assert.match(css, /transition: transform 220ms var\(--sp-spring\)/);
  assert.match(css, /@keyframes sp-pop-in \{ from \{ opacity: 0; transform: scale\(0\.95\); \}/);
  assert.match(css, /\.sp-menu\[open\] \.sp-menu-panel \{ transform-origin: top right; animation: sp-pop-in 220ms/);
  const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
  assert.match(reduced, /\.sp-button:active[^{]*\{ transform: none; \}/);
  assert.match(reduced, /\.sp-menu\[open\] \.sp-menu-panel \{ animation: none; \}/);
});
