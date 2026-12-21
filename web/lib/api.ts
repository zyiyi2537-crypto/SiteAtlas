// Console API client — same contract as legacy console/public/app.js:
// same-origin session cookie + x-csrf-token header once known.
let csrfToken = "";

export function setCsrfToken(token: string) {
  csrfToken = token || "";
}

export async function api<T = unknown>(
  path: string,
  opts: RequestInit = {},
): Promise<T> {
  const headers = new Headers(opts.headers || {});
  if (csrfToken) headers.set("x-csrf-token", csrfToken);
  const hasBody = opts.body !== undefined && opts.body !== null;
  if (hasBody && !(opts.body instanceof FormData) && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const response = await fetch(path, {
    ...opts,
    headers,
    credentials: "same-origin",
  });
  const data = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    csrfToken?: string;
  } & T;
  if (data && typeof data === "object" && "csrfToken" in data && data.csrfToken) {
    setCsrfToken(String(data.csrfToken));
  }
  if (!response.ok || data.ok === false) {
    throw new Error(data.error || `请求失败（${response.status}）`);
  }
  return data;
}
