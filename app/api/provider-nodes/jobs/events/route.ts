import { authorizeNodePost } from "@/lib/provider-registry";
import { acceptNodeJobEvent } from "@/lib/community-dispatch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EVENT_PATH = "/api/provider-nodes/jobs/events";

async function readLimitedBody(request: Request, limit: number): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function POST(request: Request) {
  if (!String(request.headers.get("content-type") || "").toLowerCase().startsWith("application/json")) {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415 });
  }
  const rawBody = await readLimitedBody(request, 20_000);
  if (rawBody === null) return Response.json({ error: "Request body is too large." }, { status: 413 });
  try {
    const authorized = await authorizeNodePost(EVENT_PATH, rawBody, request.headers);
    if (!authorized.ok) return Response.json({ error: authorized.error }, { status: authorized.status });
    const body = JSON.parse(rawBody) as {
      requestId?: unknown;
      seq?: unknown;
      type?: unknown;
      text?: unknown;
    };
    if (typeof body.requestId !== "string" || !/^[a-zA-Z0-9._:-]{1,120}$/.test(body.requestId)) {
      return Response.json({ error: "A valid requestId is required." }, { status: 400 });
    }
    if (typeof body.seq !== "number" || !Number.isInteger(body.seq)) {
      return Response.json({ error: "A valid event sequence is required." }, { status: 400 });
    }
    const result = await acceptNodeJobEvent({
      nodeId: authorized.nodeId,
      requestId: body.requestId,
      seq: body.seq,
      type: typeof body.type === "string" ? body.type : "",
      text: typeof body.text === "string" ? body.text : undefined
    });
    if (result === "invalid") return Response.json({ error: "The event payload is invalid." }, { status: 400 });
    if (result === "sequence") return Response.json({ error: "The event sequence does not match." }, { status: 409 });
    if (result === "missing") return Response.json({ error: "The job does not exist." }, { status: 404 });
    if (result === "closed") return Response.json({ error: "The job is closed." }, { status: 409 });
    return Response.json({ accepted: true }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "The node event stream is unavailable." }, { status: 503 });
  }
}
