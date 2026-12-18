import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { probeHardware, modelFits } from "./hardware.mjs";
import { assertOfficialDownload, downloadModelFile } from "./download.mjs";
import { simulatedAllowed, startSimulatedRuntime, SIMULATED_ACK } from "./engines.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const catalog = JSON.parse(readFileSync(join(root, "catalog.json"), "utf8"));

function findModel(id) {
  return catalog.models.find((model) => model.id === id) || null;
}

function print(value) {
  process.stdout.write(JSON.stringify(value, null, 2) + "\n");
}

async function doctor() {
  const hardware = await probeHardware();
  const compatible = catalog.models.filter((model) => modelFits(model, hardware)).map((model) => model.id);
  print({
    service: "averoai-community-gpu-worker",
    hardware,
    compatibleModelIds: compatible,
    simulatedAckRequired: SIMULATED_ACK,
    note: "Compatible means the machine has enough RAM or VRAM for the published minimum. It does not mean the model is downloaded, licensed for this deployment, or approved by Aveiro."
  });
}

function listCatalog() {
  print({
    models: catalog.models.map((model) => ({
      id: model.id,
      name: model.name,
      family: model.family,
      license: model.license,
      status: model.status,
      engine: model.engine,
      execution: model.execution,
      contextTokens: model.contextTokens,
      recommendedContextTokens: model.recommendedContextTokens,
      cpuCapable: model.cpuCapable,
      minRamBytes: model.minRamBytes,
      minVramBytes: model.minVramBytes,
      capabilities: model.capabilities,
      privacy: model.privacy,
      sources: model.sources
    }))
  });
}

async function pull(modelId) {
  const model = findModel(modelId);
  if (!model) throw new Error("Ese ID no está en el catálogo del worker.");
  assertOfficialDownload(model);
  const destination = resolve(process.env.AVEIRO_MODEL_DIR || join(root, "models"), model.install.file);
  const saved = await downloadModelFile(model, destination);
  print({ modelId: model.id, destination, ...saved, inference: "not-run" });
}

async function serve(modelId, engine) {
  const model = findModel(modelId);
  if (!model) throw new Error("Ese ID no está en el catálogo del worker.");
  if (engine === "simulated") {
    if (!simulatedAllowed()) {
      throw new Error(
        "El runtime simulado está bloqueado. Exporta AVEIRO_WORKER_SIMULATED_ACK=" + SIMULATED_ACK +
        " solo en pruebas. No lo registres como inferencia real."
      );
    }
    const runtime = await startSimulatedRuntime({ modelId: model.id });
    print({
      engine: "simulated",
      executionClass: "simulated",
      modelId: model.id,
      localBaseUrl: runtime.baseUrl,
      warning: "Esto no es un modelo. No envíes heartbeats ready a producción con executionClass=simulated salvo que el control plane de prueba lo permita."
    });
    const shutdown = async () => {
      await runtime.stop();
      process.exit(0);
    };
    process.on("SIGINT", () => void shutdown());
    process.on("SIGTERM", () => void shutdown());
    return;
  }
  if (engine !== "llama.cpp") {
    throw new Error("El motor debe ser llama.cpp o, solo en pruebas, simulated.");
  }
  if (model.status !== "installable" && !process.env.AVEIRO_MODEL_PATH) {
    throw new Error("Este modelo exige un archivo revisado. Define AVEIRO_MODEL_PATH con el GGUF verificado.");
  }
  const modelPath = process.env.AVEIRO_MODEL_PATH || join(process.env.AVEIRO_MODEL_DIR || join(root, "models"), model.install?.file || "");
  print({
    engine: "llama.cpp",
    executionClass: "live",
    modelId: model.id,
    modelPath,
    next: "Arranca llama-server con community-worker/engines.mjs y después provider-node enlazado a 127.0.0.1. Este comando no finge que el modelo ya respondió."
  });
}

const [command, ...args] = process.argv.slice(2);
try {
  if (command === "doctor") await doctor();
  else if (command === "catalog") listCatalog();
  else if (command === "pull") await pull(args[0]);
  else if (command === "serve") {
    const engineFlag = args.indexOf("--engine");
    const engine = engineFlag >= 0 ? args[engineFlag + 1] : "llama.cpp";
    const modelFlag = args.indexOf("--model");
    const modelId = modelFlag >= 0 ? args[modelFlag + 1] : args[0];
    await serve(modelId, engine);
  } else {
    process.stderr.write("Uso: node community-worker/cli.mjs doctor|catalog|pull <id>|serve --model <id> --engine llama.cpp|simulated\n");
    process.exitCode = 1;
  }
} catch (error) {
  process.stderr.write((error instanceof Error ? error.message : "Error del worker.") + "\n");
  process.exitCode = 1;
}
