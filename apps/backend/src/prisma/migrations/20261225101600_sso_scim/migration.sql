ALTER TABLE "User" ADD COLUMN "session_version" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "RefreshToken" ADD COLUMN "session_version" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "FederatedIdentity" (
  "user_id" TEXT NOT NULL,
  "connection" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  CONSTRAINT "FederatedIdentity_pkey" PRIMARY KEY ("user_id"),
  CONSTRAINT "FederatedIdentity_user_id_fkey" FOREIGN KEY ("user_id")
    REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "FederatedIdentity_connection_subject_key" ON "FederatedIdentity"("connection", "subject");

CREATE TABLE "SsoExchange" (
  "digest" TEXT NOT NULL,
  "connection" TEXT NOT NULL,
  "purpose" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SsoExchange_pkey" PRIMARY KEY ("digest")
);
CREATE INDEX "SsoExchange_expires_at_idx" ON "SsoExchange"("expires_at");
