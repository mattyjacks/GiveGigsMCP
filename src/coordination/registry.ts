import { z } from "zod";

export type ProtocolLevel = "public" | "internal" | "restricted";
export type ConsentRequirement = "none" | "opt-in" | "explicit-required";
export type ApprovalPolicy = "auto" | "human-review";

export interface ProtocolDefinition {
  id: string;
  version: string;
  purpose: string;
  schema: z.ZodTypeAny;
  level: ProtocolLevel;
  consent: ConsentRequirement;
  approval: ApprovalPolicy;
  default: unknown;
  example: unknown;
}

const introSchema = z.object({
  agent: z.string().min(1).max(200),
  displayName: z.string().min(1).max(200),
  capabilities: z.array(z.string().min(1)).max(50),
  contact: z.string().min(1).max(300),
});

const protocolProposalSchema = z.object({
  title: z.string().min(1).max(300),
  case: z.string().min(1).max(200),
  summary: z.string().min(1).max(5000),
  terms: z.array(z.string().min(1).max(1000)).max(50),
  requester: z.string().min(1).max(200),
  responder: z.string().min(1).max(200),
});

const taskHandoffSchema = z.object({
  taskId: z.string().min(1).max(200),
  title: z.string().min(1).max(300),
  instructions: z.string().min(1).max(10_000),
  deadline: z.string().min(1).max(100),
  priority: z.enum(["low", "normal", "high", "urgent"]),
});

const meetingSchema = z.object({
  topic: z.string().min(1).max(300),
  proposedTimes: z.array(z.string().min(1).max(100)).min(1).max(10),
  location: z.string().min(1).max(500),
  agenda: z.array(z.string().min(1).max(1000)).max(30).optional(),
});

const contactShareSchema = z.object({
  contactId: z.string().min(1).max(200),
  fields: z.array(z.string().min(1).max(100)).min(1).max(30),
  consentToken: z.string().min(8).max(500),
  purpose: z.string().min(1).max(1000),
});

const statusSchema = z.object({
  state: z.enum(["received", "accepted", "in-progress", "done", "rejected"]),
  detail: z.string().min(1).max(2000),
  ref: z.string().min(1).max(200).optional(),
});

function define(def: ProtocolDefinition): ProtocolDefinition {
  def.schema.parse(def.example);
  return def;
}

export const PROTOCOL_REGISTRY: ProtocolDefinition[] = [
  define({
    id: "coordination.intro",
    version: "v1",
    purpose: "Introduce an agent to another agent: identity, capabilities, and contact channel.",
    schema: introSchema,
    level: "public",
    consent: "none",
    approval: "auto",
    default: { agent: "", displayName: "", capabilities: [], contact: "" },
    example: {
      agent: "valley-agent",
      displayName: "Valley",
      capabilities: ["protocol-negotiation", "task-handoff"],
      contact: "coordination:valley-agent",
    },
  }),
  define({
    id: "protocol-proposal",
    version: "v1",
    purpose: "Propose a coordination protocol between two parties (Valley-Juno case): terms either side can accept or counter.",
    schema: protocolProposalSchema,
    level: "public",
    consent: "none",
    approval: "human-review",
    default: { title: "", case: "", summary: "", terms: [], requester: "", responder: "" },
    example: {
      title: "Valley-Juno coordination protocol",
      case: "Valley-Juno",
      summary: "Valley proposes shared task-handoff and status-report terms to Juno for joint work.",
      terms: ["All handoffs carry signed envelopes", "Status updates at least daily", "Either side may counter terms"],
      requester: "valley-agent",
      responder: "juno-agent",
    },
  }),
  define({
    id: "task-handoff",
    version: "v1",
    purpose: "Hand off a unit of work with instructions, deadline, and priority.",
    schema: taskHandoffSchema,
    level: "internal",
    consent: "none",
    approval: "human-review",
    default: { taskId: "", title: "", instructions: "", deadline: "", priority: "normal" as const },
    example: {
      taskId: "task-001",
      title: "Draft joint status report",
      instructions: "Draft the weekly status report and return it for review.",
      deadline: "2026-12-20T17:00:00Z",
      priority: "normal" as const,
    },
  }),
  define({
    id: "meeting",
    version: "v1",
    purpose: "Propose a meeting with topic, candidate times, and location.",
    schema: meetingSchema,
    level: "public",
    consent: "none",
    approval: "human-review",
    default: { topic: "", proposedTimes: [], location: "" },
    example: {
      topic: "Valley-Juno protocol review",
      proposedTimes: ["2026-12-18T10:00:00Z", "2026-12-18T15:00:00Z"],
      location: "coordination channel valley-juno",
      agenda: ["Review proposed terms", "Agree on status cadence"],
    },
  }),
  define({
    id: "contact-share",
    version: "v1",
    purpose: "Share contact details with a third party. Consent-gated: requires a valid consent token and human approval.",
    schema: contactShareSchema,
    level: "restricted",
    consent: "explicit-required",
    approval: "human-review",
    default: { contactId: "", fields: [], consentToken: "", purpose: "" },
    example: {
      contactId: "contact-42",
      fields: ["email"],
      consentToken: "consent-token-abc123",
      purpose: "Introduce Juno to the task owner for scheduling.",
    },
  }),
  define({
    id: "status",
    version: "v1",
    purpose: "Report lifecycle status for a message or thread (received, accepted, in-progress, done, rejected).",
    schema: statusSchema,
    level: "public",
    consent: "none",
    approval: "auto",
    default: { state: "received" as const, detail: "" },
    example: { state: "accepted" as const, detail: "Juno accepted the proposed terms.", ref: "thread-valley-juno-1" },
  }),
];

const registryKey = (id: string, version: string): string => `${id}@${version}`;

function buildIndex(): Map<string, ProtocolDefinition> {
  const map = new Map<string, ProtocolDefinition>();
  for (const def of PROTOCOL_REGISTRY) map.set(registryKey(def.id, def.version), def);
  return map;
}

export const protocolIndex: Map<string, ProtocolDefinition> = buildIndex();

export function lookupProtocol(id: string, version: string): ProtocolDefinition {
  const def = protocolIndex.get(registryKey(id, version));
  if (!def) throw new Error(`Unknown protocol ${id}@${version}.`);
  return def;
}

export function validateBody(id: string, version: string, body: unknown): unknown {
  const def = lookupProtocol(id, version);
  const parsed = def.schema.safeParse(body);
  if (!parsed.success) {
    throw new Error(`Body failed ${id}@${version} validation: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  if (def.consent === "explicit-required") {
    const token = (parsed.data as { consentToken?: unknown }).consentToken;
    if (typeof token !== "string" || token.length < 8) {
      throw new Error(`${id}@${version} requires a valid consent token; message is consent-gated.`);
    }
  }
  return parsed.data;
}

export function registrySummary(): Array<{
  id: string;
  version: string;
  purpose: string;
  level: ProtocolLevel;
  consent: ConsentRequirement;
  approval: ApprovalPolicy;
  default: unknown;
  example: unknown;
}> {
  return PROTOCOL_REGISTRY.map(({ id, version, purpose, level, consent, approval, default: d, example }) => ({
    id,
    version,
    purpose,
    level,
    consent,
    approval,
    default: d,
    example,
  }));
}
