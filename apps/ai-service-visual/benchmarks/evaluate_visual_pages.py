"""Measure ColPali quality, latency, and memory on image-only PDF pages."""

import argparse
import json
import math
import os
from pathlib import Path
import statistics
import threading
import time

import pymupdf
import torch
from PIL import Image, ImageDraw, ImageFont
from torch.nn.functional import normalize

from visual.colpali_embedder import COLPALI_MODEL, RENDER_DPI, embed_image, embed_query, get_colpali
from visual.runtime import visual_device_config


PAGE_WIDTH, PAGE_HEIGHT = 1240, 1754
ROWS = [
    {"id": "inventory-west", "kind": "table", "title": "West warehouse stock register", "rows": [
        ["Product", "Stock"], ["Blue widgets", "12"], ["Red widgets", "4"],
    ]},
    {"id": "inventory-east", "kind": "table", "title": "East warehouse stock register", "rows": [
        ["Product", "Stock"], ["Blue widgets", "27"], ["Red widgets", "9"],
    ]},
    {"id": "regional-revenue", "kind": "chart", "title": "2025 regional revenue (USD millions)", "bars": [
        ("North", 14), ("South", 9), ("West", 11),
    ]},
    {"id": "regional-expenses", "kind": "chart", "title": "2025 regional expenses (USD millions)", "bars": [
        ("North", 6), ("South", 13), ("West", 8),
    ]},
    {"id": "vacation-policy", "kind": "scan", "title": "STAFF LEAVE POLICY", "body": [
        "Employees may carry forward 12 vacation days into the next calendar year.",
        "Unused days above this limit expire on December 31.",
    ]},
    {"id": "leave-request-policy", "kind": "scan", "title": "REQUESTING TIME OFF", "body": [
        "Submit vacation requests to a manager at least 10 business days before travel.",
        "Emergency leave is recorded through the attendance desk.",
    ]},
]
QUERIES = [
    {"query": "How many blue widgets are in the west warehouse?", "relevant": "inventory-west", "kind": "table"},
    {"query": "What is the east warehouse stock of blue widgets?", "relevant": "inventory-east", "kind": "table"},
    {"query": "Which region had the highest 2025 revenue?", "relevant": "regional-revenue", "kind": "chart"},
    {"query": "What were South's 2025 expenses?", "relevant": "regional-expenses", "kind": "chart"},
    {"query": "How many vacation days carry into the next year?", "relevant": "vacation-policy", "kind": "scan"},
    {"query": "How early must staff request vacation before travel?", "relevant": "leave-request-policy", "kind": "scan"},
]


def _font(size: int):
    candidates = [
        Path("C:/Windows/Fonts/arial.ttf"),
        Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
        Path("/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf"),
    ]
    for candidate in candidates:
        if candidate.exists():
            return ImageFont.truetype(str(candidate), size)
    return ImageFont.load_default()


def render_page(spec: dict) -> Image.Image:
    image = Image.new("RGB", (PAGE_WIDTH, PAGE_HEIGHT), "white")
    draw = ImageDraw.Draw(image)
    draw.text((90, 90), spec["title"], fill="#172554", font=_font(54))
    draw.line((90, 180, PAGE_WIDTH - 90, 180), fill="#475569", width=4)

    if spec["kind"] == "table":
        rows = spec["rows"]
        x0, y0, row_h = 110, 300, 160
        col_widths = [650, 380]
        x_edges = [x0, x0 + col_widths[0], x0 + sum(col_widths)]
        for index in range(len(rows) + 1):
            y = y0 + index * row_h
            draw.line((x_edges[0], y, x_edges[-1], y), fill="#334155", width=4)
        for x in x_edges:
            draw.line((x, y0, x, y0 + len(rows) * row_h), fill="#334155", width=4)
        for row_index, row in enumerate(rows):
            for col_index, value in enumerate(row):
                draw.text((x_edges[col_index] + 28, y0 + row_index * row_h + 45), value,
                          fill="#0f172a", font=_font(38 if row_index else 40))
    elif spec["kind"] == "chart":
        left, bottom, chart_h, bar_w, gap = 160, 1330, 860, 180, 110
        max_value = max(value for _, value in spec["bars"])
        draw.line((left, bottom, PAGE_WIDTH - 110, bottom), fill="#334155", width=5)
        for index, (label, value) in enumerate(spec["bars"]):
            x = left + 110 + index * (bar_w + gap)
            h = int(chart_h * value / max_value)
            draw.rectangle((x, bottom - h, x + bar_w, bottom), fill="#2563eb")
            draw.text((x + 15, bottom - h - 70), str(value), fill="#0f172a", font=_font(40))
            draw.text((x - 12, bottom + 25), label, fill="#0f172a", font=_font(34))
    else:
        y = 300
        for paragraph in spec["body"]:
            draw.text((110, y), paragraph, fill="#111827", font=_font(37))
            y += 125
    return image


def build_fixture(path: Path) -> list[Image.Image]:
    path.parent.mkdir(parents=True, exist_ok=True)
    source_images = [render_page(spec) for spec in ROWS]
    with pymupdf.open() as document:
        for image in source_images:
            page = document.new_page(width=PAGE_WIDTH * 72 / RENDER_DPI, height=PAGE_HEIGHT * 72 / RENDER_DPI)
            page.insert_image(page.rect, stream=_png_bytes(image))
        document.save(path)
    with pymupdf.open(path) as document:
        rendered = []
        for page in document:
            pixmap = page.get_pixmap(dpi=RENDER_DPI, alpha=False)
            rendered.append(Image.frombytes("RGB", (pixmap.width, pixmap.height), pixmap.samples))
    return rendered


