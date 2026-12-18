"""Build evaluation fixtures using either legacy or structure-aware chunks."""

import argparse
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[4]
SERVICE_ROOT = ROOT / "apps" / "ai-service"
if str(SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(SERVICE_ROOT))

from chunking.service import chunk_document
from ingestion.schema import FileType, IngestResult, PageContent

PADDING = "Routine administrative steps apply to this section during standard staff operations."


def document_text(sections):
    lines = []
    for section in sections:
        if heading := section.get("heading"):
            lines.append(heading)
        if intro := section.get("intro"):
            lines.append(intro)
        lines.extend([PADDING] * section.get("padding_repeats", 0))
        if target := section.get("target"):
            lines.append(target)
        lines.extend(section.get("table", []))
    return "\n".join(lines)


def build_fixture(source, strategy):
    passages = []
    chunks_by_document = {}
    for document in source["documents"]:
        parsed = IngestResult(
            filename=document["filename"],
            file_type=FileType(document["file_type"]),
            pages=[PageContent(page_num=1, text=document_text(document["sections"]))],
        )
        chunks = chunk_document(parsed, document["id"], strategy=strategy)
        chunks_by_document[document["id"]] = chunks
        for index, chunk in enumerate(chunks):
            passages.append({
                "id": f"{document['id']}-chunk-{index:03d}",
                "scope": document["scope"],
                "document_id": document["id"],
                "filename": document["filename"],
                "file_type": document["file_type"],
                "page_num": chunk.page_num,
                "chunk_index": chunk.chunk_index,
                "text": chunk.text,
                "parent_id": chunk.parent_id,
                "parent_text": chunk.parent_text,
                "section_title": chunk.section_title,
                "structure_type": chunk.structure_type,
            })

    questions = []
    for case in source["questions"]:
        gold = []
        for evidence in case["evidence"]:
            candidates = [
                (len(chunk.text), index)
                for index, chunk in enumerate(chunks_by_document[evidence["document_id"]])
                if evidence["quote"] in chunk.text
            ]
            if not candidates:
                raise ValueError(f"{case['id']} evidence is missing from {strategy} chunks")
            _, chunk_index = min(candidates)
            gold.append(f"{evidence['document_id']}-chunk-{chunk_index:03d}")
        questions.append({
            key: case[key] for key in ("id", "question", "category", "expected_answer") if key in case
        } | {"gold_passages": gold})

    return {"version": source["version"], "passages": passages, "questions": questions}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--strategy", choices=("sliding", "structure"), required=True)
    parser.add_argument("--source", type=Path, default=Path(__file__).with_name("source_set.json"))
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    source = json.loads(args.source.read_text(encoding="utf-8"))
    fixture = build_fixture(source, args.strategy)
    args.output.write_text(json.dumps(fixture, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {args.strategy} fixture with {len(fixture['passages'])} passages to {args.output}")


if __name__ == "__main__":
    main()
