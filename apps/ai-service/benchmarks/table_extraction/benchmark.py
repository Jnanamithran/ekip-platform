"""Compare table extraction fidelity, wall time, and peak RSS on a PDF."""

import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time


SAMPLE = [
    ["Item", "Count"],
    ["Bolts", "12"],
    ["Nuts", "18"],
]


def create_fixture(path: Path) -> None:
    import pymupdf

    with pymupdf.open() as doc:
        page = doc.new_page()
        page.insert_text((50, 35), "Quarterly inventory")
        x_edges = [50, 200, 330]
        y_edges = [60, 95, 130, 165]
        for x in x_edges:
            page.draw_line((x, y_edges[0]), (x, y_edges[-1]))
        for y in y_edges:
            page.draw_line((x_edges[0], y), (x_edges[-1], y))
        for row_index, row in enumerate(SAMPLE):
            for column_index, value in enumerate(row):
                page.insert_text((x_edges[column_index] + 8, y_edges[row_index] + 23), value)
        page.insert_text((50, 195), "Stock count verified.")
        doc.save(path)


def extract(backend: str, path: str) -> list[dict]:
    if backend == "pymupdf":
        import pymupdf

        output = []
        with pymupdf.open(path) as document:
            for page_num, page in enumerate(document, start=1):
                for table in page.find_tables().tables:
                    rows = [["" if value is None else str(value).strip() for value in row]
                            for row in table.extract()]
                    output.append({"page_num": page_num, "bbox": list(table.bbox), "rows": rows})
        return output

    from docling.document_converter import DocumentConverter

    document = DocumentConverter().convert(path).document
    output = []
    for table in document.tables:
        frame = table.export_to_dataframe(doc=document)
        rows = [[str(value).strip() for value in frame.columns]]
        rows.extend([["" if value is None else str(value).strip() for value in row]
                     for row in frame.itertuples(index=False, name=None)])
        provenance = table.prov[0] if table.prov else None
        output.append({
            "page_num": provenance.page_no if provenance else None,
            "bbox": provenance.bbox.model_dump() if provenance else None,
            "rows": rows,
        })
    return output


def worker(backend: str, path: str) -> int:
    try:
        import psutil
    except ImportError:
        psutil = None

    peak_rss = [psutil.Process(os.getpid()).memory_info().rss if psutil else None]
    stop = threading.Event()

    def sample_memory():
        if psutil:
            process = psutil.Process(os.getpid())
            while not stop.wait(0.02):
                peak_rss[0] = max(peak_rss[0], process.memory_info().rss)

    sampler = threading.Thread(target=sample_memory, daemon=True)
    started = time.perf_counter()
    sampler.start()
    try:
        tables = extract(backend, path)
        result = {"backend": backend, "status": "ok", "tables": tables}
    except (ImportError, ModuleNotFoundError) as exc:
        result = {"backend": backend, "status": "unavailable", "reason": str(exc)}
    except Exception as exc:
        result = {"backend": backend, "status": "error", "reason": f"{type(exc).__name__}: {exc}"}
    finally:
        stop.set()
        sampler.join()
    result["elapsed_seconds"] = round(time.perf_counter() - started, 4)
    result["peak_rss_mb"] = round(peak_rss[0] / (1024 * 1024), 2) if peak_rss[0] else None
    print(json.dumps(result))
    return 0


def normalized_cells(tables: list[dict]) -> set[str]:
    return {" ".join(cell.casefold().split()) for table in tables for row in table["rows"] for cell in row if cell}


def compare(path: Path, expected_rows: list[list[str]]) -> dict:
    expected = {" ".join(cell.casefold().split()) for row in expected_rows for cell in row if cell}
    results = {}
    for backend in ("pymupdf", "docling"):
        completed = subprocess.run(
            [sys.executable, str(Path(__file__).resolve()), "--worker", backend, str(path)],
            capture_output=True, text=True, check=False,
        )
        try:
            result = json.loads(completed.stdout.splitlines()[-1])
        except (IndexError, json.JSONDecodeError):
            result = {"backend": backend, "status": "error", "reason": completed.stderr[-1000:]}
        if result.get("status") == "ok":
            found = normalized_cells(result["tables"])
            result["cell_precision"] = round(len(found & expected) / len(found), 3) if found else 0.0
            result["cell_recall"] = round(len(found & expected) / len(expected), 3)
            result["table_count"] = len(result["tables"])
            result.pop("tables")
        results[backend] = result
    return {"fixture": str(path), "expected_cells": len(expected), "results": results}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, help="Compare an existing PDF; defaults to a controlled fixture")
    parser.add_argument("--gold-json", type=Path, help="JSON array of expected table rows for --input")
    parser.add_argument("--output", type=Path, help="Write result JSON to this path")
    parser.add_argument("--worker", choices=("pymupdf", "docling"), help=argparse.SUPPRESS)
    parser.add_argument("worker_input", nargs="?", help=argparse.SUPPRESS)
    args = parser.parse_args()

    if args.worker:
        raise SystemExit(worker(args.worker, args.worker_input))
    if args.input:
        if not args.gold_json:
            parser.error("--input requires --gold-json with expected table rows")
        payload = compare(args.input, json.loads(args.gold_json.read_text(encoding="utf-8")))
    else:
        with tempfile.TemporaryDirectory() as temp_dir:
            fixture = Path(temp_dir) / "table-fidelity-fixture.pdf"
            create_fixture(fixture)
            payload = compare(fixture, SAMPLE)
    rendered = json.dumps(payload, indent=2)
    if args.output:
        args.output.write_text(rendered + "\n", encoding="utf-8")
    print(rendered)


if __name__ == "__main__":
    main()
