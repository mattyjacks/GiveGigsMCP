// WS-D: consent + policy barrel. Import from here to wire tools or policy.
export type {
  ActionRequest,
  ApprovalCard,
  ConsentLimits,
  ConsentProof,
  ConsentRecord,
  ConsentStatus,
  IdentityLevel,
  PolicyDecision,
  PolicyResult,
  PrincipalAuth,
} from "./types.js";
export { ConsentStore, callerAuthorizesPrincipal, newConsentId } from "./store.js";
export {
  AbuseTracker,
  Blocklist,
  evaluate,
  newPolicyContext,
  type PolicyContext,
} from "./policy.js";
export {
  consentCheckTool,
  consentGrantTool,
  consentListTool,
  consentRevokeTool,
  consentToolDefs,
  type ToolResult,
} from "./tools.js";
