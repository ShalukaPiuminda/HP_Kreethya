import type { AuthUser } from './auth-types';

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8008/api';

interface ApiResponse<T = unknown> {
  success: boolean;
  message: string;
  data?: T;
  meta?: {
    current_page: number;
    last_page: number;
    per_page: number;
    total: number;
  };
  summary?: Record<string, number>;
  errors?: Record<string, string[]>;
}

class ApiError extends Error {
  status: number;
  errors?: Record<string, string[]>;
  data?: unknown;

  constructor(
    message: string,
    status = 0,
    errors?: Record<string, string[]>,
    data?: unknown
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errors = errors;
    this.data = data;
  }
}

export function getApiErrorMessage(
  error: unknown,
  fallback = 'An unexpected error occurred.'
) {
  if (!(error instanceof Error) || !error.message) {
    return fallback;
  }

  return toUserFriendlyErrorMessage(error.message, fallback);
}

function toUserFriendlyErrorMessage(
  message: string,
  fallback: string
): string {
  const normalizedMessage = message.trim();
  const lowerMessage = normalizedMessage.toLowerCase();

  if (
    lowerMessage.includes('cannot connect to the erp api') ||
    lowerMessage.includes('failed to fetch') ||
    lowerMessage.includes('networkerror') ||
    lowerMessage.includes('network request failed')
  ) {
    return 'We could not connect right now. Please try again in a moment.';
  }

  if (
    lowerMessage.includes('returned an invalid response') ||
    lowerMessage.includes('unexpected token <') ||
    lowerMessage.includes('<!doctype html') ||
    lowerMessage.includes('<html')
  ) {
    return 'We could not complete your request right now. Please try again shortly.';
  }

  if (lowerMessage.includes('session expired')) {
    return 'Your session has expired. Please sign in again.';
  }

  if (
    lowerMessage.includes('frontend api url matches its port') ||
    lowerMessage.includes('laravel api is running')
  ) {
    return 'We could not connect right now. Please try again in a moment.';
  }

  if (/https?:\/\//i.test(normalizedMessage)) {
    return fallback;
  }

  return normalizedMessage;
}

class ApiClient {
  private tokenKey = 'auth_token';

  constructor(private baseUrl: string) {}

  private getToken(): string | null {
    if (typeof window === 'undefined') return null;
    return localStorage.getItem(this.tokenKey);
  }

  setToken(token: string) {
    this.clearCache();
    localStorage.setItem(this.tokenKey, token);
  }

  clearToken() {
    this.clearCache();
    localStorage.removeItem(this.tokenKey);
  }

  private handleUnauthorized() {
    if (typeof window === 'undefined') return;

    const currentPath = window.location.pathname + window.location.search;
    if (currentPath !== '/login') {
      sessionStorage.setItem('redirect_after_login', currentPath);
    }

    this.clearToken();
    // A full reload on purpose: this runs outside React and must drop all in-memory state.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = '/login';
  }

  private async request<T>(
    method: string,
    path: string,
    body?: Record<string, unknown> | FormData
  ): Promise<ApiResponse<T>> {
    const isForm = body instanceof FormData;
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    // FormData sets its own multipart Content-Type (with the boundary).
    if (!isForm) headers['Content-Type'] = 'application/json';

    const token = this.getToken();
    if (token) headers.Authorization = `Bearer ${token}`;

    let response: Response;

    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: isForm ? body : body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ApiError(
        `Cannot connect to the ERP API at ${this.baseUrl}. Check that the Laravel API is running and the frontend API URL matches its port.`
      );
    }

    const rawBody = await response.text();
    let data: ApiResponse<T>;

    try {
      data = rawBody
        ? (JSON.parse(rawBody) as ApiResponse<T>)
        : {
            success: response.ok,
            message: response.ok ? 'Request completed.' : 'Request failed.',
          };
    } catch {
      throw new ApiError(
        `The ERP API returned an invalid response (${response.status}).`,
        response.status,
        undefined,
        rawBody
      );
    }

    if (response.status === 401) {
      this.handleUnauthorized();
      throw new ApiError('Session expired. Redirecting to login.', 401);
    }

    if (!response.ok) {
      const firstError = data.errors
        ? Object.values(data.errors).find((messages) => messages.length > 0)?.[0]
        : undefined;

      throw new ApiError(
        firstError || data.message || 'Request failed.',
        response.status,
        data.errors,
        data
      );
    }

