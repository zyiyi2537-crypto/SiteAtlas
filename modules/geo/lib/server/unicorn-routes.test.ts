import assert from "node:assert/strict";
import test from "node:test";
import { resolveUnicornRoute, unicornSchemas } from "./unicorn-routes";

const queryUrl = (query = "") => new URL(`http://localhost/${query}`);

test('replica sync and versioned workspace routes stay behind owned UUID endpoints',()=>{
  const base=['upstream','brands','8f64a02b-0e76-4b07-bc78-f9fd0d7d7a19'];
  assert.equal(resolveUnicornRoute('GET',['upstream','workspaces'],queryUrl()).service,'monitor');
  assert.equal(resolveUnicornRoute('POST',[...base,'sync'],queryUrl()).service,'monitor');
  const route=resolveUnicornRoute('PUT',[...base,'workspace'],queryUrl());
  assert.equal(route.schema?.safeParse({state:{brand:{},unicornBrandId:base[2]},version:2}).success,true);
  assert.equal(route.schema?.safeParse({state:{brand:{},unicornBrandId:base[2]},version:-1}).success,false);
  assert.throws(()=>resolveUnicornRoute('POST',[...base,'workspace'],queryUrl()));
  assert.throws(()=>resolveUnicornRoute('GET',[...base,'sync'],queryUrl('?tenant=other')));
});

test("press routes stay rejected (PRD G-17: no 代发, media catalog postponed)", () => {
  assert.throws(() => resolveUnicornRoute("GET", ["upstream", "press", "media"], queryUrl()));
  assert.throws(() => resolveUnicornRoute("POST", ["upstream", "press", "media"], queryUrl()));
  assert.throws(() => resolveUnicornRoute("GET", ["upstream", "press", "orders"], queryUrl()));
});

test('permanent brand deletion is UUID-scoped and requires the exact confirmation field',()=>{
  const brand='8f64a02b-0e76-4b07-bc78-f9fd0d7d7a19';
  const route=resolveUnicornRoute('DELETE',['upstream','brands',brand],queryUrl());
  assert.equal(route.path,`/api/upstream/brands/${brand}`);
  assert.equal(route.timeout,120000);
  assert.equal(route.schema?.safeParse({name_confirm:'度亘'}).success,true);
  for(const payload of [{name_confirm:''},{name_confirm:'度亘',brand_id:'other'},{}])assert.equal(route.schema?.safeParse(payload).success,false);
  assert.throws(()=>resolveUnicornRoute('DELETE',['upstream','brands','not-a-brand'],queryUrl()));
  assert.throws(()=>resolveUnicornRoute('POST',['upstream','brands',brand],queryUrl()));
});

test('brand monitoring control only accepts owned UUID routes and a strict boolean',()=>{
  const parts=['upstream','brands','8f64a02b-0e76-4b07-bc78-f9fd0d7d7a19','monitoring'];
  const route=resolveUnicornRoute('PUT',parts,queryUrl());
  assert.equal(route.schema?.safeParse({enabled:false}).success,true);
  for(const value of [{enabled:'false'},{enabled:false,brand_id:'other'},{}])assert.equal(route.schema?.safeParse(value).success,false);
  assert.equal(resolveUnicornRoute('GET',parts,queryUrl()).service,'monitor');
  assert.throws(()=>resolveUnicornRoute('POST',parts,queryUrl()));
  assert.throws(()=>resolveUnicornRoute('PUT',[...parts.slice(0,2),'other','monitoring'],queryUrl()));
  assert.throws(()=>resolveUnicornRoute('PUT',parts,queryUrl('?brand=other')));
});

test("rotation bridge validates local library imports, bounded runs and ownership paths", () => {
  const base = ["upstream", "brands", "8f64a02b-0e76-4b07-bc78-f9fd0d7d7a19", "rotation"];
  const route = resolveUnicornRoute("POST", [...base, "questions"], queryUrl());
  assert.equal(route.schema?.safeParse({questions: Array.from({length: 200}, (_, i) => ({question: `客户问题${i}`}))}).success, true);
  assert.equal(route.schema?.safeParse({questions: [{question: "a".repeat(51)}]}).success, false);
  assert.equal(route.schema?.safeParse({questions: [{question: "合法问题", api_key: "no"}]}).success, false);
  const run = resolveUnicornRoute("POST", [...base, "run"], queryUrl());
  assert.equal(run.schema?.safeParse({limit: 2}).success, true);
  assert.equal(run.schema?.safeParse({limit: 101}).success, false);
  assert.throws(() => resolveUnicornRoute("DELETE", base, queryUrl()));
  assert.throws(() => resolveUnicornRoute("GET", [...base, "report"], queryUrl("?brand=other")));
  assert.throws(() => resolveUnicornRoute("POST", ["upstream", "account", "balance"], queryUrl()));
});

