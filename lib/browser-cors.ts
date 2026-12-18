import { isTrustedOrigin } from "./auth-security";

const ALLOWED_METHODS = "GET, POST, OPTIONS";
const ALLOWED_HEADERS = "content-type, x-aveiro-csrf";

export function browserCorsHeaders(request: Request, env: NodeJS.ProcessEnv = process.env): Headers {
  const headers = new Headers();
  const origin = request.headers.get("origin");
  if (!origin || !isTrustedOrigin(origin, env)) return headers;
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Access-Control-Allow-Credentials", "true");
  headers.set("Access-Control-Allow-Methods", ALLOWED_METHODS);
  headers.set("Access-Control-Allow-Headers", ALLOWED_HEADERS);
  headers.set("Access-Control-Max-Age", "600");
  headers.set("Vary", "Origin");
  return headers;
}

export function applyBrowserCors(request: Request, response: Response, env: NodeJS.ProcessEnv = process.env): Response {
  const cors = browserCorsHeaders(request, env);
  if (!cors.has("Access-Control-Allow-Origin")) return response;
  const headers = new Headers(response.headers);
  cors.forEach((value, key) => {
    if (key.toLowerCase() !== "vary") {
      headers.set(key, value);
      return;
    }
    const parts = new Set((headers.get("vary") || "").split(",").map((part) => part.trim()).filter(Boolean));
    parts.add("Origin");
    headers.set("Vary", [...parts].join(", "));
  });
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export function browserPreflight(request: Request, env: NodeJS.ProcessEnv = process.env): Response | null {
  if (request.method !== "OPTIONS") return null;
  const headers = browserCorsHeaders(request, env);
  if (!headers.has("Access-Control-Allow-Origin")) return new Response(null, { status: 403, headers: { "Cache-Control": "no-store" } });
  return new Response(null, { status: 204, headers });
}

export function withBrowserCors<T extends Request>(
  handler: (request: T) => Promise<Response> | Response
): (request: T) => Promise<Response> {
  return async function browserRoute(request: T) {
    const preflight = browserPreflight(request);
    if (preflight) return preflight;
    return applyBrowserCors(request, await handler(request));
  };
}
