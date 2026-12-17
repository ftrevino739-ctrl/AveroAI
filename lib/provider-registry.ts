import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { memoryRedisCommand } from "@/lib/memory-redis";

const NODE_KEY_PREFIX = "aveiro:provider-node:";
const NODE_INDEX_KEY = "aveiro:provider-nodes";
const HEARTBEAT_PATH = "/api/provider-nodes/heartbeat";
const HEARTBEAT_WINDOW_MS = 60_000;
const OFFLINE_AFTER_MS = 90_000;
const RESERVATION_TTL_SECONDS = 240;
const RESERVE_SLOT_SCRIPT = `local raw = redis.call('GET', KEYS[1])
if not raw then return -1 end
local record = cjson.decode(raw)
if record.revokedAt ~= cjson.null then return -2 end
local now = tonumber(ARGV[2])
if not record.lastHeartbeatAt or now - tonumber(record.lastHeartbeatAt) > 90000 then return -3 end
if record.runtimeStatus ~= 'ready' then return -3 end
local approved = false
for _, value in ipairs(record.allowedModels or {}) do
  if value == ARGV[1] then approved = true break end
end
if not approved then return -3 end
local available = false
for _, value in ipairs(record.availableModels or {}) do
  if value == ARGV[1] then available = true break end
end
if not available then return -3 end
local maximum = tonumber(record.maxConcurrent or 0)
if maximum < 1 then return -3 end
local current = tonumber(redis.call('GET', KEYS[2]) or '0')
if current >= maximum then return 0 end
local next = redis.call('INCR', KEYS[2])
redis.call('EXPIRE', KEYS[2], ARGV[3])
return next`;
const RELEASE_SLOT_SCRIPT = `local current = tonumber(redis.call('GET', KEYS[1]) or '0')
if current <= 1 then return redis.call('DEL', KEYS[1]) end
return redis.call('DECR', KEYS[1])`;
const RATE_LIMIT_SCRIPT = `local count = redis.call('INCR', KEYS[1])
local ttl = redis.call('TTL', KEYS[1])
if count == 1 or ttl < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[2])
  ttl = tonumber(ARGV[2])
end
return { count, ttl }`;
const REVOKE_NODE_SCRIPT = `local raw = redis.call('GET', KEYS[1])
if not raw then return 0 end
local record = cjson.decode(raw)
if record.revokedAt ~= cjson.null then return 1 end
record.revokedAt = tonumber(ARGV[1])
record.availableModels = {}
record.runtimeStatus = 'unavailable'
redis.call('SET', KEYS[1], cjson.encode(record))
return 1`;
const SAVE_HEARTBEAT_SCRIPT = `local raw = redis.call('GET', KEYS[1])
if not raw then return -1 end
local record = cjson.decode(raw)
if record.revokedAt ~= cjson.null then return -2 end
local nonce = redis.call('SET', KEYS[2], '1', 'EX', '120', 'NX')
if not nonce then return -3 end
record.availableModels = cjson.decode(ARGV[1])
record.activeJobs = tonumber(ARGV[2])
record.maxConcurrent = tonumber(ARGV[3])
record.runtime = ARGV[4]
record.runtimeStatus = ARGV[5]
record.executionClass = ARGV[7]
record.lastHeartbeatAt = tonumber(ARGV[6])
redis.call('SET', KEYS[1], cjson.encode(record))
return 1`;
export const OUTBOUND_ENQUEUE_SCRIPT = `-- aveiro:outbound-enqueue
local raw = redis.call('GET', KEYS[1])
if not raw then return -1 end
local record = cjson.decode(raw)
if record.revokedAt ~= cjson.null then return -2 end
if redis.call('EXISTS', KEYS[2]) == 1 then return -3 end
redis.call('SET', KEYS[2], ARGV[1], 'EX', ARGV[2])
redis.call('LPUSH', KEYS[3], ARGV[3])
redis.call('EXPIRE', KEYS[3], ARGV[2])
return 1`;
export const OUTBOUND_CLAIM_SCRIPT = `-- aveiro:outbound-claim
local requestId = redis.call('RPOP', KEYS[1])
if not requestId then return false end
local jobRaw = redis.call('GET', ARGV[1] .. requestId)
if not jobRaw then return false end
local job = cjson.decode(jobRaw)
if job.nodeId ~= ARGV[2] or job.status ~= 'queued' then return false end
job.status = 'running'
job.claimedAt = tonumber(ARGV[3])
job.nextSeq = 1
redis.call('SET', ARGV[1] .. requestId, cjson.encode(job), 'EX', ARGV[4])
return cjson.encode(job)`;
export const OUTBOUND_EVENT_SCRIPT = `-- aveiro:outbound-event
local jobRaw = redis.call('GET', KEYS[1])
if not jobRaw then return -1 end
local job = cjson.decode(jobRaw)
if job.nodeId ~= ARGV[1] then return -2 end
if job.status == 'cancelled' or job.status == 'done' or job.status == 'error' then return -2 end
local seq = tonumber(ARGV[2])
local expected = tonumber(job.nextSeq or 1)
if seq ~= expected then return -3 end
redis.call('RPUSH', KEYS[2], ARGV[3])
redis.call('EXPIRE', KEYS[2], ARGV[5])
job.nextSeq = seq + 1
if ARGV[4] == 'done' or ARGV[4] == 'error' then job.status = ARGV[4] else job.status = 'streaming' end
redis.call('SET', KEYS[1], cjson.encode(job), 'EX', ARGV[5])
return 1`;
export const OUTBOUND_CANCEL_SCRIPT = `-- aveiro:outbound-cancel
local jobRaw = redis.call('GET', KEYS[1])
if not jobRaw then return 0 end
local job = cjson.decode(jobRaw)
if job.status == 'done' or job.status == 'error' then return 0 end
redis.call('DEL', KEYS[1])
redis.call('DEL', KEYS[2])
return 1`;

