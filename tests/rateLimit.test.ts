import { describe, expect, it } from "vitest";
import { checkRateLimit, checkRateLimitShared, resetRateLimits } from "../lib/rateLimit.js";
import { createMemoryRedis } from "../lib/memoryRedis.js";
import { computeBackoffMs, isAuthError } from "../lib/redisStore.js";
import { fitWithin } from "../src/lib/imageCompression.js";

describe("rate limiting", () => {
  it("allows up to the limit per window", () => {
    resetRateLimits();
    const t = 1_000;
    for (let i = 0; i < 3; i++) expect(checkRateLimit("k", 3, 1000, t).allowed).toBe(true);
    const blocked = checkRateLimit("k", 3, 1000, t + 10);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(1);
    expect(checkRateLimit("k", 3, 1000, t + 1000).allowed).toBe(true);
  });

  it("shares counts through redis", async () => {
    const redis = createMemoryRedis(() => 5_000);
    for (let i = 0; i < 2; i++) expect((await checkRateLimitShared(redis, "login:ip", 2, 60_000, 5_000)).allowed).toBe(true);
    expect((await checkRateLimitShared(redis, "login:ip", 2, 60_000, 5_000)).allowed).toBe(false);
  });
});

describe("redis error handling", () => {
  it("only treats real credential errors as auth errors", () => {
    expect(isAuthError(new Error("WRONGPASS invalid username-password pair"))).toBe(true);
    expect(isAuthError(new Error("NOAUTH Authentication required."))).toBe(true);
    expect(isAuthError(new Error("Socket closed unexpectedly (author: proxy)"))).toBe(false);
    expect(isAuthError(new Error("Connection timeout"))).toBe(false);
  });

  it("backs off exponentially with a cap", () => {
    expect(computeBackoffMs(1, false)).toBe(500);
    expect(computeBackoffMs(3, false)).toBe(2000);
    expect(computeBackoffMs(20, false)).toBe(30_000);
    expect(computeBackoffMs(1, true)).toBe(300_000);
  });
});

describe("fitWithin", () => {
  it("keeps aspect ratio and never upscales", () => {
    expect(fitWithin(4000, 2000, 440)).toEqual({ w: 440, h: 220 });
    expect(fitWithin(300, 200, 440)).toEqual({ w: 300, h: 200 });
    expect(fitWithin(100, 5000, 440)).toEqual({ w: 9, h: 440 });
    expect(fitWithin(0, 10, 440)).toEqual({ w: 0, h: 0 });
  });
});
