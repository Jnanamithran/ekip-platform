CREATE TABLE "DocumentIndexOperation" (
    "org_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "document_id" TEXT NOT NULL,
    "revision" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "storage_keys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "available_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DocumentIndexOperation_pkey" PRIMARY KEY ("org_id", "workspace_id", "document_id")
);

CREATE INDEX "DocumentIndexOperation_available_at_idx" ON "DocumentIndexOperation"("available_at");
