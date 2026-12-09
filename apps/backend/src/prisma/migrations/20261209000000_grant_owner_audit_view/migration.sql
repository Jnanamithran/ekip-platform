UPDATE "OrganizationRole"
SET "permissions" = array_append("permissions", 'audit:view')
WHERE "is_owner" = TRUE
  AND NOT ('audit:view' = ANY("permissions"));
