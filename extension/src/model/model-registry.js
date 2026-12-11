import { assertModelProvider } from "../contracts/model-interface.js";
import { GeminiModelAdapter } from "./gemini-adapter.js";
import { GroqModelAdapter } from "./groq-adapter.js";
import { LocalSlmAdapter } from "./slm-adapter.js";

const PROVIDERS = {
  groq: (deps) => new GroqModelAdapter(deps),
  gemini: (deps) => new GeminiModelAdapter(deps),
  "slm-local": (deps) => new LocalSlmAdapter(deps)
};

export async function createModelProvider(settings = {}, deps = {}) {
  const providerId = settings.provider && PROVIDERS[settings.provider] ? settings.provider : "groq";
  const provider = PROVIDERS[providerId](deps);
  assertModelProvider(provider);
  await provider.init(settings);
  return provider;
}

export function listRegisteredProviders() {
  return Object.keys(PROVIDERS);
}
