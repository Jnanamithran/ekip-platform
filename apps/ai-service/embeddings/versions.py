"""Workspace-local version metadata. Pending vectors never supersede active ones."""
from pathlib import Path
import re

from qdrant_client.models import FieldCondition, Filter, MatchAny, MatchValue
from .qdrant_client import COLLECTION_NAME, get_write_client

VERSION = re.compile(r"(?<![a-z0-9])(?:version|rev|v)\s*[._-]?\s*(\d+(?:\.\d+)*)(?![a-z0-9])", re.I)


def version_number(value):
    match = re.fullmatch(r"(?:version|rev|v)?\s*(\d+)(?:\.\d+)*", str(value).strip(), re.I)
    return int(match[1]) if match else None


def family_id(filename):
    stem = VERSION.sub("", Path(filename).stem.casefold())
    return re.sub(r"[\s_.-]+", " ", stem).strip() or filename.casefold()


def field(key, value):
    return FieldCondition(key=key, match=MatchValue(value=value))


def metadata_rows(access):
    client = get_write_client()
    offset = None
    while True:
        rows, offset = client.scroll(
            collection_name=COLLECTION_NAME,
            scroll_filter=Filter(must=[access, field("chunk_index", 0)]),
            offset=offset, limit=512, with_vectors=False,
            with_payload=["document_id", "doc_family_id", "version_num", "created_at",
                          "index_version", "is_latest"],
        )
        yield from (point.payload for point in rows)
        if offset is None:
            break


def latest_ids(rows):
    # Integer versions take precedence. Ties and unnumbered copies use upload time.
    best = {}
    for row in rows:
        key = row["doc_family_id"]
        number = row.get("version_num")
        rank = (number if number is not None else -1, row.get("created_at") or "", row["document_id"])
        best[key] = max(best.get(key, rank), rank)
    return {rank[-1] for rank in best.values()}


def refresh_latest(payload):
    scope = Filter(
        must=[field(key, payload[key]) for key in ("org_id", "workspace_id", "doc_family_id")],
        must_not=[field("index_pending", True)],
    )
    rows = list(metadata_rows(scope))
    latest = latest_ids(rows)
    for flag in (False, True):
        ids = [row["document_id"] for row in rows
               if (row["document_id"] in latest) == flag and row.get("is_latest") != flag]
        if ids:
            get_write_client().set_payload(
                collection_name=COLLECTION_NAME, payload={"is_latest": flag},
                points=Filter(must=[scope, FieldCondition(key="document_id", match=MatchAny(any=ids))]),
                wait=True,
            )
