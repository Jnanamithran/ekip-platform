const API_URL = import.meta.env.VITE_API_URL;

if (!API_URL) {
    console.error(
        'VITE_API_URL is not set -- add it to apps/frontend/.env (see .env.example).'
    );
}

const REFRESH_KEY = 'ekip_refresh_token';
const DRIVE_PROOF_KEY = 'ekip-drive-proof';

let accessToken = null;

export function getAccessToken() {
  return accessToken;
}

export function getRefreshToken() {
    return localStorage.getItem(REFRESH_KEY);
}

function setTokens({ access_token, refresh_token }) {
    accessToken = access_token;
    if (refresh_token) localStorage.setItem(REFRESH_KEY, refresh_token);
}

function clearTokens() {
    accessToken = null;
    localStorage.removeItem(REFRESH_KEY);
    globalThis.sessionStorage?.removeItem(DRIVE_PROOF_KEY);
}

async function parseJsonSafe(res) {
    try {
        return await res.json();
    } catch {
        return null;
    }
}

let refreshPromise = null;

async function refreshAccessToken() {
    if (refreshPromise) return refreshPromise;

    const rotateToken = async () => {
        let refreshToken = getRefreshToken();
        if (!refreshToken) {
            accessToken = null;
            throw new Error('No refresh token available');
        }

        const refresh = (token) => fetch(API_URL + '/auth/refresh', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ refresh_token: token }),
        });

        let res = await refresh(refreshToken);
        if (!res.ok) {
            const currentToken = getRefreshToken();
            if (currentToken && currentToken !== refreshToken) {
                refreshToken = currentToken;
                res = await refresh(refreshToken);
            }
        }

        const currentToken = getRefreshToken();
        if (!res.ok || currentToken !== refreshToken) {
            if (currentToken === refreshToken) clearTokens();
            throw new Error('Session expired -- please log in again.');
        }

        const data = await res.json();
        if (getRefreshToken() !== refreshToken) {
            throw new Error('Session changed -- please try again.');
        }
        setTokens(data);
        return data.access_token;
    };

    const locks = globalThis.navigator?.locks;
    refreshPromise = locks ? locks.request(REFRESH_KEY, rotateToken) : rotateToken();

    try {
        return await refreshPromise;
    } finally {
        refreshPromise = null;
    }
}

/**
 * Fetch wrapper for every protected call. On a 401, refreshes once and
 * retries the original request once -- never more than one retry.
 */
export async function apiFetch(path, options = {}) {
    const doFetch = (token) =>
        fetch(API_URL + path, {
            ...options,
            headers: {
                ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
                ...(token ? { Authorization: 'Bearer ' + token } : {}),
                ...options.headers,
            },
        });

    let res = await doFetch(accessToken);

    if (res.status === 401 && path !== '/auth/refresh') {
        const newToken = await refreshAccessToken();
        res = await doFetch(newToken);
    }

    if (res.ok && options.onEvent && res.headers.get('content-type')?.includes('text/event-stream')) {
        return readAnswerEvents(res, options.onEvent);
    }
    const data = await parseJsonSafe(res);
    if (!res.ok) {
        if ((res.status === 403 || ["MODEL_UNAVAILABLE", "ROLE_CHANGED"].includes(data?.code)) &&
            !path.startsWith('/api/me/')) window.dispatchEvent(new Event('ekip:revalidate'));
        throw Object.assign(new Error(data?.error ?? 'Request failed (' + res.status + ')'), {
            status: res.status,
            code: data?.code,
        });
    }
    return data;
}


export async function startSso(connection) {
    if (!/^[a-z0-9-]{1,40}$/.test(connection)) throw new Error("Enter a valid organization SSO code.");
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const proof = btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(proof));
    const challenge = [...new Uint8Array(digest)].map((part) => part.toString(16).padStart(2, "0")).join("");
    sessionStorage.setItem("ekip-sso-proof", JSON.stringify({ connection, proof }));
    window.location.assign(API_URL.replace(/\/$/, "") + "/sso/" + encodeURIComponent(connection) + "/start?challenge=" + challenge);
}

