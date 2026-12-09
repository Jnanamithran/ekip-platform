import argparse
import json
import os
from contextlib import nullcontext
from pathlib import Path
from unittest.mock import patch

import psycopg

from data_sources import introspect_schema
from generation.sql_query import SqlDataSource, query_with_retry
from generation.tenant_sql import SqlTenantScope

FIXTURE_DIRECTORY = Path(__file__).resolve().parents[1] / "tests" / "fixtures"
TENANT = SqlTenantScope(org_id="org-sample", workspace_id="workspace-sample")


def score(dsn, cases, mock_model):
    with psycopg.connect(dsn, connect_timeout=5) as connection:
        schema = introspect_schema(connection)
    schema["tables"] = [table for table in schema["tables"] if table["schema"] == "ekip_sql_fixture"]
    if not schema["tables"]:
        raise RuntimeError("Load the NL-to-SQL fixture before scoring.")

    source = SqlDataSource.postgres(schema, dsn, default_schema="ekip_sql_fixture")
    passed = []
    for case in cases:
        model = (
            patch("generation.sql_query._generate_sql", return_value=case["reference_sql"])
            if mock_model else nullcontext()
        )
        try:
            with model:
                _, result = query_with_retry(case["question"], "fixture", source, TENANT)
            actual = [[row[column] for column in result.columns] for row in result.rows]
            success = actual == case["expected"]
            outcome = "PASS" if success else f"FAIL expected {case['expected']!r}, got {actual!r}"
        except Exception as error:
            success = False
            outcome = f"FAIL {type(error).__name__}"
        passed.append(success)
        print(outcome, case["question"])

    correct = sum(passed)
    print(f"Accuracy: {correct}/{len(cases)} ({correct / len(cases):.1%})")
    return correct == len(cases)


def main():
    parser = argparse.ArgumentParser(description="Score natural language queries against the seeded fixture.")
    parser.add_argument("--mock-model", action="store_true", help="Validate the fixture and query pipeline without Ollama.")
    args = parser.parse_args()
    dsn = os.getenv("EKIP_SQL_TEST_DSN")
    if not dsn:
        parser.error("Set EKIP_SQL_TEST_DSN to the seeded test database.")
    cases = json.loads((FIXTURE_DIRECTORY / "nl_to_sql_questions.json").read_text(encoding="utf-8"))
    return 0 if score(dsn, cases, args.mock_model) else 1


if __name__ == "__main__":
    raise SystemExit(main())
