import type { AgentIdentityRecord } from "./types.js";
import { assertNoPrivateMaterial } from "./types.js";

export const WELL_KNOWN_PATH = "/.well-known/givegigs-agent.json";
export const WELL_KNOWN_TTL_MS = 60_000;

export interface WellKnownDocument {
  version: "givegigs-agent/v1";
  fetchedAt?: string;
  agent: AgentIdentityRecord;
}

/** Build the .well-known/givegigs-agent.json document for a record. */
export function buildWellKnownDocument(record: AgentIdentityRecord, now: number = Date.now()): WellKnownDocument {
  assertNoPrivateMaterial(record, "well-known record");
  return { version: "givegigs-agent/v1", fetchedAt: new Date(now).toISOString(), agent: structuredClone(record) };
}

/** Parse and validate a fetched .well-known document. */
export function parseWellKnownDocument(value: unknown): WellKnownDocument {
  if (!value || typeof value !== "object") throw new Error("Well-known document must be a JSON object.");
  const doc = value as Partial<WellKnownDocument>;
  if (doc.version !== "givegigs-agent/v1") throw new Error("Unsupported well-known version; expected givegigs-agent/v1.");
  const agent = doc.agent;
  if (!agent || typeof agent !== "object") throw new Error("Well-known document is missing its agent record.");
  assertNoPrivateMaterial(agent, "well-known agent record");
  if (!agent.agent_id || !agent.principal_id || !Array.isArray(agent.publicKeys)) {
    throw new Error("Well-known agent record is missing agent_id, principal_id, or publicKeys.");
  }
  if (typeof agent.profileUrl !== "string" || !/^https:\/\//.test(agent.profileUrl)) {
    throw new Error("Well-known agent record needs an https:// profileUrl.");
  }
  return { version: "givegigs-agent/v1", ...(doc.fetchedAt ? { fetchedAt: doc.fetchedAt } : {}), agent: structuredClone(agent) };
}

export function wellKnownUrl(profileOrigin: string): string {
  const origin = profileOrigin.replace(/\/+$/, "");
  if (!/^https:\/\//.test(origin)) throw new Error("profileOrigin must be an https:// origin.");
  return `${origin}${WELL_KNOWN_PATH}`;
}
