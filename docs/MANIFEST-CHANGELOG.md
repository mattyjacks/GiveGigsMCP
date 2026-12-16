# Manifest changelog

Pinned manifest: `docs/mcp-manifest.json` (offline fallback for `src/index.ts`).
Source of truth: live `https://givegigs.com/api/ai/mcp`.
Validator: `node scripts/manifest-check.mjs [--live] [--regenerate]`.

## 2026-12-16 — v1 (175 endpoints / 290 operations)

- Initial versioned pin. Offline validation passes; live drift check passes
  with zero unexplained diff (bundled operations identical to live ids,
  methods, paths, scopes, and header counts).
- Scope split: read=114, write=176. Every write requires confirmation;
  no destructive read-only operations; no admin/mod/internal/cron paths.
- Known gap: 1 operation (`GET /api/ai/knowledge`) references
  `/valley-agent.md`, which is not bundled but resolves live (HTTP 200).
  The server already falls back to live fetch, so this warns instead of fails.
