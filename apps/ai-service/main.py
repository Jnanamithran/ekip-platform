import os

# Auto-load apps/ai-service/.env if present (uvicorn does not load .env by itself).
_env_file = os.path.join(os.path.dirname(__file__), ".env")
if os.path.exists(_env_file):
    with open(_env_file, encoding="utf-8") as _f:
        for _line in _f:
            _line = _line.strip()
            if not _line or _line.startswith("#") or "=" not in _line:
                continue
            _key, _sep, _val = _line.partition("=")
            _key = _key.strip()
            _val = _val.strip()
            if _key and _key not in os.environ:
                os.environ[_key] = _val

import json
import hashlib
import math
from collections import OrderedDict
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
import logging
import re
import secrets
import tempfile
import uuid
import asyncio
import httpx
import psycopg
from time import perf_counter
from itertools import islice
from pathlib import Path
from typing import Annotated, List, Literal, Optional

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, JsonValue, SecretStr, StringConstraints, ValidationError, computed_field, model_serializer

from retrieval.schema import IndexScope, RBACContext, RetrievedChunk
from retrieval.temporal import historical_scope, requested_date
from retrieval.rbac_filter import fetch_authorized_chunks
from retrieval.playground import PlaygroundSettings, run_playground
from retrieval.metrics import observe_ask, prometheus_metrics
from retrieval.service import hybrid_retrieve
from retrieval.ask import Plan, best_five, make_plan, pack_context, query_vectors, resolve_version_filter, search
from embeddings.versions import VERSION, family_id, latest_ids, refresh_latest, version_number
from reranking.reranker import rerank, reranker_thresholds
from generation.generator import (
    DEFAULT_MODEL, FALLBACK_MODEL, LLMModelUnavailable, NO_DOCUMENT_ANSWER, OLLAMA_URL,
    generate_answer, generate_comparison, rewrite_query,
    classify_query_route, research_subqueries, summarize_conversation,
)
from generation.configuration import approved_models, configuration_key, model_configuration, model_tag
from generation.structured_comparison import compare_spreadsheet_rows
from generation.providers import ModelProviderUnavailable, Provider, probe as probe_provider
from generation.spreadsheet_query import MAX_FILE_BYTES as MAX_SPREADSHEET_QUERY_BYTES, SpreadsheetQueryError, query_spreadsheet
from generation.schema_prompt import filter_schema_by_grants
from generation.sql_intent import (
    ConversationTurn,
    answer_meta_or_chat,
    classify_sql_intent,
    format_authorized_schema_response,
)
from generation.sql_query import CannotAnswerSqlError, SqlDataSource, SqlExecutionError, query_with_retry
from generation.sql_validation import SqlValidationError
from generation.tenant_sql import SqlTableRowPolicy, SqlTenantScope
from citations.extractor import extract_citations
from ingestion.service import ingest_document
from ingestion.schema import FileType, IngestionLimitExceeded
from chunking.service import chunk_document
from data_sources import introspect_schema

from embeddings.qdrant_client import get_client
from qdrant_client.models import Filter, FieldCondition, MatchAny, MatchValue
from qdrant_client.http.exceptions import UnexpectedResponse

