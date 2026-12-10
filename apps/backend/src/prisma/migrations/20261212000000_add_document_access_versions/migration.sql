ALTER TABLE "Document"
    ADD COLUMN "access_version" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "Document"
    ADD CONSTRAINT "Document_access_version_check"
        CHECK ("access_version" > 0);
