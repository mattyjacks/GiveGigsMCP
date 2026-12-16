import { AuditValidationError } from "./store.js";

export const VERIFICATION_LEVELS = ["none", "email", "kyc", "business"] as const;
export type VerificationLevel = (typeof VERIFICATION_LEVELS)[number];

export interface TrustInput {
  verificationLevel: VerificationLevel;
  /** Epoch ms when the account was created. */
  accountCreatedAt: number;
  completedCount: number;
  rejectedCount: number;
  abuseReportCount: number;
}

/**
 * Transparent trust signals. Every field traces directly to a supplied input;
 * there is deliberately no opaque composite score.
 */
export interface TrustSignals {
  verificationLevel: VerificationLevel;
  accountAgeDays: number;
  completedCount: number;
  rejectedCount: number;
  abuseReportCount: number;
  computedAt: number;
}

const MS_PER_DAY = 86_400_000;

function checkCount(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new AuditValidationError(`${name} must be a non-negative integer.`);
  }
}

export function buildTrustSignals(input: TrustInput, now: number = Date.now()): TrustSignals {
  if (!VERIFICATION_LEVELS.includes(input.verificationLevel)) {
    throw new AuditValidationError(`Unknown verification level: ${String(input.verificationLevel)}.`);
  }
  if (!Number.isFinite(input.accountCreatedAt)) {
    throw new AuditValidationError("accountCreatedAt must be a finite number.");
  }
  if (input.accountCreatedAt > now) {
    throw new AuditValidationError("accountCreatedAt is in the future.");
  }
  checkCount("completedCount", input.completedCount);
  checkCount("rejectedCount", input.rejectedCount);
  checkCount("abuseReportCount", input.abuseReportCount);
  return {
    verificationLevel: input.verificationLevel,
    accountAgeDays: Math.floor((now - input.accountCreatedAt) / MS_PER_DAY),
    completedCount: input.completedCount,
    rejectedCount: input.rejectedCount,
    abuseReportCount: input.abuseReportCount,
    computedAt: now,
  };
}
