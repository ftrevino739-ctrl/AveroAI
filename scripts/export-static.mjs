import { spawn } from "node:child_process";
import { access, rename, writeFile } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const apiDir = path.join(root, "app", "api");
const stash = path.join(root, ".static-export-api-stash");

async function exists(target) {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

function run(command, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit", env });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(command + " exited with " + code));
    });
  });
}

if (await exists(stash)) {
  throw new Error("A previous static export was interrupted. Restore app/api before retrying.");
}

const hadApi = await exists(apiDir);
if (hadApi) await rename(apiDir, stash);

try {
  await run("npm", ["run", "build"], {
    ...process.env,
    AVERO_STATIC_EXPORT: "1",
    NEXT_PUBLIC_BASE_PATH: process.env.NEXT_PUBLIC_BASE_PATH || "/AveroAI",
    NEXT_PUBLIC_AVERO_API_URL: process.env.NEXT_PUBLIC_AVERO_API_URL || "https://avero-ai-vert.vercel.app",
    NEXT_TELEMETRY_DISABLED: "1"
  });
  await writeFile(path.join(root, "out", ".nojekyll"), "");
} finally {
  if (hadApi && await exists(stash)) {
    if (await exists(apiDir)) throw new Error("app/api reappeared during static export.");
    await rename(stash, apiDir);
  }
}
