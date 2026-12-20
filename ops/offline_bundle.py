"""Build and install a portable EKIP image and model bundle with Docker Compose."""

import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]
PROFILES = {
    "cpu": ("qwen3.5:4b", "qwen2.5-coder:3b", False),
    "gpu6": ("qwen3.5:4b", "qwen2.5-coder:3b", False),
    "server": ("qwen3.5:9b", "qwen2.5-coder:7b", True),
}


def run(*args, **streams):
    return subprocess.run(list(args), check=True, **streams)


def checksum(path):
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def archive_volume(project, volume, path, direction):
    name = f"{project}_{volume}"
    if direction == "import":
        run("docker", "volume", "create", name, stdout=subprocess.DEVNULL)
        empty = run("docker", "run", "--rm", "--network", "none",
                    "-v", f"{name}:/cache", "ekip-offline/text:bundle",
                    "find", "/cache", "-mindepth", "1", "-print", "-quit", stdout=subprocess.PIPE)
        if empty.stdout.strip():
            raise ValueError(f"The {name} cache must be empty before import.")
        with path.open("rb") as source:
            run("docker", "run", "--rm", "-i", "--network", "none",
                "-v", f"{name}:/cache", "ekip-offline/text:bundle",
                "tar", "-C", "/cache", "-xf", "-", stdin=source)
    else:
        with path.open("xb") as target:
            run("docker", "run", "--rm", "--network", "none",
                "-v", f"{name}:/cache:ro", "ekip-offline/text:bundle",
                "tar", "-C", "/cache", "-cf", "-", ".", stdout=target)


def build(destination, project, profile):
    text_model, sql_model, vision = PROFILES[profile]
    destination.mkdir(mode=0o700)
    compose = ("docker", "compose", "--project-name", project,
               "-f", str(ROOT / "docker-compose.yml"), "-f", str(ROOT / "ops/offline/cache.yml"),
               "--profile", "ai")
    applications = ["backend", "migrate", "frontend", "ai-service"]
    images = [f"ekip-offline/{component}:bundle" for component in ["backend", "migrate", "frontend", "text"]]
    if vision:
        applications.append("ai-service-visual")
        images.append("ekip-offline/visual:bundle")
    run(*compose, "build", *applications)
    run(*compose, "pull", "postgres", "qdrant", "ollama")
    config = json.loads(run(*compose, "config", "--format", "json", stdout=subprocess.PIPE).stdout)
    images += [config["services"][name]["image"] for name in ("postgres", "qdrant", "ollama")]
    run(*compose, "up", "-d", "--no-deps", "ollama")
    for model in (text_model, sql_model, "llama3.2:3b"):
        run(*compose, "exec", "-T", "ollama", "ollama", "pull", model)
    run(*compose, "run", "--rm", "--no-deps", "-T", "ai-service", "python", "-c",
        "from embeddings.embedder import get_model,sparse_model; "
        "from reranking.reranker import _get_reranker; from chunking.tokens import encoding; "
        "from ingestion.parsers.pdf_parser import _get_ocr_reader; "
        "get_model(); sparse_model(); _get_reranker(); encoding(); _get_ocr_reader(gpu=False)")
    if vision:
        run(*compose, "run", "--rm", "--no-deps", "-T", "-e", "VISUAL_DEVICE=cpu",
            "ai-service-visual", "python", "-c",
            "from visual.colpali_embedder import get_colpali,unload_colpali; "
            "from visual.qwen_generator import get_qwen; get_colpali(); unload_colpali(); get_qwen()")
    run(*compose, "stop", "ollama")
    run("docker", "image", "save", "-o", str(destination / "images.tar"), *images)
    archive_volume(project, "hf-cache", destination / "models.tar", "export")
    archive_volume(project, "ollama_data", destination / "ollama.tar", "export")
    shutil.copyfile(ROOT / "docker-compose.yml", destination / "docker-compose.yml")
    for name in ("cache.yml", "isolated.yml", "gpu.yml", "server.yml"):
        shutil.copyfile(ROOT / "ops/offline" / name, destination / name)
    shutil.copyfile(Path(__file__), destination / "offline_bundle.py")
    shutil.copyfile(ROOT / "ops/verify_no_egress.py", destination / "verify_no_egress.py")
    shutil.copyfile(ROOT / "docs/13_Air_Gapped_Deployment.md", destination / "README.md")
    template = (ROOT / ".env.example").read_text(encoding="utf-8")
    template = template.replace("LLM_MODEL=qwen3.5:4b", "LLM_MODEL=" + text_model)
    template = template.replace("SQL_MODEL=qwen2.5-coder:7b", "SQL_MODEL=" + sql_model)
    (destination / ".env.example").write_text(template, encoding="utf-8")
    manifest = {"format": 1, "profile": profile, "sha256": {
        path.name: checksum(path) for path in destination.iterdir()
    }}
    (destination / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")


def install(source, project):
    manifest = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
    expected = {"images.tar", "models.tar", "ollama.tar", "docker-compose.yml",
                "cache.yml", "isolated.yml", "gpu.yml", "server.yml", ".env.example", "offline_bundle.py", "README.md"}
    files = set(manifest["sha256"])
    if manifest["format"] != 1 or manifest["profile"] not in PROFILES or files not in (
        expected, expected | {"verify_no_egress.py"}
    ):
        raise ValueError("Invalid bundle manifest.")
    for name, digest in manifest["sha256"].items():
        if checksum(source / name) != digest:
            raise ValueError(f"Checksum mismatch: {name}")
    run("docker", "image", "load", "-i", str(source / "images.tar"))
    archive_volume(project, "hf-cache", source / "models.tar", "import")
    archive_volume(project, "ollama_data", source / "ollama.tar", "import")
    profile = manifest["profile"]
    extra = " -f gpu.yml" if profile != "cpu" else ""
    if profile == "server":
        extra += " -f server.yml --profile visual"
    print("Set secrets in .env from .env.example, then from the bundle directory run:")
    print(f"docker compose -p {project} -f docker-compose.yml -f cache.yml -f isolated.yml"
          f" --profile ai{extra} up --no-build --pull never -d")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("build", "install"))
    parser.add_argument("directory", type=Path)
    parser.add_argument("--project", required=True)
    parser.add_argument("--profile", choices=tuple(PROFILES), default="cpu")
    args = parser.parse_args()
    if args.action == "build":
        build(args.directory.resolve(), args.project, args.profile)
    else:
        install(args.directory.resolve(), args.project)


if __name__ == "__main__":
    main()
