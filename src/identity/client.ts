import type { AgentIdentityRecord, VerificationResult } from "./types.js";
import { IdentityRegistry } from "./store.js";
import { parseWellKnownDocument, WELL_KNOWN_TTL_MS, wellKnownUrl } from "./wellknown.js";

export type FetchFn = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface DiscoveryResult {
  agent: AgentIdentityRecord;
  source: "cache" | "well-known";
  fetchedAt: number;
}

/**
 * Client SDK helpers for agent identity discovery and verification.
 * Cache TTL keeps repeated lookups cheap; verification itself is never cached.
 */
export class IdentityClient {
  private cache = new Map<string, { value: AgentIdentityRecord; expiresAt: number }>();
  constructor(
    private fetchFn: FetchFn,
    private cacheTtlMs: number = WELL_KNOWN_TTL_MS,
    private registry: IdentityRegistry = new IdentityRegistry(),
  ) {}

  /** Discover an identity via its origin's .well-known/givegigs-agent.json document. */
  async discover(profileOrigin: string, now: number = Date.now()): Promise<DiscoveryResult> {
    const url = wellKnownUrl(profileOrigin);
    const cached = this.cache.get(url);
    if (cached && cached.expiresAt > now) return { agent: structuredClone(cached.value), source: "cache", fetchedAt: now };
    const response = await this.fetchFn(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`Well-known discovery returned HTTP ${response.status} for ${url}.`);
    const doc = parseWellKnownDocument(await response.json());
    this.registry.importRecord(doc.agent);
    this.cache.set(url, { value: structuredClone(doc.agent), expiresAt: now + this.cacheTtlMs });
    return { agent: structuredClone(doc.agent), source: "well-known", fetchedAt: now };
  }

  /** Verify a challenge signature against the discovered record. */
  verify(agent_id: string, challenge: string, signatureB64: string, options: { keyId?: string; principalConfirmed?: boolean; now?: number } = {}): VerificationResult {
    return this.registry.verify(agent_id, challenge, signatureB64, options);
  }

  clearCache(): void {
    this.cache.clear();
  }
}
