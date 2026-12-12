export const LM_STUDIO_MESSAGE = "pw:lm-studio:infer";
export const LM_STUDIO_CANCEL = "pw:lm-studio:cancel";
export const LM_STUDIO_URL = "http://127.0.0.1:1234/v1";
export const LOCAL_MODES = ["auto", "lm-studio"];

export class LocalInferenceError extends Error {
  constructor(code, message, { transient = false, retryAfterMs = 0 } = {}) {
    super(message);
    this.code = code;
    this.transient = transient;
    this.retryAfterMs = retryAfterMs;
  }
}

export function withInferenceDeadline(call, deadline, signal) {
  return new Promise((resolve, reject) => {
    const finish = (callback) => (value) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      callback(value);
    };
    const fail = finish(reject);
    const cancelled = () => new LocalInferenceError("CANCELLED", "Local inference was cancelled.");
    const timeout = () => new LocalInferenceError("TIMEOUT", "Local inference timed out. Please retry.");
    const abort = () => fail(cancelled());
    const timer = setTimeout(() => fail(timeout()), Math.max(0, deadline - Date.now()));
    signal?.addEventListener("abort", abort, { once: true });
    Promise.resolve().then(() => {
      if (signal?.aborted) throw cancelled();
      if (Date.now() >= deadline) throw timeout();
      return call();
    }).then(finish(resolve), fail);
  });
}

export function normalizeLmStudioUrl(value) {
  let url;
  try {
    url = new URL(String(value || LM_STUDIO_URL).trim());
  } catch {
    throw new LocalInferenceError("CONFIG", "Enter a valid LM Studio loopback URL in Settings.");
  }
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.username ||
      url.password || url.search || url.hash || !/^\/(?:v1(?:\/v1)*\/?)?$/.test(url.pathname)) {
    throw new LocalInferenceError("CONFIG", "Use http://127.0.0.1 with your LM Studio server port in Settings.");
  }
  return `${url.origin}/v1`;
}

export function readLmStudioConfig(settings = {}) {
  return {
    baseUrl: normalizeLmStudioUrl(settings.lmStudioBaseUrl),
    modelId: String(settings.lmStudioModelId ?? "").trim(),
    apiKey: String(settings.lmStudioApiKey ?? "").trim(),
    maxTokens: boundedInt(settings.lmStudioMaxTokens, 512, 32, 4096),
    contextTokens: boundedInt(settings.lmStudioContextTokens, 4096, 1024, 131072),
    timeoutMs: boundedInt(settings.lmStudioTimeoutMs, 60000, 1000, 60000),
    healthTimeoutMs: boundedInt(settings.lmStudioHealthTimeoutMs, 4000, 500, 5000),
    retries: boundedInt(settings.lmStudioMaxRetries, 1, 0, 1),
    cooldownMs: boundedInt(settings.lmStudioCooldownMs, 15000, 1000, 60000)
  };
}

export function validateHostConfig(config) {
  if (!config || typeof config !== "object" || typeof config.modelId !== "string" ||
      typeof config.apiKey !== "string" || config.modelId.length > 256 || config.apiKey.length > 4096 ||
      /[\r\n]/.test(config.apiKey)) {
    throw new LocalInferenceError("CONFIG", "Check the LM Studio model identifier and API token in Settings.");
  }
  return readLmStudioConfig({
    lmStudioBaseUrl: config.baseUrl, lmStudioModelId: config.modelId, lmStudioApiKey: config.apiKey,
    lmStudioMaxTokens: config.maxTokens, lmStudioContextTokens: config.contextTokens,
    lmStudioTimeoutMs: config.timeoutMs, lmStudioHealthTimeoutMs: config.healthTimeoutMs,
    lmStudioMaxRetries: config.retries, lmStudioCooldownMs: config.cooldownMs
  });
}

function boundedInt(value, fallback, min, max) {
  const number = Number(value);
  return value != null && value !== "" && Number.isInteger(number)
    ? Math.min(max, Math.max(min, number)) : fallback;
}
