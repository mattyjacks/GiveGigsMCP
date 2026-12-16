#!/usr/bin/env node
// manifest-check.mjs — truthful-by-construction validator for docs/mcp-manifest.json.
//
// Source of truth: live https://givegigs.com/api/ai/mcp (generated upstream from
// the approved endpoint catalog and route handlers). The bundled
// docs/mcp-manifest.json is a pinned copy used as offline fallback by src/index.ts.
//
// Usage:
//   node scripts/manifest-check.mjs          validate bundled manifest + doc claims
//   node scripts/manifest-check.mjs --live   also diff bundled vs live API manifest
//   node scripts/manifest-check.mjs --regenerate  rewrite canonical manifest
//     (sorted operations, recomputed endpointCount/operationCount)
//
// Exit 0 when every check passes; exit 1 with unexplained diffs listed.
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const MANIFEST_FILE = `${ROOT}docs/mcp-manifest.json`;
const LIVE_URL = "https://givegigs.com/api/ai/mcp";
const ALLOWED_METHODS = ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"];
const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const BLOCKED_PREFIXES = ["/api/admin", "/api/mod", "/api/moderator", "/api/internal", "/api/cron"];

const failures = [];
const warnings = [];
const fail = (msg) => failures.push(msg);
const warn = (msg) => warnings.push(msg);

const manifest = JSON.parse(await readFile(MANIFEST_FILE, "utf8"));
const ops = manifest.operations;
if (!Array.isArray(ops)) {
  console.error("FAIL: manifest.operations is not an array");
  process.exit(1);
}

// 1. Counts are derived, never hand-edited.
const uniquePaths = new Set(ops.map((o) => `${o.method} ${o.path}`));
const distinctPaths = new Set(ops.map((o) => o.path));
if (manifest.operationCount !== ops.length) {
  fail(`operationCount ${manifest.operationCount} != operations.length ${ops.length}`);
}
if (manifest.endpointCount !== distinctPaths.size) {
  fail(`endpointCount ${manifest.endpointCount} != distinct paths ${distinctPaths.size}`);
}
if (uniquePaths.size !== ops.length) {
  fail(`duplicate method+path pairs: ${ops.length - uniquePaths.size}`);
}

// 2. No phantom tools: unique ids, allowed methods, no blocked prefixes.
const ids = ops.map((o) => o.id);
if (new Set(ids).size !== ids.length) fail("duplicate operation ids");
for (const o of ops) {
  if (!o.id || !o.path || !o.skill || !o.method) fail(`operation missing id/path/skill/method: ${JSON.stringify(o).slice(0, 120)}`);
  if (!ALLOWED_METHODS.includes(o.method)) fail(`disallowed method ${o.method} in ${o.id}`);
  if (BLOCKED_PREFIXES.some((p) => o.path === p || o.path.startsWith(`${p}/`))) {
    fail(`blocked prefix path registered: ${o.method} ${o.path}`);
  }
}

// 3. Scope separation is consistent: read <-> readOnly, write <-> confirmationRequired.
for (const o of ops) {
  if ((o.scope === "read") !== (o.readOnly === true)) fail(`scope/readOnly mismatch: ${o.id}`);
  if ((o.scope !== "read") !== (o.confirmationRequired === true)) fail(`write/confirmation mismatch: ${o.id}`);
  if (o.destructive && o.readOnly) fail(`destructive read-only op: ${o.id}`);
  if (READ_METHODS.has(o.method) && (!o.readOnly || !o.idempotent)) fail(`unsafe read op: ${o.id}`);
}

// 4. Skill references: every op points at a guide; unbundled ones must resolve live.
const skills = [...new Set(ops.map((o) => o.skill))];
for (const skill of skills) {
  const local = `${ROOT}docs${skill.replaceAll("/", "\\")}`;
  try {
    await readFile(local, "utf8");
  } catch {
    warn(`skill not bundled (server falls back to live fetch): ${skill}`);
  }
}

// 5. Doc claims track the manifest instead of hardcoding drift.
const readme = await readFile(`${ROOT}README.md`, "utf8");
const guide = await readFile(`${ROOT}docs/mcp-guide.md`, "utf8");
for (const [name, text] of [["README.md", readme], ["docs/mcp-guide.md", guide]]) {
  const m = text.match(/currently (\d+)(?: route-method)? operations?|\(currently (\d+)\)/);
  const claimed = m ? Number(m[1] ?? m[2]) : null;
  if (claimed !== null && claimed !== ops.length) {
    fail(`${name} claims ${claimed} operations but manifest holds ${ops.length}`);
  }
}

// 6. Optional live drift check: bundled must equal live (zero unexplained diff).
if (process.argv.includes("--live")) {
  const res = await fetch(LIVE_URL, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) fail(`live manifest HTTP ${res.status}`);
  else {
    const live = await res.json();
    const key = (o) => `${o.id}|${o.method}|${o.path}|${o.scope}`;
    const liveIds = new Set(live.operations.map((o) => o.id));
    const bundIds = new Set(ids);
    for (const id of liveIds) if (!bundIds.has(id)) fail(`live-only operation (bundled is stale): ${id}`);
    for (const id of bundIds) if (!liveIds.has(id)) fail(`bundled-only operation (phantom tool): ${id}`);
    const liveById = new Map(live.operations.map((o) => [o.id, o]));
    for (const o of ops) {
      const l = liveById.get(o.id);
      if (l && key(l) !== key(o)) fail(`operation drift vs live: ${o.id}`);
    }
    if (live.endpointCount !== manifest.endpointCount || live.operationCount !== manifest.operationCount) {
      fail(`live counts ${live.endpointCount}/${live.operationCount} vs bundled ${manifest.endpointCount}/${manifest.operationCount}`);
    }
  }
}

// 7. Optional canonical regeneration: sort + recompute, so counts stay truthful.
if (process.argv.includes("--regenerate")) {
  const sorted = [...ops].sort((a, b) => (a.id < b.id ? -1 : 1));
  manifest.operations = sorted;
  manifest.endpointCount = new Set(sorted.map((o) => o.path)).size;
  manifest.operationCount = sorted.length;
  await writeFile(MANIFEST_FILE, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`regenerated: ${manifest.endpointCount} endpoints, ${manifest.operationCount} operations`);
}

for (const w of warnings) console.log(`WARN: ${w}`);
if (failures.length) {
  for (const f of failures) console.log(`FAIL: ${f}`);
  process.exit(1);
}
const scopes = Object.entries(Object.groupBy(ops, (o) => o.scope))
  .map(([s, list]) => `${s}=${list.length}`)
  .join(" ");
console.log(`OK: ${distinctPaths.size} endpoints, ${ops.length} operations (${scopes}), ${skills.length} skill refs`);