async def warm_models():
    from embeddings.embedder import get_model, sparse_model
    from reranking.reranker import _get_reranker
    from chunking.tokens import encoding
    from embeddings.qdrant_client import ensure_collection

    def load_cpu_models():
        import torch
        torch.set_num_threads(max(1, min(6, (os.cpu_count() or 2) // 2)))
        get_model()
        _get_reranker()
        sparse_model()
        encoding()

    async def load_ollama():
        async with httpx.AsyncClient(timeout=None) as client:
            response = await client.post(OLLAMA_URL.rstrip("/") + "/api/chat", headers={"x-ekip-priority": "background"}, json={
                "model": DEFAULT_MODEL, "messages": [], "stream": False, "think": False,
                "keep_alive": "30m", "options": {"num_ctx": 4096},
            })
            response.raise_for_status()

    results = await asyncio.gather(asyncio.to_thread(load_cpu_models), load_ollama(),
                                   asyncio.to_thread(ensure_collection), return_exceptions=True)
    for component, result in zip(("CPU models", "Ollama", "Qdrant"), results):
        if isinstance(result, Exception):
            logger.warning("Could not preload %s (%s)", component, type(result).__name__)


@asynccontextmanager
async def lifespan(application):
    async with httpx.AsyncClient(timeout=10) as client:
        application.state.backend = client
        warmup = asyncio.create_task(warm_models())
        try:
            yield
        finally:
            warmup.cancel()
            await asyncio.gather(warmup, return_exceptions=True)


@asynccontextmanager
async def backend_connection():
    client = getattr(app.state, "backend", None)
    if client and not client.is_closed:
        yield client
    else:
        async with httpx.AsyncClient(timeout=10) as temporary:
            yield temporary


app = FastAPI(title='EKIP AI Service', version='0.1.0', lifespan=lifespan)
logger = logging.getLogger(__name__)
RERANKER_REWRITE_SCORE, RERANKER_MIN_SCORE = reranker_thresholds()
CHUNKING_STRATEGY = os.getenv("CHUNKING_STRATEGY", "structure")
CONTEXTUAL_RETRIEVAL_ENABLED = (
    os.getenv("CONTEXTUAL_RETRIEVAL_ENABLED", "false").lower() in {"1", "true", "yes"}
)


@app.get('/health')
def health():
    return {'status': 'ok', 'service': 'ekip-ai', 'version': '0.2.0'}


# ---------------------------------------------------------------------------
# Request / Response schemas
# ---------------------------------------------------------------------------

VISUAL_COLLECTIONS = ("ekip_visual_documents_maxsim", "ekip_visual_documents")
VISUAL_ENABLED = os.getenv("VISUAL_ENABLED", "true").lower() == "true"
VISUAL_SERVICE_URL = os.getenv("VISUAL_SERVICE_URL", "http://ai-service-visual:8001")
AI_SERVICE_API_KEY = os.getenv("AI_SERVICE_API_KEY", "")
# A visual request must not hold a normal Ask request for 30 minutes. Keep a
# short local default and cap overrides so a stale .env cannot disable fallback.
VISUAL_ASK_TIMEOUT = max(float(os.getenv("VISUAL_ASK_TIMEOUT", "1800")), 1)
DOCUMENT_VERSION = re.compile(r"(?<![a-z0-9])(?:version|rev|v)\s*\.?\s*(\d+(?:\.\d+)*)(?![a-z0-9])", re.I)
VERSION_TOPIC_STOP_WORDS = {
    "what", "which", "when", "where", "who", "how", "many", "much", "is", "are", "was",
    "were", "the", "a", "an", "in", "of", "for", "to", "did", "does", "do", "give",
    "get", "tell", "me", "please", "original", "version", "latest", "most", "recent",
    "current", "active", "january", "february", "march", "april", "may", "june", "july",
    "august", "september", "october", "november", "december", "monthly", "annual", "days",
    "amount", "policy", "stipend", "home", "office",
}
SQL_RESULT_ROW_LIMIT = 100
# Qwen's instructed no-answer reply and the visual service's fallback replies.
VISUAL_NO_ANSWER_MESSAGES = {
    "information not found",
    "i couldn't find this information in the provided pages",
    "no relevant visual content found in your accessible documents",
    "found matching pages but could not load their images",
    "not found",
    "not_found",
}


def _version_key(value: str) -> tuple[int, ...]:
    parts = [int(part) for part in value.split('.')]
    while len(parts) > 1 and parts[-1] == 0:
        parts.pop()
    return tuple(parts)


def _requested_version(query: str) -> tuple[int, ...] | None:
    match = DOCUMENT_VERSION.search(query)
    return _version_key(match.group(1)) if match else None


def _version_text(value: str) -> str:
    parts = value.split(".")
    while len(parts) > 1 and parts[-1] == "0":
        parts.pop()
    return ".".join(parts)


def _topic_tokens(value: str, *, filename: bool = False) -> set[str]:
    if filename:
        value = Path(value).stem
    value = DOCUMENT_VERSION.sub(" ", value.casefold())
    words = set(re.findall(r"[a-z0-9]+", value)) - VERSION_TOPIC_STOP_WORDS
    return words


def _matching_document_topic(query: str, filename: str) -> bool:
    topic = _topic_tokens(filename, filename=True)
    query_terms = _topic_tokens(query)
    overlap = topic & query_terms
    required = min(2, len(topic))
    return bool(required and len(overlap) >= required and len(overlap) / len(topic) >= 0.5)


def matching_topic_ids(query, scope):
    return {doc for doc, name in scope.filenames.items()
            if doc in scope.revisions and _matching_document_topic(query, name)}


async def require_backend_service_key(x_ekip_service_key: str | None = Header(default=None)):
    if len(AI_SERVICE_API_KEY) < 32:
        raise HTTPException(status_code=503, detail='AI service authentication is not configured')
    if not x_ekip_service_key or not secrets.compare_digest(
        x_ekip_service_key,
        AI_SERVICE_API_KEY,
    ):
        raise HTTPException(status_code=401, detail='Invalid service credentials')


@app.get('/metrics', dependencies=[Depends(require_backend_service_key)], include_in_schema=False)
async def metrics_endpoint():
    return Response(prometheus_metrics(), media_type='text/plain; version=0.0.4', headers={'Cache-Control': 'no-store'})


class DataSourceConnection(BaseModel):
    host: str
    port: int = Field(ge=1, le=65535)
    database: str
    user: str
    password: SecretStr

    def connection_options(self) -> dict:
        allowed = {
            item.strip().lower()
            for item in os.getenv('SQL_SOURCE_ALLOWED_HOSTS', '').split(',')
            if item.strip()
        }
        if not allowed or self.host.lower() not in allowed:
            raise HTTPException(
                status_code=403,
                detail='This data source host is not allowed; add it to SQL_SOURCE_ALLOWED_HOSTS.',
            )
        tls = {'sslmode': 'verify-full'} if os.getenv('SQL_SOURCE_REQUIRE_TLS') == 'true' else {}
        return {
            'host': self.host,
            'port': self.port,
            'dbname': self.database,
            'user': self.user,
            'password': self.password.get_secret_value(),
            'connect_timeout': 5,
            'options': '-c default_transaction_read_only=on -c statement_timeout=5000 -c search_path=pg_catalog',
            **tls,
        }


@app.post('/data-sources/introspect')
def get_data_source_schema(
    source: DataSourceConnection,
    _service_key: None = Depends(require_backend_service_key),
):
    try:
        with psycopg.connect(**source.connection_options()) as connection:
            return introspect_schema(connection)
    except psycopg.Error as exc:
        raise HTTPException(status_code=502, detail='Could not introspect data source schema') from exc


class RBACInfo(BaseModel):
    org_id: str
    workspace_id: str
    department_id: str
    department_ids: Optional[List[str]] = None
    role_id: str
    is_owner: bool = False
    allowed_role_ids: Optional[List[str]] = None
    user_id: Optional[str] = None               # real uploader id, for audit trail


class AssistantScope(BaseModel):
    document_ids: list[str] = Field(min_length=1, max_length=30)
    instructions: str = Field(min_length=1, max_length=1600)
    model: Literal["default", "fallback"]


class AskRequest(BaseModel):
    query: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    rbac: RBACInfo
    assistant: AssistantScope | None = None
    token: Optional[str] = None
    request_id: str
    stream: bool = False
    versioned_search: bool = True
    conversation_context: List[Annotated[str, StringConstraints(max_length=500)]] = Field(default_factory=list, max_length=6)
    verify_claim: bool = False
    model: Annotated[str, StringConstraints(max_length=200)] | None = None
    redact_personal_data: bool = False
    provider: Provider | None = None
    fallback_provider: Provider | None = None
    source_document_ids: list[str] | None = Field(default=None, max_length=1000)
    internal_search: bool = True
    thinking: bool = False
    personal_instructions: str = Field(default="", max_length=1600)
    web_context: list[dict[str, str]] = Field(default_factory=list, max_length=5)


class ProviderProbe(BaseModel):
    provider: Provider
    pull: str | None = Field(default=None, max_length=180)


@app.post("/model-providers/probe", dependencies=[Depends(require_backend_service_key)])
async def model_provider_probe(req: ProviderProbe):
    try:
        models = await asyncio.to_thread(probe_provider, req.provider, req.pull)
        return {"models": models}
    except ModelProviderUnavailable as error:
        raise HTTPException(502, str(error)) from error


class RouteRequest(BaseModel):
    query: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    available_routes: List[Literal['documents', 'sql']] = Field(min_length=1, max_length=2)
    conversation_history: list[ConversationTurn] = Field(default_factory=list, max_length=6)


class RouteResponse(BaseModel):
    route: Literal['documents', 'sql', 'both']


class PlaygroundRequest(BaseModel):
    query: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    token: str = Field(min_length=1)
    rbac: RBACContext
    caller_rbac: RBACContext
    settings: PlaygroundSettings = Field(default_factory=PlaygroundSettings)
    versioned_search: bool = False


class PermissionRetrievalRequest(BaseModel):
    query: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    rbac: RBACContext
    caller_rbac: RBACContext
    token: str = ''
    versioned_search: bool = False


class CitationOut(BaseModel):
    id: str
    document_id: str
    filename: str
    page: int
    source_num: int | None
    sheet_name: str | None = None
    cell_range: str | None = None
    coordinates: list[float] | None = None
    bbox: list[float] | None = None
    version_num: int | None = None
    excerpt: str
    type: str = "text"  # "text" | "visual" — visual = ColPali + Qwen2-VL page


class AskResponse(BaseModel):
    model_config = ConfigDict(protected_namespaces=())

    answer: str
    sources: list[CitationOut]
    model: str
    has_answer: bool
    unsupported_reason: str | None = None
    conflict: bool = False
    claim_status: str | None = None
    research_coverage: str | None = None
    unsupported_sentences: list[str] = Field(default_factory=list)
    pipeline: str = "text"   # "text" | "visual" | "hybrid"
    context_document_versions: dict[str, int] = Field(default_factory=dict)
    model_config_key: str | None = None
    cache_hit: bool = False


class ComparisonPairOut(BaseModel):
    left_source: int
    left_quote: str
    right_source: int
    right_quote: str


class CompareResponse(BaseModel):
    shared_points: list[ComparisonPairOut]
    differences: list[ComparisonPairOut]
    conflicting_claims: list[ComparisonPairOut]
    review_pairs: list[ComparisonPairOut] = Field(default_factory=list)
    sources: list[CitationOut]
    model: str
    context_document_versions: dict[str, int] = Field(default_factory=dict)


class CompareRequest(BaseModel):
    query: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    document_ids: List[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]] = Field(min_length=2, max_length=2)
    rbac: RBACInfo
    token: str = Field(min_length=1)
    versioned_search: bool = True


class SqlTableGrant(BaseModel):
    schema_name: str
    table_name: str
    columns: list[str] | None


class SqlSourceConfiguration(BaseModel):
    connection: DataSourceConnection
    grants: list[SqlTableGrant] | None
    authorization_mode: str
    row_policies: list[SqlTableRowPolicy] = Field(default_factory=list)


class SqlAskRequest(BaseModel):
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    data_source_id: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    tenant: SqlTenantScope | None = None
    source: SqlSourceConfiguration | None = None
    conversation_history: list[ConversationTurn] = Field(default_factory=list, max_length=6)
    data_source_name: str | None = None


class SqlAskResponse(BaseModel):
    sql: str | None
    columns: list[str]
    rows: list[dict[str, JsonValue]]
    row_count: int
    truncated: bool = False
    chart_hint: None = None
    intent: Literal['data_query', 'schema_question', 'meta_or_chat'] | None = None
    cannot_answer_reason: str | None = None
    answer_override: str | None = Field(default=None, exclude=True)

    @computed_field
    @property
    def summary(self) -> str:
        if self.answer_override is not None:
            return self.answer_override
        if not self.rows:
            if self.sql is None:
                return 'No rows were returned. SQL question answering is still under development.'
            return 'No rows were returned.'

        row_count = len(self.rows)
        result = 'Returned 1 row.' if row_count == 1 else f'Returned {row_count} rows.'
        if not self.rows[0]:
            return result

        fields = []
        for column, value in islice(self.rows[0].items(), 2):
            label = column.replace('_', ' ')
            if len(label) > 40:
                label = label[:40] + '…'
            if isinstance(value, str) and len(value) > 40:
                value = value[:40] + '…'
            value_text = json.dumps(value, ensure_ascii=False)
            if len(value_text) > 48:
                value_text = value_text[:48] + '…'
            fields.append(f'{value_text} for {label}')

        row_label = 'That row' if row_count == 1 else 'The first row'
        return f"{result} {row_label} shows {' and '.join(fields)}."

    @model_serializer(mode='wrap')
    def _serialize(self, handler):
        data = handler(self)
        if data.get('intent') is None:
            data.pop('intent', None)
        if data.get('cannot_answer_reason') is None:
            data.pop('cannot_answer_reason', None)
        return data


def progress_headers(token: str, details: dict) -> dict:
    if 'attempt' in details:
        return {'x-ekip-service-key': AI_SERVICE_API_KEY}
    return {'Authorization': f'Bearer {token}'}


async def report_progress(token: str, endpoint: str, **details):
    backend_url = os.getenv('BACKEND_URL', 'http://localhost:5000').rstrip('/')
    async with httpx.AsyncClient(timeout=10) as client:
        response = await client.post(
            f'{backend_url}{endpoint}',
            json=details,
            headers=progress_headers(token, details),
        )
        if response.status_code == 401 and 'attempt' not in details:
            print(
                f'[ai-service] progress update skipped for {endpoint}: '
                'the user access token expired or was rejected'
            )
            return
        response.raise_for_status()


async def authorize_document_context(
    token: str, document_ids: list[str], *, playground: dict | None = None,
) -> dict[str, int]:
    if not document_ids:
        return {}
    backend_url = os.getenv('BACKEND_URL', 'http://localhost:5000').rstrip('/')
    endpoint = '/ai/authorize-context'
    payload = {'document_ids': document_ids}
    headers = {'Authorization': f'Bearer {token}', 'x-ekip-service-key': AI_SERVICE_API_KEY}
    if playground is not None:
        endpoint = '/ai/playground/authorize-context'
        payload.update(playground)
    async with backend_connection() as client:
        response = await client.post(
            f'{backend_url}{endpoint}', json=payload, headers=headers,
        )
        response.raise_for_status()
    payload = response.json()
    documents = payload.get('documents') if isinstance(payload, dict) else None
    if not isinstance(documents, dict) or not documents.keys() <= set(document_ids) or any(
        not isinstance(document_id, str)
        or not isinstance(version, int)
        or isinstance(version, bool)
        or version < 1
        for document_id, version in documents.items()
    ):
        raise ValueError('Backend returned invalid document authorization metadata')
    return documents


async def load_index_scope(token: str, *, for_selection: bool = False) -> IndexScope:
    backend_url = os.getenv('BACKEND_URL', 'http://localhost:5000').rstrip('/')
    try:
        async with backend_connection() as client:
            response = await client.get(
                f'{backend_url}/ai/index-scope',
                headers={'Authorization': f'Bearer {token}', 'x-ekip-service-key': AI_SERVICE_API_KEY},
                params={'selected': '1'} if for_selection else None,
            )
            response.raise_for_status()
        return IndexScope.model_validate(response.json())
    except (httpx.HTTPError, ValueError) as error:
        raise HTTPException(503, 'Active document versions are unavailable') from error


@app.post('/playground')
async def playground(req: PlaygroundRequest, _service_key: None = Depends(require_backend_service_key)):
    caller, role = req.caller_rbac, req.rbac
    if (
        (role.org_id, role.workspace_id) != (caller.org_id, caller.workspace_id)
        or (role.is_owner and not caller.is_owner)
        or (not role.is_owner and role.department_ids != [role.department_id])
        or role.allowed_role_ids != [role.role_id]
    ):
        raise HTTPException(403, 'Invalid playground access scope')

    selection = {'role_id': role.role_id, 'department_id': None if role.is_owner else role.department_id}
    if req.versioned_search:
        role = role.model_copy(update={'index_scope': await load_index_scope(req.token, for_selection=True)})

    async def authorize(document_ids):
        try:
            documents = await authorize_document_context(req.token, document_ids, playground=selection)
            return role.index_scope.current(documents) if role.index_scope else documents
        except httpx.HTTPStatusError as error:
            if error.response.status_code in (401, 403, 404):
                raise HTTPException(403, 'Playground access changed while the query was running') from error
            raise HTTPException(502, 'Could not verify playground document access') from error
        except (httpx.RequestError, ValueError) as error:
            raise HTTPException(502, 'Could not verify playground document access') from error

    return await run_playground(req.query, role, caller, req.settings, authorize)


@app.post('/permission-simulator/retrieve')
async def retrieve_for_simulation(
    req: PermissionRetrievalRequest, _service_key: None = Depends(require_backend_service_key),
):
    caller, selected = req.caller_rbac, req.rbac
    if (
        (selected.org_id, selected.workspace_id) != (caller.org_id, caller.workspace_id)
        or (selected.is_owner and not caller.is_owner)
        or selected.allowed_role_ids != [selected.role_id]
        or caller.allowed_role_ids != [caller.role_id]
    ):
        raise HTTPException(403, 'Invalid simulation access scope')

    if req.versioned_search:
        selected = selected.model_copy(update={'index_scope': await load_index_scope(req.token, for_selection=True)})
    chunks = await asyncio.to_thread(hybrid_retrieve, req.query, selected, top_k=40, within=caller)
    if selected.index_scope is None:
        return {'chunks': chunks}
    revisions = selected.index_scope.revisions
    chunks = [chunk for chunk in chunks if chunk.document_id in revisions]
    return {
        'chunks': chunks,
        'document_revisions': {chunk.document_id: revisions[chunk.document_id] for chunk in chunks},
    }


def report_progress_sync(token: str, endpoint: str, **details):
    backend_url = os.getenv('BACKEND_URL', 'http://localhost:5000').rstrip('/')
    with httpx.Client(timeout=10) as client:
        response = client.post(
            f'{backend_url}{endpoint}',
            json=details,
            headers=progress_headers(token, details),
        )
        if response.status_code == 401 and 'attempt' not in details:
            print(
                f'[ai-service] progress update skipped for {endpoint}: '
                'the user access token expired or was rejected'
            )
            return
        response.raise_for_status()


# ---------------------------------------------------------------------------
# Visual-document detection + pipeline helpers
# ---------------------------------------------------------------------------

def has_visual_docs(rbac_dict: dict, document_ids: list[str] | None = None) -> bool:
    """Check if this user has any visual-indexed documents in scope."""
    client = get_client()
    conditions = [
        FieldCondition(key="org_id", match=MatchValue(value=rbac_dict["org_id"])),
        FieldCondition(key="workspace_id", match=MatchValue(value=rbac_dict["workspace_id"])),
    ]
    scope = rbac_dict.get("index_scope")
    selected_ids = set(document_ids) if document_ids is not None else None
    if scope is not None:
        scoped_ids = set(scope.revisions)
        if selected_ids is not None:
            scoped_ids &= selected_ids
        if not scoped_ids:
            return False
        conditions.append(FieldCondition(key="document_id", match=MatchAny(any=sorted(scoped_ids))))
    elif selected_ids is not None:
        if not selected_ids:
            return False
        conditions.append(FieldCondition(key="document_id", match=MatchAny(any=sorted(selected_ids))))
    elif not rbac_dict["is_owner"]:
        department_ids = rbac_dict.get("department_ids") or [rbac_dict["department_id"]]
        if not department_ids:
            return False
        conditions.extend([
            FieldCondition(
                key="allowed_role_ids",
                match=MatchValue(value=rbac_dict["role_id"]),
            ),
            FieldCondition(
                key="department_id",
                match=MatchAny(any=department_ids),
            ),
        ])
    rbac_filter = Filter(
        must=conditions,
        must_not=[
            FieldCondition(key="index_pending", match=MatchValue(value=True)),
            *(scope.exclude if scope is not None else []),
        ],
    )
    for collection in VISUAL_COLLECTIONS:
        try:
            points, _ = client.scroll(
                collection_name=collection,
                scroll_filter=rbac_filter,
                limit=1,
                with_vectors=False,
            )
        except UnexpectedResponse as exc:
            if exc.status_code != 404:
                raise
            continue
        except ValueError:
            # Older qdrant-client versions raise ValueError for a missing collection.
            continue
        if points:
            return True
    return False


async def run_text_pipeline(
    query, rbac, token, *, plan, vectors, emit, metrics, verify_claim=False, historical=False, research_steps=None, assistant=None, selected_model=None,
    provider=None, fallback_provider=None, thinking=False, personal_instructions="", stream_tokens=False,
):
    async def authorize(chunks):
        ids = sorted({c.document_id for c in chunks})
        if not ids:
            return {}
        try:
            return rbac.index_scope.current(await authorize_document_context(token, ids))
        except (httpx.HTTPError, ValueError) as error:
            raise HTTPException(503, "Document authorization is unavailable") from error

    async def ranked_search(text, selection, prepared):
        candidates = await search(text, rbac, selection, prepared)
        metrics["retrieved_count"] += len(candidates)
        emit("progress", "reranking")
        access = await authorize(candidates)
        candidates = [c for c in candidates if c.document_id in access]
        rank_query = text if research_steps is not None else query
        return await asyncio.to_thread(rerank, query=rank_query, chunks=candidates, top_n=30)

    def score_with_filename(chunk, matching_ids):
        if chunk.score >= RERANKER_MIN_SCORE and chunk.document_id in matching_ids:
            return chunk.score + 0.5
        return chunk.score

    matching_ids = matching_topic_ids(query, rbac.index_scope)
    ranked = await ranked_search(query, plan, vectors)
    coverage = {}
    if research_steps is not None:
        intent = resolve_version_filter(query)
        shortlist = [sorted(ranked, key=lambda c: -score_with_filename(c, matching_ids))] if ranked else []
        for step in research_steps[:2]:
            emit("progress", "research_search")
            selection = await asyncio.to_thread(make_plan, rbac, intent, list(rbac.index_scope.revisions))
            passages = await ranked_search(step, selection, await query_vectors(step))
            if passages:
                step_matches = matching_topic_ids(step, rbac.index_scope)
                shortlist.append(sorted(passages, key=lambda c: -score_with_filename(c, step_matches)))
        # Give each search a chance to contribute before filling the remaining context.
        ordered = [choices[0] for choices in shortlist]
        ordered.extend(sorted((c for choices in shortlist for c in choices[1:]),
                              key=lambda c: -score_with_filename(c, matching_ids)))
        unique = {}
        for chunk in ordered:
            unique.setdefault(chunk.chunk_id, chunk)
        ranked = list(unique.values())
        searches = 1 + min(2, len(research_steps))
        message = f"Searched {searches} question{'s' if searches != 1 else ''} using up to five passages and 1,700 context tokens."
        if len(research_steps) > 2:
            message += " The search budget limited coverage to the first two follow-up questions."
        if len(shortlist) < searches:
            message += " Some questions returned no authorized passages."
        coverage = {"research_coverage": message}
    if research_steps is None and ranked and ranked[0].score < RERANKER_REWRITE_SCORE:
        try:
            rewrite = await asyncio.to_thread(rewrite_query, query)
        except Exception as error:
            logger.warning("Search rewrite unavailable (%s)", type(error).__name__)
            rewrite = query
        if rewrite != query:
            extra = await ranked_search(rewrite, plan, await query_vectors(rewrite))
            unique = {chunk.chunk_id: chunk for chunk in ranked + extra}
            ranked = sorted(unique.values(), key=lambda c: -c.score)

    note = ""
    if research_steps is None and (not ranked or ranked[0].score < RERANKER_MIN_SCORE) and plan.ids and any(plan.filters) and not verify_claim and not historical:
        # Relax the version filter while keeping the authorized document scope.
        relaxed = Plan(list(rbac.index_scope.revisions), [None], "any", False)
        ranked = await ranked_search(query, relaxed, vectors)
        if ranked and ranked[0].score >= RERANKER_MIN_SCORE:
            found = ranked[0].version
            ranked = [c for c in ranked if c.version == found]
            label = f"v{found}" if found is not None else "an unversioned document"
            note = f"[System Note: Not found in requested version; showing matches from {label}]\n"
            metrics["resolved_version"] = label

    top_rerank_score = max((chunk.score for chunk in ranked), default=None)
    metrics["top_rerank_score"] = top_rerank_score
    relevant = [c for c in ranked if c.score >= RERANKER_MIN_SCORE]
    if relevant and rbac.index_scope.verified_until:
        now = datetime.now(timezone.utc)
        active = {doc_id for doc_id, deadline in rbac.index_scope.verified_until.items() if deadline > now}
        threshold = max(RERANKER_REWRITE_SCORE, top_rerank_score - 2)
        relevant.sort(key=lambda c: (not (c.document_id in active and c.score >= threshold),
                                     -score_with_filename(c, matching_ids)))
    elif matching_ids and research_steps is None:
        relevant.sort(key=lambda c: -score_with_filename(c, matching_ids))
    selected = best_five(relevant, plan.deep)
    packing = {"context_tokens": 1700, "include_neighbors": False} if research_steps is not None else {}
    context_versions, reranked = await asyncio.gather(
        authorize(selected), asyncio.to_thread(
            pack_context, rbac, selected, query,
            **packing,
            **({"extra_instructions": assistant.instructions} if assistant else {}),
        ),
    )
    reranked = [c for c in reranked if c.document_id in context_versions]
    if coverage and (len(ranked) > len(selected) or any(c.prompt_text != c.text.strip() for c in reranked)):
        coverage["research_coverage"] += " The passage budget limited the evidence included in the report."
    if not reranked:
        return dict(answer=NO_DOCUMENT_ANSWER, sources=[], model=DEFAULT_MODEL, has_answer=False,
                    unsupported_reason="no_authorized_passages", pipeline="text",
                    context_document_versions={}, _top_rerank_score=top_rerank_score, _context_chunks=[], **coverage)

    emit("progress", "generating")
    deep = research_steps is None and plan.deep and len({c.version for c in reranked}) > 1
    context_sent = False

    def emit_token(token):
        nonlocal context_sent
        if not context_sent:
            emit("context", context_versions)
            context_sent = True
        emit("token", token)

    try:
        generation_result = await asyncio.to_thread(
            generate_answer, query=query, chunks=reranked, verify_claim=verify_claim,
            think=deep or thinking, fallback_note=note,
            **({"on_token": emit_token} if stream_tokens and not verify_claim else {}),
            **({"provider": provider} if provider else {}),
            **({"fallback_provider": fallback_provider} if fallback_provider else {}),
            **({"assistant_instructions": personal_instructions} if personal_instructions and not assistant else {}),
            **({"research": True} if research_steps is not None else {}),
            **({
                "assistant_instructions": assistant.instructions,
                "model": FALLBACK_MODEL if assistant.model == "fallback" else DEFAULT_MODEL,
            } if assistant else ({"model": selected_model} if selected_model else {})),
        )
    except LLMModelUnavailable as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except ModelProviderUnavailable as error:
        raise HTTPException(status_code=502, detail=str(error)) from error
    cited = extract_citations(generation_result, query)
    if not verify_claim and not cited.has_answer and not cited.conflict:
        cited.answer = NO_DOCUMENT_ANSWER
    if note and cited.has_answer:
        cited.answer = note + cited.answer

    semantic_versions = {c.document_id: version_number(c.version) for c in reranked}
    # Keep the semantic version distinct from the backend's file edition for previews.
    sources = [
        {
            'id': c.chunk_id,
            'document_id': c.document_id,
            'filename': c.filename,
            'page': c.page_num,
            'source_num': c.source_num,
            'sheet_name': c.sheet_name,
            'cell_range': getattr(c, 'cell_range', None),
            'coordinates': getattr(c, 'coordinates', None),
            'excerpt': c.chunk_text,
            'type': 'text',
            'version_num': semantic_versions.get(c.document_id),
            'bbox': c.coordinates,
        }
        for c in cited.citations
    ]

    return {
        'answer': cited.answer,
        'sources': sources,
        'model': cited.model,
        'has_answer': cited.has_answer,
        'conflict': getattr(cited, 'conflict', False),
        **({'claim_status': generation_result.claim_status or 'not_found'} if verify_claim else {}),
        'unsupported_sentences': cited.unsupported_sentences,
        'pipeline': 'text',
        'context_document_versions': context_versions,
        '_top_rerank_score': top_rerank_score,
        **({"unsupported_reason": "model_returned_not_found"} if not cited.has_answer else {}),
        '_context_chunks': [chunk.model_dump() for chunk in reranked],
        '_standard_generation': bool(getattr(generation_result, "prompt", None) and not verify_claim and not deep),
        **coverage,
    }


async def run_visual_pipeline(
    question: str, rbac_dict: dict, token: str, version_hint: str | None = None,
) -> dict:
    """Ask the visual service and normalize its citations to CitationOut shape."""

    async with httpx.AsyncClient(timeout=VISUAL_ASK_TIMEOUT) as client:
        response = await client.post(
            f'{VISUAL_SERVICE_URL}/visual/ask',
            headers={'x-ekip-service-key': AI_SERVICE_API_KEY},
            json={
                'question': question,
                'org_id': rbac_dict['org_id'],
                'workspace_id': rbac_dict['workspace_id'],
                'department_id': rbac_dict['department_id'],
                'department_ids': rbac_dict.get('department_ids') or [rbac_dict['department_id']],
                'role_id': rbac_dict['role_id'],
                'is_owner': rbac_dict['is_owner'],
                'allowed_role_ids': rbac_dict.get('allowed_role_ids') or [rbac_dict['role_id']],
                'token': token,
                **({'version_hint': version_hint}
                   if version_hint and _requested_version(version_hint) is not None else {}),
                **({'index_scope': rbac_dict['index_scope'].model_dump(mode='json', exclude_none=True)}
                   if rbac_dict.get('index_scope') else {}),
            },
        )
        response.raise_for_status()
        payload = response.json()

    answer = payload.get('answer') or ''
    normalized_answer = answer.strip().rstrip('.').casefold().replace('\u2019', "'")
    conflict = payload.get('conflict') is True
    has_answer = not conflict and bool(normalized_answer) and normalized_answer not in VISUAL_NO_ANSWER_MESSAGES
    visual_citations = payload.get('citations', []) if has_answer or conflict else []
    requested_version = _requested_version(version_hint or '')
    if requested_version is not None and (
        not visual_citations
        or any(
            not (match := DOCUMENT_VERSION.search(citation.get('filename', '')))
            or _version_key(match.group(1)) != requested_version
            for citation in visual_citations
        )
    ):
        # Older visual workers may not understand version hints. Never let
        # their answer cite a different edition than the one the user asked for.
        answer = NO_DOCUMENT_ANSWER
        has_answer = False
        conflict = False
        visual_citations = []

    citations = [
        {
            'id': f"visual-{c.get('document_id', 'unknown')}-{c['page_num']}",
            'document_id': c.get('document_id', 'unknown'),
            'filename': c['filename'],
            'page': c['page_num'],
            'source_num': None,
            'excerpt': c['text'],
            'type': c.get('type', 'visual'),
        }
        for c in visual_citations
    ]

    return {
        'answer': answer,
        'sources': citations,
        'model': payload.get('model', ''),
        'has_answer': has_answer,
        'conflict': conflict,
        'pipeline': 'visual',
        'context_document_versions': payload.get('context_document_versions', {}),
    }


async def unload_ollama_model(model: str) -> None:
    """Release Ollama's resident model before a visual model claims the GPU."""
    if not model:
        return
    try:
        async with httpx.AsyncClient(timeout=8) as client:
            response = await client.post(
                f"{OLLAMA_URL.rstrip('/')}/api/generate",
                json={"model": model, "prompt": "", "stream": False, "keep_alive": 0},
            )
            response.raise_for_status()
    except httpx.HTTPError as error:
        logger.warning('Could not unload Ollama model before visual fallback (%s)', type(error).__name__)


async def synthesize_visual_findings(question: str, text_result: dict, visual_result: dict) -> dict | None:
    """Combine authorized text passages and visual page findings into one cited answer."""
    text_chunks = []
    for payload in text_result.get('_context_chunks', [])[:4]:
        try:
            text_chunks.append(RetrievedChunk.model_validate(payload))
        except (TypeError, ValueError):
            continue

    visual_chunks = []
    visual_sources = visual_result.get('sources', [])
    for index, source in enumerate(visual_sources[:2], start=1):
        filename = source.get('filename', 'visual document')
        version_match = DOCUMENT_VERSION.search(filename)
        visual_chunks.append(RetrievedChunk(
            chunk_id=source.get('id') or f"visual-{index}",
            document_id=source.get('document_id', ''),
            filename=filename,
            version=_version_text(version_match.group(1)) if version_match else None,
            page_num=source.get('page', 0),
            chunk_index=0,
            text=f"Visual page finding from {filename}, page {source.get('page')}: {visual_result['answer']}",
            retrieval_text=f"[Document: {filename} | Version: {_version_text(version_match.group(1)) if version_match else 'Unversioned'} | Page: {source.get('page')}]\n{visual_result['answer']}",
            score=0.0,
            coordinates=source.get('coordinates'),
            source='visual',
        ))

    chunks = [*text_chunks[:3], *visual_chunks][:5]
    if not text_chunks or not visual_chunks:
        return None
    try:
        generated = await asyncio.to_thread(generate_answer, query=question, chunks=chunks)
        cited = extract_citations(generated, question)
    except Exception as error:
        logger.warning('Unified text and visual synthesis failed (%s)', type(error).__name__)
        return None
    if not (cited.has_answer or cited.conflict):
        return None

    sources = [
        {
            'id': citation.chunk_id,
            'document_id': citation.document_id,
            'filename': citation.filename,
            'page': citation.page_num,
            'source_num': citation.source_num,
            'sheet_name': citation.sheet_name,
            'cell_range': citation.cell_range,
            'coordinates': citation.coordinates,
            'excerpt': citation.chunk_text,
            'type': 'visual' if citation.chunk_id.startswith('visual-') else 'text',
        }
        for citation in cited.citations
    ]
    return {
        'answer': cited.answer,
        'sources': sources,
        'model': cited.model,
        'has_answer': cited.has_answer,
        'conflict': cited.conflict,
        'unsupported_sentences': cited.unsupported_sentences,
        'pipeline': 'hybrid',
        'context_document_versions': {
            **text_result.get('context_document_versions', {}),
            **visual_result.get('context_document_versions', {}),
        },
    }


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

def get_sql_data_source(
    request: SqlAskRequest,
    _service_key: None = Depends(require_backend_service_key),
) -> SqlDataSource | None:
    """Resolve a source and grants supplied by the authenticated backend."""
    if request.source is None:
        return None
    if request.tenant is None:
        raise HTTPException(status_code=403, detail="SQL queries require an organization and workspace")
    if request.source.authorization_mode == 'UNCONFIGURED':
        raise HTTPException(status_code=403, detail='The data source has no active authorization policy')

    dsn = psycopg.conninfo.make_conninfo(**request.source.connection.connection_options())
    try:
        with psycopg.connect(dsn) as database:
            schema = introspect_schema(database)
    except psycopg.Error as exc:
        raise HTTPException(status_code=502, detail="Could not read the data source schema") from exc

    grants = request.source.grants
    return SqlDataSource.postgres(
        schema, dsn, grants=None if grants is None else {
            (grant.schema_name, grant.table_name): None if grant.columns is None else set(grant.columns)
            for grant in grants
        },
        authorization_mode=request.source.authorization_mode,
        row_policies=request.source.row_policies,
    )


@app.post('/sql/ask', response_model=SqlAskResponse)
def ask_sql(
    request: SqlAskRequest,
    _service_key: None = Depends(require_backend_service_key),
    source: SqlDataSource | None = Depends(get_sql_data_source),
) -> SqlAskResponse:
    """Answer a question about a configured data source."""
    if source is None:
        return SqlAskResponse(
            sql=None,
            columns=[],
            rows=[],
            row_count=0,
        )
    if request.tenant is None:
        raise HTTPException(status_code=403, detail='SQL queries require an organization and workspace')

    source_schema = json.loads(source.schema) if isinstance(source.schema, str) else source.schema
    authorized_schema = (
        filter_schema_by_grants(source_schema, source.grants, default_schema=source.default_schema)
        if source.grants is not None
        else source_schema
    )

    intent = classify_sql_intent(request.question, request.conversation_history)
    if intent == 'schema_question':
        return SqlAskResponse(
            sql=None,
            columns=[],
            rows=[],
            row_count=0,
            intent='schema_question',
            answer_override=format_authorized_schema_response(
                authorized_schema,
                request.data_source_name,
                default_schema=source.default_schema,
            ),
        )
    if intent == 'meta_or_chat':
        return SqlAskResponse(
            sql=None,
            columns=[],
            rows=[],
            row_count=0,
            intent='meta_or_chat',
            answer_override=answer_meta_or_chat(
                request.question,
                authorized_schema,
                request.conversation_history,
            ),
        )

    try:
        sql, result = query_with_retry(request.question, request.data_source_id, source, request.tenant)
    except CannotAnswerSqlError as exc:
        return SqlAskResponse(
            sql=None,
            columns=[],
            rows=[],
            row_count=0,
            intent='data_query',
            cannot_answer_reason=exc.reason,
            answer_override=exc.reason,
        )
    except SqlValidationError as error:
        if error.code == 'NO_AUTHORIZED_TABLE':
            raise HTTPException(
                status_code=422,
                detail={'code': 'NO_AUTHORIZED_TABLE', 'message': str(error)},
            ) from error
        raise HTTPException(status_code=502, detail='Generated SQL failed validation') from error
    except SqlExecutionError as error:
        raise HTTPException(status_code=502, detail='SQL query failed after one retry') from error

    truncated = len(result.rows) > SQL_RESULT_ROW_LIMIT
    rows = result.rows[:SQL_RESULT_ROW_LIMIT]
    return SqlAskResponse(
        sql=sql,
        columns=result.columns,
        rows=rows,
        row_count=len(rows),
        truncated=truncated,
    )


@app.post('/route/classify', response_model=RouteResponse)
async def classify_route(req: RouteRequest, _service_key: None = Depends(require_backend_service_key)):
    route = await asyncio.to_thread(
        classify_query_route,
        req.query,
        req.available_routes,
        conversation_history=req.conversation_history,
    )
    return RouteResponse(route=route)


async def answer_for_assistant(req, emit, metrics):
    emit("progress", "searching")
    scope, intent, vectors = await asyncio.gather(
        load_index_scope(req.token), asyncio.to_thread(resolve_version_filter, req.query), query_vectors(req.query),
    )
    allowed = set(req.assistant.document_ids)
    if req.source_document_ids is not None:
        allowed.intersection_update(req.source_document_ids)
    scope = scope.restrict_documents(allowed)
    info = req.rbac
    rbac = RBACContext(
        org_id=info.org_id, workspace_id=info.workspace_id,
        department_id=info.department_id, department_ids=info.department_ids or [info.department_id],
        role_id=info.role_id, is_owner=info.is_owner,
        allowed_role_ids=info.allowed_role_ids or [info.role_id], index_scope=scope,
    )
    plan = await asyncio.to_thread(make_plan, rbac, intent, list(scope.revisions))
    metrics["resolved_version"] = plan.resolved
    result = await run_text_pipeline(
        req.query, rbac, req.token, plan=plan, vectors=vectors, emit=emit,
        metrics=metrics, verify_claim=req.verify_claim, assistant=req.assistant,
        provider=req.provider, fallback_provider=req.fallback_provider, thinking=req.thinking,
        personal_instructions=req.personal_instructions,
        stream_tokens=req.stream and not req.redact_personal_data,
    )
    return AskResponse(**result)


class FamilyUpdate(BaseModel):
    org_id: str
    workspace_id: str
    filename: str


@app.post("/index/refresh-latest", dependencies=[Depends(require_backend_service_key)])
def update_latest(req: FamilyUpdate):
    refresh_latest({**req.model_dump(), "doc_family_id": family_id(req.filename)})
    return {"ok": True}


# Both the live authorized index and the installed model digests must match.
# Semantic matches are limited to polite rewordings with identical question text.
@dataclass
class CachedAnswer:
    created: float
    response: AskResponse
    version: str
    score: float | None
    fingerprint: bytes
    query: str
    vector: tuple[float, ...]


_answers: OrderedDict[bytes, CachedAnswer] = OrderedDict()


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).digest()


def semantic_question(query):
    return re.sub(r"^(?:please tell me |could you tell me |can you tell me )", "", query, flags=re.I)


def query_similarity(left, right):
    if len(left) != len(right):
        return 0.0
    weight = math.sqrt(sum(value * value for value in left) * sum(value * value for value in right))
    return sum(a * b for a, b in zip(left, right)) / weight if weight else 0.0


async def installed_ollama_models():
    try:
        async with backend_connection() as client:
            response = await client.get(f"{OLLAMA_URL.rstrip('/')}/api/tags")
            response.raise_for_status()
        return {
            row["name"]: row["digest"] for row in response.json()["models"] if row["digest"]
        }
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        return {}


@app.get("/models", dependencies=[Depends(require_backend_service_key)])
async def list_models():
    installed = await installed_ollama_models()
    if not installed:
        raise HTTPException(503, "No installed Ollama models are available")
    approved = approved_models()
    models = []
    for name, revision in sorted(installed.items()):
        config = model_configuration(name, revision)
        models.append({"name": name, "approved": name in approved, "config": config,
                       "config_key": configuration_key(config)})
    return {"default_model": model_tag(DEFAULT_MODEL), "models": models}


async def answer_request(req, emit, metrics):
    emit("progress", "searching")
    query = req.query
    try:
        cutoff = requested_date(query)
    except ValueError as error:
        raise HTTPException(422, "Use a valid as-of date in YYYY-MM-DD format, today or earlier.") from error

    async def read_scope():
        scope = await load_index_scope(req.token)
        if getattr(req, "source_document_ids", None) is not None:
            scope = scope.restrict_documents(set(req.source_document_ids))
        return historical_scope(scope, cutoff) if cutoff else scope

    if req.model and model_tag(req.model) not in approved_models():
        raise HTTPException(400, "This model is not approved for document Ask")
    requested_model = model_tag(req.model) if req.model else None
    cacheable = bool(req.rbac.user_id and not req.verify_claim
                     and not req.conversation_context and not req.redact_personal_data
                     and not getattr(req, "provider", None) and not getattr(req, "fallback_provider", None)
                     and getattr(req, "source_document_ids", None) is None
                     and not getattr(req, "thinking", False) and not getattr(req, "personal_instructions", ""))
    key = digest([semantic_question(query), req.rbac.model_dump(), req.versioned_search, str(cutoff) if cutoff else None, requested_model])
    cached = _answers.get(key) if cacheable else None
    if cached and perf_counter() - cached.created >= 300:
        _answers.pop(key)
        cached = None
    exact = bool(cached and cached.query == query)
    scope, intent, vectors, models = await asyncio.gather(
        read_scope(), asyncio.to_thread(resolve_version_filter, query),
        query_vectors(query) if not exact else asyncio.sleep(0),
        installed_ollama_models() if cacheable else asyncio.sleep(0, result={}),
    )
    tags = {model_tag(DEFAULT_MODEL), model_tag(FALLBACK_MODEL), requested_model}
    models = {name: revision for name, revision in models.items() if name in tags}
    fingerprint = digest([scope.model_dump(mode="json"), models, intent.versions, intent.compare]) if models else None
    vector = tuple(vectors[0]) if vectors is not None else ()
    if (
        fingerprint and cached and cached.fingerprint == fingerprint
        and (cached.query == query or query_similarity(vector, cached.vector) >= 0.98)
    ):
        versions = cached.response.context_document_versions
        try:
            current = await authorize_document_context(req.token, sorted(versions))
        except (httpx.HTTPError, ValueError) as error:
            raise HTTPException(503, "Document authorization is unavailable") from error
        if current == versions:
            metrics.update(resolved_version=cached.version, top_rerank_score=cached.score, cache_hit=True,
                           semantic_cache_hit=cached.query != query)
            emit("context", versions)
            emit("token", cached.response.answer)
            return cached.response.model_copy(update={"cache_hit": True})
        _answers.pop(key, None)
    if exact:
        vectors = await query_vectors(query)
        vector = tuple(vectors[0]) if vectors is not None else ()
    rbac = RBACContext(
        org_id=req.rbac.org_id, workspace_id=req.rbac.workspace_id,
        department_id=req.rbac.department_id, department_ids=req.rbac.department_ids or [req.rbac.department_id],
        role_id=req.rbac.role_id, is_owner=req.rbac.is_owner,
        allowed_role_ids=req.rbac.allowed_role_ids or [req.rbac.role_id], index_scope=scope,
    )
    ids = list(scope.revisions)
    plan = await asyncio.to_thread(make_plan, rbac, intent, ids)
    metrics["resolved_version"] = plan.resolved
    result = await run_text_pipeline(
        query, rbac, req.token, plan=plan, vectors=vectors, emit=emit,
        metrics=metrics, verify_claim=req.verify_claim, historical=cutoff is not None, selected_model=requested_model,
        stream_tokens=req.stream and not req.redact_personal_data,
        **({"provider": req.provider} if getattr(req, "provider", None) else {}),
        **({"fallback_provider": req.fallback_provider} if getattr(req, "fallback_provider", None) else {}),
        **({"thinking": True} if getattr(req, "thinking", False) else {}),
        **({"personal_instructions": req.personal_instructions} if getattr(req, "personal_instructions", "") else {}),
    )
    if cutoff and not (result.get("has_answer") or result.get("conflict")):
        result["unsupported_reason"] = "historical_evidence_unavailable"
        result["answer"] = (
            f"I could not find enough evidence for {cutoff} in the retained editions you can access. "
            "Earlier copies may no longer be available."
        )
    if VISUAL_ENABLED and not req.verify_claim and not cutoff and not (result.get("has_answer") or result.get("conflict")):
        # Scans may have no text points. Apply the same version intent to
        # authorized filenames before the visual service scores any pages.
        rows = []
        for doc_id in ids:
            name = scope.filenames.get(doc_id) or doc_id
            match = VERSION.search(name)
            rows.append(dict(document_id=doc_id, doc_family_id=family_id(name),
                             version_num=version_number(match[1]) if match else None,
                             created_at=scope.created_at.get(doc_id)))
        if intent.versions:
            ids = [row["document_id"] for row in rows if row["version_num"] in intent.versions]
        elif not intent.compare:
            ids = sorted(latest_ids(row for row in rows if row["document_id"] not in scope.supersession.values()))
        answer = await visual_fallback(req, rbac, ids, result, intent.compare)
    else:
        answer = AskResponse(**result)
    actual_model = model_tag(answer.model)
    stable_runtime = False
    if models and answer.pipeline == "text" and result.get("_standard_generation") and actual_model in models:
        current_models = await installed_ollama_models()
        stable_runtime = all(current_models.get(name) == models.get(name) for name in tags if name)
        if stable_runtime:
            answer.model_config_key = configuration_key(model_configuration(actual_model, models[actual_model]))
    if (
        fingerprint and stable_runtime and answer.has_answer and not answer.conflict and not answer.unsupported_sentences
        and answer.context_document_versions
    ):
        _answers[key] = CachedAnswer(
            perf_counter(), answer, metrics["resolved_version"], metrics["top_rerank_score"],
            fingerprint, query, vector,
        )
        if len(_answers) > 256:
            _answers.popitem(last=False)
    return answer


class RecapMessage(BaseModel):
    role: Literal["user", "assistant"]
    text: str = Field(min_length=1, max_length=2800)


class RecapRequest(BaseModel):
    messages: list[RecapMessage] = Field(min_length=1, max_length=64)
    previous: str = Field(default="", max_length=3000)
    final: bool = True


@app.post("/conversation/recap", dependencies=[Depends(require_backend_service_key)])
async def recap_conversation(req: RecapRequest):
    messages = [message.model_dump() for message in req.messages]
    if len(json.dumps(messages, ensure_ascii=False, separators=(",", ":")).encode()) > 7100:
        raise HTTPException(400, "Chat recap input is too large")
    try:
        answer = await asyncio.to_thread(summarize_conversation, messages, req.previous, req.final)
    except (LLMModelUnavailable, httpx.HTTPError) as error:
        raise HTTPException(503, "The local recap model is unavailable") from error
    if not answer or answer.upper() == NO_DOCUMENT_ANSWER:
        raise HTTPException(502, "The local recap model returned no summary")
    return {"answer": answer}


async def research_request(req, emit, metrics):
    emit("progress", "research_plan")
    scope, intent, vectors, steps = await asyncio.gather(
        load_index_scope(req.token), asyncio.to_thread(resolve_version_filter, req.query),
        query_vectors(req.query), asyncio.to_thread(research_subqueries, req.query),
    )
    if req.source_document_ids is not None:
        scope = scope.restrict_documents(set(req.source_document_ids))
    rbac = RBACContext(
        org_id=req.rbac.org_id, workspace_id=req.rbac.workspace_id,
        department_id=req.rbac.department_id, department_ids=req.rbac.department_ids or [req.rbac.department_id],
        role_id=req.rbac.role_id, is_owner=req.rbac.is_owner,
        allowed_role_ids=req.rbac.allowed_role_ids or [req.rbac.role_id], index_scope=scope,
    )
    plan = await asyncio.to_thread(make_plan, rbac, intent, list(scope.revisions))
    metrics["resolved_version"] = plan.resolved
    result = await run_text_pipeline(req.query, rbac, req.token, plan=plan, vectors=vectors,
                                     emit=emit, metrics=metrics, research_steps=steps,
                                     selected_model=req.model, provider=req.provider,
                                     fallback_provider=req.fallback_provider, thinking=req.thinking,
                                     personal_instructions=req.personal_instructions,
                                     stream_tokens=req.stream and not req.redact_personal_data)
    return AskResponse(**result)


@app.post('/ask', response_model=AskResponse)
async def ask(req: AskRequest, _service_key: None = Depends(require_backend_service_key)):
    return await _run_ask(req, answer_request)


@app.post('/research', response_model=AskResponse)
async def research(req: AskRequest, _service_key: None = Depends(require_backend_service_key)):
    return await _run_ask(req, research_request)


async def _run_ask(req, runner):
    if not req.token:
        raise HTTPException(401, "Authentication token is required")
    if not req.internal_search or req.web_context:
        raise HTTPException(400, "Ask requires workspace document sources and cannot use web context.")
    started = perf_counter()
    metrics = dict(request_id=req.request_id, resolved_version=None, retrieved_count=0,
                   top_rerank_score=None, ttft_ms=None, cache_hit=False)
    loop = asyncio.get_running_loop()
    events = asyncio.Queue()
    closed = False

    def emit(kind, data):
        if closed:
            raise asyncio.CancelledError()
        if kind == "token" and metrics["ttft_ms"] is None:
            metrics["ttft_ms"] = round((perf_counter() - started) * 1000)
        if req.stream and not (req.redact_personal_data and kind in {"context", "token"}):
            loop.call_soon_threadsafe(events.put_nowait, (kind, data))

    async def execute():
        outcome = 'error'
        try:
            answer = answer_for_assistant if req.assistant else runner
            result = await answer(req, emit, metrics)
            if (result.has_answer or result.conflict) and metrics["ttft_ms"] is None:
                emit("context", result.context_document_versions)
                emit("token", result.answer)
            outcome = 'conflict' if result.conflict else 'answer' if result.has_answer else 'not_found'
            return result
        except asyncio.CancelledError:
            outcome = 'cancelled'
            raise
        finally:
            elapsed = perf_counter() - started
            score = None if metrics['cache_hit'] else metrics['top_rerank_score']
            observe_ask(outcome, elapsed, score)
            metrics["total_latency_ms"] = round(elapsed * 1000)
            logging.getLogger("uvicorn.error").info("RAG %s", json.dumps(metrics))

    if not req.stream:
        return await execute()

    async def produce():
        try:
            result = await execute()
            emit("citations", result.model_dump(mode="json"))
        except Exception as exc:
            logger.exception("Ask stream failed request_id=%s", req.request_id)
            emit("error", exc.detail if isinstance(exc, HTTPException) else "Document search failed.")

    async def stream():
        nonlocal closed
        task = asyncio.create_task(produce())
        try:
            while True:
                kind, data = await events.get()
                yield f"event: {kind}\ndata: {json.dumps(data)}\n\n"
                if kind in {"citations", "error"}:
                    break
        finally:
            closed = True
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


async def visual_fallback(req, rbac, selected_ids, text_result, compare):
    query = req.query
    index_scope = rbac.index_scope
    rbac_dict = {**rbac.model_dump(), "index_scope": index_scope}
    score = text_result.get('_top_rerank_score')
    low_text_confidence = (
        not text_result.get('has_answer') and not text_result.get('conflict')
    ) or (score is not None and score < RERANKER_MIN_SCORE)
    if low_text_confidence:
        visual_available = await asyncio.to_thread(has_visual_docs, rbac_dict, selected_ids)
        if visual_available:
            visual_scope = rbac_dict.copy()
            if index_scope is not None:
                visual_scope['index_scope'] = index_scope.model_copy(update={
                    'revisions': {key: value for key, value in index_scope.revisions.items() if key in selected_ids},
                    'editions': {key: value for key, value in index_scope.editions.items() if key in selected_ids},
                    'filenames': {key: value for key, value in index_scope.filenames.items() if key in selected_ids},
                })
            try:
                await unload_ollama_model(text_result.get('model') or DEFAULT_MODEL)
                visual_result = await run_visual_pipeline(
                    query, visual_scope, req.token, version_hint=None if compare else req.query,
                )
                if visual_result.get('has_answer') or visual_result.get('conflict'):
                    unified = await synthesize_visual_findings(query, text_result, visual_result)
                    if unified is not None:
                        return AskResponse(**unified)
                    return AskResponse(
                        answer=visual_result['answer'],
                        sources=visual_result['sources'],
                        model=visual_result['model'],
                        has_answer=visual_result['has_answer'],
                        conflict=visual_result.get('conflict', False),
                        pipeline='visual',
                        context_document_versions=visual_result.get('context_document_versions', {}),
                    )
            except httpx.TimeoutException as error:
                raise HTTPException(504, 'Visual answering timed out. Try again.') from error
            except (httpx.HTTPError, HTTPException) as error:
                logger.warning('Visual fallback failed (%s)', type(error).__name__)

    return AskResponse(
        answer=text_result['answer'],
        sources=text_result['sources'],
        model=text_result['model'],
        has_answer=text_result['has_answer'],
        unsupported_reason=text_result.get('unsupported_reason'),
        conflict=text_result.get('conflict', False),
        unsupported_sentences=text_result.get('unsupported_sentences', []),
        pipeline=text_result['pipeline'],
        context_document_versions=text_result.get('context_document_versions', {}),
    )


class RelatedDocumentsRequest(BaseModel):
    document_id: str
    rbac: RBACInfo
    token: str


@app.post('/related-documents', dependencies=[Depends(require_backend_service_key)])
async def related_documents(req: RelatedDocumentsRequest):
    from retrieval.related import related_document_ids

    scope = await load_index_scope(req.token)
    if req.document_id not in scope.revisions:
        raise HTTPException(404, "Document not found")
    rbac = RBACContext(
        **req.rbac.model_dump(exclude_none=True), index_scope=scope,
    )
    ids = await asyncio.to_thread(related_document_ids, rbac, req.document_id)
    latest = await authorize_document_context(req.token, [req.document_id, *ids])
    current = scope.current(latest)
    if req.document_id not in current:
        raise HTTPException(404, "Document not found")
    return {"document_ids": [doc for doc in ids if doc in current],
            "context_document_versions": current}


class ExtractRequest(BaseModel):
    document_ids: list[Annotated[str, StringConstraints(min_length=1, max_length=100)]] = Field(min_length=2, max_length=6)
    fields: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]] = Field(min_length=1, max_length=6)
    rbac: RBACInfo
    token: str


