// Burn4 CMS/AI gaps: bulk ops + undo, draft-only scheduling, media
// usage/metadata/bulk-delete, agent task history + approval queue,
// agent-config enforcement. All draft-side; nothing auto-publishes.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PNG_1PX = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";

async function boot(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "siteatlas-burn4-test-"));
  const child = spawn(process.execPath, [path.join(repoRoot, "console", "server.mjs")], {
    cwd: repoRoot,
    env: { ...process.env, PORT: "0", HOST: "127.0.0.1", CONSOLE_DATA_DIR: dataDir,
      MODEL_API_URL: "", MODEL_API_KEY: "", MODEL_NAME: "", VISUAL_REVIEW_URL: "", VISUAL_REVIEW_TOKEN: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => { child.kill("SIGTERM"); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const port = await new Promise((resolve, reject) => {
    let buf = ""; const timer = setTimeout(() => reject(new Error(buf)), 10000);
    child.stdout.on("data", (c) => { buf += c;
      const line = buf.split("\n").find((l) => l.includes('"listening"'));
      if (line) { clearTimeout(timer); resolve(JSON.parse(line).port); } });
    child.stderr.on("data", (c) => { buf += c; });
  });
  return `http://127.0.0.1:${port}`;
}
function client(base) {
  let cookie = "", csrf = "";
  async function req(method, p, body) {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (csrf && method !== "GET") headers["x-csrf-token"] = csrf;
    let payload;
    if (body !== undefined) { headers["content-type"] = "application/json"; payload = JSON.stringify(body); }
    const r = await fetch(`${base}${p}`, { method, headers, body: payload, redirect: "manual" });
    const sc = r.headers.get("set-cookie"); if (sc) cookie = sc.split(";")[0];
    const text = await r.text(); let json = null;
    try { json = JSON.parse(text); } catch {}
    if (json?.csrfToken) csrf = json.csrfToken;
    return { status: r.status, json, text };
  }
  return { get: (p) => req("GET", p), post: (p, b = {}) => req("POST", p, b),
    put: (p, b) => req("PUT", p, b), patch: (p, b) => req("PATCH", p, b),
    delete: (p) => req("DELETE", p) };
}
async function site(t, slug) {
  const base = await boot(t);
  const alice = client(base);
  assert.equal((await alice.post("/api/auth/register", {
    email: `${slug}@example.com`, password: "password-123",
    companyName: "Burn4示例有限公司", identityDeclaration: true,
  })).status, 201);
  assert.equal((await alice.post("/api/projects",
    { name: "官网", slug, language: "zh", style: "modern" })).status, 201);
  return { alice, api: `/api/sites/${slug}/admin` };
}

test("cms bulk ops are atomic and undoable; single delete undo restores tag cascade", async (t) => {
  const { alice, api } = await site(t, "burn4-bulk");
  const colRes = await alice.post(`${api}/cms/columns`, { name: "新闻", slug: "news" });
  assert.equal(colRes.status, 201, colRes.text);
  const col = colRes.json.item;
  const tag = (await alice.post(`${api}/cms/tags`, { name: "动态" })).json.item;
  const a1Res = await alice.post(`${api}/cms/articles`,
    { title: "文章一", columnId: col.id, tags: ["动态"], status: "draft" });
  assert.equal(a1Res.status, 201, a1Res.text);
  const a1 = a1Res.json.item;
  const a2Res = await alice.post(`${api}/cms/articles`,
    { title: "文章二", columnId: col.id, status: "draft" });
  assert.equal(a2Res.status, 201, a2Res.text);
  const a2 = a2Res.json.item;

  // Atomic: one bad id -> nothing changes.
  const bad = await alice.post(`${api}/cms/articles/bulk`,
    { action: "status", ids: [a1.id, "missing"], fields: { status: "published" } });
  assert.equal(bad.status, 400);
  let payload = (await alice.get(api)).json;
  assert.equal(payload.cms.articles.find((a) => a.id === a1.id).status, "draft");

  // Bulk status + tags, then undo restores both articles exactly.
  const bulk = await alice.post(`${api}/cms/articles/bulk`,
    { action: "status", ids: [a1.id, a2.id], fields: { status: "published" } });
  assert.equal(bulk.status, 200, bulk.text);
  assert.equal(bulk.json.changed, 2);
  assert.ok(bulk.json.operation.id);
  assert.equal(bulk.json.cms.articles.filter((a) => a.status === "published").length, 2);
  const undo = await alice.post(`${api}/cms/undo`, { operationId: bulk.json.operation.id });
  assert.equal(undo.status, 200, undo.text);
  assert.equal(undo.json.cms.articles.filter((a) => a.status === "draft").length, 2);
  // Repeat undo refused.
  assert.equal((await alice.post(`${api}/cms/undo`,
    { operationId: bulk.json.operation.id })).status, 409);

  // Undo conflict: edit after bulk, undo must refuse, not clobber.
  const bulk2 = await alice.post(`${api}/cms/articles/bulk`,
    { action: "tags-add", ids: [a2.id], fields: { tags: ["新标签"] } });
  await alice.put(`${api}/cms/articles/${a2.id}`, { title: "文章二改名" });
  assert.equal((await alice.post(`${api}/cms/undo`,
    { operationId: bulk2.json.operation.id })).status, 409);
  payload = (await alice.get(api)).json;
  assert.equal(payload.cms.articles.find((a) => a.id === a2.id).title, "文章二改名");

  // Bulk delete columns blocked atomically while articles reference it.
  assert.equal((await alice.post(`${api}/cms/columns/bulk`,
    { action: "delete", ids: [col.id] })).status, 409);

  // Single tag delete cascades; undo restores tag + article tags.
  const del = await alice.delete(`${api}/cms/tags/${tag.id}`);
  assert.equal(del.status, 200, del.text);
  assert.deepEqual(del.json.cms.articles.find((a) => a.id === a1.id).tags, []);
  const restored = await alice.post(
    `${api}/cms/operations/${del.json.operation.id}/undo`, {});
  assert.equal(restored.status, 200, restored.text);
  assert.ok(restored.json.cms.tags.some((x) => x.id === tag.id));
  assert.deepEqual(restored.json.cms.articles.find((a) => a.id === a1.id).tags, ["动态"]);

  const ops = await alice.get(`${api}/cms/operations`);
  assert.ok(ops.json.total >= 5);
  assert.ok(ops.json.operations.every((o) => !("beforeItems" in o)));
});

test("article scheduling is draft-only: excluded until release-due, honest not-connected", async (t) => {
  const { alice, api } = await site(t, "burn4-sched");
  const past = new Date(Date.now() - 3600e3).toISOString();
  const future = new Date(Date.now() + 86400e3).toISOString();
  // Scheduled without a date is rejected, not silently drafted.
  assert.equal((await alice.post(`${api}/cms/articles`,
    { title: "无日期定时", status: "scheduled" })).status, 400);
  const due = (await alice.post(`${api}/cms/articles`,
    { title: "到期文章", status: "scheduled", scheduledAt: past })).json.item;
  assert.equal(due.status, "scheduled");
  await alice.post(`${api}/cms/articles`,
    { title: "未来文章", status: "scheduled", scheduledAt: future });

  let payload = (await alice.get(api)).json;
  assert.equal(payload.scheduling.scheduled, 2);
  assert.equal(payload.scheduling.due, 1);
  assert.equal(payload.scheduling.autoPublishConnected, false);
  assert.match(payload.scheduling.note, /不会自动上线/);
  assert.equal(payload.stats.articles.scheduled, 2);
  assert.equal(payload.stats.articles.dueScheduled, 1);
  assert.equal(payload.capabilities.scheduler, "manual_only");
  assert.equal(payload.capabilities.payloadSync, "not_connected");

  const released = await alice.post(`${api}/cms/articles/release-due`, {});
  assert.equal(released.status, 200, released.text);
  assert.equal(released.json.released, 1);
  assert.match(released.json.note, /尚未上线/);
  payload = released.json;
  assert.equal(payload.cms.articles.find((a) => a.id === due.id).status, "published");
  assert.equal(payload.cms.articles.find((a) => a.title === "未来文章").status, "scheduled");
  // Release is undoable back to scheduled.
  const undo = await alice.post(`${api}/cms/undo`,
    { operationId: released.json.operation.id });
  assert.equal(undo.json.cms.articles.find((a) => a.id === due.id).status, "scheduled");
});

test("media usage, metadata edit, duplicate warning, atomic bulk delete", async (t) => {
  const { alice, api } = await site(t, "burn4-media");
  const up1 = await alice.post(`${api}/assets`,
    { dataBase64: PNG_1PX, fileName: "a.png", kind: "real", alt: "图A" });
  assert.equal(up1.status, 201, up1.text);
  assert.equal(up1.json.duplicateOf, null);
  const up2 = await alice.post(`${api}/assets`,
    { dataBase64: PNG_1PX, fileName: "b.png", kind: "real", alt: "图B" });
  assert.equal(up2.json.duplicateOf, up1.json.asset.id);
  assert.match(up2.json.warning, /内容相同/);

  const banner = await alice.post(`${api}/cms/banners`,
    { title: "横幅", assetId: up1.json.asset.id });
  assert.equal(banner.status, 201, banner.text);

  const list = await alice.get(`${api}/assets`);
  const used = list.json.assets.find((a) => a.id === up1.json.asset.id);
  assert.equal(used.usageCount, 1);
  assert.equal(used.deletable, false);
  assert.match(used.deleteBlocker, /横幅/);
  assert.equal(list.json.media.unused, 1);
  assert.equal(list.json.media.cdnConnected, false);
  const unused = await alice.get(`${api}/assets?unused=1`);
  assert.deepEqual(unused.json.assets.map((a) => a.id), [up2.json.asset.id]);

  // Metadata edit; kind is provenance and cannot be flipped here.
  const patched = await alice.patch(`${api}/assets/${up2.json.asset.id}`,
    { alt: "新说明", visibility: "internal" });
  assert.equal(patched.status, 200, patched.text);
  assert.equal(patched.json.asset.alt, "新说明");
  assert.equal((await alice.patch(`${api}/assets/${up2.json.asset.id}`,
    { kind: "virtual" })).status, 400);

  // Atomic bulk delete: referenced member blocks the whole batch.
  const blocked = await alice.post(`${api}/assets/bulk-delete`,
    { ids: [up1.json.asset.id, up2.json.asset.id] });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.json.blockers.length, 1);
  assert.equal((await alice.get(`${api}/assets`)).json.total, 2);
  const deleted = await alice.post(`${api}/assets/bulk-delete`,
    { ids: [up2.json.asset.id] });
  assert.equal(deleted.status, 200, deleted.text);
  assert.equal(deleted.json.irreversible, true);
  assert.equal((await alice.get(`${api}/assets`)).json.total, 1);
});

test("agent queue: stale detection, bulk-reject, task history, config enforcement", async (t) => {
  const { alice, api } = await site(t, "burn4-agent");
  // Default enabled (legacy decorative false must not block).
  let payload = (await alice.get(api)).json;
  assert.equal(payload.agentStatus.enabled, true);
  assert.equal(payload.agentStatus.autoDraftConnected, false);

  const p1 = await alice.post(`${api}/agent`,
    { instruction: "把首页标题改成：专注精密连接件" });
  assert.equal(p1.status, 201, p1.text);
  const proposalId = p1.json.proposal.id;

  // CMS edit after the proposal: it becomes stale and confirm is
  // blocked instead of overwriting the newer CMS edit.
  await alice.post(`${api}/cms/tags`, { name: "新标签" });
  const approvals = await alice.get(`${api}/approvals?state=pending`);
  const entry = approvals.json.approvals.find((a) => a.id === proposalId);
  assert.equal(entry.stale, true);
  assert.equal(entry.canConfirm, false);
  assert.match(entry.staleReason, /CMS/);
  assert.equal(approvals.json.approvalsMeta.stale, 1);
  assert.equal(approvals.json.approvalsMeta.bulkConfirmSupported, false);
  assert.equal((await alice.post(
    `${api}/agent/proposals/${proposalId}/confirm`, {})).status, 409);

  // Bulk-reject stale queue; task history records the decision.
  const rejected = await alice.post(`${api}/agent/proposals/bulk-reject`,
    { staleOnly: true });
  assert.equal(rejected.status, 200, rejected.text);
  assert.deepEqual(rejected.json.rejected, [proposalId]);
  const tasks = await alice.get(`${api}/agent/tasks?state=decided`);
  assert.equal(tasks.json.total, 1);
  assert.equal(tasks.json.tasks[0].state, "rejected");
  assert.match(tasks.json.note, /上限 200/);

  // Forbidden topics are enforced, not decorative.
  await alice.put(`${api}/cms/agent-config`,
    { enabled: true, forbiddenTopics: ["精密连接件"] });
  const p2 = await alice.post(`${api}/agent`,
    { instruction: "把首页标题改成：专注精密连接件" });
  assert.equal(p2.status, 201, p2.text);
  assert.ok(p2.json.proposal.needsMaterial.some((x) => x.includes("禁止话题")),
    JSON.stringify(p2.json.proposal.needsMaterial));

  // Owner disables the assistant: new proposals and confirms blocked,
  // reject still allowed.
  await alice.put(`${api}/cms/agent-config`, { enabled: false });
  payload = (await alice.get(api)).json;
  assert.equal(payload.agentStatus.enabled, false);
  assert.equal((await alice.post(`${api}/agent`,
    { instruction: "把首页标题改成：别的" })).status, 403);
  assert.equal((await alice.post(
    `${api}/agent/proposals/${p2.json.proposal.id}/confirm`, {})).status, 403);
  assert.equal((await alice.post(
    `${api}/agent/proposals/${p2.json.proposal.id}/reject`, {})).status, 200);
  // Direct CMS editing is never locked by the agent switch.
  assert.equal((await alice.post(`${api}/cms/tags`, { name: "仍可编辑" })).status, 201);
});