export async function completeSso(connection, ticket) {
    const saved = sessionStorage.getItem("ekip-sso-proof");
    sessionStorage.removeItem("ekip-sso-proof");
    const request = saved ? JSON.parse(saved) : null;
    if (request?.connection !== connection) throw new Error("Start single sign-on again from this browser tab.");
    const response = await fetch(API_URL.replace(/\/$/, "") + "/sso/" + encodeURIComponent(connection) + "/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ proof: request.proof, ticket }),
    });
    const data = await parseJsonSafe(response);
    if (!response.ok) throw new Error(data?.error || "Could not complete single sign-on.");
    setTokens(data);
}

export async function login(email, password, totpCode) {
    const res = await fetch(API_URL + '/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            email,
            password,
            ...(totpCode ? { totp_code: totpCode } : {}),
        }),
    });
    const data = await parseJsonSafe(res);
    if (!res.ok) {
        const err = new Error(data?.error ?? 'Login failed');
        if (data?.code) err.code = data.code;
        throw err;
    }
    setTokens(data);
    return data;
}


export async function logout() {
    const refresh_token = getRefreshToken();
    clearTokens();
    if (!refresh_token) return;
    try {
        await fetch(API_URL + '/auth/logout', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ refresh_token }),
        });
    } catch {
        // Tokens are already cleared client-side; a failed server-side
        // logout call isn't worth blocking the UI on.
    }
}


export async function getMe() {
    const data = await apiFetch('/auth/me');
    return data.user;
}

export async function changePassword(currentPassword, newPassword) {
    const data = await apiFetch('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
            current_password: currentPassword,
            new_password: newPassword,
        }),
    });
    setTokens(data);
    return data;
}

// Called once on app load if a refresh token already exists in
// localStorage -- rebuilds the in-memory access token, then fetches
// who the user is, so a page reload doesn't force a re-login.

export async function restoreSession() {
    await refreshAccessToken();
    return getMe();
}

export async function restoreBootstrap() {
    await refreshAccessToken();
    return getBootstrap();
}

export const getBootstrap = () => apiFetch('/api/me/bootstrap');
export const savePreferences = (changes) => apiFetch('/api/me/preferences', {
    method: 'PATCH', body: JSON.stringify(changes),
});


export async function registerOrganization(payload) {
    const res = await fetch(API_URL + '/organizations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    const data = await parseJsonSafe(res);
    if (!res.ok) throw new Error(data?.error ?? 'Could not create organization');
    return data;
}

// ---------------------------------------------------------------------------
// AI service API
// ---------------------------------------------------------------------------

/**
 * Ask a question using the full RAG pipeline (hybrid retrieval + rerank
 * + Ollama generation + citation extraction). Requires a valid JWT.
 *
 * Backend route: POST /ai/ask
 * Response: { answer, sources: [{ id, filename, page, excerpt }], model, has_answer }
 */
async function readAnswerEvents(res, onEvent) {
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) throw new Error('The answer stream ended early. Please retry.');
            buffer += value;
            let end;
            while ((end = buffer.indexOf('\n\n')) >= 0) {
                const [event, body] = buffer.slice(0, end).split('\n');
                buffer = buffer.slice(end + 2);
                const kind = event.slice(7);
                const data = JSON.parse(body.slice(6));
                if (kind === 'error') throw new Error(data);
                if (kind === 'citations') return data;
                onEvent(kind, data);
            }
        }
    } finally {
        reader.releaseLock();
    }
}

export async function askQuestion(query, requestId, conversationId, verifyClaim = false, options = {}) {
    const { research = false, settings, ...request } = options;
    return apiFetch('/ai/ask', {
        ...request,
        ...(request.onEvent && { headers: { ...request.headers, Accept: 'text/event-stream' } }),
        method: 'POST',
        body: JSON.stringify({
            query, request_id: requestId, conversation_id: conversationId,
            verify_claim: verifyClaim, ...(research && { research: true }),
            ...(settings && { ...settings, interactive: true }),
        }),
    });
}

export function classifyQuestionRoute(query, options = {}) {
    const { conversationHistory, ...fetchOptions } = options;
    return apiFetch('/ai/route/classify', {
        ...fetchOptions,
        method: 'POST',
        body: JSON.stringify({
            query,
            ...(conversationHistory?.length ? { conversation_history: conversationHistory } : {}),
        }),
    });
}

export async function getSavedPrompts() {
    return apiFetch('/ai/prompts');
}

export async function createSavedPrompt(prompt) {
    return apiFetch('/ai/prompts', { method: 'POST', body: JSON.stringify(prompt) });
}

