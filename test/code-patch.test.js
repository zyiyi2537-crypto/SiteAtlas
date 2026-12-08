import test from "node:test";
import assert from "node:assert/strict";
import { applyUnifiedDiff, validateUnifiedDiff } from "../src/code-patch.js";

const replacement = `--- a/src/page.js
+++ b/src/page.js
@@ -1,3 +1,3 @@
 one
-two
+TWO
 three
`;

test("CodePatch applies a bounded replacement when context matches", () => {
  assert.equal(applyUnifiedDiff("one\ntwo\nthree\n", replacement, "src/page.js"), "one\nTWO\nthree\n");
});

test("CodePatch rejects stale source context", () => {
  assert.throws(() => applyUnifiedDiff("one\nchanged\nthree\n", replacement, "src/page.js"), (error) => error.code === "STALE_SOURCE_REVISION");
});

test("CodePatch rejects malformed hunks and path mismatches", () => {
  assert.throws(() => applyUnifiedDiff("one\ntwo\nthree\n", replacement.replace("@@ -1,3 +1,3 @@", "@@ -1,3 +1,2 @@"), "src/page.js"), (error) => error.code === "SCHEMA_REJECTED");
  assert.throws(() => validateUnifiedDiff(replacement, "src/other.js"), (error) => error.code === "POLICY_DENIED");
});

test("CodePatch validation rejects structurally malformed hunks before execution (F-diff-validation regression)", () => {
  // The LANFENG pilot's approved patch carried this exact defect in
  // all five page files: a context line for a column-0 source line
  // lost its single-space diff prefix. Envelope-only validation let
  // it through proposal and approval; execution then rejected it
  // with no way to supersede the patch. Validation must now raise
  // the same structural errors execution would.
  const prefixless = `--- a/src/page.tsx
+++ b/src/page.tsx
@@ -4,3 +4,3 @@
     <main data-sitepilot-page="home">
-<section>old hero</section>
+<section>new hero</section>
<section>next block</section>
`;
  const pageSource = "// generated\n// plan\n// bound\n    <main data-sitepilot-page=\"home\">\n<section>old hero</section>\n<section>next block</section>\n";
  assert.throws(() => validateUnifiedDiff(prefixless, "src/page.tsx"), (error) => error.code === "SCHEMA_REJECTED" && /unsupported line/.test(error.message));
  assert.throws(() => applyUnifiedDiff(pageSource, prefixless, "src/page.tsx"), (error) => error.code === "SCHEMA_REJECTED");
  const repaired = prefixless.replace("\n<section>next block</section>", "\n <section>next block</section>");
  assert.equal(applyUnifiedDiff(pageSource, repaired, "src/page.tsx"), "// generated\n// plan\n// bound\n    <main data-sitepilot-page=\"home\">\n<section>new hero</section>\n<section>next block</section>\n");
  // Count mismatches and hunk-less diffs are structural too: they are
  // rejected by validation, not only discovered at execution.
  assert.throws(() => validateUnifiedDiff(replacement.replace("@@ -1,3 +1,3 @@", "@@ -1,3 +1,2 @@"), "src/page.js"), (error) => error.code === "SCHEMA_REJECTED");
  assert.throws(() => validateUnifiedDiff("--- a/src/page.js\n+++ b/src/page.js\n@@ -1,1 +1,1 @@\n@@ -1,1 +1,1 @@\n", "src/page.js"), (error) => error.code === "SCHEMA_REJECTED");
  assert.throws(() => validateUnifiedDiff("--- a/src/page.js\n+++ b/src/page.js\n", "src/page.js"), (error) => error.code === "SCHEMA_REJECTED" || error.code === "POLICY_DENIED");
});

test("CodePatch rejects metadata and binary payloads", () => {
  const metadata = replacement.replace("@@ -1,3 +1,3 @@", "diff --git a/src/page.js b/src/page.js\n@@ -1,3 +1,3 @@");
  const binary = replacement.replace("@@ -1,3 +1,3 @@", "GIT binary patch\n@@ -1,3 +1,3 @@");
  assert.throws(() => validateUnifiedDiff(metadata, "src/page.js"), (error) => error.code === "POLICY_DENIED");
  assert.throws(() => validateUnifiedDiff(binary, "src/page.js"), (error) => error.code === "POLICY_DENIED");
});
