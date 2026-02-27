import { randomInt } from "node:crypto";

export interface ApiClientOptions {
  apiBaseUrl: string;
  apiKey: string;
  maxRetries?: number;
  baseBackoffMs?: number;
  logger?: (msg: string) => void;
}

export interface RequestOptions {
  query?: Record<string, string | number | boolean | null | undefined>;
  body?: unknown;
  headers?: Record<string, string>;
}

export interface BraintrustProject {
  id: string;
  name: string;
  org_id: string;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly body: unknown;

  constructor(message: string, status: number, body: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

export class ApiClient {
  private readonly apiBaseUrl: string;
  private readonly apiKey: string;
  private readonly maxRetries: number;
  private readonly baseBackoffMs: number;
  private readonly logger: (msg: string) => void;

  constructor(opts: ApiClientOptions) {
    this.apiBaseUrl = opts.apiBaseUrl.replace(/\/+$/, "");
    this.apiKey = opts.apiKey;
    this.maxRetries = opts.maxRetries ?? 4;
    this.baseBackoffMs = opts.baseBackoffMs ?? 300;
    this.logger = opts.logger ?? (() => undefined);
  }

  async request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    const url = this.buildUrl(path, opts.query);
    let attempt = 0;
    let lastError: unknown;

    while (attempt <= this.maxRetries) {
      attempt += 1;
      try {
        this.logger(`[api] ${method.toUpperCase()} ${url.pathname}${url.search} attempt=${attempt}`);

        const response = await fetch(url, {
          method,
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
            ...opts.headers,
          },
          body: opts.body !== undefined ? JSON.stringify(opts.body) : null,
        });

        const body = await this.parseResponseBody(response);
        if (response.ok) {
          return body as T;
        }

        if (!this.shouldRetryStatus(response.status) || attempt > this.maxRetries) {
          throw new ApiError(
            `HTTP ${response.status} for ${method.toUpperCase()} ${url.pathname}`,
            response.status,
            body,
          );
        }

        const retryAfterMs = this.parseRetryAfterMs(response.headers.get("retry-after"));
        const backoff = retryAfterMs ?? this.computeBackoffMs(attempt);
        this.logger(`[api] retrying status=${response.status} in ${backoff}ms`);
        await sleep(backoff);
      } catch (err) {
        lastError = err;

        if (err instanceof ApiError) {
          throw err;
        }

        if (attempt > this.maxRetries) {
          break;
        }

        const backoff = this.computeBackoffMs(attempt);
        this.logger(`[api] network error, retrying in ${backoff}ms: ${stringifyError(err)}`);
        await sleep(backoff);
      }
    }

    throw new Error(`Request failed after retries: ${stringifyError(lastError)}`);
  }

  async resolveProject(ref: string): Promise<BraintrustProject> {
    if (isUuidLike(ref)) {
      return await this.request<BraintrustProject>("GET", `/v1/project/${encodeURIComponent(ref)}`);
    }

    const response = await this.request<{ objects: BraintrustProject[] }>("GET", "/v1/project", {
      query: { project_name: ref, limit: 100 },
    });
    const exact = response.objects.find((p) => p.name === ref);
    if (!exact) {
      throw new Error(`Project '${ref}' not found`);
    }
    return exact;
  }

  private buildUrl(path: string, query?: RequestOptions["query"]): URL {
    const url = new URL(path, this.apiBaseUrl);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v === undefined || v === null) continue;
        url.searchParams.append(k, String(v));
      }
    }
    return url;
  }

  private shouldRetryStatus(status: number): boolean {
    return status === 429 || status >= 500;
  }

  private computeBackoffMs(attempt: number): number {
    const expo = this.baseBackoffMs * 2 ** (attempt - 1);
    const jitter = randomInt(0, 200);
    return Math.min(expo + jitter, 5000);
  }

  private parseRetryAfterMs(retryAfter: string | null): number | null {
    if (!retryAfter) return null;
    const asSeconds = Number(retryAfter);
    if (Number.isFinite(asSeconds)) {
      return Math.max(0, asSeconds * 1000);
    }

    const asDate = Date.parse(retryAfter);
    if (!Number.isFinite(asDate)) return null;
    return Math.max(0, asDate - Date.now());
  }

  private async parseResponseBody(response: Response): Promise<unknown> {
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      return await response.json();
    }

    const text = await response.text();
    return text.length > 0 ? text : null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stringifyError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function isUuidLike(input: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input);
}