export async function updateSavedPrompt(id, prompt) {
    return apiFetch('/ai/prompts/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify(prompt) });
}

export async function deleteSavedPrompt(id) {
    return apiFetch('/ai/prompts/' + encodeURIComponent(id), { method: 'DELETE' });
}

export async function getAskProgress(requestId, options = {}) {
    return apiFetch('/ai/ask/progress/' + encodeURIComponent(requestId), options);
}

export async function getAnswerHistory(conversationId) {
    const query = conversationId ? '?conversation_id=' + encodeURIComponent(conversationId) : '';
    return apiFetch('/ai/history' + query);
}

export async function getConversations() {
    return apiFetch('/ai/conversations');
}

export async function createConversation() {
    return apiFetch('/ai/conversations', { method: 'POST', body: JSON.stringify({}) });
}

export async function renameConversation(conversationId, title) {
    return apiFetch('/ai/conversations/' + encodeURIComponent(conversationId), {
        method: 'PATCH', body: JSON.stringify({ title }),
    });
}

export async function deleteConversation(conversationId) {
    return apiFetch('/ai/conversations/' + encodeURIComponent(conversationId), { method: 'DELETE' });
}

export async function branchConversation(conversationId, turnId, options = {}) {
    return apiFetch('/ai/conversations/' + encodeURIComponent(conversationId) + '/branches', {
        ...options,
        method: 'POST', body: JSON.stringify({ turn_id: turnId }),
    });
}

export async function shareConversation(conversationId, viewerEmail) {
    return apiFetch('/ai/conversations/' + encodeURIComponent(conversationId) + '/shares', {
        method: 'POST', body: JSON.stringify({ viewer_email: viewerEmail }),
    });
}

export async function getSharedConversations() {
    return apiFetch('/ai/shared-conversations');
}

export async function getSharedConversation(conversationId) {
    return apiFetch('/ai/shared-conversations/' + encodeURIComponent(conversationId));
}

export async function clearAnswerHistory() {
    return apiFetch('/ai/history', { method: 'DELETE' });
}

export async function submitEvaluationFeedback(historyId, feedback) {
    return apiFetch('/ai/history/' + encodeURIComponent(historyId) + '/feedback', {
        method: 'POST',
        body: JSON.stringify(feedback),
    });
}

export async function rateAnswer(historyId, rating) {
    return apiFetch('/ai/history/' + encodeURIComponent(historyId) + '/rating', {
        method: 'POST', body: JSON.stringify({ rating }),
    });
}

export async function getPdfPreview(documentId, versionNumber) {
    const version = versionNumber ? '?version=' + encodeURIComponent(versionNumber) : '';
    const path = '/ai/documents/' + encodeURIComponent(documentId) + '/preview' + version;
    const request = (token) => fetch(API_URL + path, {
        headers: token ? { Authorization: 'Bearer ' + token } : {},
    });

    let response = await request(accessToken);
    if (response.status === 401) {
        response = await request(await refreshAccessToken());
    }
    if (!response.ok) {
        const data = await parseJsonSafe(response);
        throw new Error(data?.error ?? 'Could not load PDF preview (' + response.status + ')');
    }
    return response.headers.get('content-type')?.includes('application/json') ? response.json() : response.blob();
}

export async function getExtractedDocumentPreview(documentId) {
    const path = '/ai/documents/' + encodeURIComponent(documentId) + '/preview';
    const request = (token) => fetch(API_URL + path, {
        headers: token ? { Authorization: 'Bearer ' + token } : {},
    });

    let response = await request(accessToken);
    if (response.status === 401) {
        response = await request(await refreshAccessToken());
    }
    const data = await parseJsonSafe(response);
    if (!response.ok) {
        throw new Error(data?.error ?? 'Could not load document preview (' + response.status + ')');
    }
    return data;
}

/**
 * Fetch the rendered JPEG for a visual (ColPali) citation page.
 * Requires a valid JWT. Page numbers are 1-based.
 *
 * Backend route: GET /ai/documents/:id/page-image/:page_num
 * Response: image/jpeg blob
 */
export async function getPageImage(documentId, pageNum, versionNumber) {
    const page = Number(pageNum) > 0 ? Math.floor(Number(pageNum)) : 1;
    const version = versionNumber ? '?version=' + encodeURIComponent(versionNumber) : '';
    const path =
        '/ai/documents/' + encodeURIComponent(documentId) + '/page-image/' + page + version;
    const request = (token) => fetch(API_URL + path, {
        cache: 'no-store',
        headers: token ? { Authorization: 'Bearer ' + token } : {},
    });

    let response = await request(accessToken);
    if (response.status === 401) {
        response = await request(await refreshAccessToken());
    }
    if (!response.ok) {
        const data = await parseJsonSafe(response);
        throw new Error(data?.error ?? 'Could not load page image (' + response.status + ')');
    }
    return response.blob();
}

/**
 * Upload and process a document through the ingestion pipeline.
 * Requires a valid JWT. The file is parsed, chunked, embedded, and
 * upserted into Qdrant with RBAC metadata.
 *
 * Backend route: POST /ai/ingest (multipart/form-data)
 * Response: { message, document_id, filename, chunk_count, status }
 */
export function isUploadRateLimit(error) {
    return error?.status === 429 ||
        error?.code === 'RATE_LIMITED' ||
        /upload limit|too many (?:upload|document)/i.test(error?.message || '');
}

export function uploadRetryDelayMs(error) {
    const retryAfter = Number.parseInt(error?.retryAfter, 10);
    if (Number.isFinite(retryAfter) && retryAfter >= 0) return (retryAfter + 1) * 1000;
    return 60_000;
}

function sendDocumentUpload(formData, token, onProgress) {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', API_URL + '/ai/ingest');
        if (token) xhr.setRequestHeader('Authorization', 'Bearer ' + token);

        xhr.upload.addEventListener('progress', (event) => {
            if (event.lengthComputable) {
                onProgress(Math.round((event.loaded / event.total) * 100));
            }
        });

        xhr.addEventListener('load', () => {
            let data = null;
            try {
                data = JSON.parse(xhr.responseText);
            } catch {
                // The status below reports a useful failure for non-JSON responses.
            }

            if (xhr.status >= 200 && xhr.status < 300) {
                resolve(data);
            } else {
                reject(Object.assign(new Error(data?.error ?? 'Request failed (' + xhr.status + ')'), {
                    status: xhr.status,
                    code: data?.code,
                    documentId: data?.document_id,
                    retryAfter: xhr.getResponseHeader('Retry-After'),
                }));
            }
        });

        xhr.addEventListener('error', () => reject(new Error('Network error while uploading document')));
        xhr.addEventListener('abort', () => reject(new Error('Document upload was cancelled')));
        xhr.send(formData);
    });
}

