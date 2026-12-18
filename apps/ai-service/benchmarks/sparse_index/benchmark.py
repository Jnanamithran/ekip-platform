"""Compare per-query BM25, persisted Qdrant BM25, and native sparse vectors."""

import argparse
from collections import Counter
import hashlib
import json
import math
import os
import re
import statistics
import time
import uuid

import httpx
from rank_bm25 import BM25Okapi


TOKEN = re.compile(r"[a-z0-9]+")
COLLECTION_PREFIX = "ekip_sparse_ablation_"
PASSAGES = [
    {"id": "leave-policy", "text": "Employees may carry forward up to 12 vacation days into the next calendar year.", "department_id": "people", "roles": ["role-employee", "role-hr"]},
    {"id": "leave-request", "text": "Submit vacation requests to your manager before booking travel.", "department_id": "people", "roles": ["role-employee", "role-hr"]},
    {"id": "leave-reporting", "text": "Report medical leave through the staff attendance portal.", "department_id": "people", "roles": ["role-employee", "role-hr"]},
    {"id": "ergonomic-equipment", "text": "Employees may request ergonomic equipment from their direct manager.", "department_id": "people", "roles": ["role-employee", "role-hr"]},
    {"id": "mileage-rate", "text": "The approved mileage reimbursement rate is 62 cents per kilometer.", "department_id": "finance", "roles": ["role-finance"]},
    {"id": "expense-receipts", "text": "Submit the original receipt for any approved business expense.", "department_id": "finance", "roles": ["role-finance"]},
    {"id": "ledger-close", "text": "The monthly ledger closes after reconciliation of card transactions.", "department_id": "finance", "roles": ["role-finance"]},
    {"id": "laptop-replacement", "text": "Report a damaged laptop through the hardware replacement ticket queue.", "department_id": "it", "roles": ["role-employee", "role-it"]},
    {"id": "network-support", "text": "Restart the network adapter before opening a connectivity support ticket.", "department_id": "it", "roles": ["role-employee", "role-it"]},
    {"id": "software-catalog", "text": "Approved software is installed from the internal application catalog.", "department_id": "it", "roles": ["role-employee", "role-it"]},
    {"id": "invoice-terms", "text": "Vendor invoices are paid within thirty days after approval.", "department_id": "finance", "roles": ["role-finance"]},
    {"id": "restricted-project", "text": "Project Zephyr launch budget is 840000 dollars.", "department_id": "executive", "roles": ["role-executive"]},
]
CASES = [
    {"query": "vacation carry forward days", "role": "role-employee", "department": "people", "relevant": ["leave-policy"]},
    {"query": "damaged laptop replacement ticket", "role": "role-employee", "department": "it", "relevant": ["laptop-replacement"]},
    {"query": "mileage reimbursement rate cents kilometer", "role": "role-finance", "department": "finance", "relevant": ["mileage-rate"]},
    {"query": "Zephyr launch budget", "role": "role-employee", "department": "people", "relevant": []},
]
INDEXES = {
    "org_id": "keyword",
    "workspace_id": "keyword",
    "department_id": "keyword",
    "allowed_role_ids": "keyword",
    "document_id": "keyword",
    "index_pending": "bool",
}


def tokenize(text: str) -> list[str]:
    return TOKEN.findall(text.casefold())


def build_filter(role: str, department: str) -> dict:
    return {
        "must": [
            {"key": "org_id", "match": {"value": "benchmark-org"}},
            {"key": "workspace_id", "match": {"value": "benchmark-workspace"}},
            {"key": "department_id", "match": {"value": department}},
            {"key": "allowed_role_ids", "match": {"any": [role]}},
        ],
        "must_not": [{"key": "index_pending", "match": {"value": True}}],
    }


def sparse_indices(tokens: list[str], vocabulary: dict[str, int]) -> tuple[list[int], list[float]]:
    counts = Counter(vocabulary[token] for token in tokens if token in vocabulary)
    ordered = sorted(counts.items())
    return [index for index, _ in ordered], [float(count) for _, count in ordered]


def vocabulary_for(texts: list[str]) -> dict[str, int]:
    terms = sorted({token for text in texts for token in tokenize(text)})
    return {term: int.from_bytes(hashlib.blake2s(term.encode(), digest_size=4).digest(), "little") for term in terms}


def bm25_tf_vector(text: str, vocabulary: dict[str, int]) -> dict:
    tokens = tokenize(text)
    counts = Counter(vocabulary[token] for token in tokens)
    # b=0 keeps indexed weights independent of other tenants' document lengths.
    k1 = 1.5
    items = []
    for index, frequency in counts.items():
        weight = frequency * (k1 + 1) / (frequency + k1)
        items.append((index, weight))
    items.sort()
    return {"indices": [index for index, _ in items], "values": [value for _, value in items]}


