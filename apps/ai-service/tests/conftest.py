"""Pytest bootstrap for the AI service test suite.

Prepends the service root (apps/ai-service) to sys.path so test modules can
`import main` and `from <package> import ...` regardless of pytest's
rootdir-based sys.path insertion mode. Individual test files keep their own
SVC_DIR guards as well — belt and suspenders for running a single file from
any working directory.
"""

import os
import sys
import pytest

SVC_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if SVC_DIR not in sys.path:
    sys.path.insert(0, SVC_DIR)

# These legacy pipeline demos run live Qdrant/Ollama requests at import time;
# they are command-line demos, not pytest test modules.
collect_ignore = [
    "test_citations.py",
    "test_generation.py",
    "test_hybrid.py",
    "test_reranker.py",
]


@pytest.fixture
def stub_ask_index(monkeypatch):
    """Supply an authorized index snapshot without a backend or embedding models."""
    import main
    from retrieval.schema import IndexScope

    def install(*document_ids):
        monkeypatch.setattr(main, "_answers", main.OrderedDict())
        scope = IndexScope(exclude=[], revisions=dict.fromkeys(document_ids, 1))

        async def load_scope(_token):
            return scope

        async def vectors(_query):
            return None

        monkeypatch.setattr(main, "load_index_scope", load_scope)
        monkeypatch.setattr(main, "query_vectors", vectors)
        monkeypatch.setattr(main, "make_plan", lambda rbac, intent, ids: main.Plan(ids, [None], "fixture", False))
        return scope

    return install


@pytest.fixture
def stub_sparse_index(monkeypatch):
    from embeddings import service
    from qdrant_client.models import SparseVector

    monkeypatch.setattr(service, "sparse_vectors", lambda texts: [
        SparseVector(indices=[1], values=[1.0]) for _ in texts
    ])
