import assert from "node:assert/strict";
import test from "node:test";
import { buildMagicLinkUrl } from "./mail";

test("keeps magic-link credentials in a browser fragment, never in request path or query", () => {
  const token = Buffer.alloc(32, 3).toString("base64url");
  const url = buildMagicLinkUrl(token, {
    NODE_ENV: "production",
    AVEIRO_AUTH_ORIGIN: "https://aveiro.example"
  } as NodeJS.ProcessEnv);
  assert.equal(url, "https://aveiro.example/auth#aveiro_magic=" + token);
  assert.equal(new URL(url).search, "");
  assert.equal(new URL(url).pathname, "/auth");
});

test("keeps a configured public base path out of the magic-link query", () => {
  const token = Buffer.alloc(32, 3).toString("base64url");
  const url = buildMagicLinkUrl(token, {
    NODE_ENV: "production",
    AVEIRO_AUTH_ORIGIN: "https://ftrevino739-ctrl.github.io",
    AVEIRO_PUBLIC_BASE_PATH: "/AveroAI"
  } as NodeJS.ProcessEnv);
  assert.equal(url, "https://ftrevino739-ctrl.github.io/AveroAI/auth#aveiro_magic=" + token);
  assert.equal(new URL(url).search, "");
});
