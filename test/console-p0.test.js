// P0 gap fixes 2026-12-18: password recovery, inquiry notifications, SEO artifacts serving.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import test from "node:test"; import { fileURLToPath } from "node:url";
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
test("forgot/reset flow + generic response + outbox", async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "sa-p0-"));
  const child = spawn(process.execPath, [path.join(repoRoot, "console/server.mjs")],
    { cwd: repoRoot, env: { ...process.env, PORT: "0", HOST: "127.0.0.1", CONSOLE_DATA_DIR: dataDir, MODEL_API_URL: "", VISUAL_REVIEW_URL: "" }, stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => { child.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await new Promise((res, rej) => { let b = "";
    child.stdout.on("data", c => { b += c; const l = b.split("\n").find(x => x.includes('"listening"')); if (l) res(JSON.parse(l).port); });
    child.on("exit", c => rej(new Error("exit " + c))); setTimeout(() => rej(new Error(b)), 10000); });
  const base = `http://127.0.0.1:${port}`;
  const post = (p, body) => fetch(base + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  assert.equal((await post("/api/auth/register", { companyName: "P0", identityDeclaration: true, email: "p0@test.local", password: "password123" })).status, 201);
  // unknown email: same generic 200
  assert.equal((await post("/api/auth/forgot", { email: "nobody@test.local" })).status, 200);
  assert.equal((await post("/api/auth/forgot", { email: "p0@test.local" })).status, 200);
  const outbox = fs.readFileSync(path.join(dataDir, "mail-outbox.jsonl"), "utf8");
  const token = outbox.match(/reset=([A-Za-z0-9_-]+)/)[1];
  assert.equal((await post("/api/auth/reset", { token: "bad", password: "newpassword1" })).status, 400);
  assert.equal((await post("/api/auth/reset", { token, password: "newpassword1" })).status, 200);
  assert.equal((await post("/api/auth/reset", { token, password: "newpassword2" })).status, 400); // single use
  assert.equal((await post("/api/auth/login", { email: "p0@test.local", password: "password123" })).status, 401);
  assert.equal((await post("/api/auth/login", { email: "p0@test.local", password: "newpassword1" })).status, 200);
});
