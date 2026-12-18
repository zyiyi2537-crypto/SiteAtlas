// Model provider fallback: primary relay first (Jojocode), fallback
// relay (CostRouter) only on funds/rate-limit/server/timeout failure.
// Keys are read from env by callers and never logged here; log lines
// carry provider label + model + reason only.

const str = (v, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export function modelEndpoint(apiUrl) {
  const url = new URL(apiUrl);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("model API URL is invalid");
  }
  const pathname = url.pathname.replace(/\/+$/, "");
  url.pathname = pathname.endsWith("/chat/completions") ? pathname : `${pathname}/chat/completions`;
  url.search = "";
  url.hash = "";
  return url.toString();
}

function provider(label, apiUrl, apiKey, model) {
  if (!apiUrl || !apiKey || !model) return null;
  try {
    return { label, endpoint: modelEndpoint(apiUrl), apiKey, model };
  } catch {
    return null;
  }
}

// env: MODEL_API_URL/KEY + <modelVar>; fallback:
// FALLBACK_MODEL_API_URL/KEY + <fallbackModelVar> (falls back to
// FALLBACK_MODEL_NAME, then primary model name).
export function providersFromEnv(env = process.env, {
  modelVar = "MODEL_NAME",
  fallbackModelVar = "FALLBACK_MODEL_NAME",
  defaultModel = "",
} = {}) {
  const primaryModel = str(env[modelVar], 200) || defaultModel;
  const fallbackModel = str(env[fallbackModelVar], 200)
    || str(env.FALLBACK_MODEL_NAME, 200) || primaryModel;
  return [
    provider("primary", str(env.MODEL_API_URL), str(env.MODEL_API_KEY, 1000), primaryModel),
    provider("fallback", str(env.FALLBACK_MODEL_API_URL), str(env.FALLBACK_MODEL_API_KEY, 1000), fallbackModel),
  ].filter(Boolean);
}

// Fail over on insufficient funds (402/403), timeout (408), rate
// limit (429) and server errors (5xx). Other 4xx are request errors:
// retrying on another relay would not help and could mask bugs.
export function isFailoverStatus(status) {
  return status === 402 || status === 403 || status === 408
    || status === 429 || (status >= 500 && status <= 599);
}

export class ModelHttpError extends Error {
  constructor(status) {
    super(`model HTTP ${status}`);
    this.status = status;
  }
}

// attempt(provider) resolves on success, throws ModelHttpError or a
// network/timeout error. Returns { value, provider }.
export async function callWithFallback(providers, attempt, log = console.log) {
  let lastError;
  for (let i = 0; i < providers.length; i += 1) {
    const p = providers[i];
    try {
      const value = await attempt(p);
      log(JSON.stringify({ event: "model_call", provider: p.label, model: p.model, ok: true }));
      return { value, provider: p };
    } catch (error) {
      lastError = error;
      const failover = !(error instanceof ModelHttpError) || isFailoverStatus(error.status);
      log(JSON.stringify({
        event: "model_call", provider: p.label, model: p.model, ok: false,
        reason: error instanceof ModelHttpError ? `http_${error.status}` : (error?.name || "network_error"),
        failover: failover && i + 1 < providers.length,
      }));
      if (!failover || i + 1 >= providers.length) throw error;
    }
  }
  throw lastError || new Error("no model provider configured");
}
