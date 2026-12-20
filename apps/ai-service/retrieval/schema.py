"""
Contracts for the retrieval layer. RBACContext is the query-time counterpart
to embeddings.RBACMetadata, which is attached to every vector at write time.
"""

from datetime import datetime
from typing import List
import re
from pydantic import BaseModel, Field, field_validator
from qdrant_client.models import Filter


class DocumentGrant(BaseModel):
    department_id: str
    role_ids: list[str]


class IndexScope(BaseModel):
    exclude: list[Filter]
    revisions: dict[str, int]
    editions: dict[str, int] = Field(default_factory=dict)
    filenames: dict[str, str] = Field(default_factory=dict)
    created_at: dict[str, str | None] = Field(default_factory=dict)
    published_at: dict[str, str] = Field(default_factory=dict)
    supersession: dict[str, str] = Field(default_factory=dict)
    verified_until: dict[str, datetime] = Field(default_factory=dict)
    grants: dict[str, DocumentGrant] | None = None

    def restrict_documents(self, document_ids: set[str]) -> "IndexScope":
        allowed = self.revisions.keys() & document_ids
        return self.model_copy(update={
            "revisions": {key: self.revisions[key] for key in sorted(allowed)},
            "filenames": {key: value for key, value in self.filenames.items() if key in allowed},
            "created_at": {key: value for key, value in self.created_at.items() if key in allowed},
            "editions": {key: value for key, value in self.editions.items() if key in allowed},
            "supersession": self.matched_supersession(allowed),
            "grants": None if self.grants is None else {
                key: value for key, value in self.grants.items() if key in allowed
            },
        })

    def current(self, documents: dict[str, int]) -> dict[str, int]:
        return {doc_id: revision for doc_id, revision in documents.items()
                if self.revisions.get(doc_id) == revision}

    def matched_supersession(self, documents: dict[str, int] | set[str]) -> dict[str, str]:
        return {new: old for new, old in self.supersession.items()
                if new in documents and old in documents}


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
    version: str | None = None
    page_num: int
    chunk_index: int = 0
    text: str
    retrieval_text: str = ""
    parent_id: str | None = None
    parent_text: str = ""
    section_title: str | None = None
    structure_type: str = "text"
    context: str = ""
    score: float                 # BM25 relevance score for this query
    sheet_name: str | None = None
    cell_range: str | None = None
    coordinates: list[float] | None = None
    word_coordinates: list[list[float]] | None = None
    prompt_text: str = ""
    neighbor_sources: list[dict] = Field(default_factory=list)
    source: str = "sparse"       # will matter once Step 6 fuses with "dense"

    @field_validator("version", mode="before")
    @classmethod
    def normalize_version(cls, value):
        if value is None:
            return None
        normalized = re.sub(r"^(?:version|rev|v)\s*", "", str(value).strip(), flags=re.I)
        parts = normalized.split(".")
        while len(parts) > 1 and parts[-1] == "0":
            parts.pop()
        return ".".join(parts)
