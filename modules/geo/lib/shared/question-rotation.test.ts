import assert from "node:assert/strict";
import test from "node:test";
import { rotationComparisons, renderRotationReport, type RotationReport } from "./question-rotation";

test("rotation report compares stable local IDs and identical platforms across recreated topics", () => {
  const report = {brand_id: "b", generated_at: "2026-12-01", questions: [], methodology: "只对比同题同平台", observations: [
    {job: {completed_at: "2026-12-01"}, evidence: {question_id: "local", question: "<script>alert(1)</script>", day: "2026-12-01", topic: {snapshots: [{snapshot_id: "new", platform: "doubao-app", raw_response: "<script>bad</script>", mentioned_brands: [{is_our_brand: true, rank_position: 2, entity_name: "品牌"}], citations: [{source_url: "javascript:alert(1)"}]}]}}},
    {job: {completed_at: "2026-11-01"}, evidence: {question_id: "local", question: "原始问题", day: "2026-11-01", topic: {snapshots: [{snapshot_id: "old", platform: "doubao-app", mentioned_brands: []}]}}},
    {job: {completed_at: "2026-11-30"}, evidence: {question_id: "other", question: "别的问题", day: "2026-11-30", topic: {snapshots: [{snapshot_id: "unrelated", platform: "doubao-app"}]}}},
  ]} as unknown as RotationReport;
  const row = rotationComparisons(report)[0];
  assert.equal(row.previousDay, "2026-11-01");
  assert.equal(row.previousMention, false);
  const html = renderRotationReport(report);
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes('href="javascript:'));
});

test('legacy rotation export displays a product once and keeps all of its original responses', () => {
  const snapshot = (platform:string,raw_response:string,rank_position?:number) => ({
    snapshot_id:raw_response,platform,raw_response,mentioned_brands:rank_position ? [{entity_name:'品牌',is_our_brand:true,rank_position}] : []});
  const round = (day:string,snapshots:ReturnType<typeof snapshot>[]) => ({job:{id:day,completed_at:day},
    evidence:{question_id:'q',question:'问题',day,topic:{snapshots}}});
  const report = {generated_at:'2026-12-03',questions:[],methodology:'',observations:[
    round('2026-12-01',[snapshot('doubao-web','早期回答')]),
    round('2026-12-02',[snapshot('doubao-app','第二轮',4)]),
    round('2026-12-03',[snapshot('doubao-app','原文一',2),snapshot('doubao-web','原文二',1.5),snapshot('kimi','无关原文')]),
  ]} as unknown as RotationReport;
  const rows = rotationComparisons(report);
  assert.equal(rows.length,3);
  assert.equal(rows[0].rank,2);
  assert.equal(rows[0].previousRank,4);
  assert.equal(rows[1].previousMention,false);
  const html = renderRotationReport(report);
  for (const value of ['豆包','原文一','原文二','最佳第 2 位','4条平台回答']) assert.ok(html.includes(value));
  assert.doesNotMatch(html,/doubao-(app|web)|无关原文|kimi/);
});
