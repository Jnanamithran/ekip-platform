"""Evidence-backed diffs for indexed spreadsheet rows."""

from __future__ import annotations

import re
from collections import defaultdict
from typing import Iterable

from retrieval.schema import RetrievedChunk


_IDENTITY_FIELDS = (
    "id", "opportunityid", "dealid", "accountid", "customerid", "companyid",
    "opportunity", "deal", "account", "customer", "company", "project",
    "product", "lead", "contact", "name", "title", "code",
)


def _normalize(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip().casefold()


def _row_fields(text: str) -> dict[str, str]:
    fields = {}
    for part in text.split("|"):
        key, separator, value = part.strip().partition(":")
        if not separator:
            continue
        normalized_key = re.sub(r"[^a-z0-9]", "", key.casefold())
        if normalized_key and normalized_key != "sheet":
            fields[normalized_key] = value.strip()
    return fields


def _identity(fields: dict[str, str]) -> tuple[str, str] | None:
    for field in _IDENTITY_FIELDS:
        for key, value in fields.items():
            if (key == field or key.endswith(field)) and value.strip():
                return key, _normalize(value)
    return None


def compare_spreadsheet_rows(
    document_ids: list[str], chunks: Iterable[RetrievedChunk],
) -> dict:
    """Compare matching spreadsheet records and cite their exact indexed rows."""
    ordered = sorted(
        chunks,
        key=lambda chunk: (
            document_ids.index(chunk.document_id),
            (chunk.sheet_name or "").casefold(),
            chunk.page_num,
            chunk.chunk_id,
        ),
    )
    context_chunks = []
    rows_by_document: dict[str, dict[tuple[str, str, str], list[tuple[int, dict[str, str]]]]] = {
        document_id: defaultdict(list) for document_id in document_ids
    }
    for chunk in ordered:
        fields = _row_fields(chunk.text)
        identity = _identity(fields)
        if not identity:
            continue
        source = len(context_chunks) + 1
        context_chunks.append(chunk)
        key = ((chunk.sheet_name or "").casefold(), *identity)
        rows_by_document[chunk.document_id][key].append((source, fields))

    shared_points = []
    differences = []
    left_id, right_id = document_ids
    for key in rows_by_document[left_id].keys() & rows_by_document[right_id].keys():
        left_rows = sorted(rows_by_document[left_id][key], key=lambda item: item[0])
        right_rows = sorted(rows_by_document[right_id][key], key=lambda item: item[0])
        for (left_source, left_fields), (right_source, right_fields) in zip(left_rows, right_rows):
            comparable_fields = (left_fields.keys() & right_fields.keys()) - {key[1]}
            if not comparable_fields:
                continue
            changed = any(
                _normalize(left_fields[field]) != _normalize(right_fields[field])
                for field in comparable_fields
            ) or left_fields.keys() != right_fields.keys()
            pair = {
                "left_source": left_source,
                "left_quote": context_chunks[left_source - 1].text,
                "right_source": right_source,
                "right_quote": context_chunks[right_source - 1].text,
            }
            (differences if changed else shared_points).append(pair)

    return {
        "shared_points": shared_points[:8],
        "differences": differences[:8],
        "conflicting_claims": [],
        "context_chunks": context_chunks,
        "model": "structured-spreadsheet-diff",
    }
