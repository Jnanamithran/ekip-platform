CREATE TABLE "SavedPrompt" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "is_team" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SavedPrompt_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SavedPrompt_org_id_workspace_id_is_team_name_idx"
ON "SavedPrompt"("org_id", "workspace_id", "is_team", "name");

CREATE INDEX "SavedPrompt_user_id_updated_at_idx"
ON "SavedPrompt"("user_id", "updated_at");
