/**
 * Release pass: the browser API client builds the right URLs. Regression: "/api-keys"
 * starts with "/api" and used to be sent as-is (404) instead of "/api/v1/api-keys".
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, http } from "@/lib/api/client";

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch(body: unknown = []) {
  const calls: Array<{ url: string; method: string }> = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? "GET" });
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  });
  return calls;
}

describe("api client URLs", () => {
  it("sends v1 resources under /api/v1, including ones whose name starts with 'api'", async () => {
    const calls = stubFetch();
    await api.apiKeys();
    await api.createApiKey("ci");
    await api.revokeApiKey("key_1");
    await api.voices();
    expect(calls).toEqual([
      { url: "/api/v1/api-keys", method: "GET" },
      { url: "/api/v1/api-keys", method: "POST" },
      { url: "/api/v1/api-keys/key_1", method: "DELETE" },
      { url: "/api/v1/voices", method: "GET" },
    ]);
  });

  it("passes absolute /api/ paths through unchanged and adds query strings", async () => {
    const calls = stubFetch({ items: [], nextCursor: null });
    await http.get("/api/events");
    await api.listGenerations({ modality: "video", limit: 5 });
    expect(calls[0]!.url).toBe("/api/events");
    expect(calls[1]!.url).toBe("/api/v1/generations?modality=video&limit=5");
  });
});