def authorized_passages(role: str, department: str) -> list[dict]:
    return [passage for passage in PASSAGES
            if passage["department_id"] == department and role in passage["roles"]]


def per_query_bm25(query: str, role: str, department: str, top_k: int) -> list[str]:
    candidates = authorized_passages(role, department)
    if not candidates:
        return []
    model = BM25Okapi([tokenize(item["text"]) for item in candidates])
    scores = model.get_scores(tokenize(query))
    ranked = sorted(zip(scores, candidates), key=lambda pair: pair[0], reverse=True)
    return [item["id"] for score, item in ranked[:top_k] if score > 0]


def client(base_url: str) -> httpx.Client:
    headers = {}
    if key := os.getenv("QDRANT_API_KEY"):
        headers["api-key"] = key
    return httpx.Client(base_url=base_url.rstrip("/"), headers=headers, timeout=60)


def check_server(qdrant: httpx.Client) -> str:
    response = qdrant.get("/")
    response.raise_for_status()
    version = response.json().get("version", "unknown")
    if version != "1.20.0":
        raise RuntimeError(f"Expected pinned Qdrant server 1.20.0; got {version}")
    return version


def create_collection(qdrant: httpx.Client, name: str) -> None:
    response = qdrant.put(f"/collections/{name}", json={
        "vectors": {},
        "sparse_vectors": {"native_bm25": {"modifier": "idf"}},
    })
    response.raise_for_status()


def create_indexes(qdrant: httpx.Client, name: str) -> None:
    for field, schema in INDEXES.items():
        response = qdrant.put(f"/collections/{name}/index?wait=true", json={
            "field_name": field,
            "field_schema": {"type": schema},
        })
        response.raise_for_status()
    response = qdrant.put(f"/collections/{name}/index?wait=true", json={
        "field_name": "text",
        "field_schema": {"type": "text", "tokenizer": "word", "lowercase": True, "scoring": True},
    })
    response.raise_for_status()


def upsert_fixture(qdrant: httpx.Client, name: str, ids: dict, vocabulary: dict) -> None:
    points = []
    for item in PASSAGES:
        points.append({
            "id": ids[item["id"]],
            "vector": {"native_bm25": bm25_tf_vector(item["text"], vocabulary)},
            "payload": {
                "document_id": item["id"], "filename": f"{item['id']}.txt", "page_num": 1,
                "text": item["text"], "org_id": "benchmark-org", "workspace_id": "benchmark-workspace",
                "department_id": item["department_id"], "allowed_role_ids": item["roles"],
                "index_pending": False,
            },
        })
    response = qdrant.put(f"/collections/{name}/points?wait=true", json={"points": points})
    response.raise_for_status()


def qdrant_query(qdrant: httpx.Client, collection: str, mode: str, query: str,
                 role: str, department: str, vocabulary: dict, limit: int = 3) -> list[str]:
    access_filter = build_filter(role, department)
    body = {"filter": access_filter, "limit": limit, "with_payload": ["document_id"],
            "params": {"idf": {"corpus": access_filter}}}
    if mode == "persisted_bm25":
        body.update({"query": {"text": {"query": query, "scoring": {"bm25": {"k": 1.5, "b": 0.75}}}}, "using": "text"})
    else:
        indices, values = sparse_indices(tokenize(query), vocabulary)
        body.update({"query": {"indices": indices, "values": values}, "using": "native_bm25"})
    response = qdrant.post(f"/collections/{collection}/points/query", json=body)
    response.raise_for_status()
    return [point["payload"]["document_id"] for point in response.json().get("result", {}).get("points", [])]


