import { generateKeyPairSync, sign, verify } from "node:crypto";

/** Deterministic JSON canonicalization (sorted keys) for stable signatures. */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  const entries = Object.keys(value as Record<string, unknown>)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalize((value as Record<string, unknown>)[key])}`);
  return `{${entries.join(",")}}`;
}

export interface IdentityKeys {
  publicKeyPem: string;
  privateKeyPem: string;
}

export function generateIdentityKeys(): IdentityKeys {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
}

export function signPayload(canonical: string, privateKeyPem: string): string {
  return sign(null, Buffer.from(canonical, "utf8"), privateKeyPem).toString("base64");
}

export function verifyPayload(canonical: string, signatureB64: string, publicKeyPem: string): boolean {
  try {
    return verify(null, Buffer.from(canonical, "utf8"), publicKeyPem, Buffer.from(signatureB64, "base64"));
  } catch {
    return false;
  }
}
