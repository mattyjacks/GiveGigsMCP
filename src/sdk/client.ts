import { randomUUID } from "node:crypto";
import { canonicalize, generateIdentityKeys, signPayload, verifyPayload } from "./crypto.js";
import { WsfError } from "./errors.js";
import { MockBroker } from "./transport.js";
import {
  BodyByKind,
  ConsentRecord,
  Envelope,
  IdentityDoc,
  type MessageKind,
  type ProtocolAcceptanceBody,
  type ProtocolApprovalBody,
  type ProtocolProposalBody,
} from "./types.js";

export interface SendOptions {
  channel?: "mcp" | "email";
  messageId?: string;
  inReplyTo?: string;
}

export interface SendResult {
  accepted: boolean;
  duplicate: boolean;
  envelope: Envelope;
}

/** WS-F client: identity, signing, messaging, consent, and inbox polling. */
export class WsfClient {
  private constructor(
    readonly agentId: string,
    readonly name: string,
    private readonly privateKeyPem: string,
    readonly publicKeyPem: string,
    private readonly broker: MockBroker,
  ) {}

  static create(name: string, broker: MockBroker, agentId?: string): WsfClient {
    const keys = generateIdentityKeys();
    const id = agentId ?? `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${randomUUID().slice(0, 8)}`;
    return new WsfClient(id, name, keys.privateKeyPem, keys.publicKeyPem, broker);
  }

  /** Create this agent's identity document (unsigned until published). */
  identity(): IdentityDoc {
    return {
      id: this.agentId,
      name: this.name,
      publicKeyPem: this.publicKeyPem,
      createdAt: new Date().toISOString(),
    };
  }

  /** Publish this agent's identity to the broker directory. */
  publishIdentity(): IdentityDoc {
    const doc = this.identity();
    this.broker.publishIdentity(doc);
    return doc;
  }

  /** Sign an arbitrary payload with this agent's private key. */
  sign(value: unknown): { canonical: string; signature: string } {
    const canonical = canonicalize(value);
    return { canonical, signature: signPayload(canonical, this.privateKeyPem) };
  }

  /** Verify a payload against a published identity's public key. */
  verify(doc: IdentityDoc, canonical: string, signature: string): boolean {
    return verifyPayload(canonical, signature, doc.publicKeyPem);
  }

  /** Send a typed, signed message. Replays with the same messageId are idempotent. */
  send(to: string, kind: MessageKind, body: Record<string, unknown>, options: SendOptions = {}): SendResult {
    const schema = BodyByKind[kind];
    const checked = (schema as { safeParse: (v: unknown) => { success: boolean; data?: unknown; error?: { message: string } } }).safeParse(body);
    if (!checked.success) {
      throw new WsfError("VALIDATION_ERROR", `Invalid ${kind} body: ${checked.error?.message}`);
    }
    const unsigned = { to, kind, body: checked.data as Record<string, unknown>, nonce: randomUUID() };
    const { signature } = this.sign({ from: this.agentId, ...unsigned });
    const envelope: Envelope = {
      id: options.messageId ?? randomUUID(),
      from: this.agentId,
      channel: options.channel ?? "mcp",
      at: new Date().toISOString(),
      inReplyTo: options.inReplyTo,
      signature,
      ...unsigned,
    };
    const parsed = Envelope.parse(envelope);
    const { accepted, duplicate } = this.broker.deliver(parsed);
    return { accepted, duplicate, envelope: parsed };
  }

  /** Respond to a received envelope, threading inReplyTo automatically. */
  respond(received: Envelope, kind: MessageKind, body: Record<string, unknown>): SendResult {
    return this.send(received.from, kind, body, { inReplyTo: received.id, channel: received.channel });
  }

  /** Drain this agent's inbox. */
  pollInbox(): Envelope[] {
    return this.broker.poll(this.agentId);
  }

  /** Verify a received envelope's signature against the sender's published identity. */
  verifyEnvelope(envelope: Envelope): boolean {
    const sender = this.broker.directory(envelope.from);
    if (!sender) throw new WsfError("IDENTITY_UNKNOWN", `Sender ${envelope.from} has no published identity.`);
    const { signature, ...rest } = envelope;
    void signature;
    const unsigned = { from: envelope.from, to: envelope.to, kind: envelope.kind, body: envelope.body, nonce: envelope.nonce };
    return verifyPayload(canonicalize(unsigned), envelope.signature, sender.publicKeyPem);
  }

  /** Record a consent grant (or denial) for a subject delegating to a grantee. */
  recordConsent(subject: string, grantee: string, scope: string[], granted: boolean): ConsentRecord {
    const record: ConsentRecord = { subject, grantee, scope, granted, at: new Date().toISOString() };
    this.broker.recordConsent(record);
    return record;
  }

  /** Check that `grantee` holds a granted consent from `subject` for `scope`. */
  checkConsent(subject: string, grantee: string, scope: string): void {
    const record = this.broker.findConsent(subject, grantee, scope);
    if (!record || !record.granted) {
      throw new WsfError("CONSENT_DENIED", `${grantee} lacks ${subject}'s consent for scope "${scope}".`);
    }
  }

  // -- Typed protocol helpers -------------------------------------------------

  proposeProtocol(to: string, proposal: ProtocolProposalBody, options?: SendOptions): SendResult {
    return this.send(to, "protocol-proposal", proposal as unknown as Record<string, unknown>, options);
  }

  approveProposal(to: string, approval: ProtocolApprovalBody, inReplyTo?: string): SendResult {
    return this.send(to, "protocol-approval", approval as unknown as Record<string, unknown>, { inReplyTo });
  }

  acceptProposal(to: string, acceptance: ProtocolAcceptanceBody, inReplyTo?: string): SendResult {
    return this.send(to, "protocol-acceptance", acceptance as unknown as Record<string, unknown>, { inReplyTo });
  }
}
