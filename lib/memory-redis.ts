type Entry = { value: string; expiresAtMs: number | null };

const store = new Map<string, Entry>();
const lists = new Map<string, { values: string[]; expiresAtMs: number | null }>();

function now() {
  return Date.now();
}

function liveEntry(key: string): Entry | null {
  const entry = store.get(key);
  if (!entry) return null;
  if (entry.expiresAtMs !== null && entry.expiresAtMs <= now()) {
    store.delete(key);
    return null;
  }
  return entry;
}

function liveList(key: string) {
  const entry = lists.get(key);
  if (!entry) return null;
  if (entry.expiresAtMs !== null && entry.expiresAtMs <= now()) {
    lists.delete(key);
    return null;
  }
  return entry;
}

export function resetMemoryRedis(): void {
  store.clear();
  lists.clear();
}

function setExpiry(key: string, seconds: number) {
  const entry = liveEntry(key);
  if (!entry) return 0;
  entry.expiresAtMs = now() + seconds * 1000;
  return 1;
}

/**
 * In-process Redis subset for NODE_ENV=test only.
 * EVAL is intentionally unsupported here; the registry interprets its own scripts.
 */
export async function memoryRedisCommand(command: Array<string | number>): Promise<unknown> {
  const [operation, ...rest] = command;
  const op = String(operation).toUpperCase();
  if (op === "PING") return "PONG";
  if (op === "GET") return liveEntry(String(rest[0]))?.value ?? null;
  if (op === "EXISTS") return liveEntry(String(rest[0])) ? 1 : 0;
  if (op === "SET") {
    const key = String(rest[0]);
    const value = String(rest[1]);
    let ex: number | null = null;
    let nx = false;
    for (let index = 2; index < rest.length; index += 1) {
      const flag = String(rest[index]).toUpperCase();
      if (flag === "EX") {
        ex = Number(rest[index + 1]);
        index += 1;
      } else if (flag === "NX") nx = true;
    }
    if (nx && liveEntry(key)) return null;
    store.set(key, {
      value,
      expiresAtMs: ex && Number.isFinite(ex) ? now() + ex * 1000 : null
    });
    return "OK";
  }
  if (op === "DEL") {
    const key = String(rest[0]);
    const removed = store.delete(key) || lists.delete(key);
    return removed ? 1 : 0;
  }
  if (op === "EXPIRE") return setExpiry(String(rest[0]), Number(rest[1]));
  if (op === "TTL") {
    const entry = liveEntry(String(rest[0]));
    if (!entry) return -2;
    if (entry.expiresAtMs === null) return -1;
    return Math.max(0, Math.ceil((entry.expiresAtMs - now()) / 1000));
  }
  if (op === "INCR" || op === "DECR") {
    const key = String(rest[0]);
    const existing = liveEntry(key);
    const current = Number(existing?.value ?? "0");
    const next = op === "INCR" ? current + 1 : current - 1;
    store.set(key, { value: String(next), expiresAtMs: existing?.expiresAtMs ?? null });
    return next;
  }
  if (op === "SADD") {
    const key = String(rest[0]);
    const member = String(rest[1]);
    const current = new Set((liveEntry(key)?.value ?? "").split("\n").filter(Boolean));
    current.add(member);
    store.set(key, { value: [...current].join("\n"), expiresAtMs: liveEntry(key)?.expiresAtMs ?? null });
    return 1;
  }
  if (op === "SMEMBERS") {
    return (liveEntry(String(rest[0]))?.value ?? "").split("\n").filter(Boolean);
  }
  if (op === "LPUSH") {
    const key = String(rest[0]);
    const list = liveList(key) ?? { values: [], expiresAtMs: null };
    list.values.unshift(String(rest[1]));
    lists.set(key, list);
    return list.values.length;
  }
  if (op === "RPUSH") {
    const key = String(rest[0]);
    const list = liveList(key) ?? { values: [], expiresAtMs: null };
    list.values.push(String(rest[1]));
    lists.set(key, list);
    return list.values.length;
  }
  if (op === "RPOP") {
    const list = liveList(String(rest[0]));
    if (!list || list.values.length === 0) return null;
    return list.values.pop() ?? null;
  }
  if (op === "LRANGE") {
    const list = liveList(String(rest[0]));
    if (!list) return [];
    const start = Number(rest[1]);
    const end = Number(rest[2]);
    const values = list.values;
    const from = start < 0 ? Math.max(0, values.length + start) : start;
    const to = end < 0 ? values.length + end : end;
    return values.slice(from, to + 1);
  }
  throw new Error("Unsupported memory Redis command: " + op);
}
