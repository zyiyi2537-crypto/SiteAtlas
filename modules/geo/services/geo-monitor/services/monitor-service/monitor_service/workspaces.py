"""Brand workspace state lives beside the replica; browser copies are caches."""
import json
import time
from contextlib import closing
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator

from .connection_safety import backup_connection
from .display_cache import display_read


class WorkspaceWrite(BaseModel):
    model_config = ConfigDict(extra='forbid')
    state: dict[str, Any]
    version: int = Field(ge=0)
    import_only: bool = False

    @field_validator('state')
    @classmethod
    def bounded_state(cls, value):
        if len(json.dumps(value,ensure_ascii=False).encode())>1_500_000:
            raise ValueError('工作区内容过大，请先导出历史记录')
        allowed={'brand','unicornBrandId','provider','activeProviders','collectionModes','country','prompt','customPrompts','personas','fanoutPrompts','niche','nicheQueries','cronExpr','githubWorkflow','competitors','battlecards','competitorAudits','runs','latestReportJobId','monitoredBrand','auditUrl','auditReport','scheduleEnabled','scheduleIntervalMs','lastScheduledRun','driftAlerts'}
        if set(value)-allowed:raise ValueError('不支持的工作区字段')
        if not isinstance(value.get('brand'),dict):raise ValueError('品牌设置格式无效')
        return value


class BrandDelete(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    name_confirm: str = Field(min_length=1, max_length=200)


def build_workspace_router(u,identity,owned,rotation):
    with closing(u.connect()) as conn,conn:
        conn.execute('CREATE TABLE IF NOT EXISTS brand_workspaces(scope TEXT,tenant TEXT,brand TEXT,value TEXT,version INTEGER NOT NULL DEFAULT 0,archived INTEGER NOT NULL DEFAULT 0,updated REAL,PRIMARY KEY(scope,tenant,brand))')
    router=APIRouter()

    def read(tenant,brand):
        u.reload_config()
        with closing(u.connect()) as conn:
            row=conn.execute('SELECT value,version,archived,updated FROM brand_workspaces WHERE scope=? AND tenant=? AND brand=?',(u.scope,tenant,brand)).fetchone()
        return {'state':json.loads(row[0]) if row and row[0] else None,'version':row[1] if row else 0,'archived':bool(row[2]) if row else False,'updated_at':row[3] if row else None}

    @router.get('/workspaces')
    def listing(request: Request, tenant=Depends(identity)):
        return display_read(u, request, tenant, '', lambda: workspace_list(tenant))

    def workspace_list(tenant):
        brands=u.brands(tenant)
        active=[];archived=[]
        for b in brands:
            saved=read(tenant,b['id'])
            if saved['archived']:archived.append(b['id']);continue
            active.append({'id':'brand-'+b['id'],'unicornBrandId':b['id'],'brandName':b['name'],'createdAt':b.get('created_at') or ''})
        return {'data':active,'archived_brand_ids':archived,'sync':u.mirror.status(tenant)}

    @router.get('/brands/{brand_id}/workspace')
    def get(ctx=Depends(owned)):
        return {'data':read(*ctx)}

    @router.put('/brands/{brand_id}/workspace')
    def write(payload:WorkspaceWrite,ctx=Depends(owned)):
        tenant,brand=ctx
        if payload.state.get('unicornBrandId')!=brand:raise HTTPException(422,'工作区品牌编号不一致')
        state={**payload.state,'scheduleEnabled':False}
        with closing(u.connect()) as conn,conn:
            conn.execute('BEGIN IMMEDIATE')
            row=conn.execute('SELECT value,version,archived FROM brand_workspaces WHERE scope=? AND tenant=? AND brand=?',(u.scope,tenant,brand)).fetchone()
            if row and row[2]:raise HTTPException(410,'此品牌工作区已移除，不能从旧设备自动恢复')
            if payload.import_only and row and row[0]:return {'data':read(tenant,brand)}
            version=row[1] if row else 0
            if not payload.import_only and version!=payload.version:raise HTTPException(409,'工作区已在其他页面更新，请刷新后再保存；当前修改仍保留在本设备')
            conn.execute('INSERT OR REPLACE INTO brand_workspaces VALUES(?,?,?,?,?,?,?)',(u.scope,tenant,brand,json.dumps(state,ensure_ascii=False),version+1,0,time.time()))
        return {'data':read(tenant,brand)}

    @router.delete('/brands/{brand_id}/workspace')
    def archive(ctx=Depends(owned)):
        tenant,brand=ctx
        # Archiving a UI workspace must not silently change paid tasks/history.
        saved=rotation.monitoring_status(brand)
        if saved.get('enabled',True) or saved.get('status')!='stopped':
            raise HTTPException(409,'请先在监测问题中关闭该品牌监测，再移除工作区')
        with closing(u.connect()) as conn,conn:
            conn.execute('INSERT INTO brand_workspaces VALUES(?,?,?,NULL,1,1,?) ON CONFLICT(scope,tenant,brand) DO UPDATE SET archived=1,version=brand_workspaces.version+1,updated=excluded.updated',(u.scope,tenant,brand,time.time()))
        return {'ok':True}

    @router.delete('/brands/{brand_id}')
    def delete_brand(payload: BrandDelete, ctx=Depends(owned)):
        tenant,brand=ctx
        record=next((row for row in u.brands(tenant) if row.get('id')==brand),None)
        if not record:
            raise HTTPException(404,'上游品牌不存在或已删除')
        if payload.name_confirm != record.get('name'):
            raise HTTPException(422,'输入的品牌名称与上游记录不一致')

        # The rotation worker shares this lock, so it cannot submit a topic while
        # the upstream brand and its local admission state are being removed.
        with rotation.transaction():
            backup = backup_connection(u, 'brand-delete', brand)
            result=u.request('DELETE',f'/brands/{brand}',body={'name_confirm':payload.name_confirm})
            confirmed = isinstance(result,dict) and result.get('deleted') is not False and (
                result.get('deleted_brand_id') == brand or result.get('deleted') is True and result.get('id') == brand)
            if not confirmed:
                raise HTTPException(502, '删除结果尚未确认，请核对上游品牌状态，已保留本地数据')
            rotation.forget_brand(brand)
            u.reload_config()
            with closing(u.connect()) as conn,conn:
                conn.execute('BEGIN IMMEDIATE')
                conn.execute('DELETE FROM unicorn_state WHERE scope=? AND tenant=? AND brand=?',(u.scope,tenant,brand))
                conn.execute('DELETE FROM brand_workspaces WHERE scope=? AND tenant=? AND brand=?',(u.scope,tenant,brand))
                conn.execute('DELETE FROM mirror_tasks WHERE scope=? AND tenant=? AND brand=?',(u.scope,tenant,brand))
                catalog=conn.execute('SELECT value FROM unicorn_state WHERE scope=? AND tenant=? AND brand=? AND key=?',(u.scope,tenant,'','mirror:brands')).fetchone()
                brands=json.loads(catalog[0]) if catalog else []
                brands=[row for row in brands if row.get('id')!=brand]
                conn.execute('INSERT OR REPLACE INTO unicorn_state VALUES (?,?,?,?,?,?)',(u.scope,tenant,'','mirror:brands',json.dumps(brands,ensure_ascii=False),time.time()))
                conn.execute('DELETE FROM unicorn_state WHERE scope=? AND tenant=? AND brand=? AND key=?',(u.scope,tenant,'','cache:/brands:{}'))
        return {'ok':True,'brand_name':record.get('name',''),'upstream':result,'backup_id':backup}

    return router
