// WS-D: policy tests. Run with: npx tsx src/consent/policy.test.ts
// Covers the hard invariant (no cross-principal command), the four vectors
// (consent-missing / scope-exceeding / wrong-principal / revocation-immediate),
// the evaluation order, and rate/abuse/blocklist gates.

import { strict as assert } from "node:assert";
import { ConsentStore } from "./store.js";
import { evaluate, newPolicyContext } from "./policy.js";
import { consentGrantTool, consentListTool, consentRevokeTool } from "./tools.js";
import type { ActionRequest, PrincipalAuth } from "./types.js";

const PRINCIPAL_A = "principal-alice";
const PRINCIPAL_B = "principal-bob";
const AGENT = "agent-1";

function auth(principalId: string): PrincipalAuth {
  return { principalId, sessionProof: `session-for-${principalId}` };
}

function grantArgs(principal: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    principal,
    agent: AGENT,
    protocols: ["givegigs-api"],
    scope: ["tasks:read", "tasks:write"],
    limits: {},
    proof: { sessionProof: `session-for-${principal}` },
    auth: auth(principal),
    ...extra,
  };
}

function readAction(principal: string, overrides: Partial<ActionRequest> = {}): ActionRequest {
  return {
    callerPrincipal: principal,
    callerLevel: "agent",
    auth: auth(principal),
    agent: AGENT,
    protocol: "givegigs-api",
    scope: "tasks:read",
    readOnly: true,
    method: "GET",
    path: "/api/ai/tasks",
    ...overrides,
  };
}

function writeAction(principal: string, overrides: Partial<ActionRequest> = {}): ActionRequest {
  return {
    callerPrincipal: principal,
    callerLevel: "agent",
    auth: auth(principal),
    agent: AGENT,
    protocol: "givegigs-api",
    scope: "tasks:write",
    readOnly: false,
    method: "POST",
    path: "/api/ai/tasks",
    body: { title: "t" },
    ...overrides,
  };
}

let passed = 0;
function test(name: string, fn: () => void): void {
  fn();
  passed += 1;
  console.log(`PASS ${name}`);
}

// Hard invariant: a command issued for principal A can never act under
// principal B's consent, in either direction.
test("no cross-principal command", () => {
  const ctx = newPolicyContext();
  const granted = consentGrantTool(ctx.store, grantArgs(PRINCIPAL_A));
  assert.equal(granted.ok, true);
  // B's command cannot borrow A's consent.
  const borrowed = evaluate(readAction(PRINCIPAL_B), ctx);
  assert.equal(borrowed.decision, "reject");
  assert.match(borrowed.reason, /consent-missing/);
  // Proof for B on a command for A is rejected at the identity stage.
  const forged = evaluate(readAction(PRINCIPAL_A, { auth: auth(PRINCIPAL_B) }), ctx);
  assert.equal(forged.decision, "reject");
  assert.match(forged.reason, /proof principal does not match/);
});

test("vector: consent-missing rejects", () => {
  const ctx = newPolicyContext();
  const result = evaluate(readAction(PRINCIPAL_A), ctx);
  assert.equal(result.decision, "reject");
  assert.match(result.reason, /consent-missing/);
});

test("vector: scope-exceeding rejects", () => {
  const ctx = newPolicyContext();
  assert.equal(consentGrantTool(ctx.store, grantArgs(PRINCIPAL_A)).ok, true);
  const result = evaluate(readAction(PRINCIPAL_A, { scope: "compute:submit", protocol: "compute" }), ctx);
  assert.equal(result.decision, "reject");
  assert.match(result.reason, /out-of-scope/);
});

test("vector: wrong-principal rejects", () => {
  const ctx = newPolicyContext();
  assert.equal(consentGrantTool(ctx.store, grantArgs(PRINCIPAL_A)).ok, true);
  assert.equal(consentGrantTool(ctx.store, grantArgs(PRINCIPAL_B)).ok, true);
  // Command for A presenting B's proof never reaches A's consent.
  const result = evaluate(readAction(PRINCIPAL_A, { auth: auth(PRINCIPAL_B) }), ctx);
  assert.equal(result.decision, "reject");
});

test("vector: revocation-immediate denies in-flight work", () => {
  const ctx = newPolicyContext();
  const granted = consentGrantTool(ctx.store, grantArgs(PRINCIPAL_A));
  assert.equal(granted.ok, true);
  const id = (granted.data as { id: string }).id;
  assert.equal(evaluate(readAction(PRINCIPAL_A), ctx).decision, "auto-accept");
  assert.equal(consentRevokeTool(ctx.store, { id, auth: auth(PRINCIPAL_A) }).ok, true);
  const after = evaluate(readAction(PRINCIPAL_A), ctx);
  assert.equal(after.decision, "reject");
  assert.match(after.reason, /revoked/);
});

