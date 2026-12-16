"""Verify a GEO system snapshot and materialize it into a new recovery directory.

This script never overwrites a live data directory. Point the application at the
recovery directory only after reviewing the copied data and configuration.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sqlite3
from pathlib import Path
from uuid import uuid4

SUPPORTED_SCHEMAS = {1, 2, 3}
LEGACY_SETTINGS = {
    'private-config/unicorn-settings.json': 'data/unicorn-settings.json',
    'private-config/ai-settings.json': 'data/ai-settings.json',
    'private-config/provider-api-settings.json': 'data/provider-api-settings.json',
}


def _inventory_path(root: Path, relative: object) -> tuple[str, Path]:
    if (not isinstance(relative, str) or not relative or relative.startswith('/')
            or '\\' in relative or ':' in relative
            or any(part in ('', '.', '..') for part in relative.split('/'))):
        raise ValueError('备份文件路径无效')
    path = root
    for part in relative.split('/'):
        path = path / part
        if path.is_symlink():
            raise ValueError(f'备份文件包含符号链接：{relative}')
    try:
        resolved = path.resolve(strict=True)
    except OSError:
        raise ValueError(f'备份文件缺失：{relative}') from None
    if root not in resolved.parents or not resolved.is_file():
        raise ValueError(f'备份文件路径越界或不是普通文件：{relative}')
    return relative, resolved


def _integrity(path: Path) -> bool:
    try:
        with sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True) as conn:
            return conn.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
    except sqlite3.Error:
        return False


def verify(source: Path) -> tuple[Path, dict, dict[str, Path]]:
    requested = source.expanduser().absolute()
    if requested.is_symlink():
        raise ValueError('备份目录不能是符号链接')
    try:
        source = requested.resolve(strict=True)
    except OSError:
        raise ValueError('备份目录不存在') from None
    if not source.is_dir():
        raise ValueError('备份目录无效')
    manifest_path = source / 'manifest.json'
    if manifest_path.is_symlink() or not manifest_path.is_file():
        raise ValueError('备份清单不存在或无效')
    try:
        manifest = json.loads(manifest_path.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        raise ValueError('备份清单损坏') from None
    if (not isinstance(manifest, dict) or type(manifest.get('schema_version')) is not int
            or manifest.get('schema_version') not in SUPPORTED_SCHEMAS
            or manifest.get('id') != source.name):
        raise ValueError('不支持的备份版本或编号不匹配')
    inventory = manifest.get('file_sizes')
    if not isinstance(inventory, dict):
        raise ValueError('备份没有文件完整性清单')
    verified = {}
    for relative, size in inventory.items():
        if type(size) is not int or size < 0:
            raise ValueError(f'备份文件大小无效：{relative}')
        name, path = _inventory_path(source, relative)
        if path.stat().st_size != size:
            raise ValueError(f'备份文件大小不一致：{name}')
        verified[name] = path

    databases = manifest.get('databases')
    if not isinstance(databases, dict) or not databases.get('unicorn'):
        raise ValueError('备份数据库清单不完整')
    if manifest.get('schema_version') == 3:
        database_name = manifest.get('database')
        if (manifest.get('snapshot_type') != 'operation' or not isinstance(database_name, str)
                or not database_name or Path(database_name).name != database_name
                or database_name not in verified):
            raise ValueError('操作快照数据库清单不完整')
        database_paths = [database_name]
    else:
        database_paths = ['data/unicorn.db']
    if databases.get('monitor'):
        database_paths.append('data/monitor.db')
    for name in database_paths:
        if name not in verified:
            raise ValueError(f'数据库文件缺失：{Path(name).name}')
        if not _integrity(verified[name]):
            raise ValueError(f'数据库完整性校验失败：{Path(name).name}')

    if manifest.get('schema_version') in (2, 3):
        settings = manifest.get('settings_files')
        if not isinstance(settings, dict):
            raise ValueError('备份配置清单不完整')
        if manifest.get('schema_version') == 3 and any(settings.get(role) is True
                                                       for role in ('unicorn', 'ai', 'provider_api')):
            raise ValueError('操作快照不能包含密钥配置')
        expected = {
            'unicorn': 'data/unicorn-settings.json',
            'ai': 'data/ai-settings.json',
            'provider_api': 'data/provider-api-settings.json',
        }
        for role, relative in expected.items():
            if settings.get(role) is True and relative not in verified:
                raise ValueError(f'备份配置文件缺失：{Path(relative).name}')
    return source, manifest, verified


def restore(source: Path, destination: Path) -> dict:
    source, manifest, files = verify(source)
    requested = destination.expanduser().absolute()
    if requested.is_symlink():
        raise ValueError('恢复目录不能是符号链接')
    if requested.exists() and (not requested.is_dir() or any(requested.iterdir())):
        raise ValueError('恢复目录必须不存在或为空；现有内容不会被覆盖')
    requested.parent.mkdir(parents=True, exist_ok=True)
    target = requested.parent.resolve(strict=True) / requested.name
    if target.is_symlink():
        raise ValueError('恢复目录不能是符号链接')
    if target.exists() and (not target.is_dir() or any(target.iterdir())):
        raise ValueError('恢复目录必须不存在或为空；现有内容不会被覆盖')
    if target == source or target in source.parents or source in target.parents:
        raise ValueError('恢复目录不能与备份目录重叠')

    staging = target.parent / f'.geo-restore-{uuid4().hex}'
    staging.mkdir(mode=0o700)
    try:
        schema = manifest['schema_version']
        for relative, original in files.items():
            if schema == 1:
                restore_relative = LEGACY_SETTINGS.get(relative, relative)
            elif schema == 3 and relative == manifest['database']:
                restore_relative = 'data/unicorn.db'
            elif schema == 3 and relative.startswith('replay-media/'):
                restore_relative = 'data/' + relative
            else:
                restore_relative = relative
            output = staging.joinpath(*restore_relative.split('/'))
            output.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            shutil.copy2(original, output)
        if target.exists():
            target.rmdir()
        try:
            os.replace(staging, target)
        except OSError:
            if not target.exists():
                try:
                    target.mkdir(mode=0o700)
                except OSError:
                    pass
            raise
    except (OSError, shutil.Error):
        shutil.rmtree(staging, ignore_errors=True)
        raise

    configured = manifest.get('settings_files') or {}
    if schema == 1:
        configured = {
            role: (old_path in files or new_path in files)
            for role, old_path, new_path in (
                ('unicorn', 'private-config/unicorn-settings.json', 'data/unicorn-settings.json'),
                ('ai', 'private-config/ai-settings.json', 'data/ai-settings.json'),
                ('provider_api', 'private-config/provider-api-settings.json', 'data/provider-api-settings.json'),
            )
        }
    return {
        'source': str(source),
        'destination': str(target),
        'files_verified': len(files),
        'databases': manifest.get('databases', {}),
        'media_files': manifest.get('media_files', 0),
        'report_files': manifest.get('report_files', 0),
        'settings_files': configured,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('backup', type=Path, help='完整备份目录')
    parser.add_argument('--restore-to', type=Path, required=True, help='新的隔离恢复目录，必须为空')
    args = parser.parse_args()
    try:
        result = restore(args.backup, args.restore_to)
    except (OSError, ValueError, sqlite3.Error) as exc:
        parser.error(str(exc))
        return 2
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
