import { spawn } from "node:child_process";
import { cpus, freemem, totalmem, platform, arch } from "node:os";
import { access } from "node:fs/promises";
import { constants } from "node:fs";

const NVIDIA_QUERY = ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"];

function run(command, args, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "ignore"] });
    const chunks = [];
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(null);
    }, timeoutMs);
    timer.unref?.();
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.on("error", () => finish(null));
    child.on("close", (code) => {
      clearTimeout(timer);
      finish(code === 0 ? Buffer.concat(chunks).toString("utf8") : null);
    });
  });
}

export function parseNvidiaSmi(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name, memory] = line.split(",").map((part) => part.trim());
      const mib = Number(memory);
      if (!name || !Number.isFinite(mib) || mib <= 0) return null;
      return {
        vendor: "nvidia",
        name,
        vramBytes: Math.round(mib * 1024 * 1024),
        source: "nvidia-smi"
      };
    })
    .filter(Boolean);
}

async function commandExists(binary) {
  const text = await run(process.platform === "win32" ? "where" : "which", [binary], 1500);
  return Boolean(text && text.trim());
}

async function fileExists(path) {
  try {
    await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export async function probeHardware() {
  const nvidiaText = await run("nvidia-smi", NVIDIA_QUERY);
  const gpus = nvidiaText ? parseNvidiaSmi(nvidiaText) : [];
  const llamaServer = Boolean(process.env.AVEIRO_LLAMA_SERVER_BIN)
    ? await fileExists(process.env.AVEIRO_LLAMA_SERVER_BIN)
    : await commandExists("llama-server");
  return {
    platform: platform(),
    arch: arch(),
    cpuCount: cpus().length,
    ramBytes: totalmem(),
    freeRamBytes: freemem(),
    gpus,
    engines: {
      llamaServer,
      ollama: await commandExists("ollama")
    }
  };
}

export function modelFits(model, hardware) {
  const gpuOk = (hardware.gpus || []).some((gpu) => gpu.vramBytes >= model.minVramBytes);
  if (gpuOk) return true;
  return Boolean(model.cpuCapable) && hardware.ramBytes >= model.minRamBytes;
}