export async function uploadDocument(
    file, onProgress = () => { }, allowedRoleIds, departmentId, folderPath, requireReview = false, replaceDocumentId,
) {
    let formData;
    if (file instanceof FormData) {
        formData = file;
    } else {
        formData = new FormData();
        formData.append('file', file);
    }
    if (allowedRoleIds && !formData.has('allowed_role_ids')) {
        formData.append('allowed_role_ids', JSON.stringify(allowedRoleIds));
    }
    if (departmentId && !formData.has('department_id')) {
        formData.append('department_id', departmentId);
    }
    if (folderPath && !formData.has('folder_path')) {
        formData.append('folder_path', folderPath);
    }
    if (replaceDocumentId) formData.set('replace_document_id', replaceDocumentId);

    if (requireReview) formData.set('require_review', 'true');
    try {
        return await sendDocumentUpload(formData, accessToken, onProgress);
    } catch (err) {
        if (err.status !== 401) throw err;
        const newToken = await refreshAccessToken();
        return sendDocumentUpload(formData, newToken, onProgress);
    }
}

export async function downloadDocumentDraft(id) {
    const path = '/ai/document-drafts/' + encodeURIComponent(id) + '/source';
    const send = (token) => fetch(API_URL + path, {
        headers: token ? { Authorization: 'Bearer ' + token } : {},
    });
    let response = await send(accessToken);
    if (response.status === 401) response = await send(await refreshAccessToken());
    if (!response.ok) {
        const data = await parseJsonSafe(response);
        throw new Error(data?.error ?? 'Could not download review copy');
    }
    return response.blob();
}

export function getDocumentsPage(cursor, filters = {}, signal) {
    const query = new URLSearchParams();
    if (cursor) query.set('cursor', cursor);
    if (filters.q) query.set('q', filters.q);
    if (filters.status) query.set('status', filters.status);
    if (filters.sort) query.set('sort', filters.sort);
    if (filters.limit) query.set('limit', filters.limit);
    return apiFetch('/ai/documents' + (query.size ? '?' + query : ''), { signal });
}

