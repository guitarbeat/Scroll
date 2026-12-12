import type { SyncMulti, SyncRedis } from "./redisStore.js";

// In-process stand-in for Redis used when REDIS_URL/KV_URL is not set (local
// development only — data lives in memory and is lost on restart) and in tests.

type Members = string | string[];
const list = (m: Members) => (Array.isArray(m) ? m : [m]);

export function createMemoryRedis(now: () => number = Date.now): SyncRedis {
  const strings = new Map<string, { value: string; expiresAt?: number }>();
  const sets = new Map<string, Set<string>>();
  const zsets = new Map<string, Map<string, number>>();

  const live = (key: string) => {
    const entry = strings.get(key);
    if (entry && entry.expiresAt !== undefined && entry.expiresAt <= now()) {
      strings.delete(key);
      return undefined;
    }
    return entry;
  };
  const bound = (v: number | string, isMin: boolean) =>
    v === "-inf" ? -Infinity : v === "+inf" ? Infinity : typeof v === "number" ? v : Number(v) || (isMin ? -Infinity : Infinity);
  const zSorted = (key: string) =>
    Array.from(zsets.get(key)?.entries() ?? []).sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));

  const commands = {
    set: async (key: string, value: string, options?: { EX?: number }) => {
      strings.set(key, { value, expiresAt: options?.EX ? now() + options.EX * 1000 : undefined });
      return "OK";
    },
    del: async (keys: Members) => {
      let n = 0;
      for (const k of list(keys)) {
        if (strings.delete(k)) n++;
        if (sets.delete(k)) n++;
        if (zsets.delete(k)) n++;
      }
      return n;
    },
    sAdd: async (key: string, members: Members) => {
      const s = sets.get(key) ?? new Set<string>();
      let n = 0;
      for (const m of list(members)) if (!s.has(m)) (s.add(m), n++);
      if (s.size) sets.set(key, s);
      return n;
    },
    sRem: async (key: string, members: Members) => {
      const s = sets.get(key);
      if (!s) return 0;
      let n = 0;
      for (const m of list(members)) if (s.delete(m)) n++;
      if (!s.size) sets.delete(key);
      return n;
    },
    zAdd: async (key: string, members: { score: number; value: string }[]) => {
      const z = zsets.get(key) ?? new Map<string, number>();
      for (const { score, value } of members) z.set(value, score);
      if (z.size) zsets.set(key, z);
      return members.length;
    },
    zRem: async (key: string, members: Members) => {
      const z = zsets.get(key);
      if (!z) return 0;
      let n = 0;
      for (const m of list(members)) if (z.delete(m)) n++;
      if (!z.size) zsets.delete(key);
      return n;
    },
    zRemRangeByScore: async (key: string, min: number | string, max: number | string) => {
      const z = zsets.get(key);
      if (!z) return 0;
      const lo = bound(min, true), hi = bound(max, false);
      let n = 0;
      for (const [m, s] of Array.from(z)) if (s >= lo && s <= hi) (z.delete(m), n++);
      if (!z.size) zsets.delete(key);
      return n;
    },
    zRemRangeByRank: async (key: string, start: number, stop: number) => {
      const sorted = zSorted(key);
      const len = sorted.length;
      const from = start < 0 ? Math.max(0, len + start) : start;
      const to = stop < 0 ? len + stop : Math.min(stop, len - 1);
      const z = zsets.get(key);
      let n = 0;
      for (let i = from; i <= to && z; i++) (z.delete(sorted[i][0]), n++);
      if (z && !z.size) zsets.delete(key);
      return n;
    },
    incr: async (key: string) => {
      const entry = live(key);
      const value = String((Number(entry?.value) || 0) + 1);
      strings.set(key, { value, expiresAt: entry?.expiresAt });
      return Number(value);
    },
    expire: async (key: string, seconds: number) => {
      const entry = live(key);
      if (!entry) return 0;
      entry.expiresAt = now() + seconds * 1000;
      return 1;
    },
  };

  const redis: SyncRedis = {
    ...commands,
    get: async (key) => live(key)?.value ?? null,
    mGet: async (keys) => keys.map((k) => live(k)?.value ?? null),
    exists: async (key) => (live(key) || sets.has(key) || zsets.has(key) ? 1 : 0),
    sMembers: async (key) => Array.from(sets.get(key) ?? []),
    scan: async (_cursor, { MATCH }) => {
      const prefix = MATCH.endsWith("*") ? MATCH.slice(0, -1) : MATCH;
      const keys = Array.from(strings.keys()).filter((k) => (MATCH.endsWith("*") ? k.startsWith(prefix) : k === MATCH) && live(k));
      return { cursor: "0", keys };
    },
    zRangeByScore: async (key, min, max) => {
      const lo = bound(min, true), hi = bound(max, false);
      return zSorted(key).filter(([, s]) => s >= lo && s <= hi).map(([m]) => m);
    },
    ping: async () => "PONG",
    multi: () => {
      const queue: (() => Promise<unknown>)[] = [];
      const multi = {} as SyncMulti;
      for (const [name, fn] of Object.entries(commands)) {
        (multi as any)[name] = (...args: unknown[]) => {
          queue.push(() => (fn as (...a: unknown[]) => Promise<unknown>)(...args));
          return multi;
        };
      }
      multi.exec = async () => {
        const results: unknown[] = [];
        for (const op of queue) results.push(await op());
        return results;
      };
      return multi;
    },
  };
  return redis;
}
