import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  CONFIG_MODULES,
  CONFIG_REGISTRY,
  PLAINTEXT_SECRET_FILES,
  findPlaintextSecretFiles,
  listConfigEntries,
  validateConfigEnv,
} from "../src/config-registry.js";

// P-4 minimal implementation tests (PRD §9 Phase 1): one registered
// config surface for the three modules; secrets only as injected env
// values or vault references, never as plaintext key files.

test("registry covers all three modules with well-formed unique entries", () => {
  for (const module of CONFIG_MODULES) assert.ok(listConfigEntries(module).length > 0, `${module} has entries`);
  const keys = CONFIG_REGISTRY.map((e) => `${e.module}:${e.name}`);
  assert.equal(new Set(keys).size, keys.length);
  for (const e of CONFIG_REGISTRY) {
    assert.equal(typeof e.secret, "boolean");
    assert.ok(["env", "vault-ref"].includes(e.delivery));
    assert.ok(e.purpose.length > 0);
  }
});

test("every secret entry declares an injection delivery, never a file", () => {
  for (const e of CONFIG_REGISTRY.filter((x) => x.secret)) {
    assert.ok(["env", "vault-ref"].includes(e.delivery), `${e.name} delivery`);
  }
});

test("GEO judge-model and platform-upstream configs stay in separate partitions (P-4 decision 2)", () => {
  const judge = listConfigEntries("geo").filter((e) => e.group === "judge-model").map((e) => e.name);
  const platform = listConfigEntries("geo").filter((e) => e.group === "platform-upstream").map((e) => e.name);
  assert.ok(judge.includes("GEO_AI_API_KEY"));
  assert.ok(platform.includes("UNICORN_GEO_API_KEY"));
  assert.equal(judge.filter((n) => platform.includes(n)).length, 0);
});

test("validateConfigEnv accepts a clean environment and flags unregistered secrets", () => {
  assert.deepEqual(validateConfigEnv({ SITEPILOT_API_TOKEN: "x".repeat(40), PORT: "3100" }), []);
  const problems = validateConfigEnv({ SOMEWHERE_API_KEY: "abc" });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /not in the config registry/);
});

test("validateConfigEnv flags secrets delivered via plaintext settings files", () => {
  const problems = validateConfigEnv({ UNICORN_GEO_API_KEY: "/data/unicorn-settings.json" });
  assert.ok(problems.some((p) => p.includes("plaintext secret file")), problems.join("; "));
});

test("findPlaintextSecretFiles finds planted violations and skips node_modules/.git", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "config-registry-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "services", "monitor"), { recursive: true });
  fs.writeFileSync(path.join(dir, "services", "monitor", "unicorn-settings.json"), "{}");
  fs.writeFileSync(path.join(dir, "services", "monitor", "settings.json"), "{}");
  fs.mkdirSync(path.join(dir, "node_modules", "pkg"), { recursive: true });
  fs.writeFileSync(path.join(dir, "node_modules", "pkg", "ai-settings.json"), "{}");
  const found = findPlaintextSecretFiles(dir);
  assert.equal(found.length, 1);
  assert.ok(found[0].endsWith(path.join("services", "monitor", "unicorn-settings.json")));
  for (const f of PLAINTEXT_SECRET_FILES) assert.ok(typeof f === "string" && f.endsWith(".json"));
});
