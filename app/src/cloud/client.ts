/**
 * HTTP client for the two QCY hosts, with the silent tourist session.
 *
 * Rules from the owner: no login UI ever. The guest token is fetched lazily, persisted with the
 * guest userId, re-fetched with `?userId=` on a 401, and the request retried once. No session
 * detail reaches the UI: a failure is a plain CloudError, which queries treat as "no data".
 *
 * Do not call this from components. Every call goes through src/cloud/queries.ts.
 */

export const HOSTS = {
  /** Users, earbud firmware. */
  content: "https://appcontent.qcy.com/",
  /** Watch, product, panel, weather, dials. */
  watch: "https://api.watch.qcy.com/",
} as const;

export type CloudHost = keyof typeof HOSTS;

/** Literal vendor value, cloud-api.md section 2. */
export const APP_VERSION = "4.0.7_717";
const SESSION_KEY = "qcy.cloud.session";
const TIMEOUT_MS = 30_000;

export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

export class CloudError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message);
    this.name = "CloudError";
  }
}

interface Session {
  token: string;
  userId: number | null;
}

export interface CloudEnvelope<T> {
  code?: number;
  msg?: string;
  data?: T;
  rows?: T;
  total?: number;
}

export interface CloudRequest {
  host: CloudHost;
  path: string;
  method?: "GET" | "POST";
  query?: Record<string, string | number>;
  json?: unknown;
  form?: Record<string, string | number>;
  signal?: AbortSignal;
}

export interface CloudClientOptions {
  storage: KeyValueStore;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const encode = (params: Record<string, string | number>): string =>
  Object.entries(params)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join("&");

/**
 * A fetch whose deadline covers the body too. The app's global fetch is `expo/fetch`, which
 * resolves at the headers, so a body that stalls would otherwise hang with no timer running.
 * Anything that is not JSON reads as a null body: the status says what went wrong.
 */
export async function timedFetch(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal | null,
): Promise<{ status: number; body: unknown }> {
  const controller = new AbortController();
  const expired = new Promise<never>((_, reject) => {
    controller.signal.addEventListener("abort", () => reject(new Error("Aborted")), { once: true });
  });
  const abort = () => controller.abort();
  const timer = setTimeout(abort, timeoutMs);
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort);
  const read = async () => {
    const response = await fetchImpl(url, { ...init, signal: controller.signal });
    const body: unknown = await response.json().catch(() => null);
    return { status: response.status, body };
  };
  try {
    return await Promise.race([read(), expired]);
  } catch (error) {
    throw new CloudError(`Network failure: ${String(error)}`);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

function parseSession(text: string | null): Session | null {
  if (!text) return null;
  const parsed = JSON.parse(text) as Partial<Session> | null;
  return typeof parsed?.token === "string"
    ? { token: parsed.token, userId: parsed.userId ?? null }
    : null;
}

export class CloudClient {
  private readonly storage: KeyValueStore;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private session: Session | null = null;
  private stored: Promise<Session | null> | null = null;
  private pendingSession: Promise<Session> | null = null;

  constructor(options: CloudClientOptions) {
    this.storage = options.storage;
    this.fetchImpl = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  }

  private headers(token: string | null, contentType?: string): Record<string, string> {
    return {
      // The app is English only, whatever the phone's language: server text must match.
      lang: "en",
      country: "US",
      sys_: "android",
      app_version: APP_VERSION,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(contentType ? { "Content-Type": contentType } : {}),
    };
  }

  private send(url: string, init: RequestInit, signal?: AbortSignal) {
    return timedFetch(this.fetchImpl, url, init, this.timeoutMs, signal);
  }

  /**
   * Single flight: the startup burst of queries must all see the stored session, or each one with
   * no answer yet would ask for a new guest. Unreadable or corrupt storage just means a fresh one.
   */
  private async loadSession(): Promise<Session | null> {
    this.stored ??= this.storage
      .getItem(SESSION_KEY)
      .then((text) => parseSession(text))
      .catch(() => null)
      .then((session) => (this.session ??= session));
    await this.stored;
    return this.session;
  }

  /** Single flight, so a burst of 401s makes one tourist call. */
  private fetchSession(): Promise<Session> {
    this.pendingSession ??= this.requestSession().finally(() => {
      this.pendingSession = null;
    });
    return this.pendingSession;
  }

  private async askTourist(userId: number | null) {
    const query = userId ? `?${encode({ userId })}` : "";
    const { body } = await this.send(`${HOSTS.content}user/touristMode${query}`, {
      method: "GET",
      headers: this.headers(null),
    });
    return body as CloudEnvelope<{ token?: string; user?: { userId?: number } }> | null;
  }

  private async requestSession(): Promise<Session> {
    const known = (await this.loadSession())?.userId ?? null;
    let body = await this.askTourist(known);
    // The server may have forgotten this guest. Asking with its id again would fail for ever.
    if (!body?.data?.token && known) body = await this.askTourist(null);
    const token = body?.data?.token;
    if (!token) throw new CloudError("No session", body?.code);
    const session: Session = { token, userId: body?.data?.user?.userId ?? known };
    this.session = session;
    // Kept in memory either way. If saving failed, the next launch asks for a session again.
    await this.storage.setItem(SESSION_KEY, JSON.stringify(session)).catch(() => undefined);
    return session;
  }

  private async token(): Promise<string> {
    const session = (await this.loadSession()) ?? (await this.fetchSession());
    return session.token;
  }

  private async attempt<T>(
    request: CloudRequest,
    token: string,
  ): Promise<{ status: number; body: CloudEnvelope<T> | null }> {
    const { host, path, method, query, json, form, signal } = request;
    const url = `${HOSTS[host]}${path}${query ? `?${encode(query)}` : ""}`;
    let body: string | undefined;
    let contentType: string | undefined;
    if (json !== undefined) {
      body = JSON.stringify(json);
      contentType = "application/json; charset=utf-8";
    } else if (form) {
      body = encode(form);
      contentType = "application/x-www-form-urlencoded";
    }
    const { status, body: parsed } = await this.send(
      url,
      {
        method: method ?? (body === undefined ? "GET" : "POST"),
        headers: this.headers(token, contentType),
        body,
      },
      signal,
    );
    return { status, body: parsed as CloudEnvelope<T> | null };
  }

  /** Resolves with the envelope, rejects with CloudError on anything but code 200. */
  async request<T>(request: CloudRequest): Promise<CloudEnvelope<T>> {
    const unauthorized = (r: { status: number; body: CloudEnvelope<T> | null }) =>
      r.status === 401 || r.body?.code === 401;
    const used = await this.token();
    let result = await this.attempt<T>(request, used);
    if (unauthorized(result)) {
      // A concurrent request may have refreshed already.
      const current = this.session?.token;
      const fresh = current && current !== used ? current : (await this.fetchSession()).token;
      result = await this.attempt<T>(request, fresh);
    }
    const { status, body } = result;
    if (status < 200 || status >= 300 || !body) throw new CloudError(`HTTP ${status}`, status);
    if (body.code !== undefined && body.code !== 200) {
      throw new CloudError(body.msg ?? "Cloud error", body.code);
    }
    return body;
  }

  async data<T>(request: CloudRequest): Promise<T | null> {
    return (await this.request<T>(request)).data ?? null;
  }
}
