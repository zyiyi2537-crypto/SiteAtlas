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
