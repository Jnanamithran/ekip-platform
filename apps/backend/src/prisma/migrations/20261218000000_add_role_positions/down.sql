BEGIN;

ALTER TABLE "OrganizationRole"
    DROP CONSTRAINT "OrganizationRole_org_id_position_key",
    DROP CONSTRAINT "OrganizationRole_position_check",
    DROP COLUMN "position";

COMMIT;