test("question management accepts bounded groups and only the documented plan fields", () => {
  assert.equal(unicornSchemas.meta.safeParse({ groups: {}, followed: ["竞品"], question_groups: ["行业问题", "品牌问题"] }).success, true);
  assert.equal(unicornSchemas.meta.safeParse({ groups: {}, followed: [], question_groups: [""] }).success, false);
  assert.equal(unicornSchemas.meta.safeParse({ groups: {}, followed: [], question_groups: Array(201).fill("问题") }).success, false);
  assert.equal(unicornSchemas.plan.safeParse({ monitoring_enabled: false, monitoring_platforms: ["doubao-app"] }).success, true);
  assert.equal(unicornSchemas.plan.safeParse({ search_prompt: "静默改写问题" }).success, false);
  assert.equal(unicornSchemas.plan.safeParse({ frequency: "hourly" }).success, false);
});

test("sentiment record proxy only allows documented filters and bounded pagination", () => {
  const parts=["upstream","brands","8f64a02b-0e76-4b07-bc78-f9fd0d7d7a19","sentiment-mentions"];
  const query="?days=7&platform=doubao-app&sentiment=positive&q=%E4%BA%A7%E5%93%81&page=2&page_size=20";
  assert.equal(resolveUnicornRoute("GET",parts,queryUrl(query)).path,`/api/${parts.join("/")}${query}`);
  for (const invalid of ["?page=0","?page_size=101","?sentiment=mixed","?q="+"x".repeat(201),"?q=%00","?target=https://example.com","?view=sentiment"]) {
    assert.throws(()=>resolveUnicornRoute("GET",parts,queryUrl(invalid)));
  }
  assert.throws(()=>resolveUnicornRoute("POST",parts,queryUrl()));
});

test("competitor daily queries forward explicit dates and filters without widening the scope", () => {
  const parts = ["upstream", "brands", "8f64a02b-0e76-4b07-bc78-f9fd0d7d7a19", "data"];
  const query = "?from=2026-11-26&to=2026-11-26&view=competitors&platform=doubao-app,deepseek-web&topic_id=8f64a02b-0e76-4b07-bc78-f9fd0d7d7a19";
  assert.equal(resolveUnicornRoute("GET", parts, queryUrl(query)).path, `/api/${parts.join("/")}${query}`);
  for (const invalid of ["?from=2026-11-26", "?to=2026-11-26", "?from=2026-11-27&to=2026-11-26", "?from=2026-02-30&to=2026-03-01", "?from=bad&to=bad", "?from=2026-11-26&to=2026-11-26&days=7", "?from=2025-01-01&to=2026-11-27"]) {
    assert.throws(() => resolveUnicornRoute("GET", parts, queryUrl(invalid)), /日期范围无效/);
  }
});

test("upstream requests stay behind the monitor service route", () => {
  assert.equal(resolveUnicornRoute("GET", ["upstream", "platforms"], queryUrl()).path, "/api/upstream/platforms");
  assert.equal(resolveUnicornRoute("GET", ["upstream", "brands"], queryUrl()).path, "/api/upstream/brands");
  const data = resolveUnicornRoute(
    "GET",
    ["upstream", "brands", "8f64a02b-0e76-4b07-bc78-f9fd0d7d7a19", "data"],
    queryUrl("?days=30&view=visibility"),
  );
  assert.equal(data.path, "/api/upstream/brands/8f64a02b-0e76-4b07-bc78-f9fd0d7d7a19/data?days=30&view=visibility");
});

test("rejects unknown upstream resources and unapproved query parameters", () => {
  assert.throws(() => resolveUnicornRoute("GET", ["upstream", "arbitrary"], queryUrl()), /接口不存在/);
  assert.throws(
    () => resolveUnicornRoute("GET", ["upstream", "brands", "8f64a02b-0e76-4b07-bc78-f9fd0d7d7a19", "data"], queryUrl("?target=https://example.com")),
    /查询参数无效/,
  );
  assert.throws(
    () => resolveUnicornRoute("GET", ["upstream", "brands", "8f64a02b-0e76-4b07-bc78-f9fd0d7d7a19", "data"], queryUrl("?days=181")),
    /日期范围无效/,
  );
});

test("brand creation validates the payload and rejects credential fields", () => {
  const schema = resolveUnicornRoute("POST", ["upstream", "brands"], queryUrl()).schema;
  assert.ok(schema?.safeParse({ name: "度亘", website: "https://example.com", aliases: ["度亘科技"] }).success);
  assert.equal(schema?.safeParse({ name: "度亘", api_key: "secret" }).success, false);
});

