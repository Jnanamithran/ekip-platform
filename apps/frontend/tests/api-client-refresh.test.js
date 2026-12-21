import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';

const source = await readFile(new URL('../src/lib/apiClient.js', import.meta.url), 'utf8');
const moduleUrl = 'data:text/javascript,' + encodeURIComponent(
    source.replace('import.meta.env.VITE_API_URL', JSON.stringify('https://api.test')),
);
const key = 'ekip_refresh_token';
const originalFetch = globalThis.fetch;
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

after(() => {
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else delete globalThis.localStorage;
});

function setupStorage() {
    const values = new Map([[key, 'original']]);
    Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: {
            getItem: (name) => values.get(name) ?? null,
            setItem: (name, value) => values.set(name, value),
            removeItem: (name) => values.delete(name),
        },
    });
    return values;
}

test('upload retry helpers recognize 429 and retry-after', async () => {
    const { isUploadRateLimit, uploadRetryDelayMs } = await import(moduleUrl + '#upload-retry');
    assert.equal(isUploadRateLimit({ status: 429 }), true);
    assert.equal(isUploadRateLimit({ code: 'RATE_LIMITED' }), true);
    assert.equal(isUploadRateLimit({ status: 500 }), false);
    assert.equal(uploadRetryDelayMs({ retryAfter: '15' }), 16_000);
    assert.equal(uploadRetryDelayMs({}), 60_000);
});

test('retries with the token rotated by another tab', async () => {
    const values = setupStorage();
    const attempted = [];
    globalThis.fetch = async (url, options) => {
        if (!url.endsWith('/auth/refresh')) {
            return options.headers.Authorization === 'Bearer access'
                ? Response.json({ ok: true })
                : new Response(null, { status: 401 });
        }
        const token = JSON.parse(options.body).refresh_token;
        attempted.push(token);
        if (token === 'original') {
            values.set(key, 'other-tab');
            return new Response(null, { status: 401 });
        }
        return Response.json({ access_token: 'access', refresh_token: 'replacement' });
    };

    const { apiFetch } = await import(moduleUrl + '#retry');
    assert.deepEqual(await apiFetch('/protected'), { ok: true });
    assert.deepEqual(attempted, ['original', 'other-tab']);
    assert.equal(values.get(key), 'replacement');
});

test('a failed retry cannot clear a newer token', async () => {
    const values = setupStorage();
    globalThis.fetch = async (url, options) => {
        if (url.endsWith('/auth/refresh')) {
            const token = JSON.parse(options.body).refresh_token;
            values.set(key, token === 'original' ? 'other-tab' : 'newest');
        }
        return new Response(null, { status: 401 });
    };

    const { apiFetch } = await import(moduleUrl + '#preserve');
    await assert.rejects(apiFetch('/protected'), /Session expired/);
    assert.equal(values.get(key), 'newest');
});
