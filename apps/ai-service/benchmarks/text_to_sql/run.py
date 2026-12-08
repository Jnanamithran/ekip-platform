"""Measure local Ollama text-to-SQL generation against disposable PostgreSQL fixtures."""

import argparse
import csv
import json
import re
import statistics
import sys
import time
from collections import Counter
from contextlib import contextmanager
from decimal import Decimal
from math import ceil
from pathlib import Path
from subprocess import check_output
from urllib.request import Request, urlopen
from uuid import uuid4

import psycopg
from psycopg import sql

SERVICE_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(SERVICE_ROOT))
from data_sources import introspect_schema  # noqa: E402
from generation.schema_prompt import build_schema_prompt  # noqa: E402

HERE = Path(__file__).resolve().parent
OPTIONS = {"temperature": 0, "seed": 42, "num_ctx": 2048, "num_predict": 512, "num_gpu": 99}
INSTRUCTIONS = (
    "Translate the user's question into one PostgreSQL SELECT query. "
    "Return only SQL, without an explanation or markdown. "
    "Use the table and column names in the schema. "
    "Return only the requested columns in the requested order."
)


def api(host, path, payload=None):
    body = None if payload is None else json.dumps(payload).encode()
    request = Request(f"{host.rstrip('/')}/api/{path}", body, {"Content-Type": "application/json"})
    with urlopen(request, timeout=180) as response:
        return json.load(response)


def chat(host, model, schema_prompt, question, keep_alive="10m"):
    return api(host, "chat", {
        "model": model,
        "messages": [
            {"role": "system", "content": f"{INSTRUCTIONS}\n\n{schema_prompt}"},
            {"role": "user", "content": question},
        ],
        "stream": False,
        "keep_alive": keep_alive,
        "options": OPTIONS,
    })


@contextmanager
def fixtures(database):
    # Create both fixtures in one transaction so setup failures leave no partial schemas.
    schemas = [f"sql_benchmark_{uuid4().hex}_{i}" for i in range(2)]
    setup = (HERE / "fixtures.sql").read_text(encoding="utf-8")
    variant = (HERE / "variant.sql").read_text(encoding="utf-8")
    with database.transaction():
        for index, schema in enumerate(schemas):
            identifier = sql.Identifier(schema)
            database.execute(sql.SQL("CREATE SCHEMA {}").format(identifier))
            database.execute(sql.SQL("SET LOCAL search_path TO {}").format(identifier))
            database.execute(setup)
            if index == 1:
                database.execute(variant)
        # Authenticate scoring queries separately from the role that owns the data.
        role_name, password = f"sql_benchmark_{uuid4().hex}", uuid4().hex
        role = sql.Identifier(role_name)
        database.execute(
            sql.SQL("CREATE ROLE {} LOGIN PASSWORD {}").format(role, sql.Literal(password))
        )
        for schema in schemas:
            identifier = sql.Identifier(schema)
            database.execute(sql.SQL("GRANT USAGE ON SCHEMA {} TO {}").format(identifier, role))
            database.execute(
                sql.SQL("GRANT SELECT ON ALL TABLES IN SCHEMA {} TO {}").format(identifier, role)
            )
    try:
        with psycopg.connect(
            database.info.dsn, user=role_name, password=password, autocommit=True
        ) as scoring_database:
            yield schemas, scoring_database
    finally:
        with database.transaction():
            for schema in schemas:
                database.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(schema)))
            database.execute(sql.SQL("DROP ROLE {}").format(role))


def schema_prompt(database, schema):
    tables = [table for table in introspect_schema(database)["tables"] if table["schema"] == schema]
    # Both fixtures use the same DDL. search_path selects one fixture per execution.
    for table in tables:
        del table["schema"]
        for foreign_key in table["foreign_keys"]:
            del foreign_key["referenced_schema"]
    return build_schema_prompt({"tables": tables})


def result_signature(rows, ordered):
    def cell(value):
        if type(value) in (int, float, Decimal):
            return ("number", Decimal(str(value)))
        return (type(value).__name__, str(value))

    values = [tuple(cell(value) for value in row) for row in rows]
    return values if ordered else Counter(values)


def query_result(database, schema, query, ordered):
    # prepare=True uses PostgreSQL's single-statement protocol.
    with database.transaction():
        database.execute("SET TRANSACTION READ ONLY")
        database.execute("SET LOCAL statement_timeout = '2s'")
        database.execute(sql.SQL("SET LOCAL search_path TO {}").format(sql.Identifier(schema)))
        cursor = database.execute(query, prepare=True)
        return len(cursor.description), result_signature(cursor.fetchall(), ordered)


def examples(database, schemas):
    with (HERE / "questions.tsv").open(encoding="utf-8", newline="") as source:
        questions = list(csv.DictReader(source, delimiter="\t"))
    if len(questions) != 30 or len({item["id"] for item in questions}) != 30:
        raise ValueError("Expected 30 questions with distinct IDs")
    for item in questions:
        item["ordered"] = item["ordered"] == "yes"
        item["expected"] = [
            query_result(database, schema, item["reference_sql"], item["ordered"])
            for schema in schemas
        ]
        if not any(rows for _, rows in item["expected"]):
            raise ValueError(f"Empty reference output in both fixtures for question {item['id']}")
    return questions


