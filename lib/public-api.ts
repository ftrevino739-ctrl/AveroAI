const CSRF_STORAGE_KEY = "avero-csrf";

export function publicApiBase(): string {
  return (process.env.NEXT_PUBLIC_AVERO_API_URL || "").replace(/\/$/, "");
}

export function publicBasePath(): string {
  return (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "");
}

/** App route inside the static host. Keeps a trailing slash so GitHub Pages resolves index.html. */
export function appHref(path: string): string {
  const normalized = path.startsWith("/") ? path : "/" + path;
  const hashIndex = normalized.indexOf("#");
  const pathname = hashIndex === -1 ? normalized : normalized.slice(0, hashIndex);
  const hash = hashIndex === -1 ? "" : normalized.slice(hashIndex);
  const slashed = pathname.endsWith("/") ? pathname : pathname + "/";
  return publicBasePath() + slashed + hash;
}

export function readCsrfToken(): string {
  if (typeof document !== "undefined") {
    const prefix = "__Host-aveiro_csrf=";
    const part = document.cookie.split(";").map((value) => value.trim()).find((value) => value.startsWith(prefix));
    if (part) return decodeURIComponent(part.slice(prefix.length));
  }
  try {
    return globalThis.localStorage?.getItem(CSRF_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function rememberCsrfToken(token: string): void {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return;
  try {
    globalThis.localStorage?.setItem(CSRF_STORAGE_KEY, token);
  } catch {
    // Private mode can reject storage; the host-only cookie still works on the API origin.
  }
}

export function forgetCsrfToken(): void {
  try {
    globalThis.localStorage?.removeItem(CSRF_STORAGE_KEY);
  } catch {
    // Ignore storage failures on sign-out.
  }
}

export function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  const method = (init.method || "GET").toUpperCase();
  const csrf = readCsrfToken();
  if (csrf && method !== "GET" && method !== "HEAD" && !headers.has("X-Aveiro-CSRF")) {
    headers.set("X-Aveiro-CSRF", csrf);
  }
  const crossOrigin = publicApiBase().startsWith("http");
  return fetch(publicApiBase() + path, {
    ...init,
    headers,
    credentials: crossOrigin ? "include" : (init.credentials ?? "same-origin")
  });
}
