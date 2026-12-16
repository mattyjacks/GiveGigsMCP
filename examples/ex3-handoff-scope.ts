/**
 * Example 3: task handoff with scope limits.
 * In-scope actions are accepted; an out-of-scope action is rejected (SCOPE_EXCEEDED).
 *
 * Run:  npx tsx examples/ex3-handoff-scope.ts
 */
import { strict as assert } from "node:assert";
import { MockBroker, WsfClient, WsfError } from "../src/sdk/index.js";

const broker = new MockBroker();
const valley = WsfClient.create("Valley", broker, "valley-3");
const juno = WsfClient.create("Juno", broker, "juno-3");
valley.publishIdentity();
juno.publishIdentity();

/** Handoff guard: the requested action must be inside the handed-off scope. */
function scopedHandoff(task: { taskId: string; title: string; assignee: string; scope: string[]; action: string }) {
  if (!task.scope.includes(task.action)) {
    throw new WsfError("SCOPE_EXCEEDED", `Action "${task.action}" is outside handoff scope [${task.scope.join(", ")}].`);
  }
  return valley.send(juno.agentId, "task-handoff", task);
}

// 1. In-scope handoff succeeds.
const ok = scopedHandoff({
  taskId: "task-101",
  title: "Draft rollout notes",
  assignee: juno.agentId,
  scope: ["draft-notes", "review-notes"],
  action: "draft-notes",
});
assert.equal(ok.accepted, true);
console.log("1. In-scope handoff accepted (draft-notes)");

// 2. Out-of-scope action is rejected before sending.
try {
  scopedHandoff({
    taskId: "task-102",
    title: "Publish rollout notes",
    assignee: juno.agentId,
    scope: ["draft-notes", "review-notes"],
    action: "publish-notes",
  });
  assert.fail("out-of-scope action must be rejected");
} catch (error) {
  assert.ok(error instanceof WsfError && error.code === "SCOPE_EXCEEDED");
  console.log('2. Out-of-scope handoff rejected (SCOPE_EXCEEDED: "publish-notes")');
}

// 3. Juno receives only the in-scope handoff and verifies it.
const inbox = juno.pollInbox();
assert.equal(inbox.length, 1, "only the in-scope handoff should be delivered");
assert.equal(juno.verifyEnvelope(inbox[0]!), true);
console.log("3. Juno received exactly one signed handoff and verified it");
console.log("EXAMPLE 3 PASSED");
