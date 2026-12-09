"""Compare retrieval on the first ten distinct pages of ViDoRe InfoVQA test.

Run with the visual service's Python dependencies. COLPALI_MODEL selects the
checkpoint and can point to a local copy of the weights.
"""

import argparse
import json
from pathlib import Path
from urllib.request import urlopen

from PIL import Image
import torch
from torch.nn.functional import normalize

from visual.colpali_embedder import COLPALI_MODEL, embed_image, embed_query


DATASET_ROWS = (
    "https://datasets-server.huggingface.co/rows"
    "?dataset=vidore%2Finfovqa_test_subsampled&config=default&split=test&offset=0&length=10"
)
DATASET_REVISION = "f793e830aaeae1ceb8a2df626fc555b3fd04d3db"


def download_samples(directory: Path) -> list[dict]:
    directory.mkdir(parents=True, exist_ok=True)
    with urlopen(DATASET_ROWS, timeout=60) as response:
        rows = json.load(response)["rows"]

    samples = []
    for entry in rows:
        row_id, row = entry["row_idx"], entry["row"]
        if DATASET_REVISION not in row["image"]["src"]:
            raise RuntimeError("The published sample revision changed.")
        with urlopen(row["image"]["src"], timeout=60) as response:
            (directory / f"{row_id}.jpg").write_bytes(response.read())
        samples.append({"row": row_id, "query": row["query"], "filename": row["image_filename"]})
    (directory / "pages.json").write_text(json.dumps(samples), encoding="utf-8")
    return samples


def summarize(ranks: list[int]) -> str:
    count = len(ranks)
    return (
        f"Hit@1 {sum(rank == 1 for rank in ranks)}/{count}, "
        f"Hit@4 {sum(rank <= 4 for rank in ranks)}/{count}, "
        f"MRR {sum(1 / rank for rank in ranks) / count:.3f}"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("samples", type=Path, help="Directory to cache the ten benchmark images")
    args = parser.parse_args()

    manifest = args.samples / "pages.json"
    if manifest.exists():
        samples = json.loads(manifest.read_text(encoding="utf-8-sig"))
    else:
        samples = download_samples(args.samples)
    if len(samples) != 10 or len({sample["filename"] for sample in samples}) != 10:
        raise ValueError("Expected exactly ten distinct benchmark pages.")

    pages = []
    print(f"Model {COLPALI_MODEL}", flush=True)
    for sample in samples:
        with Image.open(args.samples / f"{sample['row']}.jpg") as image:
            pages.append(embed_image(image.convert("RGB")))
        print(f"Embedded row {sample['row']}", flush=True)

    pooled_pages = normalize(torch.stack([page.mean(dim=0).float() for page in pages]))
    page_tokens = [normalize(page.float()) for page in pages]
    pooled_ranks, maxsim_ranks = [], []
    print("row | mean-pooled rank and score | MaxSim rank and score | query")
    for expected, sample in enumerate(samples):
        query = embed_query(sample["query"])
        pooled_scores = pooled_pages @ normalize(query.mean(dim=0).float(), dim=0)
        query_tokens = normalize(query.float())
        maxsim_scores = torch.stack([
            (query_tokens @ page.T).amax(dim=1).sum() for page in page_tokens
        ])

        pooled_rank = pooled_scores.argsort(descending=True).tolist().index(expected) + 1
        maxsim_rank = maxsim_scores.argsort(descending=True).tolist().index(expected) + 1
        pooled_ranks.append(pooled_rank)
        maxsim_ranks.append(maxsim_rank)
        pooled_score = pooled_scores[expected]
        maxsim_score = maxsim_scores[expected] / len(query_tokens)
        print(
            f"{sample['row']} | {pooled_rank} ({pooled_score:.3f}) | "
            f"{maxsim_rank} ({maxsim_score:.3f}) | {sample['query']}",
            flush=True,
        )

    print(f"Mean-pooled cosine – {summarize(pooled_ranks)}")
    print(f"MaxSim – {summarize(maxsim_ranks)}")


if __name__ == "__main__":
    main()
