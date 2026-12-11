const SESSION_KEY = "pointwise_session_v1";
const SETTINGS_KEY = "pointwise_settings_v1";

export function createStorage(chromeApi = globalThis.chrome) {
  const memory = new Map();

  async function readArea(areaName, key) {
    const area = chromeApi?.storage?.[areaName];
    if (area?.get) {
      const res = await area.get(key);
      return res?.[key] ?? null;
    }
    return memory.has(key) ? structuredClone(memory.get(key)) : null;
  }

  async function writeArea(areaName, key, value) {
    const area = chromeApi?.storage?.[areaName];
    if (area?.set) {
      await area.set({ [key]: value });
      return;
    }
    memory.set(key, structuredClone(value));
  }

  return {
    async loadSession() {
      const fast = await readArea("session", SESSION_KEY);
      if (fast) return fast;
      return readArea("local", SESSION_KEY);
    },
    async saveSession(session) {
      await writeArea("local", SESSION_KEY, session);
      await writeArea("session", SESSION_KEY, session);
    },
    async loadSettings() {
      const saved = await readArea("local", SETTINGS_KEY);
      if (!saved || (saved.provider === "gemini" && !saved.geminiApiKey)) {
        return {
          provider: "groq",
          modelName: "llama-3.3-70b-versatile",
          groqApiKey: saved?.groqApiKey || "",
          geminiApiKey: saved?.geminiApiKey || "",
          slmEndpoint: saved?.slmEndpoint || ""
        };
      }
      return saved;
    },
    async saveSettings(settings) {
      await writeArea("local", SETTINGS_KEY, settings);
    }
  };
}
