/** Shared audit-log types. Bodies are never stored on records; see store.ts. */

export type AuditEventKind =
  | "send"
  | "receive"
  | "verify"
  | "consent"
  | "approval"
  | "reject"
  | "retention-purge";

export const USER_EVENT_KINDS: readonly AuditEventKind[] = [
  "send",
  "receive",
  "verify",
  "consent",
  "approval",
  "reject",
];

/** Kinds that must carry a human-supplied reason. */
export const REASON_REQUIRED_KINDS: ReadonlySet<AuditEventKind> = new Set([
  "consent",
  "approval",
  "reject",
]);

export interface Actor {
  /** Owning principal (user/account id). Records are scoped to this. */
  principal: string;
  /** Agent acting for the principal. */
  agent: string;
}

export type Caller = Actor;

export type MetadataValue = string | number | boolean;

export interface AuditRecord {
  id: string;
  /** 1-based position in the chain. */
  seq: number;
  /** Epoch milliseconds. */
  ts: number;
  actor: Actor;
  kind: AuditEventKind;
  reason?: string;
  /** Other principals party to the event (never includes the owner). */
  parties: string[];
  /** Minimal flat metadata; no bodies, no secrets. */
  metadata: Record<string, MetadataValue>;
  /** sha256 of the canonical body, when a body was supplied. */
  bodyHash?: string;
  prevHash: string;
  hash: string;
  /** True after a GDPR-style erasure: content fields were stripped. */
  erased?: boolean;
}

export interface AppendInput {
  kind: AuditEventKind;
  actor: Actor;
  reason?: string;
  parties?: string[];
  metadata?: Record<string, MetadataValue>;
  /** Optional payload. Stored off-record; readable only by owner+parties. */
  body?: unknown;
  ts?: number;
}

export interface ChainVerification {
  valid: boolean;
  checked: number;
  firstBadSeq?: number;
  error?: string;
}

export const GENESIS_HASH = "GENESIS";
export const MAX_METADATA_KEYS = 32;
export const MAX_REASON_LENGTH = 2000;
export const FUTURE_SKEW_MS = 60_000;
