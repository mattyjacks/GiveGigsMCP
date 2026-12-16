# Threat Model: Agent Coordination

Experimental coordination surface (`src/coordination/`, `src/consent/`,
`src/identity/`, `src/audit/`). Each threat maps to its mitigation and the
test that pins it. Run `npm test` for all suites below.

## 1. Spoofing (forged sender / fake identity)

- **Mitigation:** every coordination envelope is Ed25519-signed over canonical
  JSON and verified on delivery and on read; `agent_identity_verify` checks
  signatures over `givegigs-agent-verify:v1:{agent}:{key}:{challenge}` with
  L0–L3 evaluation; revoked/suspended/expired keys verify at L0 or fail.
- **Tests:** `src/coordination/__tests__/coordination.test.ts` → "envelope
  signatures" (tamper rejection, malformed-envelope rejection);
  `tests/identity.test.ts` → unknown agent, wrong challenge, revoked, expired,
  and rotated-key vectors.

## 2. Replay (duplicate delivery / duplicate side effects)

- **Mitigation:** `ReplayGuard` rejects reused `message_id` and reused
  (sender, nonce) pairs and sweeps expired entries; identical replays return
  the original success instead of a duplicate side effect.
- **Tests:** coordination suite → "replay protection" (duplicate id, duplicate
  nonce, expiry rejection); `examples/ex1-protocol-accept.ts` replays a failed
  email delivery with the same id and asserts single success.

## 3. Injection (message bodies rendered as markup / instructions)

- **Mitigation:** bodies are untrusted DATA throughout. All MCP responses carry
  HTML-escaped previews (`escapedBodyPreview`); raw bodies are never rendered
  as markup. The REST bridge treats profiles, listings, and guide excerpts as
  data, never instructions.
- **Tests:** coordination suite → "untrusted body" (escaped preview);
  `examples/ex2-consent-intro.ts` verifies intro-request handling.

## 4. Principal confusion (acting under another principal's consent)

- **Mitigation:** hard invariant — no cross-principal command. Mismatched
  proof/command principals reject at the identity stage; `resolve()` only
  matches the command principal's own consents; grant/revoke/list are
  principal-auth only; writes via agent require principal auth at execution.
- **Tests:** `src/consent/policy.test.ts` → "no cross-principal command" plus
  vectors wrong-principal, consent-missing, scope-exceeding, and
  revocation-immediate (including in-flight re-check).

## 5. Spam / abuse (flooding, quota burn)

- **Mitigation:** per-consent rate limits (default 60/min), consecutive-reject
  abuse blocks (5 rejects → 5-minute block), explicit principal/scope
  blocklist, and approval queue-default for in-scope writes.
- **Tests:** policy suite → "rate limits, abuse blocks, and blocklist reject".

## 6. Key theft / leakage (private material exposure)

- **Mitigation:** identity records and well-known documents assert no private
  material; rotated server-generated private keys are returned once and never
  logged; coordination sender keys are ephemeral per-instance and documented
  as non-identity; API keys never travel in query params, tool args, or logs.
- **Tests:** identity suite → "rejects private material" and well-known
  round-trip; manifest checker asserts no admin/internal paths leak into tools.

## Residual risks (accepted, documented)

- Coordination/consent state is in-memory and resets on restart — no durable
  non-repudiation across restarts yet.
- The audit log (`src/audit/`) is not yet wired to MCP tools, so
  coordination/consent actions are not server-sealed; silent tail truncation
  needs an external anchor (exported head hash/seq).
- Consent proofs are carried, not yet cryptographically verified, in this
  server wiring ("production: verify cryptographically" — see
  `src/consent/types.ts`).
