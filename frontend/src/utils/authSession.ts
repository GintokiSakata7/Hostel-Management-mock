const AUTH_TOKEN_KEY = 'majin_admin_token';
const AUTH_FLAG_KEY = 'majin_admin_auth';
const AUTH_NAME_KEY = 'majin_admin_name';

export function getAuthToken(): string | null {
  return sessionStorage.getItem(AUTH_TOKEN_KEY) || localStorage.getItem(AUTH_TOKEN_KEY);
}

export function hasAuthSession(): boolean {
  return Boolean(getAuthToken());
}

export function setAuthSession(token: string, adminName = 'Admin') {
  sessionStorage.setItem(AUTH_TOKEN_KEY, token);
  sessionStorage.setItem(AUTH_FLAG_KEY, 'true');
  sessionStorage.setItem(AUTH_NAME_KEY, adminName);
  localStorage.setItem(AUTH_TOKEN_KEY, token);
  localStorage.setItem(AUTH_FLAG_KEY, 'true');
  localStorage.setItem(AUTH_NAME_KEY, adminName);
}

export function clearAuthSession() {
  sessionStorage.removeItem(AUTH_TOKEN_KEY);
  sessionStorage.removeItem(AUTH_FLAG_KEY);
  sessionStorage.removeItem(AUTH_NAME_KEY);
  localStorage.removeItem(AUTH_TOKEN_KEY);
  localStorage.removeItem(AUTH_FLAG_KEY);
  localStorage.removeItem(AUTH_NAME_KEY);
}

let interceptorInstalled = false;

/**
 * Installs a global fetch wrapper that attaches the admin Bearer token and same-origin
 * credentials to all /api/* requests, and notifies the app if a protected route returns 401.
 */
export function installAuthFetchInterceptor() {
  if (interceptorInstalled || typeof window === 'undefined') return;
  interceptorInstalled = true;

  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;

    const isApiRequest = urlStr.startsWith('/api/') || urlStr.includes('/api/');
    if (!isApiRequest) {
      return originalFetch(input, init);
    }

    const token = getAuthToken();
    const headers = new Headers(
      init?.headers || (input instanceof Request ? input.headers : undefined)
    );
    if (token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }

    const res = await originalFetch(input, {
      ...init,
      headers,
      credentials: init?.credentials || 'same-origin'
    });

    const isLoginEndpoint = urlStr.includes('/api/admin/verify-password');
    if (res.status === 401 && !isLoginEndpoint && hasAuthSession()) {
      clearAuthSession();
      window.dispatchEvent(new Event('majin-auth-expired'));
    }

    return res;
  };
}

export type ExportResource = 'students' | 'fees' | 'dues' | 'expenses';
export type ExportFormat = 'csv' | 'json';

const EXPORT_FETCHERS: Record<ExportResource, Record<ExportFormat, () => Promise<Response>>> = {
  students: {
    csv: () => fetch('/api/export/students?format=csv', { method: 'GET', credentials: 'same-origin' }),
    json: () => fetch('/api/export/students', { method: 'GET', credentials: 'same-origin' }),
  },
  fees: {
    csv: () => fetch('/api/export/fees?format=csv', { method: 'GET', credentials: 'same-origin' }),
    json: () => fetch('/api/export/fees', { method: 'GET', credentials: 'same-origin' }),
  },
  dues: {
    csv: () => fetch('/api/export/dues?format=csv', { method: 'GET', credentials: 'same-origin' }),
    json: () => fetch('/api/export/dues', { method: 'GET', credentials: 'same-origin' }),
  },
  expenses: {
    csv: () => fetch('/api/export/expenses?format=csv', { method: 'GET', credentials: 'same-origin' }),
    json: () => fetch('/api/export/expenses', { method: 'GET', credentials: 'same-origin' }),
  },
};

async function saveBlobFromResponse(res: Response, fallbackFilename: string): Promise<void> {
  if (!res.ok) {
    let msg = `Download failed (HTTP ${res.status})`;
    try {
      const errData = await res.json();
      msg = errData.error || msg;
    } catch {
      // Ignore non-JSON error body
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename\*?=(?:UTF-8'')?"?([^";\n]+)"?/i);
  const rawName = match?.[1]?.trim() || fallbackFilename;
  const fileName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_');

  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
}

/**
 * Downloads an authenticated CSV or JSON export report from a fixed compile-time endpoint.
 */
export async function downloadExportReport(
  resource: ExportResource,
  format: ExportFormat,
  fallbackFilename: string
): Promise<void> {
  const fetcher = EXPORT_FETCHERS[resource]?.[format];
  if (!fetcher) {
    throw new Error('Unsupported export resource or format');
  }
  const res = await fetcher();
  await saveBlobFromResponse(res, fallbackFilename);
}

/**
 * Downloads a student's No-Dues / Exit Settlement PDF via a static endpoint
 * with studentId passed in the JSON request body.
 */
export async function downloadExitSettlementPdf(studentId: string, fallbackFilename: string): Promise<void> {
  const cleanId = String(studentId || '').trim();
  if (!cleanId) {
    throw new Error('Student ID is required to download settlement PDF');
  }
  const res = await fetch('/api/students/exit-settlement-pdf', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ studentId: cleanId }),
  });
  await saveBlobFromResponse(res, fallbackFilename);
}
