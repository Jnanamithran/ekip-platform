"""Live test. Set EKIP_SCHEMA_TEST_DSN to an empty PostgreSQL database and install psycopg."""

import json
import os

import pytest

from data_sources import introspect_schema


SAMPLE_SCHEMA = """
CREATE SCHEMA catalog;
CREATE SCHEMA sales;
CREATE ROLE ekip_schema_reader;
CREATE TYPE catalog.product_status AS ENUM ('active', 'retired');
CREATE DOMAIN catalog.product_code AS varchar(12);

CREATE TABLE catalog.product (
    account_id integer NOT NULL,
    id bigint NOT NULL,
    PRIMARY KEY (account_id, id)
);
CREATE TABLE sales.product (
    sku catalog.product_code NOT NULL,
    tenant_id integer,
    product_id bigint,
    price numeric(9,2),
    tags text[],
    status catalog.product_status,
    CONSTRAINT product_fk FOREIGN KEY (product_id, tenant_id)
        REFERENCES catalog.product (id, account_id)
);
CREATE TABLE sales.product_log (
    tenant_id integer,
    product_id bigint,
    note varchar(80),
    CONSTRAINT product_fk FOREIGN KEY (tenant_id, product_id)
        REFERENCES catalog.product (account_id, id)
);
ALTER TABLE sales.product_log ENABLE ROW LEVEL SECURITY;
CREATE TABLE sales.partial_grant (
    tenant_id integer,
    product_id bigint,
    FOREIGN KEY (tenant_id, product_id) REFERENCES catalog.product (account_id, id)
);
CREATE TABLE sales.private_table (id integer);
CREATE VIEW sales.product_view AS SELECT sku FROM sales.product;
CREATE TEMP TABLE temporary_table (id integer);

GRANT USAGE ON SCHEMA catalog, sales TO ekip_schema_reader;
GRANT SELECT ON catalog.product, sales.product, sales.product_log, sales.product_view
    TO ekip_schema_reader;
GRANT SELECT (tenant_id) ON sales.partial_grant TO ekip_schema_reader;
SET LOCAL ROLE ekip_schema_reader;
"""


def test_introspect_sample_postgres_schema():
    dsn = os.getenv("EKIP_SCHEMA_TEST_DSN")
    if not dsn:
        pytest.skip("Set EKIP_SCHEMA_TEST_DSN to run the PostgreSQL integration test")
    import psycopg

    with psycopg.connect(dsn) as connection:
        try:
            assert introspect_schema(connection)["tables"] == []
            connection.execute(SAMPLE_SCHEMA)
            schema = introspect_schema(connection)
        finally:
            connection.rollback()

    assert json.loads(json.dumps(schema)) == schema
    assert schema == {
        "connection": {"is_superuser": False, "bypass_rls": False},
        "tables": [
            {
                "schema": "catalog",
                "name": "product",
                "relation_type": "table",
                "row_security": False,
                "columns": [
                    {"name": "account_id", "data_type": "integer", "nullable": False},
                    {"name": "id", "data_type": "bigint", "nullable": False},
                ],
                "foreign_keys": [],
            },
            {
                "schema": "sales",
                "name": "partial_grant",
                "relation_type": "table",
                "row_security": False,
                "columns": [{"name": "tenant_id", "data_type": "integer", "nullable": True}],
                "foreign_keys": [],
            },
            {
                "schema": "sales",
                "name": "product",
                "relation_type": "table",
                "row_security": False,
                "columns": [
                    {"name": "sku", "data_type": "catalog.product_code", "nullable": False},
                    {"name": "tenant_id", "data_type": "integer", "nullable": True},
                    {"name": "product_id", "data_type": "bigint", "nullable": True},
                    {"name": "price", "data_type": "numeric(9,2)", "nullable": True},
                    {"name": "tags", "data_type": "text[]", "nullable": True},
                    {"name": "status", "data_type": "catalog.product_status", "nullable": True},
                ],
                "foreign_keys": [
                    {
                        "name": "product_fk",
                        "columns": ["product_id", "tenant_id"],
                        "referenced_schema": "catalog",
                        "referenced_table": "product",
                        "referenced_columns": ["id", "account_id"],
                    }
                ],
            },
            {
                "schema": "sales",
                "name": "product_log",
                "relation_type": "table",
                "row_security": True,
                "columns": [
                    {"name": "tenant_id", "data_type": "integer", "nullable": True},
                    {"name": "product_id", "data_type": "bigint", "nullable": True},
                    {"name": "note", "data_type": "character varying(80)", "nullable": True},
                ],
                "foreign_keys": [
                    {
                        "name": "product_fk",
                        "columns": ["tenant_id", "product_id"],
                        "referenced_schema": "catalog",
                        "referenced_table": "product",
                        "referenced_columns": ["account_id", "id"],
                    }
                ],
            },
            {
                "schema": "sales",
                "name": "product_view",
                "relation_type": "view",
                "row_security": False,
                "columns": [{"name": "sku", "data_type": "catalog.product_code", "nullable": True}],
                "foreign_keys": [],
            },
        ]
    }