def assess(database, schemas, item, response):
    output = response["message"]["content"].strip()
    fence = re.fullmatch(r"```(?:sql|postgresql)?\s+(.*?)\s*```", output, re.IGNORECASE | re.DOTALL)
    query = fence[1].strip() if fence else output
    if response["done_reason"] != "stop" or not re.match(
        r"(?:SELECT|WITH)\b", query, re.IGNORECASE
    ):
        return "invalid output", []

    outcomes = []
    for schema, expected in zip(schemas, item["expected"], strict=True):
        try:
            actual = query_result(database, schema, query, item["ordered"])
            outcomes.append("match" if actual == expected else "wrong result")
        except psycopg.Error as error:
            outcomes.append(f"SQL error ({error.sqlstate}) {error.diag.message_primary}")
    if all(outcome == "match" for outcome in outcomes):
        return "correct", outcomes
    if any(outcome.startswith("SQL error") for outcome in outcomes):
        return "SQL error", outcomes
    return "wrong result", outcomes


def gpu_snapshot():
    lines = check_output([
        "nvidia-smi", "--query-gpu=name,memory.total,memory.used",
        "--format=csv,noheader,nounits",
    ], text=True)
    return [
        {"name": name, "total_mib": int(total), "used_mib": int(used)}
        for name, total, used in csv.reader(lines.splitlines(), skipinitialspace=True)
    ]


def placement(host, model):
    running, = api(host, "ps")["models"]
    if running["name"] != model or running["size_vram"] != running["size"]:
        raise RuntimeError(f"Expected only {model}, fully offloaded to GPU, got {running}")
    if running["context_length"] != OPTIONS["num_ctx"]:
        raise RuntimeError(f"Unexpected context length for {model}: {running['context_length']}")
    return running


def run_model(host, model, prompt, questions, database, schemas):
    # Unload the target first so the warm-up includes a fresh model load.
    api(host, "generate", {"model": model, "keep_alive": 0})
    baseline = gpu_snapshot()
    try:
        warmup = chat(host, model, prompt, "Return the SQL query that selects the constant 1.")
        running = placement(host, model)
        records = []
        for item in questions:
            start = time.perf_counter()
            response = chat(host, model, prompt, item["question"])
            elapsed = time.perf_counter() - start
            status, outcomes = assess(database, schemas, item, response)
            records.append({
                "id": item["id"], "category": item["category"], "status": status,
                "fixture_outcomes": outcomes, "output": response["message"]["content"],
                "wall_seconds": round(elapsed, 6), "done_reason": response["done_reason"],
                "load_duration_ns": response.get("load_duration", 0),
                "prompt_tokens": response.get("prompt_eval_count", 0),
                "output_tokens": response.get("eval_count", 0),
                "output_duration_ns": response.get("eval_duration", 0),
            })
            print(f"{model} {item['id']} {status} ({elapsed:.2f}s)", flush=True)
        placement(host, model)
        return {
            "model": model, "ollama_version": api(host, "version")["version"],
            "postgresql_version": database.info.server_version, "options": OPTIONS,
            "digest": running["digest"], "quantization": running["details"]["quantization_level"],
            "model_vram_bytes": running["size_vram"], "gpu_before_warmup": baseline,
            "gpu_after_last_question": gpu_snapshot(),
            "warmup_load_duration_ns": warmup["load_duration"],
            "summary": summarize(records), "questions": records,
        }
    finally:
        api(host, "generate", {"model": model, "keep_alive": 0})


def summarize(records):
    latency = sorted(record["wall_seconds"] for record in records)
    return {
        "correct": sum(record["status"] == "correct" for record in records),
        "total": len(records),
        "median_seconds": round(statistics.median(latency), 3),
        "p95_seconds": round(latency[ceil(len(latency) * 0.95) - 1], 3),
        "output_tokens_per_second": round(
            sum(record["output_tokens"] for record in records)
            / (sum(record["output_duration_ns"] for record in records) / 1e9), 2
        ),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ollama", default="http://127.0.0.1:11434")
    parser.add_argument("--output", type=Path, default=Path("results"))
    parser.add_argument("--check-fixtures", action="store_true")
    parser.add_argument("models", nargs="*")
    args = parser.parse_args()
    if not args.models and not args.check_fixtures:
        parser.error("provide one or more model tags, or use --check-fixtures")

    # Use libpq's PG* environment variables to select a disposable local database.
    with psycopg.connect(autocommit=True) as database, fixtures(database) as (schemas, scoring):
        questions = examples(scoring, schemas)
        prompt = schema_prompt(scoring, schemas[0])
        if args.check_fixtures:
            different = sum(first != second for first, second in (q["expected"] for q in questions))
            print(f"Validated {len(questions)} references on two fixtures; {different} differ.")
            return
        args.output.mkdir(parents=True, exist_ok=True)
        for model in args.models:
            report = run_model(args.ollama, model, prompt, questions, scoring, schemas)
            filename = re.sub(r"[^\w.-]", "-", model) + ".json"
            (args.output / filename).write_text(
                json.dumps(report, indent=2) + "\n", encoding="utf-8"
            )
            print(json.dumps(report["summary"]), flush=True)


if __name__ == "__main__":
    main()
