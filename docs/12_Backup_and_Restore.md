# Compose backups and restore

This procedure targets EKIP's single-node Compose deployment. Keep the same
application and PostgreSQL major versions and a compatible Qdrant minor version.
Back up the environment secrets separately. Restore the token encryption key when
retaining connector credentials. Keep the backup directory private and encrypted.

1. Stop the backend, migration service and both AI services during the maintenance
   window. Ensure any external index writers are also paused. Keep PostgreSQL
   and Qdrant running.
2. From the repository root run
   python ops/backup_restore.py backup /secure/ekip-backup --project ekip.
   Use a new directory. A completed backup has a manifest, a PostgreSQL dump,
   a retained-upload archive including rendered pages, and each Qdrant collection
   snapshot. Collection aliases are outside the snapshot.
3. Start only PostgreSQL and Qdrant in a clean Compose project.
   Use separate volumes and ports. Do not start the migration service first.
4. Run python ops/backup_restore.py restore /secure/ekip-backup --project ekip-verify.
   The script checks checksums and requires empty database, Qdrant and upload
   storage. It verifies exact point counts after restore.
5. Start the application services on the restored target. Confirm an authorized
   user can open a retained document and retrieve its indexed evidence. Verify
   a user without its grant cannot see that document. Record the versions,
   exact counts, restore duration and workflow results.

The backend exposes /ops/metrics to callers with the configured service key.
It reports process totals for request status and latency plus ingestion and
index backlog counts. Structured completion logs omit question and document
contents. Request totals reset on restart. Scrape each backend replica separately.

See [Qdrant snapshot compatibility and recovery](https://qdrant.tech/documentation/snapshots/).
