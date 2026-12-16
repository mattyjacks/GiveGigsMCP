import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import { randomUUID } from "node:crypto";
import type { AgentIdentityRecord, AgentKey, VerificationLevel, VerificationResult } from "./types.js";

export const CHALLENGE_PREFIX = "givegigs-agent-verify:v1";

export function canonicalMessage(agentId: string, keyId: string, challenge: string): string {
  return `${CHALLENGE_PREFIX}:${agentId}:${keyId}:${challenge}`;
}

export interface GeneratedKeyPair {
  keyId: string;
  publicKeySpki: string;
  /** Base64 PKCS#8 DER. Return to the owner once, never log or persist beside the record. */
  privateKeyPkcs8: string;
}

export function generateAgentKeyPair(keyId: string = `key_${randomUUID()}`): GeneratedKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    keyId,
    publicKeySpki: publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    privateKeyPkcs8: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
  };
}

export function publicKeySpkiFromPrivate(privateKeyPkcs8: string): string {
  const privateKey = createPrivateKey({ key: Buffer.from(privateKeyPkcs8, "base64"), format: "der", type: "pkcs8" });
  return createPublicKey(privateKey).export({ format: "der", type: "spki" }).toString("base64");
}

export function signChallenge(privateKeyPkcs8: string, message: string): string {
  const privateKey = createPrivateKey({ key: Buffer.from(privateKeyPkcs8, "base64"), format: "der", type: "pkcs8" });
  return sign(null, Buffer.from(message, "utf8"), privateKey).toString("base64");
}

export function verifySignature(publicKeySpki: string, message: string, signatureB64: string): boolean {
  try {
    const publicKey = createPublicKey({ key: Buffer.from(publicKeySpki, "base64"), format: "der", type: "spki" });
    return verify(null, Buffer.from(message, "utf8"), publicKey, Buffer.from(signatureB64, "base64"));
  } catch {
    return false;
  }
}

export function isKeyUsable(key: AgentKey | undefined, now: number = Date.now()): boolean {
  if (!key || key.status !== "active") return false;
  if (key.expiresAt && Date.parse(key.expiresAt) <= now) return false;
  return true;
}

export function effectiveKeyStatus(key: AgentKey, now: number = Date.now()): AgentKey["status"] {
  if (key.status === "active" && key.expiresAt && Date.parse(key.expiresAt) <= now) return "expired";
  return key.status;
}

export interface VerifyInput {
  record: AgentIdentityRecord | undefined;
  keyId?: string;
  challenge: string;
  signatureB64: string;
  principalConfirmed: boolean;
  now?: number;
}

export function evaluateVerification(input: VerifyInput): VerificationResult {
  const now = input.now ?? Date.now();
  const agent_id = input.record?.agent_id ?? "unknown";
  if (!input.record) {
    return { agent_id, level: "L0", signatureValid: false, keyUsable: false, principalBound: false, reason: "Unknown agent." };
  }
  const record = input.record;
  const usableKey = record.publicKeys.find((entry) => isKeyUsable(entry, now));
  const latestKey = record.publicKeys[record.publicKeys.length - 1];
  const key = input.keyId
    ? record.publicKeys.find((entry) => entry.keyId === input.keyId)
    : (usableKey ?? latestKey);
  const keyId = key?.keyId;
  if (!key || record.status !== "active") {
    const reason = record.status !== "active" ? `Agent status is ${record.status}.` : "No active key for this agent.";
    return { agent_id, keyId, level: "L0", signatureValid: false, keyUsable: false, principalBound: false, reason };
  }
  const usable = isKeyUsable(key, now);
  const signatureValid = usable && verifySignature(key.publicKeySpki, canonicalMessage(record.agent_id, key.keyId, input.challenge), input.signatureB64);
  if (!signatureValid) {
    const reason = usable ? "Signature did not verify." : `Key is ${effectiveKeyStatus(key, now)}.`;
    return { agent_id, keyId, level: "L0", signatureValid: false, keyUsable: usable, principalBound: false, reason };
  }
  const principalBound = input.principalConfirmed && record.principal_id.length > 0 && /^https:\/\//.test(record.profileUrl);
  const level: VerificationLevel = principalBound ? "L3" : "L2";
  // L1 (bare key ownership) is folded into L2 here because usability is always
  // checked with the signature; callers that skip the usability check get L1.
  return {
    agent_id,
    keyId,
    level,
    signatureValid: true,
    keyUsable: true,
    principalBound,
    reason: principalBound ? "Signature valid, key usable, principal bound." : "Signature valid and key usable; principal not confirmed.",
  };
}

/** Level for a signature check that skips the usability gate (ownership only). */
export function ownershipLevel(record: AgentIdentityRecord, keyId: string, challenge: string, signatureB64: string): VerificationResult {
  const key = record.publicKeys.find((entry) => entry.keyId === keyId);
  const valid = Boolean(key) && verifySignature(key?.publicKeySpki ?? "", canonicalMessage(record.agent_id, keyId, challenge), signatureB64);
  return {
    agent_id: record.agent_id,
    keyId,
    level: valid ? "L1" : "L0",
    signatureValid: valid,
    keyUsable: key ? isKeyUsable(key) : false,
    principalBound: false,
    reason: valid ? "Signature valid for key ownership (L1); usability not checked." : "Signature did not verify.",
  };
}
