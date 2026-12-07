import copy
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch
from fastapi import HTTPException
from pydantic import ValidationError
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'services'/'monitor-service'))
from monitor_service.unicorn import Upstream, ReportInput
from monitor_service.reports import freeze_report, interval_periods, period_end, last_year, archive_observations, report_metadata


class ReportTests(unittest.TestCase):
    def test_library_summary_uses_frozen_samples_and_keeps_missing_distinct_from_zero(self):
        row={'id':'r','title':'归档报告','days':15,'created_at':'2026-12-01','report_type':'trend',
             'period':{'from':'2026-11-17','to':'2026-12-01'},
             'bundle':{'sentiment':{'health_score':82,'health_label':'良好','total':{'positive':8,'neutral':1,'negative':1,'total':10}}},
             'observations':[
                 {'date':'2026-12-01','question_id':'q1','platform':'doubao','mentioned_brands':[{'entity_name':'本品牌','is_our_brand':True,'rank_position':2},{'entity_name':'竞品','is_our_brand':False}]},
                 {'date':'2026-12-01','question_id':'q2','platform':'doubao-app','mentioned_brands':[]},
                 {'date':'2026-12-01','question_id':'q3','platform':'doubao-app'},
                 {'date':'2026-12-01','question_id':'outside','platform':'kimi-app','mentioned_brands':[]},
                 {'date':'2026-10-01','question_id':'old','platform':'doubao-app','mentioned_brands':[]}]}
        before=copy.deepcopy(row);meta=report_metadata(row);summary=meta['summary']
        self.assertEqual(summary['mention_rate'],50);self.assertEqual(summary['top3_rate'],50);self.assertEqual(summary['first_rate'],0)
        self.assertEqual(summary['snapshot_count'],3);self.assertEqual(summary['question_count'],3)
        self.assertEqual(summary['sov'],50);self.assertEqual(summary['platforms'],['doubao-app']);self.assertEqual(summary['health_score'],82)
        self.assertEqual(before,row);self.assertNotIn('observations',meta);self.assertNotIn('bundle',meta)
        empty=report_metadata({'bundle':{}})['summary'];self.assertIsNone(empty['mention_rate']);self.assertIsNone(empty['health_score']);self.assertIsNone(empty['sov'])

    def test_small_sentiment_sample_suppresses_health_score_in_new_and_legacy_summaries(self):
        row={'bundle':{'sentiment':{'health_score':100,'health_label':'口碑健康','total':{'positive':1,'neutral':0,'negative':0,'total':1}}},
             'summary':{'health_score':100,'health_label':'口碑健康'}}
        summary=report_metadata(row)['summary']
        self.assertIsNone(summary['health_score'])
        self.assertEqual(summary['health_label'],'样本不足')
        self.assertEqual(summary['sentiment_sample_count'],1)

    def test_compact_sov_summary_uses_the_same_entity_aliases_as_the_report(self):
        row={'brand':{'name':'度亘'},'period':{'from':'2026-12-01','to':'2026-12-01'},
             'bundle':{},'observations':[{'date':'2026-12-01','question_id':'q1','platform':'doubao-app',
                 'mentioned_brands':[{'entity_name':'度亘','is_our_brand':True},
                                     {'entity_name':'度亘核芯','is_our_brand':True},
                                     {'entity_name':'长光华芯','is_our_brand':False},
                                     {'entity_name':'苏州长光华芯','is_our_brand':False},
                                     {'entity_name':'Broadcom','is_our_brand':False},
                                     {'entity_name':'博通','is_our_brand':False}]}]}
        summary=report_metadata(row)['summary']
        self.assertAlmostEqual(summary['sov'],100/3)

    def test_old_report_index_preserves_full_window_and_frozen_summary(self):
        row={'days':30,'bundle':{'trend':[{'platform':'doubao','date':'2026-11-30','snapshot_count':10,'mention_rate_pct':20,'first_place_rate_pct':10,'top3_rate_pct':20},{'platform':'doubao-app','date':'2026-12-01','snapshot_count':10,'mention_rate_pct':60,'first_place_rate_pct':30,'top3_rate_pct':40}],
             'overview':{'topics':[{'topic_id':'t1','snapshot_count':20}]},'competitors':[{'is_our_brand':True,'mention_count':8}], 'competitor_summary':{'total_mentions':40}},
             'replay':{'topics':[{'snapshots':[{'mentioned_brands':[{'is_our_brand':True}]}]}]}}
        summary=report_metadata(row)['summary'];self.assertEqual(summary['snapshot_count'],20);self.assertEqual(summary['mention_rate'],40);self.assertEqual(summary['sov'],20);self.assertEqual(summary['question_count'],1)
        row['summary']=summary;row['bundle']={};self.assertEqual(report_metadata(row)['summary'],summary)

    def test_window_contract(self):
        for days in [1,7,14]:
            with self.assertRaises(ValidationError):ReportInput(title='x',days=days,report_type='trend')
        self.assertEqual(ReportInput(title='x',days=15).days,15)
        self.assertEqual(ReportInput(title='x',days=1,report_type='snapshot').days,1)
        with self.assertRaises(ValidationError):ReportInput(title='x',days=15,report_type='snapshot')
        for value in ['2026-12-02','2026-02-30','2026-1-1']:
            with self.assertRaises(HTTPException):period_end(value,date(2026,12,1))
        self.assertEqual(last_year(date(2024,2,29)),date(2023,2,28))

    def test_interval_buckets_never_shorter_than_fifteen_days(self):
        from datetime import timedelta
        for days in range(15,181):
            end=date(2026,12,1);start=end-timedelta(days=days-1);rows=interval_periods(start,end)
            self.assertEqual(rows[0]['from'],str(start));self.assertEqual(rows[-1]['to'],str(end))
            self.assertTrue(all((date.fromisoformat(r['to'])-date.fromisoformat(r['from'])).days+1>=15 for r in rows))

    def test_archives_preserve_stable_question_and_scope_without_counting_pending(self):
        with tempfile.TemporaryDirectory() as tmp:
            u=Upstream(Path(tmp));brand='brand';tenant=u.owner
            topic={'topic_id':'old-upstream-id','search_prompt':'原问题？','snapshots':[{'snapshot_id':'s1','platform':'doubao','raw_response':'真实回答','mentioned_brands':[]},{'snapshot_id':'pending','platform':'yuanbao','raw_response':''}]}
            evidence={'day':'2026-12-01','question_id':'local-1','question':'原问题？','topic':topic}
            u.put(tenant,brand,'rotation-evidence:job',evidence)
            u.put(tenant,brand,'replay:2026-12-01',{'date':'2026-12-01','topics':[topic]})
            u.put(tenant,'other','rotation-evidence:foreign',evidence)
            state={'questions':[{'id':'local-1','brand_id':brand,'question':'原问题？'}],'jobs':[]}
            rows,questions=archive_observations(u,tenant,brand,state)
            self.assertEqual(len(rows),1);self.assertEqual(rows[0]['question_id'],'local-1');self.assertEqual(rows[0]['platform'],'doubao-app')
            u.put(tenant,'','rotation:v1',state)
            def bundle(*args):return {'errors':{},'trend':[]}
            with patch.object(u,'bundle',side_effect=bundle),patch.object(u,'replay',side_effect=HTTPException(503,'unavailable')),patch.object(u,'brands',return_value=[{'id':brand,'name':'客户'}]),patch.object(u,'request') as paid:
                snapshot=freeze_report(u,tenant,brand,ReportInput(title='快照',days=1,report_type='snapshot'),date(2026,12,1))
                trend=freeze_report(u,tenant,brand,ReportInput(title='趋势',days=15),date(2026,12,1))
                self.assertEqual(len(snapshot['observations']),1);self.assertFalse(snapshot['comparisons'])
                self.assertEqual(trend['comparisons']['previous']['observations'],[])
                with self.assertRaises(HTTPException):freeze_report(u,tenant,brand,ReportInput(title='空期',days=1,report_type='snapshot',end_date='2026-11-01'),date(2026,12,1))
                paid.assert_not_called()
            self.assertIsNotNone(u.get(tenant,brand,'report:'+snapshot['id'])[0])


if __name__=='__main__':unittest.main()
