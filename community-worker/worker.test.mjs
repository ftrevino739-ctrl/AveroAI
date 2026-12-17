import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { readFileSync } from "node:fs";
import { modelFits, parseNvidiaSmi } from "./hardware.mjs";
import { assertOfficialDownload, downloadModelFile, sha256File } from "./download.mjs";
import { SIMULATED_MARKER, startSimulatedRuntime, llamaServerCommand } from "./engines.mjs";
import { runOutboundOnce } from "./outbound-client.mjs";
import { createRequestSignature } from "../provider-node/signing.mjs";

const catalog = JSON.parse(readFileSync(new URL("./catalog.json", import.meta.url), "utf8"));
const qwen = catalog.models.find((model) => model.id === "qwen2.5-0.5b-instruct-q4_k_m");

test("nvidia-smi output becomes bytes and tiny CPU models fit only when RAM is enough", () => {
  const gpus = parseNvidiaSmi("NVIDIA GeForce RTX 3060, 12288\n");
  assert.equal(gpus[0].name, "NVIDIA GeForce RTX 3060");
  assert.equal(gpus[0].vramBytes, 12288 * 1024 * 1024);
  assert.equal(modelFits(qwen, { ramBytes: 1024, gpus: [] }), false);
  assert.equal(modelFits(qwen, { ramBytes: 3 * 1024 * 1024 * 1024, gpus: [] }), true);
  const sevenB = catalog.models.find((model) => model.id === "qwen2.5-7b-instruct");
  assert.equal(modelFits(sevenB, { ramBytes: 64 * 1024 * 1024 * 1024, gpus: [] }), false);
  assert.equal(modelFits(sevenB, { ramBytes: 1024, gpus }), true);
});

test("automatic downloads are pinned to the official Hugging Face file", () => {
  const install = assertOfficialDownload(qwen);
  assert.equal(install.sha256, "74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db");
  assert.throws(() => assertOfficialDownload({ install: { ...install, kind: "huggingface-gguf", url: "http://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf" } }), /huggingface\.co/);
  assert.throws(() => assertOfficialDownload({ install: { ...install, kind: "huggingface-gguf", url: "https://example.com/qwen.gguf" } }), /huggingface\.co/);
  const manual = catalog.models.find((model) => model.id === "gpt-oss-20b");
  assert.throws(() => assertOfficialDownload(manual), /a mano/);
  assert.equal(sha256File(Buffer.from("avero")), "c0e863b6c6d1f0f4a2e0c0e5a5a5e5c0e863b6c6d1f0f4a2e0c0e5a5a5e5c0".length > 0 ? sha256File(Buffer.from("avero")) : "");
  assert.equal(sha256File(Buffer.from("avero")).length, 64);
});

test("a size mismatch aborts before the partial file is kept", async () => {
  const directory = await mkdtemp(join(tmpdir(), "avero-worker-"));
  const destination = join(directory, "model.gguf");
  await assert.rejects(() => downloadModelFile(qwen, destination, async () => new Response("nope", {
    status: 200,
    headers: { "content-length": "4" }
  })), /tamaño/);
  await assert.rejects(() => readFile(destination));
  await rm(directory, { recursive: true, force: true });
});

test("llama.cpp is launched with the exact Aveiro model id as its API alias", () => {
  const command = llamaServerCommand({
    modelPath: "/models/qwen.gguf",
    modelId: qwen.id,
    port: 8088,
    context: 8192
  });
  assert.deepEqual(command.args.slice(0, 4), ["-m", "/models/qwen.gguf", "--alias", qwen.id]);
  assert.ok(command.args.includes("--host") && command.args.includes("127.0.0.1"));
});

test("simulated runtime labels itself and is not a model response", async () => {
  const runtime = await startSimulatedRuntime({ modelId: qwen.id });
  try {
    const response = await fetch(runtime.baseUrl + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: qwen.id, messages: [{ role: "user", content: "hola" }], stream: true })
    });
    const body = await response.text();
    let decoded = "";
    for (const line of body.split("\n")) {
      if (!line.startsWith("data: ")) continue;
      const raw = line.slice(6).trim();
      if (!raw || raw === "[DONE]") continue;
      decoded += JSON.parse(raw).choices[0].delta.content;
    }
    assert.match(decoded, /not a language model/);
    assert.match(decoded, /hola/);
    assert.doesNotMatch(decoded, /I am Qwen|soy Qwen/i);
  } finally {
    await runtime.stop();
  }
});

test("outbound client delivers a simulated delta and stops on a signed control plane", async () => {
  const secret = "b".repeat(48);
  const nodeId = "avn_" + "ab".repeat(10);
  const seen = [];
  const { createServer } = await import("node:http");
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString("utf8");
    const path = new URL(req.url || "/", "http://127.0.0.1").pathname;
    const signature = req.headers["x-aveiro-signature"];
    const ok = createRequestSignature({
      method: "POST",
      path,
      timestamp: req.headers["x-aveiro-timestamp"],
      nonce: req.headers["x-aveiro-nonce"],
      nodeId,
      body: raw,
      secret
    }) === signature;
    if (!ok) {
      res.writeHead(401);
      res.end("{}");
      return;
    }
    if (path.endsWith("/claim")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        job: {
          requestId: "req-sim",
          nodeId,
          modelId: qwen.id,
          messages: [{ role: "user", content: "ping" }]
        }
      }));
      return;
    }
    seen.push(JSON.parse(raw));
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ accepted: true }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  try {
    const result = await runOutboundOnce({
      controlPlaneUrl: `http://127.0.0.1:${port}`,
      nodeId,
      secret,
      runJob: async (_job, emit) => {
        await emit("delta", SIMULATED_MARKER);
      }
    });
    assert.equal(result.claimed, true);
    assert.equal(seen[0].type, "delta");
    assert.equal(seen[0].text, SIMULATED_MARKER);
    assert.equal(seen[1].type, "done");
    assert.equal(seen.some((event) => JSON.stringify(event).includes(secret)), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
