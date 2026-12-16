"""Create and verify offline snapshots of the complete local GEO data set."""
import json
import os
import shutil
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException

BACKUP_SCHEMA_VERSION = 2
SUPPORTED_BACKUP_SCHEMAS = {1, BACKUP_SCHEMA_VERSION, 3}
SETTING_FILENAMES = {
    'unicorn': 'unicorn-settings.json',
    'ai': 'ai-settings.json',
    'provider_api': 'provider-api-settings.json',
}


def _regular_files(source):
    """Yield regular files without following symlinked directories."""
    source = Path(source)
    if not source.is_dir() or source.is_symlink():
        return
    for directory, subdirectories, filenames in os.walk(source, followlinks=False):
        current = Path(directory)
        subdirectories[:] = [name for name in subdirectories if not (current / name).is_symlink()]
        for name in filenames:
            path = current / name
            if not path.is_symlink() and path.is_file():
                yield path


def _copy_file(source, destination):
    source = Path(source)
    if not source.is_file() or source.is_symlink():
        return 0
    destination.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    temporary = destination.with_name('.' + destination.name + '.' + uuid4().hex + '.part')
    try:
        shutil.copyfile(source, temporary)
        if temporary.stat().st_size != source.stat().st_size:
            raise OSError('source changed during snapshot')
        os.chmod(temporary, 0o600)
        os.replace(temporary, destination)
    finally:
        temporary.unlink(missing_ok=True)
    return destination.stat().st_size


def _copy_tree(source, destination):
    source = Path(source)
    if not source.is_dir() or source.is_symlink():
        return 0, 0
    count = size = 0
    for path in _regular_files(source):
        if path.name.endswith(('.part', '.tmp')):
            continue
        relative = path.relative_to(source)
        size += _copy_file(path, destination / relative)
        count += 1
    return count, size


def _tree_size(source):
    source = Path(source)
    if not source.is_dir() or source.is_symlink():
        return 0
    return sum(path.stat().st_size for path in _regular_files(source)
               if not path.name.endswith(('.part', '.tmp')))


def _snapshot_sqlite(source_path, destination):
    source_path = Path(source_path)
    if source_path.is_symlink() or not source_path.is_file():
        return False
    destination.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    temporary = destination.with_name('.' + destination.name + '.' + uuid4().hex + '.part')
    try:
        with closing(sqlite3.connect(source_path, timeout=30)) as source, closing(sqlite3.connect(temporary)) as target:
            source.execute('PRAGMA busy_timeout=30000')
            source.backup(target)
            if target.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
                raise sqlite3.DatabaseError('integrity check failed')
            for table in ('rotation_locks', 'mirror_lease'):
                if target.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone():
                    target.execute(f'DELETE FROM {table}')
            target.commit()
        os.chmod(temporary, 0o600)
        os.replace(temporary, destination)
    finally:
        temporary.unlink(missing_ok=True)
    return True


def _integrity(path):
    path = Path(path)
    if path.is_symlink() or not path.is_file():
        return False
    try:
        with closing(sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True)) as conn:
            return conn.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
    except sqlite3.Error:
        return False


