import {
  OUTBOUND_CANCEL_SCRIPT,
  OUTBOUND_CLAIM_SCRIPT,
  OUTBOUND_ENQUEUE_SCRIPT,
  OUTBOUND_EVENT_PREFIX,
  OUTBOUND_EVENT_SCRIPT,
  OUTBOUND_JOB_PREFIX,
  outboundQueueKey,
  providerNodeStorageKey,
  redisCommand
} from "@/lib/provider-registry";

const JOB_TTL_SECONDS = 180;

export type OutboundChatMessage = { role: "system" | "user" | "assistant"; content: string };

export type OutboundJob = {
  requestId: string;
  nodeId: string;
  modelId: string;
  messages: OutboundChatMessage[];
  status: "queued" | "running" | "streaming" | "done" | "error" | "cancelled";
  nextSeq: number;
};

export type OutboundEvent = {
  seq: number;
  type: "delta" | "done" | "error";
  text?: string;
};

function jobKey(requestId: string) {
  return OUTBOUND_JOB_PREFIX + requestId;
}

function eventKey(requestId: string) {
  return OUTBOUND_EVENT_PREFIX + requestId;
}

export async function enqueueOutboundJob(input: {
  nodeId: string;
  requestId: string;
  modelId: string;
  messages: OutboundChatMessage[];
}): Promise<{ ok: true } | { ok: false; reason: "missing" | "revoked" | "duplicate" }> {
  const job: OutboundJob = {
    requestId: input.requestId,
    nodeId: input.nodeId,
    modelId: input.modelId,
    messages: input.messages,
    status: "queued",
    nextSeq: 1
  };
  const saved = await redisCommand<number>([
    "EVAL", OUTBOUND_ENQUEUE_SCRIPT, "3",
    providerNodeStorageKey(input.nodeId),
    jobKey(input.requestId),
    outboundQueueKey(input.nodeId),
    JSON.stringify(job),
    String(JOB_TTL_SECONDS),
    input.requestId
  ]);
  if (Number(saved) === 1) return { ok: true };
  if (Number(saved) === -2) return { ok: false, reason: "revoked" };
  if (Number(saved) === -3) return { ok: false, reason: "duplicate" };
  return { ok: false, reason: "missing" };
}

export async function claimOutboundJob(nodeId: string): Promise<OutboundJob | null> {
  const claimed = await redisCommand<string | false | null>([
    "EVAL", OUTBOUND_CLAIM_SCRIPT, "1",
    outboundQueueKey(nodeId),
    OUTBOUND_JOB_PREFIX,
    nodeId,
    String(Date.now()),
    String(JOB_TTL_SECONDS)
  ]);
  if (!claimed || claimed === "false") return null;
  const job = JSON.parse(claimed) as OutboundJob;
  if (job.nodeId !== nodeId) return null;
  return job;
}

export async function appendOutboundEvent(input: {
  nodeId: string;
  requestId: string;
  event: OutboundEvent;
}): Promise<"ok" | "missing" | "closed" | "sequence"> {
  if (!Number.isInteger(input.event.seq) || input.event.seq < 1) return "sequence";
  const saved = await redisCommand<number>([
    "EVAL", OUTBOUND_EVENT_SCRIPT, "2",
    jobKey(input.requestId),
    eventKey(input.requestId),
    input.nodeId,
    String(input.event.seq),
    JSON.stringify(input.event),
    input.event.type,
    String(JOB_TTL_SECONDS)
  ]);
  if (Number(saved) === 1) return "ok";
  if (Number(saved) === -1) return "missing";
  if (Number(saved) === -3) return "sequence";
  return "closed";
}

export async function readOutboundEvents(requestId: string): Promise<OutboundEvent[]> {
  const rows = await redisCommand<string[]>(["LRANGE", eventKey(requestId), "0", "-1"]);
  return (rows || []).map((row) => JSON.parse(row) as OutboundEvent);
}

export async function cancelOutboundJob(requestId: string): Promise<boolean> {
  const result = await redisCommand<number>([
    "EVAL", OUTBOUND_CANCEL_SCRIPT, "2",
    jobKey(requestId),
    eventKey(requestId),
    String(JOB_TTL_SECONDS)
  ]);
  return Number(result) === 1;
}
