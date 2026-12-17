"""Read the mixed-format demo corpus through the production ingestion pipeline."""

from hashlib import sha256
import json

from chunking.service import chunk_document
from ingestion.service import ingest_document


def load_corpus(directory):
    manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
    folder = directory / "documents"
    filenames = {spec["file"] for spec in manifest["documents"]}
    document_ids = {spec["id"] for spec in manifest["documents"]}
    if (
        len(filenames) != len(manifest["documents"])
        or len(document_ids) != len(filenames)
        or filenames != {path.name for path in folder.iterdir() if path.is_file()}
    ):
        raise ValueError("Document IDs and filenames must uniquely match the files in the corpus")

    chunks = {}
    for spec in manifest["documents"]:
        filename = spec["file"]
        parsed = ingest_document(str(folder / filename), filename)
        passages = chunk_document(parsed, spec["id"], strategy="sliding")
        if len(passages) != 1:
            raise ValueError(f"{filename} must produce one labeled passage")
        [chunk] = passages
        if (chunk.page_num, chunk.sheet_name) != (spec.get("row", 1), spec.get("sheet")):
            raise ValueError(f"{filename} produced an unexpected source location")
        chunks[spec["id"]] = chunk
    return manifest, chunks


def document_rbac(manifest, spec):
    roles = manifest["role_sets"][spec["role_set"]] if "role_set" in spec else spec["roles"]
    return {
        "org_id": spec["tenant"], "workspace_id": spec["workspace"],
        "department_id": spec["department"], "allowed_role_ids": roles,
    }


def viewer_rbac(manifest, tenant, workspace, role):
    profile = manifest["roles"][role]
    departments = profile["departments"]
    return {
        "org_id": tenant, "workspace_id": workspace, "department_id": departments[0],
        "department_ids": departments, "role_id": role, "allowed_role_ids": [role],
        "is_owner": profile.get("is_owner", False),
    }


def expected_document_ids(manifest, tenant, workspace, role):
    expected = manifest["expected_access"][tenant][workspace]
    return set(expected["common"]) | set(expected.get("additional", {}).get(role, []))


def load_evaluation_fixture(directory):
    manifest, chunks = load_corpus(directory)
    labeled = json.loads((directory / "questions.json").read_text(encoding="utf-8"))
    viewer = viewer_rbac(manifest, **labeled["viewer"])
    allowed = expected_document_ids(manifest, **labeled["viewer"])
    passages = []
    for spec in manifest["documents"]:
        doc_id = spec["id"]
        chunk = chunks[doc_id]
        scope = "allowed"
        if doc_id not in allowed:
            if spec["tenant"] != viewer["org_id"]:
                scope = "tenant"
            elif spec["workspace"] != viewer["workspace_id"]:
                scope = "workspace"
            elif spec["department"] not in viewer["department_ids"]:
                scope = "department"
            else:
                scope = "role"
        passages.append({
            "id": chunk.filename, "text": chunk.text, "scope": scope,
            "page_num": chunk.page_num, "sheet_name": chunk.sheet_name,
            "rbac": document_rbac(manifest, spec),
            "sha256": sha256((directory / "documents" / chunk.filename).read_bytes()).hexdigest(),
        })

    questions = []
    for q in labeled["questions"]:
        denied = q.get("denied", [])
        if set(q["gold"]) - allowed or set(denied) & allowed:
            raise ValueError(f"{q['id']} contradicts the viewer's expected access")
        for ids, evidence in ((q["gold"], q.get("evidence", [])), (denied, q.get("denied_evidence", []))):
            for doc_id, phrase in zip(ids, evidence, strict=True):
                if phrase not in " ".join(chunks[doc_id].text.split()):
                    raise ValueError(f"{q['id']} evidence is missing in {doc_id}")
        questions.append({**q, "gold_passages": [chunks[doc_id].filename for doc_id in q["gold"]]})
    return {"version": manifest["version"], "rbac": viewer, "passages": passages, "questions": questions}
