# Visual retrieval benchmarks

## Live visual pipeline smoke check

Start EKIP with its visual service and models on the deployment you want
to verify. Use a disposable workspace with an Owner and a reader in the
Owner's department. The reader needs document search and a different role.
Supply those accounts through these environment variables.

- `EKIP_VISUAL_SMOKE_OWNER_EMAIL` and `EKIP_VISUAL_SMOKE_OWNER_PASSWORD`
- `EKIP_VISUAL_SMOKE_READER_EMAIL` and `EKIP_VISUAL_SMOKE_READER_PASSWORD`

Run from `apps/ai-service-visual` with the visual dependencies available.

```sh
python -m benchmarks.smoke_visual_pipeline --api-url http://localhost:5000
```

The script uploads a synthetic image-only PDF and waits for the indexing
worker. It checks the answer, visual citation, and preview for the Owner.
It repeats the question and preview request as the reader to check access
isolation. It deletes the fixture after the run. Use the reported times
with the target hardware and model details when recording a live result.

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