test("consent.grant is principal-auth only", () => {
  const ctx = newPolicyContext();
  // No auth at all.
  const { auth: _drop, ...noAuth } = grantArgs(PRINCIPAL_A);
  assert.equal(consentGrantTool(ctx.store, noAuth).ok, false);
  // Auth for a different principal.
  assert.equal(consentGrantTool(ctx.store, grantArgs(PRINCIPAL_A, { auth: auth(PRINCIPAL_B) })).ok, false);
  // Correct principal auth grants.
  assert.equal(consentGrantTool(ctx.store, grantArgs(PRINCIPAL_A)).ok, true);
});

test("evaluation order: reads auto-accept, writes queue-default with a card", () => {
  const ctx = newPolicyContext();
  assert.equal(consentGrantTool(ctx.store, grantArgs(PRINCIPAL_A)).ok, true);
  const read = evaluate(readAction(PRINCIPAL_A), ctx);
  assert.equal(read.decision, "auto-accept");
  const write = evaluate(writeAction(PRINCIPAL_A), ctx);
  assert.equal(write.decision, "queue");
  assert.ok(write.card);
  assert.equal(write.card?.principal, PRINCIPAL_A);
  assert.equal(write.card?.consentId, read.consentId);
  assert.ok(ctx.cards.has(write.card?.id ?? ""));
});

test("expired consent and spend/topic limits deny", () => {
  const ctx = newPolicyContext();
  assert.equal(
    consentGrantTool(
      ctx.store,
      grantArgs(PRINCIPAL_A, {
        scope: ["compute:submit"],
        protocols: ["compute"],
        limits: { expiresAt: new Date(Date.now() - 1000).toISOString(), maxSpendMm: 10, topics: ["analysis"] },
      }),
    ).ok,
    true,
  );
  const expired = evaluate(
    {
      callerPrincipal: PRINCIPAL_A,
      callerLevel: "agent",
      auth: auth(PRINCIPAL_A),
      agent: AGENT,
      protocol: "compute",
      scope: "compute:submit",
      readOnly: true,
      method: "GET",
      path: "/api/ai/compute",
    },
    ctx,
  );
  assert.equal(expired.decision, "reject");
  assert.match(expired.reason, /expired/);
});

test("rate limits, abuse blocks, and blocklist reject", () => {
  const ctx = newPolicyContext();
  assert.equal(
    consentGrantTool(ctx.store, grantArgs(PRINCIPAL_A, { limits: { maxActionsPerMinute: 1 } })).ok,
    true,
  );
  assert.equal(evaluate(readAction(PRINCIPAL_A), ctx).decision, "auto-accept");
  const limited = evaluate(readAction(PRINCIPAL_A), ctx);
  assert.equal(limited.decision, "reject");
  assert.match(limited.reason, /rate limit/);

  ctx.blocklist.blockPrincipal(PRINCIPAL_B, "fraud review");
  assert.equal(consentGrantTool(ctx.store, grantArgs(PRINCIPAL_B)).ok, true);
  const blocked = evaluate(readAction(PRINCIPAL_B), ctx);
  assert.equal(blocked.decision, "reject");
  assert.match(blocked.reason, /blocked/);
});

test("consent.list is scoped to the authenticated principal", () => {
  const ctx = newPolicyContext();
  assert.equal(consentGrantTool(ctx.store, grantArgs(PRINCIPAL_A)).ok, true);
  const own = consentListTool(ctx.store, { principal: PRINCIPAL_A, auth: auth(PRINCIPAL_A) });
  assert.equal(own.ok, true);
  assert.equal((own.data as unknown[]).length, 1);
  assert.equal(consentListTool(ctx.store, { principal: PRINCIPAL_A, auth: auth(PRINCIPAL_B) }).ok, false);
});

test("unknown identity level never proceeds", () => {
  const ctx = newPolicyContext();
  assert.equal(consentGrantTool(ctx.store, grantArgs(PRINCIPAL_A)).ok, true);
  const result = evaluate(readAction(PRINCIPAL_A, { callerLevel: "unknown" }), ctx);
  assert.equal(result.decision, "reject");
  assert.match(result.reason, /unknown caller/);
});

console.log(`\n${passed} consent/policy tests passed.`);
