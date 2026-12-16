"""Rebuild derived GEO query indexes without changing source evidence."""
from __future__ import annotations

import argparse
import os
import sys
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'services' / 'geo-monitor' / 'services' / 'monitor-service'))

from monitor_service.unicorn import Upstream
from monitor_service.answer_archive import ensure_answer_index
from monitor_service.report_index import ensure_report_index
from monitor_service.sentiment_archive import ensure_mention_index


def rebuild(data_dir: Path) -> dict[str, int]:
    upstream = Upstream(data_dir)
    with closing(upstream.connect()) as conn, conn:
        conn.execute('BEGIN IMMEDIATE')
        conn.execute('DELETE FROM answer_topics')
        conn.execute('DELETE FROM answer_index_state')
        conn.execute('DELETE FROM mention_records')
        conn.execute('DELETE FROM mention_index_state')
        conn.execute('DELETE FROM report_summaries')
        conn.execute('DELETE FROM report_index_state')
        rows = conn.execute('''SELECT scope,tenant,brand,
                MAX(key LIKE 'replay:%' OR key LIKE 'rotation-evidence:%'),
                MAX(key='mirror:mentions'), MAX(key LIKE 'report:%')
            FROM unicorn_state GROUP BY scope,tenant,brand''').fetchall()
    active = upstream.scope
    counts = {'answer_scopes': 0, 'mention_scopes': 0, 'report_scopes': 0}
    try:
        for scope, tenant, brand, has_answers, has_mentions, has_reports in rows:
            upstream.scope = scope
            if brand and has_answers:
                ensure_answer_index(upstream, tenant, brand)
                counts['answer_scopes'] += 1
            if brand and has_mentions:
                ensure_mention_index(upstream, tenant, brand)
                counts['mention_scopes'] += 1
            if brand and has_reports:
                ensure_report_index(upstream, tenant, brand)
                counts['report_scopes'] += 1
    finally:
        upstream.scope = active
    with closing(upstream.connect()) as conn:
        if conn.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
            raise RuntimeError('索引重建后 SQLite 完整性校验失败')
    return counts


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data-dir', type=Path, default=Path(os.environ.get('MONITOR_DATA_DIR') or
                        Path(__file__).resolve().parents[1] / 'services' / 'geo-monitor' / 'services' / 'monitor-service' / 'data'))
    args = parser.parse_args()
    result = rebuild(args.data_dir)
    print('派生索引已重建（回答、口碑、报告）；原始归档未修改。')
    for key, value in result.items():
        print(f'{key}: {value}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
