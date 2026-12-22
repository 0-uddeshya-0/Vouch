/**
 * npm and PyPI registry clients with in-memory caching, optional pluggable cache,
 * exponential backoff, and native fetch (no axios).
 */

export const registryClientLogger = {
  warn(code: string, detail?: Record<string, unknown>): void {
    const payload = detail ? ` ${JSON.stringify(detail)}` : '';
    console.warn(`[vouch:registry-client:${code}]${payload}`);
  },
};

export interface RegistryCacheAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlMs: number): Promise<void>;
}

class InMemoryRegistryCache implements RegistryCacheAdapter {
  private readonly store = new Map<string, { value: string; expiresAt: number }>();

  async get(key: string): Promise<string | null> {
    const row = this.store.get(key);
    if (!row) {
      return null;
    }
    if (Date.now() > row.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return row.value;
  }

  async set(key: string, value: string, ttlMs: number): Promise<void> {
    this.store.set(key, { value, expiresAt: Date.now() + ttlMs });
  }
}

export interface NpmPackageInfo {
  name: string;
  exists: boolean;
  /**
   * True when the registry gave a definitive answer (200 or 404). False when the
   * lookup failed (network error, 5xx) — in that case `exists: false` means
   * "unknown", and callers must NOT report the package as hallucinated.
   */
  verified: boolean;
}

export type PypiPackageInfo = NpmPackageInfo;

export interface RegistryClientOptions {
  /** @default 300_000 (5m) */
  cacheTtlMs?: number;
  /** @default 4 */
  maxRetries?: number;
  /** Initial backoff in ms (doubles each retry, ± jitter) @default 500 */
  initialBackoffMs?: number;
  npmRegistryBase?: string;
  pypiBase?: string;
  cache?: RegistryCacheAdapter;
}

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_BACKOFF_MS = 10_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(res: Response): number | undefined {
  const h = res.headers.get('retry-after');
  if (!h) {
    return undefined;
  }
  const sec = Number(h);
  if (!Number.isNaN(sec)) {
    return sec * 1000;
  }
  const when = Date.parse(h);
  if (!Number.isNaN(when)) {
    return Math.max(0, when - Date.now());
  }
  return undefined;
}

async function fetchWithBackoff(
  url: string,
  init: RequestInit | undefined,
  options: { maxRetries: number; initialBackoffMs: number }
): Promise<Response> {
  let attempt = 0;
  let backoff = options.initialBackoffMs;

  while (true) {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (res.status !== 429 && res.status !== 503) {
      return res;
    }
    if (attempt >= options.maxRetries) {
      return res;
    }
    const ra = parseRetryAfterMs(res);
    const jitter = Math.floor(Math.random() * 120);
    // A registry may ask for an hour; holding a worker that long stalls the queue.
    const waitMs = Math.min(ra ?? backoff + jitter, MAX_BACKOFF_MS);
    registryClientLogger.warn('backoff', { url, status: res.status, attempt, waitMs });
    await sleep(waitMs);
    attempt++;
    backoff *= 2;
  }
}

function normalizePypiName(name: string): string {
  return name.trim().toLowerCase().replace(/_/g, '-');
}

/** Cached answers: only the yes/no is kept, never the registry document. */
const FOUND = '1';
const NOT_FOUND = '0';

export class RegistryClient {
  private readonly cacheTtlMs: number;

  private readonly maxRetries: number;

  private readonly initialBackoffMs: number;

  private readonly npmRegistryBase: string;

  private readonly pypiBase: string;

  private readonly cache: RegistryCacheAdapter;

  constructor(options: RegistryClientOptions = {}) {
    this.cacheTtlMs = options.cacheTtlMs ?? 300_000;
    this.maxRetries = options.maxRetries ?? 4;
    this.initialBackoffMs = options.initialBackoffMs ?? 500;
    this.npmRegistryBase = (options.npmRegistryBase ?? 'https://registry.npmjs.org').replace(/\/$/, '');
    this.pypiBase = (options.pypiBase ?? 'https://pypi.org').replace(/\/$/, '');
    this.cache = options.cache ?? new InMemoryRegistryCache();
  }

  /**
   * Existence check with HEAD. A full npm document can be tens of megabytes
   * (`next` is 31 MB), enough to exhaust a small instance on an ordinary
   * dependency bump, and only the status code is needed.
   */
  private async lookup(name: string, url: string, cacheKey: string): Promise<NpmPackageInfo> {
    const hit = await this.cache.get(cacheKey);
    if (hit === FOUND || hit === NOT_FOUND) {
      return { name, exists: hit === FOUND, verified: true };
    }

    let res: Response;
    try {
      res = await fetchWithBackoff(
        url,
        { method: 'HEAD', headers: { Accept: 'application/json' } },
        { maxRetries: this.maxRetries, initialBackoffMs: this.initialBackoffMs }
      );
    } catch (err) {
      registryClientLogger.warn('fetch_failed', {
        url,
        message: err instanceof Error ? err.message : String(err),
      });
      return { name, exists: false, verified: false };
    }

    if (res.status !== 404 && !res.ok) {
      registryClientLogger.warn('http_error', { url, status: res.status });
      return { name, exists: false, verified: false };
    }

    await this.cache.set(cacheKey, res.ok ? FOUND : NOT_FOUND, this.cacheTtlMs);
    return { name, exists: res.ok, verified: true };
  }

  getNpmPackage(packageName: string): Promise<NpmPackageInfo> {
    const url = `${this.npmRegistryBase}/${encodeURIComponent(packageName)}`;
    return this.lookup(packageName, url, `npm:${packageName}`);
  }

  getPypiPackage(packageName: string): Promise<PypiPackageInfo> {
    const norm = normalizePypiName(packageName);
    const url = `${this.pypiBase}/pypi/${encodeURIComponent(norm)}/json`;
    return this.lookup(packageName, url, `pypi:${norm}`);
  }
}

/** Shared default client (in-memory cache). Apps may construct their own for Redis-backed cache. */
export const defaultRegistryClient = new RegistryClient();
