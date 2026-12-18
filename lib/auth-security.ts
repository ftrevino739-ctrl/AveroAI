import { timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE_NAME = "__Host-aveiro_session";
export const CSRF_COOKIE_NAME = "__Host-aveiro_csrf";
export const SESSION_ABSOLUTE_TTL_SECONDS = 7 * 24 * 60 * 60;

function assertOriginUrl(configured: string, env: NodeJS.ProcessEnv): string {
  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    throw new Error("AVEIRO_AUTH_ORIGIN must be a valid origin.");
  }

  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username || url.password ||
    url.pathname !== "/" || url.search || url.hash
  ) {
    throw new Error("AVEIRO_AUTH_ORIGIN must contain only a scheme and host.");
  }

  if (env.NODE_ENV === "production" && url.protocol !== "https:") {
    throw new Error("AVEIRO_AUTH_ORIGIN must use HTTPS in production.");
  }

  if (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    throw new Error("HTTP is allowed only for loopback development origins.");
  }

  return url.origin;
}

export function getCanonicalAuthOrigin(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.AVEIRO_AUTH_ORIGIN?.trim() || "";
  if (!configured) throw new Error("AVEIRO_AUTH_ORIGIN is not configured.");
  return assertOriginUrl(configured, env);
}

/** Optional prefix for the public static site, such as /AveroAI on GitHub Pages. */
export function getPublicBasePath(env: NodeJS.ProcessEnv = process.env): string {
  const value = env.AVEIRO_PUBLIC_BASE_PATH?.trim() || "";
  if (!value) return "";
  if (!/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error("AVEIRO_PUBLIC_BASE_PATH is invalid.");
  }
  return value;
}

export function extraTrustedOrigins(env: NodeJS.ProcessEnv = process.env): { origins: string[]; invalid: boolean } {
  const origins: string[] = [];
  let invalid = false;
  for (const item of (env.AVEIRO_TRUSTED_BROWSER_ORIGINS || "").split(",")) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    try {
      origins.push(assertOriginUrl(trimmed, env));
    } catch {
      invalid = true;
    }
  }
  return { origins, invalid };
}

export function isTrustedOrigin(originHeader: string | null, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!originHeader) return false;
  try {
    if (originHeader === getCanonicalAuthOrigin(env)) return true;
    return extraTrustedOrigins(env).origins.includes(originHeader);
  } catch {
    return false;
  }
}

export function constantTimeTextEquals(left: string | null, right: string | null): boolean {
  if (!left || !right || left.length > 128 || right.length > 128) return false;
  const leftBytes = Buffer.from(left, "utf8");
  const rightBytes = Buffer.from(right, "utf8");
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

function sameSiteDirective(env: NodeJS.ProcessEnv): string {
  return env.AVEIRO_CROSS_SITE_COOKIES === "true" ? "SameSite=None" : "SameSite=Lax";
}

export function sessionCookieHeaders(sessionToken: string, csrfToken: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const maxAge = SESSION_ABSOLUTE_TTL_SECONDS;
  const sameSite = sameSiteDirective(env);
  return [
    SESSION_COOKIE_NAME + "=" + sessionToken + "; Path=/; Max-Age=" + maxAge + "; Secure; HttpOnly; " + sameSite,
    CSRF_COOKIE_NAME + "=" + csrfToken + "; Path=/; Max-Age=" + maxAge + "; Secure; " + sameSite
  ];
}

export function clearSessionCookieHeaders(env: NodeJS.ProcessEnv = process.env): string[] {
  const sameSite = sameSiteDirective(env);
  return [
    SESSION_COOKIE_NAME + "=; Path=/; Max-Age=0; Secure; HttpOnly; " + sameSite,
    CSRF_COOKIE_NAME + "=; Path=/; Max-Age=0; Secure; " + sameSite
  ];
}
