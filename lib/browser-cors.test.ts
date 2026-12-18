import assert from "node:assert/strict";
import test from "node:test";
import { applyBrowserCors, browserPreflight } from "./browser-cors";

const env = {
  NODE_ENV: "production",
  AVEIRO_AUTH_ORIGIN: "https://aveiro.example",
  AVEIRO_TRUSTED_BROWSER_ORIGINS: "https://ftrevino739-ctrl.github.io"
} as NodeJS.ProcessEnv;

test("reflects only trusted browser origins and keeps credentialed responses readable", () => {
  const request = new Request("https://api.example/api/providers", { headers: { origin: "https://ftrevino739-ctrl.github.io" } });
  const response = applyBrowserCors(request, Response.json({ ok: true }), env);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://ftrevino739-ctrl.github.io");
  assert.equal(response.headers.get("access-control-allow-credentials"), "true");
  assert.equal(response.headers.get("vary"), "Origin");
});

test("does not open CORS for an untrusted website", () => {
  const request = new Request("https://api.example/api/providers", { headers: { origin: "https://evil.example" } });
  const response = applyBrowserCors(request, Response.json({ ok: true }), env);
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  const preflight = browserPreflight(new Request("https://api.example/api/chat", { method: "OPTIONS", headers: { origin: "https://evil.example" } }), env);
  assert.equal(preflight?.status, 403);
});