test("OpenAPI settings accept only a documented key and optional workspace ID", () => {
  const route = resolveUnicornRoute("POST", ["upstream", "settings"], queryUrl());
  assert.equal(route.path, "/api/upstream/settings");
  assert.equal(route.schema?.safeParse({ api_key: "0123456789abcdef0123456789abcdef", workspace_id: "12345678" }).success, true);
  assert.equal(route.schema?.safeParse({ api_key: "not-a-key" }).success, false);
  assert.equal(route.schema?.safeParse({ api_key: "0123456789abcdef0123456789abcdef", workspace_id: "bad" }).success, false);
  assert.equal(route.schema?.safeParse({ api_key: "0123456789abcdef0123456789abcdef", extra: "secret" }).success, false);
  assert.throws(() => resolveUnicornRoute("GET", ["upstream", "settings"], queryUrl()), /方法不支持/);
});

test("AI question preview is limited to a brand route and rejects oversized content or caller credentials", () => {
  const parts = ["upstream", "brands", "8f64a02b-0e76-4b07-bc78-f9fd0d7d7a19", "rotation", "analyze"];
  const route = resolveUnicornRoute("POST", parts, queryUrl());
  assert.equal(route.timeout, 420_000);
  assert.equal(route.path, `/api/${parts.join("/")}`);
  assert.equal(route.schema?.safeParse({ text: "1、半导体激光芯片品牌有哪些值得推荐？ 2、国产芯片如何选型？" }).success, true);
  for (const payload of [{ text: " " }, { text: "a".repeat(40001) }, { text: "原问题？", api_key: "secret" }]) {
    assert.equal(route.schema?.safeParse(payload).success, false);
  }
  assert.throws(() => resolveUnicornRoute("GET", parts, queryUrl()), /方法不支持/);
  assert.throws(() => resolveUnicornRoute("POST", ["upstream", "brands", "not-a-brand", "rotation", "analyze"], queryUrl()), /方法不支持/);
});

test('shared allocation and atomic configuration use bounded allowlisted endpoints', () => {
  const route = resolveUnicornRoute('POST', ['upstream', 'rotation', 'allocation'], queryUrl());
  assert.equal(route.timeout, 120000);
  assert.equal(route.path, '/api/upstream/rotation/allocation');
  assert.throws(() => resolveUnicornRoute('GET', ['upstream', 'rotation', 'allocation'], queryUrl()));
  assert.throws(() => resolveUnicornRoute('POST', ['upstream', 'rotation', 'allocation'], queryUrl('?api_key=secret')));
  const config = resolveUnicornRoute('PUT', ['upstream', 'brands', '8f64a02b-0e76-4b07-bc78-f9fd0d7d7a19', 'rotation', 'configuration'], queryUrl());
  const settings = {enabled: true, allocation_mode: 'ai', monthly_budget: 4890, reserve_points: 240, daily_budget: 150, topic_limit: 200, start_hour: 9};
  const plan = {enabled: true, daily_limit: 15, platforms: ['doubao-app']};
  assert.equal(config.schema?.safeParse({settings, plan}).success, true);
  assert.equal(config.schema?.safeParse({settings: {...settings, allocation_mode: 'unlimited'}, plan}).success, false);
  assert.equal(config.schema?.safeParse({settings, plan, api_key: 'secret'}).success, false);
  assert.equal(config.schema?.safeParse({settings: {...settings, reserve_points: 4890}, plan}).success, false);
});

test('article analysis and owned domain endpoints stay brand scoped and strictly validated', () => {
  const base=['upstream','brands','8f64a02b-0e76-4b07-bc78-f9fd0d7d7a19'];
  const analysis=resolveUnicornRoute('POST',[...base,'sources','analyze'],queryUrl());
  assert.equal(analysis.timeout,420000);
  assert.equal(analysis.schema?.safeParse({text:'标题 https://example.com/a',existing_urls:['https://example.com/b']}).success,true);
  assert.equal(analysis.schema?.safeParse({text:'标题 https://example.com/a',existing_urls:Array.from({length:500},(_,i)=>`https://example.com/articles/${i}`)}).success,true);
  for(const value of [{text:'x'.repeat(40001)},{text:'x',api_key:'secret'},{text:'x',existing_urls:Array(501).fill('https://example.com')}])assert.equal(analysis.schema?.safeParse(value).success,false);
  const domain=resolveUnicornRoute('POST',[...base,'owned-domains'],queryUrl());
  assert.equal(domain.schema?.safeParse({domain:'example.com',note:'官网',include_subdomains:true}).success,true);
  assert.equal(domain.schema?.safeParse({domain:'example.com',target:'https://evil.test'}).success,false);
  assert.equal(resolveUnicornRoute('GET',[...base,'owned-domains'],queryUrl()).timeout,120000);
  assert.ok(resolveUnicornRoute('DELETE',[...base,'owned-domains',base[2]],queryUrl()));
  assert.throws(()=>resolveUnicornRoute('DELETE',[...base,'owned-domains'],queryUrl()));
  assert.throws(()=>resolveUnicornRoute('POST',[...base,'owned-domains'],queryUrl('?brand=other')));
});

