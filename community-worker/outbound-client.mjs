import { randomBytes } from "node:crypto";
import { createRequestSignature } from "../provider-node/signing.mjs";

function signedHeaders(secret, nodeId, path, body) {
  const timestamp = String(Date.now());
  const nonce = randomBytes(18).toString("hex");
  const signature = createRequestSignature({
    method: "POST",
    path,
    timestamp,
    nonce,
    nodeId,
    body,
    secret
  });
  return {
    "Content-Type": "application/json",
    "X-Aveiro-Node-Id": nodeId,
    "X-Aveiro-Timestamp": timestamp,
    "X-Aveiro-Nonce": nonce,
    "X-Aveiro-Signature": signature
  };
}

async function postJson(fetchImpl, url, headers, body) {
  const response = await fetchImpl(url, {
    method: "POST",
    headers,
    body,
    redirect: "error"
  });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  return { response, parsed };
}

export async function claimOnce({ controlPlaneUrl, nodeId, secret, fetchImpl = fetch }) {
  const path = "/api/provider-nodes/jobs/claim";
  const body = JSON.stringify({ nodeId });
  return postJson(
    fetchImpl,
    new URL(path, controlPlaneUrl),
    signedHeaders(secret, nodeId, path, body),
    body
  );
}

export async function sendEvent({ controlPlaneUrl, nodeId, secret, event, fetchImpl = fetch }) {
  const path = "/api/provider-nodes/jobs/events";
  const body = JSON.stringify({ nodeId, ...event });
  return postJson(
    fetchImpl,
    new URL(path, controlPlaneUrl),
    signedHeaders(secret, nodeId, path, body),
    body
  );
}

export async function runOutboundOnce({
  controlPlaneUrl,
  nodeId,
  secret,
  runJob,
  fetchImpl = fetch
}) {
  const claimed = await claimOnce({ controlPlaneUrl, nodeId, secret, fetchImpl });
  if (!claimed.response.ok) {
    throw new Error("The control plane rejected the job claim (" + claimed.response.status + ").");
  }
  const job = claimed.parsed?.job;
  if (!job) return { claimed: false };
  let seq = 1;
  const emit = async (type, text) => {
    const event = { requestId: job.requestId, seq, type, ...(text !== undefined ? { text } : {}) };
    seq += 1;
    const result = await sendEvent({ controlPlaneUrl, nodeId, secret, event, fetchImpl });
    if (!result.response.ok) {
      const error = new Error("The control plane rejected an event (" + result.response.status + ").");
      error.code = "event-rejected";
      throw error;
    }
  };
  try {
    await runJob(job, emit);
    await emit("done");
  } catch (error) {
    if (error && error.code === "event-rejected") throw error;
    try {
      await emit("error", "The local runtime failed before finishing.");
    } catch {
      // The job may already have been cancelled.
    }
    throw error;
  }
  return { claimed: true, requestId: job.requestId };
}
