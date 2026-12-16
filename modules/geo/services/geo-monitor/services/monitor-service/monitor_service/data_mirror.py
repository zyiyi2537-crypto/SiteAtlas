"""Durable read replica. API handlers never wait for the external analytics API."""
from __future__ import annotations

import copy
import hashlib
import json
import logging
import os
import re
import shutil
import threading
import time
from collections import Counter, defaultdict
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException

TZ = timezone(timedelta(hours=8))
LOGGER = logging.getLogger(__name__)
HISTORY_DAYS = 180
LEASE_SECONDS = 90
REPLAY_VIDEO_HOSTS = {'unicorn-geo-crawls-prd.oss-cn-shanghai.aliyuncs.com'}
# G-5: screenshots arrive as screenshot_url on the same replay payload and
# are archived with the video pattern (same hosts, budgets and statuses);
# the stored file extension follows the served image content type.
REPLAY_SCREENSHOT_CONTENT_TYPES = {'image/png':'.png','image/jpeg':'.jpg','image/webp':'.webp','image/gif':'.gif'}
REPLAY_SCREENSHOT_EXTENSIONS = tuple(REPLAY_SCREENSHOT_CONTENT_TYPES.values())
MAX_REPLAY_VIDEO_BYTES = 256 * 1024 * 1024
MAX_REPLAY_ARCHIVE_BYTES_PER_BRAND = 2 * 1024 * 1024 * 1024
MIN_FREE_DISK_BYTES = 1024 * 1024 * 1024
from .answer_archive import PLATFORMS as SUPPORTED_PLATFORMS, normalize, valid_rank, archive_observations, mention_status

# G-19 dataset states at the mirror egress. Every dataset the mirror hands
# to analysis/reporting carries one explicit state, so an empty collection
# is never again mistaken for a verified zero (or for "not mentioned"):
# - synced_with_data: a sync wrote the dataset and it has rows.
# - synced_empty: a sync wrote the dataset and it is verified empty.
# - not_synced: no sync has completed for this brand yet.
# - partial: the latest sync completed with errors; some datasets may lag.
# - missing: a sync completed but this dataset is absent (expected data
#   that should be there is not).
DATASET_SYNCED_WITH_DATA = 'synced_with_data'
DATASET_SYNCED_EMPTY = 'synced_empty'
DATASET_NOT_SYNCED = 'not_synced'
DATASET_PARTIAL = 'partial'
DATASET_MISSING = 'missing'
DATASET_STATES = (DATASET_SYNCED_WITH_DATA, DATASET_SYNCED_EMPTY, DATASET_NOT_SYNCED, DATASET_PARTIAL, DATASET_MISSING)


def stamp(): return datetime.now(timezone.utc).isoformat()
def number(value): return isinstance(value,(float,int)) and not isinstance(value,bool)
def mean(rows,field,weight):
    valid=[r for r in rows if number(r.get(field)) and r.get(weight,0)>0]
    count=sum(r[weight] for r in valid)
    return sum(r[field]*r[weight] for r in valid)/count if count else None


def citation_detail_rows(observations,citations,sources,owned_rules):
    from .owned_sources import article_key

    source_by_key={article_key(row.get('url','')):row for row in sources
                   if row.get('confirmed', row.get('origin') != 'owned-domain') and article_key(row.get('url',''))}

    grouped=defaultdict(list)
    for row in observations:
        product=normalize(row.get('platform','')).split('-',1)[0]
        if product not in {'deepseek','doubao','yuanbao','wenxin','qianwen'}:
            continue
        grouped[(row.get('question_id',''),product)].append(row)

    details=[]
    for (topic_id,product),items in grouped.items():
        items.sort(key=lambda row:(row.get('date',''),row.get('snapshot_id','')))
        mentions=[]
        ranks=[]
        located=[]
        source_keys=set()
        own_articles={}
        reported=[]
        for row in items:
            entities=row.get('mentioned_brands')
            mentioned = mention_status(row)
            own = [e for e in entities if isinstance(e, dict) and e.get('is_our_brand') is True] if mentioned else []
            if mentioned is not None:
                mentions.append(mentioned)
            for entity in own:
                position=entity.get('rank_position')
                if valid_rank(position):
                    ranks.append(position)
            response=(row.get('raw_response') or '').casefold()
            if own and response:
                for entity in own:
                    name=str(entity.get('entity_name') or '').strip().casefold()
                    index=response.find(name) if name else -1
                    if index>=0:
                        located.append((row.get('date',''),index/max(1,len(response))))
                        break

            answer_citations=row.get('citations')
            reported.append(isinstance(answer_citations,list))
            for citation in (answer_citations if isinstance(answer_citations,list) else []):
                if not isinstance(citation, dict):
                    continue
                url=citation.get('source_url','')
                key=article_key(url)
                if not key:
                    continue
                source_keys.add(key)
                owned=key in source_by_key
                if owned:
                    registered=source_by_key.get(key,{})
                    own_articles[key]={
                        'title':citation.get('source_title') or registered.get('title') or url,
                        'url':url,
                    }

        known=set(mentions)
        brand_status='partial' if len(known)>1 else 'mentioned' if True in known else 'not_mentioned' if False in known else 'unknown'
        latest_position=max(located,key=lambda value:value[0])[1] if located else None
        mention_position=('前段' if latest_position<1/3 else '主体' if latest_position<2/3 else '后段') if latest_position is not None else ('未定位' if True in known else None)
        if own_articles:
            own_article_status='cited'
        elif not sources and not owned_rules:
            own_article_status='not_configured'
        elif not all(reported):
            own_article_status='pending'
        else:
            own_article_status='not_cited'
        source_integrity='reported' if reported and all(reported) else 'partial' if any(reported) else 'unreported'
        details.append({
            'topic_id':topic_id,
            'question':items[-1].get('question') or '未命名问题',
            'topic_type':items[-1].get('topic_type'),
            'platform':product,
            'brand_status':brand_status,
            'brand_rank':min(ranks) if ranks else None,
            'mention_position':mention_position,
            'own_articles':list(own_articles.values()),
            'own_article_status':own_article_status,
            'source_integrity':source_integrity,
            'source_count':len(source_keys),
            'sample_count':len(items),
            'latest_date':items[-1].get('date',''),
            'status':'completed',
        })

    details.sort(key=lambda row:(row['question'],row['platform']))
    details.sort(key=lambda row:row['latest_date'],reverse=True)
    details.sort(key=lambda row:not bool(row['own_articles']))
    return details


