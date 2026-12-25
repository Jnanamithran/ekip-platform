# Manual workflow testing guide

Use this guide with a local or disposable EKIP workspace. Do not upload
customer records, real credentials, or confidential documents to a test
workspace. The sample values below are synthetic and should not be committed
as uploaded files.

## 1. Start EKIP and create test roles

Follow [LOCAL_RUNNING.md](../LOCAL_RUNNING.md) to start PostgreSQL, Qdrant,
Ollama, the backend, and the frontend. Sign up to create the test organization
and its Owner.

As Owner, create two test roles and users:

| Role | Permissions | Purpose |
| --- | --- | --- |
| QA-HR | `documents:search`, `documents:upload` | Can search the HR test document |
| QA-General | `documents:search` | Can search generally, but must not see the HR-only document |

Create one user for each role in the same test department. Keep the Owner
account for administration. The document's selected role grants, not merely
the role's name, determine who can read it.

## 2. Make one small sample file per format

Create the PDF and DOCX in Word, the XLSX in Excel, and the CSV and TXT in
Notepad. Keep the exact unique markers so each answer can be checked
independently.

| File | Put this sample content in it | Ask in **Ask** | Expected check |
| --- | --- | --- | --- |
| `QA-PDF.pdf` | `QA-PDF-018. The demo training allowance is 18 days.` | `What is the demo training allowance?` | Answer says 18 days and cites this PDF |
| `QA-DOCX.docx` | `QA-DOCX-027. The demo escalation contact is Service Desk.` | `Who is the demo escalation contact?` | Answer says Service Desk and cites this DOCX |
| `QA-XLSX.xlsx` | A sheet with headers `Test ID`, `Item`, `Quantity`, then row `QA-XLSX-041`, `Blue labels`, `41` | `What quantity is listed for Blue labels?` | Answer says 41 and cites the spreadsheet row |
| `QA-CSV.csv` | `Test ID,Status` on the first line and `QA-CSV-052,Ready` on the second | `What is the status of QA-CSV-052?` | Answer says Ready and cites the CSV |
| `QA-TXT.txt` | `QA-TXT-063. The demo warehouse opens at 09:30.` | `When does the demo warehouse open?` | Answer says 09:30 and cites the TXT |

Upload the files from **Documents**. Assign `QA-HR` as the only reader for
`QA-DOCX.docx`; grant the other four to both test roles. Wait for each file to
show **Indexed** before asking. Open each citation and confirm the quoted text
matches the file. Also ask an unanswerable question, such as
`What is the demo warehouse's street address?`; EKIP should not invent an
address or cite unrelated text.

For the PDF visual path, optionally make a separate image-only scanned PDF and
repeat the question check when the optional visual service and model are
running. A text-only setup is not expected to answer from an image-only page.

## 3. Check role isolation and the role workflow

1. Sign in as the `QA-HR` user and ask about `QA-DOCX-027`. It should return
   the expected contact and citation.
2. Sign in as `QA-General` and ask the same question. It must not reveal the
   contact, document title, or a citation to that document.
3. In **Permission Simulator**, check the document as each test role. The
   HR role should be eligible; the general role should be excluded.
4. In **Role Management**, confirm the two role actions are labeled
   **Google Drive**. Other connector providers are workspace-configured in
   **Admin Panel → Source Connectors**, where a source's selected EKIP roles
   control access to its copies.
5. Ask `What documents can I access?` as each test user. The answer should
   list only currently readable indexed documents; `QA-General` must not see
   `QA-DOCX.docx`. Try a question with an obvious spelling error and confirm
   the corrected interpretation is shown only when Ask is confident.
6. As `QA-HR`, confirm `documents:upload` permits opening **Documents** for
   uploads but does not reveal role or user administration. Ask `What roles
   are in this workspace?`; the user should receive a permission denial.
   Repeat as Owner to verify the role names are returned.
7. As a workspace admin without role-management permission, open the role
   options used by Model Registry. Options should load, but role edits should
   remain forbidden. If testing a failed lookup, temporarily block the roles
   request in browser DevTools: the page should show an error and prevent
   saving until the lookup succeeds and is retried.

## 4. Check replacement and duplicate handling

Upload an unchanged copy of `QA-TXT.txt`. Confirm EKIP reuses the existing
document rather than creating a second indexed copy.

Then change its opening time from `09:30` to `10:15` and upload it as a
replacement. Wait for indexing to finish, check the document's version
history, and ask the question again. The published version and its citation
should show `10:15`. The previous edition may remain available in version
history.

## 5. Check assistants and saved conversations

If Team Assistants are enabled in the workspace:

1. As an administrator, create a test assistant with instructions to answer
   briefly and allowlist `QA-TXT.txt`.
2. Ask the opening-time question through that assistant. It should answer
   `10:15` with a citation to the allowed file.
3. Try to ask for the HR-only contact as `QA-General`. It must not expose
   content the user cannot access, even if it is mentioned in assistant
   instructions.
4. Save the conversation, reload it, and confirm its answer and citation are
   still visible only to the authorized user. If workspace sharing is enabled,
   share a separate test conversation and verify the recipient's access.

## 6. Test source connectors one at a time

For every connector you have credentials to test, use a separate test source
and a disposable file, page, issue, or message containing a unique marker such
as `QA-CONNECTOR-<provider>-071`. Choose a test department and EKIP roles
explicitly. After a successful scan, confirm **Last successful scan**, the
document's **Indexed** status, the marker in an Ask answer, and a citation to
the copied content.

| Provider | Minimal test content and setup |
| --- | --- |
| Mounted folder | Put a TXT file with a unique marker under the configured workspace folder and run a scan. |
| Public GitHub | Use a public test repository with a small supported text file; test a new commit and confirm the next scan indexes the changed content. |
| Google Drive | Connect a test account, select a test folder, and schedule it. If testing Drive permission mirroring, use a direct user grant and verify the connected reader identity. |
| Jira Cloud | Create a disposable issue with a unique marker in its summary or description; grant the test credential read access to that project. |
| Confluence Cloud | Create a test page with a unique marker in a test space; grant the credential page-read access. |
| Notion | Create a test page with a unique marker and share the root page with the read-only integration. |
| Slack | Use a test channel and a bot added to it; post a message with a unique marker and grant channel-history access. |
| SharePoint Online | Place a small supported file in a test library folder and grant the app read access to that site or folder. |
| Dropbox | Place a small supported file in a test folder and use a read-only credential with metadata and content read scopes. |

The seven remote providers require their own valid test credentials and source
permissions; they cannot be fully tested with local sample files alone. See
[Source Connectors](Source_Connectors.md) for provider-specific setup,
supported content, and sync behavior. Pause one disposable source and confirm
its published copies remain available; a paused source does not delete its
last successful snapshot. Resume it before testing further.

## 7. Optional PostgreSQL data-source test

Use a disposable PostgreSQL database with a read-only account. Create one
small table with a synthetic row, register it under **Data Sources**, and
grant the test role access to that table and its columns. Ask a question whose
answer is in the row; verify the result and source. Then ask as a role without
the table grant; it must not return the row. Never use production database
credentials for this test.

## 8. Run the automated checks

From the repository root, run the checks documented in
[LOCAL_RUNNING.md](../LOCAL_RUNNING.md). The PostgreSQL-backed backend
integration tests require the disposable database DSNs described in
[CI](../.github/workflows/ci.yml). Do not point integration tests at a
production database.