export async function getUploadQueueStatus(ids, signal) {
    const requests = [];
    for (let start = 0; start < ids.length; start += 100) {
        const query = new URLSearchParams({ ids: ids.slice(start, start + 100).join(',') });
        requests.push(apiFetch('/ai/documents/queue-status?' + query, { signal }));
    }
    return (await Promise.all(requests)).flatMap(({ documents }) => documents);
}

export async function compareDocuments(documentIds, query) {
    return apiFetch('/ai/compare', {
        method: 'POST',
        body: JSON.stringify({ document_ids: documentIds, query }),
    });
}

export function getDocumentVersions(id) {
    return apiFetch(`/ai/documents/${encodeURIComponent(id)}/versions`);
}

export function setDocumentSupersedes(id, targetId) {
    return apiFetch(`/ai/documents/${encodeURIComponent(id)}/supersedes`, {
        method: 'PATCH',
        body: JSON.stringify({ supersedes_document_id: targetId }),
    });
}

export async function deleteDocument(id) {
    return apiFetch('/ai/documents/' + encodeURIComponent(id), {
        method: 'DELETE',
    });
}

export async function reindexDocument(id) {
    return apiFetch('/ai/documents/' + encodeURIComponent(id) + '/reindex', {
        method: 'POST',
    });
}

export async function updateDocumentAccess(id, access) {
    return apiFetch('/ai/documents/' + encodeURIComponent(id) + '/access', {
        method: 'PATCH',
        body: JSON.stringify(access),
    });
}

export function getDocumentFolders() {
    return apiFetch('/ai/folders');
}

export function deleteDocumentFolder(id) {
    return apiFetch('/ai/folders/' + encodeURIComponent(id), { method: 'DELETE' });
}

export function updateDocumentFolderAccess(id, allowedRoleIds) {
    return apiFetch('/ai/folders/' + encodeURIComponent(id) + '/access', {
        method: 'PATCH',
        body: JSON.stringify({ allowed_role_ids: allowedRoleIds }),
    });
}
// ---------------------------------------------------------------------------
// Admin: analytics
// ---------------------------------------------------------------------------

/** Response: { data: [{ date: 'YYYY-MM-DD' (UTC), count }] }, 7 days, oldest first */
export async function getQueryAnalytics() {
    return apiFetch('/admin/analytics/queries');
}

export async function getKnowledgeGaps() {
    return apiFetch('/admin/knowledge-gaps');
}

/** Daily retrieval trace volume, latency, and generation token counts for the last 7 days. */
export async function getRetrievalAnalytics() {
    return apiFetch('/admin/analytics/retrieval');
}

// ---------------------------------------------------------------------------
// Admin: user management
// ---------------------------------------------------------------------------

export async function getAdminUsers(params = {}) {
    const qs = new URLSearchParams(params).toString();
    return apiFetch('/admin/users' + (qs ? '?' + qs : ''));
}

export async function updateAdminUser(id, body) {
    return apiFetch('/admin/users/' + encodeURIComponent(id), {
        method: 'PATCH',
        body: JSON.stringify(body),
    });
}

export async function resetUserPassword(id) {
    return apiFetch('/admin/users/' + encodeURIComponent(id) + '/reset-password', {
        method: 'POST',
    });
}

export async function setUserActive(id, active) {
    const action = active ? 'reactivate' : 'deactivate';
    return apiFetch('/admin/users/' + encodeURIComponent(id) + '/' + action, {
        method: 'PATCH',
    });
}

export async function getDepartments() {
    return apiFetch('/admin/departments');
}

export async function createDepartment(payload) {
    return apiFetch('/admin/departments', {
        method: 'POST',
        body: JSON.stringify(payload),
    });
}

export async function getDepartment(id) {
    return apiFetch('/admin/departments/' + encodeURIComponent(id));
}

export async function updateDepartment(id, payload) {
    return apiFetch('/admin/departments/' + encodeURIComponent(id), {
        method: 'PATCH',
        body: JSON.stringify(payload),
    });
}

export async function deleteDepartment(id) {
    return apiFetch('/admin/departments/' + encodeURIComponent(id), {
        method: 'DELETE',
    });
}

export async function createAdminUser(payload) {
    return apiFetch('/admin/users', {
        method: 'POST',
        body: JSON.stringify(payload),
    });
}

