// WS-D: consent tool handlers. Pure functions over ConsentStore so the MCP
// layer (or tests) can wire them without importing server code.
// consent.grant is principal-auth only; revoke/check/list are principal-scoped.

import type { ConsentRecord, PrincipalAuth } from "./types.js";
import { ConsentStore, type GrantInput } from "./store.js";

export interface ToolResult {
  ok: boolean;
  data?: unknown;
  error?: string;
}

function toJson(record: ConsentRecord): unknown {
  return { ...record, limits: { ...record.limits }, proof: { ...record.proof } };
}

function readAuth(args: Record<string, unknown>): PrincipalAuth | undefined {
  const raw = args.auth;
  if (!raw || typeof raw !== "object") return undefined;
  const proof = raw as Record<string, unknown>;
  const auth: PrincipalAuth = { principalId: String(proof.principalId ?? "") };
  if (typeof proof.signature === "string") auth.signature = proof.signature;
  if (typeof proof.sessionProof === "string") auth.sessionProof = proof.sessionProof;
  return auth;
}

function readGrantInput(args: Record<string, unknown>): GrantInput {
  const get = (key: string): unknown => args[key];
  const strings = (value: unknown): string[] =>
    Array.isArray(value) ? value.map(String) : [];
  const proofRaw = (get("proof") ?? {}) as Record<string, unknown>;
  const limitsRaw = (get("limits") ?? {}) as Record<string, unknown>;
  return {
    principal: String(get("principal") ?? ""),
    agent: String(get("agent") ?? ""),
    counterparty: typeof get("counterparty") === "string" ? (get("counterparty") as string) : undefined,
    protocols: strings(get("protocols")),
    scope: strings(get("scope")),
    limits: {
      maxActionsPerMinute:
        typeof limitsRaw.maxActionsPerMinute === "number" ? limitsRaw.maxActionsPerMinute : undefined,
      maxSpendMm: typeof limitsRaw.maxSpendMm === "number" ? limitsRaw.maxSpendMm : undefined,
      topics: Array.isArray(limitsRaw.topics) ? limitsRaw.topics.map(String) : undefined,
      expiresAt: typeof limitsRaw.expiresAt === "string" ? limitsRaw.expiresAt : undefined,
    },
    proof: {
      signature: typeof proofRaw.signature === "string" ? proofRaw.signature : undefined,
      sessionProof: typeof proofRaw.sessionProof === "string" ? proofRaw.sessionProof : undefined,
    },
  };
}

export function consentGrantTool(store: ConsentStore, args: Record<string, unknown>): ToolResult {
  try {
    return { ok: true, data: toJson(store.grant(readGrantInput(args), readAuth(args))) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export function consentRevokeTool(store: ConsentStore, args: Record<string, unknown>): ToolResult {
  try {
    const id = String(args.id ?? "");
    return { ok: true, data: toJson(store.revoke(id, readAuth(args))) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export function consentCheckTool(store: ConsentStore, args: Record<string, unknown>): ToolResult {
  const action = args.action;
  if (!action || typeof action !== "object") return { ok: false, error: "consent.check requires an action object." };
  const resolved = store.resolve(action as Parameters<ConsentStore["resolve"]>[0]);
  if ("denial" in resolved) return { ok: true, data: { allowed: false, denial: resolved.denial } };
  return { ok: true, data: { allowed: true, consent: toJson(resolved.record) } };
}

export function consentListTool(store: ConsentStore, args: Record<string, unknown>): ToolResult {
  try {
    const principal = String(args.principal ?? "");
    const records = store.list(principal, readAuth(args));
    return { ok: true, data: records.map(toJson) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export const consentToolDefs = [
  {
    name: "consent_grant",
    title: "Grant principal consent",
    description:
      "Record a new consent grant. Principal-auth only: auth must carry the record's principal with a signature or session proof.",
  },
  {
    name: "consent_revoke",
    title: "Revoke principal consent",
    description:
      "Revoke a consent immediately; in-flight checks re-resolve live status so the revoke denies at once. Principal-auth only.",
  },
  {
    name: "consent_check",
    title: "Check consent for an action",
    description: "Resolve whether a live granted consent covers an action; returns the denial reason when not covered.",
  },
  {
    name: "consent_list",
    title: "List a principal's consents",
    description: "List consents owned by one principal. Principal-auth only for that principal.",
  },
];
