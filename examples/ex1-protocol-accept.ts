/**
 * Example 1: Valley proposes a coordination protocol to Juno, Sean approves,
 * Juno accepts with a signature. An email-channel failure is replayed as success.
 *
 * Run:  npx tsx examples/ex1-protocol-accept.ts
 */
import { strict as assert } from "node:assert";
import { MockBroker, WsfClient, WsfError } from "../src/sdk/index.js";

const broker = new MockBroker();
const valley = WsfClient.create("Valley", broker, "valley");
const juno = WsfClient.create("Juno", broker, "juno");
const sean = WsfClient.create("Sean", broker, "sean");
for (const agent of [valley, juno, sean]) agent.publishIdentity();

// 1. Valley proposes the protocol to Juno.
const proposal = { proposalId: "proto-001", protocol: "valley-juno-coordination", version: "1.0", terms: ["signed-acceptance", "sean-approval-required"] };
const sent = valley.proposeProtocol(juno.agentId, proposal);
assert.equal(sent.accepted, true);
console.log("1. Valley proposed protocol proto-001 to Juno");

// 2. Juno verifies Valley's signature, then asks Sean for approval.
const [received] = juno.pollInbox();
assert.ok(received, "Juno should have one message");
assert.equal(juno.verifyEnvelope(received!), true, "Valley's signature must verify");
console.log("2. Juno verified Valley's signed proposal");

// 3. Sean approves (signed approval threaded to the proposal).
const approval = sean.approveProposal(valley.agentId, { proposalId: "proto-001", decision: "approve", note: "Terms look good." });
assert.equal(approval.accepted, true);
const [approvalMsg] = valley.pollInbox();
assert.ok(approvalMsg && valley.verifyEnvelope(approvalMsg), "Sean's approval must verify");
console.log("3. Sean approved proto-001 (signature verified by Valley)");

// 4. Email channel fails once, then the identical replay succeeds.
broker.failNextEmail = true;
const messageId = "accept-proto-001";
try {
  juno.send(valley.agentId, "protocol-acceptance", { proposalId: "proto-001", accepted: true }, { channel: "email", messageId });
  assert.fail("email send should have failed");
} catch (error) {
  assert.ok(error instanceof WsfError && error.code === "TRANSPORT_ERROR", "expected a retryable transport error");
  console.log("4a. Email delivery failed (TRANSPORT_ERROR, retryable)");
}
const replayed = juno.send(
  valley.agentId,
  "protocol-acceptance",
  { proposalId: "proto-001", accepted: true },
  { channel: "email", messageId },
);
assert.equal(replayed.accepted, true, "replay must succeed");
console.log("4b. Replayed identical envelope: accepted as success");

// 5. Valley verifies Juno's signed acceptance.
const acceptance = valley.pollInbox().find((m) => m.kind === "protocol-acceptance");
assert.ok(acceptance && valley.verifyEnvelope(acceptance), "Juno's acceptance must verify");
console.log("5. Valley verified Juno's signed acceptance — protocol proto-001 is live");
console.log("EXAMPLE 1 PASSED");