def _png_bytes(image: Image.Image) -> bytes:
    import io

    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def _percentile(values: list[float], percentile: float) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, max(0, math.ceil(len(ordered) * percentile) - 1))]


def _scores(query: torch.Tensor, pages: list[torch.Tensor]) -> tuple[torch.Tensor, torch.Tensor]:
    query = query.float()
    normalized_pages = [normalize(page.float(), dim=1) for page in pages]
    pooled_pages = normalize(torch.stack([page.mean(dim=0) for page in normalized_pages]), dim=1)
    pooled_query = normalize(query.mean(dim=0), dim=0)
    pooled = pooled_pages @ pooled_query
    query_tokens = normalize(query, dim=1)
    maxsim = torch.stack([(query_tokens @ page.T).amax(dim=1).sum() / len(query_tokens)
                          for page in normalized_pages])
    return pooled, maxsim


def _metrics(ranks: list[int]) -> dict:
    return {
        "hit_at_1": round(sum(rank == 1 for rank in ranks) / len(ranks), 4),
        "hit_at_3": round(sum(rank <= 3 for rank in ranks) / len(ranks), 4),
        "mrr": round(statistics.mean(1 / rank for rank in ranks), 4),
        "ranks": ranks,
    }


def evaluate(output_dir: Path) -> dict:
    import psutil
    output_dir.mkdir(parents=True, exist_ok=True)
    pdf_path = output_dir / "visual-pages-image-only.pdf"
    images = build_fixture(pdf_path)
    memory_stop = threading.Event()
    process = psutil.Process(os.getpid())
    peak_rss = [process.memory_info().rss]

    def sample_rss():
        while not memory_stop.wait(0.05):
            peak_rss[0] = max(peak_rss[0], process.memory_info().rss)

    sampler = threading.Thread(target=sample_rss, daemon=True)
    sampler.start()
    device, _ = visual_device_config(torch)
    cuda = device == "cuda"
    if cuda:
        torch.cuda.reset_peak_memory_stats()
        device_name = torch.cuda.get_device_name()
        total_vram = torch.cuda.get_device_properties(0).total_memory
        free_vram_before = torch.cuda.mem_get_info()[0]
    else:
        device_name, total_vram, free_vram_before = "CPU", None, None

    started = time.perf_counter()
    get_colpali()
    model_load_ms = (time.perf_counter() - started) * 1000
    model_load_vram_allocated = torch.cuda.memory_allocated() if cuda else None
    model_load_vram_reserved = torch.cuda.memory_reserved() if cuda else None
    if cuda:
        torch.cuda.reset_peak_memory_stats()

    page_latencies, pages = [], []
    for image in images:
        started = time.perf_counter()
        pages.append(embed_image(image))
        page_latencies.append((time.perf_counter() - started) * 1000)

    pooled_ranks, maxsim_ranks, query_latencies = [], [], []
    details = []
    for case in QUERIES:
        started = time.perf_counter()
        query = embed_query(case["query"])
        query_latencies.append((time.perf_counter() - started) * 1000)
        pooled_scores, maxsim_scores = _scores(query, pages)
        target = next(index for index, page in enumerate(ROWS) if page["id"] == case["relevant"])
        pooled_order = pooled_scores.argsort(descending=True).tolist()
        maxsim_order = maxsim_scores.argsort(descending=True).tolist()
        pooled_rank = pooled_order.index(target) + 1
        maxsim_rank = maxsim_order.index(target) + 1
        pooled_ranks.append(pooled_rank)
        maxsim_ranks.append(maxsim_rank)
        details.append({
            "kind": case["kind"], "query": case["query"], "relevant_page": case["relevant"],
            "pooled_rank": pooled_rank, "maxsim_rank": maxsim_rank,
        })

    inference_peak = {
        "vram_allocated_mb": round(torch.cuda.max_memory_allocated() / 1048576, 2) if cuda else None,
        "vram_reserved_mb": round(torch.cuda.max_memory_reserved() / 1048576, 2) if cuda else None,
    }
    memory_stop.set()
    sampler.join()
    result = {
        "model": COLPALI_MODEL,
        "device": device_name,
        "device_mode": os.getenv("VISUAL_DEVICE", "auto"),
        "torch": torch.__version__,
        "cuda": torch.version.cuda,
        "pages": len(ROWS),
        "queries": len(QUERIES),
        "page_types": {kind: sum(page["kind"] == kind for page in ROWS) for kind in ("scan", "table", "chart")},
        "load_ms": round(model_load_ms, 2),
        "page_embed_ms": {
            "mean": round(statistics.mean(page_latencies), 2),
            "p95": round(_percentile(page_latencies, .95), 2),
            "per_page": [round(value, 2) for value in page_latencies],
        },
        "query_embed_ms": {
            "mean": round(statistics.mean(query_latencies), 2),
            "p95": round(_percentile(query_latencies, .95), 2),
        },
        "model_load_vram_mb": {
            "allocated": round(model_load_vram_allocated / 1048576, 2) if cuda else None,
            "reserved": round(model_load_vram_reserved / 1048576, 2) if cuda else None,
            "free_before": round(free_vram_before / 1048576, 2) if cuda else None,
            "total": round(total_vram / 1048576, 2) if cuda else None,
        },
        "inference_peak_vram_mb": inference_peak,
        "peak_process_rss_mb": round(peak_rss[0] / 1048576, 2),
        "mean_pooling": _metrics(pooled_ranks),
        "maxsim": _metrics(maxsim_ranks),
        "queries_detail": details,
        "fixture_pdf": str(pdf_path),
    }
    (output_dir / "metrics.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output_dir", type=Path, help="Directory for the image-only PDF and metrics.json")
    args = parser.parse_args()
    print(json.dumps(evaluate(args.output_dir), indent=2))


if __name__ == "__main__":
    main()
