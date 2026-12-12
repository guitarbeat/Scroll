import { describe, expect, it } from "vitest";
import { SYNC_LIMITS, validateSyncPayload } from "../lib/syncValidation.js";

const shape = (id: string, extra: Record<string, unknown> = {}) => ({ id, typeName: "shape", type: "draw", ...extra });
const size = (v: unknown) => JSON.stringify(v).length;

describe("validateSyncPayload", () => {
  it("accepts a well-formed delta", () => {
    const body = { upserted: { "shape:abc": shape("shape:abc") }, deleted: ["shape:old", "shape:old"] };
    const result = validateSyncPayload(body, size(body));
    expect(result).toEqual({ ok: true, value: { upserted: body.upserted, deleted: ["shape:old"] } });
  });

  it("drops deletions of ids that are also upserted", () => {
    const body = { upserted: { "shape:abc": shape("shape:abc") }, deleted: ["shape:abc"] };
    const result = validateSyncPayload(body, size(body));
    expect(result.ok && result.value.deleted).toEqual([]);
  });

  it.each([
    ["non-object body", [], "Body must be a JSON object"],
    ["unknown field", { schema: {} }, "Unexpected field: schema"],
    ["bad id", { upserted: { "camera:x": { id: "camera:x", typeName: "camera" } } }, "Invalid record id"],
    ["id mismatch", { upserted: { "shape:a": shape("shape:b") } }, "Record id mismatch for shape:a"],
    ["bad typeName", { upserted: { "shape:a": { id: "shape:a", typeName: "document" } } }, "Record shape:a has an unsupported typeName"],
    ["typeName/id mismatch", { upserted: { "shape:a": { id: "shape:a", typeName: "asset" } } }, "Record shape:a typeName does not match id"],
    ["deleted not array", { deleted: "shape:a" }, "deleted must be an array"],
    ["bad deleted id", { deleted: [42] }, "Invalid id in deleted"],
  ])("rejects %s", (_name, body, error) => {
    expect(validateSyncPayload(body, size(body))).toEqual({ ok: false, error });
  });

  it("enforces size and count limits", () => {
    expect(validateSyncPayload({}, SYNC_LIMITS.maxBodyBytes + 1)).toEqual({ ok: false, error: "Payload too large" });

    const big = { upserted: { "shape:big": shape("shape:big", { blob: "x".repeat(SYNC_LIMITS.maxRecordBytes) }) } };
    expect(validateSyncPayload(big, 10)).toEqual({ ok: false, error: "Record shape:big is too large" });

    const many: Record<string, unknown> = {};
    for (let i = 0; i <= SYNC_LIMITS.maxUpserts; i++) many["shape:s" + i] = shape("shape:s" + i);
    expect(validateSyncPayload({ upserted: many }, 10)).toEqual({ ok: false, error: "Too many records in one request" });

    const dels = Array.from({ length: SYNC_LIMITS.maxDeletes + 1 }, (_, i) => "shape:d" + i);
    expect(validateSyncPayload({ deleted: dels }, 10)).toEqual({ ok: false, error: "Too many deletions in one request" });
  });
});
