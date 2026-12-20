"""Isolated, CPU-only embedding and reranker comparison for Malayalam retrieval."""
import argparse
from collections import defaultdict
from hashlib import sha256
import json
from pathlib import Path
import platform
import statistics
import subprocess
from time import perf_counter

import torch
from huggingface_hub import snapshot_download
from sentence_transformers import CrossEncoder, SentenceTransformer


BASE_EMBED = "BAAI/bge-small-en-v1.5"
BASE_RERANK = "cross-encoder/ms-marco-MiniLM-L-6-v2"
E5 = "intfloat/multilingual-e5-small"
MMARCO = "cross-encoder/mmarco-mMiniLMv2-L12-H384-v1"
FIXTURE = Path(__file__).with_name("questions.json")


def snapshot(model, path):
    return Path(path or snapshot_download(model, local_files_only=True))


def elapsed_ms(start):
    return (perf_counter() - start) * 1000


def gpu():
    try:
        return subprocess.check_output(
            ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader"],
            text=True, timeout=5, stderr=subprocess.DEVNULL,
        ).strip()
    except (OSError, subprocess.SubprocessError):
        return None


def evaluate(encoder, reranker, passages, questions, candidate_k, multilingual):
    corpus = [p["text"] for p in passages]
    prefix = "passage: " if multilingual else ""
    query_prefix = "query: " if multilingual else "Represent this sentence for searching relevant passages: "
    started = perf_counter()
    vectors = encoder.encode([prefix + text for text in corpus], normalize_embeddings=True, show_progress_bar=False)
    indexing_ms = elapsed_ms(started)
    by_language = defaultdict(list)
    rows = []
    for question in questions:
        started = perf_counter()
        query = question["text"]
        query_vector = encoder.encode(query_prefix + query, normalize_embeddings=True, show_progress_bar=False)
        scores = vectors @ query_vector
        dense_ms = elapsed_ms(started)
        retrieved = sorted(range(len(corpus)), key=lambda index: (-float(scores[index]), index))[:candidate_k]
        started = perf_counter()
        rank_scores = reranker.predict([(query, corpus[index]) for index in retrieved],
                                      batch_size=16, show_progress_bar=False)
        rerank_ms = elapsed_ms(started)
        order = sorted(range(len(retrieved)), key=lambda index: -float(rank_scores[index]))
        candidates = [passages[index]["id"] for index in retrieved]
        ranked = [candidates[index] for index in order]
        gold = question["gold"]
        row = {
            "id": question["id"], "language": question["language"], "gold": gold,
            "candidates": candidates, "ranked": ranked, "hit_at_1": int(ranked[0] == gold),
            "hit_at_3": int(gold in ranked[:3]),
            "candidate_recall": int(gold in candidates),
            "reciprocal_rank": 1 / (ranked.index(gold) + 1) if gold in ranked else 0,
            "query_ms": round(dense_ms + rerank_ms, 2),
        }
        rows.append(row)
        by_language[question["language"]].append(row)
    by_language["all"] = rows
    return {
        "indexing_ms": round(indexing_ms, 2),
        "scores": {language: {
            "questions": len(group),
            "candidate_recall": round(statistics.mean(row["candidate_recall"] for row in group), 4),
            "hit_at_1": round(statistics.mean(row["hit_at_1"] for row in group), 4),
            "hit_at_3": round(statistics.mean(row["hit_at_3"] for row in group), 4),
            "mrr": round(statistics.mean(row["reciprocal_rank"] for row in group), 4),
            "median_query_ms": round(statistics.median(row["query_ms"] for row in group), 2),
        } for language, group in by_language.items()},
        "cases": rows,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-embedding", type=Path)
    parser.add_argument("--base-reranker", type=Path)
    parser.add_argument("--multilingual-embedding", type=Path)
    parser.add_argument("--multilingual-reranker", type=Path)
    parser.add_argument("--baseline-only", action="store_true")
    parser.add_argument("--candidate-k", type=int, choices=range(1, 13), default=5)
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    torch.set_num_threads(max(args.threads, 1))
    raw = FIXTURE.read_bytes()
    fixture = json.loads(raw)
    paths = {
        BASE_EMBED: snapshot(BASE_EMBED, args.base_embedding),
        BASE_RERANK: snapshot(BASE_RERANK, args.base_reranker),
    }
    if not args.baseline_only:
        paths[E5] = snapshot(E5, args.multilingual_embedding)
        paths[MMARCO] = snapshot(MMARCO, args.multilingual_reranker)
    scores = []
    devices = set()
    for embedding in (BASE_EMBED,) if args.baseline_only else (BASE_EMBED, E5):
        encoder = SentenceTransformer(str(paths[embedding]), device="cpu", local_files_only=True)
        encoder.encode("Workplace policy", show_progress_bar=False)
        devices.add(str(encoder.device))
        for reranker_name in (BASE_RERANK,) if args.baseline_only else (BASE_RERANK, MMARCO):
            reranker = CrossEncoder(str(paths[reranker_name]), device="cpu", max_length=512,
                                    local_files_only=True)
            reranker.predict([("What policy?", "Workplace policy")], show_progress_bar=False)
            devices.add(str(next(reranker.model.parameters()).device))
            result = evaluate(encoder, reranker, fixture["passages"], fixture["questions"], args.candidate_k,
                              multilingual=embedding == E5)
            scores.append({"embedding": embedding, "reranker": reranker_name, **result})
            print(embedding + " + " + reranker_name + ": " + str(result["scores"]["all"]), flush=True)
            del reranker
        del encoder
    report = {
        "fixture_sha256": sha256(raw).hexdigest(),
        "platform": platform.platform(), "torch": torch.__version__,
        "gpu": gpu(), "devices": sorted(devices), "torch_vram_bytes": torch.cuda.max_memory_allocated(),
        "threads": torch.get_num_threads(), "candidate_k": args.candidate_k,
        "model_snapshots": {name: folder.name for name, folder in paths.items()},
        "results": scores,
    }
    args.output.write_text(json.dumps(report, indent=2) + "\n", encoding="utf8")


if __name__ == "__main__":
    main()
