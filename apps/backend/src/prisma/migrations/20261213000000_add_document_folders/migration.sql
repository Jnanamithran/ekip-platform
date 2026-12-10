BEGIN;

CREATE TABLE "DocumentFolder" (
    "id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "department_id" TEXT NOT NULL,
    "parent_folder_id" TEXT,
    "name" TEXT NOT NULL,
    "relative_path" TEXT NOT NULL,
    "permissions_inherited" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DocumentFolder_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "DocumentFolder_relative_path_check"
        CHECK (length(btrim("relative_path")) > 0),
    CONSTRAINT "DocumentFolder_workspace_id_fkey"
        FOREIGN KEY ("workspace_id") REFERENCES "Workspace"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "DocumentFolder_department_id_fkey"
        FOREIGN KEY ("department_id") REFERENCES "Department"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "DocumentFolder_parent_folder_id_fkey"
        FOREIGN KEY ("parent_folder_id") REFERENCES "DocumentFolder"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "DocumentFolder_department_id_relative_path_key"
    ON "DocumentFolder"("department_id", "relative_path");
CREATE INDEX "DocumentFolder_workspace_id_idx" ON "DocumentFolder"("workspace_id");
CREATE INDEX "DocumentFolder_parent_folder_id_idx" ON "DocumentFolder"("parent_folder_id");

CREATE TABLE "DocumentFolderRoleAccess" (
    "folder_id" TEXT NOT NULL,
    "role_id" TEXT NOT NULL,
    CONSTRAINT "DocumentFolderRoleAccess_pkey" PRIMARY KEY ("folder_id", "role_id"),
    CONSTRAINT "DocumentFolderRoleAccess_folder_id_fkey"
        FOREIGN KEY ("folder_id") REFERENCES "DocumentFolder"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "DocumentFolderRoleAccess_role_id_fkey"
        FOREIGN KEY ("role_id") REFERENCES "OrganizationRole"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "DocumentFolderRoleAccess_role_id_idx" ON "DocumentFolderRoleAccess"("role_id");

ALTER TABLE "Document"
    ADD COLUMN "folder_id" TEXT,
    ADD COLUMN "inherits_folder_permissions" BOOLEAN NOT NULL DEFAULT true,
    ADD CONSTRAINT "Document_folder_id_fkey"
        FOREIGN KEY ("folder_id") REFERENCES "DocumentFolder"("id")
        ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Document_folder_id_idx" ON "Document"("folder_id");

COMMIT;