def backup_system_data(upstream, *, monitor_db, reports_dir, settings_files=None):
    root = upstream.db.parent
    backup_root = root / 'backups'
    if backup_root.is_symlink():
        raise HTTPException(503, '备份目录不能是符号链接')
    try:
        backup_root.mkdir(mode=0o700, parents=True, exist_ok=True)
    except OSError:
        raise HTTPException(503, '无法创建备份目录，请检查服务器存储') from None
    backup_root = backup_root.resolve()
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    backup_id = f'{stamp}-system-{uuid4().hex[:10]}'
    destination = backup_root / backup_id
    try:
        if upstream.db.is_symlink() or not upstream.db.is_file():
            raise OSError('unicorn database missing')
        source_bytes = upstream.db.stat().st_size + _tree_size(root / 'replay-media') + _tree_size(reports_dir)
        monitor_path = Path(monitor_db)
        if monitor_path.is_file() and not monitor_path.is_symlink():
            source_bytes += monitor_path.stat().st_size
        if upstream.settings_file.is_file() and not upstream.settings_file.is_symlink():
            source_bytes += upstream.settings_file.stat().st_size
        settings_files = settings_files or {}
        if not isinstance(settings_files, dict) or any(role not in SETTING_FILENAMES for role in settings_files):
            raise ValueError('backup settings roles are invalid')
        source_bytes += sum(Path(item).stat().st_size for item in settings_files.values()
                            if Path(item).is_file() and not Path(item).is_symlink())
        required = int(source_bytes * 1.25) + 256 * 1024 * 1024
        if shutil.disk_usage(backup_root).free < required:
            raise OSError('insufficient disk')
        destination.mkdir(mode=0o700)
        if not _snapshot_sqlite(upstream.db, destination / 'data' / 'unicorn.db'):
            raise OSError('unicorn database missing')
        monitor_saved = _snapshot_sqlite(monitor_path, destination / 'data' / 'monitor.db') if monitor_path.is_file() else False
        # The Unicorn connection file is stored alongside its database. Restore it
        # to this runtime path instead of an archive-only private-config folder.
        settings_saved = {}
        configured_files = {'unicorn': upstream.settings_file, **settings_files}
        for role, source in configured_files.items():
            path = Path(source)
            saved = path.is_file() and not path.is_symlink()
            if saved:
                _copy_file(path, destination / 'data' / SETTING_FILENAMES[role])
            settings_saved[role] = saved
        media_count, media_bytes = _copy_tree(root / 'replay-media', destination / 'data' / 'replay-media')
        report_count, report_bytes = _copy_tree(reports_dir, destination / 'reports')
        config_count = sum(settings_saved.values())
        config_bytes = sum((destination / 'data' / SETTING_FILENAMES[role]).stat().st_size
                           for role, saved in settings_saved.items() if saved)
        manifest = {
            'schema_version': BACKUP_SCHEMA_VERSION,
            'id': backup_id,
            'reason': 'system',
            'created_at': datetime.now(timezone.utc).isoformat(),
            'connection_id': upstream.scope,
            'workspace_id': upstream.workspace,
            'databases': {'unicorn': True, 'monitor': monitor_saved},
            'media_files': media_count,
            'media_bytes': media_bytes,
            'report_files': report_count,
            'report_bytes': report_bytes,
            'private_config_files': config_count,
            'private_config_bytes': config_bytes,
            'settings_files': settings_saved,
        }
        manifest['file_sizes'] = {
            str(path.relative_to(destination)).replace('\\', '/'): path.stat().st_size
            for path in destination.rglob('*') if path.is_file() and not path.is_symlink()
        }
        manifest_path = destination / 'manifest.json'
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')
        os.chmod(manifest_path, 0o600)
        return manifest
    except (OSError, sqlite3.Error, ValueError):
        try:
            if destination.exists() and not destination.is_symlink() and destination.resolve().parent == backup_root:
                shutil.rmtree(destination)
        except OSError:
            # Preserve the original snapshot failure; a partial directory is
            # ignored by list_system_backups until its manifest is complete.
            pass
        raise HTTPException(503, '完整备份失败，原有数据未修改；请检查磁盘空间和备份目录') from None


def list_system_backups(upstream, limit=20, *, reason=None):
    backup_root = upstream.db.parent / 'backups'
    if backup_root.is_symlink() or not backup_root.is_dir():
        return []
    rows = []
    for directory in sorted((p for p in backup_root.iterdir() if p.is_dir() and not p.is_symlink()),
                            key=lambda p: p.name, reverse=True):
        manifest = directory / 'manifest.json'
        if not manifest.is_file() or manifest.is_symlink():
            continue
        try:
            payload = json.loads(manifest.read_text(encoding='utf-8'))
        except (OSError, ValueError, TypeError):
            continue
        if (not isinstance(payload, dict) or type(payload.get('schema_version')) is not int
                or payload.get('schema_version') not in SUPPORTED_BACKUP_SCHEMAS
                or payload.get('id') != directory.name):
            continue
        if reason is not None and payload.get('reason') != reason:
            continue
        row = {key: payload.get(key) for key in (
            'id', 'created_at', 'reason', 'databases', 'media_files', 'media_bytes',
            'report_files', 'report_bytes', 'private_config_files')}
        row['id'] = row.get('id') or directory.name
        rows.append(row)
        if len(rows) >= max(1, min(limit, 100)):
            break
    return rows


