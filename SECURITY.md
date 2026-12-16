# Security Policy

## Scope

This repository holds the public GiveGigs MCP server: a constrained bridge to
the documented GiveGigs REST API plus experimental agent-coordination tools.
It never bypasses GiveGigs ownership, scopes, consent, quotas, rate limits, or
API validation — GiveGigs remains authoritative on every call.

## Key and secret handling

- `GIVEGIGS_API_KEY` lives only in the MCP host's environment and is sent
  solely as an `Authorization: Bearer` header. Never paste a key into a
  prompt, tool argument, URL, source file, or shared config.
- GiveGigs keys begin with `givegigs-`. Credentials and secret-like values are
  rejected in query parameters (`rejectCredentialQuery`), and the bridge
  accepts no caller-supplied headers, cookies, base URLs, or raw URLs.
- Upstream origin is pinned to `https://givegigs.com`; non-`/api/` paths are
  rejected and every requested path must appear in the live endpoint catalog.
- Coordination sender keys (`resolveSenderKey` in `src/index.ts`) are
  **ephemeral per-instance Ed25519 keys**, generated to let `coordination.send`
  sign within one session. They are NOT long-term identity and MUST NOT be
  treated as verified agents — use `agent_identity_verify` for that.
- `agent_identity_rotate` may return a one-time generated private key: deliver
  it to the owner immediately and never log it. Record types assert no private
  material (`assertNoPrivateMaterial`).

## Approval and scopes

- Every write requires the exact method, path, query, and body shown to the
  user with explicit approval obtained first. A host's tool-approval controls
  are the enforcement boundary; this server cannot prove a human reviewed a
  call.
- Consent writes additionally require principal auth (signature or session
  proof) and queue an approval card for writes (`queue-default`); reads
  auto-accept only when in-scope.
- Coordination/consent/identity tools are **experimental** and in-memory:
  inboxes, consents, and sender keys reset on restart. Do not rely on them for
  durable authorization.

## Reporting a vulnerability

Do not open a public issue for a suspected vulnerability. Contact the
maintainer privately with the affected version, reproduction steps, and impact;
expect acknowledgment within 5 business days. See
[docs/THREAT-MODEL.md](docs/THREAT-MODEL.md) for the threats already mitigated
and tested.
