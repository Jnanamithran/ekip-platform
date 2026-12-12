# Visual retrieval benchmark

This offline evaluation compares mean pooling with MaxSim over ten pages
from the pinned ViDoRe InfoVQA sample. Its output includes ranks, hit rate,
and mean reciprocal rank. Run it from `apps/ai-service-visual` with the
visual model dependencies installed and access to the model checkpoint.

```powershell
python -m benchmarks.compare_colpali_rankings visual-benchmark-cache
```

The first run downloads the dataset pages into the given directory. This
benchmark does not update EKIP's stored indexes.
