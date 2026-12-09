BEGIN;
CREATE INDEX "AuditLog_org_id_created_at_id_idx" ON "AuditLog"("org_id", "created_at", "id");
DROP INDEX "AuditLog_org_id_created_at_idx";
COMMIT;
