# PDF table extraction comparison

The benchmark uses a generated PDF with six known table cells. It runs each
extractor in a separate process, then reports exact-cell precision and recall,
wall time, and sampled peak RSS. Use `--input` with a JSON array of expected
rows for a representative PDF:

```powershell
python apps/ai-service/benchmarks/table_extraction/benchmark.py --input .\sample.pdf --gold-json .\sample-table-rows.json
```

Local PyMuPDF run on Python 3.11.9 / PyMuPDF 1.24.5: 1 table, cell precision
1.000, cell recall 1.000, 0.1333 seconds, 46.78 MiB sampled peak RSS. Docling
was unavailable in that environment (`No module named 'docling'`), so no Docling
fidelity, speed, or memory result is claimed yet.

PyMuPDF is the production default. Its parser keeps tables as structured rows
and Markdown, removes their text from the page prose to prevent duplicates,
and records each table's page number and PDF point-space bounding box.
PyMuPDF's `Page.find_tables()` exposes table bounds and extracted content.
[PyMuPDF table API](https://pymupdf.readthedocs.io/en/latest/classes/page/tables.html)

Docling remains an optional benchmark dependency because it brings a larger
layout-analysis stack. Install its benchmark requirements, then run:

```powershell
python -m pip install -r apps/ai-service/benchmarks/table_extraction/requirements.txt
python apps/ai-service/benchmarks/table_extraction/benchmark.py --output $env:TEMP/table-comparison.json
```

The harness reports `unavailable` if Docling is not installed. Docling exports
tables and document-element provenance; first-run model setup can affect its
timing and memory, so run once to warm caches, then repeat measurements.
[Docling table export](https://docling-project.github.io/docling/_generated/examples/export_tables/)
[Docling provenance](https://docling-project.github.io/docling/reference/docling_document/)

PDF extraction runs in the existing persistent ingestion job. The backend
claims and renews a job lease while the AI service parses the uploaded file in
a worker thread; slower extraction therefore does not block an upload request
or bypass job progress and retries. See `documentIngestQueue.js` and `/ingest`.