class DataMirror:
    def __init__(self, upstream):
        self.u=upstream
        self.wake=threading.Event();self.stop=threading.Event();self.thread=None
        self.lease_owner=None
        self.loop_error=''
        self.loop_error_at=None
        with closing(upstream.connect()) as conn,conn:
            conn.execute('CREATE TABLE IF NOT EXISTS mirror_tasks(scope TEXT,tenant TEXT,brand TEXT,requested REAL,next_at REAL,PRIMARY KEY(scope,tenant,brand))')
            conn.execute('CREATE TABLE IF NOT EXISTS mirror_lease(id INTEGER PRIMARY KEY,owner TEXT,expires REAL)')

    def namespace(self, tenant):
        with self.u._sources_lock:
            row,_=self.u.get(tenant,'','browser-cache-namespace')
            if not row:
                row=str(uuid4());self.u.put(tenant,'','browser-cache-namespace',row)
            return row

    def request_sync(self,tenant,brand='',force=False):
        self.u.reload_config()
        with closing(self.u.connect()) as conn,conn:
            conn.execute('INSERT INTO mirror_tasks VALUES(?,?,?,?,?) ON CONFLICT(scope,tenant,brand) DO UPDATE SET requested=excluded.requested,next_at=CASE WHEN ? THEN 0 ELSE mirror_tasks.next_at END',
                         (self.u.scope,tenant,brand,time.time(),0,int(force)))
        self.wake.set()

    def status(self,tenant,brand=''):
        row,_=self.u.get(tenant,brand,'mirror:status')
        return {**(row or {'state':'pending','synced_at':None,'error':'','history_days':HISTORY_DAYS}),
                'worker_error':self.loop_error,'worker_error_at':self.loop_error_at,
                'worker_alive':bool(self.thread and self.thread.is_alive())}

    def queue_status(self, tenant):
        now=time.time()
        with closing(self.u.connect()) as conn:
            rows=conn.execute('SELECT requested,next_at FROM mirror_tasks WHERE scope=? AND tenant=?',
                              (self.u.scope,tenant)).fetchall()
        return {'pending':len(rows),
                'oldest_wait_seconds':max((max(0,int(now-row[0])) for row in rows),default=0),
                'next_in_seconds':min((max(0,int(row[1]-now)) for row in rows),default=None)}

    def brand_alerts(self, tenant):
        # Read compact per-brand sync checkpoints, never scan recordings on a browser request.
        with closing(self.u.connect()) as conn:
            rows = conn.execute("""SELECT json_extract(brand.value, '$.name'), state.value
                FROM unicorn_state catalog, json_each(catalog.value) brand
                JOIN unicorn_state state ON state.scope=catalog.scope AND state.tenant=catalog.tenant
                     AND state.brand=json_extract(brand.value, '$.id') AND state.key='mirror:status'
                WHERE catalog.scope=? AND catalog.tenant=? AND catalog.brand='' AND catalog.key='mirror:brands'""",
                (self.u.scope, tenant)).fetchall()
        alerts = []
        for name, raw in rows:
            status = json.loads(raw)
            size = status.get('recording_bytes')
            low_space = size is not None and size + MAX_REPLAY_VIDEO_BYTES > MAX_REPLAY_ARCHIVE_BYTES_PER_BRAND
            if status.get('error') or low_space or status.get('consecutive_failures'):
                alerts.append({'name': name, 'error': status.get('error', ''),
                               'last_success_at': status.get('last_success_at'),
                               'consecutive_failures': status.get('consecutive_failures', 0),
                               'low_recording_space': low_space, 'recording_bytes': size})
        return alerts

    def _recording_bytes(self, brand):
        if not re.fullmatch(r'[0-9a-fA-F-]{36}', brand):
            return None
        try:
            return sum(p.stat().st_size for p in (self.u.db.parent / 'replay-media' / brand).rglob('*')
                       if p.is_file() and not p.is_symlink() and p.suffix.lower() in ('.mp4', '.webm', '.mov'))
        except OSError as exc:
            LOGGER.warning('Recording usage unavailable: %s', type(exc).__name__)
            return None

    def read(self,tenant,brand,key,default):
        value,_=self.u.get(tenant,brand,'mirror:'+key)
        if value is None and key in ('brands','platforms','topics'):
            # Migrate the existing durable read cache without a network call.
            path=f'/brands/{brand}/topics' if key=='topics' else '/'+key
            value,_=self.u.get(tenant,brand,'cache:'+path+':{}')
            if value is not None:self.u.put(tenant,brand,'mirror:'+key,value)
        if value is None and key=='history':
            value=self.migrate_history(tenant,brand)
        self.request_sync(tenant,brand)
        return copy.deepcopy(value if value is not None else default)

    def _stored_value(self,tenant,brand,key):
        """The dataset as stored (with read()'s legacy-cache fallbacks),
        without triggering a sync or migrating anything."""
        value,_=self.u.get(tenant,brand,'mirror:'+key)
        if value is None and key in ('brands','platforms','topics'):
            path=f'/brands/{brand}/topics' if key=='topics' else '/'+key
            value,_=self.u.get(tenant,brand,'cache:'+path+':{}')
        if value is None and key=='history':
            value=self.migrate_history(tenant,brand)
        return value

    @staticmethod
    def _dataset_empty(key,value):
        if key=='platforms' and isinstance(value,dict):
            return not value.get('platforms')
        if key=='history' and isinstance(value,dict):
            return not any(value.get(part) for part in ('trend','ranks','competitors'))
        return not value

    def dataset_state(self,tenant,brand,key):
        """G-19 egress normalization: the explicit availability state of one
        mirrored dataset. Presence is judged on the stored value exactly as
        read() resolves it, so a state never disagrees with the data a
        caller would get; absence is classified from the brand's sync
        status instead of being silently replaced by an empty default."""
        value=self._stored_value(tenant,brand,key)
        if value is not None:
            return DATASET_SYNCED_EMPTY if self._dataset_empty(key,value) else DATASET_SYNCED_WITH_DATA
        if key=='mentions':
            # Mentions land atomically with their range checkpoint; a
            # checkpoint without the dataset means completed-but-absent.
            checkpoint,_=self.u.get(tenant,brand,'mirror:mentions-range')
            if checkpoint:return DATASET_MISSING
        status=self.status(tenant,brand)
        if status.get('state')=='partial':return DATASET_PARTIAL
        if status.get('synced_at'):return DATASET_MISSING
        return DATASET_NOT_SYNCED

    def read_annotated(self,tenant,brand,key,default):
        """read() plus the dataset's G-19 state: {'data': ..., 'state': ...}.
        Analysis and reporting consume this pair and must key every
        "no data" presentation off state, never off data being empty."""
        return {'data':self.read(tenant,brand,key,default),'state':self.dataset_state(tenant,brand,key)}

    def migrate_history(self,tenant,brand):
        """Reuse old SQLite snapshots while the first complete backfill runs."""
        with closing(self.u.connect()) as conn:
            records=conn.execute("SELECT key,value FROM unicorn_state WHERE scope=? AND tenant=? AND brand=? AND key LIKE 'cache:%' ORDER BY updated",(self.u.scope,tenant,brand)).fetchall()
        collected={'trend':{},'ranks':{}}
        for key,raw in records:
            name='trend' if f'/brands/{brand}/trend:' in key else 'ranks' if f'/brands/{brand}/rank-positions:' in key else ''
            if not name:continue
            rows=json.loads(raw)
            if not isinstance(rows,list):continue
            for r in rows:
                if not isinstance(r,dict) or not r.get('date') or not r.get('platform'):continue
                identity=(r['date'],normalize(r['platform']),r.get('topic_id') if name=='ranks' else '')
                collected[name][identity]=r
        return {key:list(rows.values()) for key,rows in collected.items()} if any(collected.values()) else None

    def catalogs(self,tenant):
        brands=self.u.request('GET','/brands')
        platforms=self.u.request('GET','/platforms')
        if not isinstance(brands,list) or not isinstance(platforms,dict) or not isinstance(platforms.get('platforms'),list):
            raise HTTPException(502,'品牌或平台列表格式异常')
        self.u.put(tenant,'','mirror:brands',brands);self.u.put(tenant,'','mirror:platforms',platforms)
        for brand in brands:self.request_sync(tenant,brand['id'])

    def _renew_replay_lease(self):
        if self.stop.is_set():raise InterruptedError()
        if not self.lease_owner:return
        with closing(self.u.connect()) as conn,conn:
            changed=conn.execute('UPDATE mirror_lease SET expires=? WHERE owner=?',(time.time()+LEASE_SECONDS,self.lease_owner)).rowcount
        if not changed:raise InterruptedError()

    def _archive_video(self,brand,day,snapshot):
        snapshot_id=str(snapshot.get('snapshot_id') or '')
        extension=snapshot.get('video_archive_extension') or '.mp4'
        if extension not in ('.mp4','.webm','.mov'):extension='.mp4'
        media_dir=self.u.db.parent/'replay-media'/brand/day
        media_path=media_dir/f'{snapshot_id}{extension}'
        previously_saved=snapshot.get('video_archive_status')=='saved' and media_path.is_file()
        candidates=list(dict.fromkeys(value for value in (snapshot.get('video_url'),snapshot.get('video_preview_url')) if isinstance(value,str) and value))
        if not candidates:
            if not previously_saved and snapshot.get('video_archive_status') not in ('unavailable','storage_limit','expired','too_large','untrusted'):
                snapshot['video_archive_status']='missing'
            return
        if not re.fullmatch(r'[0-9a-fA-F-]{36}',snapshot_id) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}',day) or not re.fullmatch(r'[0-9a-fA-F-]{36}',brand):
            if not previously_saved:snapshot['video_archive_status']='unavailable'
            return
        source_hash=hashlib.sha256('\n'.join(candidates).encode('utf-8')).hexdigest()
        if snapshot.get('video_archive_source_hash')==source_hash and previously_saved:
            snapshot['video_archive_status']='saved'
            return
        if snapshot.get('video_archive_attempt_hash')==source_hash:
            last_error=snapshot.get('video_archive_last_error')
            checked=snapshot.get('video_archive_checked_at')
            try:recent=checked and (datetime.now(timezone.utc)-datetime.fromisoformat(checked)).total_seconds()<900
            except ValueError:recent=False
            if last_error in ('expired','too_large','untrusted') or recent:
                if not previously_saved:snapshot['video_archive_status']=last_error or 'unavailable'
                return
        media_dir.mkdir(parents=True,exist_ok=True)
        existing_bytes=sum(path.stat().st_size for path in (self.u.db.parent/'replay-media'/brand).rglob('*') if path.is_file())
        available_bytes=max(0,shutil.disk_usage(media_dir).free-MIN_FREE_DISK_BYTES)
        byte_budget=min(MAX_REPLAY_VIDEO_BYTES,MAX_REPLAY_ARCHIVE_BYTES_PER_BRAND-existing_bytes,available_bytes)
        if byte_budget<=0:
            snapshot['video_archive_status']='storage_limit'
            snapshot['video_archive_last_error']='storage_limit'
            snapshot['video_archive_attempt_hash']=source_hash
            snapshot['video_archive_checked_at']=stamp()
            return
        snapshot['video_archive_attempt_hash']=source_hash
        snapshot['video_archive_checked_at']=stamp()
        failure='unavailable'
        for url in candidates:
            parsed=urlsplit(url)
            if parsed.scheme!='https' or parsed.hostname not in REPLAY_VIDEO_HOSTS or parsed.username or parsed.password:
                failure='untrusted'
                continue
            temp_path=media_dir/f'.{snapshot_id}.{uuid4().hex}.part'
            try:
                with httpx.Client(timeout=httpx.Timeout(90,connect=10),follow_redirects=False) as client:
                    with client.stream('GET',url,headers={'Accept':'video/*','Accept-Encoding':'identity'}) as response:
                        if response.status_code in (401,403,404,410):
                            failure='expired' if response.status_code in (401,403,410) else 'unavailable'
                            continue
                        response.raise_for_status()
                        media_type=response.headers.get('content-type','').split(';',1)[0].strip().lower()
                        if not (media_type.startswith('video/') or media_type=='application/octet-stream'):
                            failure='unavailable'
                            continue
                        declared=response.headers.get('content-length')
                        if declared and int(declared)>byte_budget:
                            failure='storage_limit' if byte_budget<MAX_REPLAY_VIDEO_BYTES else 'too_large'
                            continue
                        total=0;too_large=False
                        with temp_path.open('wb') as stream:
                            for chunk in response.iter_bytes(1024*1024):
                                self._renew_replay_lease()
                                total+=len(chunk)
                                if total>byte_budget:
                                    failure='storage_limit' if byte_budget<MAX_REPLAY_VIDEO_BYTES else 'too_large';too_large=True
                                    break
                                if total%(16*1024*1024)<len(chunk) and shutil.disk_usage(media_dir).free<MIN_FREE_DISK_BYTES:
                                    failure='storage_limit';too_large=True
                                    break
                                stream.write(chunk)
                        if too_large:continue
                extension={ 'video/mp4':'.mp4','application/octet-stream':'.mp4','video/webm':'.webm','video/quicktime':'.mov' }.get(media_type,'.mp4')
                final_path=media_dir/f'{snapshot_id}{extension}'
                os.replace(temp_path,final_path)
                if final_path!=media_path and media_path.exists():media_path.unlink()
                snapshot['video_archive_status']='saved'
                snapshot['video_archive_source_hash']=source_hash
                snapshot['video_archive_extension']=extension
                snapshot['video_archive_content_type']=media_type if media_type.startswith('video/') else 'video/mp4'
                snapshot['video_archive_bytes']=total
                snapshot['video_archived_at']=stamp()
                snapshot.pop('video_archive_last_error',None)
                return
            except InterruptedError:
                raise
            except (httpx.HTTPError,OSError,ValueError):
                failure='unavailable'
            finally:
                try:temp_path.unlink(missing_ok=True)
                except OSError:pass
        snapshot['video_archive_last_error']=failure
        if not previously_saved:snapshot['video_archive_status']=failure

    def _archive_screenshot(self,brand,day,snapshot):
        # G-5: the screenshot follows the video archive pattern exactly —
        # same replay-media/<brand>/<day> directory (so it sits next to the
        # replay video), same trusted hosts, shared per-brand byte budget
        # and free-disk floor, same attempt throttling and status
        # vocabulary. screenshot_url is a signed URL expiring with the
        # video URLs; like them it is never stored, only the local file
        # and its archive status survive.
        snapshot_id=str(snapshot.get('snapshot_id') or '')
        extension=snapshot.get('screenshot_archive_extension') or '.png'
        if extension not in REPLAY_SCREENSHOT_EXTENSIONS:extension='.png'
        media_dir=self.u.db.parent/'replay-media'/brand/day
        media_path=media_dir/f'{snapshot_id}-screenshot{extension}'
        previously_saved=snapshot.get('screenshot_archive_status')=='saved' and media_path.is_file()
        url=snapshot.get('screenshot_url')
        if not isinstance(url,str) or not url:
            if not previously_saved:snapshot['screenshot_archive_status']='missing'
            return
        if not re.fullmatch(r'[0-9a-fA-F-]{36}',snapshot_id) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}',day) or not re.fullmatch(r'[0-9a-fA-F-]{36}',brand):
            if not previously_saved:snapshot['screenshot_archive_status']='unavailable'
            return
        source_hash=hashlib.sha256(url.encode('utf-8')).hexdigest()
        if snapshot.get('screenshot_archive_source_hash')==source_hash and previously_saved:
            snapshot['screenshot_archive_status']='saved'
            return
        if snapshot.get('screenshot_archive_attempt_hash')==source_hash:
            last_error=snapshot.get('screenshot_archive_last_error')
            checked=snapshot.get('screenshot_archive_checked_at')
            try:recent=checked and (datetime.now(timezone.utc)-datetime.fromisoformat(checked)).total_seconds()<900
            except ValueError:recent=False
            if last_error in ('expired','too_large','storage_limit','untrusted') or recent:
                if not previously_saved:snapshot['screenshot_archive_status']=last_error or 'unavailable'
                return
        media_dir.mkdir(parents=True,exist_ok=True)
        existing_bytes=sum(path.stat().st_size for path in (self.u.db.parent/'replay-media'/brand).rglob('*') if path.is_file())
        available_bytes=max(0,shutil.disk_usage(media_dir).free-MIN_FREE_DISK_BYTES)
        byte_budget=min(MAX_REPLAY_VIDEO_BYTES,MAX_REPLAY_ARCHIVE_BYTES_PER_BRAND-existing_bytes,available_bytes)
        if byte_budget<=0:
            snapshot['screenshot_archive_status']='storage_limit'
            snapshot['screenshot_archive_last_error']='storage_limit'
            snapshot['screenshot_archive_attempt_hash']=source_hash
            snapshot['screenshot_archive_checked_at']=stamp()
            return
        snapshot['screenshot_archive_attempt_hash']=source_hash
        snapshot['screenshot_archive_checked_at']=stamp()
        failure='unavailable'
        parsed=urlsplit(url)
        if parsed.scheme!='https' or parsed.hostname not in REPLAY_VIDEO_HOSTS or parsed.username or parsed.password:
            failure='untrusted'
        else:
            temp_path=media_dir/f'.{snapshot_id}-screenshot.{uuid4().hex}.part'
            try:
                with httpx.Client(timeout=httpx.Timeout(90,connect=10),follow_redirects=False) as client:
                    with client.stream('GET',url,headers={'Accept':'image/*','Accept-Encoding':'identity'}) as response:
                        if response.status_code in (401,403,404,410):
                            failure='expired' if response.status_code in (401,403,410) else 'unavailable'
                        else:
                            response.raise_for_status()
                            media_type=response.headers.get('content-type','').split(';',1)[0].strip().lower()
                            if media_type not in REPLAY_SCREENSHOT_CONTENT_TYPES:
                                failure='unavailable'
                            else:
                                declared=response.headers.get('content-length')
                                if declared and int(declared)>byte_budget:
                                    failure='storage_limit' if byte_budget<MAX_REPLAY_VIDEO_BYTES else 'too_large'
                                else:
                                    total=0;too_large=False
                                    with temp_path.open('wb') as stream:
                                        for chunk in response.iter_bytes(1024*1024):
                                            self._renew_replay_lease()
                                            total+=len(chunk)
                                            if total>byte_budget:
                                                failure='storage_limit' if byte_budget<MAX_REPLAY_VIDEO_BYTES else 'too_large';too_large=True
                                                break
                                            if total%(16*1024*1024)<len(chunk) and shutil.disk_usage(media_dir).free<MIN_FREE_DISK_BYTES:
                                                failure='storage_limit';too_large=True
                                                break
                                            stream.write(chunk)
                                    if not too_large:
                                        extension=REPLAY_SCREENSHOT_CONTENT_TYPES[media_type]
                                        final_path=media_dir/f'{snapshot_id}-screenshot{extension}'
                                        os.replace(temp_path,final_path)
                                        if final_path!=media_path and media_path.exists():media_path.unlink()
                                        snapshot['screenshot_archive_status']='saved'
                                        snapshot['screenshot_archive_source_hash']=source_hash
                                        snapshot['screenshot_archive_extension']=extension
                                        snapshot['screenshot_archive_content_type']=media_type
                                        snapshot['screenshot_archive_bytes']=total
                                        snapshot['screenshot_archived_at']=stamp()
                                        snapshot.pop('screenshot_archive_last_error',None)
                                        return
            except InterruptedError:
                raise
            except (httpx.HTTPError,OSError,ValueError):
                failure='unavailable'
            finally:
                try:temp_path.unlink(missing_ok=True)
                except OSError:pass
        snapshot['screenshot_archive_last_error']=failure
        if not previously_saved:snapshot['screenshot_archive_status']=failure

    def replay_screenshot(self,tenant,brand,day,snapshot_id):
        if not re.fullmatch(r'\d{4}-\d{2}-\d{2}',day) or not re.fullmatch(r'[0-9a-fA-F-]{36}',snapshot_id):return None
        data,_=self.u.get(tenant,brand,'replay:'+day)
        for topic in (data or {}).get('topics',[]):
            for snapshot in topic.get('snapshots',[]):
                if snapshot.get('snapshot_id')!=snapshot_id or snapshot.get('screenshot_archive_status')!='saved':continue
                extension=snapshot.get('screenshot_archive_extension')
                if extension not in REPLAY_SCREENSHOT_EXTENSIONS:return None
                path=self.u.db.parent/'replay-media'/brand/day/f'{snapshot_id}-screenshot{extension}'
                return (path,snapshot.get('screenshot_archive_content_type') or 'image/png') if path.is_file() else None
        return None

    def replay_video(self,tenant,brand,day,snapshot_id):
        if not re.fullmatch(r'\d{4}-\d{2}-\d{2}',day) or not re.fullmatch(r'[0-9a-fA-F-]{36}',snapshot_id):return None
        from .answer_archive import ensure_answer_index
        ensure_answer_index(self.u,tenant,brand)
        with closing(self.u.connect()) as conn:
            rows=conn.execute('''SELECT value FROM answer_topics WHERE scope=? AND tenant=? AND brand=? AND day=?''',
                              (self.u.scope,tenant,brand,day)).fetchall()
        for raw, in rows:
            topic=json.loads(raw).get('topic') or {}
            for snapshot in topic.get('snapshots') or []:
                if snapshot.get('snapshot_id')!=snapshot_id or snapshot.get('video_archive_status')!='saved':continue
                extension=snapshot.get('video_archive_extension')
                if extension not in ('.mp4','.webm','.mov'):return None
                path=self.u.db.parent/'replay-media'/brand/day/f'{snapshot_id}{extension}'
                return (path,snapshot.get('video_archive_content_type') or 'video/mp4') if path.is_file() else None
        return None

    def question_citations(self,tenant,brand,start,end,topic_id,product):
        """Read exact source links from locally archived answers for one question/product."""
        from .owned_sources import article_key
        rotation = self.u.get(tenant, '', 'rotation:v1')[0] or {}
        answers, _ = archive_observations(self.u, tenant, brand, rotation, start, end, topic_id)
        snapshots = [row for row in answers if row['platform'].split('-', 1)[0] == product]
        articles={}
        reported=0
        for snapshot in snapshots:
            day = snapshot['date']
            citations=snapshot.get('citations')
            if isinstance(citations,list):reported+=1
            seen=set()
            for citation in citations if isinstance(citations,list) else []:
                if not isinstance(citation,dict):continue
                url=str(citation.get('source_url') or '').strip()
                identity=article_key(url)
                if not identity or identity in seen:continue
                seen.add(identity)
                row=articles.setdefault(identity,{
                    'source_url':url,
                    'title':str(citation.get('source_title') or citation.get('source_name') or citation.get('source_sitename') or url),
                    'source_sitename':str(citation.get('source_sitename') or citation.get('source_name') or ''),
                    'source_domain':str(citation.get('source_domain') or (urlsplit(url).hostname or '')),
                    'count':0,
                    'latest_date':'',
                })
                row['count']+=1
                row['latest_date']=max(row['latest_date'],day)

        items=sorted(articles.values(),key=lambda row:(-row['count'],row['latest_date'],row['title']))
        return {'items':items,'sample_count':len(snapshots),'reported_sample_count':reported,'citation_count':sum(row['count'] for row in items)}

    def archive_replay(self,tenant,brand,day):
        data=self.u.request('GET',f'/brands/{brand}/crawl-replays',params={'date':day})
        if not isinstance(data,dict) or not isinstance(data.get('topics'),list):raise HTTPException(502,'对话归档格式异常')
        old,_=self.u.get(tenant,brand,'replay:'+day)
        # Preserve previously captured answers even if an upstream topic was deleted.
        from .snapshot_merge import merge_snapshot
        topics={r['topic_id']:copy.deepcopy(r) for r in (old or {}).get('topics',[]) if r.get('topic_id')}
        for row in data['topics']:
            if not row.get('topic_id'):continue
            before=topics.get(row['topic_id'],{})
            snapshots={(normalize(r.get('platform')),r.get('snapshot_id') or ''):r for r in before.get('snapshots',[])}
            for snapshot in row.get('snapshots',[]):
                key=(normalize(snapshot.get('platform')),snapshot.get('snapshot_id') or '')
                previous=snapshots.get(key,{})
                current=merge_snapshot({k:v for k,v in previous.items() if k not in ('video_url','video_preview_url','video_thumb_url','screenshot_url')},snapshot,source='replay',saved_at=stamp())
                self._archive_video(brand,day,current)
                self._archive_screenshot(brand,day,current)
                for field in ('video_url','video_preview_url','video_thumb_url','screenshot_url'):
                    current.pop(field,None);previous.pop(field,None)
                snapshots[key]=current
            topics[row['topic_id']]={**before,**row,'snapshots':list(snapshots.values())}
        self.u.put(tenant,brand,'replay:'+day,{**(old or {}),**data,'brand_id':brand,'date':day,'topics':list(topics.values())})

    def sync_brand(self,tenant,brand):
        today=datetime.now(TZ).date();existing,_=self.u.get(tenant,brand,'mirror:history')
        initial=not existing
        start=today-timedelta(days=HISTORY_DAYS-1 if initial else 2)
        query={'from':start.isoformat(),'to':today.isoformat()}
        began=time.time()
        topics=self.u.request('GET',f'/brands/{brand}/topics')
        if not isinstance(topics,list):raise HTTPException(502,'监测问题列表格式异常')
        with closing(self.u.connect()) as conn,conn:
            conn.execute('INSERT INTO unicorn_state VALUES(?,?,?,?,?,?) ON CONFLICT(scope,tenant,brand,key) DO UPDATE SET value=excluded.value,updated=excluded.updated WHERE unicorn_state.updated<=?',
                         (self.u.scope,tenant,brand,'mirror:topics',json.dumps(topics,ensure_ascii=False),time.time(),began))
        # Raw answer retention is short; capture this before historical aggregates.
        errors=[]
        for delta in range(7):
            if self.stop.is_set():raise InterruptedError()
            day=(today-timedelta(days=delta)).isoformat()
            prior,updated=self.u.get(tenant,brand,'replay:'+day)
            retry_video=any(snapshot.get('video_archive_status') in ('unavailable','storage_limit') and
                            self._video_retry_due(snapshot)
                            for topic in (prior or {}).get('topics',[]) for snapshot in topic.get('snapshots',[]))
            if prior is not None and delta>=3 and time.time()-updated<86400 and not retry_video:continue
            try:self.archive_replay(tenant,brand,day)
            except HTTPException as exc:errors.append(str(exc.detail))
        history=copy.deepcopy(existing or {})
        fresh_trend=[]
        for key,path in [('trend','trend'),('ranks','rank-positions')]:
            rows=self.u.request('GET',f'/brands/{brand}/{path}',params=query)
            if not isinstance(rows,list):raise HTTPException(502,'历史统计格式异常')
            if key=='trend':fresh_trend=rows
            # Replace only the overlapped days, retain all earlier confirmed days.
            if key=='ranks':
                # Removed topics disappear even from historical queries. Fresh
                # corrections win, but an absent topic cannot erase saved ranks.
                merged={(r['date'],normalize(r['platform']),r.get('topic_id')):r for r in history.get(key,[])}
                merged.update({(r['date'],normalize(r['platform']),r.get('topic_id')):r for r in rows})
                history[key]=list(merged.values())
            else:
                merged={(r.get('date'),normalize(r.get('platform'))):r for r in history.get(key,[])}
                merged.update({(r.get('date'),normalize(r.get('platform'))):r for r in rows})
                history[key]=list(merged.values())
        competitors=self.u.request('GET',f'/brands/{brand}/competitors',params={**query,'include_self_brand':'true'})
        if not isinstance(competitors,list):raise HTTPException(502,'竞品数据格式异常')
        if competitors:
            previous={r['entity_name']:r for r in history.get('competitors',[]) if r.get('entity_name')}
            for row in competitors:
                name=row.get('entity_name')
                if not name:continue
                prior=previous.get(name,{})
                daily=[r for r in prior.get('daily_trend',[]) if r.get('date','')<start.isoformat()]+row.get('daily_trend',[])
                previous[name]={**prior,**row,'daily_trend':daily}
            fresh={r.get('entity_name') for r in competitors}
            for name in set(previous)-fresh:previous[name]['daily_trend']=[r for r in previous[name].get('daily_trend',[]) if r.get('date','')<start.isoformat()]
            history['competitors']=list(previous.values())
        history['from']=((existing or {}).get('from') or query['from']);history['to']=query['to']
        self.u.put(tenant,brand,'mirror:history',history)
        try:self._record_sync_cost(tenant,brand,start,today,initial,fresh_trend)
        except Exception:pass
        # Persist each complete page-set atomically. Incomplete pages never replace prior data.
        try:
            checkpoint,_=self.u.get(tenant,brand,'mirror:mentions-range')
            mention_start=start.isoformat() if checkpoint else (today-timedelta(days=HISTORY_DAYS-1)).isoformat()
            mention_query={'from':mention_start,'to':today.isoformat()}
            from .sentiment_archive import fetch_mentions, merge_mentions
            records=fetch_mentions(self.u,brand,mention_query['from'],mention_query['to'])
            merge_mentions(self.u,tenant,brand,records,checkpoint={'from':(checkpoint or {}).get('from') or mention_start,'to':today.isoformat(),'synced_at':stamp()})
        except HTTPException as exc:errors.append(str(exc.detail))
        # Citation totals have no date column upstream. Materialize one partition
        # per active day; user date/platform filters then run entirely locally.
        days={r['date'] for r in history.get('trend',[]) if r.get('snapshot_count',0)>0}
        for day in sorted(days,reverse=True):
            if self.stop.is_set():raise InterruptedError()
            old,_=self.u.get(tenant,brand,'mirror:citations:'+day)
            if old is None or day>=start.isoformat():
                try:
                    rows=self.u.request('GET',f'/brands/{brand}/citations',params={'from':day,'to':day})
                    if not isinstance(rows,list):raise HTTPException(502,'引用数据格式异常')
                    if rows or old is None:self.u.put(tenant,brand,'mirror:citations:'+day,rows)
                except HTTPException as exc:errors.append(str(exc.detail))
            metadata,_=self.u.get(tenant,brand,'mirror:sentiment:'+day)
            if metadata is None or day>=start.isoformat():
                try:
                    row=self.u.request('GET',f'/brands/{brand}/sentiment-overview',params={'from':day,'to':day})
                    if not isinstance(row,dict):raise HTTPException(502,'口碑附加统计格式异常')
                    self.u.put(tenant,brand,'mirror:sentiment:'+day,row)
                except HTTPException as exc:errors.append(str(exc.detail))
        return errors

    def _record_sync_cost(self,tenant,brand,start,today,initial,fresh_rows):
        # G-2 / P-5 cost surfacing: attribute the collection cost of the
        # data this pass fetched, in native points only. Reads are free
        # upstream; points are charged at collection time per
        # question x platform at the catalog base price (evidence
        # surcharges excluded — the mirror cannot see per-topic evidence
        # settings in aggregate rows). Prices come from the mirrored
        # catalog, never invented and never converted to currency: the
        # yen basis is an open product decision (PRD ch. 10).
        catalog,_=self.u.get(tenant,'','mirror:platforms')
        prices={}
        for row in (catalog or {}).get('platforms',[]) if isinstance(catalog,dict) else []:
            points=row.get('points')
            if number(points):
                prices[normalize(row.get('platform',''))]=points
                prices[row.get('platform','')]=points
        snapshots={};points_total=0.0;priced=0;unpriced=0
        for row in fresh_rows:
            count=row.get('snapshot_count')
            if not number(count) or count<=0:continue
            platform=normalize(row.get('platform',''))
            snapshots[platform]=snapshots.get(platform,0)+count
            price=prices.get(platform)
            if price is None:unpriced+=count
            else:points_total+=count*price;priced+=count
        record={'synced_at':stamp(),'brand':brand,'window':{'from':start.isoformat(),'to':today.isoformat()},'initial':bool(initial),
                'snapshots_by_platform':snapshots,'points':round(points_total,4) if priced else None,'unit':'points',
                'basis':'platform_catalog_base_price' if priced else 'catalog_unavailable','unpriced_snapshots':unpriced}
        self.u.put(tenant,brand,'mirror:sync-cost',record)
        history,_=self.u.get(tenant,brand,'mirror:sync-costs')
        self.u.put(tenant,brand,'mirror:sync-costs',([record]+[r for r in history or [] if r.get('synced_at')!=record['synced_at']])[:50])

    def sync_cost(self,tenant,brand):
        record,_=self.u.get(tenant,brand,'mirror:sync-cost')
        return record

    def run_once(self):
        # Pin key, workspace and storage scope together before selecting work.
        with self.u._settings_lock:
            self.u.reload_config()
            if not self.u.key:return False
            pinned=copy.copy(self.u)
            pinned.reload_config=lambda:None
        scope=pinned.scope
        owner=str(uuid4());now=time.time()
        with closing(self.u.connect()) as conn,conn:
            conn.execute('BEGIN IMMEDIATE');conn.execute('DELETE FROM mirror_lease WHERE expires<?',(now,))
            if conn.execute('SELECT 1 FROM mirror_lease').fetchone():return False
            task=conn.execute('SELECT tenant,brand FROM mirror_tasks WHERE scope=? AND next_at<=? ORDER BY next_at,requested LIMIT 1',(scope,now)).fetchone()
            if not task:return False
            conn.execute('INSERT INTO mirror_lease VALUES(1,?,?)',(owner,now+LEASE_SECONDS))
        tenant,brand=task
        # A private adapter pins this pass to its original account. Credential
        # changes and stop controls never wait for a full historical sync.
        worker=DataMirror(pinned);worker.stop=self.stop;worker.lease_owner=owner
        prior = pinned.get(tenant, brand, 'mirror:status')[0] or {}
        if prior.get('state') == 'ready' and not prior.get('last_success_at'):
            prior['last_success_at'] = prior.get('synced_at')
        failures = prior.get('consecutive_failures', 0)
        delay = 60
        pinned.put(tenant,brand,'mirror:status',{**prior,'state':'syncing','started_at':stamp()})
        original_request=pinned.request
        def leased_request(*args,**kwargs):
            if self.stop.is_set():raise InterruptedError()
            with closing(pinned.connect()) as conn,conn:
                changed=conn.execute('UPDATE mirror_lease SET expires=? WHERE owner=?',(time.time()+LEASE_SECONDS,owner)).rowcount
            if not changed:raise InterruptedError()
            return original_request(*args,**kwargs)
        pinned.request=leased_request
        try:
            errors=worker.sync_brand(tenant,brand) if brand else worker.catalogs(tenant)
            finished = stamp()
            pinned.put(tenant,brand,'mirror:status',{
                'state': 'partial' if errors else 'ready', 'synced_at': finished,
                'last_success_at': prior.get('last_success_at') if errors else finished,
                'consecutive_failures': failures + 1 if errors else 0,
                'recording_bytes': worker._recording_bytes(brand) if brand else None,
                'error': '；'.join(dict.fromkeys(errors or [])), 'history_days':HISTORY_DAYS})
            delay=300 if brand else 600
        except InterruptedError:
            pinned.put(tenant,brand,'mirror:status',{**prior,'state':'pending','error':'同步将在服务恢复后继续'})
            delay=10
        except Exception as exc:
            LOGGER.warning('Background data sync failed: %s', type(exc).__name__)
            pinned.put(tenant,brand,'mirror:status',{**prior,'state':'error','consecutive_failures':failures+1,
                'error':str(exc.detail) if isinstance(exc,HTTPException) else '数据同步失败，稍后自动重试',
                'attempted_at':stamp(),'history_days':HISTORY_DAYS})
            delay=60
        finally:
            with closing(self.u.connect()) as conn,conn:
                conn.execute('UPDATE mirror_tasks SET next_at=? WHERE scope=? AND tenant=? AND brand=?',(time.time()+delay,scope,tenant,brand))
                conn.execute('DELETE FROM mirror_lease WHERE owner=?',(owner,))
        return True

    @staticmethod
    def _video_retry_due(snapshot):
        try:
            checked=datetime.fromisoformat(str(snapshot.get('video_archive_checked_at') or '').replace('Z','+00:00'))
            if checked.tzinfo is None:return True
            return (datetime.now(timezone.utc)-checked).total_seconds()>=900
        except (TypeError,ValueError):return True

    def loop(self):
        current=None
        while not self.stop.is_set():
            try:
                self.u.reload_config()
                if current!=self.u.scope:
                    self.request_sync(self.u.owner);current=self.u.scope
                if self.run_once():
                    self.loop_error='';self.loop_error_at=None
                    continue
            except Exception as exc:
                self.loop_error=type(exc).__name__;self.loop_error_at=stamp()
                LOGGER.error('data mirror loop failure: %s',type(exc).__name__)
            self.wake.wait(10);self.wake.clear()

    def start(self):
        if not self.thread:
            self.thread=threading.Thread(target=self.loop,name='geo-data-mirror',daemon=True);self.thread.start()

    def observations(self,tenant,brand,start,end,*,annotate=True):
        state = self.u.get(tenant, '', 'rotation:v1')[0] or {}
        rows, _ = archive_observations(self.u, tenant, brand, state, start, end)
        if annotate:
            from .reports import workspace_owned_sources
            from .owned_sources import confirmed_keys, qualify_answer
            sources = workspace_owned_sources(self.u, tenant, brand, self.u.get(tenant, brand, 'sources')[0] or [])
            keys = confirmed_keys(sources)
            rules = self.u.get(tenant, brand, 'owned-domains')[0] or []
            for row in rows:
                qualify_answer(row, keys, rules)
        return rows

    def bundle(self,tenant,brand,days,platform,topic_id,view,from_date='',to_date=''):
        end=to_date or datetime.now(TZ).date().isoformat();start=from_date or (datetime.fromisoformat(end).date()-timedelta(days=days-1)).isoformat()
        selected={normalize(p) for p in platform.split(',') if p}
        allowed=lambda p:normalize(p) in SUPPORTED_PLATFORMS and (not selected or normalize(p) in selected)
        history=self.read(tenant,brand,'history',{})
        rows=[] if view=='sentiment' else self.observations(tenant,brand,start,end,annotate=view in ('dashboard', 'visibility'))
        from .reports import complete_archive_keys
        expected_trend=[r for r in history.get('trend',[]) if start<=r.get('date','')<=end]
        archive_days,expected=complete_archive_keys(rows,expected_trend)
        observations=[r for r in rows if allowed(r['platform'])]
        aggregate_observations=[r for r in observations if (r['date'],normalize(r['platform'])) in archive_days]
        trend=[r for r in expected_trend if allowed(r.get('platform')) and (r['date'],normalize(r.get('platform'))) not in archive_days]
        # An omitted provider denominator cannot be inferred from the total answers.
        # Preserve explicit zero, and mark unknowns for filtered client-side charts.
        trend = [{'mention_sample_count': None, 'position_sample_count': None, **row} for row in trend]
        ranks=[{**r,'platform':normalize(r.get('platform'))} for r in history.get('ranks',[]) if start<=r.get('date','')<=end and allowed(r.get('platform'))]
        rank_index={(r['date'],normalize(r.get('platform')),r.get('topic_id')):r for r in ranks}
        # Per-job ranks survive upstream deletion and later empty incremental
        # responses. All page reads still use the account's SQLite database.
        archived = []
        if view in ('dashboard','visibility'):
            with closing(self.u.connect()) as conn:
                archived=conn.execute("SELECT value FROM unicorn_state WHERE scope=? AND tenant=? AND brand=? AND key LIKE 'rotation-ranks:%'",(self.u.scope,tenant,brand)).fetchall()
        for (raw,) in archived:
            for row in json.loads(raw):
                if start<=row.get('date','')<=end and allowed(row.get('platform')):
                    row={**row,'platform':normalize(row['platform'])}
                    rank_index.setdefault((row['date'],row['platform'],row.get('topic_id')),row)
        ranks=list(rank_index.values())
        groups=defaultdict(list)
        for row in aggregate_observations:groups[(row['date'],row['platform'])].append(row)
        for (day,engine),items in groups.items():
            known=[];positions=[]
            for r in items:
                entities=r.get('mentioned_brands')
                if mention_status(r) is None:continue
                own=[e for e in entities if isinstance(e,dict) and e.get('is_our_brand') is True]
                known.append(bool(own));pos=[e['rank_position'] for e in own if valid_rank(e.get('rank_position'))]
                if not own or pos:positions.append(min(pos) if pos else None)
            scores=[rank_index.get((r['date'],r['platform'],r.get('upstream_topic_id')),{}).get('rank_score') for r in items]
            scores=[v for v in scores if number(v)]
            trend.append({'date':day,'platform':engine,'snapshot_count':len(items),'mention_sample_count':len(known),'position_sample_count':len(positions),'rank_sample_count':len(scores),'mention_rate_pct':sum(known)/len(known)*100 if known else None,
                          'first_place_rate_pct':sum(p==1 for p in positions)/len(positions)*100 if positions else None,'top3_rate_pct':sum(p is not None and p<=3 for p in positions)/len(positions)*100 if positions else None,'avg_rank_score':sum(scores)/len(scores) if scores else None})
        status=self.status(tenant,brand)
        errors={}
        if not history:errors['sync']='首次数据同步中，已归档回答可先查看；历史统计尚未完成'
        if status.get('error'):errors['sync']=status['error']
        result={'filter':{'from':start,'to':end,'platform':platform,'topic_id':topic_id},'errors':errors,'synced_at':status.get('synced_at'),'sync':status,'sync_cost':self.sync_cost(tenant,brand),'data_source':'server_database',
                'dataset_states':{'history':self.dataset_state(tenant,brand,'history'),'mentions':self.dataset_state(tenant,brand,'mentions')},
                'scope_note':'核心数据优先使用服务器归档回答；历史统计使用已同步的日分区。未采集不计为未提及；部分历史接口返回Top-N榜单，竞品可能不完整。'}
        if view in ('dashboard', 'visibility'):
            from .reports import report_summary
            result['trend'] = sorted(trend, key=lambda r: (r['date'], r.get('platform','')))
            result['metrics'] = report_summary({'observations': observations, 'bundle': {'trend':trend}})
        if view=='visibility':
            for r in observations:
                key=(r['date'],r['platform'],r.get('upstream_topic_id'))
                if key not in rank_index:
                    mentioned = mention_status(r)
                    own = [e for e in r['mentioned_brands'] if isinstance(e,dict) and e.get('is_our_brand') is True] if mentioned else []
                    positions=[e['rank_position'] for e in own if valid_rank(e.get('rank_position'))]
                    ranks.append({'date':r['date'],'platform':r['platform'],'topic_id':r['question_id'],'keyword':r['question'],'brand_mentioned':mentioned,'brand_rank':min(positions) if positions else None})
            state=self.u.get(tenant,'','rotation:v1')[0] or {}
            stable={j.get('upstream_id'):j.get('question_id') for j in state.get('jobs',[]) if j.get('brand_id')==brand}
            stable.update({r['upstream_topic_id']:r['question_id'] for r in observations})
            exact={q['id']:q['question'] for q in state.get('questions',[]) if q.get('brand_id')==brand}
            for row in ranks:
                local=stable.get(row.get('topic_id'))
                if local:row['topic_id']=local;row['keyword']=exact.get(local,row.get('keyword',''))
            result['ranks']=ranks
            bytopic=defaultdict(list)
            for r in ranks:bytopic[r.get('topic_id')].append(r)
            result['overview']={'topics':[self.topic_overview(key,items) for key,items in bytopic.items()]}
        if view in ('dashboard','sentiment'):
            checkpoint,_=self.u.get(tenant,brand,'mirror:mentions-range')
            if checkpoint or self.u.get(tenant,brand,'mirror:mentions')[0]:result['sentiment']=self.sentiment(tenant,brand,start,end,selected,topic_id)
            else:errors['sentiment']='口碑记录尚未完成首次同步，暂不计算指标'
        if view=='competitors':
            result['archived_topics'] = list({r['question_id']: {
                'id': r['question_id'], 'search_prompt': r['question'], 'topic_type':r.get('topic_type')
            } for r in observations}.values())
            competitor_observations=observations if topic_id else aggregate_observations
            brand_name=next((row.get('name','') for row in self.u.get(tenant,'','mirror:brands')[0] or [] if row.get('id')==brand),'')
            result.update(self.competitors(history,competitor_observations,archive_days,start,end,allowed,topic_id,trend,brand_name))
            if topic_id:errors['scope']='单问题竞品统计基于已归档的逐题回答；更早且缺少逐题记录的日期不纳入'
        if view=='citations':
            from .owned_sources import discover_sources, article_key
            from .reports import workspace_owned_sources
            aggregate_citations=[]
            for day in sorted({r['date'] for r in history.get('trend',[]) if start<=r.get('date','')<=end}):
                part,_=self.u.get(tenant,brand,'mirror:citations:'+day)
                if part is None:errors['citations']='部分日期的引用来源正在同步，当前仅展示已保存部分'
                aggregate_citations.extend({**r,'date':day} for r in part or [] if allowed(r.get('platform')) and (day,normalize(r.get('platform'))) not in archive_days and (r.get('platform') or not any(d==day for d,p in archive_days)))
            archived_citations=[]
            for r in observations:
                unique={article_key(c['source_url']) or c['source_url']:c for c in r.get('citations') or [] if isinstance(c,dict) and c.get('source_url')}
                archived_citations.extend({**c,'date':r['date'],'platform':r['platform'],'topic_id':r['question_id'],'keyword':r['question'],'topic_type':r.get('topic_type'),'cite_count':1} for c in unique.values())
            registered = self.u.get(tenant,brand,'sources')[0] or []
            rules = self.u.get(tenant,brand,'owned-domains')[0] or []
            sources = workspace_owned_sources(self.u,tenant,brand,registered)
            _, marked = discover_sources(aggregate_citations+archived_citations,rules,sources,stamp())
            aggregate_marked=marked[:len(aggregate_citations)]
            archive_marked=marked[len(aggregate_citations):]
            citations=aggregate_marked+[c for c in archive_marked if (c['date'],normalize(c.get('platform'))) in archive_days]
            result['citations']=citations
            result['citation_details']=citation_detail_rows(observations,marked,sources,rules)
            totals=Counter()
            for c in citations:totals[(c.get('date',''),c.get('source_name') or c.get('source_sitename') or c.get('source_domain') or urlsplit(c.get('source_url','')).hostname or '其他')]+=c.get('cite_count',1)
            result['citation_trend']=[{'date':d,'source_name':n,'count':v} for (d,n),v in sorted(totals.items())]
        return result

    @staticmethod
    def topic_overview(key,items):
        mentions=[r['brand_mentioned'] for r in items if isinstance(r.get('brand_mentioned'),bool)]
        positions=[r.get('brand_rank') if r.get('brand_mentioned') else None for r in items if r.get('brand_mentioned') is False or r.get('brand_mentioned') is True and valid_rank(r.get('brand_rank'))]
        return {'topic_id':key,'keyword':items[0].get('keyword',''),'topic_type':items[0].get('topic_type','industry'),'snapshot_count':len(items),'platforms_covered':len({normalize(r.get('platform')) for r in items}),
                'mention_rate_pct':sum(mentions)/len(mentions)*100 if mentions else None,'first_place_rate_pct':sum(p==1 for p in positions)/len(positions)*100 if positions else None,'avg_rank_score':mean([{**r,'weight':1} for r in items],'rank_score','weight')}

    def mentions(self,tenant,brand,start,end,selected,topic_id='',sentiment='',q=''):
        from .sentiment_archive import query_mention_records
        platforms=SUPPORTED_PLATFORMS.intersection(selected) if selected else SUPPORTED_PLATFORMS
        records=query_mention_records(self.u,tenant,brand,start,end,platforms=platforms,topic_id=topic_id,sentiment=sentiment)
        return [r for r in records if normalize(r.get('platform')) in SUPPORTED_PLATFORMS
                and (not topic_id or topic_id in (r.get('topic_id'),r.get('upstream_topic_id')))
                and (not q or q.casefold() in (r.get('context_snippet','')+' '+r.get('topic_keyword','')).casefold())]

    def sentiment(self,tenant,brand,start,end,selected,topic_id):
        from .reputation import build_prev_compare,health,ratio_pct,sentiment_counts
        records=self.mentions(tenant,brand,start,end,selected,topic_id)
        if topic_id and records:topic_id=records[0].get('topic_id',topic_id)
        counts=sentiment_counts(records);score=health(counts)
        engines=defaultdict(list);topics=defaultdict(list);dates=defaultdict(list);cells=defaultdict(list)
        for r in records:
            engine=normalize(r.get('platform'));topic=r.get('topic_id','');engines[engine].append(r);topics[topic].append(r);dates[r['snapshot_date'][:10]].append(r);cells[(topic,engine)].append(r)
        topicrows=[{'topic_id':key,'keyword':items[0].get('topic_keyword',''),'topic_type':items[0].get('topic_type'),'has_brand_mention':True,**sentiment_counts(items)} for key,items in topics.items()]
        recent=sorted(records,key=lambda r:r['snapshot_date'],reverse=True)
        result={'total':counts,'health_score':score,'health_label':'暂无数据' if score is None else '口碑健康' if score>=80 else '口碑良好' if score>=60 else '口碑一般' if score>=40 else '需要关注',
                **{k+'_ratio':ratio_pct(counts[k],counts['total']) for k in ('positive','neutral','negative')},'prev_compare':None,
                'by_platform':[{'platform':key,**sentiment_counts(items)} for key,items in engines.items()], 'by_topic':topicrows,
                'trend':[{'date':day,**(c:=sentiment_counts(items)),'health_score':health(c)} for day,items in sorted(dates.items())],
                'heatmap':{'topics':topicrows,'platforms':list(engines),'cells':[{'topic_id':t,'platform':p,**(c:=sentiment_counts(items)),'health_score':health(c)} for (t,p),items in cells.items()]},
                'recent_mentions':recent[:30],'negative_top':[r for r in recent if r.get('sentiment')=='negative'][:8],'keyword_cloud':[]}
        # Keywords and numeric sentiment scores originate from the provider's
        # labelled metadata. Text occurrence counts only filter those keywords.
        from .sentiment_archive import localize_mentions
        metadata=[]
        with closing(self.u.connect()) as conn:
            saved=conn.execute("SELECT key,value FROM unicorn_state WHERE scope=? AND tenant=? AND brand=? AND key LIKE 'mirror:sentiment:%'",(self.u.scope,tenant,brand)).fetchall()
        for key,value in saved:
            if start<=key.removeprefix('mirror:sentiment:')<=end:metadata.append(json.loads(value))
        state=self.u.get(tenant,'','rotation:v1')[0] or {}
        for m in metadata:
            m['by_topic']=localize_mentions(self.u,tenant,brand,m.get('by_topic',[]),state=state)
            heatmap=m.get('heatmap') or {}
            heatmap['cells']=localize_mentions(self.u,tenant,brand,heatmap.get('cells',[]),state=state)
            m['heatmap']=heatmap
        words={r['word'] for m in metadata for r in m.get('keyword_cloud',[]) if isinstance(r.get('word'),str) and r['word'].strip()}
        cloud=[]
        for word in words:
            weights=Counter()
            for r in records:weights[r['sentiment']]+=(r.get('context_snippet') or '').casefold().count(word.casefold())
            if sum(weights.values()):cloud.append({'word':word,'weight':sum(weights.values()),'sentiment':max(('positive','neutral','negative'),key=lambda k:weights[k])})
        result['keyword_cloud']=sorted(cloud,key=lambda r:(-r['weight'],r['word']))[:100]
        for row in result['by_platform']:
            candidates=[r for m in metadata for r in ((m.get('heatmap') or {}).get('cells',[]) if topic_id else m.get('by_platform',[])) if normalize(r.get('platform'))==row['platform'] and (not topic_id or r.get('topic_id')==topic_id)]
            value=mean(candidates,'avg_score','total')
            if value is not None:row['avg_score']=value
        for row in result['by_topic']:
            candidates=[r for m in metadata for r in (m.get('heatmap') or {}).get('cells',[]) if r.get('topic_id')==row['topic_id'] and normalize(r.get('platform')) in SUPPORTED_PLATFORMS and (not selected or normalize(r.get('platform')) in selected)]
            value=mean(candidates,'avg_score','total')
            if value is not None:row['avg_score']=value
        for row in result['heatmap']['cells']:
            candidates=[r for m in metadata for r in (m.get('heatmap') or {}).get('cells',[]) if r.get('topic_id')==row['topic_id'] and normalize(r.get('platform'))==row['platform']]
            value=mean(candidates,'avg_score','total')
            if value is not None:row['avg_score']=value
        previous_end=datetime.fromisoformat(start).date()-timedelta(days=1)
        previous_start=previous_end-(datetime.fromisoformat(end).date()-datetime.fromisoformat(start).date())
        prior=sentiment_counts(self.mentions(tenant,brand,previous_start.isoformat(),previous_end.isoformat(),selected,topic_id))
        # G-19: the comparison is built by the one shared builder (see
        # reputation.py) so every sentiment path emits the identical shape:
        # present only when both periods have records, else None.
        compare=build_prev_compare(counts,prior,previous_start.isoformat(),previous_end.isoformat())
        if compare is not None:result['prev_compare']=compare
        return result

    def competitors(self,history,observations,archive_days,start,end,allowed,topic_id,trend,brand_name=''):
        from .reports import canonical_entity_name
        entities={};total_answers=0
        for row in observations:
            if topic_id and topic_id not in (row['question_id'],row.get('upstream_topic_id')):continue
            if mention_status(row) is None:continue
            total_answers+=1
            names={}
            for entity in row['mentioned_brands']:
                if not isinstance(entity,dict):continue
                name=canonical_entity_name(entity.get('entity_name'),is_our_brand=entity.get('is_our_brand') is True,our_brand_name=brand_name)
                if name:names[name]=entity if name not in names else {**names[name],'is_our_brand':names[name].get('is_our_brand') is True or entity.get('is_our_brand') is True}
            for name,e in names.items():
                entity=entities.setdefault(name,{'entity_name':name,'mention_count':0,'is_our_brand':False,'platform_mentions':Counter(),'daily':defaultdict(Counter)})
                entity['mention_count']+=1;entity['is_our_brand']|=e.get('is_our_brand') is True;entity['platform_mentions'][row['platform']]+=1;entity['daily'][row['date']][row['platform']]+=1
        if not topic_id:
            source_groups=defaultdict(list)
            for source in history.get('competitors',[]):
                name=canonical_entity_name(source.get('entity_name'),is_our_brand=source.get('is_our_brand') is True,our_brand_name=brand_name)
                if name:source_groups[name].append(source)
            for name,sources in source_groups.items():
                source=sources[0]
                entity=entities.setdefault(name,{'entity_name':name,'mention_count':0,'is_our_brand':False,'platform_mentions':Counter(),'daily':defaultdict(Counter)})
                entity['is_our_brand']|=any(row.get('is_our_brand') is True for row in sources)
                per_day=defaultdict(Counter)
                for source in sources:
                    for daily in source.get('daily_trend',[]):
                        day=daily.get('date','')
                        if not start<=day<=end:continue
                        parts={normalize(p):n for p,n in daily.get('platform_counts',{}).items() if allowed(p) and (day,normalize(p)) not in archive_days}
                        for platform_name,count in parts.items():
                            per_day[(day,platform_name)]=max(per_day[(day,platform_name)],count)
                for (day,platform_name),count in per_day.items():
                    if not count:continue
                    entity['mention_count']+=count
                    entity['platform_mentions'][platform_name]+=count
                    entity['daily'][day][platform_name]+=count
            total_answers+=sum(r.get('snapshot_count',0) for r in history.get('trend',[]) if start<=r.get('date','')<=end and (r['date'],normalize(r.get('platform'))) not in archive_days and allowed(r.get('platform')))
        result=[]
        for entity in entities.values():
            daily=entity.pop('daily');entity['platform_mentions']=dict(entity['platform_mentions']);entity['platform_count']=len(entity['platform_mentions']);entity['daily_trend']=[{'date':d,'count':sum(parts.values()),'platform_counts':dict(parts)} for d,parts in sorted(daily.items())]
            entity['mention_rate_pct']=entity['mention_count']/total_answers*100 if total_answers else None
            if not topic_id:
                sources=[s for s in history.get('competitors',[]) if canonical_entity_name(s.get('entity_name'),is_our_brand=s.get('is_our_brand') is True,our_brand_name=brand_name)==entity['entity_name']]
                candidates=[];seen_days=set()
                for source in sources:
                    for row in source.get('daily_trend',[]):
                        day=row.get('date','')
                        if not start<=day<=end or not all(allowed(p) for p in row.get('platform_counts',{})) or day in seen_days:continue
                        seen_days.add(day);candidates.append(row)
                for source_key,target_key in [('rank_score','avg_rank_score'),('first_position_rate','first_position_rate')]:
                    value=mean(candidates,source_key,'count')
                    if value is not None:entity[target_key]=value
            result.append(entity)
        return {'competitors':sorted(result,key=lambda r:r['mention_count'],reverse=True),'competitor_summary':{'total_competitors':len(result),'total_mentions':sum(r['mention_count'] for r in result)}}
