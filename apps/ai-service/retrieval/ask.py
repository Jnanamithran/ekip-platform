"""Plan scoped version searches and construct bounded, source-traceable context."""
import asyncio
from dataclasses import dataclass
import re

from qdrant_client.models import Filter, MatchAny, FieldCondition
from embeddings.embedder import embed_queries, sparse_vectors
from embeddings.versions import VERSION, field, latest_ids, metadata_rows
from chunking.tokens import tokens, encoding
from .rbac_filter import build_access_filter
from .service import fetch_neighbors, hybrid_retrieve


@dataclass(frozen=True)
class Intent:
    compare: bool
    versions: tuple[int, ...]


def resolve_version_filter(query):
    # Ignore version tokens embedded inside explicit filenames (e.g. expenses_v1.csv)
    # so documents indexed without version_num metadata are never excluded.
    scrubbed = re.sub(r"\b[\w.-]+\.(?:csv|xlsx|pdf|docx|pptx|txt|md|markdown)\b", "", query, flags=re.I)
    numbers = {int(match[1].split(".")[0]) for match in VERSION.finditer(scrubbed)}
    pair = re.search(r"\bversions?\s+(\d+)\s*(?:and|vs\.?|to|&|,)\s*(\d+)\b", scrubbed, re.I)
    if pair:
        numbers.update(map(int, pair.groups()))
    diff = re.search(r"\b(?:compare|comparison|diff|differences?|changes?|changed|versus|vs)\b", query, re.I)
    if diff and not numbers:
        explicit = {int(match[1].split(".")[0]) for match in VERSION.finditer(query)}
        if len(explicit) == 1:
            target = next(iter(explicit))
            if target > 1:
                numbers.update((target - 1, target))
        elif len(explicit) > 1:
            numbers.update(explicit)
    all_versions = re.search(r"\b(?:all|across|every|both)\s+versions?\b", query, re.I)
    compare = bool(all_versions or len(numbers) > 1 or (
        diff and (numbers or re.search(r"\b(?:versions?|changed|changes?|editions?)\b", query, re.I))
    ))
    return Intent(compare, tuple(sorted(numbers)))


async def query_vectors(query):
    dense, sparse = await asyncio.gather(
        asyncio.to_thread(embed_queries, [query]),
        asyncio.to_thread(sparse_vectors, [query], query=True),
    )
    return dense[0], sparse[0]


@dataclass
class Plan:
    ids: list[str]
    filters: list
    resolved: str
    deep: bool


def make_plan(rbac, intent, ids):
    if not ids:
        return Plan([], [], "none", False)
    if intent.versions and (not intent.compare or len(intent.versions) > 1):
        numbers = intent.versions if intent.compare else intent.versions[:1]
    else:
        # Only first-chunk metadata for published, authorized indexes. This also
        # resolves versions found in a PDF header but absent from the filename.
        rows = list(metadata_rows(build_access_filter(rbac, document_ids=ids)))
        scope = rbac.index_scope
        for row in rows:
            row["created_at"] = scope.created_at.get(row["document_id"]) or row.get("created_at")
        if not intent.compare:
            active = [row for row in rows if row["document_id"] not in scope.supersession.values()]
            chosen = latest_ids(active)
            newest = [row for row in active if row["document_id"] in chosen]
            # A newer copy may be private, deleted or still publishing. Never
            # allow the global flag to mask the newest *authorized* edition.
            exceptions = [row["document_id"] for row in newest if not row.get("is_latest")]
            condition = field("is_latest", True)
            if exceptions:
                condition = Filter(should=[condition, FieldCondition(key="document_id", match=MatchAny(any=exceptions))])
            versions = sorted({row["version_num"] for row in newest if row.get("version_num") is not None})
            label = ",".join(map(str, versions)) or "latest by upload time"
            return Plan(sorted(chosen), [condition], label, False)
        numbers = sorted({row["version_num"] for row in rows if row.get("version_num") is not None})
        if len(intent.versions) == 1 and numbers:
            numbers = sorted({intent.versions[0], max(numbers)})
        if not numbers:
            return Plan(ids, [None], "unversioned", False)
    return Plan(ids, [field("version_num", n) for n in numbers],
                ",".join(map(str, numbers)), len(numbers) > 1)


async def search(query, rbac, plan, vectors):
    groups = await asyncio.gather(*(
        asyncio.to_thread(
            hybrid_retrieve, query, rbac, top_k=3 if plan.deep else 30,
            document_ids=plan.ids, version_filter=condition, vectors=vectors,
        ) for condition in plan.filters if plan.ids
    ))
    # Interleave before the reranker limit so long histories don't crowd out versions.
    return [group[i] for i in range(max(map(len, groups), default=0))
            for group in groups if i < len(group)][:30]


def best_five(ranked, compare):
    if not compare:
        return ranked[:5]
    first = {}
    for chunk in ranked:
        first.setdefault(chunk.version, chunk)
    selected = list(first.values())[:5]
    selected.extend([chunk for chunk in ranked if chunk not in selected][:5-len(selected)])
    return sorted(selected, key=lambda c: -c.score)


def pack_context(rbac, ranked, query, *, context_tokens=2760, include_neighbors=True, extra_instructions=""):
    neighbors = fetch_neighbors(rbac, ranked) if include_neighbors else {}
    used = {c.chunk_id for c in ranked}
    # Leave room for source headers, user input, the system prefix and 512 output tokens.
    header_cost = sum(22 + len(tokens(c.filename)) for c in ranked)
    instruction_cost = len(tokens(extra_instructions)) + 30 if extra_instructions else 0
    available = max(0, min(context_tokens - header_cost, 3270 - len(tokens(query)) - header_cost) - instruction_cost)
    packed = []
    for index, chunk in enumerate(ranked):
        budget = max(0, available // (len(ranked) - index))
        ids = tokens(chunk.text)
        body = encoding().decode(ids[:budget]).strip()
        available -= min(len(ids), budget)
        if body:
            packed.append(chunk.model_copy(update={"prompt_text": body, "neighbor_sources": []}))
    for chunk in packed[:2]:
        for delta in (-1, 1):
            neighbor = neighbors.get((chunk.document_id, chunk.chunk_index + delta))
            if not neighbor or neighbor.chunk_id in used or neighbor.version != chunk.version:
                continue
            ids = tokens(neighbor.text)
            budget = min(available, 150)
            if budget < 16 or (len(ids) > budget and neighbor.structure_type == "table"):
                continue
            extra = encoding().decode(ids[-budget:] if delta < 0 else ids[:budget])
            parts = [extra, chunk.prompt_text] if delta < 0 else [chunk.prompt_text, extra]
            chunk.prompt_text = "\n".join(parts)
            chunk.neighbor_sources.append(neighbor.model_dump(include={
                "chunk_id", "filename", "document_id", "page_num", "sheet_name", "cell_range", "coordinates",
            }) | {"text": extra})
            available -= min(len(ids), budget)
            used.add(neighbor.chunk_id)
    return packed[::2] + packed[1::2][::-1]
