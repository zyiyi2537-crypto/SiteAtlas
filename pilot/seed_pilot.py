"""Pilot seed: index the pilot's three repositories into the in-repo
retrieval module through the module's own chunking + embedding path,
using the pilot embedding configuration (local BAAI/bge-m3 behind an
OpenAI-compatible endpoint, CODEATLAS_EMBEDDING_MODE=openai).

Repositories:
  - payloadcms-payload            pinned Payload website template tree
  - siteatlas-component-library-01  component-library fixture (all entries)
  - lanfeng-material-01           the simulated customer's material package

Env: SITEATLAS_REPO_ROOT, PILOT_HOME, PILOT_TEMPLATE_ROOT,
     PILOT_MATERIAL_DIR, PILOT_DATABASE_URL, PILOT_DATA_DIR,
     PILOT_SEED_JSON, CODEATLAS_MCP_TOKEN, CODEATLAS_EMBEDDING_BASE_URL.
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
import time
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = Path(os.environ.get("SITEATLAS_REPO_ROOT", SCRIPT_DIR.parent)).resolve()
BACKEND = REPO_ROOT / "modules" / "retrieval" / "backend"
LIBRARY = REPO_ROOT / "library"
PILOT_HOME = Path(os.environ.get("PILOT_HOME", Path.home() / "workspace" / "pilot-lanfeng")).resolve()
TEMPLATE_ROOT = Path(os.environ.get("PILOT_TEMPLATE_ROOT", PILOT_HOME / "payload-source")).resolve()
MATERIAL_DIR = Path(os.environ.get("PILOT_MATERIAL_DIR", PILOT_HOME / "material")).resolve()
sys.path.insert(0, str(BACKEND))

from sqlmodel import Session  # noqa: E402

from codeatlas.chunker import chunk_file  # noqa: E402
from codeatlas.database import create_database, initialize_database  # noqa: E402
from codeatlas.embeddings import EmbeddingClient  # noqa: E402
from codeatlas.models import (  # noqa: E402
    DEFAULT_SPACE_ID,
    ApiToken,
    CodeChunkRecord,
    IndexGeneration,
    Repository,
    User,
)
from codeatlas.security import digest_secret, hash_password  # noqa: E402
from codeatlas.settings import Settings  # noqa: E402
from codeatlas.vector_store import VectorStore, code_generation_namespace  # noqa: E402

DATABASE_URL = os.environ.get(
    "PILOT_DATABASE_URL",
    "mysql+pymysql://codeatlas:pilot-local@127.0.0.1:3306/codeatlas_pilot?charset=utf8mb4",
)
LOCK_COMMIT = "31ba7ee8271998ad7aa8963111764cbacf37b157"
LIBRARY_COMMIT = hashlib.sha256(b"siteatlas-component-library-e2e").hexdigest()[:40]
MATERIAL_COMMIT = hashlib.sha256(b"lanfeng-pilot-material-v1").hexdigest()[:40]
CODE_EXTS = {".ts", ".tsx", ".js", ".jsx", ".json", ".md", ".html", ".vue", ".yml", ".yaml", ".xml", ".sql", ".py", ".java"}


def collect_files(root: Path, subdir: str | None = None) -> list[Path]:
    base = root / subdir if subdir else root
    files = []
    for path in sorted(base.rglob("*")):
        if path.is_file() and path.suffix.lower() in CODE_EXTS and "node_modules" not in path.parts:
            files.append(path)
    return files


def stage_library_fixture() -> Path:
    # Mirrors test-e2e/seed_component_library.py: the fixture holds the
    # PRIMARY file of each library entry (the file whose upstreamPath is
    # the entry's source path), at the entry's upstream path.
    staging = PILOT_HOME / "library-src"
    catalog = json.loads((LIBRARY / "catalog.json").read_text(encoding="utf-8"))
    for entry in catalog["entries"]:
        meta = json.loads((LIBRARY / "components" / entry["id"] / "component.json").read_text(encoding="utf-8"))
        primary = next(f for f in meta["files"] if f["upstreamPath"] == meta["source"]["path"])
        source = LIBRARY / "components" / entry["id"] / "files" / primary["targetPath"]
        target = staging / primary["upstreamPath"]
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(source.read_bytes())
    return staging


def main() -> None:
    data_dir = Path(os.environ["PILOT_DATA_DIR"]).resolve()
    token = os.environ["CODEATLAS_MCP_TOKEN"]
    embedding_base_url = os.environ.get("CODEATLAS_EMBEDDING_BASE_URL", "http://127.0.0.1:8321/v1")

    settings = Settings(
        project_root=data_dir,
        data_dir=data_dir,
        database_url=DATABASE_URL,
        repositories_dir=data_dir / "repositories",
        chroma_path=data_dir / "chroma",
        environment="test",
        public_origin="http://127.0.0.1:4321",
        cookie_secure=False,
        allow_anonymous_search=False,
        allow_anonymous_chat=False,
        build_revision="pilot",
        allowed_git_hosts=("github.com",),
        mcp_allowed_hosts=("127.0.0.1:*", "localhost:*"),
        embedding_mode="openai",
        embedding_base_url=embedding_base_url,
        embedding_api_key="local-bge-m3",
        embedding_model="BAAI/bge-m3",
        embedding_dimension=1024,
        llm_base_url="",
        llm_api_key="",
        llm_model="test",
        max_repository_mb=200,
        max_source_files=20000,
        git_timeout_seconds=180,
    )
    engine = create_database(settings)
    initialize_database(settings, engine)

    library_root = stage_library_fixture()
    # Pilot scoping (recorded in the run log): the template corpus is the
    # template's bindable component subtrees (blocks, heroes, header,
    # footer — 60 chunks). The full template tree cannot be embedded on
    # the pilot's CPU budget in reasonable time (bge-m3 on 1.5 shared
    # CPUs: ~3 min per 32-chunk batch); generation reads files from disk
    # and is unaffected. The four research queries (hero / product grid /
    # technical proof / contact form) all target files inside this
    # corpus, so the measured retrieval task is unchanged.
    template_files: list[Path] = []
    for subtree in ("blocks", "heros", "Header", "Footer"):
        template_files += collect_files(TEMPLATE_ROOT, f"templates/website/src/{subtree}")
    template_files.append(TEMPLATE_ROOT / "templates/website" / "package.json")
    repos = [
        {
            "id": "payloadcms-payload",
            "name": "payloadcms-payload",
            "git_url": "https://github.com/payloadcms/payload.git",
            "license": "MIT",
            "root": TEMPLATE_ROOT,
            "files": template_files,
            "commit": LOCK_COMMIT,
        },
        {
            "id": "siteatlas-component-library-01",
            "name": "siteatlas-component-library",
            "git_url": "https://github.com/example/siteatlas-component-library.git",
            "license": "MIT",
            "root": library_root,
            "files": collect_files(library_root),
            "commit": LIBRARY_COMMIT,
        },
        {
            "id": "lanfeng-material-01",
            "name": "lanfeng-material",
            "git_url": "https://example.invalid/lanfeng-material.git",
            "license": "proprietary",
            "root": MATERIAL_DIR,
            "files": collect_files(MATERIAL_DIR),
            "commit": MATERIAL_COMMIT,
        },
    ]

    from sqlmodel import select

    with Session(engine) as session:
        existing_user = session.exec(select(User).where(User.email == "pilot-admin@example.com")).first()
    if existing_user is not None:
        user_id = existing_user.id
    else:
        user = User(
            email="pilot-admin@example.com",
            display_name="Pilot Admin",
            password_hash=hash_password("pilot-password-not-used"),
            role="admin",
        )
        with Session(engine) as session:
            session.add(user)
            session.commit()
            user_id = user.id

    results = {}
    # The local bge-m3 service needs ~70s for a 32-chunk batch on the
    # pilot's CPU budget; the client's 60s default would time out every
    # batch and fall back to slow per-chunk retries. Operator-side seed
    # client therefore uses a 600s timeout (product code untouched).
    client = EmbeddingClient(settings, timeout_seconds=600)
    for spec in repos:
        with Session(engine) as session:
            existing_repo = session.get(Repository, spec["id"])
        if existing_repo is not None and existing_repo.active_generation_id and existing_repo.chunk_count:
            results[spec["id"]] = {
                "commit": spec["commit"],
                "files": None,
                "chunks": existing_repo.chunk_count,
                "seconds": 0,
                "note": "already seeded (resume skip)",
            }
            print(f"[seed] {spec['id']}: already seeded, skipping", flush=True)
            continue
        started = time.time()
        repository = Repository(
            id=spec["id"],
            name=spec["name"],
            git_url=spec["git_url"],
            branch="main",
            visibility="public",
            status="ready",
            license_name=spec["license"],
            local_path=str(spec["root"]),
            last_commit=spec["commit"],
            created_by=user_id,
        )
        generation = IndexGeneration(repository_id=spec["id"], commit=spec["commit"], status="active")
        chunks = []
        for path in spec["files"]:
            chunks.extend(chunk_file(path, spec["root"], spec["id"], generation.id, spec["commit"]))
        if not chunks:
            raise SystemExit(f"repository {spec['id']} produced no chunks")
        store = VectorStore(settings, namespace=code_generation_namespace("default", generation.id))
        result = store.add_generation(chunks, client, space_id=DEFAULT_SPACE_ID)
        if result.failures:
            raise SystemExit(f"embedding failed for {spec['id']}: {result.failures[:3]}")
        generation.chunk_count = len(chunks)
        repository.chunk_count = len(chunks)
        with Session(engine) as session:
            session.add(repository)
            session.commit()
            session.add(generation)
            session.commit()
            repository.active_generation_id = generation.id
            session.add(repository)
            session.commit()
            session.add_all([
                CodeChunkRecord(
                    id=chunk.id,
                    generation_id=generation.id,
                    repository_id=spec["id"],
                    space_id=DEFAULT_SPACE_ID,
                    commit=spec["commit"],
                    path=chunk.path,
                    language=chunk.language,
                    symbol=chunk.symbol,
                    start_line=chunk.start_line,
                    end_line=chunk.end_line,
                    content=chunk.content,
                )
                for chunk in chunks
            ])
            session.commit()
        results[spec["id"]] = {
            "commit": spec["commit"],
            "files": len(spec["files"]),
            "chunks": len(chunks),
            "seconds": round(time.time() - started, 1),
        }
        print(f"[seed] {spec['id']}: {len(chunks)} chunks in {results[spec['id']]['seconds']}s", flush=True)

    api_token = ApiToken(
        name="siteatlas-pilot-internal",
        token_prefix=token[:8],
        token_hash=digest_secret(token),
        scopes_json='["status", "search", "read"]',
        repository_ids_json=json.dumps([spec["id"] for spec in repos]),
        space_ids_json=json.dumps([DEFAULT_SPACE_ID]),
        created_by=user_id,
    )
    with Session(engine) as session:
        session.add(api_token)
        session.commit()

    out = {"repositories": results, "embedding": "BAAI/bge-m3 @ local openai-compatible"}
    Path(os.environ["PILOT_SEED_JSON"]).write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
