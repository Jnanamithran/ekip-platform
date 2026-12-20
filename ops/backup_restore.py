"""Offline maintenance commands for the single-node EKIP Compose stack."""

import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import tarfile


QDRANT = r"""
import httpx
import shutil
import sys
import tempfile

client = httpx.Client(base_url="http://qdrant:6333", timeout=180)

def result(method, path, **kwargs):
    response = client.request(method, path, **kwargs)
    response.raise_for_status()
    return response.json()["result"]

action, *args = sys.argv[1:]
if action == "list":
    print("\n".join(c["name"] for c in result("GET", "/collections")["collections"]))
elif action == "count":
    print(result("POST", f"/collections/{args[0]}/points/count", json={"exact": True})["count"])
elif action == "backup":
    root = f"/collections/{args[0]}/snapshots"
    snapshot = result("POST", root)["name"]
    try:
        with client.stream("GET", root + "/" + snapshot) as response:
            response.raise_for_status()
            for data in response.iter_bytes():
                sys.stdout.buffer.write(data)
    finally:
        result("DELETE", root + "/" + snapshot)
elif action == "restore":
    with tempfile.TemporaryFile() as snapshot:
        shutil.copyfileobj(sys.stdin.buffer, snapshot)
        snapshot.seek(0)
        result("POST", f"/collections/{args[0]}/snapshots/upload",
               params={"priority": "snapshot", "wait": "true"},
               files={"snapshot": ("collection.snapshot", snapshot)})
"""


class Deployment:
    def __init__(self, project):
        self.compose = ["docker", "compose", "--project-name", project, "--profile", "ai"]

    def run(self, args, **streams):
        return subprocess.run(self.compose + args, check=True, **streams)

    def qdrant(self, action, *params, **streams):
        return self.run(["run", "--no-deps", "--rm", "-T", "--entrypoint", "python",
                         "ai-service", "-c", QDRANT, action, *params], **streams)

    def collections(self):
        names = self.qdrant("list", stdout=subprocess.PIPE).stdout.decode().splitlines()
        if any(not re.fullmatch(r"[A-Za-z0-9_-]+", name) for name in names):
            raise ValueError("An unsupported collection name was returned.")
        return names

    def sql(self, query):
        return self.run(["exec", "-T", "postgres", "psql", "-U", "postgres", "-d", "ekip",
                         "-At", "-v", "ON_ERROR_STOP=1", "-c", query],
                        stdout=subprocess.PIPE).stdout.decode().strip()

    def require_quiescent(self):
        running = self.run(["ps", "--status", "running", "--services"], stdout=subprocess.PIPE)
        writers = {"backend", "migrate", "ai-service", "ai-service-visual"}
        if writers.intersection(running.stdout.decode().splitlines()):
            raise ValueError("Stop all backend, migration and AI service writers before proceeding.")
        if not {"postgres", "qdrant"}.issubset(running.stdout.decode().splitlines()):
            raise ValueError("Start PostgreSQL and Qdrant before proceeding.")

    def uploads(self, *args, **streams):
        return self.run(["run", "--no-deps", "--rm", "-T", "--entrypoint", args[0],
                         "backend", *args[1:]], **streams)


def digest(path):
    with path.open("rb") as data:
        return hashlib.file_digest(data, "sha256").hexdigest()


def backup(stack, directory):
    stack.require_quiescent()
    directory.mkdir(mode=0o700)
    with (directory / "postgres.dump").open("xb") as output:
        stack.run(["exec", "-T", "postgres", "pg_dump", "-U", "postgres", "-d", "ekip",
                   "--format=custom", "--no-owner", "--no-privileges"], stdout=output)
    with (directory / "uploads.tar").open("xb") as output:
        stack.uploads("tar", "-C", "/app/uploads", "-cf", "-", ".", stdout=output)
    counts = {}
    for collection in stack.collections():
        counts[collection] = int(stack.qdrant("count", collection, stdout=subprocess.PIPE).stdout)
        with (directory / f"qdrant-{collection}.snapshot").open("xb") as output:
            stack.qdrant("backup", collection, stdout=output)
    manifest = {
        "format": 1, "collections": counts,
        "sha256": {path.name: digest(path) for path in sorted(directory.iterdir())},
    }
    (directory / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


def validate_archive(path):
    with tarfile.open(path, "r:") as archive:
        for entry in archive:
            name = PurePosixPath(entry.name)
            if (name.is_absolute() or ".." in name.parts or "\\" in entry.name
                    or not (entry.isdir() or entry.isfile())):
                raise ValueError("Upload archive contains an unsafe entry.")


def restore(stack, directory):
    stack.require_quiescent()
    manifest = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
    collections = manifest["collections"]
    if manifest["format"] != 1 or any(not re.fullmatch(r"[A-Za-z0-9_-]+", name) for name in collections):
        raise ValueError("Invalid backup manifest.")
    files = {"postgres.dump", "uploads.tar"} | {f"qdrant-{name}.snapshot" for name in collections}
    if set(manifest["sha256"]) != files:
        raise ValueError("Backup manifest file list does not match its collections.")
    for name in files:
        if digest(directory / name) != manifest["sha256"][name]:
            raise ValueError(f"Checksum mismatch for {name}.")
    validate_archive(directory / "uploads.tar")

    stack.require_quiescent()
    if stack.collections() or stack.sql("SELECT count(*) FROM pg_tables WHERE schemaname = 'public'") != "0":
        raise ValueError("Restore requires an empty PostgreSQL database and empty Qdrant storage.")
    if stack.uploads("find", "/app/uploads", "-mindepth", "1", "-print", "-quit",
                     stdout=subprocess.PIPE).stdout.strip():
        raise ValueError("Restore requires an empty upload volume.")

    with (directory / "postgres.dump").open("rb") as data:
        stack.run(["exec", "-T", "postgres", "pg_restore", "--single-transaction", "--exit-on-error",
                   "-U", "postgres", "-d", "ekip", "--no-owner", "--no-privileges"], stdin=data)
    with (directory / "uploads.tar").open("rb") as data:
        stack.uploads("tar", "-C", "/app/uploads", "-xf", "-", stdin=data)
    for collection, count in collections.items():
        with (directory / f"qdrant-{collection}.snapshot").open("rb") as data:
            stack.qdrant("restore", collection, stdin=data)
        restored = int(stack.qdrant("count", collection, stdout=subprocess.PIPE).stdout)
        if restored != count:
            raise ValueError(f"Point count mismatch after restoring {collection}: {restored} != {count}.")
    print("Restored PostgreSQL, uploads and Qdrant. Collection counts match.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["backup", "restore"])
    parser.add_argument("directory", type=Path)
    parser.add_argument("--project", required=True, help="Explicit Compose project name")
    args = parser.parse_args()
    operations = {"backup": backup, "restore": restore}
    operations[args.action](Deployment(args.project), args.directory.resolve())


if __name__ == "__main__":
    main()