@app.post('/extract-table', dependencies=[Depends(require_backend_service_key)])
async def extract_table(req: ExtractRequest):
    from generation.extraction import extract_cells

    ids = req.document_ids
    if len(set(ids)) != len(ids) or len({item.casefold() for item in req.fields}) != len(req.fields):
        raise HTTPException(400, "Choose distinct documents and fields")
    scope = await load_index_scope(req.token)
    if any(doc not in scope.revisions for doc in ids):
        raise HTTPException(404, "A selected document is unavailable")
    initial = scope.current(await authorize_document_context(req.token, ids))
    if set(initial) != set(ids):
        raise HTTPException(409, "Document access or editions changed")
    rbac = RBACContext(**req.rbac.model_dump(exclude_none=True), index_scope=scope)
    queries = await asyncio.gather(*(query_vectors(field) for field in req.fields))
    rows = []
    for doc in ids:
        groups = await asyncio.gather(*[
            asyncio.to_thread(hybrid_retrieve, field, rbac, top_k=6, document_ids=[doc], vectors=vectors)
            for field, vectors in zip(req.fields, queries, strict=True)
        ])
        ranked = await asyncio.gather(*[
            asyncio.to_thread(rerank, field, candidates, top_n=2)
            for field, candidates in zip(req.fields, groups, strict=True)
        ])
        chunks = {}
        for index in range(2):
            for group in ranked:
                if index < len(group) and group[index].document_id == doc:
                    chunks.setdefault(group[index].chunk_id, group[index])
        if await authorize_document_context(req.token, ids) != initial:
            raise HTTPException(409, "Document access or editions changed")
        # Bound per-model-call input while keeping one high rank per field.
        selected = list(chunks.values())[:6]
        rows.append({"document_id": doc, "cells": await asyncio.to_thread(extract_cells, req.fields, selected)})
    if await authorize_document_context(req.token, ids) != initial:
        raise HTTPException(409, "Document access or editions changed")
    return {"rows": rows, "context_document_versions": initial}


