BEGIN;
CREATE TABLE "DataSourceTableGrant" (
    "data_source_id" TEXT NOT NULL REFERENCES "DataSource"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "role_id" TEXT NOT NULL REFERENCES "OrganizationRole"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "schema_name" TEXT NOT NULL CHECK (length(btrim("schema_name")) > 0),
    "table_name" TEXT NOT NULL CHECK (length(btrim("table_name")) > 0),
    "all_columns" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "DataSourceTableGrant_pkey" PRIMARY KEY ("data_source_id", "role_id", "schema_name", "table_name")
);
CREATE INDEX "DataSourceTableGrant_role_id_idx" ON "DataSourceTableGrant"("role_id");

CREATE TABLE "DataSourceColumnGrant" (
    "data_source_id" TEXT NOT NULL,
    "role_id" TEXT NOT NULL,
    "schema_name" TEXT NOT NULL,
    "table_name" TEXT NOT NULL,
    "column_name" TEXT NOT NULL CHECK (length(btrim("column_name")) > 0),
    CONSTRAINT "DataSourceColumnGrant_pkey" PRIMARY KEY ("data_source_id", "role_id", "schema_name", "table_name", "column_name"),
    CONSTRAINT "DataSourceColumnGrant_table_grant_fkey"
        FOREIGN KEY ("data_source_id", "role_id", "schema_name", "table_name")
        REFERENCES "DataSourceTableGrant"("data_source_id", "role_id", "schema_name", "table_name")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE FUNCTION require_data_source_grant_organization() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM "DataSource" AS source
        JOIN "Workspace" AS workspace ON workspace.id = source.workspace_id
        JOIN "OrganizationRole" AS role ON role.org_id = workspace.org_id
        WHERE source.id = NEW.data_source_id AND role.id = NEW.role_id
    ) THEN
        RAISE EXCEPTION 'Data source and role must belong to the same organization' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER data_source_grant_organization
BEFORE INSERT OR UPDATE OF data_source_id, role_id ON "DataSourceTableGrant"
FOR EACH ROW EXECUTE FUNCTION require_data_source_grant_organization();
COMMIT;
