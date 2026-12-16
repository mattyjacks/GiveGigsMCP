// WS-D: principal consent + approval gates — shared types.
//
// A ConsentRecord is the single source of truth for what one principal
// allowed one agent (toward an optional counterparty) to do, and under
// which limits. Every write path must resolve to exactly one record.

export type ConsentStatus = "granted" | "revoked";

export interface ConsentProof {
  /** Principal signature over the grant (production: verify cryptographically). */
  signature?: string;
  /** Session proof binding the grant to the principal's authenticated session. */
  sessionProof?: string;
}

export interface ConsentLimits {
  /** Max gated actions per rolling 60s window for this consent. */
  maxActionsPerMinute?: number;
  /** Max spend (mM) allowed per single action under this consent. */
  maxSpendMm?: number;
  /** When set, only actions carrying one of these topics are in scope. */
  topics?: string[];
  /** ISO timestamp; the consent is unusable at or after this time. */
  expiresAt?: string;
}

export interface ConsentRecord {
  id: string;
  /** The principal who granted (owns) this consent. Never transferable. */
  principal: string;
  /** The agent authorised to act under this consent. */
  agent: string;
  /** Optional counterparty the agent may act toward. */
  counterparty?: string;
  /** Protocols (e.g. "givegigs-api", "compute") covered by this consent. */
  protocols: string[];
  /** Scope strings (e.g. "tasks:read", "compute:submit") covered by this consent. */
  scope: string[];
  limits: ConsentLimits;
  status: ConsentStatus;
  grantedAt: string;
  revokedAt?: string;
  /** The principal signature / session proof captured at grant time. */
  proof: ConsentProof;
}

/** Proof a caller presents that they act with a principal's authority. */
export interface PrincipalAuth {
  principalId: string;
  signature?: string;
  sessionProof?: string;
}

export type IdentityLevel = "principal" | "agent" | "unknown";

export type PolicyDecision = "auto-accept" | "queue" | "reject";

export interface ActionRequest {
  /** Principal the action would be taken on behalf of. */
  callerPrincipal: string;
  /** Asserted caller identity; the verify step checks its proof. */
  callerLevel: IdentityLevel;
  auth?: PrincipalAuth;
  agent: string;
  counterparty?: string;
  protocol: string;
  scope: string;
  topic?: string;
  spendMm?: number;
  readOnly: boolean;
  method: string;
  path: string;
  body?: unknown;
}

/** Approval card queued for explicit human review before a write executes. */
export interface ApprovalCard {
  id: string;
  consentId: string;
  principal: string;
  method: string;
  path: string;
  body?: unknown;
  reason: string;
  requestedAt: string;
  expiresAt: string;
}

export interface PolicyResult {
  decision: PolicyDecision;
  reason: string;
  consentId?: string;
  card?: ApprovalCard;
}
