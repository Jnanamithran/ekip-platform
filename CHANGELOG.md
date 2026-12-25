# Changelog

All notable changes to EKIP will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Permission-aware hybrid RAG pipeline (BM25 + Qdrant vector search + reranking) with RBAC and department-level access isolation.
- Multi-tenant workspace architecture with organization-wide and department-scoped roles, SSO/SCIM documentation, and append-only audit logs.
- Local LLM inference via Ollama (`qwen3.5:4b`, `llama3.2:3b`, `qwen2.5-coder:7b`) with optional visual service (`ColPali` + `Qwen2-VL`) for scanned PDFs.
- Natural-language SQL querying against authorized external PostgreSQL sources with table, column, and row-level policies.
- Unified router across documents and SQL, claim verification, conflict-aware citations with PDF region highlights, and edition comparison.
- Permission Simulator for checking document eligibility without calling an LLM.
- Source connectors for local folders, GitHub, Google Drive, Jira, Confluence, Notion, Slack, SharePoint, and Dropbox.
- Docker Compose quickstart, CI workflows (frontend, backend, PostgreSQL integration, RAG eval, NL-to-SQL, visual AI), and evaluation harnesses.
- Permission-aware EKIP help in Ask, including an access-checked role list for authorized users.
- Saved conversation threads with refresh-safe thread selection and access-filtered history.

### Fixed
- Restored saved answer history when reloading conversations that contain verified answers.
- Kept the selected conversation open after refreshing Ask or navigating between threads.
