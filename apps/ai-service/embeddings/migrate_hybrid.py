"""Copy legacy published chunks into the named-vector index. Run with ingestion paused."""
from collections import defaultdict
from qdrant_client.models import Filter, PointStruct, SetPayload, SetPayloadOperation
from .embedder import embed_texts, sparse_vectors
from .qdrant_client import COLLECTION_NAME, ensure_collection, get_write_client
from .versions import VERSION, family_id, field, refresh_latest, version_number


def document_indices(client):
    """Old XLSX and PDF chunks could restart their numbering on every page."""
    groups = defaultdict(list)
    offset = None
    while True:
        rows, offset = client.scroll(
            collection_name="ekip_documents", offset=offset, limit=512, with_vectors=False,
            scroll_filter=Filter(must_not=[field("index_pending", True)]),
            with_payload=["document_id", "index_version", "page_num", "chunk_index"],
        )
        for row in rows:
            p = row.payload
            groups[p["document_id"], p.get("index_version")].append(
                (p.get("page_num", 1), p.get("chunk_index", 0), row.id)
            )
        if offset is None:
            break
    return {point_id: index for group in groups.values()
            for index, (_, _, point_id) in enumerate(sorted(group))}


def migrate():
    client = get_write_client()
    ensure_collection()
    indices = document_indices(client)
    families = {}
    count = 0
    offset = None
    while True:
        rows, offset = client.scroll(
            collection_name="ekip_documents",
            scroll_filter=Filter(must_not=[field("index_pending", True)]),
            limit=64, offset=offset, with_vectors=False, with_payload=True,
        )
        existing = client.retrieve(
            COLLECTION_NAME, [row.id for row in rows], with_payload=["chunk_index"], with_vectors=False,
        ) if rows else []
        corrections = [
            SetPayloadOperation(set_payload=SetPayload(payload={"chunk_index": indices[point.id]}, points=[point.id]))
            for point in existing if point.payload.get("chunk_index") != indices[point.id]
        ]
        if corrections:
            client.batch_update_points(COLLECTION_NAME, update_operations=corrections, wait=True)
        existing_ids = {point.id for point in existing}
        rows = [row for row in rows if row.id not in existing_ids]
        texts = []
        for row in rows:
            p = row.payload
            name = p["filename"]
            match = VERSION.search(name)
            number = version_number(match[1] if match else p.get("version"))
            label = f"v{number}" if number is not None else "Unversioned"
            text = (f"[Doc: {name} | Version: {label} | Section: {p.get('section_title') or 'Unsectioned'} "
                    f"| Page: {p.get('page_num', 1)}]\n{p['text']}")
            p.update(chunk_index=indices[row.id], version_num=number, doc_family_id=family_id(name), is_latest=True, retrieval_text=text)
            families[p["org_id"], p["workspace_id"], p["doc_family_id"]] = p
            texts.append(text)
        if texts:
            points = [
                PointStruct(id=row.id, payload=row.payload, vector={"dense": dense, "sparse": sparse})
                for row, dense, sparse in zip(rows, embed_texts(texts), sparse_vectors(texts), strict=True)
            ]
            client.upsert(COLLECTION_NAME, points=points, wait=True)
            count += len(points)
        if offset is None:
            break
    for payload in families.values():
        refresh_latest(payload)
    print(f"Copied {count} published chunks into {COLLECTION_NAME}.")


if __name__ == "__main__":
    migrate()