@app.post('/compare', response_model=CompareResponse)
async def compare_files(req: CompareRequest, _service_key: None = Depends(require_backend_service_key)):
    if len(set(req.document_ids)) != 2 or any(not document_id for document_id in req.document_ids):
        raise HTTPException(status_code=400, detail='Choose two different documents')
    try:
        index_scope = await load_index_scope(req.token) if req.versioned_search else None
        initial_access = await authorize_document_context(req.token, req.document_ids)
    except (httpx.HTTPError, ValueError) as error:
        raise HTTPException(status_code=503, detail='Document authorization is unavailable') from error
    if set(initial_access) != set(req.document_ids):
        raise HTTPException(status_code=403, detail='Both documents must be accessible')

    department_ids = req.rbac.department_ids or [req.rbac.department_id]
    allowed_role_ids = req.rbac.allowed_role_ids or [req.rbac.role_id]
    rbac = RBACContext(
        org_id=req.rbac.org_id,
        workspace_id=req.rbac.workspace_id,
        department_id=req.rbac.department_id,
        department_ids=department_ids,
        role_id=req.rbac.role_id,
        is_owner=req.rbac.is_owner,
        allowed_role_ids=allowed_role_ids,
        index_scope=index_scope,
    )
    selected = []
    candidates_by_document = await asyncio.gather(*(
        asyncio.to_thread(
            hybrid_retrieve,
            query=req.query,
            rbac=rbac,
            top_k=40,
            rrf_candidate_k=80,
            document_ids=[document_id],
        )
        for document_id in req.document_ids
    ))
    if any(not chunks for chunks in candidates_by_document):
        raise HTTPException(
            status_code=422,
            detail='Searchable text was not found in both documents. Scanned or image-only PDFs need OCR before they can be compared.',
        )
    structured_rows = all(
        all(chunk.structure_type == 'table' and chunk.sheet_name for chunk in document_chunks)
        for document_chunks in candidates_by_document
    )
    generated = None
    if structured_rows:
        payloads = await asyncio.to_thread(
            fetch_authorized_chunks, rbac, document_ids=req.document_ids,
        )
        tabular_payloads = [payload for payload in payloads if payload.get('file_type') in {'xlsx', 'csv'}]
        if tabular_payloads and all(
            any(payload.get('document_id') == document_id for payload in tabular_payloads)
            for document_id in req.document_ids
        ):
            spreadsheet_chunks = [RetrievedChunk(
                chunk_id=str(payload.get('chunk_id', '')),
                document_id=payload.get('document_id', ''),
                filename=payload.get('filename', ''),
                page_num=payload.get('page_num', 0),
                text=payload.get('text', ''),
                parent_id=payload.get('parent_id'),
                parent_text=payload.get('parent_text', ''),
                section_title=payload.get('section_title'),
                structure_type=payload.get('structure_type', 'table'),
                context=payload.get('context', ''),
                score=0.0,
                sheet_name=payload.get('sheet_name'),
                cell_range=payload.get('cell_range'),
                coordinates=payload.get('coordinates'),
                word_coordinates=payload.get('word_coordinates'),
                source='structured',
            ) for payload in tabular_payloads]
            generated = await asyncio.to_thread(
                compare_spreadsheet_rows, req.document_ids, spreadsheet_chunks,
            )
            if not (generated['shared_points'] or generated['differences']):
                generated = None

    if generated is None:
        for document_chunks in candidates_by_document:
            ranked = await asyncio.to_thread(rerank, query=req.query, chunks=document_chunks, top_n=4)
            selected.extend(ranked[:4])
        generated = await asyncio.to_thread(generate_comparison, req.query, selected)
    generated.setdefault('review_pairs', [])
    if not any(generated[key] for key in ('shared_points', 'differences', 'conflicting_claims')):
        context_chunks = generated.get('context_chunks', [])
        document_chunks = {
            document_id: [
                (index, chunk) for index, chunk in enumerate(context_chunks, start=1)
                if chunk.document_id == document_id
            ]
            for document_id in req.document_ids
        }
        if all(document_chunks[document_id] for document_id in req.document_ids):
            left_source, left_chunk = document_chunks[req.document_ids[0]][0]
            right_source, right_chunk = document_chunks[req.document_ids[1]][0]
            generated['review_pairs'] = [{
                'left_source': left_source,
                'left_quote': left_chunk.text,
                'right_source': right_source,
                'right_quote': right_chunk.text,
            }]
    pairs = generated['shared_points'] + generated['differences'] + generated['conflicting_claims']
    pairs.extend(generated['review_pairs'])
    used_sources = sorted({
        source_num for pair in pairs for source_num in (pair['left_source'], pair['right_source'])
    })
    latest_access = await authorize_document_context(req.token, req.document_ids)
    if any(latest_access.get(document_id) != initial_access[document_id] for document_id in req.document_ids):
        raise HTTPException(status_code=409, detail='Document access changed during comparison. Run it again.')
    chunks = generated['context_chunks']
    sources = [
        {
            'id': chunks[source_num - 1].chunk_id,
            'document_id': chunks[source_num - 1].document_id,
            'filename': chunks[source_num - 1].filename,
            'page': chunks[source_num - 1].page_num,
            'source_num': source_num,
            'sheet_name': chunks[source_num - 1].sheet_name,
            'excerpt': chunks[source_num - 1].text,
            'type': 'text',
        }
        for source_num in used_sources
    ]
    return CompareResponse(
        shared_points=generated['shared_points'],
        differences=generated['differences'],
        conflicting_claims=generated['conflicting_claims'],
        review_pairs=generated['review_pairs'],
        sources=sources,
        model=generated['model'],
        context_document_versions=latest_access,
    )


