"""Protect existing GEO connections when credentials change or a brand is removed."""
import hashlib
import json
import os
import re
import shutil
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID, uuid4

from fastapi import HTTPException


def fingerprint(key, workspace):
    # Existing deployments already use this as their first storage partition.
    return hashlib.sha256((key + ':' + workspace).encode()).hexdigest()


def verify_connection(upstream, key, workspace):
    """The wallet endpoint exposes amounts only. Compare immutable IDs from
    the personal workspace, then verify access to the requested workspace.
    Two invited users can see the same shared brands but pay different wallets.
    """
    if upstream.workspace != workspace:
        raise HTTPException(409, '工作区发生变化，请选择隔离保存')

    def brand_ids(credential, selected):
        rows = upstream.request('GET', '/brands', api_key=credential, workspace_id=selected)
        if not isinstance(rows, list):
            raise HTTPException(409, '无法验证工作区的品牌编号，原连接仍有效')
        try:
            result = {str(UUID(row['id'])) for row in rows}
        except (ValueError, TypeError, AttributeError, KeyError):
            raise HTTPException(409, '工作区的品牌编号无效，无法沿用历史数据') from None
        if len(result) != len(rows):
            raise HTTPException(409, '工作区品牌列表异常，请重新核对')
        return result

    previous = brand_ids(upstream.key, '')
    current = brand_ids(key, '')
    if not previous or previous != current:
        raise HTTPException(409, '新旧密钥的个人工作区品牌编号不一致或为空，无法确认同一账号，已保留原连接')
    if workspace and brand_ids(upstream.key, workspace) != brand_ids(key, workspace):
        raise HTTPException(409, '新旧密钥的目标工作区范围不一致，已保留原连接')


def check_isolation(upstream, target):
    if target == upstream.scope:
        raise HTTPException(409, '该密钥已绑定当前连接，请选择核验后沿用历史')
    state = upstream.get(upstream.owner, '', 'rotation:v1')[0] or {}
    if any(j.get('status') not in ('released', 'failed', 'cancelled') for j in state.get('jobs', [])):
        raise HTTPException(409, '当前连接仍有在途轮询任务，请先完成归档和名额核对后再切换账号')
    if any(not b.get('enabled') and b.get('status') != 'stopped' for b in state.get('brand_monitoring', {}).values()):
        raise HTTPException(409, '当前连接仍有品牌等待确认停用，暂不能切换账号')


def backup_connection(upstream, reason, brand=''):
    """Atomically store a restorable business-data snapshot, without credentials."""
    if not isinstance(reason, str) or not re.fullmatch(r'[a-z0-9-]{1,40}', reason):
        raise HTTPException(422, '备份原因格式无效')
    root = upstream.db.parent
    backup_root = root / 'backups'
    if backup_root.is_symlink():
        raise HTTPException(503, '备份目录不能是符号链接')
    try:
        backup_root.mkdir(mode=0o700, parents=True, exist_ok=True)
    except OSError:
        raise HTTPException(503, '无法创建本地备份目录，操作已中止') from None
    backup_root = backup_root.resolve()
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    backup_id = f'{stamp}-{reason}-{uuid4().hex[:10]}'
    destination = backup_root / backup_id
    staging = backup_root / f'.{backup_id}.incomplete'
    try:
        if upstream.db.is_symlink() or not upstream.db.is_file():
            raise OSError('database missing')
        media_root = root / 'replay-media'
        selected_media = media_root / brand if brand else media_root
        files = []
        if selected_media.is_dir() and not selected_media.is_symlink():
            for directory, subdirectories, filenames in os.walk(selected_media, followlinks=False):
                current = Path(directory)
                subdirectories[:] = [name for name in subdirectories if not (current / name).is_symlink()]
                for name in filenames:
                    path = current / name
                    if (not path.is_symlink() and path.is_file()
                            and path.suffix.lower() in ('.mp4', '.webm', '.mov')
                            and not path.name.endswith(('.part', '.tmp'))):
                        files.append(path)
        size = upstream.db.stat().st_size + sum(p.stat().st_size for p in files)
        if shutil.disk_usage(backup_root).free <= size + 64 * 1024 * 1024:
            raise OSError('insufficient disk')
        staging.mkdir(mode=0o700)
        database = staging / upstream.db.name
        with closing(upstream.connect()) as source, closing(sqlite3.connect(database)) as target:
            source.backup(target)
            # A restored offline copy must not inherit a live worker lease.
            for table in ('rotation_locks', 'mirror_lease'):
                if target.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",(table,)).fetchone():
                    target.execute(f'DELETE FROM {table}')
            target.commit()
            if target.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
                raise sqlite3.DatabaseError('integrity check failed')
        os.chmod(database, 0o600)
        for media in files:
            copy = staging / media.relative_to(root)
            copy.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            shutil.copyfile(media, copy)
            if copy.stat().st_size != media.stat().st_size:
                raise OSError('incomplete media copy')
            os.chmod(copy, 0o600)
        manifest = {
            'schema_version': 3, 'snapshot_type': 'operation', 'id': backup_id,
            'created_at': stamp, 'reason': reason, 'brand_id': brand,
            'connection_id': upstream.scope, 'workspace_id': upstream.workspace,
            'databases': {'unicorn': True, 'monitor': False},
            'settings_files': {'unicorn': False, 'ai': False, 'provider_api': False},
            'private_config_files': 0, 'private_config_bytes': 0,
            'media_files': len(files), 'media_bytes': sum(p.stat().st_size for p in files),
            'database': upstream.db.name,
        }
        manifest['file_sizes'] = {
            str(path.relative_to(staging)).replace('\\', '/'): path.stat().st_size
            for path in staging.rglob('*') if path.is_file() and not path.is_symlink()
        }
        manifest_path = staging / 'manifest.json'
        temporary = staging / '.manifest.json.tmp'
        with os.fdopen(os.open(temporary, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), 'w', encoding='utf-8') as out:
            json.dump(manifest, out, ensure_ascii=False, indent=2)
            out.flush()
            os.fsync(out.fileno())
        os.replace(temporary, manifest_path)
        os.replace(staging, destination)
    except (OSError, sqlite3.Error):
        try:
            if staging.exists() and not staging.is_symlink() and staging.resolve().parent == backup_root:
                shutil.rmtree(staging)
        except OSError:
            pass
        raise HTTPException(503, '本地备份或完整性校验失败，操作已中止，请检查服务器存储') from None
    return backup_id
