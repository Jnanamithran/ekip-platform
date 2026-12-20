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
import re
from typing import List, Dict, Any
from qdrant_client.models import (
    Filter, FieldCondition, IsEmptyCondition, MatchAny, MatchValue, PayloadField,
)

from embeddings.qdrant_client import get_client, COLLECTION_NAME
from .schema import RBACContext

logger = logging.getLogger(__name__)

SCROLL_PAGE_SIZE = 1000
MAX_AUTHORIZED_CHUNKS = 10_000


def _version_payload_variants(versions: list[str]) -> tuple[list[str], list[int]]:
    """Match legacy Qdrant spellings while keeping numeric versions equivalent."""
    strings: list[str] = []
    integers: list[int] = []
    for requested in versions:
        raw = str(requested).strip()
        number = re.sub(r"^(?:version|rev|v)\s*", "", raw, flags=re.I)
        parts = number.split(".")
        while len(parts) > 1 and parts[-1] == "0":
            parts.pop()
        normalized = ".".join(parts)
        spellings = list(dict.fromkeys([normalized, f"{normalized}.0", raw, number]))
        candidates = [spelling for value in spellings for spelling in (
            value, f"v{value}", f"v {value}", f"version {value}", f"rev {value}",
        )]
        for candidate in candidates:
            for variant in (candidate, candidate.upper(), candidate.title()):
                if variant not in strings:
                    strings.append(variant)
        if normalized.isdigit():
            numeric = int(normalized)
            if numeric not in integers:
                integers.append(numeric)
    return strings, integers


def _scope_conditions(rbac: RBACContext, *, check_grants: bool = True) -> list[FieldCondition]:
    conditions = [
        FieldCondition(key="org_id", match=MatchValue(value=rbac.org_id)),
        FieldCondition(key="workspace_id", match=MatchValue(value=rbac.workspace_id)),
    ]
    if check_grants and not rbac.is_owner:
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


def build_access_filter(
    rbac: RBACContext,
    within: RBACContext | None = None,
    document_ids: list[str] | None = None,
    versions: list[str] | None = None,
    include_unversioned: bool = False,
) -> Filter:
    scope = rbac.index_scope
    have_grants = scope is not None and (within is None or scope.grants is not None)
    conditions = _scope_conditions(rbac, check_grants=not have_grants)
    if within is not None and not have_grants:
        conditions.extend(_scope_conditions(within))
    if scope is not None:
        ids = list(scope.revisions)
        if within is not None and scope.grants is not None and not rbac.is_owner:
            departments = set(rbac.department_ids or [rbac.department_id])
            roles = set(rbac.allowed_role_ids)
            ids = [doc_id for doc_id in ids if doc_id in scope.grants
                   and scope.grants[doc_id].department_id in departments
                   and roles.intersection(scope.grants[doc_id].role_ids)]
        conditions.append(FieldCondition(key="document_id", match=MatchAny(any=ids)))
    if document_ids is not None:
        conditions.append(FieldCondition(key="document_id", match=MatchAny(any=document_ids)))
    version_conditions = None
    if versions:
        string_versions, integer_versions = _version_payload_variants(versions)
        version_conditions = []
        if integer_versions:
            version_conditions.append(FieldCondition(key="version_num", match=MatchAny(any=integer_versions)))
        if string_versions:
            version_conditions.append(
                FieldCondition(key="version", match=MatchAny(any=string_versions)),
            )
        if integer_versions:
            version_conditions.append(
                FieldCondition(key="version", match=MatchAny(any=integer_versions)),
            )
        if include_unversioned:
            # Legacy points have no semantic-version payload. This OR is safe
            # only when document_ids already restricts the search to the
            # selected, authorized document records.
            version_conditions.append(IsEmptyCondition(is_empty=PayloadField(key="version")))
    return Filter(
        must=conditions,
        should=version_conditions,
        must_not=[
            FieldCondition(key="index_pending", match=MatchValue(value=True)),
            *(scope.exclude if scope is not None else [
                FieldCondition(key="source_acl_managed", match=MatchValue(value=True)),
            ]),
        ],
    )


def fetch_authorized_chunks(
    rbac: RBACContext,
    *,
    within: RBACContext | None = None,
    document_ids: list[str] | None = None,
    versions: list[str] | None = None,
    include_unversioned: bool = False,
) -> List[Dict[str, Any]]:
    """Return chunk payloads inside every supplied access scope."""
    client = get_client()
    query_filter = build_access_filter(
        rbac, within, document_ids, versions, include_unversioned,
    )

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
