import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { IdentityRegistry } from "../src/identity/store.js";
import { IdentityClient } from "../src/identity/client.js";
import {
  buildWellKnownDocument,
  parseWellKnownDocument,
  wellKnownUrl,
} from "../src/identity/wellknown.js";
import {
  canonicalMessage,
  generateAgentKeyPair,
  ownershipLevel,
  signChallenge,
} from "../src/identity/verify.js";

const NOW = Date.parse("2026-06-01T00:00:00.000Z");

function makeRegistryWithKey(keyId = "key_test_a") {
  const pair = generateAgentKeyPair(keyId);
  const registry = new IdentityRegistry();
  registry.register(
    {
      agent_id: "agent_testbot",
      display: "TestBot",
      principal_id: "user_123",
      principalDisplay: "Test User",
      profileUrl: "https://givegigs.com/workers/testbot",
      scopes: ["read"],
      publicKeySpki: pair.publicKeySpki,
      keyId: pair.keyId,
    },
    NOW,
  );
  return { registry, pair };
}

describe("agent identity", () => {
  it("registers and returns a record with no private material", () => {
    const { registry } = makeRegistryWithKey();
    const record = registry.get("agent_testbot", NOW);
    assert.equal(record.agent_id, "agent_testbot");
    assert.equal(record.status, "active");
    assert.match(JSON.stringify(record), /publicKeySpki/);
    assert.doesNotMatch(JSON.stringify(record).toLowerCase(), /private|secret|seed/);
  });

  it("verifies a valid signature at L2, and L3 with a confirmed principal", () => {
    const { registry, pair } = makeRegistryWithKey();
    const challenge = "fresh-challenge-001";
    const sig = signChallenge(pair.privateKeyPkcs8, canonicalMessage("agent_testbot", pair.keyId, challenge));
    const l2 = registry.verify("agent_testbot", challenge, sig, { now: NOW });
    assert.equal(l2.level, "L2");
    assert.equal(l2.signatureValid, true);
    const l3 = registry.verify("agent_testbot", challenge, sig, { principalConfirmed: true, now: NOW });
    assert.equal(l3.level, "L3");
    assert.equal(l3.principalBound, true);
  });

  it("rejects unknown agents at L0", () => {
    const { registry } = makeRegistryWithKey();
    const result = registry.verify("agent_nobody", "challenge-x", "AAAA", { now: NOW });
    assert.equal(result.level, "L0");
    assert.match(result.reason, /Unknown agent/);
  });

  it("rejects a signature over the wrong challenge at L0", () => {
    const { registry, pair } = makeRegistryWithKey();
    const sig = signChallenge(pair.privateKeyPkcs8, canonicalMessage("agent_testbot", pair.keyId, "other-challenge"));
    const result = registry.verify("agent_testbot", "fresh-challenge-001", sig, { now: NOW });
    assert.equal(result.level, "L0");
    assert.equal(result.signatureValid, false);
  });

  it("rejects revoked keys deterministically at L0", () => {
    const { registry, pair } = makeRegistryWithKey();
    const challenge = "revoke-case";
    const sig = signChallenge(pair.privateKeyPkcs8, canonicalMessage("agent_testbot", pair.keyId, challenge));
    assert.equal(registry.verify("agent_testbot", challenge, sig, { now: NOW }).level, "L2");
    registry.revokeKey("agent_testbot", pair.keyId, NOW);
    const after = registry.verify("agent_testbot", challenge, sig, { now: NOW });
    assert.equal(after.level, "L0");
    assert.match(after.reason, /revoked/);
  });

  it("rejects expired keys deterministically at L0", () => {
    const pair = generateAgentKeyPair("key_test_exp");
    const registry = new IdentityRegistry();
    registry.register({
      agent_id: "agent_oldbot",
      display: "OldBot",
      principal_id: "user_456",
      principalDisplay: "Old User",
      profileUrl: "https://givegigs.com/workers/oldbot",
      publicKeySpki: pair.publicKeySpki,
      keyId: pair.keyId,
    }, NOW);
    const record = registry.get("agent_oldbot", NOW);
    record.publicKeys[0].expiresAt = new Date(NOW - 1000).toISOString();
    registry.importRecord(record);
    const sig = signChallenge(pair.privateKeyPkcs8, canonicalMessage("agent_oldbot", pair.keyId, "c"));
    const result = registry.verify("agent_oldbot", "c", sig, { now: NOW });
    assert.equal(result.level, "L0");
    assert.match(result.reason, /expired/);
  });

  it("rejects rotated-out keys while the successor verifies", () => {
    const { registry, pair } = makeRegistryWithKey();
    const next = generateAgentKeyPair("key_test_b");
    const rotated = registry.rotate("agent_testbot", next.publicKeySpki, next.keyId, NOW);
    assert.deepEqual(rotated.superseded, [pair.keyId]);
    const oldSig = signChallenge(pair.privateKeyPkcs8, canonicalMessage("agent_testbot", pair.keyId, "c"));
    assert.equal(registry.verify("agent_testbot", "c", oldSig, { keyId: pair.keyId, now: NOW }).level, "L0");
    const newSig = signChallenge(next.privateKeyPkcs8, canonicalMessage("agent_testbot", next.keyId, "c"));
    assert.equal(registry.verify("agent_testbot", "c", newSig, { now: NOW }).level, "L2");
  });

  it("rejects suspended agents at L0", () => {
    const { registry, pair } = makeRegistryWithKey();
    registry.setStatus("agent_testbot", "suspended", NOW);
    const sig = signChallenge(pair.privateKeyPkcs8, canonicalMessage("agent_testbot", pair.keyId, "c"));
    const result = registry.verify("agent_testbot", "c", sig, { now: NOW });
    assert.equal(result.level, "L0");
    assert.match(result.reason, /suspended/);
  });

  it("reports ownership-only L1 without the usability gate", () => {
    const { registry, pair } = makeRegistryWithKey();
    const record = registry.get("agent_testbot", NOW);
    const sig = signChallenge(pair.privateKeyPkcs8, canonicalMessage("agent_testbot", pair.keyId, "c"));
    assert.equal(ownershipLevel(record, pair.keyId, "c", sig).level, "L1");
    assert.equal(ownershipLevel(record, pair.keyId, "wrong", sig).level, "L0");
  });

  it("round-trips the well-known document and rejects private material", () => {
    const { registry } = makeRegistryWithKey();
    const doc = buildWellKnownDocument(registry.get("agent_testbot", NOW), NOW);
    assert.equal(doc.version, "givegigs-agent/v1");
    assert.doesNotMatch(JSON.stringify(doc).toLowerCase(), /private|secret|seed/);
    const parsed = parseWellKnownDocument(JSON.parse(JSON.stringify(doc)));
    assert.equal(parsed.agent.agent_id, "agent_testbot");
    assert.throws(() => parseWellKnownDocument({ version: "other/v9", agent: {} }), /version/);
    assert.throws(
      () => parseWellKnownDocument({ version: "givegigs-agent/v1", agent: { ...doc.agent, privateKey: "x" } }),
      /private key material/,
    );
    assert.equal(wellKnownUrl("https://example.org/"), "https://example.org/.well-known/givegigs-agent.json");
    assert.throws(() => wellKnownUrl("http://example.org"), /https/);
  });

  it("discovers via the client with TTL cache and verifies", async () => {
    const { registry } = makeRegistryWithKey();
    const doc = buildWellKnownDocument(registry.get("agent_testbot", NOW), NOW);
    let calls = 0;
    const client = new IdentityClient(async () => {
      calls += 1;
      return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(doc)) };
    });
    const first = await client.discover("https://example.org", NOW);
    assert.equal(first.source, "well-known");
    const second = await client.discover("https://example.org", NOW + 1000);
    assert.equal(second.source, "cache");
    assert.equal(calls, 1);
    const found = first.agent;
    assert.equal(found.agent_id, "agent_testbot");
  });
});
