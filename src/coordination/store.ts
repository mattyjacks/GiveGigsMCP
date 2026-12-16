import { randomUUID } from "node:crypto";
import { sign } from "node:crypto";
import { createPrivateKey } from "node:crypto";
import {
  assertEnvelopeShape,
  escapedBodyPreview,
  isExpired,
  ReplayGuard,
  signEnvelope,
  verifyEnvelopeSignature,
  type CoordinationEnvelope,
  type SignedCoordinationEnvelope,
} from "./envelope.js";
import { lookupProtocol, validateBody } from "./registry.js";

export interface DeliveryReceipt {
  message_id: string;
  recipient: string;
  received_at: string;
  signature: string;
  signer_public_key: string;
}

export interface ThreadMessage {
  envelope: SignedCoordinationEnvelope;
  rendered_preview_escaped: string;
}

function receiptPayload(messageId: string, recipient: string, receivedAt: string): Buffer {
  return Buffer.from(`${messageId}\u0000${recipient}\u0000${receivedAt}`, "utf8");
}

/**
 * In-memory store-and-forward inbox with signed envelopes and signed receipts.
 * Bodies stay untrusted DATA: previews served to renderers are HTML-escaped.
 */
export class CoordinationStore {
  private inbox = new Map<string, SignedCoordinationEnvelope[]>();
  private byId = new Map<string, SignedCoordinationEnvelope>();
  private receipts = new Map<string, DeliveryReceipt>();
  private guard = new ReplayGuard();

  constructor(private readonly receiptPrivateKeyPem?: string, private readonly receiptPublicKeyPem?: string) {}

  /** Verify, validate against the protocol registry, replay-check, and queue for the recipient. */
  deliver(env: SignedCoordinationEnvelope): DeliveryReceipt {
    assertEnvelopeShape(env);
    if (!verifyEnvelopeSignature(env)) throw new Error(`Invalid signature on message ${env.message_id}.`);
    if (isExpired(env)) throw new Error(`Message ${env.message_id} is expired.`);
    lookupProtocol(env.protocol_id, env.protocol_version);
    validateBody(env.protocol_id, env.protocol_version, env.body);
    this.guard.checkAndRecord(env);
    this.byId.set(env.message_id, env);
    const queue = this.inbox.get(env.to) ?? [];
    queue.push(env);
    this.inbox.set(env.to, queue);
    const receipt = this.signReceipt(env.message_id, env.to);
    this.receipts.set(env.message_id, receipt);
    return receipt;
  }

  list(recipient: string): ThreadMessage[] {
    return (this.inbox.get(recipient) ?? []).map((envelope) => ({
      envelope,
      rendered_preview_escaped: escapedBodyPreview(envelope.body),
    }));
  }

  get(messageId: string): ThreadMessage {
    const envelope = this.byId.get(messageId);
    if (!envelope) throw new Error(`Unknown message ${messageId}.`);
    return { envelope, rendered_preview_escaped: escapedBodyPreview(envelope.body) };
  }

  receiptFor(messageId: string): DeliveryReceipt {
    const receipt = this.receipts.get(messageId);
    if (!receipt) throw new Error(`No receipt for message ${messageId}.`);
    return receipt;
  }

  /** Build a reply that preserves thread_id and sets reply_to; caller signs it before delivering. */
  buildReply(
    originalId: string,
    replier: string,
    body: unknown,
    opts?: { protocolId?: string; protocolVersion?: string; scope?: string; ttlMs?: number },
  ): CoordinationEnvelope {
    const original = this.byId.get(originalId);
    if (!original) throw new Error(`Unknown message ${originalId}.`);
    const now = new Date();
    return {
      message_id: randomUUID(),
      protocol_id: opts?.protocolId ?? original.protocol_id,
      protocol_version: opts?.protocolVersion ?? original.protocol_version,
      from: replier,
      to: original.from,
      principal: { id: replier },
      issued_at: now.toISOString(),
      expires_at: new Date(now.getTime() + (opts?.ttlMs ?? 24 * 3600_000)).toISOString(),
      nonce: randomUUID().replace(/-/g, ""),
      thread_id: original.thread_id ?? original.message_id,
      reply_to: original.message_id,
      scope: opts?.scope ?? original.scope,
      body,
    };
  }

  /** All messages in a thread (by thread_id or root message_id), in delivery order. */
  thread(threadId: string): ThreadMessage[] {
    const out: ThreadMessage[] = [];
    for (const env of this.byId.values()) {
      if (env.thread_id === threadId || env.message_id === threadId) {
        out.push({ envelope: env, rendered_preview_escaped: escapedBodyPreview(env.body) });
      }
    }
    return out;
  }

  private signReceipt(messageId: string, recipient: string): DeliveryReceipt {
    const receivedAt = new Date().toISOString();
    if (!this.receiptPrivateKeyPem) {
      return { message_id: messageId, recipient, received_at: receivedAt, signature: "unsigned", signer_public_key: "" };
    }
    const key = createPrivateKey(this.receiptPrivateKeyPem);
    const signature = sign(null, receiptPayload(messageId, recipient, receivedAt), key).toString("base64");
    return { message_id: messageId, recipient, received_at: receivedAt, signature, signer_public_key: this.receiptPublicKeyPem ?? "" };
  }
}

export function signNewEnvelope(
  payload: Omit<CoordinationEnvelope, "message_id" | "nonce" | "issued_at" | "expires_at"> & {
    message_id?: string;
    nonce?: string;
    ttlMs?: number;
  },
  privateKeyPem: string,
): SignedCoordinationEnvelope {
  const now = new Date();
  const env: CoordinationEnvelope = {
    message_id: payload.message_id ?? randomUUID(),
    protocol_id: payload.protocol_id,
    protocol_version: payload.protocol_version,
    from: payload.from,
    to: payload.to,
    principal: payload.principal,
    issued_at: now.toISOString(),
    expires_at: new Date(now.getTime() + (payload.ttlMs ?? 24 * 3600_000)).toISOString(),
    nonce: payload.nonce ?? randomUUID().replace(/-/g, ""),
    thread_id: payload.thread_id,
    reply_to: payload.reply_to,
    scope: payload.scope,
    body: payload.body,
    attachments: payload.attachments,
  };
  return signEnvelope(env, privateKeyPem);
}
