import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    clear: () => { store.clear(); },
  };
}

const dispatchedEvents = [];
const downloadClicks = [];
let mockFetchImpl = async () => new Response('{}', { status: 200 });

globalThis.sessionStorage = createMemoryStorage();
globalThis.localStorage = createMemoryStorage();
globalThis.window = {
  fetch: (...args) => mockFetchImpl(...args),
  dispatchEvent: (evt) => { dispatchedEvents.push(evt.type); },
};
globalThis.fetch = (...args) => globalThis.window.fetch(...args);
globalThis.document = {
  createElement: () => ({
    href: '',
    download: '',
    click() {
      downloadClicks.push({ href: this.href, download: this.download });
    },
  }),
  body: {
    appendChild: () => {},
    removeChild: () => {},
  },
};
URL.createObjectURL = () => 'blob:mock-url';
URL.revokeObjectURL = () => {};

const {
  getAuthToken,
  hasAuthSession,
  setAuthSession,
  clearAuthSession,
  installAuthFetchInterceptor,
  downloadExportReport,
  downloadExitSettlementPdf,
} = await import('../src/utils/authSession.ts');

describe('frontend authSession & protected download helpers', () => {
  beforeEach(() => {
    globalThis.sessionStorage.clear();
    globalThis.localStorage.clear();
    dispatchedEvents.length = 0;
    downloadClicks.length = 0;
  });

  it('stores, reads, and clears session state consistently', () => {
    assert.equal(hasAuthSession(), false);
    assert.equal(getAuthToken(), null);

    setAuthSession('tok-123', 'Owner');
    assert.equal(hasAuthSession(), true);
    assert.equal(getAuthToken(), 'tok-123');

    clearAuthSession();
    assert.equal(hasAuthSession(), false);
    assert.equal(getAuthToken(), null);
  });

  it('installs fetch interceptor that injects Bearer token only for /api/* and handles 401 expiry', async () => {
    const calls = [];
    mockFetchImpl = async (input, init) => {
      const url = typeof input === 'string' ? input : String(input);
      const headersObj = Object.fromEntries(new Headers(init?.headers || {}).entries());
      calls.push({ url, headers: headersObj, credentials: init?.credentials });
      if (url === '/api/protected') return new Response('{}', { status: 401 });
      if (url === '/api/admin/verify-password') return new Response('{}', { status: 401 });
      return new Response('{}', { status: 200 });
    };

    installAuthFetchInterceptor();
    setAuthSession('secret-jwt');

    await globalThis.window.fetch('/api/students');
    assert.equal(calls[0].headers.authorization, 'Bearer secret-jwt');
    assert.equal(calls[0].credentials, 'same-origin');

    // Non-API URLs must never receive the admin Bearer token
    await globalThis.window.fetch('https://example.com/public.json');
    assert.equal(calls[1].headers.authorization, undefined);

    // Failed login does not dispatch expired-session logout event
    await globalThis.window.fetch('/api/admin/verify-password', { method: 'POST' });
    assert.equal(hasAuthSession(), true);
    assert.deepEqual(dispatchedEvents, []);

    // Protected route returning 401 clears session and dispatches majin-auth-expired
    await globalThis.window.fetch('/api/protected');
    assert.equal(hasAuthSession(), false);
    assert.deepEqual(dispatchedEvents, ['majin-auth-expired']);
  });

  it('downloadExportReport calls static endpoints and sanitizes Content-Disposition filename', async () => {
    const requestedUrls = [];
    mockFetchImpl = async (url, init) => {
      requestedUrls.push({ url, method: init?.method, credentials: init?.credentials });
      return new Response('id,name\n1,Rishi\n', {
        status: 200,
        headers: {
          'Content-Type': 'text/csv',
          'Content-Disposition': 'attachment; filename="../vmr:students?.csv"',
        },
      });
    };

    await downloadExportReport('students', 'csv', 'fallback.csv');
    assert.equal(requestedUrls.length, 1);
    assert.equal(requestedUrls[0].url, '/api/export/students?format=csv');
    assert.equal(requestedUrls[0].method, 'GET');
    assert.equal(requestedUrls[0].credentials, 'same-origin');
    assert.equal(downloadClicks[0].download, '.._vmr_students_.csv');

    await assert.rejects(
      () => downloadExportReport('invalid-resource', 'csv', 'x.csv'),
      /Unsupported export resource or format/
    );
  });

  it('downloadExitSettlementPdf posts studentId to static endpoint and validates non-empty ID', async () => {
    await assert.rejects(
      () => downloadExitSettlementPdf('   ', 'settlement.pdf'),
      /Student ID is required/
    );

    const calls = [];
    mockFetchImpl = async (url, init) => {
      calls.push({ url, method: init?.method, body: init?.body, credentials: init?.credentials });
      return new Response('{"error":"Student not found"}', { status: 404 });
    };

    await assert.rejects(
      () => downloadExitSettlementPdf('stu-42', 'settlement.pdf'),
      /Student not found/
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, '/api/students/exit-settlement-pdf');
    assert.equal(calls[0].method, 'POST');
    assert.equal(calls[0].body, JSON.stringify({ studentId: 'stu-42' }));
    assert.equal(calls[0].credentials, 'same-origin');
  });
});
