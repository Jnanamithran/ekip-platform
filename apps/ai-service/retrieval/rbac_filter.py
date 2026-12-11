"""
RBAC metadata filter (Step 5).

This is the enforcement point for the platform's core rule: authorization
happens BEFORE retrieval. This function reads only the metadata of chunks a
user is permitted to see in Qdrant.

Both sparse (BM25, this module) and dense (Step 6 fusion) retrieval call
this same function to get their authorized candidate pool. One RBAC
enforcement point, not two — avoids the two retrieval paths drifting out
of sync on what "authorized" means.
"""

import logging
from typing import List, Dict, Any
from qdrant_client.models import Filter, FieldCondition, MatchAny, MatchValue

from embeddings.qdrant_client import get_client, COLLECTION_NAME
from .schema import RBACContext

logger = logging.getLogger(__name__)

SCROLL_PAGE_SIZE = 1000
MAX_AUTHORIZED_CHUNKS = 10_000


def _scope_conditions(rbac: RBACContext) -> list[FieldCondition]:
    conditions = [
        FieldCondition(key="org_id", match=MatchValue(value=rbac.org_id)),
        FieldCondition(key="workspace_id", match=MatchValue(value=rbac.workspace_id)),
    ]
    if not rbac.is_owner:
        department_ids = rbac.department_ids or [rbac.department_id]
        conditions.extend([
            FieldCondition(
                key="allowed_role_ids",
                match=MatchAny(any=rbac.allowed_role_ids),
            ),
            FieldCondition(
                key="department_id",
                match=MatchAny(any=department_ids),
            ),
        ])
    return conditions


def build_access_filter(rbac: RBACContext, within: RBACContext | None = None) -> Filter:
    conditions = _scope_conditions(rbac)
    if within is not None:
        conditions.extend(_scope_conditions(within))
    return Filter(
        must=conditions,
        must_not=[
            FieldCondition(key="index_pending", match=MatchValue(value=True)),
            *(rbac.index_scope.exclude if rbac.index_scope else []),
        ],
    )


def fetch_authorized_chunks(
    rbac: RBACContext, *, within: RBACContext | None = None,
) -> List[Dict[str, Any]]:
    """Return chunk payloads inside every supplied access scope."""
    client = get_client()
    query_filter = build_access_filter(rbac, within)

    authorized = []
    next_page_offset = None
    while len(authorized) < MAX_AUTHORIZED_CHUNKS:
        records, next_page_offset = client.scroll(
            collection_name=COLLECTION_NAME,
            scroll_filter=query_filter,
            limit=min(SCROLL_PAGE_SIZE, MAX_AUTHORIZED_CHUNKS - len(authorized)),
            offset=next_page_offset,
            with_payload=True,
            with_vectors=False,
        )
        for record in records:
            payload = record.payload or {}
            payload["chunk_id"] = record.id
            authorized.append(payload)

        if next_page_offset is None:
            return authorized

    logger.warning(
        "Reached the authorized chunk cap of %d for workspace %s with more chunks remaining",
        MAX_AUTHORIZED_CHUNKS,
        rbac.workspace_id,
    )
    return authorized
