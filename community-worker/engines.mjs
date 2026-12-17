import { createServer } from "node:http";
import { spawn } from "node:child_process";

export const SIMULATED_MARKER = "[AveroAI simulated runtime — not a language model]";
export const SIMULATED_ACK = "I_UNDERSTAND_THIS_IS_NOT_A_MODEL";

export function simulatedAllowed(env = process.env) {
  return env.AVEIRO_WORKER_SIMULATED_ACK === SIMULATED_ACK;
}

export function startSimulatedRuntime({ port = 0, modelId }) {
  if (!modelId) throw new Error("A simulated runtime needs an exact model ID.");
  const server = createServer((req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (req.method === "GET" && url.pathname.endsWith("/models")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ object: "list", data: [{ id: modelId }] }));
      return;
    }
    if (req.method !== "POST" || !url.pathname.endsWith("/chat/completions")) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not found." }));
      return;
    }
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      let prompt = "";
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        const messages = Array.isArray(body.messages) ? body.messages : [];
        const lastUser = [...messages].reverse().find((message) => message && message.role === "user");
        prompt = typeof lastUser?.content === "string" ? lastUser.content.slice(0, 180) : "";
      } catch {
        prompt = "";
      }
      const text = SIMULATED_MARKER + " " + prompt;
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache"
      });
      for (const part of text.match(/.{1,24}/gs) || []) {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\n\n`);
      }
      res.write("data: [DONE]\n\n");
      res.end();
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      const bound = typeof address === "object" && address ? address.port : port;
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${bound}/v1`,
        executionClass: "simulated",
        stop: () => new Promise((done) => server.close(() => done()))
      });
    });
  });
}

export function llamaServerCommand(options) {
  const bin = options.binary || "llama-server";
  return {
    command: bin,
    args: [
      "-m", options.modelPath,
      "--alias", options.modelId,
      "--host", "127.0.0.1",
      "--port", String(options.port),
      "-c", String(options.context || 8192),
      "--jinja"
    ]
  };
}

export function startLlamaServer(options) {
  const spec = llamaServerCommand(options);
  const child = spawn(spec.command, spec.args, { stdio: ["ignore", "pipe", "pipe"] });
  return {
    child,
    baseUrl: `http://127.0.0.1:${options.port}/v1`,
    executionClass: "live",
    stop() {
      child.kill("SIGTERM");
    }
  };
}
