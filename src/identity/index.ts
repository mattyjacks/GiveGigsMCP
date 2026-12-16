export type { AgentIdentityRecord, AgentIdentityStatus, AgentKey, AgentKeyStatus, AgentStatus, VerificationLevel, VerificationResult } from "./types.js";
export { IdentityRegistry, IDENTITY_CACHE_TTL_MS } from "./store.js";
export { canonicalMessage, evaluateVerification, generateAgentKeyPair, isKeyUsable, ownershipLevel, signChallenge, verifySignature } from "./verify.js";
export { buildWellKnownDocument, parseWellKnownDocument, WELL_KNOWN_PATH, WELL_KNOWN_TTL_MS, wellKnownUrl } from "./wellknown.js";
export { IdentityClient } from "./client.js";
export { registerIdentityTools } from "./tools.js";
