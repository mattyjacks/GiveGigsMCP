import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  AuditAccessError,
  AuditStore,
  AuditValidationError,
  buildTrustSignals,
  verifyChain,
} from "./index.js";

const ALICE = { principal: "user-alice", agent: "agent-a1" };
const BOB = { principal: "user-bob", agent: "agent-b1" };
const NOW = 1_700_000_000_000;

function storeWithEvents(): AuditStore {
  const store = new AuditStore();
  store.append({ kind: "send", actor: ALICE, parties: ["user-bob"], body: { text: "hi" } }, NOW);
  store.append({ kind: "receive", actor: ALICE, metadata: { channel: "mcp" } }, NOW + 1);
  store.append({ kind: "verify", actor: ALICE }, NOW + 2);
  store.append({ kind: "consent", actor: ALICE, reason: "User agreed in chat." }, NOW + 3);
  store.append({ kind: "approval", actor: ALICE, reason: "Approved exact request." }, NOW + 4);
  store.append({ kind: "reject", actor: ALICE, reason: "Out of scope." }, NOW + 5);
  return store;
}

describe("append + chain", () => {
  it("seals six kinds and verifies", () => {
    const store = storeWithEvents();
    assert.equal(store.list(ALICE).length, 6);
    const result = store.verify();
    assert.equal(result.valid, true);
    assert.equal(result.checked, 6);
  });

  it("requires a reason for consent/approval/reject", () => {
    const store = new AuditStore();
    assert.throws(() => store.append({ kind: "reject", actor: ALICE }, NOW), AuditValidationError);
    assert.throws(
      () => store.append({ kind: "send", actor: { principal: "", agent: "a" } }, NOW),
      AuditValidationError,
    );
  });

  it("rejects unknown kinds and system markers", () => {
    const store = new AuditStore();
    assert.throws(() => store.append({ kind: "hack", actor: ALICE } as never, NOW), AuditValidationError);
    assert.throws(
      () => store.append({ kind: "retention-purge", actor: ALICE } as never, NOW),
      AuditValidationError,
    );
  });
});

describe("tamper-evidence", () => {
  it("detects a modified record", () => {
    const store = storeWithEvents();
    const tampered = store.export(ALICE).records;
    tampered[0]!.reason = "forged";
    const result = verifyChain(tampered);
    assert.equal(result.valid, false);
    assert.equal(result.firstBadSeq, 1);
  });

  it("detects a broken link", () => {
    const store = storeWithEvents();
    const tampered = store.export(ALICE).records;
    tampered[2]!.prevHash = "GENESIS";
    const result = verifyChain(tampered);
    assert.equal(result.valid, false);
    assert.equal(result.firstBadSeq, 3);
  });

  it("store internals stay valid while a copy is tampered", () => {
    const store = storeWithEvents();
    const copy = store.export(ALICE).records;
    copy[0]!.metadata = { forged: true };
    assert.equal(store.verify().valid, true);
    assert.equal(verifyChain(copy).valid, false);
  });
});

describe("scoping + privacy", () => {
  it("denies list access to an unrelated principal", () => {
    const store = storeWithEvents();
    // Bob is a party to the send only.
    assert.equal(store.list(BOB).length, 1);
    assert.equal(store.list({ principal: "user-eve", agent: "agent-x" }).length, 0);
  });

  it("denies body reads to non-parties", () => {
    const store = storeWithEvents();
    const id = store.list(ALICE)[0]!.id;
    assert.deepEqual(store.readBody(ALICE, id), { text: "hi" });
    assert.deepEqual(store.readBody(BOB, id), { text: "hi" });
    assert.throws(
      () => store.readBody({ principal: "user-eve", agent: "agent-x" }, id),
      AuditAccessError,
    );
  });

  it("keeps bodies out of list views", () => {
    const store = storeWithEvents();
    for (const record of store.list(ALICE)) {
      assert.ok(!("body" in record));
    }
  });

  it("exports only the caller scope with bodies", () => {
    const store = storeWithEvents();
    const exported = store.export(BOB);
    assert.equal(exported.records.length, 1);
    assert.deepEqual(Object.keys(exported.bodies), [exported.records[0]!.id]);
    const eve = store.export({ principal: "user-eve", agent: "agent-x" });
    assert.equal(eve.records.length, 0);
    assert.deepEqual(eve.bodies, {});
  });

  it("denies erasure to non-owners", () => {
    const store = storeWithEvents();
    const id = store.list(ALICE)[0]!.id;
    assert.throws(() => store.erase(BOB, id), AuditAccessError);
  });
});

