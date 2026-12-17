import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { planPipeline } from "./distributed-scheduler";
import { activeProprietaryRoutes, listProprietaryConnectors } from "./proprietary-connectors";

test("proprietary connectors stay disabled and have no active route", () => {
  const connectors = listProprietaryConnectors();
  assert.equal(connectors.length, 4);
  assert.ok(connectors.every((connector) => connector.status === "disabled"));
  assert.deepEqual(activeProprietaryRoutes(), []);
  const chat = readFileSync(new URL("../app/api/chat/route.ts", import.meta.url), "utf8");
  assert.equal(chat.includes("api.openai.com"), false);
  assert.equal(chat.includes("api.anthropic.com"), false);
  assert.equal(chat.includes("openrouter.ai"), false);
  assert.equal(chat.includes("OPENAI_API_KEY"), false);
});

test("pipeline planning never claims it can execute a model", () => {
  const disabled = planPipeline([], { enabled: false });
  assert.equal(disabled.executable, false);
  const incomplete = planPipeline([
    { nodeId: "a", modelId: "qwen2.5-7b-instruct", groupId: "g", layerStart: 0, layerEnd: 4, totalLayers: 8 },
    { nodeId: "b", modelId: "qwen2.5-7b-instruct", groupId: "g", layerStart: 6, layerEnd: 8, totalLayers: 8 }
  ], { enabled: true });
  assert.equal(incomplete.executable, false);
  assert.equal(incomplete.coverageComplete, false);
  const covered = planPipeline([
    { nodeId: "a", modelId: "qwen2.5-7b-instruct", groupId: "g", layerStart: 0, layerEnd: 4, totalLayers: 8 },
    { nodeId: "b", modelId: "qwen2.5-7b-instruct", groupId: "g", layerStart: 4, layerEnd: 8, totalLayers: 8 }
  ], { enabled: true });
  assert.equal(covered.executable, false);
  assert.equal(covered.coverageComplete, true);
  assert.match(covered.reason, /no ejecuta pipeline/i);
});
