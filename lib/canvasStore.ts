import type { SyncRedis } from "./redisStore.js";
import type { SyncDelta } from "./syncValidation.js";

// Key layout
//   canvas:schema          tldraw schema (legacy; read-only)
//   canvas:shape:<id>      one key per shape / asset record
//   canvas:shape-ids       Set index of live record ids (avoids SCAN on every load)
//   canvas:tombstones      Sorted set of deleted ids scored by deletion time (bounded)
//   canvas:trash:<id>      soft-deleted record, kept for TRASH_TTL_SECONDS for recovery
//   canvas:deleted         legacy unbounded Set, migrated into canvas:tombstones on first use

export const KEYS = {
  schema: "canvas:schema",
  shapePrefix: "canvas:shape:",
  shapeIndex: "canvas:shape-ids",
  tombstones: "canvas:tombstones",
  trashPrefix: "canvas:trash:",
  legacyDeleted: "canvas:deleted",
};

export const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_TOMBSTONES = 5_000;
export const TRASH_TTL_SECONDS = 14 * 24 * 60 * 60;
const MGET_CHUNK = 500;

export interface CanvasState {
  schema: unknown;
  shapes: Record<string, unknown>;
  deleted: string[];
}

const migrated = new WeakSet<object>();

export async function migrateLegacyTombstones(redis: SyncRedis, now = Date.now()) {
  if (migrated.has(redis)) return;
  const legacy = await redis.sMembers(KEYS.legacyDeleted);
  if (legacy.length > 0) {
    const multi = redis.multi();
    for (let i = 0; i < legacy.length; i += MGET_CHUNK) {
      multi.zAdd(KEYS.tombstones, legacy.slice(i, i + MGET_CHUNK).map((value) => ({ score: now, value })));
    }
    multi.del(KEYS.legacyDeleted);
    multi.zRemRangeByRank(KEYS.tombstones, 0, -(MAX_TOMBSTONES + 1));
    await multi.exec();
  }
  migrated.add(redis);
}

async function scanKeys(redis: SyncRedis, pattern: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor = "0";
  do {
    const reply = await redis.scan(cursor, { MATCH: pattern, COUNT: 500 });
    cursor = reply.cursor;
    keys.push(...reply.keys);
  } while (cursor !== "0");
  return keys;
}

export async function loadCanvas(redis: SyncRedis, now = Date.now()): Promise<CanvasState> {
  await migrateLegacyTombstones(redis, now);

  let ids = await redis.sMembers(KEYS.shapeIndex);
  if (ids.length === 0) {
    // Index missing (first run after upgrade) — backfill it once from a SCAN.
    const keys = await scanKeys(redis, KEYS.shapePrefix + "*");
    ids = keys.map((k) => k.slice(KEYS.shapePrefix.length));
    if (ids.length > 0) await redis.sAdd(KEYS.shapeIndex, ids);
  }

  const shapes: Record<string, unknown> = {};
  const stale: string[] = [];
  for (let i = 0; i < ids.length; i += MGET_CHUNK) {
    const chunk = ids.slice(i, i + MGET_CHUNK);
    const values = await redis.mGet(chunk.map((id) => KEYS.shapePrefix + id));
    chunk.forEach((id, j) => {
      const raw = values[j];
      if (!raw) return void stale.push(id);
      try {
        shapes[id] = JSON.parse(raw);
      } catch {
        console.warn("[canvas] skipping unparseable record", id);
      }
    });
  }
  if (stale.length > 0) await redis.sRem(KEYS.shapeIndex, stale);

  const [schemaRaw, deleted] = await Promise.all([
    redis.get(KEYS.schema),
    redis.zRangeByScore(KEYS.tombstones, now - TOMBSTONE_TTL_MS, "+inf"),
  ]);
  let schema: unknown = null;
  if (schemaRaw) {
    try {
      schema = JSON.parse(schemaRaw);
    } catch {
      schema = null;
    }
  }
  return { schema, shapes, deleted };
}

export async function applyDelta(redis: SyncRedis, delta: SyncDelta, now = Date.now()): Promise<void> {
  await migrateLegacyTombstones(redis, now);

  const upsertIds = Object.keys(delta.upserted);
  const previous = delta.deleted.length > 0
    ? await redis.mGet(delta.deleted.map((id) => KEYS.shapePrefix + id))
    : [];

  const multi = redis.multi();
  for (const id of upsertIds) {
    multi.set(KEYS.shapePrefix + id, JSON.stringify(delta.upserted[id]));
  }
  if (upsertIds.length > 0) {
    multi.sAdd(KEYS.shapeIndex, upsertIds);
    multi.zRem(KEYS.tombstones, upsertIds);
    multi.del(upsertIds.map((id) => KEYS.trashPrefix + id));
  }

  if (delta.deleted.length > 0) {
    delta.deleted.forEach((id, i) => {
      const prior = previous[i];
      if (prior) multi.set(KEYS.trashPrefix + id, prior, { EX: TRASH_TTL_SECONDS });
    });
    multi.del(delta.deleted.map((id) => KEYS.shapePrefix + id));
    multi.sRem(KEYS.shapeIndex, delta.deleted);
    multi.zAdd(KEYS.tombstones, delta.deleted.map((value) => ({ score: now, value })));
    multi.zRemRangeByScore(KEYS.tombstones, "-inf", now - TOMBSTONE_TTL_MS);
    multi.zRemRangeByRank(KEYS.tombstones, 0, -(MAX_TOMBSTONES + 1));
  }

  await multi.exec();
}
