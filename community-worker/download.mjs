import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";

export function assertOfficialDownload(model) {
  const install = model?.install;
  if (!install || install.kind !== "huggingface-gguf") {
    throw new Error("Este modelo no tiene descarga automática. Hay que revisarlo y colocarlo a mano.");
  }
  let url;
  try {
    url = new URL(install.url);
  } catch {
    throw new Error("La URL del checkpoint no es válida.");
  }
  if (url.protocol !== "https:" || url.hostname !== "huggingface.co") {
    throw new Error("Solo se descargan pesos desde https://huggingface.co.");
  }
  const expectedPath = `/${install.repo}/resolve/main/${install.file}`;
  if (url.pathname !== expectedPath || url.search || url.username || url.password) {
    throw new Error("La URL no coincide con el repositorio y archivo fijados en el catálogo.");
  }
  if (!/^[a-f0-9]{64}$/.test(install.sha256 || "")) {
    throw new Error("El catálogo no tiene un SHA-256 para este archivo.");
  }
  if (!Number.isSafeInteger(install.bytes) || install.bytes < 1 || install.bytes > 20_000_000_000) {
    throw new Error("El tamaño declarado del archivo no es válido.");
  }
  return install;
}

export function sha256File(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function downloadModelFile(model, destination, fetchImpl = fetch) {
  const install = assertOfficialDownload(model);
  await mkdir(dirname(destination), { recursive: true });
  const temporary = destination + ".partial";
  await rm(temporary, { force: true });
  const response = await fetchImpl(install.url, { redirect: "follow" });
  if (!response.ok || !response.body) {
    throw new Error("Hugging Face no entregó el archivo (" + response.status + ").");
  }
  const declared = Number(response.headers.get("content-length") || install.bytes);
  if (Number.isFinite(declared) && declared !== install.bytes) {
    throw new Error("El tamaño remoto no coincide con el catálogo. No se guardó el archivo.");
  }
  const hash = createHash("sha256");
  let seen = 0;
  const tracker = new TransformStream({
    transform(chunk, controller) {
      seen += chunk.length;
      if (seen > install.bytes) throw new Error("El archivo supera el tamaño esperado.");
      hash.update(chunk);
      controller.enqueue(chunk);
    }
  });
  await pipeline(Readable.fromWeb(response.body.pipeThrough(tracker)), createWriteStream(temporary));
  if (seen !== install.bytes) {
    await rm(temporary, { force: true });
    throw new Error("La descarga quedó incompleta.");
  }
  const digest = hash.digest("hex");
  if (digest !== install.sha256) {
    await rm(temporary, { force: true });
    throw new Error("El SHA-256 no coincide. El archivo se descartó.");
  }
  await rename(temporary, destination);
  const info = await stat(destination);
  return { bytes: info.size, sha256: digest };
}
