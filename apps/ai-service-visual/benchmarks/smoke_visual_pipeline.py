"""Check the deployed visual path through EKIP's public document API."""
import argparse
from io import BytesIO
import json
import os
import re
from time import monotonic, sleep
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
from PIL import Image, ImageDraw
import pymupdf


class SmokeFailure(RuntimeError):
    pass


def fixture_pdf():
    image = Image.new("RGB", (700, 700), "white")
    ImageDraw.Draw(image).ellipse((130, 130, 570, 570), fill="#165dff")
    with BytesIO() as png, pymupdf.open() as pdf:
        image.save(png, format="PNG")
        page = pdf.new_page(width=420, height=420)
        page.insert_image(page.rect, stream=png.getvalue())
        return pdf.tobytes()


def api(client, method, path, *, token=None, expected=(200,), **kwargs):
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    response = client.request(method, path, headers=headers, **kwargs)
    if response.status_code not in expected:
        raise SmokeFailure(f"{method} {path} returned HTTP {response.status_code}.")
    return response


def log_in(client, account):
    prefix = "EKIP_VISUAL_SMOKE_" + account.upper()
    email, password = os.getenv(prefix + "_EMAIL"), os.getenv(prefix + "_PASSWORD")
    if not email or not password:
        raise SmokeFailure(f"Set {prefix}_EMAIL and {prefix}_PASSWORD for the disposable test workspace.")
    token = api(client, "POST", "/auth/login", json={"email": email, "password": password}).json()["access_token"]
    me = api(client, "GET", "/auth/me", token=token).json()["user"]
    return token, me


def wait_for_index(client, token, filename, doc_id, seconds):
    deadline = monotonic() + seconds
    while monotonic() < deadline:
        data = api(client, "GET", "/ai/documents", token=token, params={"q": filename}).json()
        document = next((entry for entry in data["documents"] if entry["id"] == doc_id), None)
        if document:
            if document["status"] == "Indexed":
                return document["version_number"]
            if document["status"] == "Failed":
                raise SmokeFailure("The synthetic upload failed indexing. Check the text and visual worker logs.")
        sleep(2)
    raise SmokeFailure("The synthetic upload did not finish indexing within the smoke-test window.")


def ask(client, token, question):
    started = monotonic()
    body = api(client, "POST", "/ai/ask", token=token,
               json={"query": question, "request_id": str(uuid4())}).json()
    return body, round((monotonic() - started) * 1000)


def run(client, index_seconds):
    owner_token, owner = log_in(client, "owner")
    _, reader = log_in(client, "reader")
    if not owner["is_owner"] or reader["is_owner"] or reader["role_id"] == owner["role_id"]:
        raise SmokeFailure("Use the workspace Owner and a separate non-Owner role.")
    if (owner["org_id"], owner["workspace_id"]) != (reader["org_id"], reader["workspace_id"]):
        raise SmokeFailure("Use two accounts in the same disposable workspace.")
    if owner["department_id"] not in reader["department_ids"] or "documents:search" not in reader["permissions"]:
        raise SmokeFailure("Give the reader search permission and coverage of the Owner's department.")

    tag = uuid4().hex[:12]
    title = f"visual circle {tag}"
    filename = title.replace(" ", "-") + ".pdf"
    started = monotonic()
    upload = api(client, "POST", "/ai/ingest", token=owner_token, expected=(200, 201, 202),
                 files={"file": (filename, fixture_pdf(), "application/pdf")},
                 data={"allowed_role_ids": json.dumps([owner["role_id"]])}).json()
    if upload.get("disposition") != "queued" or not upload.get("document_id"):
        raise SmokeFailure("The upload did not create a unique fixture document.")
    doc_id = upload["document_id"]
    try:
        edition = wait_for_index(client, owner_token, filename, doc_id, index_seconds)
        index_ms = round((monotonic() - started) * 1000)
        owner_token, _ = log_in(client, "owner")
        question = f"What color is the circle in {title}?"
        allowed, allowed_ms = ask(client, owner_token, question)
        sources = allowed.get("sources", [])
        if not allowed.get("has_answer") or not re.search(r"\bblue\b", allowed.get("answer", ""), re.I):
            raise SmokeFailure("The authorized visual answer did not identify the blue circle.")
        if not sources or any(
            source.get("document_id") != doc_id or source.get("page") != 1 or source.get("type") != "visual"
            for source in sources
        ):
            raise SmokeFailure("The answer must cite the visual fixture's first page.")
        preview = api(client, "GET", f"/ai/documents/{doc_id}/page-image/1", token=owner_token,
                      params={"version": edition})
        if not preview.headers.get("Content-Type", "").startswith("image/") or not preview.content:
            raise SmokeFailure("The cited visual page preview was unavailable.")

        reader_token, _ = log_in(client, "reader")
        denied, denied_ms = ask(client, reader_token, question)
        if denied.get("has_answer") or denied.get("sources") or re.search(r"\bblue\b", denied.get("answer", ""), re.I):
            raise SmokeFailure("The reader received an answer or sources for the restricted fixture.")
        api(client, "GET", f"/ai/documents/{doc_id}/page-image/1", token=reader_token, expected=(403, 404),
            params={"version": edition})
        return {"indexed_ms": index_ms, "authorized_ask_ms": allowed_ms,
                "restricted_ask_ms": denied_ms, "visual_page": 1, "access_isolation": "passed"}
    finally:
        response = client.delete(f"/ai/documents/{doc_id}", headers={"Authorization": f"Bearer {owner_token}"})
        if response.status_code == 401:
            owner_token, _ = log_in(client, "owner")
            api(client, "DELETE", f"/ai/documents/{doc_id}", token=owner_token, expected=(200, 202, 204, 404))
        elif response.status_code not in (200, 202, 204, 404):
            raise SmokeFailure(f"Fixture cleanup returned HTTP {response.status_code} for document {doc_id}.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api-url", default="http://localhost:5000")
    parser.add_argument("--index-seconds", type=int, default=600)
    parser.add_argument("--request-seconds", type=int, default=600)
    args = parser.parse_args()
    url = urlsplit(args.api_url)
    if not url.hostname or url.username or url.password or (
        url.scheme != "https" and (url.scheme != "http" or url.hostname not in ("localhost", "127.0.0.1", "::1"))
    ):
        parser.error("Use HTTPS or a loopback HTTP API URL without embedded credentials.")
    if args.index_seconds < 1 or args.request_seconds < 1:
        parser.error("Test time limits must be positive.")
    try:
        with httpx.Client(base_url=args.api_url.rstrip("/"), timeout=args.request_seconds) as client:
            result = run(client, args.index_seconds)
    except (SmokeFailure, httpx.RequestError, KeyError, ValueError) as error:
        parser.exit(1, f"Visual smoke failed. {error}\n")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