type RedisReply<T> = { result?: T; error?: string };
type NodeRecord = {
  nodeId: string;
  label: string;
  baseUrl: string;
  allowedModels: string[];
  encryptedSecret: string;
  createdAt: number;
  lastHeartbeatAt: number | null;
  runtime: string | null;
  runtimeStatus: "ready" | "unavailable" | "unknown";
  executionClass?: "live" | "simulated";
  availableModels: string[];
  activeJobs: number;
  maxConcurrent: number;
  revokedAt: number | null;
};

export type ProviderNodeSummary = Omit<NodeRecord, "encryptedSecret"> & {
  status: "online" | "offline" | "revoked";
  ready: boolean;
};

function memoryRedisEnabled(): boolean {
  return process.env.AVEIRO_REDIS_REST_URL?.trim() === "memory://test" && process.env.NODE_ENV === "test";
}

function redisConfiguration() {
  if (memoryRedisEnabled()) return { url: "memory://test", token: "test" };
  const endpoint = process.env.AVEIRO_REDIS_REST_URL?.trim() || "";
  const token = process.env.AVEIRO_REDIS_REST_TOKEN || "";
  if (!endpoint || !token) {
    throw new Error("Provider registry storage is not configured.");
  }
  const url = new URL(endpoint);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error("AVEIRO_REDIS_REST_URL must be an HTTPS origin without a path or embedded credentials.");
  }
  return { url: url.toString().replace(/\/$/, ""), token };
}

export async function checkRegistryConnection(): Promise<boolean> {
  const response = await redisCommand<string>(["PING"]);
  return response === "PONG";
}

