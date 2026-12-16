import { createHash, randomUUID } from "node:crypto";
import {
  type AppendInput,
  type AuditEventKind,
  type AuditRecord,
  type Caller,
  type ChainVerification,
  FUTURE_SKEW_MS,
  GENESIS_HASH,
  MAX_METADATA_KEYS,
  MAX_REASON_LENGTH,
  REASON_REQUIRED_KINDS,
  USER_EVENT_KINDS,
} from "./types.js";

export class AuditValidationError extends Error {
  readonly code = "AUDIT_INVALID";
  constructor(message: string) {
    super(message);
    this.name = "AuditValidationError";
  }
}

export class AuditAccessError extends Error {
  readonly code = "AUDIT_ACCESS_DENIED";
  constructor(message = "Caller is not authorized to read this audit data.") {
    super(message);
    this.name = "AuditAccessError";
  }
}

const KNOWN_KINDS: ReadonlySet<string> = new Set([
  ...USER_EVENT_KINDS,
  "retention-purge",
]);

/** Max removed hashes attested per purge marker (keeps metadata small). */
const MAX_PURGE_HEADS_PER_MARKER = 25;

/** Deterministic JSON encoding so hashes are stable across runs. */
export function stableStringify(value: unknown): string {
  if (value === null) return "null";
  const t = typeof value;
  if (t === "string") return JSON.stringify(value) as string;
  if (t === "number" || t === "boolean") {
    if (t === "number" && !Number.isFinite(value)) {
      throw new AuditValidationError("Value is not JSON-serializable: non-finite number.");
    }
    return JSON.stringify(value) as string;
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(",")}]`;
  }
  if (t === "object") {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((key) => obj[key] !== undefined)
      .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(obj[key])}`).join(",")}}`;
  }
  throw new AuditValidationError("Value is not JSON-serializable.");
}

export function sha256Hex(canonical: string): string {
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

function checkActor(actor: AppendInput["actor"], label: string): void {
  for (const field of ["principal", "agent"] as const) {
    const value = actor[field];
    if (typeof value !== "string" || value.trim().length === 0) {
      throw new AuditValidationError(`${label}.${field} must be a non-empty string.`);
    }
    if (value.length > 200) {
      throw new AuditValidationError(`${label}.${field} exceeds 200 characters.`);
    }
  }
}

function normalizeBody(body: unknown): { normalized: unknown; hash?: string } {
  if (body === undefined) return { normalized: undefined };
  let normalized: unknown;
  try {
    normalized = JSON.parse(JSON.stringify(body)) as unknown;
  } catch {
    throw new AuditValidationError("body must be JSON-serializable (no cycles, no functions).");
  }
  if (normalized === undefined) return { normalized: undefined };
  return { normalized, hash: sha256Hex(stableStringify(normalized)) };
}

/** Hash over the full record content (minus its own hash). */
export function contentHashOf(record: Omit<AuditRecord, "hash">): string {
  return sha256Hex(
    stableStringify({
      seq: record.seq,
      ts: record.ts,
      actor: record.actor,
      kind: record.kind,
      reason: record.reason ?? null,
      parties: [...record.parties].sort(),
      metadata: record.metadata,
      bodyHash: record.bodyHash ?? null,
      prevHash: record.prevHash,
    }),
  );
}

/**
 * Verify a chain of records (e.g. from export). Erased records keep their
 * stored hash and are checked for linkage only, since content was deleted.
 *
 * A first record whose prevHash dangles is accepted only when a
 * retention-purge marker in the same chain attests that exact removed head
 * hash. Anything else (dropped or rewritten history) fails. Note: silently
 * truncating the chain tail is undetectable without an external anchor such
 * as a previously exported head hash or expected sequence number.
 */
export function verifyChain(records: readonly AuditRecord[]): ChainVerification {
  const attestedHeads = new Set<string>();
  for (const record of records) {
    if (record.kind !== "retention-purge") continue;
    const single = record.metadata["purgedHead"];
    if (typeof single === "string" && single.length > 0) attestedHeads.add(single);
    const multi = record.metadata["purgedHeads"];
    if (typeof multi === "string" && multi.length > 0) {
      for (const head of multi.split(",")) {
        if (head.length > 0) attestedHeads.add(head);
      }
    }
  }
  let prev: string | null = null;
  for (const record of records) {
    const linked = prev === null ? record.prevHash === GENESIS_HASH : record.prevHash === prev;
    if (!linked && !attestedHeads.has(record.prevHash)) {
      return {
        valid: false,
        checked: record.seq,
        firstBadSeq: record.seq,
        error: `Broken linkage at seq ${record.seq}: prevHash points at unknown (possibly dropped) history.`,
      };
    }
    if (!record.erased) {
      const expected = contentHashOf(record);
      if (expected !== record.hash) {
        return {
          valid: false,
          checked: record.seq,
          firstBadSeq: record.seq,
          error: `Content mismatch at seq ${record.seq}: record was modified after sealing.`,
        };
      }
    }
    prev = record.hash;
  }
  return { valid: true, checked: records.length };
}

/**
 * Append-only, hash-chained audit log.
 *
 * Privacy model:
 * - Records carry metadata only; bodies live off-record and are joined on read.
 * - list()/export() return only records where the caller is the owning
 *   principal or a listed party. Retention-purge markers carry no personal
 *   data and are visible to every caller.
 * - readBody() additionally requires owner-or-party membership; anything else
 *   throws AuditAccessError.
 */
export class AuditStore {
  private records: AuditRecord[] = [];
  private bodies = new Map<string, unknown>();

  append(input: AppendInput, now: number = Date.now()): AuditRecord {
    if (!KNOWN_KINDS.has(input.kind)) {
      throw new AuditValidationError(`Unknown audit kind: ${String(input.kind)}.`);
    }
    if (input.kind === "retention-purge") {
      throw new AuditValidationError("retention-purge markers are system-created via purgeExpired().");
    }
    checkActor(input.actor, "actor");

    const ts = input.ts ?? now;
    if (!Number.isFinite(ts)) throw new AuditValidationError("ts must be a finite number.");
    if (ts > now + FUTURE_SKEW_MS) {
      throw new AuditValidationError("ts is too far in the future.");
    }

    const reason = input.reason?.trim() ? input.reason : undefined;
    if (REASON_REQUIRED_KINDS.has(input.kind) && !reason) {
      throw new AuditValidationError(`A non-empty reason is required for ${input.kind} events.`);
    }
    if (reason && reason.length > MAX_REASON_LENGTH) {
      throw new AuditValidationError(`reason exceeds ${MAX_REASON_LENGTH} characters.`);
    }

    const parties = [...new Set(input.parties ?? [])];
    for (const party of parties) {
      if (typeof party !== "string" || party.trim().length === 0 || party.length > 200) {
        throw new AuditValidationError("parties must be non-empty strings of at most 200 characters.");
      }
      if (party === input.actor.principal) {
        throw new AuditValidationError("parties must not repeat the owning principal.");
      }
    }

    const metadata = input.metadata ?? {};
    const keys = Object.keys(metadata);
    if (keys.length > MAX_METADATA_KEYS) {
      throw new AuditValidationError(`metadata is limited to ${MAX_METADATA_KEYS} keys.`);
    }
    for (const key of keys) {
      if (key.length === 0 || key.length > 64) {
        throw new AuditValidationError("metadata keys must be 1-64 characters.");
      }
      const value = metadata[key];
      if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
        throw new AuditValidationError(`metadata.${key} must be a string, number, or boolean.`);
      }
      if (typeof value === "string" && value.length > MAX_REASON_LENGTH) {
        throw new AuditValidationError(`metadata.${key} exceeds ${MAX_REASON_LENGTH} characters.`);
      }
      if (typeof value === "number" && !Number.isFinite(value)) {
        throw new AuditValidationError(`metadata.${key} must be finite.`);
      }
    }

    const { normalized, hash: bodyHash } = normalizeBody(input.body);

    const prev = this.records.length === 0 ? GENESIS_HASH : headHash(this.records);
    const seq = this.records.length + 1;
    const candidate: Omit<AuditRecord, "hash"> = {
      id: randomUUID(),
      seq,
      ts,
      actor: { ...input.actor },
      kind: input.kind,
      ...(reason ? { reason } : {}),
      parties,
      metadata: { ...metadata },
      ...(bodyHash ? { bodyHash } : {}),
      prevHash: prev,
    };
    const record: AuditRecord = { ...candidate, hash: contentHashOf(candidate) };
    this.records.push(record);
    if (normalized !== undefined) this.bodies.set(record.id, normalized);
    return { ...record, actor: { ...record.actor }, parties: [...parties], metadata: { ...metadata } };
  }

  /** Records visible to the caller: owned, party to, or system purge markers. */
  list(caller: Caller): AuditRecord[] {
    checkActor(caller, "caller");
    return this.records.filter((record) => this.isVisibleTo(record, caller)).map(cloneRecord);
  }

  /** Body readable only by the owning principal or a listed party. */
  readBody(caller: Caller, id: string): unknown {
    checkActor(caller, "caller");
    const record = this.records.find((entry) => entry.id === id);
    if (!record || !this.isVisibleTo(record, caller) || !this.isPartyOrOwner(record, caller)) {
      throw new AuditAccessError();
    }
    if (record.erased || !this.bodies.has(id)) {
      throw new AuditAccessError("Body is no longer available (erased or never recorded).");
    }
    return this.bodies.get(id);
  }

  export(caller: Caller): { exportedAt: number; principal: string; records: AuditRecord[]; bodies: Record<string, unknown> } {
    checkActor(caller, "caller");
    const records = this.list(caller);
    const bodies: Record<string, unknown> = {};
    for (const record of records) {
      if (this.bodies.has(record.id) && this.isPartyOrOwner(record, caller)) {
        bodies[record.id] = this.bodies.get(record.id);
      }
    }
    return { exportedAt: Date.now(), principal: caller.principal, records, bodies };
  }

  verify(): ChainVerification {
    return verifyChain(this.records);
  }

  /**
   * Delete records older than (now - maxAgeMs). Bodies are dropped with them.
   * Appends a personal-data-free purge marker so the chain stays verifiable.
   */
  purgeExpired(now: number, maxAgeMs: number): { purged: number } {
    if (!Number.isFinite(now) || !Number.isFinite(maxAgeMs) || maxAgeMs < 0) {
      throw new AuditValidationError("now and maxAgeMs must be finite; maxAgeMs >= 0.");
    }
    const cutoff = now - maxAgeMs;
    const expired = this.records.filter((record) => record.kind !== "retention-purge" && record.ts < cutoff);
    if (expired.length === 0) return { purged: 0 };
    const expiredIds = new Set(expired.map((record) => record.id));
    const purgedHashes = expired.map((record) => record.hash);
    this.records = this.records.filter((record) => !expiredIds.has(record.id));
    for (const id of expiredIds) this.bodies.delete(id);
    // Attest every removed hash so remaining dangling links stay verifiable.
    // Chunked to keep marker metadata small.
    for (let offset = 0; offset < purgedHashes.length; offset += MAX_PURGE_HEADS_PER_MARKER) {
      const chunk = purgedHashes.slice(offset, offset + MAX_PURGE_HEADS_PER_MARKER);
      const prev = this.records.length === 0 ? GENESIS_HASH : headHash(this.records);
      const candidate: Omit<AuditRecord, "hash"> = {
        id: randomUUID(),
        seq: this.records.length + 1,
        ts: now,
        actor: { principal: "system", agent: "audit-store" },
        kind: "retention-purge",
        reason: "Retention window elapsed.",
        parties: [],
        metadata: { purgedCount: chunk.length, purgedBefore: cutoff, purgedHeads: chunk.join(",") },
        prevHash: prev,
      };
      this.records.push({ ...candidate, hash: contentHashOf(candidate) });
    }
    return { purged: expired.length };
  }

  /**
   * Owner-only erasure: strips reason/metadata/parties/body but keeps chain
   * linkage so tamper-evidence still holds over the remaining records.
   */
  erase(caller: Caller, id: string): AuditRecord {
    checkActor(caller, "caller");
    const index = this.records.findIndex((entry) => entry.id === id);
    if (index === -1) throw new AuditValidationError("Unknown audit record id.");
    const record = this.records[index] as AuditRecord;
    if (record.actor.principal !== caller.principal) throw new AuditAccessError();
    if (record.kind === "retention-purge") {
      throw new AuditValidationError("System purge markers cannot be erased.");
    }
    const stripped: AuditRecord = {
      ...record,
      reason: undefined,
      parties: [],
      metadata: {},
      bodyHash: undefined,
      erased: true,
    };
    this.records[index] = stripped;
    this.bodies.delete(id);
    return cloneRecord(stripped);
  }

  private isPartyOrOwner(record: AuditRecord, caller: Caller): boolean {
    if (record.kind === "retention-purge") return false;
    return record.actor.principal === caller.principal || record.parties.includes(caller.principal);
  }

  private isVisibleTo(record: AuditRecord, caller: Caller): boolean {
    if (record.kind === "retention-purge") return true;
    return this.isPartyOrOwner(record, caller);
  }
}

function headHash(records: AuditRecord[]): string {
  const head = records[records.length - 1] as AuditRecord;
  return head.hash;
}

function cloneRecord(record: AuditRecord): AuditRecord {
  return {
    ...record,
    actor: { ...record.actor },
    parties: [...record.parties],
    metadata: { ...record.metadata },
  };
}

export type { AuditEventKind, AppendInput, AuditRecord, Caller, ChainVerification };
