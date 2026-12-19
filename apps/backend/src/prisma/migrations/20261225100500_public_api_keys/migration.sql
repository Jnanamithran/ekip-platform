CREATE TABLE "PublicApiKey" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "workspace_id" TEXT NOT NULL,
    "role_id" TEXT NOT NULL,
    "is_owner" BOOLEAN NOT NULL,
    "digest" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),
    CONSTRAINT "PublicApiKey_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PublicApiKey_user_id_fkey" FOREIGN KEY ("user_id")
      REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "PublicApiKey_digest_key" ON "PublicApiKey"("digest");
CREATE INDEX "PublicApiKey_user_id_org_id_workspace_id_idx" ON "PublicApiKey"("user_id", "org_id", "workspace_id");