def verify_system_backup(upstream, backup_id):
    if not isinstance(backup_id, str) or not backup_id or any(c not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-' for c in backup_id):
        raise HTTPException(422, '备份编号格式无效')
    root_path = upstream.db.parent / 'backups'
    if root_path.is_symlink() or not root_path.is_dir():
        raise HTTPException(404, '备份不存在')
    root = root_path.resolve(strict=True)
    candidate = root_path / backup_id
    if candidate.is_symlink():
        raise HTTPException(404, '备份不存在')
    try:
        destination = candidate.resolve(strict=True)
    except OSError:
        raise HTTPException(404, '备份不存在') from None
    if destination.parent != root or not destination.is_dir():
        raise HTTPException(404, '备份不存在')
    manifest_path = destination / 'manifest.json'
    if manifest_path.is_symlink() or not manifest_path.is_file():
        raise HTTPException(422, '备份清单损坏')
    try:
        manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        raise HTTPException(422, '备份清单损坏') from None
    if (not isinstance(manifest, dict) or type(manifest.get('schema_version')) is not int
            or manifest.get('schema_version') not in SUPPORTED_BACKUP_SCHEMAS
            or manifest.get('id') != backup_id):
        raise HTTPException(422, '备份编号与清单不一致')
    inventory = manifest.get('file_sizes')
    if not isinstance(inventory, dict):
        raise HTTPException(422, '备份缺少文件完整性清单')
    verified_paths = {}
    for relative, expected_size in inventory.items():
        if (not isinstance(relative, str) or not relative or relative.startswith('/')
                or '\\' in relative or ':' in relative
                or any(part in ('', '.', '..') for part in relative.split('/'))
                or type(expected_size) is not int or expected_size < 0):
            raise HTTPException(422, '备份文件路径无效')
        path = destination
        for part in relative.split('/'):
            path = path / part
            if path.is_symlink():
                raise HTTPException(422, '备份文件路径无效')
        try:
            resolved = path.resolve(strict=True)
        except OSError:
            raise HTTPException(422, '备份文件缺失或大小不一致') from None
        if destination not in resolved.parents or not resolved.is_file() or resolved.stat().st_size != expected_size:
            raise HTTPException(422, '备份文件缺失或大小不一致')
        verified_paths[relative] = resolved
    database_info = manifest.get('databases')
    if not isinstance(database_info, dict) or not database_info.get('unicorn'):
        raise HTTPException(422, '备份数据库清单不完整')
    schema = manifest.get('schema_version')
    if schema == 3:
        database_name = manifest.get('database')
        if (manifest.get('snapshot_type') != 'operation' or not isinstance(database_name, str)
                or not database_name or Path(database_name).name != database_name
                or database_name not in verified_paths):
            raise HTTPException(422, '操作快照数据库清单不完整')
        unicorn_path = verified_paths[database_name]
    else:
        if 'data/unicorn.db' not in verified_paths:
            raise HTTPException(422, '备份数据库清单不完整')
        unicorn_path = verified_paths['data/unicorn.db']
    has_monitor = bool(database_info.get('monitor'))
    monitor_path = verified_paths.get('data/monitor.db')
    if has_monitor and monitor_path is None:
        raise HTTPException(422, '备份数据库清单不完整')
    if schema == BACKUP_SCHEMA_VERSION or schema == 3:
        settings = manifest.get('settings_files')
        if not isinstance(settings, dict):
            raise HTTPException(422, '备份配置清单不完整')
        if schema == 3 and any(settings.get(role) is True for role in SETTING_FILENAMES):
            raise HTTPException(422, '操作快照不应包含密钥配置')
        for role, filename in SETTING_FILENAMES.items():
            expected_path = f'data/{filename}'
            if settings.get(role) is True and expected_path not in verified_paths:
                raise HTTPException(422, '备份配置清单不完整')
    databases = {
        'unicorn': _integrity(unicorn_path),
        'monitor': not has_monitor or _integrity(monitor_path),
    }
    return {'id': backup_id, 'valid': all(databases.values()), 'databases': databases,
            'files_verified':len(inventory),
            'media_files': manifest.get('media_files', 0), 'report_files': manifest.get('report_files', 0),
            'private_config_files': manifest.get('private_config_files', 0)}
