import assert from "node:assert/strict";
import test from "node:test";
import { appHref, publicApiBase, publicBasePath } from "./public-api";

test("builds GitHub Pages paths and leaves same-origin API calls relative", () => {
  const previousBase = process.env.NEXT_PUBLIC_BASE_PATH;
  const previousApi = process.env.NEXT_PUBLIC_AVERO_API_URL;
  process.env.NEXT_PUBLIC_BASE_PATH = "/AveroAI";
  delete process.env.NEXT_PUBLIC_AVERO_API_URL;
  try {
    assert.equal(publicBasePath(), "/AveroAI");
    assert.equal(publicApiBase(), "");
    assert.equal(appHref("/auth"), "/AveroAI/auth/");
    assert.equal(appHref("/"), "/AveroAI/");
  } finally {
    if (previousBase === undefined) delete process.env.NEXT_PUBLIC_BASE_PATH;
    else process.env.NEXT_PUBLIC_BASE_PATH = previousBase;
    if (previousApi === undefined) delete process.env.NEXT_PUBLIC_AVERO_API_URL;
    else process.env.NEXT_PUBLIC_AVERO_API_URL = previousApi;
  }
});
