"""Find related document IDs in the current authorized index."""

from qdrant_client.models import Filter

from embeddings.qdrant_client import COLLECTION_NAME, get_client
from embeddings.versions import field
from .rbac_filter import build_access_filter


def related_document_ids(rbac, document_id):
    client = get_client()
    seed_filter = build_access_filter(rbac, document_ids=[document_id])
    seeds, _ = client.scroll(
        COLLECTION_NAME, scroll_filter=seed_filter, limit=8,
        with_vectors=["dense"], with_payload=False,
    )
    vectors = [point.vector["dense"] for point in seeds
               if isinstance(point.vector, dict) and point.vector.get("dense")]
    if not vectors:
        return []
    query = [sum(values) / len(values) for values in zip(*vectors, strict=True)]
    scope = build_access_filter(rbac)
    result = client.query_points_groups(
        COLLECTION_NAME, query=query, using="dense", group_by="document_id",
        limit=6, group_size=1, with_payload=False, with_vectors=False,
        query_filter=Filter(must=[scope], must_not=[field("document_id", document_id)]),
    )
    return [str(group.id) for group in result.groups]