export async function consumeChatRateLimit(
  clientIdentifier: string,
  limit = 15,
  windowSeconds = 60
 ): Promise<{ allowed: boolean; remaining: number; retryAfterSeconds: number }> {
  if (!clientIdentifier || clientIdentifier.length > 200 || !Number.isInteger(limit) || limit < 1 ||
      !Number.isInteger(windowSeconds) || windowSeconds < 1) {
    throw new Error("Chat rate-limit input is invalid.");
  }
  const digest = createHmac("sha256", encryptionKey()).update(clientIdentifier, "utf8").digest("hex");
  const result = await redisCommand<number[]>([
    "EVAL", RATE_LIMIT_SCRIPT, "1", `aveiro:chat-rate:${digest}`, String(limit), String(windowSeconds)
  ]);
  const count = Number(result?.[0]);
  const ttl = Number(result?.[1]);
  if (!Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(ttl) || ttl < 0) {
    throw new Error("Chat rate-limit storage returned an invalid result.");
  }
  return { allowed: count <= limit, remaining: Math.max(0, limit - count), retryAfterSeconds: ttl };
}

async function evaluateMemoryScript(command: Array<string | number>): Promise<unknown> {
  const script = String(command[1]);
  const keyCount = Number(command[2]);
  const keys = command.slice(3, 3 + keyCount).map(String);
  const args = command.slice(3 + keyCount).map(String);
  const read = async (key: string) => await memoryRedisCommand(["GET", key]) as string | null;

  if (script === RESERVE_SLOT_SCRIPT) {
    const raw = await read(keys[0]);
    if (!raw) return -1;
    const record = JSON.parse(raw) as NodeRecord;
    if (record.revokedAt != null) return -2;
    const now = Number(args[1]);
    if (!record.lastHeartbeatAt || now - Number(record.lastHeartbeatAt) > 90_000) return -3;
    if (record.runtimeStatus !== "ready") return -3;
    if (!(record.allowedModels || []).includes(args[0])) return -3;
    if (!(record.availableModels || []).includes(args[0])) return -3;
    const maximum = Number(record.maxConcurrent || 0);
    if (maximum < 1) return -3;
    const current = Number(await read(keys[1]) || 0);
    if (current >= maximum) return 0;
    const next = await memoryRedisCommand(["INCR", keys[1]]) as number;
    await memoryRedisCommand(["EXPIRE", keys[1], args[2]]);
    return next;
  }

  if (script === RELEASE_SLOT_SCRIPT) {
    const current = Number(await read(keys[0]) || 0);
    if (current <= 1) return memoryRedisCommand(["DEL", keys[0]]);
    return memoryRedisCommand(["DECR", keys[0]]);
  }

  if (script === RATE_LIMIT_SCRIPT) {
    const count = Number(await memoryRedisCommand(["INCR", keys[0]]));
    let ttl = Number(await memoryRedisCommand(["TTL", keys[0]]));
    if (count === 1 || ttl < 0) {
      await memoryRedisCommand(["EXPIRE", keys[0], args[1]]);
      ttl = Number(args[1]);
    }
    return [count, ttl];
  }

  if (script === REVOKE_NODE_SCRIPT) {
    const raw = await read(keys[0]);
    if (!raw) return 0;
    const record = JSON.parse(raw) as NodeRecord;
    if (record.revokedAt != null) return 1;
    record.revokedAt = Number(args[0]);
    record.availableModels = [];
    record.runtimeStatus = "unavailable";
    await memoryRedisCommand(["SET", keys[0], JSON.stringify(record)]);
    return 1;
  }

  if (script === SAVE_HEARTBEAT_SCRIPT) {
    const raw = await read(keys[0]);
    if (!raw) return -1;
    const record = JSON.parse(raw) as NodeRecord;
    if (record.revokedAt != null) return -2;
    const nonce = await memoryRedisCommand(["SET", keys[1], "1", "EX", "120", "NX"]);
    if (!nonce) return -3;
    record.availableModels = JSON.parse(args[0]) as string[];
    record.activeJobs = Number(args[1]);
    record.maxConcurrent = Number(args[2]);
    record.runtime = args[3];
    record.runtimeStatus = args[4] as NodeRecord["runtimeStatus"];
    record.executionClass = args[6] as NodeRecord["executionClass"];
    record.lastHeartbeatAt = Number(args[5]);
    await memoryRedisCommand(["SET", keys[0], JSON.stringify(record)]);
    return 1;
  }

  if (script === OUTBOUND_ENQUEUE_SCRIPT) {
    const raw = await read(keys[0]);
    if (!raw) return -1;
    const record = JSON.parse(raw) as NodeRecord;
    if (record.revokedAt != null) return -2;
    if (await memoryRedisCommand(["EXISTS", keys[1]])) return -3;
    await memoryRedisCommand(["SET", keys[1], args[0], "EX", args[1]]);
    await memoryRedisCommand(["LPUSH", keys[2], args[2]]);
    await memoryRedisCommand(["EXPIRE", keys[2], args[1]]);
    return 1;
  }

  if (script === OUTBOUND_CLAIM_SCRIPT) {
    const requestId = await memoryRedisCommand(["RPOP", keys[0]]) as string | null;
    if (!requestId) return false;
    const jobKey = args[0] + requestId;
    const jobRaw = await read(jobKey);
    if (!jobRaw) return false;
    const job = JSON.parse(jobRaw) as { nodeId: string; status: string; claimedAt?: number; nextSeq?: number };
    if (job.nodeId !== args[1] || job.status !== "queued") return false;
    job.status = "running";
    job.claimedAt = Number(args[2]);
    job.nextSeq = 1;
    const encoded = JSON.stringify(job);
    await memoryRedisCommand(["SET", jobKey, encoded, "EX", args[3]]);
    return encoded;
  }

  if (script === OUTBOUND_EVENT_SCRIPT) {
    const jobRaw = await read(keys[0]);
    if (!jobRaw) return -1;
    const job = JSON.parse(jobRaw) as { nodeId: string; status: string; nextSeq?: number };
    if (job.nodeId !== args[0]) return -2;
    if (job.status === "cancelled" || job.status === "done" || job.status === "error") return -2;
    const seq = Number(args[1]);
    const expected = Number(job.nextSeq || 1);
    if (seq !== expected) return -3;
    await memoryRedisCommand(["RPUSH", keys[1], args[2]]);
    await memoryRedisCommand(["EXPIRE", keys[1], args[4]]);
    job.nextSeq = seq + 1;
    job.status = args[3] === "done" || args[3] === "error" ? args[3] : "streaming";
    await memoryRedisCommand(["SET", keys[0], JSON.stringify(job), "EX", args[4]]);
    return 1;
  }

  if (script === OUTBOUND_CANCEL_SCRIPT) {
    const jobRaw = await read(keys[0]);
    if (!jobRaw) return 0;
    const job = JSON.parse(jobRaw) as { status: string };
    if (job.status === "done" || job.status === "error") return 0;
    await memoryRedisCommand(["DEL", keys[0]]);
    if (keys[1]) await memoryRedisCommand(["DEL", keys[1]]);
    return 1;
  }

  throw new Error("Unsupported Redis script in the test registry.");
}

