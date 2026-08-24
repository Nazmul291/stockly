import type { ChatSender } from "@prisma/client";
import prisma from "../db.server";
import { chatEvents } from "./chat-events.server";
import { geminiEnabled, generateSupportReply, type ChatTurn } from "./gemini.server";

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

// ── Human takeover ───────────────────────────────────────────────────────────

// Called the moment a human agent replies to or claims a conversation. From
// then on the AI never answers in that thread again.
//
// A persisted one-way flag, deliberately not the old "was an agent seen in the
// last 2 minutes?" check: that flapped, so an agent who stepped away
// mid-conversation would find the bot answering over the top of them.
export async function markHumanTakeover(conversationId: string): Promise<void> {
  await prisma.chatConversation.updateMany({
    where: { id: conversationId, aiDisabledAt: null },
    data: { aiDisabledAt: new Date() },
  });
}

export async function isAiDisabled(conversationId: string): Promise<boolean> {
  const conv = await prisma.chatConversation.findUnique({
    where: { id: conversationId },
    select: { aiDisabledAt: true },
  });
  return conv?.aiDisabledAt != null;
}

// ── AI replies ───────────────────────────────────────────────────────────────
// Backed by Gemini (gemini.server.ts), grounded in the cached support
// knowledge base. Everything below no-ops unless GEMINI_API_KEY is set, so the
// chat degrades to pure human support rather than breaking. The streaming
// protocol (stream_chunk -> stream_done) is what the widget renders as a
// typing response.

export function aiEnabled(): boolean {
  return geminiEnabled();
}

// One chat turn in Gemini's vocabulary: the merchant is "user", anything we
// said (bot or human agent) is "model".
function toGeminiTurns(messages: { sender: string; text: string }[]): ChatTurn[] {
  const mapped: ChatTurn[] = messages.map((m) => ({
    role: m.sender === "MERCHANT" ? "user" : "model",
    text: m.text,
  }));

  // Gemini rejects consecutive same-role turns and requires the conversation
  // to open on a user turn — collapse runs, then drop any leading model turns
  // (typically our own greeting).
  const normalized: ChatTurn[] = [];
  for (const turn of mapped) {
    const last = normalized[normalized.length - 1];
    if (last && last.role === turn.role) last.text = `${last.text}\n${turn.text}`;
    else normalized.push({ ...turn });
  }
  while (normalized.length > 0 && normalized[0].role !== "user") normalized.shift();
  return normalized;
}

// Emits a reply through the same stream_chunk -> stream_done protocol the
// widget already renders. Gemini's generateContent returns the whole reply at
// once, so this is a single chunk rather than a token-by-token stream — the
// widget handles both identically.
async function emitReply(convId: string, text: string): Promise<void> {
  const streamId = `${convId}-${Date.now()}`;
  chatEvents.emit("stream_chunk", { type: "stream_chunk", conversationId: convId, streamId, chunk: text });
  const msg = await prisma.chatMessage.create({ data: { conversationId: convId, sender: "BOT", text } });
  chatEvents.emit("stream_done", {
    type: "stream_done",
    conversationId: convId,
    streamId,
    message: { id: msg.id, sender: msg.sender, text: msg.text, sentAt: msg.sentAt.toISOString() },
  });
}

export async function generateGreeting(convId: string): Promise<void> {
  try {
    if (!geminiEnabled()) return;
    if (await isAiDisabled(convId)) return;
    // Brief pause so the greeting doesn't land instantaneously, which reads
    // as canned rather than answered.
    await new Promise((r) => setTimeout(r, 800));
    const reply = await generateSupportReply([
      { role: "user", text: "I just opened a support chat. Greet me briefly and ask how you can help." },
    ]);
    if (reply) await emitReply(convId, reply);
  } catch (err) {
    console.error("[Chat/AI] greeting failed:", err);
  }
}

export async function generateAiReply(
  conv: { id: string; messages: { sender: string; text: string }[] },
): Promise<void> {
  try {
    if (!geminiEnabled()) return;
    // The hard stop: once a human agent has taken this conversation over, the
    // AI stays out of it permanently. Re-checked here (not only at the call
    // site) so no future caller can bypass it.
    if (await isAiDisabled(conv.id)) return;

    // Last 10 turns is plenty of context for a support question and keeps the
    // per-request token count predictable.
    const turns = toGeminiTurns(conv.messages.slice(-10));
    if (turns.length === 0) return;

    await new Promise((r) => setTimeout(r, 1200));
    // Re-check after the delay — an agent may have jumped in meanwhile.
    if (await isAiDisabled(conv.id)) return;

    const reply = await generateSupportReply(turns);
    if (reply) await emitReply(conv.id, reply);
  } catch (err) {
    console.error("[Chat/AI] reply failed:", err);
  }
}
