-- Prevent duplicate scheduled Google Drive syncs for the same folder within a workspace.
CREATE UNIQUE INDEX IF NOT EXISTS "ConnectorSource_drive_folder_unique"
ON "ConnectorSource" ("org_id", "workspace_id", ("configuration"->>'folder_id'))
WHERE "kind" = 'drive';
