import type { LoaderFunctionArgs } from "react-router";
import prisma from "../db.server";
import { chatEvents, type ChatEvent, type ChatEventName } from "../lib/chat-events.server";

// Server-sent events for live chat. Two audiences on one endpoint:
//   ?type=admin&adminId=…              -> support inbox, receives every event
//   ?shop=…&conversationId=…           -> one merchant, filtered to their chat
//
// Same event protocol as before (connected / ping / new_message /
// new_conversation / conversation_ended / stream_chunk / stream_done), so the
// widget and inbox clients don't need to change.

const SUBSCRIBED: ChatEventName[] = [
  "new_message",
  "new_conversation",
  "conversation_ended",
  "stream_chunk",
  "stream_done",
];

const HEARTBEAT_MS = 25_000;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  const isAdmin = url.searchParams.get("type") === "admin";
  const conversationId = url.searchParams.get("conversationId");

  if (isAdmin) {
    const adminId = url.searchParams.get("adminId");
    if (!adminId) return new Response("Unauthorized", { status: 401 });
    const adminUser = await prisma.adminUser.findUnique({ where: { id: adminId } });
    if (!adminUser || !adminUser.isActive) return new Response("Unauthorized", { status: 401 });
  } else {
    const shopDomain = url.searchParams.get("shop");
    if (!shopDomain || !conversationId) return new Response("Bad Request", { status: 400 });
    const shop = await prisma.session.findUnique({ where: { shop: shopDomain } });
    if (!shop) return new Response("Not Found", { status: 404 });
  }

  const encoder = new TextEncoder();
  let closed = false;

  const stream = new ReadableStream({
    start(controller) {
      const send = (event: ChatEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          // Client vanished between the abort signal and this write.
          closed = true;
        }
      };

      send({ type: "connected" });
      // Keeps intermediaries from closing an idle connection.
      const heartbeat = setInterval(() => send({ type: "ping" }), HEARTBEAT_MS);

      const onEvent = (event: ChatEvent) => {
        // The inbox watches everything; a merchant only ever sees their own
        // conversation's events.
        if (isAdmin) {
          send(event);
          return;
        }
        if ("conversationId" in event && event.conversationId === conversationId) send(event);
      };

      for (const name of SUBSCRIBED) chatEvents.on(name, onEvent);

      request.signal.addEventListener("abort", () => {
        closed = true;
        clearInterval(heartbeat);
        // Must unsubscribe or every disconnected client leaks a listener that
        // keeps firing for the life of the process.
        for (const name of SUBSCRIBED) chatEvents.off(name, onEvent);
        try {
          controller.close();
        } catch {
          // Already closed — nothing to do.
        }
      });
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      // Stops nginx/Fly buffering the stream into uselessness.
      "X-Accel-Buffering": "no",
    },
  });
};
