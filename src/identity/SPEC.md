# GiveGigs Verified Agent Identity Protocol (v1)

Reference implementation: `src/identity/**`. Discovery tools: `agent_identity_get`,
`agent_identity_verify`, `agent_identity_status`, `agent_identity_rotate`,
`agent_identity_revoke`, `agent_identity_well_known`, plus the
`givegigs://identity/directory` resource.

## 1. Agent identity record

| Field | Meaning |
| --- | --- |
| `agent_id` | Stable 1–128 char URL-safe identifier, e.g. `agent_researchbot`. |
| `display` | Human-readable name (max 200 chars). |
| `principal_id` / `principalDisplay` | Owning principal and its display name. |
| `profileUrl` | Public `https://` profile URL bound at L3. |
| `publicKeys` | Ed25519 public keys as base64 SPKI DER, each with a lifecycle status. |
| `scopes` | Capability scopes, e.g. `read`, `write`. |
| `status` | `active`, `suspended`, or `revoked`. |

Records never carry private key material. Any record, tool input, or document
containing a `privateKey`/`secret`/`seed`-like field is rejected.

## 2. Verification levels

- **L0 — Unverified.** Unknown agent, non-active agent status, or no usable key,
  or a signature that does not verify.
- **L1 — Key ownership.** A signature verifies with the named key. Ownership
  only; usability (expiry, revocation, agent status) is not checked.
- **L2 — Key standing.** L1 plus the key is `active`, unexpired, unrevoked, and
  the agent status is `active`. This is the default result of
  `agent_identity_verify`.
- **L3 — Principal binding.** L2 plus the caller confirms the principal binding
  out of band (`principalConfirmed: true`) and the record carries a valid
  `principal_id` with an `https://` profile URL.

## 3. Challenge protocol

1. The verifier picks a fresh unpredictable `challenge` (8–512 chars).
2. The canonical message is `givegigs-agent-verify:v1:{agent_id}:{key_id}:{challenge}`.
3. The agent signs the UTF-8 bytes with Ed25519 and returns base64.
4. The verifier calls `agent_identity_verify`; verification itself is never cached.

## 4. Key lifecycle

`active` → `rotated` (superseded by a named successor) or `revoked` (permanent);
an `active` key past `expiresAt` reads as `expired`. Rotation marks every active
key rotated and installs the successor; revocation marks one key revoked.
Signatures from rotated, revoked, or expired keys verify at L0.

## 5. Rotation / revocation / status

- `agent_identity_rotate`: installs a successor key. With a caller-supplied
  public key nothing secret is created; with a server-generated keypair the
  private key (base64 PKCS#8) is returned exactly once for delivery to the
  owner and is never logged, cached, or returned again.
- `agent_identity_revoke`: permanently revokes one key.
- `agent_identity_status`: status, verification ceiling, active key count, scopes.

## 6. Discovery

Origins host their record at `/.well-known/givegigs-agent.json`:

```json
{ "version": "givegigs-agent/v1", "fetchedAt": "2026-01-01T00:00:00.000Z", "agent": { "...": "..." } }
```

`agent_identity_get` reads the record, `agent_identity_well_known` builds the
document, and `IdentityClient.discover()` fetches and validates a remote
document. Discovery reads are cached for 60 s (`WELL_KNOWN_TTL_MS`,
`IDENTITY_CACHE_TTL_MS`); verification results are never cached.
