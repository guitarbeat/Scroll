import { createClient } from "redis";

// A narrow view of the Redis commands the canvas uses. The real node-redis
// client is adapted to this interface, and lib/memoryRedis.ts implements it
// in-process for local development (no REDIS_URL) and tests.

type Members = string | string[];

export interface SyncRedisCommands<R> {
  set(key: string, value: string, options?: { EX?: number }): R;
  del(keys: Members): R;
  sAdd(key: string, members: Members): R;
  sRem(key: string, members: Members): R;
  zAdd(key: string, members: { score: number; value: string }[]): R;
  zRem(key: string, members: Members): R;
  zRemRangeByScore(key: string, min: number | string, max: number | string): R;
  zRemRangeByRank(key: string, start: number, stop: number): R;
  incr(key: string): R;
  expire(key: string, seconds: number): R;
}

export interface SyncMulti extends SyncRedisCommands<SyncMulti> {
  exec(): Promise<unknown[]>;
}

export interface SyncRedis extends SyncRedisCommands<Promise<unknown>> {
  get(key: string): Promise<string | null>;
  mGet(keys: string[]): Promise<(string | null)[]>;
  exists(key: string): Promise<number>;
  sMembers(key: string): Promise<string[]>;
  scan(cursor: string, options: { MATCH: string; COUNT?: number }): Promise<{ cursor: string; keys: string[] }>;
  zRangeByScore(key: string, min: number | string, max: number | string): Promise<string[]>;
  ping(): Promise<string>;
  multi(): SyncMulti;
}

export const getRedisUrl = () => process.env.REDIS_URL || process.env.KV_URL || "";
export const isRedisConfigured = () => getRedisUrl().length > 0;

export class RedisUnavailableError extends Error {}

/** Only genuine credential problems — not every message containing "auth". */
export function isAuthError(err: unknown): boolean {
  if (!err) return false;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("wrongpass") ||
    msg.includes("invalid username-password") ||
    msg.includes("user is disabled") ||
    msg.startsWith("noauth") ||
    msg.includes("noauth authentication required")
  );
}

/** Exponential backoff between reconnect attempts; auth failures wait longer. */
export function computeBackoffMs(consecutiveFailures: number, authError: boolean): number {
  if (authError) return 5 * 60_000;
  const n = Math.max(1, consecutiveFailures);
  return Math.min(30_000, 500 * 2 ** (n - 1));
}

// node-redis's generic client types are very deep; the adapter below is the
// typed surface, so keep the raw client loosely typed.
interface RealClient {
  isReady: boolean;
  connect(): Promise<unknown>;
  on(event: "error", listener: (err: unknown) => void): unknown;
}

let client: RealClient | null = null;
let adapter: SyncRedis | null = null;
let connecting: Promise<SyncRedis> | null = null;
let consecutiveFailures = 0;
let retryAt = 0;

function closeQuietly(c: RealClient | null) {
  if (!c) return;
  try {
    const anyClient = c as any;
    const result = typeof anyClient.destroy === "function" ? anyClient.destroy() : anyClient.disconnect?.();
    if (result && typeof result.catch === "function") result.catch(() => {});
  } catch {
    /* already closed */
  }
}

/** Call after a failed command: drops the connection and schedules a backoff. */
export function reportRedisFailure(err: unknown) {
  consecutiveFailures += 1;
  retryAt = Date.now() + computeBackoffMs(consecutiveFailures, isAuthError(err));
  console.error("[redis] command failed:", err instanceof Error ? err.message : String(err));
  closeQuietly(client);
  client = null;
  adapter = null;
}

function adapt(c: RealClient): SyncRedis {
  const r = c as any;
  return {
    get: (k) => r.get(k),
    mGet: (keys) => r.mGet(keys),
    exists: (k) => r.exists(k),
    sMembers: (k) => r.sMembers(k),
    scan: async (cursor, options) => {
      const reply = await r.scan(cursor, options);
      return { cursor: String(reply.cursor), keys: reply.keys };
    },
    zRangeByScore: (k, min, max) => r.zRange(k, min, max, { BY: "SCORE" }),
    ping: () => r.ping(),
    set: (k, v, o) => (o?.EX ? r.set(k, v, { EX: o.EX }) : r.set(k, v)),
    del: (k) => r.del(k),
    sAdd: (k, m) => r.sAdd(k, m),
    sRem: (k, m) => r.sRem(k, m),
    zAdd: (k, m) => r.zAdd(k, m),
    zRem: (k, m) => r.zRem(k, m),
    zRemRangeByScore: (k, min, max) => r.zRemRangeByScore(k, min, max),
    zRemRangeByRank: (k, start, stop) => r.zRemRangeByRank(k, start, stop),
    incr: (k) => r.incr(k),
    expire: (k, s) => r.expire(k, s),
    multi: () => r.multi() as SyncMulti,
  };
}

/**
 * Returns a connected Redis adapter, or null when Redis is not configured.
 * Throws RedisUnavailableError while backing off after failures.
 */
export async function getRedis(): Promise<SyncRedis | null> {
  const url = getRedisUrl();
  if (!url) return null;
  if (client?.isReady && adapter) return adapter;
  if (Date.now() < retryAt) throw new RedisUnavailableError("Redis temporarily unavailable");
  if (!connecting) {
    connecting = (async () => {
      const c = createClient({
        url,
        socket: {
          connectTimeout: 5000,
          reconnectStrategy: (retries: number, cause: Error) =>
            isAuthError(cause) || retries >= 3 ? false : Math.min(200 * 2 ** retries, 2000),
        },
      }) as unknown as RealClient;
      c.on("error", (err: unknown) => {
        console.error("[redis] client error:", err instanceof Error ? err.message : String(err));
      });
      try {
        await c.connect();
      } catch (err) {
        closeQuietly(c);
        reportRedisFailure(err);
        throw new RedisUnavailableError("Could not connect to Redis");
      }
      client = c;
      adapter = adapt(c);
      consecutiveFailures = 0;
      retryAt = 0;
      return adapter;
    })().finally(() => {
      connecting = null;
    });
  }
  return connecting;
}
