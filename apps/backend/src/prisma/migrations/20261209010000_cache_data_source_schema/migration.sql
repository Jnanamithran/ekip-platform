ALTER TABLE "DataSource"
ADD COLUMN "schema_cache" JSONB,
ADD COLUMN "schema_refreshed_at" TIMESTAMP(3);
