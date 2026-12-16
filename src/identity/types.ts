/** Agent identity record, key lifecycle, scopes, and verification levels. */

export type VerificationLevel = "L0" | "L1" | "L2" | "L3";

export const VERIFICATION_LEVELS: Record<VerificationLevel, string> = {
  L0: "Unverified: no usable record, unknown agent, or no active key.",
  L1: "Key ownership: a live Ed25519 signature over the challenge verifies with an active key.",
  L2: "Key standing: L1 plus the key is unexpired, unrevoked, and the agent status is active.",
  L3: "Principal binding: L2 plus the principal binding (principal_id and profile URL) is confirmed.",
};

export type AgentKeyStatus = "active" | "rotated" | "revoked" | "expired";
export type AgentStatus = "active" | "suspended" | "revoked";

/** One Ed25519 public key on an agent identity. Never carries private material. */
export interface AgentKey {
  keyId: string;
  /** Base64 SPKI DER of the Ed25519 public key. */
  publicKeySpki: string;
  status: AgentKeyStatus;
  createdAt: string;
  expiresAt?: string;
  supersededBy?: string;
  revokedAt?: string;
}

export interface AgentIdentityRecord {
  agent_id: string;
  display: string;
  principal_id: string;
  principalDisplay: string;
  /** Public https:// profile URL bound at L3. */
  profileUrl: string;
  publicKeys: AgentKey[];
  scopes: string[];
  status: AgentStatus;
  createdAt: string;
  updatedAt: string;
}

export interface VerificationResult {
  agent_id: string;
  keyId?: string;
  level: VerificationLevel;
  signatureValid: boolean;
  keyUsable: boolean;
  principalBound: boolean;
  reason: string;
}

export interface AgentIdentityStatus {
  agent_id: string;
  status: AgentStatus;
  level: VerificationLevel;
  activeKeys: number;
  scopes: string[];
  updatedAt: string;
}

const PUBLIC_KEY_FIELD_NAMES = ["privateKey", "private_key", "secret", "seed"];

export function assertNoPrivateMaterial(value: unknown, where: string): void {
  if (!value || typeof value !== "object") return;
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const lower = key.toLowerCase();
    if (PUBLIC_KEY_FIELD_NAMES.some((name) => lower.includes(name.toLowerCase()))) {
      throw new Error(`${where} must never carry private key material (saw field "${key}").`);
    }
    if (entry && typeof entry === "object") assertNoPrivateMaterial(entry, where);
  }
}
