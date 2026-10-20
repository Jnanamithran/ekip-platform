"""
RBAC Leakage Tests.
Run with: pytest tests/test_rbac_leakage.py -v -m integration

Requires Qdrant running: docker start ekip-platform-qdrant-1
"""
import sys

sys.path.insert(0, ".")

import pytest
from qdrant_client.models import FieldCondition, Filter, MatchValue

from chunking.schema import Chunk
from embeddings import RBACMetadata, embed_and_upsert
from embeddings.qdrant_client import COLLECTION_NAME, get_client
from retrieval import RBACContext, sparse_retrieve


TEST_ORG_IDS = ("test-org-rbac", "test-org-b-rbac")


def _delete_test_data(client):
    collection_names = [collection.name for collection in client.get_collections().collections]
    if COLLECTION_NAME not in collection_names:
        return

    for org_id in TEST_ORG_IDS:
        client.delete(
            collection_name=COLLECTION_NAME,
            points_selector=Filter(
                must=[
                    FieldCondition(key="org_id", match=MatchValue(value=org_id))
                ]
            ),
        )


@pytest.fixture(autouse=True)
def cleanup_test_data():
    """Remove test data before and after each test."""
    client = get_client()
    _delete_test_data(client)
    try:
        yield
    finally:
        _delete_test_data(client)


def seed_chunk(text, department_id, allowed_roles, doc_id):
    """Helper: seed a single chunk into Qdrant."""
    chunk = Chunk(
        document_id=doc_id,
        filename="test.pdf",
        file_type="pdf",
        page_num=1,
        chunk_index=0,
        text=text,
    )
    rbac = RBACMetadata(
        org_id="test-org-rbac",
        workspace_id="ws-test",
        department_id=department_id,
        allowed_roles=allowed_roles,
        uploaded_by="user-test",
    )
    embed_and_upsert([chunk], rbac)


@pytest.mark.integration
def test_cross_department_isolation():
    """Dept A user must get zero results from Dept B content."""
    seed_chunk(
        "This is secret HR content about salaries and compensation",
        department_id="dept-hr",
        allowed_roles=["Admin", "Manager", "Employee"],
        doc_id="doc-hr-secret",
    )
    seed_chunk(
        "This is engineering technical documentation about the API",
        department_id="dept-eng",
        allowed_roles=["Admin", "Manager", "Employee"],
        doc_id="doc-eng-public",
    )

    rbac = RBACContext(
        org_id="test-org-rbac",
        workspace_id="ws-test",
        department_id="dept-eng",
        role="Employee",
        allowed_roles=["Employee"],
    )
    results = sparse_retrieve("salary compensation HR", rbac, top_k=10)

    for result in results:
        assert "salary" not in result.text.lower(), (
            f"RBAC LEAK: HR content '{result.text}' reached Engineering user!"
        )


@pytest.mark.integration
def test_role_isolation():
    """Employee must not see Admin-only documents."""
    seed_chunk(
        "Confidential board meeting minutes and executive decisions",
        department_id="dept-eng",
        allowed_roles=["Admin"],
        doc_id="doc-admin-only",
    )

    rbac = RBACContext(
        org_id="test-org-rbac",
        workspace_id="ws-test",
        department_id="dept-eng",
        role="Employee",
        allowed_roles=["Employee"],
    )
    results = sparse_retrieve("board meeting executive decisions", rbac, top_k=10)

    for result in results:
        assert "board meeting" not in result.text.lower(), (
            f"RBAC LEAK: Admin-only content '{result.text}' reached Employee!"
        )


@pytest.mark.integration
def test_cross_org_isolation():
    """Org A must never see Org B content."""
    chunk = Chunk(
        document_id="doc-org-b",
        filename="org_b_secret.pdf",
        file_type="pdf",
        page_num=1,
        chunk_index=0,
        text="Organization B secret project codenamed Project Phoenix",
    )
    rbac_b = RBACMetadata(
        org_id="test-org-b-rbac",
        workspace_id="ws-b",
        department_id="dept-b",
        allowed_roles=["Admin", "Manager", "Employee", "Intern"],
        uploaded_by="user-b",
    )
    embed_and_upsert([chunk], rbac_b)

    rbac_a = RBACContext(
        org_id="test-org-rbac",
        workspace_id="ws-test",
        department_id="dept-eng",
        role="Admin",
        allowed_roles=["Admin"],
    )
    results = sparse_retrieve("Project Phoenix secret", rbac_a, top_k=10)

    for result in results:
        assert "phoenix" not in result.text.lower(), (
            "CROSS-ORG LEAK: Org B content reached Org A user!"
        )
