import { describe, expect, it } from "vitest";
import { KEYS, MAX_TOMBSTONES, TOMBSTONE_TTL_MS, TRASH_TTL_SECONDS, applyDelta, loadCanvas } from "../lib/canvasStore.js";
import { createMemoryRedis } from "../lib/memoryRedis.js";

const rec = (id: string, v = 1) => ({ id, typeName: "shape" as const, v });

describe("canvas store", () => {
  it("saves, loads, and soft-deletes records", async () => {
    let clock = 1_000_000;
    const redis = createMemoryRedis(() => clock);
    await applyDelta(redis, { upserted: { "shape:a": rec("shape:a"), "shape:b": rec("shape:b") }, deleted: [] }, clock);
    expect((await loadCanvas(redis, clock)).shapes).toEqual({ "shape:a": rec("shape:a"), "shape:b": rec("shape:b") });

    await applyDelta(redis, { upserted: {}, deleted: ["shape:a"] }, clock);
    const state = await loadCanvas(redis, clock);
    expect(Object.keys(state.shapes)).toEqual(["shape:b"]);
    expect(state.deleted).toEqual(["shape:a"]);
    expect(JSON.parse((await redis.get(KEYS.trashPrefix + "shape:a"))!)).toEqual(rec("shape:a"));

    // trash expires
    clock += TRASH_TTL_SECONDS * 1000 + 1;
    expect(await redis.get(KEYS.trashPrefix + "shape:a")).toBeNull();
  });

  it("restoring a deleted record clears its tombstone", async () => {
    const redis = createMemoryRedis();
    await applyDelta(redis, { upserted: { "shape:a": rec("shape:a") }, deleted: [] });
    await applyDelta(redis, { upserted: {}, deleted: ["shape:a"] });
    await applyDelta(redis, { upserted: { "shape:a": rec("shape:a", 2) }, deleted: [] });
    const state = await loadCanvas(redis);
    expect(state.shapes).toEqual({ "shape:a": rec("shape:a", 2) });
    expect(state.deleted).toEqual([]);
  });

  it("expires old tombstones and caps their number", async () => {
    const t0 = 10 * TOMBSTONE_TTL_MS;
    const redis = createMemoryRedis(() => t0);
    await applyDelta(redis, { upserted: {}, deleted: ["shape:old"] }, t0 - TOMBSTONE_TTL_MS - 1);
    await applyDelta(redis, { upserted: {}, deleted: ["shape:new"] }, t0);
    expect((await loadCanvas(redis, t0)).deleted).toEqual(["shape:new"]);

    const ids = Array.from({ length: MAX_TOMBSTONES + 10 }, (_, i) => "shape:t" + i);
    for (let i = 0; i < ids.length; i += 1000) {
      await applyDelta(redis, { upserted: {}, deleted: ids.slice(i, i + 1000) }, t0 + i);
    }
    expect((await loadCanvas(redis, t0 + ids.length)).deleted.length).toBe(MAX_TOMBSTONES);
  });

  it("migrates the legacy deleted set and backfills the shape index", async () => {
    const redis = createMemoryRedis();
    await redis.set(KEYS.shapePrefix + "shape:legacy", JSON.stringify(rec("shape:legacy")));
    await redis.sAdd(KEYS.legacyDeleted, ["shape:gone"]);
    const state = await loadCanvas(redis);
    expect(state.shapes).toEqual({ "shape:legacy": rec("shape:legacy") });
    expect(state.deleted).toEqual(["shape:gone"]);
    expect(await redis.exists(KEYS.legacyDeleted)).toBe(0);
    expect(await redis.sMembers(KEYS.shapeIndex)).toEqual(["shape:legacy"]);
  });
});