describe("retention + deletion", () => {
  it("purges expired records, drops bodies, keeps chain valid", () => {
    const store = new AuditStore();
    const doomed = store.append({ kind: "send", actor: ALICE, body: { text: "old" } }, NOW - 100_000);
    store.append({ kind: "send", actor: ALICE }, NOW);
    const { purged } = store.purgeExpired(NOW, 10_000);
    assert.equal(purged, 1);
    assert.equal(store.verify().valid, true);
    const records = store.list(ALICE);
    assert.equal(records.length, 2); // 1 live + 1 purge marker
    assert.equal(records[1]!.kind, "retention-purge");
    assert.deepEqual(records[1]!.metadata, {
      purgedCount: 1,
      purgedBefore: NOW - 10_000,
      purgedHeads: doomed.hash,
    });
    assert.throws(() => store.readBody(ALICE, doomed.id), AuditAccessError);
  });

  it("stays verifiable when an expired record sits mid-chain", () => {
    const store = new AuditStore();
    store.append({ kind: "send", actor: ALICE }, NOW);
    store.append({ kind: "send", actor: ALICE }, NOW - 100_000); // backdated, lands mid-chain
    store.append({ kind: "send", actor: ALICE }, NOW + 1);
    assert.equal(store.purgeExpired(NOW, 10_000).purged, 1);
    assert.equal(store.verify().valid, true);
    assert.equal(
      store.list(ALICE).filter((record) => record.kind !== "retention-purge").length,
      2,
    );
  });

  it("erases owner content but preserves linkage", () => {
    const store = storeWithEvents();
    const id = store.list(ALICE)[0]!.id;
    const erased = store.erase(ALICE, id);
    assert.equal(erased.erased, true);
    assert.deepEqual(erased.metadata, {});
    assert.equal(erased.bodyHash, undefined);
    assert.equal(store.verify().valid, true);
    assert.throws(() => store.readBody(ALICE, id), AuditAccessError);
  });
});

describe("trust signals", () => {
  it("returns transparent fields and no score", () => {
    const created = NOW - 90 * 86_400_000 - 1_000;
    const signals = buildTrustSignals(
      {
        verificationLevel: "kyc",
        accountCreatedAt: created,
        completedCount: 12,
        rejectedCount: 2,
        abuseReportCount: 0,
      },
      NOW,
    );
    assert.deepEqual(signals, {
      verificationLevel: "kyc",
      accountAgeDays: 90,
      completedCount: 12,
      rejectedCount: 2,
      abuseReportCount: 0,
      computedAt: NOW,
    });
    assert.ok(!("score" in signals));
    assert.ok(!("rating" in signals));
  });

  it("rejects bad inputs", () => {
    assert.throws(
      () =>
        buildTrustSignals(
          { verificationLevel: "gold", accountCreatedAt: NOW, completedCount: 0, rejectedCount: 0, abuseReportCount: 0 } as never,
          NOW,
        ),
      AuditValidationError,
    );
    assert.throws(
      () =>
        buildTrustSignals(
          { verificationLevel: "none", accountCreatedAt: NOW + 1, completedCount: 0, rejectedCount: 0, abuseReportCount: 0 },
          NOW,
        ),
      AuditValidationError,
    );
    assert.throws(
      () =>
        buildTrustSignals(
          { verificationLevel: "none", accountCreatedAt: NOW, completedCount: -1, rejectedCount: 0, abuseReportCount: 0 },
          NOW,
        ),
      AuditValidationError,
    );
  });
});
