# Scheduled source connectors

EKIP can ingest files from a mounted folder or a public GitHub repository.
A source is owned by the workspace administrator who configures it.
Synchronization checks that the owner is active and still has publishing and
deletion permissions in that workspace. EKIP uses the selected department and
role grants when publishing files.

## Mounted folder

Set `EKIP_CONNECTOR_ROOT` to a directory on the backend host, or mount it into
the backend container. Create a subdirectory named after the workspace ID
inside it. A connector may watch the workspace directory itself or a relative
directory inside it. Mount a network share into that directory to watch it.
The adapter skips symlinks and hidden entries.

## Public GitHub repository

Supply `owner/repository` and an optional branch or tag. The adapter uses the
Git tree snapshot to detect changes and reads file data by blob revision.
It uses unauthenticated public reads. Incomplete trees and unsupported file
sizes leave the existing index in place. Online sources are disabled when
`EKIP_OFFLINE=1`. [GitHub Git trees](https://docs.github.com/en/rest/git/trees#get-a-tree) |
[GitHub Git blobs](https://docs.github.com/en/rest/git/blobs#get-a-blob)

## Scheduled Google Drive

Connect Google Drive, open the folder to watch on the Integrations page,
choose the destination department, and schedule it. The sync uses the
connecting account's encrypted read-only credentials. It walks the full
folder tree, compares stable file IDs and Drive revisions, and retires files
that leave a complete snapshot. A failure to list a folder leaves the
previous index in place. The Integrations page lists each source's status,
tracked files, last successful scan and next scheduled scan. This branch
uses configured EKIP roles for scheduled copies. ACL mirroring is tracked
separately. [Drive file discovery](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/list)

## Register and monitor

Use a workspace admin JWT for the connector API. Source creation also
requires document upload and delete permissions.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | /connectors | Register a source |
| GET | /connectors | Read source health and last successful scan |
| PATCH | /connectors/{id} | Set the enabled boolean |

Send a JSON object with `kind` (folder or github), `name`, `department_id`,
`role_ids`, and `directory` (relative mount path) or `repository` and optional
`ref`. The optional `interval_secs` is between 60 and 3600 and defaults to 300.

Each complete scan can reconcile up to 1,000 PDF, DOCX, XLSX, CSV or TXT
files. Changed files go through the normal document ingestion queue.
Removed source files are retired through EKIP`s document deletion and
index cleanup flow. Disabling a source pauses sync and retains its last
published documents. The last successful scan records when the connector
queued changes. Check Documents for actual indexing status.
