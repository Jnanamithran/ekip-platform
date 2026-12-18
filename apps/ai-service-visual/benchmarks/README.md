# Visual retrieval benchmarks

## Image-only page retrieval

`evaluate_visual_pages` creates six synthetic image-only PDF pages: two
scanned policy pages, two charts, and two tables. It measures pooled-cosine
and MaxSim retrieval (Hit@1, Hit@3, MRR), ColPali load/page/query latency,
process peak RSS, and CUDA allocated/reserved memory when run on a GPU. The
fixture has one labeled query per page type instance, so treat the quality
scores as a smoke evaluation rather than a representative product benchmark.
It does not run Qwen answer generation or measure Qwen memory/latency.

Run from `apps/ai-service-visual` with the visual requirements and model
checkpoint available:

```powershell
python -m benchmarks.evaluate_visual_pages visual-page-benchmark
```

This writes the six-page PDF and `metrics.json` to the selected output
directory. The JSON records the device model, PyTorch/CUDA versions, and
device selection. For a reproducible 6 GB target run, record the GPU model,
driver, available VRAM before model load, and output JSON alongside the PR or
benchmark report. Select CPU explicitly with `VISUAL_DEVICE=cpu` for the
fallback path; it reports process RSS and CPU timings.

The benchmark does not update EKIP's stored indexes.

## ViDoRe InfoVQA comparison

This offline evaluation compares mean pooling with MaxSim over ten pages
from the pinned ViDoRe InfoVQA sample. Its output includes ranks, hit rate,
and mean reciprocal rank. Run it from `apps/ai-service-visual` with the
visual model dependencies installed and access to the model checkpoint.

```powershell
python -m benchmarks.compare_colpali_rankings visual-benchmark-cache
```

The first run downloads the dataset pages into the given directory. This
benchmark does not update EKIP's stored indexes.
