// In-process pub/sub connecting the chat API (which writes messages) to the
// SSE endpoint (which pushes them to connected browsers).
//
// Deliberately in-process and NOT Redis-backed, matching the existing
// broadcast.server.ts approach: on Fly this app runs with
// `min_machines_running = 1` plus sticky sessions
// (http_service.concurrency in fly.toml), so a merchant's POST and their own
// SSE connection land on the same machine. If the web process is ever scaled
// past one machine without stickiness, this needs to move to Redis pub/sub
// the same way broadcast.server.ts would.

export type ChatEvent =
  | { type: "connected" }
  | { type: "ping" }
  | { type: "new_conversation"; conversation: unknown }
  | { type: "new_message"; conversationId: string; message: SerializedMessage }
  | { type: "conversation_ended"; conversationId: string; conversation: unknown }
  | { type: "stream_chunk"; conversationId: string; streamId: string; chunk: string }
  | { type: "stream_done"; conversationId: string; streamId: string; message: SerializedMessage };

export type SerializedMessage = {
  id: string;
  sender: string;
  text: string;
  sentAt: string;
};

export type ChatEventName = Exclude<ChatEvent["type"], "connected" | "ping">;

type Listener = (event: ChatEvent) => void;

// A tiny emitter rather than node:events — this runs in code shared with the
// React Router server bundle, and the surface needed is just on/off/emit.
class ChatEventEmitter {
  private listeners = new Map<ChatEventName, Listener[]>();

  on(event: ChatEventName, fn: Listener): this {
    const list = this.listeners.get(event) ?? [];
    list.push(fn);
    this.listeners.set(event, list);
    return this;
  }

  off(event: ChatEventName, fn: Listener): this {
    const list = this.listeners.get(event);
    if (list) this.listeners.set(event, list.filter((l) => l !== fn));
    return this;
  }

  emit(event: ChatEventName, payload: ChatEvent): this {
    // Copy before iterating: a listener that removes itself mid-emit (the SSE
    // abort handler does exactly this) would otherwise mutate the array
    // being walked and skip the next listener.
    const list = this.listeners.get(event);
    if (list) for (const fn of [...list]) fn(payload);
    return this;
  }
}

export const chatEvents = new ChatEventEmitter();
