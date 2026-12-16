import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";

/** Canonical JSON: recursively sorted object keys, compact separators, UTF-8. */
export function canonicalize(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(sortValue);
  if (value instanceof Uint8Array) return Array.from(value);
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined && typeof v !== "function")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const out: Record<string, unknown> = {};
  for (const [k, v] of entries) out[k] = sortValue(v);
  return out;
}

export interface PrincipalContext {
  id: string;
  scopes?: string[];
}

export interface AttachmentRef {
  id: string;
  hash: string;
  mediaType: string;
  bytes?: number;
}

export interface CoordinationEnvelope {
  message_id: string;
  protocol_id: string;
  protocol_version: string;
  from: string;
  to: string;
  principal: PrincipalContext;
  issued_at: string;
  expires_at: string;
  nonce: string;
  thread_id?: string;
  reply_to?: string;
  scope: string;
  body: unknown;
  attachments?: AttachmentRef[];
}

export interface SignedCoordinationEnvelope extends CoordinationEnvelope {
  signature: string;
  signer_public_key: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function assertEnvelopeShape(env: CoordinationEnvelope): void {
  if (!UUID_RE.test(env.message_id)) throw new Error("message_id must be a UUID.");
  if (!env.protocol_id || !env.protocol_version) throw new Error("protocol_id and protocol_version are required.");
  if (!env.from || !env.to) throw new Error("from and to are required.");
  if (!env.principal?.id) throw new Error("principal.id is required.");
  if (!env.nonce || env.nonce.length < 8) throw new Error("nonce must be at least 8 characters.");
  if (!env.scope) throw new Error("scope is required.");
  const issued = Date.parse(env.issued_at);
  const expires = Date.parse(env.expires_at);
  if (!Number.isFinite(issued)) throw new Error("issued_at must be ISO-8601.");
  if (!Number.isFinite(expires)) throw new Error("expires_at must be ISO-8601.");
  if (expires <= issued) throw new Error("expires_at must be after issued_at.");
}

function signingPayload(env: CoordinationEnvelope): Buffer {
  const { ...rest } = env;
  return Buffer.from(canonicalize(rest), "utf8");
}

export function signEnvelope(
  env: CoordinationEnvelope,
  privateKeyPem: string,
): SignedCoordinationEnvelope {
  assertEnvelopeShape(env);
  const key = createPrivateKey(privateKeyPem);
  const publicKey = createPublicKey(key).export({ type: "spki", format: "pem" }).toString();
  const sig = sign(null, signingPayload(env), key);
  return { ...env, signature: sig.toString("base64"), signer_public_key: publicKey };
}

export function verifyEnvelopeSignature(env: SignedCoordinationEnvelope): boolean {
  if (!env.signature || !env.signer_public_key) return false;
  try {
    const key = createPublicKey(env.signer_public_key);
    const { signature, signer_public_key: _omit, ...rest } = env;
    void _omit;
    return verify(null, Buffer.from(canonicalize(rest), "utf8"), key, Buffer.from(signature, "base64"));
  } catch {
    return false;
  }
}

export function isExpired(env: Pick<CoordinationEnvelope, "expires_at">, nowMs = Date.now()): boolean {
  return Date.parse(env.expires_at) <= nowMs;
}

/** Replay protection: rejects reused message_id and reused (sender, nonce) pairs, plus expired messages. */
export class ReplayGuard {
  private seenIds = new Map<string, number>();
  private seenNonces = new Map<string, number>();

  checkAndRecord(env: CoordinationEnvelope, nowMs = Date.now()): void {
    if (isExpired(env, nowMs)) throw new Error(`Message ${env.message_id} is expired.`);
    if (this.seenIds.has(env.message_id)) throw new Error(`Replay rejected: duplicate message_id ${env.message_id}.`);
    const nonceKey = `${env.from}\u0000${env.nonce}`;
    if (this.seenNonces.has(nonceKey)) throw new Error("Replay rejected: duplicate nonce from this sender.");
    const ttl = Date.parse(env.expires_at);
    this.seenIds.set(env.message_id, ttl);
    this.seenNonces.set(nonceKey, ttl);
    this.sweep(nowMs);
  }

  sweep(nowMs = Date.now()): void {
    for (const [k, ttl] of this.seenIds) if (ttl <= nowMs) this.seenIds.delete(k);
    for (const [k, ttl] of this.seenNonces) if (ttl <= nowMs) this.seenNonces.delete(k);
  }

  get size(): number {
    return this.seenIds.size;
  }
}

/**
 * Escape untrusted body content for HTML renderers. Bodies are DATA, never markup.
 * Always run renderer output through this; never innerHTML a raw body field.
 */
export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Safe one-line preview of an untrusted body for tool responses. */
export function escapedBodyPreview(body: unknown, maxChars = 500): string {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return escapeHtml(text.slice(0, maxChars));
}