@app.post('/ingest')
async def ingest(
    _service_key: None = Depends(require_backend_service_key),
    rbac: str = Form(...),
    document_id: str = Form(...),
    token: str = Form(''),
    file: UploadFile = File(...),
    index_version: uuid.UUID | None = Form(None),
    staged: bool = Form(False),
    allow_visual_fallback: bool = Form(False),
    created_at: str | None = Form(None),
):
    '''
    Document ingestion pipeline:

      ingest_document  ->  chunk_document  ->  embed_and_upsert

    The file is parsed, chunked, embedded, and upserted into Qdrant with the
    user's RBAC metadata attached. Staged points become searchable when the
    background worker publishes the completed attempt.
    '''
    try:
        rbac_info = RBACInfo.model_validate_json(rbac)
        document_id = str(uuid.UUID(document_id))
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail='Invalid RBAC metadata') from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail='Invalid document ID') from exc
    if staged and not index_version:
        raise HTTPException(status_code=422, detail='Staged ingestion requires an index version')

    filename = os.path.basename((file.filename or 'upload').replace('\\', '/'))
    progress_endpoint = (
        f'/ai/ingestion-jobs/{document_id}/progress'
        if staged else f'/ai/documents/{document_id}/progress'
    )
    attempt = {'attempt': str(index_version)} if staged else {}

    try:
        visual_indexed = False
        visual_warning = None
        visual_failed_pages = []

        async def update_document(stage: str, progress: int, chunk_count=None):
            details = {'stage': stage, 'progress': progress}
            if chunk_count is not None:
                details['chunk_count'] = chunk_count
            await report_progress(
                token,
                progress_endpoint,
                **attempt,
                **details,
            )

        await update_document('Saving uploaded file', 10)
        max_ingest_bytes = int(os.getenv('MAX_INGEST_FILE_BYTES', str(50 * 1024 * 1024)))
        if max_ingest_bytes <= 0:
            raise ValueError('MAX_INGEST_FILE_BYTES must be a positive integer')
        with tempfile.TemporaryDirectory() as temp_dir:
            file_path = Path(temp_dir) / f'{uuid.uuid4()}{Path(filename).suffix}'
            total_bytes = 0
            with open(file_path, 'wb') as out:
                while chunk := await file.read(1024 * 1024):
                    total_bytes += len(chunk)
                    if total_bytes > max_ingest_bytes:
                        raise HTTPException(
                            status_code=413,
                            detail=f'File exceeds the {max_ingest_bytes:,} byte ingestion limit (MAX_INGEST_FILE_BYTES).',
                        )
                    out.write(chunk)

            # --- Step 1: parse the uploaded file into pages ---
            await update_document('Parsing document pages', 20)
            ingest_result = await asyncio.to_thread(ingest_document, str(file_path), filename=filename)
            page_count = len(ingest_result.pages)
            visual_page_nums = [
                page.page_num for page in ingest_result.pages
                if page.routing_method == 'visual'
            ] if ingest_result.file_type == FileType.PDF else []
            needs_visual_index = bool(visual_page_nums)
            logger.debug(
                'Parsed %s pages of %s, visual indexing required: %s',
                page_count, ingest_result.file_type.value, needs_visual_index,
            )
            await update_document(
                f'Parsed {page_count} page(s)',
                35,
            )

            # --- Step 1b: scanned/image-only PDFs are also visual-indexed ---
            if needs_visual_index and not VISUAL_ENABLED:
                visual_warning = 'Image-only pages without OCR text were omitted in this deployment.'
                visual_failed_pages = [
                    {'page_num': number, 'reason': 'Visual indexing is disabled'}
                    for number in visual_page_nums
                ]
            if needs_visual_index and VISUAL_ENABLED:
                await update_document(
                    'Routing scanned pages to the visual pipeline (ColPali)',
                    40,
                )
                visual_rbac = {
                    'org_id':        rbac_info.org_id,
                    'workspace_id':  rbac_info.workspace_id,
                    'department_id': rbac_info.department_id,
                    'allowed_role_ids': rbac_info.allowed_role_ids or [rbac_info.role_id],
                    'uploaded_by':   rbac_info.user_id
                                     or 'user-' + str(uuid.uuid4())[:8],
                }
                try:
                    visual_timeout = min(
                        max(
                            float(os.getenv('VISUAL_INGEST_MIN_TIMEOUT', '120')),
                            float(os.getenv('VISUAL_INGEST_SECONDS_PER_PAGE', '10')) * page_count,
                        ),
                        float(os.getenv('VISUAL_INGEST_TIMEOUT', '600')),
                    )
                    # The visual service runs in its own container, so the
                    # temp file_path is not shared — forward the bytes
                    # as multipart (the /visual/ingest contract is
                    # rbac + document_id Form fields plus the file upload).
                    async with httpx.AsyncClient(timeout=visual_timeout) as visual_client:
                        visual_response = await visual_client.post(
                            f'{VISUAL_SERVICE_URL}/visual/ingest',
                            headers={'x-ekip-service-key': AI_SERVICE_API_KEY},
                            data={
                                'rbac':        json.dumps(visual_rbac),
                                'document_id': document_id,
                                'page_nums': ','.join(str(number) for number in visual_page_nums),
                                **({'index_version': str(index_version)} if index_version else {}),
                                **({'staged': 'true'} if staged else {}),
                            },
                            files={
                                'file': (
                                    filename,
                                    await asyncio.to_thread(file_path.read_bytes),
                                    'application/pdf',
                                ),
                            },
                        )
                        visual_response.raise_for_status()
                        visual_payload = visual_response.json()
                        pages_indexed = visual_payload.get('pages_upserted', 0)
                        visual_indexed = pages_indexed > 0
                        indexed_pages = visual_payload.get('indexed_pages')
                        if indexed_pages is None:
                            indexed_pages = visual_page_nums[:pages_indexed]
                        visual_failed_pages = visual_payload.get('failed_pages', [])
                        reported_failed_nums = {
                            failure.get('page_num') for failure in visual_failed_pages
                        }
                        missing_pages = set(visual_page_nums) - set(indexed_pages) - reported_failed_nums
                        visual_failed_pages.extend(
                            {'page_num': page_num, 'reason': 'No indexing result returned'}
                            for page_num in sorted(missing_pages)
                        )
                        if visual_failed_pages:
                            failure_summary = ', '.join(
                                f"{failure['page_num']} ({failure.get('reason', 'unknown')})"
                                for failure in visual_failed_pages
                            )
                            visual_warning = f'Visual indexing failed for page(s): {failure_summary}.'
                        if not visual_indexed:
                            visual_warning = visual_warning or 'Visual ingest failed to index any pages.'
                        logger.debug('Visual ingestion indexed %s pages', pages_indexed)
                except Exception as exc:
                    visual_failed_pages = [
                        {'page_num': page_num, 'reason': 'Visual service unavailable'}
                        for page_num in visual_page_nums
                    ]
                    failed_page_list = ', '.join(str(page_num) for page_num in visual_page_nums)
                    visual_warning = f'Visual ingest failed for page(s): {failed_page_list}.'
                    logger.warning('Visual ingestion failed (%s)', type(exc).__name__)

            visual_required = (
                (index_version is not None and not allow_visual_fallback)
                or (staged and ingest_result.is_scanned_or_empty)
            )
            if VISUAL_ENABLED and visual_warning and visual_required:
                raise HTTPException(status_code=502, detail=visual_warning)

            # The backend saves warnings on the document even when text indexing succeeds.
            failed_by_page = {
                failure.get('page_num'): failure for failure in visual_failed_pages
            }
            page_routing = []
            if ingest_result.file_type == FileType.PDF:
                for page in ingest_result.pages:
                    route = page.routing_method
                    failed = failed_by_page.get(page.page_num) if route == 'visual' else None
                    if route == 'visual':
                        status = 'failed' if failed else 'indexed'
                    elif page.char_count < 20 and page.routing_warning:
                        status = 'empty'
                    else:
                        status = 'searchable'
                    page_routing.append({
                        'page_num': page.page_num,
                        'route': route,
                        'status': status,
                        **({'warning': page.routing_warning} if page.routing_warning else {}),
                        **({'error': failed.get('reason', 'Visual indexing failed')} if failed else {}),
                    })
            routing_record = '; '.join(
                f"{item['page_num']}={item['route']}/{item['status']}"
                + (f"({item['error']})" if item.get('error') else '')
                + (f"[{item['warning']}]" if item.get('warning') else '')
                for item in page_routing
            )
            routing_summary = f'Page routing: {routing_record}.' if routing_record else None
            warning = ' '.join(filter(None, (
                visual_warning, ingest_result.warning, routing_summary,
            ))) or None

            # --- Steps 2-3: chunk + embed + upsert into Qdrant with RBAC ---
            from embeddings.service import embed_and_upsert
            from embeddings.rbac_schema import RBACMetadata

            allowed_role_ids = rbac_info.allowed_role_ids or [rbac_info.role_id]
            rbac_metadata = RBACMetadata(
                org_id       = rbac_info.org_id,
                workspace_id = rbac_info.workspace_id,
                department_id = rbac_info.department_id,
                allowed_role_ids = allowed_role_ids,
                uploaded_by  = rbac_info.user_id or 'user-' + str(uuid.uuid4())[:8],
            )

            await update_document('Splitting pages into searchable chunks', 45)
            chunks = await asyncio.to_thread(
                chunk_document, ingest_result, document_id=document_id, strategy=CHUNKING_STRATEGY,
            )
            await update_document(
                f'Created {len(chunks)} chunk(s)',
                60,
                chunk_count=len(chunks),
            )
            if not chunks and not visual_indexed:
                raise HTTPException(
                    status_code=422,
                    detail=warning or 'No searchable content was extracted from this document.',
                )
            if chunks and CONTEXTUAL_RETRIEVAL_ENABLED:
                from contextualization import contextualize_chunks

                await update_document(
                    f'Generating retrieval context for {len(chunks)} chunk(s)',
                    65,
                    chunk_count=len(chunks),
                )
                await asyncio.to_thread(contextualize_chunks, chunks)
            await update_document(
                f'Generating embeddings for {len(chunks)} chunk(s)',
                70,
                chunk_count=len(chunks),
            )
            await asyncio.to_thread(
                embed_and_upsert,
                chunks,
                rbac_metadata,
                progress_callback=lambda stage: report_progress_sync(
                    token,
                    progress_endpoint,
                    stage=stage,
                    progress=90,
                    chunk_count=len(chunks),
                    **attempt,
                ),
                **({'index_version': str(index_version)} if index_version else {}),
                created_at=created_at,
                **({'index_pending': True} if staged else {}),
            )

            return {
                'message': 'Document processed successfully',
                'document_id': document_id,
                'filename': ingest_result.filename,
                'chunk_count': len(chunks),
                'status': 'Indexed',
                'warning': warning,
                'page_routing': page_routing,
            }
    except HTTPException:
        raise
    except IngestionLimitExceeded as exc:
        logger.warning('Document ingestion rejected (%s)', exc)
        raise HTTPException(status_code=413, detail=str(exc)) from exc
    except Exception as exc:
        logger.error('Document ingestion failed (%s)', type(exc).__name__)
        raise HTTPException(status_code=500, detail='Document indexing failed') from exc


