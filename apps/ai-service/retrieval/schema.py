"""
Contracts for the retrieval layer. RBACContext is the query-time counterpart
to embeddings.RBACMetadata, which is attached to every vector at write time.
"""

from typing import List
from pydantic import BaseModel
from qdrant_client.models import Filter


class IndexScope(BaseModel):
    exclude: list[Filter]
    revisions: dict[str, int]

    def current(self, documents: dict[str, int]) -> dict[str, int]:
        return {doc_id: revision for doc_id, revision in documents.items()
                if self.revisions.get(doc_id) == revision}


class RBACContext(BaseModel):
    """Identifies who is asking, for filtering purposes.

    Owners are scoped to their organization. Other users are scoped to their
    workspace, department, and assigned organization role.
    """
    org_id: str
    workspace_id: str
    department_id: str
    department_ids: List[str] = []
    role_id: str
    is_owner: bool = False
    allowed_role_ids: List[str]
    index_scope: IndexScope | None = None


class RetrievedChunk(BaseModel):
    chunk_id: str
    document_id: str
    filename: str
    page_num: int
    text: str
    score: float                 # BM25 relevance score for this query
    sheet_name: str | None = None
    source: str = "sparse"       # will matter once Step 6 fuses with "dense"
