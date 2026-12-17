import { authorizeNodePost } from "@/lib/provider-registry";
import { claimOutboundJob } from "@/lib/outbound-jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CLAIM_PATH = "/api/provider-nodes/jobs/claim";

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
  const rawBody = await readLimitedBody(request, 4_000);
  if (rawBody === null) return Response.json({ error: "Request body is too large." }, { status: 413 });
  try {
    const authorized = await authorizeNodePost(CLAIM_PATH, rawBody, request.headers);
    if (!authorized.ok) return Response.json({ error: authorized.error }, { status: authorized.status });
    const job = await claimOutboundJob(authorized.nodeId);
    return Response.json({ job }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "The node job queue is unavailable." }, { status: 503 });
  }
}
