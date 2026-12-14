/** Web API 호출 (hive 뒤에서는 SLACK_API_URL = hive 주소) 과 response_url 응답 */

export class SlackError extends Error {
  readonly code: string;
  readonly method: string;
  constructor(code: string, method: string) {
    super(`${method}: ${code}`);
    this.code = code;
    this.method = method;
  }
}

export interface SlackApi {
  call(method: string, args: Record<string, unknown>): Promise<Record<string, unknown>>;
}

export type Responder = (url: string, body: Record<string, unknown>) => Promise<void>;

type Fetch = typeof fetch;

const TIMEOUT_MS = 10_000;

export function webClient(apiUrl: string, token: string, fetchImpl: Fetch = fetch): SlackApi {
  const base = apiUrl.endsWith("/") ? apiUrl : apiUrl + "/";
  return {
    async call(method, args) {
      for (let attempt = 0; ; attempt++) {
        const r = await fetchImpl(base + method, {
          method: "POST",
          headers: { "content-type": "application/json; charset=utf-8", authorization: `Bearer ${token}` },
          body: JSON.stringify(args),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (r.status === 429 && attempt < 2) {
          const wait = Math.min(Number(r.headers.get("retry-after") ?? "1") || 1, 10);
          await new Promise((res) => setTimeout(res, wait * 1000));
          continue;
        }
        const j = (await r.json().catch(() => ({ ok: false, error: `http_${r.status}` }))) as Record<string, unknown>;
        if (j.ok !== true) throw new SlackError(String(j.error ?? `http_${r.status}`), method);
        return j;
      }
    },
  };
}

export function httpResponder(fetchImpl: Fetch = fetch): Responder {
  return async (url, body) => {
    const r = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!r.ok) throw new Error(`response_url ${r.status}`);
  };
}
