// WS-D: policy evaluation order for every gated action:
//
//   1. verify          — the request itself is well-formed and authentic.
//   2. identity level  — the caller is a known principal/agent, never unknown,
//                        and any presented proof belongs to the caller principal.
//   3. consent in-scope — a live granted consent covers protocol, scope,
//                        counterparty, topics, spend, and expiry.
//   4. approval gate  — auto-accept (in-scope reads), queue-default (in-scope
//                        writes produce an approval card), reject (anything else).
//
// Hard invariant: no cross-principal command. A command issued for principal A
// can never satisfy, borrow, or act under principal B's consent.

import type { ActionRequest, ApprovalCard, PolicyResult } from "./types.js";
import { callerAuthorizesPrincipal, ConsentStore } from "./store.js";

const ALLOWED_METHODS = new Set(["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"]);
const DEFAULT_MAX_ACTIONS_PER_MINUTE = 60;
const ABUSE_REJECT_THRESHOLD = 5;
const ABUSE_BLOCK_MS = 5 * 60_000;
const CARD_TTL_MS = 15 * 60_000;

let cardSequence = 0;

export interface PolicyContext {
  store: ConsentStore;
  /** Pending approval cards by card id. */
  cards: Map<string, ApprovalCard>;
  /** Principal -> timestamps (ms) of gated actions in the current window. */
  rates: Map<string, number[]>;
  blocklist: Blocklist;
  abuse: AbuseTracker;
}

export function newPolicyContext(store = new ConsentStore()): PolicyContext {
  return { store, cards: new Map(), rates: new Map(), blocklist: new Blocklist(), abuse: new AbuseTracker() };
}

/** Explicitly blocked principals or principal+scope pairs. */
export class Blocklist {
  private readonly principals = new Map<string, string>();
  private readonly scopes = new Map<string, string>();

  blockPrincipal(principal: string, reason: string): void {
    this.principals.set(principal, reason);
  }

  blockScope(principal: string, scope: string, reason: string): void {
    this.scopes.set(`${principal}\0${scope}`, reason);
  }

  unblockPrincipal(principal: string): void {
    this.principals.delete(principal);
  }

  check(principal: string, scope: string): string | undefined {
    return this.principals.get(principal) ?? this.scopes.get(`${principal}\0${scope}`);
  }
}

/** Consecutive rejects trigger a temporary block (abuse backstop). */
export class AbuseTracker {
  private readonly rejects = new Map<string, number>();
  private readonly blockedUntil = new Map<string, number>();

  recordReject(principal: string, nowMs: number): void {
    const count = (this.rejects.get(principal) ?? 0) + 1;
    this.rejects.set(principal, count);
    if (count >= ABUSE_REJECT_THRESHOLD) this.blockedUntil.set(principal, nowMs + ABUSE_BLOCK_MS);
  }

  recordSuccess(principal: string): void {
    this.rejects.delete(principal);
  }

  blockedReason(principal: string, nowMs: number): string | undefined {
    const until = this.blockedUntil.get(principal);
    if (until === undefined || nowMs >= until) return undefined;
    return `principal temporarily blocked after repeated denials until ${new Date(until).toISOString()}`;
  }
}

function pruneWindow(stamps: number[], nowMs: number): number[] {
  return stamps.filter((stamp) => nowMs - stamp < 60_000);
}

function queueCard(ctx: PolicyContext, action: ActionRequest, consentId: string, reason: string, nowMs: number): ApprovalCard {
  cardSequence += 1;
  const card: ApprovalCard = {
    id: `approval-${nowMs.toString(36)}-${cardSequence}`,
    consentId,
    principal: action.callerPrincipal,
    method: action.method,
    path: action.path,
    reason,
    requestedAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(nowMs + CARD_TTL_MS).toISOString(),
  };
  if (action.body !== undefined) card.body = action.body;
  ctx.cards.set(card.id, card);
  return card;
}

function reject(ctx: PolicyContext, action: ActionRequest, reason: string, nowMs: number): PolicyResult {
  ctx.abuse.recordReject(action.callerPrincipal, nowMs);
  return { decision: "reject", reason };
}

/** Run the four policy stages in order; never skips an earlier stage. */
export function evaluate(action: ActionRequest, ctx: PolicyContext, nowMs = Date.now()): PolicyResult {
  // 1. verify: structural validity of the request itself.
  if (!ALLOWED_METHODS.has(action.method)) {
    return reject(ctx, action, `verify: unsupported method ${action.method}`, nowMs);
  }
  if (!action.path.startsWith("/api/") || action.path.includes("?") || action.path.includes("#")) {
    return reject(ctx, action, "verify: path must be an /api/ path without query or fragment", nowMs);
  }

  // 2. identity level: unknown callers never proceed, and presented proof must
  // belong to the principal the command is issued for (cross-principal stop).
  if (action.callerLevel === "unknown") {
    return reject(ctx, action, "identity: unknown caller level", nowMs);
  }
  if (action.auth && action.auth.principalId !== action.callerPrincipal) {
    return reject(ctx, action, "identity: proof principal does not match command principal", nowMs);
  }

  // 3. consent in-scope: exactly one live granted consent must cover the action.
  const resolved = ctx.store.resolve(action, nowMs);
  if ("denial" in resolved) {
    return reject(ctx, action, `consent: ${resolved.denial}`, nowMs);
  }
  const consent = resolved.record;

  // Writes additionally require the caller to prove principal authority at
  // execution time; revocation is re-checked here via resolve() above, so a
  // revoke issued after queueing still denies execution.
  if (!action.readOnly && action.callerLevel === "agent" && !callerAuthorizesPrincipal(action.auth, action.callerPrincipal)) {
    return reject(ctx, action, "consent: write via agent requires principal auth at execution", nowMs);
  }

  // 4. approval gate: blocklist and rate/abuse checks fire before any accept.
  const blocked = ctx.blocklist.check(action.callerPrincipal, action.scope);
  if (blocked) return reject(ctx, action, `gate: blocked (${blocked})`, nowMs);
  const abused = ctx.abuse.blockedReason(action.callerPrincipal, nowMs);
  if (abused) return reject(ctx, action, `gate: ${abused}`, nowMs);

  const window = pruneWindow(ctx.rates.get(action.callerPrincipal) ?? [], nowMs);
  const ceiling = consent.limits.maxActionsPerMinute ?? DEFAULT_MAX_ACTIONS_PER_MINUTE;
  if (window.length >= ceiling) {
    return reject(ctx, action, `gate: rate limit exceeded (${ceiling}/min)`, nowMs);
  }
  window.push(nowMs);
  ctx.rates.set(action.callerPrincipal, window);
  ctx.abuse.recordSuccess(action.callerPrincipal);

  if (action.readOnly) return { decision: "auto-accept", reason: "in-scope read", consentId: consent.id };
  const card = queueCard(ctx, action, consent.id, "in-scope write queued for explicit approval (queue-default)", nowMs);
  return { decision: "queue", reason: card.reason, consentId: consent.id, card };
}
