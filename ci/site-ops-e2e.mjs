// Site-ops end-to-end acceptance (PRD-SITEATLAS §7.4 / O-12).
//
// Drives the REAL site over HTTP against the operations layer bound
// into it: submit -> run (agent, scripted model seam) -> drafts are
// not live -> confirm -> live; missing facts end needs_material with
// nothing invented; an untraceable price is refused by the tool;
// a rejected task never goes live; the audit chain is complete.
// The scripted model file is re-read by the site per run, so each
// task gets its own script below.

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

assert.equal(process.env.CI, "1");
assert.ok(process.env.SITEPILOT_CI_PASSWORD);
assert.ok(process.env.SITEOPS_SCRIPT_FILE);
const base = "http://127.0.0.1:3000";
const scriptFile = process.env.SITEOPS_SCRIPT_FILE;

async function request(method, url, { token, body } = {}) {
  const response = await fetch(`${base}${url}`, {
    method,
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `JWT ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60000),
  });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep null */ }
  return { status: response.status, json, text };
}

function leaves(value, out = []) {
  if (!value || typeof value !== "object") return out;
  if (Array.isArray(value)) {
    for (const item of value) leaves(item, out);
    return out;
  }
  if (value.type === "text" && typeof value.text === "string") out.push(value.text);
  for (const item of Object.values(value)) leaves(item, out);
  return out;
}

async function setScript(steps) {
  await fs.writeFile(scriptFile, `${JSON.stringify({ responses: steps }, null, 2)}\n`, "utf8");
}
const call = (name, args) => ({ calls: [{ name, args }] });

// --- authenticate as the site owner (site-backend account) ---
const login = await request("POST", "/api/users/login", {
  body: { email: "siteops-ci@example.invalid", password: process.env.SITEPILOT_CI_PASSWORD },
});
assert.equal(login.status, 200, `owner login failed: ${login.text.slice(0, 300)}`);
const token = login.json.token;
assert.ok(token);

// Unauthenticated access is refused.
const anonymous = await request("POST", "/api/ops/tasks", { body: { type: "add_product", instruction: "x", material: {} } });
assert.equal(anonymous.status, 401);

async function submit(body) {
  const response = await request("POST", "/api/ops/tasks", { token, body });
  assert.equal(response.status, 201, `submit failed: ${response.text.slice(0, 300)}`);
  return response.json.task;
}
async function run(id) {
  const response = await request("POST", `/api/ops/tasks/${id}/run`, { token });
  assert.equal(response.status, 200, `run failed: ${response.text.slice(0, 400)}`);
  return response.json;
}
async function decide(id, action) {
  const response = await request("POST", `/api/ops/tasks/${id}/${action}`, { token });
  assert.equal(response.status, 200, `${action} failed: ${response.text.slice(0, 300)}`);
  return response.json.task;
}
async function findProducts(slug, { draft = false } = {}) {
  const response = await request("GET", `/api/products?where[slug][equals]=${slug}${draft ? "&draft=true" : ""}`, draft ? { token } : {});
  assert.equal(response.status, 200, `product find failed: ${response.text.slice(0, 300)}`);
  return response.json.docs || [];
}
async function publicPageHero(slug) {
  const response = await request("GET", `/api/pages?where[slug][equals]=${slug}`);
  assert.equal(response.status, 200);
  const doc = (response.json.docs || [])[0];
  return doc ? leaves(doc.hero?.richText).join(" ") : null;
}
async function auditFor(taskId) {
  const response = await request("GET", `/api/ops/audit?taskId=${taskId}`, { token });
  assert.equal(response.status, 200, `audit failed: ${response.text.slice(0, 300)}`);
  return response.json.events || [];
}

const results = {};

// --- T1: add_product with full material -> draft -> confirm -> live ---
await setScript([
  call("create_product_draft", { slug: "cy-v02", name: "CY-V02 阀门", summary: "工业截止阀", features: ["铸钢阀体"], price: 560 }),
  call("complete_task", { summary: "已创建 CY-V02 阀门草稿" }),
]);
const t1 = await submit({
  type: "add_product",
  instruction: "上架新产品 CY-V02 阀门",
  material: { name: "CY-V02 阀门", summary: "工业截止阀", features: ["铸钢阀体"], price: 560 },
});
const t1Run = await run(t1.id);
assert.equal(t1Run.task.status, "awaiting_confirmation", `T1 status: ${JSON.stringify(t1Run).slice(0, 300)}`);
assert.equal(t1Run.result.draftRefs.length, 1);
assert.equal((await findProducts("cy-v02")).length, 0, "T1 draft must not be publicly visible before confirmation");
const t1Draft = await findProducts("cy-v02", { draft: true });
assert.equal(t1Draft.length, 1);
assert.equal(t1Draft[0]._status, "draft");
assert.equal(t1Draft[0].name, "CY-V02 阀门");
assert.equal(t1Draft[0].price, 560);
const t1Confirmed = await decide(t1.id, "confirm");
assert.equal(t1Confirmed.status, "published");
const t1Public = await findProducts("cy-v02");
assert.equal(t1Public.length, 1, "T1 product must be live after confirmation");
assert.equal(t1Public[0].price, 560);
results.t1 = "draft held until confirmation, then live with exact material facts";

// Audit chain for T1, in order, all by the owner.
const t1Audit = await auditFor(t1.id);
const t1Types = t1Audit.map((event) => event.type);
for (const expected of ["ops.task.received", "ops.agent.started", "ops.agent.tool.requested", "ops.draft.created", "ops.task.awaiting_confirmation", "ops.task.confirmed", "ops.content.published"]) {
  assert.ok(t1Types.includes(expected), `T1 audit is missing ${expected}: ${t1Types.join(",")}`);
}
assert.ok(t1Types.indexOf("ops.task.received") < t1Types.indexOf("ops.agent.started"));
assert.ok(t1Types.indexOf("ops.draft.created") < t1Types.indexOf("ops.task.confirmed"));
assert.ok(t1Types.indexOf("ops.task.confirmed") < t1Types.indexOf("ops.content.published"));
assert.ok(t1Audit.every((event) => event.actor === "siteops-ci@example.invalid"));
results.audit = `T1 chain complete (${t1Types.length} events), actor is the site owner`;

// --- T2: missing facts -> needs_material, nothing created ---
await setScript([]);
const t2 = await submit({ type: "add_product", instruction: "上架一款新产品", material: { summary: "神秘新品" } });
const t2Run = await run(t2.id);
assert.equal(t2Run.task.status, "needs_material");
assert.deepEqual((t2Run.task.missingFacts || []).map((item) => item.field), ["name"]);
assert.equal((await findProducts("cy-v02", { draft: true })).length, 1, "T2 must not create any new product draft");
results.t2 = "needs_material with the missing fact listed; zero drafts created";

// --- T3: untraceable price refused by the tool -> needs_material, no draft ---
await setScript([
  call("create_product_draft", { slug: "cy-x09", name: "CY-X09 控制器", summary: "泵房控制器", price: 9999 }),
  call("request_material", { missing: [{ field: "price", question: "请提供 CY-X09 控制器的价格。" }] }),
]);
const t3 = await submit({
  type: "add_product",
  instruction: "上架 CY-X09 控制器",
  material: { name: "CY-X09 控制器", summary: "泵房控制器" },
});
const t3Run = await run(t3.id);
assert.equal(t3Run.task.status, "needs_material", `T3 status: ${JSON.stringify(t3Run).slice(0, 300)}`);
assert.deepEqual((t3Run.task.missingFacts || []).map((item) => item.field), ["price"]);
assert.equal((await findProducts("cy-x09", { draft: true })).length, 0, "T3 refused write must leave no draft");
results.t3 = "invented price refused at the tool layer; no draft, task asks for the material";

// --- T4: update_page hero -> confirm -> public page changes ---
assert.ok((await publicPageHero("home")).includes("欢迎来到长屿水泵"));
await setScript([
  call("update_page_draft", { slug: "home", heroTitle: "三十年水泵制造" }),
  call("complete_task", { summary: "首页标题草稿已更新" }),
]);
const t4 = await submit({
  type: "update_page",
  instruction: "把首页标题改成：三十年水泵制造",
  target: { slug: "home" },
  material: { heroTitle: "三十年水泵制造" },
});
const t4Run = await run(t4.id);
assert.equal(t4Run.task.status, "awaiting_confirmation", `T4 status: ${JSON.stringify(t4Run).slice(0, 300)}`);
assert.ok((await publicPageHero("home")).includes("欢迎来到长屿水泵"), "T4 public page must be unchanged before confirmation");
await decide(t4.id, "confirm");
assert.ok((await publicPageHero("home")).includes("三十年水泵制造"), "T4 public page must show the new hero after confirmation");
results.t4 = "page draft held, then live on confirmation";

// --- T5: update_product + reject -> never live ---
await setScript([
  call("update_product_draft", { slug: "cy-p01", price: 1200 }),
  call("complete_task", { summary: "价格草稿已更新" }),
]);
const t5 = await submit({
  type: "update_product",
  instruction: "CY-P01 价格调整为 1200",
  target: { slug: "cy-p01" },
  material: { price: 1200 },
});
const t5Run = await run(t5.id);
assert.equal(t5Run.task.status, "awaiting_confirmation");
assert.equal((await findProducts("cy-p01"))[0].price, 1000);
const t5Rejected = await decide(t5.id, "reject");
assert.equal(t5Rejected.status, "rejected");
assert.equal((await findProducts("cy-p01"))[0].price, 1000, "T5 rejected change must never go live");
results.t5 = "rejected draft never published";

// --- T6: update_contact on the site-settings global ---
await setScript([
  call("update_contact_draft", { phone: "021-5555-0101" }),
  call("complete_task", { summary: "联系电话草稿已更新" }),
]);
const t6 = await submit({
  type: "update_contact",
  instruction: "联系电话换成 021-5555-0101",
  material: { phone: "021-5555-0101" },
});
const t6Run = await run(t6.id);
assert.equal(t6Run.task.status, "awaiting_confirmation", `T6 status: ${JSON.stringify(t6Run).slice(0, 300)}`);
const publicGlobalBefore = await request("GET", "/api/globals/site-settings");
assert.notEqual(publicGlobalBefore.json?.contactPhone, "021-5555-0101", "T6 contact draft must not be live before confirmation");
const draftGlobal = await request("GET", "/api/globals/site-settings?draft=true", { token });
assert.equal(draftGlobal.json?.contactPhone, "021-5555-0101", "T6 draft global must hold the new phone");
await decide(t6.id, "confirm");
const publicGlobalAfter = await request("GET", "/api/globals/site-settings");
assert.equal(publicGlobalAfter.json?.contactPhone, "021-5555-0101", "T6 contact must be live after confirmation");
results.t6 = "contact draft held on the global, live on confirmation";

await fs.mkdir("ci-results", { recursive: true });
await fs.writeFile(path.join("ci-results", "siteops-e2e-receipt.json"), `${JSON.stringify({ synthetic: true, results }, null, 2)}\n`, "utf8");
console.log(`Site-ops e2e passed: ${JSON.stringify(results)}`);
