import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import test from "node:test";
import { resetMemoryRedis } from "./memory-redis";
import { acceptNodeJobEvent, openCommunityInference } from "./community-dispatch";
import { claimOutboundJob, enqueueOutboundJob, readOutboundEvents } from "./outbound-jobs";
import {
  acceptProviderHeartbeat,
  createProviderNode,
  getAvailableCommunityModels,
  reserveProviderNodeForModel,
  revokeProviderNode
} from "./provider-registry";

process.env.AVEIRO_REDIS_REST_URL = "memory://test";
process.env.AVEIRO_REDIS_REST_TOKEN = "test-token";
process.env.AVEIRO_NODE_SECRET_ENCRYPTION_KEY = "ab".repeat(32);
process.env.AVEIRO_APPROVED_COMMUNITY_MODELS = "qwen2.5-0.5b-instruct-q4_k_m";
delete process.env.AVEIRO_ALLOW_SIMULATED_RUNTIME;

function sign(secret: string, path: string, body: string, nodeId: string) {
  const timestamp = String(Date.now());
  const nonce = randomBytes(18).toString("hex");
  const payload = ["POST", path, timestamp, nonce, nodeId, body].join("\n");
  const signature = createHmac("sha256", secret).update(payload).digest("hex");
  return new Headers({
    "x-aveiro-timestamp": timestamp,
    "x-aveiro-nonce": nonce,
    "x-aveiro-signature": signature,
    "x-aveiro-node-id": nodeId
  });
}

async function readyNode(label: string, executionClass: "live" | "simulated" = "live") {
  const created = await createProviderNode({
    label,
    baseUrl: "outbound://pull",
    allowedModels: ["qwen2.5-0.5b-instruct-q4_k_m"],
    transport: "outbound"
  });
  const body = JSON.stringify({
    nodeId: created.node.nodeId,
    models: ["qwen2.5-0.5b-instruct-q4_k_m"],
    activeJobs: 0,
    maxConcurrent: 1,
    runtime: "openai-compatible-http",
    runtimeStatus: "ready",
    executionClass
  });
  const accepted = await acceptProviderHeartbeat(
    body,
    sign(created.secret, "/api/provider-nodes/heartbeat", body, created.node.nodeId)
  );
  return { created, accepted };
}

test("outbound node can be claimed and streams only to its own job", async () => {
  resetMemoryRedis();
  const { created, accepted } = await readyNode("worker-a");
  assert.equal(accepted.ok, true);
  const visible = await getAvailableCommunityModels();
  assert.deepEqual(visible, ["qwen2.5-0.5b-instruct-q4_k_m"]);

  const reservation = await reserveProviderNodeForModel("qwen2.5-0.5b-instruct-q4_k_m");
  assert.ok(reservation);
  assert.equal(reservation.baseUrl, "outbound://pull");
  const queued = await enqueueOutboundJob({
    nodeId: reservation.nodeId,
    requestId: "req-outbound-1",
    modelId: "qwen2.5-0.5b-instruct-q4_k_m",
    messages: [{ role: "user", content: "hola" }]
  });
  assert.equal(queued.ok, true);
  const job = await claimOutboundJob(created.node.nodeId);
  assert.equal(job?.requestId, "req-outbound-1");
  assert.equal(job?.messages[0]?.content, "hola");
  assert.equal(await claimOutboundJob(created.node.nodeId), null);

  assert.equal(await acceptNodeJobEvent({
    nodeId: created.node.nodeId,
    requestId: "req-outbound-1",
    seq: 1,
    type: "delta",
    text: "respuesta"
  }), "ok");
  assert.equal(await acceptNodeJobEvent({
    nodeId: "avn_" + "0".repeat(20),
    requestId: "req-outbound-1",
    seq: 2,
    type: "delta",
    text: "no"
  }), "closed");
  assert.equal(await acceptNodeJobEvent({
    nodeId: created.node.nodeId,
    requestId: "req-outbound-1",
    seq: 2,
    type: "done"
  }), "ok");
  const events = await readOutboundEvents("req-outbound-1");
  assert.deepEqual(events.map((event) => event.type), ["delta", "done"]);
  await reservation.release();
});

test("simulated runtimes stay out of the public catalogue unless a non-production test flag is set", async () => {
  resetMemoryRedis();
  const blocked = await readyNode("sim", "simulated");
  assert.equal(blocked.accepted.ok, false);
  if (!blocked.accepted.ok) assert.equal(blocked.accepted.status, 403);
  assert.deepEqual(await getAvailableCommunityModels(), []);

  process.env.AVEIRO_ALLOW_SIMULATED_RUNTIME = "true";
  const allowed = await readyNode("sim-ok", "simulated");
  assert.equal(allowed.accepted.ok, true);
  assert.deepEqual(await getAvailableCommunityModels(), ["qwen2.5-0.5b-instruct-q4_k_m"]);
  delete process.env.AVEIRO_ALLOW_SIMULATED_RUNTIME;
  assert.deepEqual(await getAvailableCommunityModels(), []);
});

test("scheduler skips a failed node and keeps the same model", async () => {
  resetMemoryRedis();
  const first = await readyNode("one");
  const second = await readyNode("two");
  assert.equal(first.accepted.ok && second.accepted.ok, true);
  const initial = await reserveProviderNodeForModel("qwen2.5-0.5b-instruct-q4_k_m");
  assert.ok(initial);
  await initial.release();
  const next = await reserveProviderNodeForModel("qwen2.5-0.5b-instruct-q4_k_m", {
    excludeNodeIds: [initial.nodeId]
  });
  assert.ok(next);
  assert.notEqual(next.nodeId, initial.nodeId);
  await next.release();
});

test("revoked nodes cannot be reserved", async () => {
  resetMemoryRedis();
  const { created, accepted } = await readyNode("revocable");
  assert.equal(accepted.ok, true);
  assert.equal(await revokeProviderNode(created.node.nodeId), true);
  assert.equal(await reserveProviderNodeForModel("qwen2.5-0.5b-instruct-q4_k_m"), null);
});

test("open inference waits for an outbound worker delta", async () => {
  resetMemoryRedis();
  const { created, accepted } = await readyNode("stream");
  assert.equal(accepted.ok, true);
  const reservation = await reserveProviderNodeForModel("qwen2.5-0.5b-instruct-q4_k_m");
  assert.ok(reservation);
  const pending = openCommunityInference({
    config: {
      nodeId: reservation.nodeId,
      secret: reservation.secret,
      modelId: reservation.modelId,
      modelName: reservation.modelId,
      baseUrl: reservation.baseUrl
    },
    requestId: "req-stream",
    messages: [{ role: "user", content: "ping" }],
    signal: AbortSignal.timeout(5_000)
  });
  let job = null;
  for (let attempt = 0; attempt < 40 && !job; attempt += 1) {
    job = await claimOutboundJob(created.node.nodeId);
    if (!job) await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.equal(job?.requestId, "req-stream");
  assert.equal(await acceptNodeJobEvent({
    nodeId: created.node.nodeId,
    requestId: "req-stream",
    seq: 1,
    type: "delta",
    text: "pong"
  }), "ok");
  assert.equal(await acceptNodeJobEvent({
    nodeId: created.node.nodeId,
    requestId: "req-stream",
    seq: 2,
    type: "done"
  }), "ok");
  const response = await pending;
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.match(text, /pong/);
  await reservation.release();
});
