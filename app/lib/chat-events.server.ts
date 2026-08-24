import { EventEmitter } from "node:events";
import { redis } from "./redis.server";

// Pub/sub connecting the chat API (which writes messages) to the SSE endpoint
// (which pushes them to connected browsers).
//
// Redis-backed, mirroring live-stream-emitter.server.ts: one shared subscriber
// per web process fanning out to individual SSE connections via an in-process
// EventEmitter. Without Redis this only worked when the merchant's POST and
// their own SSE connection happened to land on the same machine — true today
// because fly.toml pins min_machines_running with sticky sessions, but it
// would break silently the moment web scaled out. Chat is the worst place for
// that failure: the merchant sees their own message and simply never sees the
// reply.
//
// Falls back to pure in-process delivery when REDIS_URL isn't set, matching
// the optional-Redis convention used throughout this codebase
// (shop-cache.server.ts, broadcast.server.ts, sse-token.server.ts).

export type SerializedMessage = {
  id: string;
  sender: string;
  text: string;
  sentAt: string;
};

export type ChatEvent =
  | { type: "connected" }
  | { type: "ping" }
  | { type: "new_conversation"; conversation: unknown }
  | { type: "new_message"; conversationId: string; message: SerializedMessage }
  | { type: "conversation_ended"; conversationId: string; conversation: unknown }
  // Claim taken or released. Carries the new holder so every open inbox
  // repaints its Claim / End chat buttons without polling — otherwise a
  // second agent keeps seeing a Claim button for a chat already taken.
  | { type: "conversation_assigned"; conversationId: string; assignedToId: string | null; assignedTo: string | null }
  // The assistant is composing. Emitted as a pair — true when work starts,
  // false when it finishes *or fails* — because a reply that errors out
  // emits no message at all, and without the closing signal the merchant
  // would watch the dots forever.
  | { type: "ai_typing"; conversationId: string; active: boolean }
  | { type: "stream_chunk"; conversationId: string; streamId: string; chunk: string }
  | { type: "stream_done"; conversationId: string; streamId: string; message: SerializedMessage };

export type ChatEventName = Exclude<ChatEvent["type"], "connected" | "ping">;

const CHANNEL = "chat:events";

// Single local channel — SSE connections filter by conversation themselves
// (see api.chat-stream.tsx), and the admin inbox deliberately wants everything.
const LOCAL_EVENT = "chat";

export const chatEmitter = new EventEmitter();
// SSE connections are long-lived and unbounded in count; the default limit of
// 10 would log spurious leak warnings.
chatEmitter.setMaxListeners(0);

let subscriberReady: Promise<void> | null = null;

// Must be awaited before a publish can be trusted to arrive: a publish racing
// an un-awaited subscribe is silently dropped. That exact failure is
// documented in live-stream-emitter.server.ts, confirmed against this app's
// own Redis — not a theoretical concern.
export function ensureChatSubscriber(): Promise<void> {
  if (!redis) return Promise.resolve();
  if (subscriberReady) return subscriberReady;

  const sub = redis.duplicate();
  sub.on("error", (err) => {
    console.error("[chat-events] subscriber connection error:", err.message);
  });
  sub.on("message", (_channel: string, message: string) => {
    try {
      chatEmitter.emit(LOCAL_EVENT, JSON.parse(message) as ChatEvent);
    } catch {
      // A malformed payload shouldn't take the subscriber down.
    }
  });

  subscriberReady = sub.subscribe(CHANNEL).then(
    () => undefined,
    (err) => {
      console.error("[chat-events] subscribe failed:", err.message);
      subscriberReady = null;
      throw err;
    },
  );

  // Dev only: Vite SSR hot-reloads this module on almost any edit in its
  // dependency graph, creating a fresh subscriber each time while the old one
  // stays connected and wired to an orphaned emitter. See the long note in
  // live-stream-emitter.server.ts — the symptom there was live updates
  // working or vanishing at random depending on module load order.
  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      subscriberReady = null;
      sub.disconnect();
    });
  }

  return subscriberReady;
}

// Publish an event to every web process (including this one).
//
// Note the either/or: with Redis we publish ONLY, because this process's own
// subscriber receives it back and emits locally. Doing both would deliver the
// event twice to any connection on the publishing machine — the merchant
// would see duplicate messages.
export function emitChatEvent(event: ChatEvent): void {
  if (redis) {
    redis.publish(CHANNEL, JSON.stringify(event)).catch((err) => {
      console.error("[chat-events] publish failed:", err instanceof Error ? err.message : err);
    });
    return;
  }
  chatEmitter.emit(LOCAL_EVENT, event);
}

// Back-compat shim so call sites keep reading as chatEvents.emit("name", payload).
// The event name argument is redundant now that everything rides one channel
// (the payload carries its own `type`), but keeping the signature avoids
// touching every publish site.
export const chatEvents = {
  emit(_name: ChatEventName, payload: ChatEvent): void {
    emitChatEvent(payload);
  },
};
