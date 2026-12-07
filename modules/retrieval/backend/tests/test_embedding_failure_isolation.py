"""R-6 (Phase 2): a single rejected chunk must be isolated during
embedding ingestion — recorded in a failure list that surfaces in the
indexing task result — instead of failing the batch and, with it, the
whole repository indexing job (the failure mode that killed indexing
of large repositories in the source project).
"""

from __future__ import annotations

import json
from dataclasses import replace
from pathlib import Path

import pytest
from sqlmodel import Session

from codeatlas.api import serialize_job
from codeatlas.chunker import CodeChunk
from codeatlas.database import create_database, initialize_database
from codeatlas.indexing import IndexCoordinator
from codeatlas.models import IndexJob, Repository, User
from codeatlas.retrieval import CodeRetriever
from codeatlas.settings import Settings
from codeatlas.vector_store import VectorStore


class RejectingEmbedder:
    """Provider double: rejects any batch containing the marker text,
    the way a real provider rejects a batch over one bad input."""

    def __init__(self, settings: Settings, marker: str = "PROVIDER-REJECT"):
        self.settings = settings
        self.marker = marker

    def embed(self, texts: list[str]) -> list[list[float]]:
        if any(self.marker in text for text in texts):
            raise ValueError("provider rejected input")
        return [[0.25] * self.settings.embedding_dimension for _ in texts]


def make_chunk(index: int, content: str) -> CodeChunk:
    return CodeChunk(
        id=f"chunk-{index:02d}",
        repository_id="repo",
        generation_id="generation",
        commit="a" * 40,
        path=f"src/file_{index:02d}.py",
        language="python",
        symbol=f"symbol_{index}",
        start_line=1,
        end_line=2,
        content=content,
    )


def test_add_generation_isolates_rejected_and_over_limit_chunks(
    settings: Settings,
) -> None:
    # 256 is the settings floor for the input limit (Settings.load clamps
    # to >= 256); normal chunks here are ~40 chars, the over-limit one 300.
    limited = replace(settings, embedding_max_input_chars=256)
    store = VectorStore(limited, namespace="isolation")
    chunks = [make_chunk(index, f"chunk number {index} with searchable text") for index in range(40)]
    chunks[5] = make_chunk(5, "chunk with a PROVIDER-REJECT marker inside")
    chunks[33] = make_chunk(33, "x" * 300)

    result = store.add_generation(chunks, RejectingEmbedder(limited))

    # 40 chunks in: one provider-rejected, one over the input limit.
    assert len(result.embedded_ids) == 38
    assert "chunk-05" not in result.embedded_ids
    assert "chunk-33" not in result.embedded_ids
    failures = {failure.chunk_id: failure for failure in result.failures}
    assert set(failures) == {"chunk-05", "chunk-33"}
    assert "provider rejected" in failures["chunk-05"].reason
    assert failures["chunk-05"].path == "src/file_05.py"
    assert "exceeds the embedding input limit" in failures["chunk-33"].reason
    # The good chunks — including the rest of the rejected chunk's batch
    # and everything after it — actually landed in the vector store.
    assert store.count() == 38
    stored_ids = set(store.collection.get(ids=[chunk.id for chunk in chunks])["ids"])
    assert stored_ids == set(result.embedded_ids)


def test_add_generation_reports_every_chunk_when_provider_rejects_all(
    settings: Settings,
) -> None:
    store = VectorStore(settings, namespace="isolation-all-bad")
    chunks = [make_chunk(index, "PROVIDER-REJECT everywhere") for index in range(3)]

    result = store.add_generation(chunks, RejectingEmbedder(settings))

    assert result.embedded_ids == ()
    assert {failure.chunk_id for failure in result.failures} == {
        "chunk-00",
        "chunk-01",
        "chunk-02",
    }
    assert store.count() == 0


