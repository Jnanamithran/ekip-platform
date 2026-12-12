BEGIN;

ALTER TABLE "OrganizationRole" ADD COLUMN "position" INTEGER;

WITH ranked AS (
    SELECT "id", ROW_NUMBER() OVER (
        PARTITION BY "org_id"
        ORDER BY CASE
            WHEN "is_owner" THEN 4
            WHEN LOWER("name") IN ('everyone', '@everyone', 'default') THEN 0
            WHEN LOWER("name") IN ('admin', 'administrator') OR "name" LIKE 'Legacy Admin - %' THEN 3
            WHEN 'roles:manage' = ANY("permissions") THEN 2
            ELSE 1
        END, "created_at" DESC, "id"
    ) - 1 AS position
    FROM "OrganizationRole"
)
UPDATE "OrganizationRole" AS role
SET "position" = ranked.position
FROM ranked
WHERE role."id" = ranked."id";

ALTER TABLE "OrganizationRole"
    ALTER COLUMN "position" SET NOT NULL,
    ADD CONSTRAINT "OrganizationRole_position_check" CHECK ("position" >= 0),
    ADD CONSTRAINT "OrganizationRole_org_id_position_key"
        UNIQUE ("org_id", "position") DEFERRABLE INITIALLY DEFERRED;

COMMIT;
