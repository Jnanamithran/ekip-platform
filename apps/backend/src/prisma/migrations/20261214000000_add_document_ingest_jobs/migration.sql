CREATE TABLE "DocumentIngestJob" (
    "document_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Queued',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "available_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lease_id" TEXT,
    "lease_expires_at" TIMESTAMP(3),
    "previous_status" TEXT,
    "previous_progress" INTEGER,
    CONSTRAINT "DocumentIngestJob_pkey" PRIMARY KEY ("document_id"),
    CONSTRAINT "DocumentIngestJob_document_id_fkey" FOREIGN KEY ("document_id")
      REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "DocumentIngestJob_status_available_at_idx" ON "DocumentIngestJob"("status", "available_at");
CREATE INDEX "DocumentIngestJob_status_lease_expires_at_idx" ON "DocumentIngestJob"("status", "lease_expires_at");
