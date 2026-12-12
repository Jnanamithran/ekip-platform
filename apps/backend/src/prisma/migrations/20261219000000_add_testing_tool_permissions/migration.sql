-- Grant each testing permission to roles that previously had access to its tool or mode.
WITH feature_grants(permission, requirements) AS (
    VALUES
        ('playground:run', ARRAY['documents:search', 'roles:manage']),
        ('permissions:simulate_roles', ARRAY['documents:search', 'roles:manage']),
        ('permissions:simulate_users', ARRAY['documents:search', 'users:manage'])
),
missing_grants AS (
    SELECT role."id", array_agg(feature.permission ORDER BY feature.permission) AS permissions
    FROM "OrganizationRole" AS role
    CROSS JOIN feature_grants AS feature
    WHERE (role."is_owner" OR role."permissions" @> feature.requirements)
      AND NOT (feature.permission = ANY(role."permissions"))
    GROUP BY role."id"
)
UPDATE "OrganizationRole" AS role
SET "permissions" = role."permissions" || missing_grants.permissions
FROM missing_grants
WHERE role."id" = missing_grants."id";
