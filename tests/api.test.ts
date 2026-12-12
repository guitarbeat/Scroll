import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ablyTokenHandler, { buildTokenParams } from "../api/ably-token.js";
import sessionHandler, { LOGIN_ATTEMPT_LIMIT } from "../api/session.js";
import syncStateHandler from "../api/sync-state.js";
import { resetRateLimits } from "../lib/rateLimit.js";
import { resetMemoryStorage } from "../lib/storage.js";
import { fakeReq, fakeRes, jsonHeaders } from "./helpers.js";

const PASSCODE = "quill and ink";

async function login(): Promise<string> {
  const res = fakeRes();
  await sessionHandler(fakeReq({ method: "POST", headers: jsonHeaders, body: { passcode: PASSCODE } }), res);
  expect(res.statusCode).toBe(200);
  const cookie = String(res.headers["set-cookie"]);
  return cookie.split(";")[0];
}

beforeEach(() => {
  vi.stubEnv("SCROLL_PASSCODE", PASSCODE);
  vi.stubEnv("SCROLL_SESSION_SECRET", "s".repeat(48));
  vi.stubEnv("REDIS_URL", "");
  vi.stubEnv("KV_URL", "");
  resetRateLimits();
  resetMemoryStorage();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("/api/session", () => {
  it("reports configuration and authentication state", async () => {
    const res = fakeRes();
    await sessionHandler(fakeReq(), res);
    expect(res.body).toEqual({ configured: true, authenticated: false });

    const cookie = await login();
    const res2 = fakeRes();
    await sessionHandler(fakeReq({ cookie }), res2);
    expect(res2.body).toEqual({ configured: true, authenticated: true });
  });

  it("sets a hardened cookie on success and rejects wrong passcodes", async () => {
    const ok = fakeRes();
    await sessionHandler(fakeReq({ method: "POST", headers: jsonHeaders, body: { passcode: PASSCODE } }), ok);
    expect(String(ok.headers["set-cookie"])).toMatch(/HttpOnly; SameSite=Lax; Max-Age=\d+; Secure/);

    const bad = fakeRes();
    await sessionHandler(fakeReq({ method: "POST", headers: jsonHeaders, body: { passcode: "nope" } }), bad);
    expect(bad.statusCode).toBe(401);
    expect(bad.headers["set-cookie"]).toBeUndefined();
  });

  it("requires JSON for login", async () => {
    const res = fakeRes();
    await sessionHandler(fakeReq({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "passcode=x" }), res);
    expect(res.statusCode).toBe(415);
  });

  it("rate-limits passcode attempts per IP", async () => {
    for (let i = 0; i < LOGIN_ATTEMPT_LIMIT; i++) {
      const res = fakeRes();
      await sessionHandler(fakeReq({ method: "POST", headers: jsonHeaders, body: { passcode: "wrong" } }), res);
      expect(res.statusCode).toBe(401);
    }
    const res = fakeRes();
    await sessionHandler(fakeReq({ method: "POST", headers: jsonHeaders, body: { passcode: PASSCODE } }), res);
    expect(res.statusCode).toBe(429);
    expect(res.headers["retry-after"]).toBeDefined();
  });

  it("fails closed when not configured", async () => {
    vi.stubEnv("SCROLL_SESSION_SECRET", "");
    const res = fakeRes();
    await sessionHandler(fakeReq({ method: "POST", headers: jsonHeaders, body: { passcode: PASSCODE } }), res);
    expect(res.statusCode).toBe(503);
    const sync = fakeRes();
    await syncStateHandler(fakeReq(), sync);
    expect(sync.statusCode).toBe(503);
  });
});

describe("/api/sync-state", () => {
  it("requires a session", async () => {
    const get = fakeRes();
    await syncStateHandler(fakeReq(), get);
    expect(get.statusCode).toBe(401);

    const post = fakeRes();
    await syncStateHandler(fakeReq({ method: "POST", headers: jsonHeaders, body: { upserted: {}, deleted: [] } }), post);
    expect(post.statusCode).toBe(401);

    const forged = fakeRes();
    await syncStateHandler(fakeReq({ cookie: "scroll_session=abc.def" }), forged);
    expect(forged.statusCode).toBe(401);
  });

  it("persists and returns validated deltas", async () => {
    const cookie = await login();
    const record = { id: "shape:one", typeName: "shape", type: "draw" };
    const post = fakeRes();
    await syncStateHandler(fakeReq({ method: "POST", cookie, headers: jsonHeaders, body: { upserted: { "shape:one": record }, deleted: [] } }), post);
    expect(post.statusCode).toBe(200);
    expect(post.body).toEqual({ success: true, database: "memory" });

    const get = fakeRes();
    await syncStateHandler(fakeReq({ cookie }), get);
    expect(get.statusCode).toBe(200);
    expect(get.body.shapes).toEqual({ "shape:one": record });
  });

  it("rejects invalid payloads and non-JSON writes", async () => {
    const cookie = await login();
    const bad = fakeRes();
    await syncStateHandler(fakeReq({ method: "POST", cookie, headers: jsonHeaders, body: { upserted: { "shape:x": { id: "shape:y", typeName: "shape" } } } }), bad);
    expect(bad.statusCode).toBe(400);

    const form = fakeRes();
    await syncStateHandler(fakeReq({ method: "POST", cookie, headers: { "content-type": "text/plain" }, body: "{}" }), form);
    expect(form.statusCode).toBe(415);
  });

  it("status check reveals no connection details", async () => {
    const cookie = await login();
    const res = fakeRes();
    await syncStateHandler(fakeReq({ cookie, query: { status: "true" } }), res);
    expect(res.body).toEqual({ redisConfigured: false, reachable: true, database: "memory" });
  });
});

describe("/api/ably-token", () => {
  it("requires a session", async () => {
    vi.stubEnv("ABLY_API_KEY", "app.key:secret");
    const res = fakeRes();
    await ablyTokenHandler(fakeReq({ query: { clientId: "someone-else" } }), res);
    expect(res.statusCode).toBe(401);
  });

  it("assigns clientId from the session and grants minimal capabilities", () => {
    const params = buildTokenParams("abcDEF123456");
    expect(params.clientId).toBe("scribe-abcDEF123456");
    expect(params.capability["scroll:cursors"]).toEqual(["presence", "subscribe"]);
    expect(params.capability["scroll:shapes"]).toEqual(["publish", "subscribe", "history"]);
  });

  it("ignores client-supplied clientId when minting", async () => {
    vi.stubEnv("ABLY_API_KEY", "appid.keyid:keysecret");
    const cookie = await login();
    const res = fakeRes();
    await ablyTokenHandler(fakeReq({ cookie, query: { clientId: "spoofed" } }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.clientId).toMatch(/^scribe-[A-Za-z0-9_-]+$/);
    const granted = JSON.parse(res.body.capability) as Record<string, string[]>;
    expect(Object.keys(granted).sort()).toEqual(["scroll:cursors", "scroll:shapes"]);
    expect(granted["scroll:cursors"].sort()).toEqual(["presence", "subscribe"]);
    expect(granted["scroll:shapes"].sort()).toEqual(["history", "publish", "subscribe"]);
  });
});
