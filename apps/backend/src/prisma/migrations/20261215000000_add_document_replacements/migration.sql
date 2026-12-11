ALTER TABLE "Document" ADD COLUMN "content_sha256" TEXT;
ALTER TABLE "DocumentIngestJob"
    ADD COLUMN "replacement_storage_key" TEXT,
    ADD COLUMN "replacement_sha256" TEXT;

CREATE INDEX "Document_department_id_folder_id_uploaded_by_filename_idx"
    ON "Document"("department_id", "folder_id", "uploaded_by", "filename");

CREATE TABLE "DocumentIndexCleanup" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "document_id" TEXT NOT NULL REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "org_id" TEXT NOT NULL,
    "index_version" TEXT,
    "storage_key" TEXT,
    "available_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "DocumentIndexCleanup_available_at_idx" ON "DocumentIndexCleanup"("available_at");
CREATE INDEX "DocumentIndexCleanup_document_id_idx" ON "DocumentIndexCleanup"("document_id");
