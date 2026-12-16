// WS-D: in-memory consent store. Grant and revoke are principal-auth only:
// the caller's proof must carry the record's principal plus a signature or
// session proof. List is scoped to the authenticated principal. Check reads
// live status, so revocation takes effect immediately, including in-flight.

import type {
  ActionRequest,
  ConsentProof,
  ConsentRecord,
  PrincipalAuth,
} from "./types.js";

let sequence = 0;

export function newConsentId(nowMs: number): string {
  sequence += 1;
  return `consent-${nowMs.toString(36)}-${sequence}`;
}

function hasProof(auth: { signature?: string; sessionProof?: string } | undefined): boolean {
  return Boolean(auth?.signature?.trim() || auth?.sessionProof?.trim());
}

/** True only when the caller proves they are this principal. */
export function callerAuthorizesPrincipal(
  auth: PrincipalAuth | undefined,
  principal: string,
): boolean {
  if (!auth || auth.principalId !== principal) return false;
  return hasProof(auth);
}

export type GrantInput = Omit<ConsentRecord, "id" | "status" | "grantedAt" | "revokedAt">;

export type ScopeDenial =
  | "consent-missing"
  | "consent-revoked"
  | "consent-expired"
  | "protocol-out-of-scope"
  | "scope-out-of-scope"
  | "counterparty-mismatch"
  | "topic-not-allowed"
  | "spend-exceeds-limit";

function isExpired(record: ConsentRecord, nowMs: number): boolean {
  if (!record.limits.expiresAt) return false;
  return nowMs >= Date.parse(record.limits.expiresAt);
}

export class ConsentStore {
  private readonly records = new Map<string, ConsentRecord>();

  grant(input: GrantInput, auth: PrincipalAuth | undefined, nowMs = Date.now()): ConsentRecord {
    if (!input.principal.trim()) throw new Error("consent.grant requires a principal.");
    if (!input.agent.trim()) throw new Error("consent.grant requires an agent.");
    if (input.protocols.length === 0) throw new Error("consent.grant requires at least one protocol.");
    if (input.scope.length === 0) throw new Error("consent.grant requires at least one scope.");
    if (!hasProof(input.proof)) {
      throw new Error("consent.grant requires a principal signature or session proof on the record.");
    }
    if (!callerAuthorizesPrincipal(auth, input.principal)) {
      throw new Error("consent.grant requires principal auth: proof must carry the record's principal.");
    }
    const proof: ConsentProof = {};
    if (input.proof.signature?.trim()) proof.signature = input.proof.signature;
    if (input.proof.sessionProof?.trim()) proof.sessionProof = input.proof.sessionProof;
    const record: ConsentRecord = {
      ...input,
      proof,
      id: newConsentId(nowMs),
      status: "granted",
      grantedAt: new Date(nowMs).toISOString(),
    };
    this.records.set(record.id, record);
    return record;
  }

  revoke(id: string, auth: PrincipalAuth | undefined, nowMs = Date.now()): ConsentRecord {
    const record = this.records.get(id);
    if (!record) throw new Error(`consent.revoke: unknown consent ${id}.`);
    if (!callerAuthorizesPrincipal(auth, record.principal)) {
      throw new Error("consent.revoke requires principal auth for the consent's principal.");
    }
    record.status = "revoked";
    record.revokedAt = new Date(nowMs).toISOString();
    return record;
  }

  get(id: string): ConsentRecord | undefined {
    return this.records.get(id);
  }

  /** Consents owned by one principal; requires that principal's auth. */
  list(principal: string, auth: PrincipalAuth | undefined): ConsentRecord[] {
    if (!callerAuthorizesPrincipal(auth, principal)) {
      throw new Error("consent.list requires principal auth for the listed principal.");
    }
    return [...this.records.values()].filter((record) => record.principal === principal);
  }

  /**
   * Resolve the granted, live, in-scope consent for an action, or the exact
   * denial reason. Reads live status so a revoke denies even in-flight work.
   */
  resolve(action: ActionRequest, nowMs = Date.now()): { record: ConsentRecord } | { denial: ScopeDenial } {
    const owned = [...this.records.values()].filter(
      (record) => record.principal === action.callerPrincipal && record.agent === action.agent,
    );
    if (owned.length === 0) return { denial: "consent-missing" };
    // Prefer a granted record; a revoked one still reports revoked when it is
    // the only match so callers see revocation rather than "missing".
    const granted = owned.filter((record) => record.status === "granted");
    if (granted.length === 0) return { denial: "consent-revoked" };
    const candidates = granted.filter((record) => !isExpired(record, nowMs));
    if (candidates.length === 0) {
      return owned.some((record) => isExpired(record, nowMs) && record.status === "granted")
        ? { denial: "consent-expired" }
        : { denial: "consent-revoked" };
    }
    const protocolMatch = candidates.filter((record) => record.protocols.includes(action.protocol));
    if (protocolMatch.length === 0) return { denial: "protocol-out-of-scope" };
    const scopeMatch = protocolMatch.filter((record) => record.scope.includes(action.scope));
    if (scopeMatch.length === 0) return { denial: "scope-out-of-scope" };
    for (const record of scopeMatch) {
      if (record.counterparty && record.counterparty !== action.counterparty) continue;
      if (record.limits.topics && (!action.topic || !record.limits.topics.includes(action.topic))) continue;
      if (
        record.limits.maxSpendMm !== undefined &&
        (action.spendMm === undefined || action.spendMm > record.limits.maxSpendMm)
      ) {
        continue;
      }
      return { record };
    }
    const witness = scopeMatch[0] as ConsentRecord;
    if (witness.counterparty && witness.counterparty !== action.counterparty) {
      return { denial: "counterparty-mismatch" };
    }
    if (witness.limits.topics && (!action.topic || !witness.limits.topics.includes(action.topic))) {
      return { denial: "topic-not-allowed" };
    }
    return { denial: "spend-exceeds-limit" };
  }
}
