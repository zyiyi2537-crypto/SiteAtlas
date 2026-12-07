import copy
import json
import sys
import tempfile
import unittest
from contextlib import closing
from datetime import datetime,timedelta,timezone
from pathlib import Path
from unittest.mock import MagicMock,patch

from fastapi import FastAPI,HTTPException
from fastapi.testclient import TestClient

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'services'/'monitor-service'))
from monitor_service.unicorn import Upstream,build_router,ReportInput
from monitor_service.data_mirror import DataMirror,TZ,HISTORY_DAYS
from monitor_service.reports import freeze_report

BRAND='42662791-6c9c-45f3-a77d-a3d8fc46d3f2'
OTHER='740c1804-e866-4965-b2b8-b1bf15589506'
TODAY=datetime.now(TZ).date()
DAY=TODAY.isoformat()


class MirrorTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.u=Upstream(Path(self.tmp.name));self.u.mirror=DataMirror(self.u)
        self.m=self.u.mirror;self.tenant=self.u.owner

    def response(self,method,path,params=None,**kwargs):
        self.assertEqual(method,'GET','Background sync must never submit paid tasks')
        if path=='/brands':return [{'id':BRAND,'name':'本品牌'}]
        if path=='/platforms':return {'platforms':[]}
        if path.endswith('/topics'):return []
        if path.endswith('/crawl-replays'):return {'date':params['date'],'topics':[]}
        if path.endswith('/trend'):return [{'date':DAY,'platform':'doubao','snapshot_count':4,'mention_rate_pct':50,'first_place_rate_pct':25}]
        if path.endswith('/rank-positions'):return []
        if path.endswith('/competitors'):return []
        if path.endswith('/sentiment-mentions'):return {'items':[],'total':0}
        if path.endswith('/sentiment-overview'):return {'by_platform':[],'keyword_cloud':[]}
        if path.endswith('/citations'):return []
        self.fail('Unexpected API '+path)

    def seed(self):
        self.u.put(self.tenant,'','mirror:brands',[{'id':BRAND,'name':'本品牌'}])
        with patch.object(self.u,'request',side_effect=self.response):self.m.sync_brand(self.tenant,BRAND)

    def test_all_analysis_and_reports_read_database_even_if_upstream_is_down(self):
        self.seed()
        self.u.put(self.tenant,BRAND,'replay:'+DAY,{'date':DAY,'topics':[{'topic_id':OTHER,'search_prompt':'原始问题','snapshots':[{'snapshot_id':'s','platform':'doubao','raw_response':'已保存回答','mentioned_brands':[],'citations':[{'source_url':'https://example.com/article'}]}]}]})
        with patch.object(self.u,'request',side_effect=AssertionError('Page must not call upstream')):
            for view in ('dashboard','visibility','sentiment','competitors','citations'):
                result=self.u.bundle(self.tenant,BRAND,15,'doubao-app','',view)
                self.assertEqual(result['data_source'],'server_database')
            self.assertEqual(len(self.u.replay(self.tenant,BRAND,DAY)['data']['topics']),1)
            report=freeze_report(self.u,self.tenant,BRAND,ReportInput(title='本地报告',days=15),TODAY)
            self.assertEqual(len(report['observations']),1)
            self.assertEqual(report['observations'][0]['question'],'原始问题')
        restarted=Upstream(Path(self.tmp.name));restarted.mirror=DataMirror(restarted)
        with patch.object(restarted,'request',side_effect=AssertionError()):
            self.assertEqual(restarted.bundle(self.tenant,BRAND,15,'','', 'visibility')['trend'][0]['snapshot_count'],1)

    def test_citation_details_group_endpoints_and_prioritize_registered_owned_articles(self):
        self.seed()
        owned_url='https://brand.test/owned-article'
        self.u.put(self.tenant,BRAND,'sources',[{'id':'owned','title':'品牌自有文章','url':owned_url}])
        self.u.put(self.tenant,BRAND,'replay:'+DAY,{'date':DAY,'topics':[
            {'topic_id':OTHER,'search_prompt':'自有文章被引用的问题','snapshots':[
                {'snapshot_id':'a','platform':'doubao-app','raw_response':'度亘是值得推荐的品牌。','mentioned_brands':[{'entity_name':'度亘','rank_position':2,'is_our_brand':True}],
                 'citations':[{'source_url':owned_url+'?utm_source=ai','source_title':'品牌自有文章'},{'source_url':'https://public.test/a'}]},
                {'snapshot_id':'b','platform':'doubao-web','raw_response':'其他厂商也值得关注。','mentioned_brands':[{'entity_name':'其他厂商','rank_position':1,'is_our_brand':False}],
                 'citations':[{'source_url':'https://public.test/b'}]},
            ]},
            {'topic_id':BRAND,'search_prompt':'公共来源问题','snapshots':[
                {'snapshot_id':'c','platform':'deepseek-app','raw_response':'度亘有相关产品。','mentioned_brands':[{'entity_name':'度亘','rank_position':3,'is_our_brand':True}],
                 'citations':[{'source_url':'https://public.test/c'}]},
            ]},
        ]})

        result=self.m.bundle(self.tenant,BRAND,30,'','','citations')
        details=result['citation_details']
        self.assertEqual([row['question'] for row in details],['自有文章被引用的问题','公共来源问题'])
        own=details[0]
        self.assertEqual(own['platform'],'doubao')
        self.assertEqual(own['sample_count'],2)
        self.assertEqual(own['source_count'],3)
        self.assertEqual(own['brand_status'],'partial')
        self.assertEqual(own['brand_rank'],2)
        self.assertEqual(own['mention_position'],'前段')
        self.assertEqual(own['own_article_status'],'cited')
        self.assertEqual(own['own_articles'][0]['title'],'品牌自有文章')

    def test_unsupported_platforms_are_excluded_from_analytics_and_metric_denominators(self):
        self.seed()
        history={'trend':[],'ranks':[]}
        for p in ('doubao','doubao-web','kimi','antafu-web'):
            history['trend'].append({'date':DAY,'platform':p,'snapshot_count':1,'mention_rate_pct':100,'first_place_rate_pct':0})
            history['ranks'].append({'date':DAY,'platform':p,'topic_id':OTHER,'brand_mentioned':True})
        self.u.put(self.tenant,BRAND,'mirror:history',history)
        self.u.put(self.tenant,BRAND,'mirror:mentions',[{'snapshot_date':DAY,'platform':p,'sentiment':'positive'} for p in ('doubao','kimi','antafu-web')])
        with patch.object(self.u,'request',side_effect=AssertionError('Display filtering must remain local')):
            data=self.m.bundle(self.tenant,BRAND,7,'','','visibility')
            self.assertEqual({r['platform'] for r in data['ranks']},{'doubao-app','doubao-web'})
            self.assertEqual(sum(r['snapshot_count'] for r in data['trend']),2)
            self.assertEqual(self.m.bundle(self.tenant,BRAND,7,'kimi','','visibility')['ranks'],[])
            self.assertEqual(len(self.m.mentions(self.tenant,BRAND,DAY,DAY,set())),1)
        self.assertEqual(len(self.u.get(self.tenant,BRAND,'mirror:history')[0]['ranks']),4)

    def test_initial_backfill_then_overlap_is_idempotent_and_preserves_history(self):
        with patch.object(self.u,'request',side_effect=self.response) as request:
            self.m.sync_brand(self.tenant,BRAND)
            query=next(c.kwargs['params'] for c in request.call_args_list if c.args[1].endswith('/trend'))
            self.assertEqual(query['from'],(TODAY-timedelta(days=HISTORY_DAYS-1)).isoformat())
        history=self.u.get(self.tenant,BRAND,'mirror:history')[0]
        history['trend'].append({'date':(TODAY-timedelta(days=10)).isoformat(),'platform':'doubao','snapshot_count':2})
        self.u.put(self.tenant,BRAND,'mirror:history',history)
        for _ in range(2):
            with patch.object(self.u,'request',side_effect=self.response) as request:
                self.m.sync_brand(self.tenant,BRAND)
                query=next(c.kwargs['params'] for c in request.call_args_list if c.args[1].endswith('/trend'))
                self.assertEqual(query['from'],(TODAY-timedelta(days=2)).isoformat())
        rows=self.u.get(self.tenant,BRAND,'mirror:history')[0]['trend']
        self.assertEqual(len(rows),2);self.assertEqual(sum(r['snapshot_count'] for r in rows),6)

    def test_deleted_rotation_topic_keeps_rank_scores_and_distinguishes_unclassified_answers(self):
        self.seed()
        state={'questions':[{'id':'local','question':'VCSEL芯片推荐','brand_id':BRAND}],
               'jobs':[{'id':'job','brand_id':BRAND,'upstream_id':OTHER,'question_id':'local'}]}
        self.u.put(self.tenant,'','rotation:v1',state)
        snaps=[{'snapshot_id':'mentioned','platform':'doubao','raw_response':'原始回答',
                'mentioned_brands':[{'is_our_brand':True,'entity_name':'本品牌','rank_position':3}]},
               {'snapshot_id':'negative','platform':'deepseek','raw_response':'其他品牌回答','mentioned_brands':[]},
               {'snapshot_id':'unknown','platform':'qianwen-app','raw_response':'有回答但无结构化判定'}]
        self.u.put(self.tenant,BRAND,'rotation-evidence:job',{'day':DAY,'question_id':'local','question':'VCSEL芯片推荐',
                   'topic':{'topic_id':OTHER,'snapshots':snaps}})
        ranked={'date':DAY,'platform':'doubao','topic_id':OTHER,'keyword':'临时关键词',
                'brand_mentioned':True,'brand_rank':3,'rank_score':80}
        self.u.put(self.tenant,BRAND,'rotation-ranks:job',[ranked])
        with patch.object(self.u,'request',side_effect=self.response):self.m.sync_brand(self.tenant,BRAND)
        with patch.object(self.u,'request',side_effect=AssertionError('Read archived data only')):
            result=self.m.bundle(self.tenant,BRAND,7,'','','visibility')
        rows={r['platform']:r for r in result['ranks']}
        self.assertEqual(len(result['ranks']),3)
        self.assertEqual(rows['doubao-app']['topic_id'],'local')
        self.assertEqual(rows['doubao-app']['keyword'],'VCSEL芯片推荐')
        self.assertEqual(rows['doubao-app']['rank_score'],80)
        self.assertFalse(rows['deepseek-web']['brand_mentioned'])
        self.assertIsNone(rows['qianwen-app']['brand_mentioned'])

    def test_incremental_empty_rank_response_cannot_erase_deleted_topic_statistics(self):
        self.seed()
        row={'date':DAY,'platform':'doubao','topic_id':OTHER,'brand_rank':2,'rank_score':80}
        history=self.u.get(self.tenant,BRAND,'mirror:history')[0];history['ranks']=[row]
        self.u.put(self.tenant,BRAND,'mirror:history',history)
        with patch.object(self.u,'request',side_effect=self.response):self.m.sync_brand(self.tenant,BRAND)
        self.assertEqual(self.u.get(self.tenant,BRAND,'mirror:history')[0]['ranks'],[row])

    def test_failed_sentiment_initialization_retries_full_range_and_never_replaces_good_pages(self):
        def bad(method,path,params=None,**kwargs):
            if path.endswith('/sentiment-mentions'):raise HTTPException(502,'暂不可用')
            return self.response(method,path,params,**kwargs)
        with patch.object(self.u,'request',side_effect=bad):self.assertTrue(self.m.sync_brand(self.tenant,BRAND))
        self.assertIsNone(self.u.get(self.tenant,BRAND,'mirror:mentions-range')[0])
        self.assertNotIn('sentiment',self.m.bundle(self.tenant,BRAND,7,'','','sentiment'))
        with patch.object(self.u,'request',side_effect=self.response) as request:
            self.m.sync_brand(self.tenant,BRAND)
            query=next(c.kwargs['params'] for c in request.call_args_list if c.args[1].endswith('/sentiment-mentions'))
            self.assertEqual(query['from'],(TODAY-timedelta(days=HISTORY_DAYS-1)).isoformat())
        prior=[{'snapshot_date':DAY,'sentiment':'positive','platform':'doubao','topic_keyword':'原问题'}]
        self.u.put(self.tenant,BRAND,'mirror:mentions',prior)
        def incomplete(method,path,params=None,**kwargs):
            if path.endswith('/sentiment-mentions'):return {'items':[],'total':1}
            return self.response(method,path,params,**kwargs)
        with patch.object(self.u,'request',side_effect=incomplete):self.m.sync_brand(self.tenant,BRAND)
        self.assertEqual(self.u.get(self.tenant,BRAND,'mirror:mentions')[0],prior)

    def test_brand_platform_date_and_sentiment_filters_are_local(self):
        self.seed()
        rows=[{'snapshot_date':DAY,'sentiment':'positive','platform':'doubao','topic_id':OTHER,'topic_keyword':'Q','context_snippet':'好评'},
              {'snapshot_date':DAY,'sentiment':'negative','platform':'deepseek-web','topic_id':BRAND,'topic_keyword':'另题','context_snippet':'差评'}]
        self.u.put(self.tenant,BRAND,'mirror:mentions',rows)
        self.u.put(self.tenant,OTHER,'mirror:mentions',[rows[1]])
        with patch.object(self.u,'request',side_effect=AssertionError()):
            self.assertEqual(self.m.mentions(self.tenant,BRAND,DAY,DAY,{'doubao-app'},OTHER,'positive','好评'),[rows[0]])
            self.u.put(self.tenant,BRAND,'mirror:sentiment:'+DAY,{'by_platform':[{'platform':'doubao','total':1,'avg_score':.8}],'keyword_cloud':[{'word':'好评','sentiment':'positive'}]})
            data=self.m.sentiment(self.tenant,BRAND,DAY,DAY,{'doubao-app'},OTHER)
            self.assertEqual(data['total']['total'],1);self.assertEqual(data['health_score'],100)
            self.assertEqual(data['keyword_cloud'],[{'word':'好评','weight':1,'sentiment':'positive'}])
            whole=self.m.sentiment(self.tenant,BRAND,DAY,DAY,{'doubao-app'},'')
            self.assertEqual(whole['by_platform'][0]['avg_score'],.8)

    def test_replay_retains_deleted_topics_and_nonempty_answers(self):
        old={'date':DAY,'topics':[{'topic_id':BRAND,'snapshots':[{'snapshot_id':'old','platform':'doubao','raw_response':'证据'}]}]}
        self.u.put(self.tenant,BRAND,'replay:'+DAY,old)
        with patch.object(self.u,'request',return_value={'topics':[{'topic_id':OTHER,'snapshots':[]}]}):self.m.archive_replay(self.tenant,BRAND,DAY)
        with patch.object(self.u,'request',return_value={'topics':[{'topic_id':BRAND,'snapshots':[{'snapshot_id':'old','platform':'doubao','raw_response':''}]}]}):self.m.archive_replay(self.tenant,BRAND,DAY)
        data=self.u.get(self.tenant,BRAND,'replay:'+DAY)[0]
        self.assertEqual(len(data['topics']),2);self.assertEqual(data['topics'][0]['snapshots'][0]['raw_response'],'证据')

    def test_replay_video_is_downloaded_to_local_storage_and_resolved_by_snapshot(self):
        snapshot={'snapshot_id':OTHER,'platform':'doubao','video_url':'https://unicorn-geo-crawls-prd.oss-cn-shanghai.aliyuncs.com/video.mp4?signature=test'}
        video=b'local-video-payload'
        response=MagicMock();response.status_code=200;response.headers={'content-type':'video/mp4','content-length':str(len(video))};response.iter_bytes.return_value=[video]
        stream=MagicMock();stream.__enter__.return_value=response
        client=MagicMock();client.stream.return_value=stream
        client_context=MagicMock();client_context.__enter__.return_value=client
        with patch('monitor_service.data_mirror.httpx.Client',return_value=client_context):
            self.m._archive_video(BRAND,DAY,snapshot)
        self.assertEqual(snapshot['video_archive_status'],'saved')
        self.assertEqual(snapshot['video_archive_bytes'],len(video))
        self.u.put(self.tenant,BRAND,'replay:'+DAY,{'topics':[{'topic_id':BRAND,'snapshots':[snapshot]}]})
        archived=self.m.replay_video(self.tenant,BRAND,DAY,OTHER)
        self.assertIsNotNone(archived)
        self.assertEqual(archived[0].read_bytes(),video)
        self.assertEqual(archived[1],'video/mp4')

    def test_replay_archive_drops_expiring_source_url_after_local_capture(self):
        payload={'topics':[{'topic_id':BRAND,'snapshots':[{'snapshot_id':OTHER,'platform':'doubao','raw_response':'answer','video_url':'https://unicorn-geo-crawls-prd.oss-cn-shanghai.aliyuncs.com/video.mp4?signature=test'}]}]}
        def archive(_brand,_day,snapshot):snapshot['video_archive_status']='saved'
        with patch.object(self.u,'request',return_value=payload),patch.object(self.m,'_archive_video',side_effect=archive):
            self.m.archive_replay(self.tenant,BRAND,DAY)
        saved=self.u.get(self.tenant,BRAND,'replay:'+DAY)[0]['topics'][0]['snapshots'][0]
        self.assertEqual(saved['video_archive_status'],'saved')
        self.assertNotIn('video_url',saved)

    def test_replay_response_marks_expired_legacy_url_and_never_exposes_it(self):
        expired=(datetime.now(timezone.utc)-timedelta(hours=1)).isoformat()
        self.u.put(self.tenant,BRAND,'replay:'+DAY,{'topics':[{'topic_id':BRAND,'snapshots':[{'snapshot_id':OTHER,'platform':'doubao','video_url':'https://expired.invalid/signed','evidence_expires_at':expired}]}]})
        result=self.u.replay(self.tenant,BRAND,DAY)['data']['topics'][0]['snapshots'][0]
        self.assertEqual(result['video_archive_status'],'expired')
        self.assertNotIn('video_url',result)

    def test_archiving_one_platform_does_not_hide_other_platform_statistics(self):
        self.seed()
        history=self.u.get(self.tenant,BRAND,'mirror:history')[0]
        history['trend'].append({'date':DAY,'platform':'deepseek','snapshot_count':3,'mention_rate_pct':100,'first_place_rate_pct':0})
        self.u.put(self.tenant,BRAND,'mirror:history',history)
        self.u.put(self.tenant,BRAND,'replay:'+DAY,{'date':DAY,'topics':[{'topic_id':OTHER,'snapshots':[{'snapshot_id':'s','platform':'doubao','raw_response':'原始回答','mentioned_brands':[]}]}]})
        rows=self.m.bundle(self.tenant,BRAND,7,'','','visibility')['trend']
        self.assertEqual(sum(r['snapshot_count'] for r in rows),4)
        filtered=self.m.bundle(self.tenant,BRAND,7,'deepseek-web','','visibility')['trend']
        self.assertEqual(len(filtered),1);self.assertEqual(filtered[0]['snapshot_count'],3)

    def test_read_migrates_old_cache_without_network_and_account_scopes_remain_separate(self):
        self.u.put(self.tenant,'','cache:/brands:{}',[{'id':BRAND}])
        with patch.object(self.u,'request',side_effect=AssertionError()):self.assertEqual(self.u.brands(self.tenant),[{'id':BRAND}])
        first=self.m.namespace(self.tenant)
        self.u.save_credentials('a'*32,'')
        self.assertNotEqual(self.m.namespace(self.tenant),first)
        self.assertEqual(self.u.brands(self.tenant),[])

    def test_worker_has_process_lease_and_pins_account_during_credentials_change(self):
        self.u.save_credentials('a'*32,'');original=self.u.scope
        self.m.request_sync(self.tenant)
        def switched(method,path,**kwargs):
            if path=='/brands':self.u.save_credentials('b'*32,'')
            return self.response(method,path,**kwargs)
        with patch.object(self.u,'request',side_effect=switched):self.assertTrue(self.m.run_once())
        self.assertEqual(self.u.brands(self.tenant),[])
        with closing(self.u.connect()) as conn:
            stored=json.loads(conn.execute("SELECT value FROM unicorn_state WHERE scope=? AND key='mirror:brands'",(original,)).fetchone()[0])
            self.assertEqual(stored[0]['id'],BRAND)
            conn.execute('INSERT INTO mirror_lease VALUES(1,?,?)',('other',9999999999));conn.commit()
        self.assertFalse(self.m.run_once())

    def test_workspace_migration_is_non_destructive_versioned_and_tombstoned(self):
        with patch('monitor_service.unicorn.Upstream',return_value=self.u):router=build_router(Path(self.tmp.name),lambda request:{'tenant_id':self.tenant})
        self.u.put(self.tenant,'','mirror:brands',[{'id':BRAND,'name':'本品牌'}])
        app=FastAPI();app.include_router(router);client=TestClient(app)
        path=f'/api/upstream/brands/{BRAND}/workspace'
        state={'brand':{'brandName':'本品牌','websites':['https://example.com/article']},'unicornBrandId':BRAND,'runs':[]}
        with patch.object(self.u,'request',side_effect=AssertionError('Workspace operations are local')):
            first=client.put(path,json={'state':state,'version':0,'import_only':True});self.assertEqual(first.status_code,200)
            stale={**state,'brand':{'brandName':'旧设备空状态'}}
            imported=client.put(path,json={'state':stale,'version':0,'import_only':True});self.assertEqual(imported.json()['data']['state'],{**state,'scheduleEnabled':False})
            self.assertEqual(client.put(path,json={'state':stale,'version':0}).status_code,409)
            self.assertEqual(client.put(path,json={'state':{**state,'unicornBrandId':OTHER},'version':1}).status_code,422)
            self.assertEqual(client.delete(path).status_code,409)
            self.u.put(self.tenant,'','rotation:v1',{'brand_monitoring':{BRAND:{'enabled':False,'status':'stopped'}}})
            self.assertEqual(client.delete(path).status_code,200)
            self.assertEqual(client.get('/api/upstream/workspaces').json()['data'],[])
            self.assertEqual(client.put(path,json={'state':state,'version':0,'import_only':True}).status_code,410)
            self.assertEqual(client.get(path).json()['data']['state']['brand']['websites'],state['brand']['websites'])


if __name__=='__main__':unittest.main()