export async function redisCommand<T>(command: Array<string | number>): Promise<T> {
  if (memoryRedisEnabled()) {
    if (String(command[0]).toUpperCase() === "EVAL") return await evaluateMemoryScript(command) as T;
    return memoryRedisCommand(command) as Promise<T>;
  }
  const config = redisConfiguration();
  const response = await fetch(config.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.token}`,
      "Content-Type": "application/json",
      Accept: "application/json"
    },
    body: JSON.stringify(command),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8_000)
  });
  if (!response.ok) throw new Error("Provider registry storage request failed.");
  const payload = await response.json() as RedisReply<T>;
  if (payload.error) throw new Error("Provider registry storage command failed.");
  return payload.result as T;
}

function encryptionKey(): Buffer {
  const value = process.env.AVEIRO_NODE_SECRET_ENCRYPTION_KEY || "";
  if (!/^[a-f0-9]{64}$/i.test(value)) {
    throw new Error("AVEIRO_NODE_SECRET_ENCRYPTION_KEY must be a 32-byte hexadecimal key.");
  }
  return Buffer.from(value, "hex");
}

function encryptSecret(secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, encrypted].map((part) => part.toString("base64url")).join(".");
}

function decryptSecret(value: string): string {
  const [ivValue, tagValue, encryptedValue] = value.split(".");
  if (!ivValue || !tagValue || !encryptedValue) throw new Error("Stored node credential is invalid.");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivValue, "base64url"));
  decipher.setAuthTag(Buffer.from(tagValue, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(encryptedValue, "base64url")),
    decipher.final()
  ]).toString("utf8");
}

function validateProviderEndpoint(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("endpointUrl must be a valid URL.");
  }
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  const localHttp = url.protocol === "http:" && process.env.NODE_ENV !== "production" &&
    (hostname === "localhost" || (isIP(hostname) === 4 && hostname.startsWith("127.")));
  if (
    (url.protocol !== "https:" && !localHttp) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    (!localHttp && (!hostname.includes(".") || isIP(hostname) !== 0 ||
      hostname === "localhost" || hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") || hostname.endsWith(".internal")))
  ) {
    throw new Error("endpointUrl must be a public HTTPS origin without credentials, path or query.");
  }
  return url.origin;
}

function approvedModels(): string[] {
  const values = (process.env.AVEIRO_APPROVED_COMMUNITY_MODELS || "")
    .split(",").map((value) => value.trim()).filter(Boolean);
  return [...new Set(values)].filter((value) =>
    /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(value) && value !== "*"
  );
}

function nodeKey(nodeId: string) {
  return NODE_KEY_PREFIX + nodeId;
}

export function providerNodeStorageKey(nodeId: string) {
  return nodeKey(nodeId);
}

export const OUTBOUND_JOB_PREFIX = "aveiro:outbound-job:";
export const OUTBOUND_EVENT_PREFIX = "aveiro:outbound-events:";

export function outboundQueueKey(nodeId: string) {
  return "aveiro:outbound-queue:" + nodeId;
}

export function simulatedRuntimeAllowed(): boolean {
  return process.env.AVEIRO_ALLOW_SIMULATED_RUNTIME === "true" && process.env.NODE_ENV !== "production";
}

async function readNode(nodeId: string): Promise<NodeRecord | null> {
  const raw = await redisCommand<string | null>(["GET", nodeKey(nodeId)]);
  return raw ? JSON.parse(raw) as NodeRecord : null;
}

async function writeNode(record: NodeRecord) {
  await redisCommand<string>(["SET", nodeKey(record.nodeId), JSON.stringify(record)]);
  await redisCommand<number>(["SADD", NODE_INDEX_KEY, record.nodeId]);
}

function toSummary(record: NodeRecord, now = Date.now()): ProviderNodeSummary {
  const status = record.revokedAt
    ? "revoked"
    : record.lastHeartbeatAt !== null && now - record.lastHeartbeatAt <= OFFLINE_AFTER_MS
      ? "online"
      : "offline";
  const { encryptedSecret: _secret, ...safe } = record;
  return {
    ...safe,
    status,
    ready: status === "online" && record.runtimeStatus === "ready" && record.availableModels.length > 0
  };
}

export async function createProviderNode(input: {
  label: string;
  baseUrl: string;
  allowedModels: string[];
  transport?: "https" | "outbound";
}): Promise<{ node: ProviderNodeSummary; secret: string }> {
  const approved = approvedModels();
  if (!approved.length) {
    throw new Error("No community model is approved. Configure AVEIRO_APPROVED_COMMUNITY_MODELS after licensing review.");
  }
  if (!Array.isArray(input.allowedModels) || input.allowedModels.length < 1 || input.allowedModels.length > 8) {
    throw new Error("Choose between 1 and 8 approved model IDs.");
  }
  const allowedModels = [...new Set(input.allowedModels)];
  if (allowedModels.some((id) => !approved.includes(id))) {
    throw new Error("A requested model is not in AVEIRO_APPROVED_COMMUNITY_MODELS.");
  }
  const transport = input.transport === "outbound" || input.baseUrl === "outbound://pull" ? "outbound" : "https";
  const baseUrl = transport === "outbound" ? "outbound://pull" : validateProviderEndpoint(input.baseUrl);
  const nodeId = "avn_" + randomBytes(10).toString("hex");
  const secret = randomBytes(32).toString("hex");
  const record: NodeRecord = {
    nodeId,
    label: input.label.trim().slice(0, 80),
    baseUrl,
    allowedModels,
    encryptedSecret: encryptSecret(secret),
    createdAt: Date.now(),
    lastHeartbeatAt: null,
    runtime: null,
    runtimeStatus: "unknown",
    availableModels: [],
    activeJobs: 0,
    maxConcurrent: 1,
    revokedAt: null
  };
  await writeNode(record);
  return { node: toSummary(record), secret };
}

async function allProviderNodeRecords(): Promise<NodeRecord[]> {
  const ids = await redisCommand<string[]>(["SMEMBERS", NODE_INDEX_KEY]);
  const records = await Promise.all((ids || []).map((id) => readNode(id)));
  return records.filter((record): record is NodeRecord => Boolean(record));
}

export async function listProviderNodes(): Promise<ProviderNodeSummary[]> {
  return (await allProviderNodeRecords())
    .map((record) => toSummary(record))
    .sort((a, b) => b.createdAt - a.createdAt);
}

function schedulable(record: NodeRecord, now: number): boolean {
  if (record.revokedAt) return false;
  if (!record.baseUrl || record.lastHeartbeatAt === null) return false;
  if (now - record.lastHeartbeatAt > OFFLINE_AFTER_MS) return false;
  if (record.runtimeStatus !== "ready") return false;
  if (record.executionClass === "simulated" && !simulatedRuntimeAllowed()) return false;
  return true;
}

export async function getAvailableCommunityModels(): Promise<string[]> {
  const now = Date.now();
  const approved = new Set(approvedModels());
  if (!approved.size) return [];
  const records = await allProviderNodeRecords();
  return [...new Set(records
    .filter((record) => schedulable(record, now))
    .flatMap((record) => record.availableModels)
    .filter((modelId) => approved.has(modelId)))].sort();
}

export type ProviderNodeReservation = {
  nodeId: string;
  label: string;
  baseUrl: string;
  modelId: string;
  secret: string;
  release: () => Promise<void>;
};

export async function reserveProviderNodeForModel(
  modelId: string,
  options: { excludeNodeIds?: string[] } = {}
): Promise<ProviderNodeReservation | null> {
  const now = Date.now();
  const excluded = new Set(options.excludeNodeIds || []);
  const records = (await allProviderNodeRecords())
    .filter((record) =>
      schedulable(record, now) &&
      !excluded.has(record.nodeId) &&
      record.availableModels.includes(modelId)
    )
    .sort((a, b) => a.activeJobs / a.maxConcurrent - b.activeJobs / b.maxConcurrent);

  const approved = new Set(approvedModels());
  if (!approved.has(modelId)) return null;

  for (const record of records) {
    if (!record.allowedModels.includes(modelId)) continue;
    let secret: string;
    try {
      secret = decryptSecret(record.encryptedSecret);
    } catch {
      // Corrupt or undecryptable records must never become schedulable.
      continue;
    }
    const reservationKey = `aveiro:provider-node:reservations:${record.nodeId}`;
    const reserved = await redisCommand<number>([
      "EVAL", RESERVE_SLOT_SCRIPT, "2",
      nodeKey(record.nodeId), reservationKey,
      modelId, String(Date.now()), String(RESERVATION_TTL_SECONDS)
    ]);
    if (Number(reserved) < 1) continue;

    let released = false;
    const release = async () => {
      if (released) return;
      released = true;
      await redisCommand<number>(["EVAL", RELEASE_SLOT_SCRIPT, "1", reservationKey]).catch(() => 0);
    };

    return {
      nodeId: record.nodeId,
      label: record.label,
      baseUrl: record.baseUrl,
      modelId,
      secret,
      release
    };
  }
  return null;
}

export async function revokeProviderNode(nodeId: string): Promise<boolean> {
  const result = await redisCommand<number>([
    "EVAL", REVOKE_NODE_SCRIPT, "1", nodeKey(nodeId), String(Date.now())
  ]);
  return Number(result) === 1;
}

function verifySignature(input: {
  secret: string;
  signature: string;
  timestamp: string;
  nonce: string;
  nodeId: string;
  rawBody: string;
  path: string;
}): boolean {
  if (!/^[a-f0-9]{64}$/i.test(input.signature)) return false;
  const payload = ["POST", input.path, input.timestamp, input.nonce, input.nodeId, input.rawBody].join("\n");
  const expected = createHmac("sha256", input.secret).update(payload, "utf8").digest();
  const received = Buffer.from(input.signature, "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export async function acceptProviderHeartbeat(
  rawBody: string,
  headers: Headers
): Promise<{ ok: true; ready: boolean } | { ok: false; status: number; error: string }> {
  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return { ok: false, status: 400, error: "Heartbeat body must be valid JSON." };
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, status: 400, error: "Heartbeat payload is invalid." };
  }
  const data = payload as Record<string, unknown>;
  const nodeId = typeof data.nodeId === "string" ? data.nodeId : "";
  if (!/^avn_[a-f0-9]{20}$/.test(nodeId)) {
    return { ok: false, status: 400, error: "A valid node ID is required." };
  }
  const record = await readNode(nodeId);
  if (!record) return { ok: false, status: 404, error: "Provider node is not registered." };
  if (record.revokedAt) return { ok: false, status: 410, error: "Provider node credentials have been revoked." };

  const timestamp = headers.get("x-aveiro-timestamp") || "";
  const nonce = headers.get("x-aveiro-nonce") || "";
  const signature = headers.get("x-aveiro-signature") || "";
  const signedNodeId = headers.get("x-aveiro-node-id") || "";
  const time = Number(timestamp);
  if (
    signedNodeId !== nodeId ||
    !/^\d{13}$/.test(timestamp) ||
    !Number.isSafeInteger(time) ||
    Math.abs(Date.now() - time) > HEARTBEAT_WINDOW_MS ||
    !/^[a-zA-Z0-9_-]{16,128}$/.test(nonce)
  ) {
    return { ok: false, status: 401, error: "Invalid or expired heartbeat authentication." };
  }
  if (!verifySignature({
    secret: decryptSecret(record.encryptedSecret),
    signature,
    timestamp,
    nonce,
    nodeId,
    rawBody,
    path: HEARTBEAT_PATH
  })) {
    return { ok: false, status: 401, error: "Invalid heartbeat signature." };
  }

  const currentlyApproved = new Set(approvedModels());
  const models = Array.isArray(data.models) ? data.models as unknown[] : null;
  const activeJobs = data.activeJobs;
  const maxConcurrent = data.maxConcurrent;
  const runtime = data.runtime;
  const runtimeStatus = data.runtimeStatus;
  const executionClass = data.executionClass === undefined ? "live" : data.executionClass;
  if (
    !models || models.length > 8 ||
    models.some((model) => typeof model !== "string" ||
      !record.allowedModels.includes(model) || !currentlyApproved.has(model)) ||
    !Number.isInteger(activeJobs) || (activeJobs as number) < 0 ||
    !Number.isInteger(maxConcurrent) || (maxConcurrent as number) < 1 || (maxConcurrent as number) > 32 ||
    (activeJobs as number) > (maxConcurrent as number) ||
    (runtimeStatus !== "ready" && runtimeStatus !== "unavailable") ||
    runtime !== "openai-compatible-http" ||
    (executionClass !== "live" && executionClass !== "simulated")
  ) {
    return { ok: false, status: 400, error: "Heartbeat capabilities do not match the registered node policy." };
  }
  if (executionClass === "simulated" && !simulatedRuntimeAllowed()) {
    return { ok: false, status: 403, error: "Simulated runtimes cannot join the public catalogue." };
  }

  const availableModels = [...new Set(models as string[])];
  const heartbeatAt = Date.now();
  const saved = await redisCommand<number>([
    "EVAL", SAVE_HEARTBEAT_SCRIPT, "2",
    nodeKey(nodeId),
    `aveiro:provider-node:nonce:${nodeId}:${nonce}`,
    JSON.stringify(availableModels),
    String(activeJobs),
    String(maxConcurrent),
    "openai-compatible-http",
    String(runtimeStatus),
    String(heartbeatAt),
    String(executionClass)
  ]);
  if (Number(saved) === -1) return { ok: false, status: 404, error: "Provider node is not registered." };
  if (Number(saved) === -2) return { ok: false, status: 410, error: "Provider node credentials have been revoked." };
  if (Number(saved) === -3) return { ok: false, status: 401, error: "Heartbeat nonce was already used." };
  if (Number(saved) !== 1) throw new Error("Provider heartbeat could not be committed.");

  return {
    ok: true,
    ready: runtimeStatus === "ready" && availableModels.length > 0
  };
}

export async function authorizeNodePost(
  path: string,
  rawBody: string,
  headers: Headers
): Promise<{ ok: true; nodeId: string } | { ok: false; status: number; error: string }> {
  let payload: unknown;
  try {
    payload = rawBody ? JSON.parse(rawBody) : {};
  } catch {
    return { ok: false, status: 400, error: "Request body must be valid JSON." };
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { ok: false, status: 400, error: "Request payload is invalid." };
  }
  const nodeId = headers.get("x-aveiro-node-id") || "";
  if (!/^avn_[a-f0-9]{20}$/.test(nodeId)) {
    return { ok: false, status: 400, error: "A valid node ID is required." };
  }
  const bodyNodeId = (payload as { nodeId?: unknown }).nodeId;
  if (bodyNodeId !== nodeId) {
    return { ok: false, status: 401, error: "The signed node ID does not match the payload." };
  }
  const record = await readNode(nodeId);
  if (!record) return { ok: false, status: 404, error: "Provider node is not registered." };
  if (record.revokedAt) return { ok: false, status: 410, error: "Provider node credentials have been revoked." };
  const timestamp = headers.get("x-aveiro-timestamp") || "";
  const nonce = headers.get("x-aveiro-nonce") || "";
  const signature = headers.get("x-aveiro-signature") || "";
  const time = Number(timestamp);
  if (
    !/^\d{13}$/.test(timestamp) ||
    !Number.isSafeInteger(time) ||
    Math.abs(Date.now() - time) > HEARTBEAT_WINDOW_MS ||
    !/^[a-zA-Z0-9_-]{16,128}$/.test(nonce)
  ) {
    return { ok: false, status: 401, error: "Invalid or expired node authentication." };
  }
  if (!verifySignature({
    secret: decryptSecret(record.encryptedSecret),
    signature,
    timestamp,
    nonce,
    nodeId,
    rawBody,
    path
  })) {
    return { ok: false, status: 401, error: "Invalid node signature." };
  }
  const nonceSaved = await redisCommand<string | null>([
    "SET", `aveiro:provider-node:nonce:${nodeId}:${nonce}`, "1", "EX", "120", "NX"
  ]);
  if (!nonceSaved) return { ok: false, status: 401, error: "Node nonce was already used." };
  return { ok: true, nodeId };
}
