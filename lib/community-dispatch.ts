import { signCommunityNodeRequest, communityNodeEndpoint, type CommunityNodeConfig } from "@/lib/community-node";
import {
  appendOutboundEvent,
  cancelOutboundJob,
  enqueueOutboundJob,
  readOutboundEvents,
  type OutboundChatMessage,
  type OutboundEvent
} from "@/lib/outbound-jobs";

const encoder = new TextEncoder();

export function isOutboundNode(baseUrl: string): boolean {
  return baseUrl === "outbound://pull";
}

function sse(events: OutboundEvent[]): Uint8Array {
  let payload = "";
  for (const event of events) {
    if (event.type === "delta" && event.text) {
      payload += `data: ${JSON.stringify({ choices: [{ delta: { content: event.text } }] })}\n\n`;
    } else if (event.type === "error") {
      payload += `data: ${JSON.stringify({ error: event.text || "The community node stopped the job." })}\n\n`;
    } else if (event.type === "done") {
      payload += "data: [DONE]\n\n";
    }
  }
  return encoder.encode(payload);
}

async function waitForFirstEvent(requestId: string, signal: AbortSignal, timeoutMs: number): Promise<OutboundEvent[] | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (signal.aborted) return null;
    const events = await readOutboundEvents(requestId);
    if (events.length > 0) return events;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return null;
}

export async function openCommunityInference(input: {
  config: CommunityNodeConfig;
  requestId: string;
  messages: OutboundChatMessage[];
  signal: AbortSignal;
}): Promise<Response> {
  if (!isOutboundNode(input.config.baseUrl)) {
    const path = "/v1/node/infer";
    const requestBody = JSON.stringify({
      requestId: input.requestId,
      modelId: input.config.modelId,
      messages: input.messages
    });
    return fetch(communityNodeEndpoint(input.config, path), {
      method: "POST",
      signal: input.signal,
      redirect: "error",
      headers: {
        ...signCommunityNodeRequest(input.config, "POST", path, requestBody),
        "Content-Type": "application/json",
        Accept: "text/event-stream"
      },
      body: requestBody
    });
  }

  const queued = await enqueueOutboundJob({
    nodeId: input.config.nodeId,
    requestId: input.requestId,
    modelId: input.config.modelId,
    messages: input.messages
  });
  if (!queued.ok) {
    return Response.json(
      { error: "No se pudo reservar el trabajo en el nodo comunitario." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  const first = await waitForFirstEvent(input.requestId, input.signal, 20_000);
  if (input.signal.aborted || !first) {
    await cancelOutboundJob(input.requestId);
    return Response.json(
      { error: input.signal.aborted
        ? "La solicitud se canceló antes de que el nodo respondiera."
        : "El nodo comunitario no reclamó el trabajo a tiempo." },
      { status: input.signal.aborted ? 499 : 504, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (first.some((event) => event.type === "error") && !first.some((event) => event.type === "delta")) {
    await cancelOutboundJob(input.requestId);
    return Response.json(
      { error: "El nodo comunitario rechazó el trabajo antes de generar texto." },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }

  let cursor = 0;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (cursor === 0) {
        controller.enqueue(sse(first));
        cursor = first.length;
        if (first.some((event) => event.type === "done" || event.type === "error")) {
          controller.close();
        }
        return;
      }
      const deadline = Date.now() + 150_000;
      while (Date.now() < deadline) {
        if (input.signal.aborted) {
          await cancelOutboundJob(input.requestId);
          controller.error(new Error("cancelled"));
          return;
        }
        const events = await readOutboundEvents(input.requestId);
        if (events.length > cursor) {
          const slice = events.slice(cursor);
          cursor = events.length;
          controller.enqueue(sse(slice));
          if (slice.some((event) => event.type === "done" || event.type === "error")) controller.close();
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
      await cancelOutboundJob(input.requestId);
      controller.error(new Error("timeout"));
    },
    async cancel() {
      await cancelOutboundJob(input.requestId);
    }
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform"
    }
  });
}

export async function acceptNodeJobEvent(input: {
  nodeId: string;
  requestId: string;
  seq: number;
  type: string;
  text?: string;
}): Promise<"ok" | "missing" | "closed" | "sequence" | "invalid"> {
  if (input.type !== "delta" && input.type !== "done" && input.type !== "error") return "invalid";
  if (input.type === "delta" && (typeof input.text !== "string" || input.text.length < 1 || input.text.length > 8_000)) {
    return "invalid";
  }
  return appendOutboundEvent({
    nodeId: input.nodeId,
    requestId: input.requestId,
    event: {
      seq: input.seq,
      type: input.type,
      ...(input.type === "delta" || input.type === "error" ? { text: input.text || "" } : {})
    }
  });
}
