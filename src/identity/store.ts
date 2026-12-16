import { randomUUID } from "node:crypto";
import type { AgentIdentityRecord, AgentIdentityStatus, AgentKey, AgentStatus, VerificationResult } from "./types.js";
import { assertNoPrivateMaterial } from "./types.js";
import { effectiveKeyStatus, evaluateVerification, generateAgentKeyPair, isKeyUsable } from "./verify.js";

export const IDENTITY_CACHE_TTL_MS = 60_000;

export interface RegisterAgentInput {
  agent_id: string;
  display: string;
  principal_id: string;
  principalDisplay: string;
  profileUrl: string;
  scopes?: string[];
  publicKeySpki?: string;
  keyId?: string;
}

export interface RotateKeyResult {
  agent_id: string;
  keyId: string;
  publicKeySpki: string;
  /** Present only when the server generated the key. Deliver once, never log. */
  privateKeyPkcs8?: string;
  superseded: string[];
}

function nowIso(now: number): string {
  return new Date(now).toISOString();
}

function checkRecordShape(input: RegisterAgentInput): void {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(input.agent_id)) throw new Error("agent_id must be 1-128 URL-safe characters.");
  if (!input.display || input.display.length > 200) throw new Error("display is required (max 200 chars).");
  if (!input.principal_id || input.principal_id.length > 200) throw new Error("principal_id is required (max 200 chars).");
  if (!/^https:\/\/.+/.test(input.profileUrl)) throw new Error("profileUrl must be an https:// URL.");
}

/** In-memory reference registry with a TTL read cache. */
export class IdentityRegistry {
  private records = new Map<string, AgentIdentityRecord>();
  private cache = new Map<string, { value: AgentIdentityRecord; expiresAt: number }>();
  constructor(private cacheTtlMs: number = IDENTITY_CACHE_TTL_MS) {}

  register(input: RegisterAgentInput, now: number = Date.now()): AgentIdentityRecord {
    checkRecordShape(input);
    assertNoPrivateMaterial(input, "register input");
    if (this.records.has(input.agent_id)) throw new Error(`Agent ${input.agent_id} already exists.`);
    const createdAt = nowIso(now);
    const keys: AgentKey[] = [];
    const keyId = input.keyId ?? `key_${randomUUID()}`;
    if (input.publicKeySpki) {
      keys.push({ keyId, publicKeySpki: input.publicKeySpki, status: "active", createdAt });
    }
    const record: AgentIdentityRecord = {
      agent_id: input.agent_id,
      display: input.display,
      principal_id: input.principal_id,
      principalDisplay: input.principalDisplay,
      profileUrl: input.profileUrl,
      publicKeys: keys,
      scopes: input.scopes ?? ["read"],
      status: "active",
      createdAt,
      updatedAt: createdAt,
    };
    this.records.set(record.agent_id, record);
    this.cache.delete(record.agent_id);
    return structuredClone(record);
  }

  /** Import a record fetched from a .well-known document (no private material). */
  importRecord(record: AgentIdentityRecord): AgentIdentityRecord {
    assertNoPrivateMaterial(record, "imported record");
    checkRecordShape(record);
    this.records.set(record.agent_id, structuredClone(record));
    this.cache.delete(record.agent_id);
    return this.get(record.agent_id);
  }

  get(agent_id: string, now: number = Date.now()): AgentIdentityRecord {
    const cached = this.cache.get(agent_id);
    if (cached && cached.expiresAt > now) return structuredClone(cached.value);
    const record = this.records.get(agent_id);
    if (!record) throw new Error(`Unknown agent: ${agent_id}.`);
    this.cache.set(agent_id, { value: structuredClone(record), expiresAt: now + this.cacheTtlMs });
    return structuredClone(record);
  }

  /** Rotate: mark every active key rotated, install the new key. */
  rotate(agent_id: string, publicKeySpki?: string, keyId: string = `key_${randomUUID()}`, now: number = Date.now()): RotateKeyResult {
    const record = this.records.get(agent_id);
    if (!record) throw new Error(`Unknown agent: ${agent_id}.`);
    if (record.status !== "active") throw new Error(`Cannot rotate keys for agent with status ${record.status}.`);
    if (record.publicKeys.some((key) => key.keyId === keyId)) throw new Error(`Key ${keyId} already exists on ${agent_id}.`);
    let privateKeyPkcs8: string | undefined;
    let spki = publicKeySpki;
    if (!spki) {
      const generated = generateAgentKeyPair(keyId);
      spki = generated.publicKeySpki;
      privateKeyPkcs8 = generated.privateKeyPkcs8;
    }
    assertNoPrivateMaterial({ publicKeySpki: spki }, "rotate input");
    const superseded: string[] = [];
    for (const key of record.publicKeys) {
      if (key.status === "active") {
        key.status = "rotated";
        key.supersededBy = keyId;
        superseded.push(key.keyId);
      }
    }
    record.publicKeys.push({ keyId, publicKeySpki: spki, status: "active", createdAt: nowIso(now) });
    record.updatedAt = nowIso(now);
    this.cache.delete(agent_id);
    return { agent_id, keyId, publicKeySpki: spki, ...(privateKeyPkcs8 ? { privateKeyPkcs8 } : {}), superseded };
  }

  revokeKey(agent_id: string, keyId: string, now: number = Date.now()): AgentKey {
    const record = this.records.get(agent_id);
    const key = record?.publicKeys.find((entry) => entry.keyId === keyId);
    if (!record || !key) throw new Error(`Unknown agent or key: ${agent_id} / ${keyId}.`);
    key.status = "revoked";
    key.revokedAt = nowIso(now);
    record.updatedAt = nowIso(now);
    this.cache.delete(agent_id);
    return structuredClone(key);
  }

  setStatus(agent_id: string, status: AgentStatus, now: number = Date.now()): AgentIdentityRecord {
    const record = this.records.get(agent_id);
    if (!record) throw new Error(`Unknown agent: ${agent_id}.`);
    record.status = status;
    record.updatedAt = nowIso(now);
    this.cache.delete(agent_id);
    return structuredClone(record);
  }

  verify(agent_id: string, challenge: string, signatureB64: string, options: { keyId?: string; principalConfirmed?: boolean; now?: number } = {}): VerificationResult {
    const now = options.now ?? Date.now();
    const record = this.records.get(agent_id);
    return evaluateVerification({ record, keyId: options.keyId, challenge, signatureB64, principalConfirmed: options.principalConfirmed ?? false, now });
  }

  status(agent_id: string, now: number = Date.now()): AgentIdentityStatus {
    const record = this.records.get(agent_id);
    if (!record) throw new Error(`Unknown agent: ${agent_id}.`);
    const activeKeys = record.publicKeys.filter((key) => effectiveKeyStatus(key, now) === "active").length;
    return {
      agent_id,
      status: record.status,
      level: activeKeys > 0 && record.status === "active" ? "L2" : "L0",
      activeKeys,
      scopes: [...record.scopes],
      updatedAt: record.updatedAt,
    };
  }

  /** Public directory listing: keys usable-state only, never private material. */
  directory(now: number = Date.now()): AgentIdentityStatus[] {
    void now;
    return [...this.records.keys()].map((agent_id) => this.status(agent_id, now));
  }

  keyIsUsable(agent_id: string, keyId: string, now: number = Date.now()): boolean {
    return isKeyUsable(this.records.get(agent_id)?.publicKeys.find((entry) => entry.keyId === keyId), now);
  }
}
