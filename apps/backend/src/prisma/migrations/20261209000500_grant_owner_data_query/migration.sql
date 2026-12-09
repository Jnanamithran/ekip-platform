UPDATE "OrganizationRole"
SET "permissions" = array_append("permissions", 'data:query')
WHERE "is_owner" = TRUE
  AND NOT ('data:query' = ANY("permissions"));
