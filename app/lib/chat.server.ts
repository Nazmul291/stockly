import type { ChatSender } from "@prisma/client";
import prisma from "../db.server";
import { chatEvents } from "./chat-events.server";

// ── Conversation / message access ────────────────────────────────────────────

export async function getOpenConversation(shopId: string) {
  return prisma.chatConversation.findFirst({
    where: { shopId, status: "OPEN" },
    include: { messages: { orderBy: { sentAt: "asc" } } },
  });
}

export async function getConversationById(id: string) {
  return prisma.chatConversation.findUnique({
    where: { id },
    include: { messages: { orderBy: { sentAt: "asc" } } },
  });
}

export async function createConversation(shopId: string, merchantEmail?: string | null) {
  return prisma.chatConversation.create({
    data: { shopId, merchantEmail: merchantEmail ?? null },
    include: { messages: true },
  });
}

export async function addMessage(conversationId: string, sender: ChatSender, text: string) {
  return prisma.chatMessage.create({ data: { conversationId, sender, text } });
}

export async function endConversation(id: string) {
  return prisma.chatConversation.update({
    where: { id },
    data: { status: "ENDED", endedAt: new Date() },
    include: { messages: { orderBy: { sentAt: "asc" } } },
  });
}

export async function getAllConversations(limit = 50) {
  return prisma.chatConversation.findMany({
    include: { messages: { orderBy: { sentAt: "asc" } }, assignedTo: { select: { username: true } } },
    orderBy: { startedAt: "desc" },
    take: limit,
  });
}

// Shape sent over the wire. Dates become ISO strings so the client never has
// to guess whether it received a Date or a string.
export type SerializedConversation = {
  id: string;
  shopId: string;
  status: string;
  startedAt: string;
  endedAt: string | null;
  merchantEmail: string | null;
  messages: { id: string; sender: string; text: string; sentAt: string }[];
};

type ConversationLike = {
  id: string;
  shopId: string;
  status: string;
  startedAt: Date | string;
  endedAt?: Date | string | null;
  merchantEmail?: string | null;
  messages?: { id: string; sender: string; text: string; sentAt: Date | string }[];
};

const iso = (v: Date | string | null | undefined): string | null =>
  v == null ? null : typeof v === "string" ? v : v.toISOString();

export function serializeConversation(conv: ConversationLike): SerializedConversation {
  return {
    id: conv.id,
    shopId: conv.shopId,
    status: conv.status,
    startedAt: iso(conv.startedAt) as string,
    endedAt: iso(conv.endedAt),
    merchantEmail: conv.merchantEmail ?? null,
    messages: (conv.messages ?? []).map((m) => ({
      id: m.id,
      sender: m.sender,
      text: m.text,
      sentAt: iso(m.sentAt) as string,
    })),
  };
}

// ── AI replies ───────────────────────────────────────────────────────────────
// Optional: everything below no-ops unless AI_ACCESS_TOKEN is configured, so
// the chat works as pure human-to-human support until an AI backend is wired
// up. The streaming protocol (stream_chunk -> stream_done) is what the widget
// renders as a typing response.

export type AiConfig = {
  accessToken?: string;
  baseUrl?: string;
  appName?: string;
  greetingPrompt?: string;
};

export function aiEnabled(config?: AiConfig): boolean {
  return !!(config?.accessToken ?? process.env.AI_ACCESS_TOKEN);
}

type AiMessage = { role: "user" | "assistant"; content: string };

async function callAiStream(
  messages: AiMessage[],
  onChunk: (chunk: string) => void,
  config: AiConfig,
  maxTokens: number,
): Promise<string> {
  const baseUrl = config.baseUrl ?? process.env.AI_BASE_URL ?? "http://localhost:8000";
  const token = config.accessToken ?? process.env.AI_ACCESS_TOKEN ?? "";
  if (!token) throw new Error("AI access token is not configured");

  const res = await fetch(`${baseUrl}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ messages, max_tokens: maxTokens, temperature: 0.4, stream: true }),
  });
  if (!res.ok) {
    throw new Error(`AI service returned ${res.status}: ${await res.text().catch(() => "")}`);
  }
  if (!res.body) throw new Error("No response body from AI service");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let full = "";
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    // Last element is a partial line — hold it until the next chunk completes it.
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const data = line.slice(6).trim();
      if (data === "[DONE]") return full;
      try {
        const parsed = JSON.parse(data);
        const content = parsed.content ?? parsed.text ?? parsed.delta ?? "";
        if (content) {
          full += content;
          onChunk(content);
        }
      } catch {
        // A malformed SSE line shouldn't abort a reply that's otherwise fine.
      }
    }
  }
  return full;
}

async function streamAndSave(convId: string, messages: AiMessage[], maxTokens: number, config: AiConfig) {
  const streamId = `${convId}-${Date.now()}`;
  const full = await callAiStream(
    messages,
    (chunk) => chatEvents.emit("stream_chunk", { type: "stream_chunk", conversationId: convId, streamId, chunk }),
    config,
    maxTokens,
  );
  if (!full) return;
  const msg = await prisma.chatMessage.create({ data: { conversationId: convId, sender: "BOT", text: full } });
  chatEvents.emit("stream_done", {
    type: "stream_done",
    conversationId: convId,
    streamId,
    message: { id: msg.id, sender: msg.sender, text: msg.text, sentAt: msg.sentAt.toISOString() },
  });
}

export async function generateGreeting(convId: string, config: AiConfig): Promise<void> {
  try {
    // Brief pause so the greeting doesn't appear literally instantaneously,
    // which reads as canned rather than answered.
    await new Promise((r) => setTimeout(r, 800));
    const appName = config.appName ?? "Support";
    const prompt =
      config.greetingPrompt ??
      `A merchant just started a support chat. Send a short, friendly greeting introducing yourself as the ${appName} AI assistant and ask how you can help. Keep it under 40 words.`;
    await streamAndSave(convId, [{ role: "user", content: prompt }], 128, config);
  } catch (err) {
    console.error("[Chat/AI] greeting failed:", err);
  }
}

export async function generateAiReply(
  conv: { id: string; messages: { sender: string; text: string }[] },
  config: AiConfig,
): Promise<void> {
  try {
    const history = conv.messages.slice(-10);
    const mapped: AiMessage[] = history.map((m) => ({
      role: m.sender === "MERCHANT" ? "user" : "assistant",
      content: m.text,
    }));

    // Most chat APIs reject consecutive same-role turns, and require the
    // conversation to open with a user turn — collapse runs, then drop any
    // leading assistant messages (e.g. the AI greeting).
    const normalized: AiMessage[] = [];
    for (const msg of mapped) {
      const last = normalized[normalized.length - 1];
      if (last && last.role === msg.role) last.content = `${last.content}\n${msg.content}`;
      else normalized.push({ ...msg });
    }
    while (normalized.length > 0 && normalized[0].role !== "user") normalized.shift();
    if (normalized.length === 0) return;

    await new Promise((r) => setTimeout(r, 1200));
    await streamAndSave(conv.id, normalized, 512, config);
  } catch (err) {
    console.error("[Chat/AI] reply failed:", err);
  }
}