class RejectingClient:
    """EmbeddingClient double for the indexing path: any batch holding a
    REJECT_ME chunk is refused, exactly like the source incident."""

    def __init__(self, settings: Settings, **_kwargs):
        self.settings = settings

    def embed(self, texts: list[str]) -> list[list[float]]:
        if any("REJECT_ME" in text for text in texts):
            raise ValueError("provider rejected input")
        return [[0.25] * self.settings.embedding_dimension for _ in texts]


class AlwaysRejectingClient(RejectingClient):
    def embed(self, texts: list[str]) -> list[list[float]]:
        raise ValueError("provider rejected input")


def seed_job(engine, repository_name: str) -> tuple[Repository, IndexJob]:
    user = User(
        email=f"{repository_name}@example.com",
        display_name="Admin",
        password_hash="not-used",
        role="admin",
    )
    repository = Repository(
        name=repository_name,
        git_url="https://github.com/org/demo.git",
        branch="main",
        visibility="public",
        created_by=user.id,
    )
    job = IndexJob(repository_id=repository.id, created_by=user.id)
    with Session(engine) as session:
        session.add(user)
        session.commit()
        session.add(repository)
        session.commit()
        session.add(job)
        session.commit()
        session.refresh(repository)
        session.refresh(job)
    return repository, job


def write_fixture_source(root: Path) -> None:
    root.mkdir()
    (root / "good.py").write_text(
        "def calculate_invoice(total):\n    return total * 2\n",
        encoding="utf-8",
    )
    (root / "bad.py").write_text(
        "def explode():\n    # REJECT_ME\n    return 1\n",
        encoding="utf-8",
    )


def test_index_job_succeeds_with_isolated_embedding_failures(
    settings: Settings, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    engine = create_database(settings)
    initialize_database(settings, engine)
    repository, job = seed_job(engine, "isolation-job")
    source = tmp_path / "source"
    write_fixture_source(source)
    monkeypatch.setattr(
        "codeatlas.indexing.sync_repository",
        lambda *_args, **_kwargs: (source, "a" * 40),
    )
    monkeypatch.setattr("codeatlas.indexing.EmbeddingClient", RejectingClient)
    coordinator = IndexCoordinator(settings, engine)
    coordinator._run(job.id)

    with Session(engine) as session:
        finished = session.get(IndexJob, job.id)
        current = session.get(Repository, repository.id)
        assert finished is not None and finished.status == "succeeded"
        assert current is not None and current.active_generation_id
        assert current.status == "ready"
        # The failure list is part of the task result, both in storage
        # and in the serialized job the API returns.
        failures = json.loads(finished.embedding_failures_json)
        assert failures and all(failure["path"] == "bad.py" for failure in failures)
        assert "provider rejected" in failures[0]["reason"]
        serialized = serialize_job(finished)
        assert serialized["embedding_failures"] == failures
        assert "isolated" in finished.message
        # Only the good file's chunks were activated.
        assert current.chunk_count > 0

    results = CodeRetriever(settings, engine).search("calculate invoice")
    assert results and all(result["path"] == "good.py" for result in results)
    coordinator.shutdown()


def test_index_job_still_fails_when_every_chunk_is_rejected(
    settings: Settings, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    engine = create_database(settings)
    initialize_database(settings, engine)
    repository, job = seed_job(engine, "isolation-total-failure")
    source = tmp_path / "source"
    write_fixture_source(source)
    monkeypatch.setattr(
        "codeatlas.indexing.sync_repository",
        lambda *_args, **_kwargs: (source, "a" * 40),
    )
    monkeypatch.setattr("codeatlas.indexing.EmbeddingClient", AlwaysRejectingClient)
    coordinator = IndexCoordinator(settings, engine)
    coordinator._run(job.id)

    with Session(engine) as session:
        finished = session.get(IndexJob, job.id)
        current = session.get(Repository, repository.id)
        assert finished is not None and finished.status == "failed"
        assert current is not None and not current.active_generation_id
    coordinator.shutdown()
