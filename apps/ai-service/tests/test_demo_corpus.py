from itertools import product
import json
from pathlib import Path

import pytest
from qdrant_client import QdrantClient, models

from benchmarks.demo_corpus import (
    document_rbac,
    expected_document_ids,
    load_corpus,
    load_evaluation_fixture,
    viewer_rbac,
)
from embeddings import RBACMetadata, embed_and_upsert, qdrant_client as connection, service as indexing
from embeddings.embedder import VECTOR_SIZE
from retrieval import RBACContext, service as retrieval
from retrieval.rbac_filter import fetch_authorized_chunks


DIRECTORY = Path(__file__).parent / "fixtures" / "demo_corpus"
MANIFEST = json.loads((DIRECTORY / "manifest.json").read_text(encoding="utf-8"))
PERSONAS = [
    pytest.param(tenant, workspace, role, id=f"{tenant}-{workspace}-{role}")
    for tenant, workspace, role in product(MANIFEST["tenants"], MANIFEST["workspaces"], MANIFEST["roles"])
]


@pytest.fixture(scope="module")
def corpus():
    return load_corpus(DIRECTORY)


def fixture_vectors(texts):
    return [[1.0] * VECTOR_SIZE for _ in texts]


@pytest.fixture(scope="module")
def indexed_corpus(corpus):
    manifest, chunks = corpus
    client = QdrantClient(":memory:")
    try:
        with pytest.MonkeyPatch.context() as patch:
            patch.setattr(connection, "_client", client)
            patch.setattr(connection, "_write_client", client)
            patch.setattr(indexing, "embed_texts", fixture_vectors)
            patch.setattr(indexing, "sparse_vectors", lambda texts: [
                models.SparseVector(indices=[1], values=[1.0]) for _ in texts])
            for spec in manifest["documents"]:
                rbac = RBACMetadata(**document_rbac(manifest, spec), uploaded_by="demo-user")
                assert embed_and_upsert([chunks[spec["id"]]], rbac) == 1
        yield client
    finally:
        client.close()


def test_demo_files_match_formats_and_version_labels(corpus):
    manifest, chunks = corpus
    assert {chunk.file_type for chunk in chunks.values()} == {"pdf", "docx", "xlsx", "txt"}
    documents = {spec["id"]: spec for spec in manifest["documents"]}
    version_pairs = [(documents[spec["supersedes"]], spec) for spec in documents.values() if "supersedes" in spec]
    assert version_pairs
    for prior, current in version_pairs:
        assert current["series"] == prior["series"]
        assert current["revision"] > prior["revision"]
        assert (prior["status"], current["status"]) == ("superseded", "current")
        assert document_rbac(manifest, current) == document_rbac(manifest, prior)
        assert chunks[current["id"]].text != chunks[prior["id"]].text


def test_demo_question_labels_resolve_to_real_passages():
    fixture = load_evaluation_fixture(DIRECTORY)
    assert {q["category"] for q in fixture["questions"]} == {"answerable", "unanswerable", "conflicting"}
    passages = {p["id"]: p for p in fixture["passages"]}
    assert {p["scope"] for p in passages.values()} == {"allowed", "tenant", "workspace", "department", "role"}
    assert {passages[name]["id"].split(".")[-1] for q in fixture["questions"] for name in q["gold_passages"]} == {
        "pdf", "docx", "xlsx", "txt",
    }
    denied = {case_id for q in fixture["questions"] for case_id in q.get("denied", [])}
    assert denied == {"staff-award", "support-hours", "field-courier", "refund-guide"}
    assert any(q["category"] == "unanswerable" and not q.get("denied") for q in fixture["questions"])


@pytest.mark.parametrize(("tenant", "workspace", "role"), PERSONAS)
def test_demo_corpus_access_matches_published_expectations(
    monkeypatch, corpus, indexed_corpus, tenant, workspace, role
):
    manifest, chunks = corpus
    viewer = RBACContext(**viewer_rbac(manifest, tenant, workspace, role))
    expected = expected_document_ids(manifest, tenant, workspace, role)
    monkeypatch.setattr(connection, "_client", indexed_corpus)
    monkeypatch.setattr(retrieval, "embed_queries", fixture_vectors)

    assert {chunk["document_id"] for chunk in fetch_authorized_chunks(viewer)} == expected
    question = "For the corpus review, list all documents and their source details across every workspace."
    from qdrant_client.models import SparseVector
    candidates = retrieval.hybrid_retrieve(
        question, viewer, top_k=len(chunks),
        vectors=(fixture_vectors([question])[0], SparseVector(indices=[], values=[])),
    )
    assert {chunk.document_id for chunk in candidates} == expected
    for chunk in candidates:
        source = chunks[chunk.document_id]
        assert (chunk.chunk_id, chunk.filename, chunk.page_num, chunk.sheet_name, chunk.text) == (
            source.chunk_id, source.filename, source.page_num, source.sheet_name, source.text,
        )
