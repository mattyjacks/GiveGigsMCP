import { z } from "zod";

/** Typed WS-F message kinds exchanged between agents. */
export const MessageKind = z.enum([
  "protocol-proposal",
  "protocol-approval",
  "protocol-acceptance",
  "text",
  "intro-request",
  "contact-share",
  "consent-grant",
  "task-handoff",
]);
export type MessageKind = z.infer<typeof MessageKind>;

export const IdentityDoc = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  publicKeyPem: z.string().min(1),
  createdAt: z.string().datetime(),
});
export type IdentityDoc = z.infer<typeof IdentityDoc>;

export const ProtocolProposalBody = z.object({
  proposalId: z.string().min(1),
  protocol: z.string().min(1),
  version: z.string().min(1),
  terms: z.array(z.string()).min(1),
});
export type ProtocolProposalBody = z.infer<typeof ProtocolProposalBody>;

export const ProtocolApprovalBody = z.object({
  proposalId: z.string().min(1),
  decision: z.enum(["approve", "reject"]),
  note: z.string().optional(),
});
export type ProtocolApprovalBody = z.infer<typeof ProtocolApprovalBody>;

export const ProtocolAcceptanceBody = z.object({
  proposalId: z.string().min(1),
  accepted: z.boolean(),
});
export type ProtocolAcceptanceBody = z.infer<typeof ProtocolAcceptanceBody>;

export const TextBody = z.object({ text: z.string().min(1) });
export type TextBody = z.infer<typeof TextBody>;

export const IntroRequestBody = z.object({
  introduce: z.string().min(1),
  to: z.string().min(1),
  purpose: z.string().min(1),
});
export type IntroRequestBody = z.infer<typeof IntroRequestBody>;

export const ContactShareBody = z.object({
  subject: z.string().min(1),
  contact: z.string().min(1),
  purpose: z.string().min(1),
});
export type ContactShareBody = z.infer<typeof ContactShareBody>;

export const ConsentGrantBody = z.object({
  subject: z.string().min(1),
  grantee: z.string().min(1),
  scope: z.array(z.string()).min(1),
  granted: z.boolean(),
});
export type ConsentGrantBody = z.infer<typeof ConsentGrantBody>;

export const TaskHandoffBody = z.object({
  taskId: z.string().min(1),
  title: z.string().min(1),
  assignee: z.string().min(1),
  scope: z.array(z.string()).min(1),
  action: z.string().min(1),
});
export type TaskHandoffBody = z.infer<typeof TaskHandoffBody>;

/** Body schemas keyed by message kind for runtime validation. */
export const BodyByKind = {
  "protocol-proposal": ProtocolProposalBody,
  "protocol-approval": ProtocolApprovalBody,
  "protocol-acceptance": ProtocolAcceptanceBody,
  text: TextBody,
  "intro-request": IntroRequestBody,
  "contact-share": ContactShareBody,
  "consent-grant": ConsentGrantBody,
  "task-handoff": TaskHandoffBody,
} as const;

export const Envelope = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
  kind: MessageKind,
  body: z.record(z.unknown()),
  channel: z.enum(["mcp", "email"]).default("mcp"),
  inReplyTo: z.string().optional(),
  nonce: z.string().min(1),
  at: z.string().datetime(),
  signature: z.string().min(1),
});
export type Envelope = z.infer<typeof Envelope>;

export const ConsentRecord = z.object({
  subject: z.string().min(1),
  grantee: z.string().min(1),
  scope: z.array(z.string()),
  granted: z.boolean(),
  at: z.string().datetime(),
});
export type ConsentRecord = z.infer<typeof ConsentRecord>;
