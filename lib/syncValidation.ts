// Validation for POST /api/sync-state payloads.

export const SYNC_LIMITS = {
  maxBodyBytes: 1_000_000,
  maxRecordBytes: 400_000,
  maxUpserts: 500,
  maxDeletes: 1_000,
};

export const RECORD_ID_RE = /^(shape|asset):[A-Za-z0-9_-]{1,64}$/;

export interface CanvasRecord {
  id: string;
  typeName: "shape" | "asset";
  [key: string]: unknown;
}

export interface SyncDelta {
  upserted: Record<string, CanvasRecord>;
  deleted: string[];
}

export type ValidationResult = { ok: true; value: SyncDelta } | { ok: false; error: string };

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

export function validateSyncPayload(body: unknown, bodyBytes: number, limits = SYNC_LIMITS): ValidationResult {
  if (bodyBytes > limits.maxBodyBytes) return { ok: false, error: "Payload too large" };
  if (!isPlainObject(body)) return { ok: false, error: "Body must be a JSON object" };

  const allowedKeys = new Set(["upserted", "deleted"]);
  for (const key of Object.keys(body)) {
    if (!allowedKeys.has(key)) return { ok: false, error: "Unexpected field: " + key };
  }

  const upsertedRaw = body.upserted ?? {};
  const deletedRaw = body.deleted ?? [];
  if (!isPlainObject(upsertedRaw)) return { ok: false, error: "upserted must be an object" };
  if (!Array.isArray(deletedRaw)) return { ok: false, error: "deleted must be an array" };

  const upsertEntries = Object.entries(upsertedRaw);
  if (upsertEntries.length > limits.maxUpserts) return { ok: false, error: "Too many records in one request" };
  if (deletedRaw.length > limits.maxDeletes) return { ok: false, error: "Too many deletions in one request" };

  const upserted: Record<string, CanvasRecord> = {};
  for (const [id, record] of upsertEntries) {
    if (!RECORD_ID_RE.test(id)) return { ok: false, error: "Invalid record id" };
    if (!isPlainObject(record)) return { ok: false, error: "Record " + id + " must be an object" };
    if (record.id !== id) return { ok: false, error: "Record id mismatch for " + id };
    if (record.typeName !== "shape" && record.typeName !== "asset") {
      return { ok: false, error: "Record " + id + " has an unsupported typeName" };
    }
    if (!id.startsWith(record.typeName + ":")) return { ok: false, error: "Record " + id + " typeName does not match id" };
    if (JSON.stringify(record).length > limits.maxRecordBytes) return { ok: false, error: "Record " + id + " is too large" };
    upserted[id] = record as CanvasRecord;
  }

  const deleted: string[] = [];
  for (const id of deletedRaw) {
    if (typeof id !== "string" || !RECORD_ID_RE.test(id)) return { ok: false, error: "Invalid id in deleted" };
    if (!(id in upserted)) deleted.push(id);
  }

  return { ok: true, value: { upserted, deleted: Array.from(new Set(deleted)) } };
}
