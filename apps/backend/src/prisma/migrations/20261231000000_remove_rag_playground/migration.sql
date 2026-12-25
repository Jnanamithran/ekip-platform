UPDATE "OrganizationRole"
SET "permissions" = array_remove("permissions", 'playground:run');

DROP TABLE "RetrievalTrace";
