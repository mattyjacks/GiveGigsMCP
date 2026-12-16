import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { IdentityRegistry } from "./store.js";
import { buildWellKnownDocument } from "./wellknown.js";
import { assertNoPrivateMaterial } from "./types.js";

function text(title: string, payload: unknown, isError = false) {
  return {
    isError,
    content: [{ type: "text" as const, text: `${title}\n${JSON.stringify(payload, null, 2)}` }],
    structuredContent: { title, data: payload },
  };
}

const agentIdSchema = z.string().min(1).max(128).describe("Stable agent identifier, e.g. agent_researchbot.");

/** Register the agent.identity.* MCP tools and the identity directory resource. */
export function registerIdentityTools(server: McpServer, registry: IdentityRegistry): void {
  server.registerTool(
    "agent_identity_get",
    {
      title: "Get a verified agent identity record",
      description: "Return the public identity record for an agent: display, principal, profile URL, active Ed25519 keys, key lifecycle, scopes, and status. Never contains private key material.",
      inputSchema: { agent_id: agentIdSchema },
      annotations: { readOnlyHint: true },
    },
    async ({ agent_id }) => {
      try {
        const record = registry.get(agent_id);
        assertNoPrivateMaterial(record, "agent_identity_get result");
        return text(`Agent identity ${agent_id}`, record);
      } catch (error) {
        return text("Agent identity lookup failed", { error: error instanceof Error ? error.message : String(error) }, true);
      }
    },
  );

  server.registerTool(
    "agent_identity_verify",
    {
      title: "Verify an agent challenge signature",
      description: "Verify a base64 Ed25519 signature over the canonical message givegigs-agent-verify:v1:{agent_id}:{key_id}:{challenge}. Reports verification level L0-L3. Set principalConfirmed only after confirming the principal binding out of band.",
      inputSchema: {
        agent_id: agentIdSchema,
        challenge: z.string().min(8).max(512).describe("Fresh unpredictable challenge that was signed."),
        signature: z.string().min(1).describe("Base64 Ed25519 signature over the canonical message."),
        key_id: z.string().optional().describe("Key to check; defaults to the agent's usable active key."),
        principalConfirmed: z.boolean().optional().describe("True only when the principal binding was confirmed; gates L3."),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ agent_id, challenge, signature, key_id, principalConfirmed }) => {
      try {
        const result = registry.verify(agent_id, challenge, signature, { keyId: key_id, principalConfirmed: principalConfirmed ?? false });
        return text(`Agent verification ${agent_id} — ${result.level}`, result, result.level === "L0");
      } catch (error) {
        return text("Agent verification failed", { error: error instanceof Error ? error.message : String(error) }, true);
      }
    },
  );

  server.registerTool(
    "agent_identity_status",
    {
      title: "Check agent identity status",
      description: "Report an agent's status, derived verification ceiling, active key count, and scopes.",
      inputSchema: { agent_id: agentIdSchema },
      annotations: { readOnlyHint: true },
    },
    async ({ agent_id }) => {
      try {
        return text(`Agent status ${agent_id}`, registry.status(agent_id));
      } catch (error) {
        return text("Agent status check failed", { error: error instanceof Error ? error.message : String(error) }, true);
      }
    },
  );

  server.registerTool(
    "agent_identity_rotate",
    {
      title: "Rotate an agent's signing key",
      description: "Mark all active keys rotated and install a new Ed25519 key. Old signatures stop verifying at L1+. Show the exact agent and obtain explicit user approval before calling. A generated private key is returned once: deliver it to the owner and never log it.",
      inputSchema: {
        agent_id: agentIdSchema,
        publicKeySpki: z.string().optional().describe("Base64 SPKI DER of a client-generated key. Omit to have the server generate a keypair."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async ({ agent_id, publicKeySpki }) => {
      try {
        const result = registry.rotate(agent_id, publicKeySpki);
        return text(`Key rotated for ${agent_id}`, {
          ...result,
          warning: result.privateKeyPkcs8 ? "One-time private key: deliver to the owner now; it is never logged or returned again." : undefined,
        });
      } catch (error) {
        return text("Key rotation failed", { error: error instanceof Error ? error.message : String(error) }, true);
      }
    },
  );

  server.registerTool(
    "agent_identity_revoke",
    {
      title: "Revoke an agent signing key",
      description: "Permanently revoke one key. Signatures from it verify at L0 afterwards. Show the exact agent and key and obtain explicit user approval before calling.",
      inputSchema: { agent_id: agentIdSchema, key_id: z.string().min(1).describe("Key to revoke.") },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    async ({ agent_id, key_id }) => {
      try {
        return text(`Key revoked for ${agent_id}`, registry.revokeKey(agent_id, key_id));
      } catch (error) {
        return text("Key revocation failed", { error: error instanceof Error ? error.message : String(error) }, true);
      }
    },
  );

  server.registerTool(
    "agent_identity_well_known",
    {
      title: "Build an agent's well-known identity document",
      description: "Build the .well-known/givegigs-agent.json document an origin hosts for discovery. Never contains private key material.",
      inputSchema: { agent_id: agentIdSchema },
      annotations: { readOnlyHint: true },
    },
    async ({ agent_id }) => {
      try {
        return text(`Well-known document for ${agent_id}`, buildWellKnownDocument(registry.get(agent_id)));
      } catch (error) {
        return text("Well-known build failed", { error: error instanceof Error ? error.message : String(error) }, true);
      }
    },
  );

  server.registerResource(
    "agent-identity-directory",
    "givegigs://identity/directory",
    {
      title: "Agent identity directory",
      description: "Status listing for every known agent identity: status, verification ceiling, active keys, scopes.",
      mimeType: "application/json",
    },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(registry.directory(), null, 2) }],
    }),
  );
}