@app.post('/spreadsheet/query', dependencies=[Depends(require_backend_service_key)])
async def spreadsheet_query(
    file: UploadFile = File(...),
    sheet: str | None = Form(None, max_length=255),
    sql: str | None = Form(None, max_length=4000),
):
    content = await file.read(MAX_SPREADSHEET_QUERY_BYTES + 1)
    try:
        return await asyncio.to_thread(query_spreadsheet, content, file.filename or "", sheet, sql)
    except SpreadsheetQueryError as error:
        raise HTTPException(422, str(error)) from error


@app.post('/preview')
async def preview(
    file: UploadFile = File(...),
    _service_key: None = Depends(require_backend_service_key),
):
    filename = os.path.basename((file.filename or 'upload').replace('\\', '/'))
    file_type = Path(filename).suffix.lower()
    if file_type not in {'.docx', '.xlsx', '.csv', '.txt', '.pptx', '.md', '.markdown'}:
        raise HTTPException(status_code=415, detail='Preview supports DOCX, XLSX, CSV, TXT, PPTX, and Markdown files')

    content = await file.read(50 * 1024 * 1024 + 1)
    if len(content) > 50 * 1024 * 1024:
        raise HTTPException(status_code=413, detail='File exceeds the 50 MB preview limit')

    try:
        with tempfile.TemporaryDirectory() as temp_dir:
            file_path = Path(temp_dir) / f'{uuid.uuid4()}{file_type}'
            file_path.write_bytes(content)
            result = ingest_document(str(file_path), filename=filename)

        return {
            'filename': result.filename,
            'file_type': result.file_type.value,
            'pages': [
                {'page_num': page.page_num, 'text': page.text}
                for page in result.pages
            ],
            'warning': result.warning,
        }
    except ValueError as exc:
        raise HTTPException(status_code=422, detail='File could not be previewed') from exc
    except Exception as exc:
        logger.warning('Document preview failed (%s)', type(exc).__name__)
        raise HTTPException(status_code=422, detail='File could not be previewed') from exc


