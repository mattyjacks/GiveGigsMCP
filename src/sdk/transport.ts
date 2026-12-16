import { WsfError } from "./errors.js";
import { BodyByKind, ConsentRecord, Envelope, IdentityDoc, type MessageKind } from "./types.js";

/**
 * In-memory WS-F broker: identity directory, message bus, consent store.
 * Stands in for the GiveGigs REST/MCP backend so examples and CI run offline.
 */
export class MockBroker {
  private identities = new Map<string, IdentityDoc>();
  private inboxes = new Map<string, Envelope[]>();
  private seenIds = new Map<string, Envelope>();
  private consents: ConsentRecord[] = [];
  /** When true, the next `email`-channel send fails to simulate an outage. */
  failNextEmail = false;

  publishIdentity(doc: IdentityDoc): void {
    this.identities.set(doc.id, doc);
    if (!this.inboxes.has(doc.id)) this.inboxes.set(doc.id, []);
  }

  directory(id: string): IdentityDoc | undefined {
    return this.identities.get(id);
  }

  /** Idempotent deliver: an identical replay of a seen id returns a duplicate success. */
  deliver(envelope: Envelope): { accepted: boolean; duplicate: boolean } {
    const prior = this.seenIds.get(envelope.id);
    if (prior) {
      if (prior.from === envelope.from && prior.to === envelope.to && prior.signature === envelope.signature) {
        return { accepted: true, duplicate: true };
      }
      throw new WsfError("VALIDATION_ERROR", `Envelope id ${envelope.id} already used with a different payload.`);
    }
    if (!this.identities.has(envelope.to)) {
      throw new WsfError("IDENTITY_UNKNOWN", `Recipient ${envelope.to} has no published identity.`);
    }
    if (envelope.channel === "email" && this.failNextEmail) {
      this.failNextEmail = false;
      throw new WsfError("TRANSPORT_ERROR", "Email channel failed; replay the identical envelope to recover.", {
        retryable: true,
      });
    }
    const parsed = Envelope.safeParse(envelope);
    if (!parsed.success) {
      throw new WsfError("VALIDATION_ERROR", `Invalid envelope: ${parsed.error.message}`);
    }
    const schema = BodyByKind[envelope.kind as MessageKind];
    const bodyCheck = (schema as { safeParse: (v: unknown) => { success: boolean; error?: { message: string } } }).safeParse(
      envelope.body,
    );
    if (!bodyCheck.success) {
      throw new WsfError("VALIDATION_ERROR", `Invalid ${envelope.kind} body: ${bodyCheck.error?.message}`);
    }
    this.seenIds.set(envelope.id, envelope);
    this.inboxes.get(envelope.to)?.push(envelope);
    return { accepted: true, duplicate: false };
  }

  poll(agentId: string): Envelope[] {
    const inbox = this.inboxes.get(agentId);
    if (!inbox) throw new WsfError("IDENTITY_UNKNOWN", `Agent ${agentId} has no published identity.`);
    return inbox.splice(0, inbox.length);
  }

  recordConsent(record: ConsentRecord): void {
    this.consents.push(record);
  }

  findConsent(subject: string, grantee: string, scope: string): ConsentRecord | undefined {
    return this.consents.find((c) => c.subject === subject && c.grantee === grantee && c.scope.includes(scope));
  }
}