export async function getOrganizationRoles() {
    return apiFetch('/roles');
}

export async function createOrganizationRole(payload) {
    return apiFetch('/roles', {
        method: 'POST',
        body: JSON.stringify(payload),
    });
}

export async function updateOrganizationRole(id, payload) {
    return apiFetch('/roles/' + encodeURIComponent(id), {
        method: 'PATCH',
        body: JSON.stringify(payload),
    });
}

export async function reorderOrganizationRole(id, targetRoleId) {
    return apiFetch('/roles/' + encodeURIComponent(id) + '/reorder', {
        method: 'PATCH',
        body: JSON.stringify({ target_role_id: targetRoleId }),
    });
}

export async function deleteOrganizationRole(id) {
    return apiFetch('/roles/' + encodeURIComponent(id), { method: 'DELETE' });
}

// ---------------------------------------------------------------------------
// Google Drive integration
// ---------------------------------------------------------------------------

/** Response: { connected: boolean } */
export async function getDriveConnection() {
    return apiFetch('/integrations/google/status');
}

/** Response: { url } — open this URL so the user can grant Drive access. */
export async function getDriveConnectUrl() {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const proof = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(proof));
    const challenge = [...new Uint8Array(digest)].map((part) => part.toString(16).padStart(2, '0')).join('');
    const data = await apiFetch('/integrations/google/connect?challenge=' + challenge);
    sessionStorage.setItem(DRIVE_PROOF_KEY, JSON.stringify({ proof, state: data.state }));
    return data;
}

let driveCompletion;
export function completeDriveConnection() {
    if (driveCompletion) return driveCompletion;
    const callback = new URLSearchParams(window.location.hash.slice(1));
    if (!callback.has('drive_state')) return Promise.resolve();
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    const state = callback.get('drive_state');
    const code = callback.get('drive_code');
    const saved = sessionStorage.getItem(DRIVE_PROOF_KEY);
    sessionStorage.removeItem(DRIVE_PROOF_KEY);
    const request = saved ? JSON.parse(saved) : null;
    if (request?.state !== state) return Promise.reject(new Error('Start Drive setup again from this browser tab.'));
    driveCompletion = apiFetch('/integrations/google/complete', {
        method: 'POST', body: JSON.stringify({ code, state, proof: request.proof }),
    }).finally(() => { driveCompletion = null; });
    return driveCompletion;
}

/**
 * Lists ingestible Drive files (PDF/DOCX/XLSX/TXT, not trashed).
 * Response: { files: [{ id, name, mimeType, modifiedTime, size }], next_page_token }
 */
export async function getDriveFiles(parentId, pageToken) {
    const params = new URLSearchParams();
    if (parentId) params.set('parent_id', parentId);
    if (pageToken) params.set('page_token', pageToken);
    const qs = params.toString();
    return apiFetch('/integrations/google/files' + (qs ? '?' + qs : ''));
}

export async function getDriveFolders(parentId, pageToken) {
    const params = new URLSearchParams();
    if (parentId) params.set('parent_id', parentId);
    if (pageToken) params.set('page_token', pageToken);
    const qs = params.toString();
    return apiFetch('/integrations/google/folders' + (qs ? '?' + qs : ''));
}

/**
 * Import individual Drive files or all supported files in selected folders.
 * Each selection carries a list of organization role IDs for document access.
 * Response: { results: [{ file_id, filename, status: 'success'|'error', chunk_count?, error? }] }
 */
export async function importDriveFiles(files, options = {}) {
    const payload = {
        files,
        ...(typeof options === 'string' ? { department_id: options } : options),
    };
    return apiFetch('/integrations/google/import', {
        method: 'POST',
        body: JSON.stringify(payload),
    });
}

export async function disconnectDrive() {
    return apiFetch('/integrations/google/disconnect', { method: 'DELETE' });
}

export function getQueryableDataSources() {
    return apiFetch('/ai/sql/sources');
}

export function askSql(question, dataSourceId, conversationId, options = {}) {
    const { conversationHistory, ...fetchOptions } = options;
    return apiFetch('/ai/sql/ask', {
        ...fetchOptions,
        method: 'POST',
        body: JSON.stringify({
            question,
            data_source_id: dataSourceId,
            conversation_id: conversationId,
            ...(conversationHistory?.length ? { conversation_history: conversationHistory } : {}),
        }),
    });
}
