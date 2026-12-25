# Viewer-specific document redaction

Owners and custom roles with **View personal data** can read original
document previews and unmasked answers within their normal document access.
Other viewers receive masked document answers, source excerpts, comparisons,
previews, and Permission Simulator results. The same permission controls
masking in SQL result cells and summaries, Query History lists and exports,
and Knowledge Health excerpts. Raw PDFs and page images can contain personal
data that cannot be safely covered by text masking. Restricted viewers
receive extracted text previews instead. If a page has no extracted text,
its image remains unavailable to that viewer.

The application recognizes common email addresses, formatted phone numbers,
formatted personal identifiers and selected labeled identifiers. Add exact
terms to `EKIP_PII_TERMS` on the backend using pipe separators to mask specific
names or identifiers. The detector does not classify every form of personal
data. Images and original storage are kept inside the deployment.

Masked Ask requests bypass the answer cache. They receive a complete,
redacted response after generation so an identifier split across streamed
tokens cannot appear in the browser. Permission Simulator also applies the
selected subject's masking rights. Historical answers are filtered again when
viewed.
