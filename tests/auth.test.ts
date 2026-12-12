import { describe, expect, it } from "vitest";
import {
  createSessionToken,
  getAuthConfig,
  parseCookies,
  serializeSessionCookie,
  verifyPasscode,
  verifySessionToken,
} from "../lib/auth.js";

const SECRET = "x".repeat(40);

describe("getAuthConfig", () => {
  it("requires a passcode and a long enough secret", () => {
    expect(getAuthConfig({})).toBeNull();
    expect(getAuthConfig({ SCROLL_PASSCODE: "open sesame" })).toBeNull();
    expect(getAuthConfig({ SCROLL_PASSCODE: "open sesame", SCROLL_SESSION_SECRET: "short" })).toBeNull();
    expect(getAuthConfig({ SCROLL_PASSCODE: "open sesame", SCROLL_SESSION_SECRET: SECRET })).toEqual({
      passcode: "open sesame",
      secret: SECRET,
    });
  });
});

describe("verifyPasscode", () => {
  it("accepts only the exact passcode (ignoring surrounding whitespace)", () => {
    expect(verifyPasscode("open sesame", "open sesame")).toBe(true);
    expect(verifyPasscode("  open sesame ", "open sesame")).toBe(true);
    expect(verifyPasscode("open sesam", "open sesame")).toBe(false);
    expect(verifyPasscode("", "open sesame")).toBe(false);
    expect(verifyPasscode(1234, "1234")).toBe(false);
    expect(verifyPasscode(undefined, "1234")).toBe(false);
    expect(verifyPasscode("a".repeat(300), "a".repeat(300))).toBe(false);
  });
});

describe("session tokens", () => {
  it("round-trips a signed session", () => {
    const now = Date.UTC(2026, 0, 1);
    const { token, session } = createSessionToken(SECRET, now, 60);
    expect(verifySessionToken(token, SECRET, now)).toEqual(session);
  });

  it("rejects tampered, foreign, and expired tokens", () => {
    const now = Date.UTC(2026, 0, 1);
    const { token } = createSessionToken(SECRET, now, 60);
    const [payload, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ sub: "attacker-sub-1", exp: 9999999999 })).toString("base64url");
    expect(verifySessionToken(forged + "." + sig, SECRET, now)).toBeNull();
    expect(verifySessionToken(payload + "." + sig.slice(0, -2) + "AA", SECRET, now)).toBeNull();
    expect(verifySessionToken(token, "y".repeat(40), now)).toBeNull();
    expect(verifySessionToken(token, SECRET, now + 61_000)).toBeNull();
    expect(verifySessionToken("garbage", SECRET, now)).toBeNull();
    expect(verifySessionToken(undefined, SECRET, now)).toBeNull();
  });
});

describe("cookies", () => {
  it("parses cookie headers", () => {
    expect(parseCookies("a=1; scroll_session=abc.def; b=x%20y")).toEqual({ a: "1", scroll_session: "abc.def", b: "x y" });
    expect(parseCookies(undefined)).toEqual({});
  });

  it("serializes a hardened session cookie", () => {
    const cookie = serializeSessionCookie("tok", 100, true);
    expect(cookie).toContain("scroll_session=tok");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Secure");
    expect(serializeSessionCookie("tok", 100, false)).not.toContain("Secure");
  });
});