@app.post('/preview/pdf-page-image')
async def preview_pdf_page_image(
    file: UploadFile = File(...),
    page_num: int = Form(..., ge=1),
    _service_key: None = Depends(require_backend_service_key),
):
    if Path(file.filename or '').suffix.lower() != '.pdf':
        raise HTTPException(status_code=415, detail='Page images require a PDF')
    content = await file.read(50 * 1024 * 1024 + 1)
    if len(content) > 50 * 1024 * 1024:
        raise HTTPException(status_code=413, detail='File exceeds the 50 MB preview limit')
    try:
        import pymupdf
        from ingestion.parsers.pdf_parser import check_pdf_render_pixels

        with pymupdf.open(stream=content, filetype='pdf') as document:
            if page_num > len(document):
                raise HTTPException(status_code=404, detail='PDF page not found')
            check_pdf_render_pixels(document[page_num - 1], 144)
            image = document[page_num - 1].get_pixmap(dpi=144, alpha=False).tobytes('jpeg')
        return Response(image, media_type='image/jpeg', headers={'Cache-Control': 'private, no-store'})
    except HTTPException:
        raise
    except IngestionLimitExceeded as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc
    except Exception as exc:
        logger.warning('PDF page rendering failed (%s)', type(exc).__name__)
        raise HTTPException(status_code=422, detail='PDF page could not be rendered') from exc