    return data;
  }

  /** `login` is a username or an email address. */
  async login(login: string, password: string) {
    const response = await this.request<{
      user: AuthUser;
      token: string;
      token_type: string;
    }>('POST', '/v1/login', { login, password, device_name: 'web' });

    if (response.success && response.data) {
      this.setToken(response.data.token);
    }

    return response;
  }

  async logout() {
    try {
      await this.request('POST', '/v1/logout');
    } finally {
      this.clearToken();
    }
  }

  async getUser() {
    return this.request<AuthUser>('GET', '/v1/user');
  }

  /**
   * Short-lived cache for rarely-changing lookup lists (stores, brands, ...).
   * Identical in-flight requests are shared, and any write request clears the
   * whole cache so the user's own edits are visible immediately.
   */
  private cache = new Map<string, { expires: number; promise: Promise<unknown> }>();
  private static readonly CACHE_TTL_MS = 60_000;
  private static readonly CACHEABLE = [
    /^\/v1\/(stores|salesmen|collectors|payment-options|categories|brands|makes|colors|departments|areas|routes|banks|bank-branches|sales-return-reasons|companies|branches)(\?|$)/,
  ];

  private cached<R>(key: string, load: () => Promise<R>): Promise<R> {
    const path = key.replace(/^[A-Z]+ /, '');
    if (!ApiClient.CACHEABLE.some((pattern) => pattern.test(path))) return load();

    let hit = this.cache.get(key);
    if (!hit || hit.expires <= Date.now()) {
      const promise = load().catch((error) => {
        this.cache.delete(key);
        throw error;
      });
      hit = { expires: Date.now() + ApiClient.CACHE_TTL_MS, promise };
      this.cache.set(key, hit);
    }

    // Hand out copies so callers that sort/mutate results cannot corrupt the cache.
    return hit.promise.then((response) => {
      const value = response as { data?: unknown };
      return (Array.isArray(value?.data) ? { ...value, data: [...value.data] } : { ...value }) as R;
    });
  }

  clearCache() {
    this.cache.clear();
  }

  async get<T = unknown>(path: string) {
    return this.cached(`GET ${path}`, () => this.request<T>('GET', path));
  }

  /** One page of a paginated list, with optional server-side search. Use this instead of getAll for lists that grow. */
  async getPage<T = unknown>(
    path: string,
    { page = 1, perPage = 25, search = '' }: { page?: number; perPage?: number; search?: string } = {}
  ) {
    const params = new URLSearchParams({ page: String(page), per_page: String(perPage) });
    if (search.trim()) params.set('search', search.trim());
    const separator = path.includes('?') ? '&' : '?';
    return this.get<T[]>(`${path}${separator}${params.toString()}`);
  }

  async getAll<T = unknown>(path: string, perPage = 100) {
    return this.cached(`ALL ${path}`, () => this.fetchAllPages<T>(path, perPage));
  }

  /** Fetches page 1, then the remaining pages in parallel batches. */
  private async fetchAllPages<T>(path: string, perPage: number) {
    const separator = path.includes('?') ? '&' : '?';
    const pageUrl = (page: number) => `${path}${separator}page=${page}&per_page=${perPage}`;

    const first = await this.request<T[]>('GET', pageUrl(1));
    const allRecords: T[] = [...(first.data || [])];
    let lastResponse: ApiResponse<T[]> = first;
    const lastPage = first.meta?.last_page ?? 1;

    const concurrency = 4;
    for (let start = 2; start <= lastPage; start += concurrency) {
      const pages = Array.from(
        { length: Math.min(concurrency, lastPage - start + 1) },
        (_, index) => start + index
      );
      const responses = await Promise.all(pages.map((page) => this.request<T[]>('GET', pageUrl(page))));
      for (const response of responses) {
        allRecords.push(...(response.data || []));
        lastResponse = response;
      }
    }

    return {
      ...lastResponse,
      data: allRecords,
    } as ApiResponse<T[]>;
  }

  async post<T = unknown>(path: string, body: Record<string, unknown>) {
    this.clearCache();
    return this.request<T>('POST', path, body);
  }

  /** POST multipart form data (file uploads). */
  async postForm<T = unknown>(path: string, form: FormData) {
    this.clearCache();
    return this.request<T>('POST', path, form);
  }

  async put<T = unknown>(path: string, body: Record<string, unknown>) {
    this.clearCache();
    return this.request<T>('PUT', path, body);
  }

  async patch<T = unknown>(path: string, body: Record<string, unknown>) {
    this.clearCache();
    return this.request<T>('PATCH', path, body);
  }

  async delete<T = unknown>(path: string) {
    this.clearCache();
    return this.request<T>('DELETE', path);
  }

  async download(path: string, fallbackFilename?: string) {
    return this.downloadRequest('GET', path, undefined, fallbackFilename);
  }

  /** Like download(), but POSTs a JSON body (e.g. an unsaved report definition). */
  async downloadPost(path: string, body: Record<string, unknown>, fallbackFilename?: string) {
    return this.downloadRequest('POST', path, body, fallbackFilename);
  }

  private async downloadRequest(
    method: 'GET' | 'POST',
    path: string,
    body: Record<string, unknown> | undefined,
    fallbackFilename?: string
  ) {
    const headers: Record<string, string> = {
      Accept: 'application/octet-stream',
    };
    if (body) headers['Content-Type'] = 'application/json';

    const token = this.getToken();
    if (token) headers.Authorization = `Bearer ${token}`;

    let response: Response;

    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ApiError(
        `Cannot connect to the ERP API at ${this.baseUrl}. Check that the Laravel API is running and the frontend API URL matches its port.`
      );
    }

    if (response.status === 401) {
      this.handleUnauthorized();
      throw new ApiError('Session expired. Redirecting to login.', 401);
    }

    if (!response.ok) {
      const rawBody = await response.text();

      try {
        const data = rawBody ? (JSON.parse(rawBody) as ApiResponse) : null;
        const firstError = data?.errors
          ? Object.values(data.errors).find((messages) => messages.length > 0)?.[0]
          : undefined;
        throw new ApiError(
          firstError || data?.message || 'Failed to download file.',
          response.status,
          data?.errors,
          data
        );
      } catch (error) {
        if (error instanceof ApiError) {
          throw error;
        }

        throw new ApiError(
          rawBody || 'Failed to download file.',
          response.status,
          undefined,
          rawBody
        );
      }
    }

    const blob = await response.blob();
    const disposition = response.headers.get('content-disposition');
    const filename =
      disposition?.match(/filename="?([^"]+)"?/)?.[1] ||
      fallbackFilename ||
      'download';

    const url = window.URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.URL.revokeObjectURL(url);
  }
}

export const api = new ApiClient(API_BASE_URL);
export { ApiError };
export type { ApiResponse };
