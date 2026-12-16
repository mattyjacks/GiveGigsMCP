# Changelog

## Unreleased

### Added (WS-G integration)

- Wired experimental agent-coordination tools into the MCP server
  (`src/index.ts` only; no WS-A..F sources changed):
  `coordination.send`, `coordination.inbox.list`, `coordination.inbox.get`,
  `coordination.respond`, `coordination.thread.get`,
  `coordination.protocols.list`, `consent_grant`, `consent_revoke`,
  `consent_check`, `consent_list`. Identity tools (`agent_identity_*`) were
  already wired.
- `npm test` now runs all four suites (identity, coordination, consent
  policy, audit): 36 tests, all passing.
- New `npm run manifest:check` script (`node scripts/manifest-check.mjs`;
  add `--live` for the live drift check).
- New docs: `SECURITY.md`, `docs/THREAT-MODEL.md`, `docs/mcp-guide.md`
  coordination section, `docs/skill.md` coordination snippet.

### Notes / migration

- Coordination/consent state is in-memory per server instance and resets on
  restart. There is no migration path for inboxes or consents yet; treat this
  surface as a pilot. A future persistent store will version its schema here.
- All coordination/consent tools are labeled EXPERIMENTAL in their MCP
  descriptions. No GiveGigs REST behavior changed: manifest still 175
  endpoints / 290 operations, zero live drift.
- `skill-heavy.md` keeps its upstream "MCP under development" appendix
  byte-identical (verbatim GiveGigs copy); the server prepends a live-status
  banner at read time and `docs/mcp-guide.md` carries the PR-ready upstream
  fix. No client migration needed.
- `src/audit/` remains a library (not exposed via MCP tools); audit-sealed
  coordination is future work and will be noted here when it lands.

## 1.0.0

- Initial public MCP server: live discovery, 290 endpoint tools, constrained
  REST bridge, bundled skill library, compute offload, manifest checker.
