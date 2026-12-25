# Scheduled source connectors

EKIP can ingest files from mounted folders, public GitHub repositories,
Google Drive, Jira Cloud, Confluence Cloud, Notion, Slack, SharePoint Online,
and Dropbox.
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
tracked files, last successful scan and next scheduled scan.
[Drive file discovery](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/list)

### Permissions on scheduled copies

A reader connects Drive and verifies their connected identity in
Integrations. EKIP obtains the opaque Google permission ID from that
credential. A scheduled file requires both the configured EKIP role and
department grants and a fresh, matching direct Google user grant. An owner
also needs the matching source identity. Group, domain, public and unmapped
grants do not confer EKIP access. An incomplete permission scan hides the
affected copy, and access expires if sync stops refreshing it. Disconnecting
the syncing account hides its scheduled copies.
[Google Drive permissions](https://developers.google.com/workspace/drive/api/reference/rest/v3/permissions/list) |
[Google Drive account information](https://developers.google.com/workspace/drive/api/reference/rest/v3/about)

Manual imports use the grants selected at import. Only scheduled Drive
copies are covered by the automatic mirror.

## Jira, Confluence, Notion, Slack, SharePoint, and Dropbox

Open **Admin Panel → Source Connectors → Catalog**, choose a provider, enter its source
and read credentials, and choose the destination department and EKIP roles.
Select a schedule and approve publication of the copies to those roles.
Creating a schedule requires workspace management, upload, and delete permissions.
Use **Configured** to review sync status, pause or resume a source, or replace its credentials as the source owner.
The **Google Drive** permissions in Role Management apply only to direct Drive
connection and import actions. The providers below are configured through the
workspace-level Source Connectors catalog; their copies are granted to the EKIP
roles selected for each source.

| Provider | Source and credentials | Indexed content |
| --- | --- | --- |
| Jira Cloud | Cloud ID, project key, Atlassian account email, and a scoped API token with issue read access. [Jira Cloud search and scopes](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/) | Issue summary, status, type, and description |
| Confluence Cloud | Cloud ID, numeric space ID, Atlassian account email, and a scoped API token with `read:page:confluence`. [Confluence pages and scopes](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/#api-spaces-id-pages-get) | Current pages in the selected space |
| Notion | Page ID and a read-only internal integration token. Share the root page with the integration. [Notion page content](https://developers.notion.com/reference/get-block-children) | Rich text blocks, tables, and nested pages within the root |
| Slack | Channel ID and a bot token with `channels:history` or `groups:history`. Add the bot to the channel. [Slack channel history](https://docs.slack.dev/reference/methods/conversations.history/) | A rolling window of 15, 100, or 500 channel messages. Use 15 for apps subject to Slack's one-request-per-minute limit. |
| SharePoint Online | Tenant ID, app ID and client secret, library drive ID, optional folder item ID, and the exact hostname returned by Graph for file downloads. Grant the app read access to the selected site or folder. [Microsoft selected permissions](https://learn.microsoft.com/en-us/graph/permissions-selected-overview) · [Graph downloads](https://learn.microsoft.com/en-us/graph/api/driveitem-get-content?view=graph-rest-1.0#response) | Supported files under one document-library folder, or the library root |
| Dropbox | Optional folder path, app key, app secret, and an offline refresh token with `files.metadata.read` and `files.content.read`. A blank path selects the app's root. [Dropbox OAuth and scopes](https://docs.dropboxapi.com/dropbox-api/docs/oauth) | Supported files in the folder tree |

Use a separate read-only credential for each schedule and grant it the
smallest source scope available. The backend encrypts credentials using the
existing `TOKEN_ENCRYPTION_KEY`. To use a scoped Atlassian token, supply the
Cloud ID associated with its Jira or Confluence tenant.
[Atlassian scoped token setup](https://support.atlassian.com/atlassian-account/docs/manage-api-tokens-for-your-atlassian-account/)

The six providers publish copies governed by EKIP department and role
grants. Source user permissions are not mirrored for these providers.
Schedule only content approved for that EKIP audience. A complete later
scan retires items the connector can no longer see. Pausing the source,
or a failure that prevents a complete scan, retains previously published
copies. Remove those copies in EKIP when urgent revocation is needed.

Jira and Confluence index page or issue text. Notion databases, Slack
thread replies, attachments, and provider-hosted media are outside these
scopes. SharePoint and Dropbox allow PDF, DOCX, XLSX, CSV, TXT, PPTX,
and Markdown. The limits include 50 MiB per downloaded file, 512 KiB per
text record, and 16 MiB of text per scan. Check **Last successful scan**
for provider sync status and **Documents** for indexing status.

## Register and monitor

Use a workspace admin JWT for the connector API. Source creation also
requires document upload and delete permissions.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | /connectors | Register a source |
| GET | /connectors | Read source health and last successful scan |
| PATCH | /connectors/{id} | Set the enabled boolean |
| PUT | /connectors/{id}/credentials | Replace a remote source's credentials as its owner |

Send a JSON object with `kind` (folder or github), `name`, `department_id`,
`role_ids`, and `directory` (relative mount path) or `repository` and optional
`ref`. The optional `interval_secs` is between 60 and 3600 and defaults to 300.
For the six additional providers, send their lowercase provider name as
`kind`, the scope fields under `configuration`, the read credentials under
`credentials`, and `publish_shared_copy: true`.

Each complete scan can reconcile up to 1,000 files or records. Changed files
go through the normal document ingestion queue.
Removed source files are retired through EKIP`s document deletion and
index cleanup flow. Disabling a source pauses sync and retains its last
published documents. The last successful scan records when the connector
queued changes. Check Documents for actual indexing status.
An individual file read or indexing-queue failure does not stop other files
or removal detection; the connector status records each failed path and stage
for retry on the next scan.

Manually deleting a connector document in EKIP suppresses that source file from later scans. To intentionally re-import it, remove it from the connected source and let a complete scan retire its connector record, then add it back.
