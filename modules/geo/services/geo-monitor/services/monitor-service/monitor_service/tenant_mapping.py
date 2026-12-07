"""P-2 entity-map reader: JWT tenant_id -> customer organization -> GEO brands.

Phase 3 integration seam (PRD-SITEATLAS P-2 / §9). The platform layer's
entity map (delivery core src/entity-map.js) is the single source of
truth aligning customer organizations with delivery projects, GEO
brands (upstream brand ids) and retrieval spaces. The subscription
site signs embed JWTs whose tenant_id IS the organization id; this
reader resolves that mapping read-only so the GEO module never guesses
another module's keys and never keeps a second copy of the mapping.

The store is a small SQLite file with exactly two tables —
organizations(id, name, created_at) and entity_links(kind,
external_id, org_id, label, created_at) — and that schema is the P-2
contract surface (a delivery-core test pins it). Reads are read-only
(mode=ro); a missing file or missing tables simply means "no mapping"
and callers fail closed.
"""
from __future__ import annotations

import sqlite3
from contextlib import closing
from pathlib import Path


class EntityMapResolver:
    def __init__(self, path):
        self.path = Path(path) if path else None

    def _connect(self):
        if self.path is None or not self.path.is_file():
            return None
        try:
            return sqlite3.connect(f"file:{self.path}?mode=ro", uri=True)
        except sqlite3.Error:
            return None

    def _query(self, sql, params):
        conn = self._connect()
        if conn is None:
            return []
        try:
            with closing(conn):
                return conn.execute(sql, params).fetchall()
        except sqlite3.Error:
            return []

    def organization(self, org_id):
        """Return {'id', 'name'} for a mapped organization, else None."""
        if not org_id:
            return None
        rows = self._query("SELECT id, name FROM organizations WHERE id=?", (org_id,))
        if not rows:
            return None
        return {"id": rows[0][0], "name": rows[0][1]}

    def brands_for_org(self, org_id):
        """Upstream GEO brand ids linked to the organization (P-2 geo_brand links)."""
        if not org_id:
            return []
        rows = self._query(
            "SELECT external_id FROM entity_links WHERE kind='geo_brand' AND org_id=? ORDER BY external_id",
            (org_id,),
        )
        return [row[0] for row in rows]

    def org_for_brand(self, brand_id):
        """Owning organization id for an upstream brand id, else None."""
        if not brand_id:
            return None
        rows = self._query(
            "SELECT org_id FROM entity_links WHERE kind='geo_brand' AND external_id=?",
            (brand_id,),
        )
        return rows[0][0] if rows else None