def assert_access_and_lifecycle(qdrant: httpx.Client, collection: str, ids: dict, vocabulary: dict) -> dict:
    restricted = ids["restricted-project"]
    modes = ("persisted_bm25", "native_sparse")
    for mode in modes:
        assert "restricted-project" not in qdrant_query(
            qdrant, collection, mode, "Zephyr launch budget", "role-employee", "people", vocabulary,
        ), f"{mode}: unauthorized passage reached scored results"

    response = qdrant.post(f"/collections/{collection}/points/payload?wait=true", json={
        "payload": {"allowed_role_ids": ["role-employee"], "department_id": "people"}, "points": [restricted],
    })
    response.raise_for_status()
    for mode in modes:
        assert "restricted-project" in qdrant_query(
            qdrant, collection, mode, "Zephyr launch budget", "role-employee", "people", vocabulary,
        ), f"{mode}: permission grant did not become searchable"
    response = qdrant.post(f"/collections/{collection}/points/payload?wait=true", json={
        "payload": {"allowed_role_ids": ["role-executive"]}, "points": [restricted],
    })
    response.raise_for_status()
    for mode in modes:
        assert "restricted-project" not in qdrant_query(
            qdrant, collection, mode, "Zephyr launch budget", "role-employee", "people", vocabulary,
        ), f"{mode}: permission revocation left a searchable result"

    delete_id = ids["leave-request"]
    response = qdrant.post(f"/collections/{collection}/points/delete?wait=true", json={"points": [delete_id]})
    response.raise_for_status()
    for mode in modes:
        assert "leave-request" not in qdrant_query(
            qdrant, collection, mode, "vacation request manager", "role-employee", "people", vocabulary,
        ), f"{mode}: deleted passage remained searchable"

    response = qdrant.delete(f"/collections/{collection}/index/text?wait=true")
    response.raise_for_status()
    response = qdrant.put(f"/collections/{collection}/index?wait=true", json={
        "field_name": "text",
        "field_schema": {"type": "text", "tokenizer": "word", "lowercase": True, "scoring": True},
    })
    response.raise_for_status()
    for mode in modes:
        assert "leave-policy" in qdrant_query(
            qdrant, collection, mode, "vacation carry forward days", "role-employee", "people", vocabulary,
        ), f"{mode}: index rebuild lost a live passage"
    return {"pre_scoring_rbac": "passed", "permission_grant_revoke": "passed",
            "deletion": "passed", "text_index_rebuild": "passed"}


def metrics(runs: list[list[str]], cases: list[dict], k: int) -> dict:
    recalls, reciprocal_ranks = [], []
    for result, case in zip(runs, cases, strict=True):
        relevant = set(case["relevant"])
        recalls.append(len(set(result[:k]) & relevant) / len(relevant) if relevant else float(not result))
        reciprocal_ranks.append(next((1 / rank for rank, item in enumerate(result, 1) if item in relevant), 0.0)
                                 if relevant else float(not result))
    return {"recall_at_k": round(statistics.mean(recalls), 4),
            "mrr": round(statistics.mean(reciprocal_ranks), 4)}


def run(base_url: str, repeats: int) -> dict:
    with client(base_url) as qdrant:
        version = check_server(qdrant)
        collection = COLLECTION_PREFIX + uuid.uuid4().hex[:12]
        ids = {item["id"]: str(uuid.uuid5(uuid.NAMESPACE_URL, f"{collection}/{item['id']}")) for item in PASSAGES}
        vocabulary = vocabulary_for([item["text"] for item in PASSAGES] + [case["query"] for case in CASES])
        created = False
        try:
            create_collection(qdrant, collection)
            created = True
            create_indexes(qdrant, collection)
            upsert_fixture(qdrant, collection, ids, vocabulary)
            modes = ("per_query_bm25", "persisted_bm25", "native_sparse")
            output = {"config": {"qdrant_server": version, "repeats": repeats, "k": 3}, "variants": {}}
            for mode in modes:
                durations, all_runs = [], []
                for case in CASES:
                    if mode == "per_query_bm25":
                        per_query_bm25(case["query"], case["role"], case["department"], 3)
                    else:
                        qdrant_query(qdrant, collection, mode, case["query"], case["role"],
                                     case["department"], vocabulary)
                for repeat in range(repeats):
                    ranked = []
                    for case in CASES:
                        started = time.perf_counter()
                        if mode == "per_query_bm25":
                            result = per_query_bm25(case["query"], case["role"], case["department"], 3)
                        else:
                            result = qdrant_query(qdrant, collection, mode, case["query"], case["role"],
                                                  case["department"], vocabulary)
                        durations.append((time.perf_counter() - started) * 1000)
                        ranked.append(result)
                    all_runs.extend(ranked)
                expected = CASES * repeats
                output["variants"][mode] = {
                    **metrics(all_runs, expected, 3),
                    "mean_query_ms": round(statistics.mean(durations), 3),
                    "p95_query_ms": round(sorted(durations)[min(len(durations) - 1, math.ceil(len(durations) * .95) - 1)], 3),
                }
            output["lifecycle"] = assert_access_and_lifecycle(qdrant, collection, ids, vocabulary)
            return output
        finally:
            if created:
                qdrant.delete(f"/collections/{collection}?wait=true")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--qdrant-url", default=os.getenv("QDRANT_URL", "http://localhost:6333"))
    parser.add_argument("--repeats", type=int, default=5)
    parser.add_argument("--output")
    args = parser.parse_args()
    result = run(args.qdrant_url, args.repeats)
    text = json.dumps(result, indent=2)
    if args.output:
        with open(args.output, "w", encoding="utf-8") as output:
            output.write(text + "\n")
    print(text)


if __name__ == "__main__":
    main()
