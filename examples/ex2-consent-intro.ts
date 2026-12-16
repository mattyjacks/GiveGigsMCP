/**
 * Example 2: intro + contact-share gated on consent.
 * Valley requests an intro to Juno; contact share is denied until Juno grants consent.
 *
 * Run:  npx tsx examples/ex2-consent-intro.ts
 */
import { strict as assert } from "node:assert";
import { MockBroker, WsfClient, WsfError } from "../src/sdk/index.js";

const broker = new MockBroker();
const valley = WsfClient.create("Valley", broker, "valley-2");
const juno = WsfClient.create("Juno", broker, "juno-2");
valley.publishIdentity();
juno.publishIdentity();

// 1. Valley requests an intro to Juno.
const req = valley.send(juno.agentId, "intro-request", {
  introduce: valley.agentId,
  to: juno.agentId,
  purpose: "Coordinate on proto-001 rollout",
});
assert.equal(req.accepted, true);
console.log("1. Valley sent an intro request to Juno");

// 2. Juno reads it and verifies the signature.
const [intro] = juno.pollInbox();
assert.ok(intro, "Juno should have the intro request");
assert.equal(juno.verifyEnvelope(intro!), true);
console.log("2. Juno verified the intro request");

// 3. Valley tries to share Juno's contact without consent -> denied.
try {
  valley.checkConsent(juno.agentId, valley.agentId, "contact-share");
  assert.fail("contact share without consent must be denied");
} catch (error) {
  assert.ok(error instanceof WsfError && error.code === "CONSENT_DENIED");
  console.log("3. Contact share denied before consent (CONSENT_DENIED)");
}

// 4. Juno grants contact-share consent; Valley shares within that consent.
juno.recordConsent(juno.agentId, valley.agentId, ["contact-share"], true);
valley.checkConsent(juno.agentId, valley.agentId, "contact-share");
const shared = valley.send(juno.agentId, "contact-share", {
  subject: juno.agentId,
  contact: "juno@example.com",
  purpose: "proto-001 rollout",
});
assert.equal(shared.accepted, true);
console.log("4. Juno granted consent; contact share accepted");

// 5. A denied consent stays denied.
juno.recordConsent(juno.agentId, "mallory", ["contact-share"], false);
try {
  valley.checkConsent(juno.agentId, "mallory", "contact-share");
  assert.fail("denied consent must not pass");
} catch (error) {
  assert.ok(error instanceof WsfError && error.code === "CONSENT_DENIED");
  console.log("5. Explicit denial is enforced (CONSENT_DENIED)");
}
console.log("EXAMPLE 2 PASSED");
