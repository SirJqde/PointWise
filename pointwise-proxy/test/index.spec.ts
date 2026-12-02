import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import worker from "../src/index";

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>;

describe("pointwise-proxy worker", () => {
  it("reports health without exposing secrets", async () => {
    const request = new IncomingRequest("http://example.com/health");
    const ctx = createExecutionContext();
    const response = await worker.fetch(request, { GEMINI_API_KEY: "secret-key" } as Env, ctx);
    await waitOnExecutionContext(ctx);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { ok: boolean; searchReady: boolean };
    expect(body.ok).toBe(true);
    expect(body.searchReady).toBe(true);
    expect(JSON.stringify(body)).not.toContain("secret-key");
  });

  it("rejects non-POST model calls cleanly", async () => {
    const request = new IncomingRequest("http://example.com");
    const ctx = createExecutionContext();
    const response = await worker.fetch(request, {} as Env, ctx);
    await waitOnExecutionContext(ctx);
    expect(response.status).toBe(405);
  });

  it("rejects disallowed models", async () => {
    const request = new IncomingRequest("http://example.com", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "not-allowed/model", payload: { messages: [] } }),
    });
    const ctx = createExecutionContext();
    const response = await worker.fetch(request, { GEMINI_API_KEY: "secret-key" } as Env, ctx);
    await waitOnExecutionContext(ctx);
    expect(response.status).toBe(400);
  });
});
