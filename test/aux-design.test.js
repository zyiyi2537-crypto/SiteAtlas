import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { dynamicMotionScript, evidencedCounters, themeCss } from "../src/code-generator.js";

test("theme carries AUX-learned dynamic system, reduced-motion safe", () => {
  const css = themeCss({});
  for (const marker of [".sp-hero-banner", ".sp-counter-row", ".sp-marquee-track", ".sp-mission", "sp-banner-drift", "--sp-ease"]) {
    assert.ok(css.includes(marker), marker);
  }
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.sp-hero-banner::before, \.sp-marquee-track \{ animation: none; \}/);
  // Reveal hidden state only under JS-added class: no-JS sees full content.
  assert.ok(css.includes("html.sp-motion [data-reveal]"));
  assert.ok(!/(^|\n)\[data-reveal\] \{ opacity: 0/.test(css));
});

test("counters only from evidenced numbers", () => {
  const counters = evidencedCounters([
    { name: "Chairs", specs: [{ label: "Load capacity", value: "150 kg" }] },
    { name: "Tables", specs: [{ label: "Assembly", value: "Tool-free assembly" }] },
    { name: "Lanterns", specs: [{ label: "Brightness", value: "3" }] },
  ], "three outdoor lines");
  assert.deepEqual(counters.map((c) => c.value), ["3", "150", "3"]);
  // Verbatim numeric text: "1.0 m" must render 1.0, not 1 (site-06).
  assert.deepEqual(evidencedCounters([{ name: "Roll", specs: [{ label: "Width", value: "1.0 m" }] }], "")
    .map((c) => c.value), ["1.0"]);
  // Substring is not evidence: "42号"/"2.54毫米" must not state a
  // product-line count of 4 (burn4 calibration fixture site-03 hit
  // exactly this: counter rendered 4, evidence review rejected it).
  const four = [{ name: "A" }, { name: "B" }, { name: "C" }, { name: "D" }];
  assert.deepEqual(evidencedCounters(four, "虚构市虚构路42号，针距2.54毫米").map((c) => c.value), []);
  assert.deepEqual(evidencedCounters(four, "共4个产品系列").map((c) => c.value), ["4"]);
  assert.deepEqual(evidencedCounters(four, "four product lines").map((c) => c.value), ["4"]);
  assert.equal(evidencedCounters([]).length, 0);
  assert.equal(evidencedCounters([{ name: "X", specs: [{ label: "Revenue", value: "global leader" }] }]).length, 0);
});

test("motion script respects reduced motion and counts to true value", () => {
  const script = dynamicMotionScript();
  assert.ok(script.includes("prefers-reduced-motion"));
  assert.ok(script.includes("IntersectionObserver"));
  assert.ok(script.includes("data-counter"));
});

test("console corporate preset is server-authoritative and previewed", () => {
  const server = readFileSync(new URL("../console/server.mjs", import.meta.url), "utf8");
  const app = readFileSync(new URL("../console/public/app.js", import.meta.url), "utf8");
  const styles = readFileSync(new URL("../console/public/styles.css", import.meta.url), "utf8");
  assert.match(server, /corporate:\s+\{ primary: "#0b4f8a"/);
  assert.ok(app.includes('value:"corporate", title:"集团动态"'));
  assert.ok(styles.includes(".preset-corporate .pp-hero"));
});
