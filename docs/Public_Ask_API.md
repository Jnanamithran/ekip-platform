# Public Ask API

The versioned API exposes document Ask over JSON. A key uses the issuing
account's current document access inside the organization, workspace and role
saved at issuance. An inactive account, tenant or role change, expired key or
revoked key loses access. Keys cannot call the regular session, SQL, document
management or admin endpoints.

## Manage keys

Send `Authorization: Bearer <session-access-token>` to these endpoints.

| Method and path | Input | Response |
| --- | --- | --- |
| POST /v1/api-keys | JSON name and optional expires_in_days (1 to 90, default 30) | 201 with key ID, token, scope and expiration |
| GET /v1/api-keys | None | Up to 100 recent keys owned by this account in its workspace, without tokens |
| DELETE /v1/api-keys/{id} | The key ID | 204 |

Store the token when you create it. The service stores only its digest.
Use HTTPS for requests outside localhost.

## Ask a question

Send `POST /v1/ask` with `Authorization: Bearer <api-key>` and
`Content-Type: application/json`. The request body contains one `query`
string of up to 2,000 characters. For example:

    {"query":"What is the current annual leave allowance?"}

A successful response includes `answer`, `has_answer`, `sources`, `model`,
and `answer_summary`. Sources include the document ID, filename, excerpt
and citation location when available. The account's regular query limit
applies to both its API and browser questions.

| Status | Meaning |
| --- | --- |
| 400 | Missing or invalid question |
| 401 | Missing, invalid, expired or revoked key |
| 409 | Document access changed while the query ran |
| 429 | Query limit reached |
| 503 | Authorization or a model dependency was unavailable |
