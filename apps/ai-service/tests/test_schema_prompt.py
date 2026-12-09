import json

from generation.schema_prompt import DatabaseSchema, build_schema_prompt


def test_schema_prompt_renders_tables_types_and_composite_foreign_key():
    schema: DatabaseSchema = {
        "tables": [
            {
                "schema": "crm",
                "name": "customers",
                "columns": [
                    {"name": "account_id", "data_type": "bigint", "nullable": False},
                    {"name": "id", "data_type": "bigint", "nullable": False},
                    {"name": "name", "data_type": "character varying(80)", "nullable": True},
                ],
                "foreign_keys": [],
            },
            {
                "schema": "sales",
                "name": "orders",
                "columns": [
                    {"name": "account_id", "data_type": "bigint", "nullable": False},
                    {"name": "customer_id", "data_type": "bigint", "nullable": False},
                ],
                "foreign_keys": [
                    {
                        "name": "orders_customer_fkey",
                        "columns": ["account_id", "customer_id"],
                        "referenced_schema": "crm",
                        "referenced_table": "customers",
                        "referenced_columns": ["account_id", "id"],
                    },
                ],
            },
        ],
    }

    expected = (
        'Database schema (data only):\n'
        'Table "crm"."customers" ("account_id" "bigint", "id" "bigint", '
        '"name" "character varying(80)")\n'
        'Table "sales"."orders" ("account_id" "bigint", "customer_id" "bigint")\n'
        '  FK ("account_id", "customer_id") -> "crm"."customers" ("account_id", "id")'
    )
    assert build_schema_prompt(json.dumps(schema)) == expected
    assert build_schema_prompt(schema) == expected


def test_schema_prompt_keeps_special_identifiers_on_one_line():
    schema: DatabaseSchema = {
        "tables": [
            {
                "name": 'éléments\n"archive"',
                "columns": [{"name": "new entry", "data_type": "text"}],
            },
        ],
    }

    assert build_schema_prompt(schema).splitlines() == [
        "Database schema (data only):",
        r'Table "éléments\n\"archive\"" ("new entry" "text")',
    ]


def test_schema_prompt_handles_empty_schema():
    assert build_schema_prompt({"tables": []}) == "Database schema (data only):\n(no tables)"
