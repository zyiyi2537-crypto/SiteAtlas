"""Component-library e2e seed (PRD-SITEATLAS §4.4 C-4): indexes the
component library's own component files into the in-repo retrieval
module through the module's own chunking + embedding path, so the
delivery-core e2e test (test-e2e/component-library-internal.test.js)
can prove library components are retrievable through the product's own
mechanisms — not a side channel.

The fixture repository holds the primary file of each seeded library
entry at the entry's upstream path (e.g.
templates/website/src/blocks/CallToAction/Component.tsx), with content
read verbatim from library/components/<id>/files/. Provisioning mirrors
test-e2e/seed_retrieval.py (same MySQL recipe as the phase1-suites
retrieval-backend job).

Inputs (env): E2E_DATABASE_URL, E2E_DATA_DIR, E2E_SEED_JSON,
CODEATLAS_MCP_TOKEN, CODEATLAS_EMBEDDING_DIMENSION (128).
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent / "modules" / "retrieval" / "backend"
LIBRARY = Path(__file__).resolve().parent.parent / "library"
sys.path.insert(0, str(BACKEND))

from sqlalchemy import create_engine, text  # noqa: E402
from sqlalchemy.engine import make_url  # noqa: E402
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

REPOSITORY_ID = "siteatlas-component-library-01"
FIXTURE_COMMIT = hashlib.sha256(b"siteatlas-component-library-e2e").hexdigest()[:40]
DATABASE_NAME = "codeatlas_e2e_library"

# Library entries whose primary component file is indexed. Paths in the
# fixture are the entries' upstream paths so retrieval evidence resolves
# back to library entries by path.
SEEDED_ENTRY_IDS = [
    "payload-website--call-to-action",
    "payload-website--content",
    "payload-website--media-block",
    "ducksss--faq-grid",
]


def load_fixture_files() -> tuple[dict[str, str], list[dict[str, str]]]:
    files: dict[str, str] = {}
    seeded: list[dict[str, str]] = []
    for entry_id in SEEDED_ENTRY_IDS:
        entry_dir = LIBRARY / "components" / entry_id
        meta = json.loads((entry_dir / "component.json").read_text(encoding="utf-8"))
        primary = next(
            f for f in meta["files"] if f["upstreamPath"] == meta["source"]["path"]
        )
        content = (entry_dir / "files" / primary["targetPath"]).read_text(
            encoding="utf-8"
        )
        files[meta["source"]["path"]] = content
        seeded.append(
            {
                "entry_id": entry_id,
                "name": meta["name"],
                "path": meta["source"]["path"],
                "license": meta["source"]["license"],
            }
        )
    return files, seeded


def main() -> None:
    admin_url = make_url(os.environ["E2E_DATABASE_URL"])
    data_dir = Path(os.environ["E2E_DATA_DIR"]).resolve()
    token = os.environ["CODEATLAS_MCP_TOKEN"]
    dimension = int(os.getenv("CODEATLAS_EMBEDDING_DIMENSION", "128"))
    fixture_files, seeded = load_fixture_files()

    admin_engine = create_engine(
        admin_url.set(database="mysql"), isolation_level="AUTOCOMMIT", pool_pre_ping=True
    )
    with admin_engine.connect() as connection:
        connection.execute(
            text(
                f"CREATE DATABASE IF NOT EXISTS `{DATABASE_NAME}` "
                "CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"
            )
        )
    admin_engine.dispose()
    database_url = admin_url.set(database=DATABASE_NAME).render_as_string(
        hide_password=False
    )

    settings = Settings(
        project_root=data_dir,
        data_dir=data_dir,
        database_url=database_url,
        repositories_dir=data_dir / "repositories",
        chroma_path=data_dir / "chroma",
        environment="test",
        public_origin="http://testserver",
        cookie_secure=False,
        allow_anonymous_search=False,
        allow_anonymous_chat=False,
        build_revision="e2e",
        allowed_git_hosts=("github.com",),
        mcp_allowed_hosts=("testserver", "127.0.0.1:*", "localhost:*"),
        embedding_mode="hash",
        embedding_base_url="",
        embedding_api_key="",
        embedding_model="hash-embedding-v1",
        embedding_dimension=dimension,
        llm_base_url="",
        llm_api_key="",
        llm_model="test",
        max_repository_mb=20,
        max_source_files=1000,
        git_timeout_seconds=30,
    )
    engine = create_database(settings)
    initialize_database(settings, engine)

    fixture_root = data_dir / "library-src"
    for relative, content in fixture_files.items():
        target = fixture_root / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")

    user = User(
        email="e2e-admin@example.com",
        display_name="E2E Admin",
        password_hash=hash_password("e2e-password-not-used"),
        role="admin",
    )
    repository = Repository(
        id=REPOSITORY_ID,
        name="siteatlas-component-library",
        git_url="https://github.com/example/siteatlas-component-library.git",
        branch="main",
        visibility="public",
        status="ready",
        license_name="MIT",
        local_path=str(fixture_root),
        last_commit=FIXTURE_COMMIT,
        created_by=user.id,
    )
    generation = IndexGeneration(
        repository_id=REPOSITORY_ID, commit=FIXTURE_COMMIT, status="active"
    )

    chunks = []
    for relative in fixture_files:
        chunks.extend(
            chunk_file(
                fixture_root / relative,
                fixture_root,
                REPOSITORY_ID,
                generation.id,
                FIXTURE_COMMIT,
            )
        )
    if not chunks:
        raise SystemExit("library fixture produced no chunks")
    store = VectorStore(
        settings, namespace=code_generation_namespace("default", generation.id)
    )
    result = store.add_generation(
        chunks, EmbeddingClient(settings), space_id=DEFAULT_SPACE_ID
    )
    if result.failures:
        raise SystemExit(f"library fixture embedding failed: {result.failures}")
    generation.chunk_count = len(chunks)
    repository.chunk_count = len(chunks)

    api_token = ApiToken(
        name="siteatlas-library-e2e-internal",
        token_prefix=token[:8],
        token_hash=digest_secret(token),
        scopes_json='["status", "search", "read"]',
        repository_ids_json=json.dumps([REPOSITORY_ID]),
        space_ids_json=json.dumps([DEFAULT_SPACE_ID]),
        created_by=user.id,
    )
    with Session(engine) as session:
        session.add(user)
        session.commit()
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
                repository_id=REPOSITORY_ID,
                space_id=DEFAULT_SPACE_ID,
                commit=FIXTURE_COMMIT,
                path=chunk.path,
                language=chunk.language,
                symbol=chunk.symbol,
                start_line=chunk.start_line,
                end_line=chunk.end_line,
                content=chunk.content,
            )
            for chunk in chunks
        ])
        session.add(api_token)
        session.commit()

    seed = {
        "repository_id": REPOSITORY_ID,
        "commit": FIXTURE_COMMIT,
        "database_url": database_url,
        "chunk_count": len(chunks),
        "entries": seeded,
    }
    Path(os.environ["E2E_SEED_JSON"]).write_text(json.dumps(seed, indent=2), encoding="utf-8")
    print(json.dumps(seed))


if __name__ == "__main__":
    main()
