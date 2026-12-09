BEGIN;
CREATE SCHEMA IF NOT EXISTS ekip_sql_fixture;

CREATE TABLE IF NOT EXISTS ekip_sql_fixture.orders (
    id INTEGER PRIMARY KEY,
    org_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    region TEXT NOT NULL,
    status TEXT NOT NULL,
    amount INTEGER NOT NULL CHECK (amount >= 0),
    ordered_on DATE NOT NULL
);
INSERT INTO ekip_sql_fixture.orders (id, org_id, workspace_id, region, status, amount, ordered_on)
VALUES
    (1, 'org-sample', 'workspace-sample', 'North', 'complete', 10, '2026-01-02'),
    (2, 'org-sample', 'workspace-sample', 'North', 'pending', 20, '2026-01-03'),
    (3, 'org-sample', 'workspace-sample', 'South', 'complete', 30, '2026-01-10'),
    (4, 'org-sample', 'workspace-sample', 'South', 'cancelled', 40, '2026-02-01'),
    (5, 'org-sample', 'workspace-sample', 'East', 'complete', 50, '2026-02-04'),
    (6, 'org-sample', 'workspace-sample', 'East', 'pending', 60, '2026-02-08'),
    (7, 'org-sample', 'workspace-sample', 'North', 'complete', 70, '2026-03-01'),
    (8, 'org-sample', 'other-workspace', 'North', 'complete', 999, '2026-03-01'),
    (9, 'other-org', 'workspace-sample', 'North', 'complete', 999, '2026-03-01')
ON CONFLICT (id) DO UPDATE SET
    org_id = excluded.org_id,
    workspace_id = excluded.workspace_id,
    region = excluded.region,
    status = excluded.status,
    amount = excluded.amount,
    ordered_on = excluded.ordered_on;
COMMIT;
