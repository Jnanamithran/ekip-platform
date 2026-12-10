BEGIN;

ALTER TABLE "DataSource"
    ADD COLUMN "authorization_mode" TEXT NOT NULL DEFAULT 'UNCONFIGURED',
    ADD COLUMN "is_active" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "policy_version" INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN "connection_verified_at" TIMESTAMPTZ,
    ADD CONSTRAINT "DataSource_authorization_mode_check"
        CHECK ("authorization_mode" IN (
            'UNCONFIGURED',
            'DEDICATED_SOURCE',
            'MAPPED_ROW_POLICY',
            'NATIVE_RESTRICTED_SOURCE',
            'LEGACY_TENANT_COLUMNS'
        )),
    ADD CONSTRAINT "DataSource_policy_version_check"
        CHECK ("policy_version" > 0);

-- Preserve the exact old row filter for sources whose cached schema proves
-- that every discoverable table had both legacy columns. Other sources stay
-- disabled until an administrator configures them.
UPDATE "DataSource" AS source
SET "authorization_mode" = 'LEGACY_TENANT_COLUMNS',
    "is_active" = true
WHERE jsonb_typeof(source."schema_cache"->'tables') = 'array'
  AND CASE
      WHEN jsonb_typeof(source."schema_cache"->'tables') = 'array'
      THEN jsonb_array_length(source."schema_cache"->'tables') > 0
      ELSE false
  END
  AND NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(
          CASE
              WHEN jsonb_typeof(source."schema_cache"->'tables') = 'array'
              THEN source."schema_cache"->'tables'
              ELSE '[]'::jsonb
          END
      ) AS item(table_json)
      WHERE jsonb_typeof(item.table_json->'columns') IS DISTINCT FROM 'array'
         OR NOT (
             item.table_json->'columns' @> '[{"name":"org_id"},{"name":"workspace_id"}]'::jsonb
         )
  );

CREATE TABLE "DataSourceRowPolicy" (
    "data_source_id" TEXT NOT NULL
        REFERENCES "DataSource"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "schema_name" TEXT NOT NULL CHECK (length(btrim("schema_name")) > 0),
    "table_name" TEXT NOT NULL CHECK (length(btrim("table_name")) > 0),
    "column_name" TEXT NOT NULL CHECK (length(btrim("column_name")) > 0),
    "scope_type" TEXT NOT NULL
        CHECK ("scope_type" IN ('organization', 'workspace', 'department', 'role')),
    "scope_id" TEXT NOT NULL CHECK (length(btrim("scope_id")) > 0),
    "external_value" TEXT NOT NULL CHECK (length("external_value") > 0),
    CONSTRAINT "DataSourceRowPolicy_pkey"
        PRIMARY KEY ("data_source_id", "schema_name", "table_name", "column_name", "scope_type", "scope_id")
);

CREATE INDEX "DataSourceRowPolicy_source_table_idx"
    ON "DataSourceRowPolicy"("data_source_id", "schema_name", "table_name");

COMMIT;
