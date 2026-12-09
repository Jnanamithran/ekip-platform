"""Schema discovery for PostgreSQL data sources."""

import json
from contextlib import closing
from pathlib import Path


_SCHEMA_QUERY = Path(__file__).with_name("postgres_schema.sql").read_text(encoding="utf-8")


def introspect_schema(connection) -> dict:
    """Return JSON-ready schema metadata from an open PostgreSQL DB-API connection.

    Use a connection with the default tuple cursor. The caller manages the
    connection and its transaction.
    """
    with closing(connection.cursor()) as cursor:
        cursor.execute(_SCHEMA_QUERY)
        return json.loads(cursor.fetchone()[0])
