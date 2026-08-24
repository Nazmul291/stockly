import type { ChatSender } from "@prisma/client";
import prisma from "../db.server";
import { chatEvents } from "./chat-events.server";
import { geminiEnabled, generateSupportReply, type ChatTurn } from "./gemini.server";
import { planChatRetention, type RetentionCandidate } from "./chat-retention";

// ── Conversation / message access ────────────────────────────────────────────

// Message ordering carries an id tiebreaker throughout this file. Two
// messages written in the same millisecond — a merchant question and the
// greeting that follows it, say — tie on sentAt, and Postgres is then free to
// return them in either order. Measured, not theoretical: 1 in 25 rows came
// back with the wrong "latest message" preview before this. cuid ids increase
// with creation time, so they break the tie the way a clock would.
export async function getOpenConversation(shopId: string) {
  return prisma.chatConversation.findFirst({
    where: { shopId, status: "OPEN" },
    include: { messages: { orderBy: [{ sentAt: "asc" }, { id: "asc" }] } },
  });
}

export async function getConversationById(id: string) {
  return prisma.chatConversation.findUnique({
    where: { id },
    include: { messages: { orderBy: [{ sentAt: "asc" }, { id: "asc" }] } },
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
    include: { messages: { orderBy: [{ sentAt: "asc" }, { id: "asc" }] } },
  });
}

export async function getAllConversations(limit = 50) {
  return prisma.chatConversation.findMany({
    include: { messages: { orderBy: [{ sentAt: "asc" }, { id: "asc" }] }, assignedTo: { select: { username: true } } },
    orderBy: { startedAt: "desc" },
    take: limit,
  });
}

// List view: everything the sidebar renders and nothing more. In particular
// only the *newest* message per conversation, for the preview line — pulling
// full transcripts here is what would make Load more expensive, since the
// inbox refetches on every chat event.
export async function getConversationSummaries(limit: number, skip = 0) {
  return prisma.chatConversation.findMany({
    orderBy: { startedAt: "desc" },
    take: limit,
    skip,
    select: {
      id: true,
      shopId: true,
      status: true,
      startedAt: true,
      assignedToId: true,
      assignedTo: { select: { username: true } },
      messages: { orderBy: [{ sentAt: "desc" }, { id: "desc" }], take: 1, select: { sender: true, text: true } },
    },
  });
}

export async function countConversations(): Promise<number> {
  return prisma.chatConversation.count();
}

// Detail view: the full transcript, for the one conversation on screen.
export async function getConversationForAgent(id: string) {
  return prisma.chatConversation.findUnique({
    where: { id },
    include: {
      messages: { orderBy: [{ sentAt: "asc" }, { id: "asc" }] },
      assignedTo: { select: { username: true } },
    },
  });
}

// ── Retention ────────────────────────────────────────────────────────────────

// Applies the retention policy. Messages go with their conversation via the
// onDelete: Cascade on ChatMessage, so this doesn't delete them separately.
export async function purgeExpiredConversations(now = new Date()) {
  // Only the two columns the decision needs. The nested take: 1 gives each
  // conversation's newest message timestamp without loading any message text.
  const rows = await prisma.chatConversation.findMany({
    select: {
      id: true,
      startedAt: true,
      messages: { select: { sentAt: true }, orderBy: { sentAt: "desc" }, take: 1 },
    },
  });

  const candidates: RetentionCandidate[] = rows.map((r) => ({
    id: r.id,
    lastActivityAt: r.messages[0]?.sentAt ?? r.startedAt,
  }));

  const plan = planChatRetention(candidates, now);
  if (plan.purgeIds.length === 0) return plan;

  // Chunked: a single IN list with thousands of ids risks blowing past
  // Postgres' parameter limit on the first run against a long-lived install.
  const CHUNK = 500;
  for (let i = 0; i < plan.purgeIds.length; i += CHUNK) {
    await prisma.chatConversation.deleteMany({
      where: { id: { in: plan.purgeIds.slice(i, i + CHUNK) } },
    });
  }
  return plan;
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

// ── Claim / release ──────────────────────────────────────────────────────────

export type ClaimOutcome = { ok: true } | { ok: false; error: string };

async function currentHolder(conversationId: string) {
  return prisma.chatConversation.findUnique({
    where: { id: conversationId },
    select: { assignedTo: { select: { id: true, username: true } } },
  });
}

// Take exclusive ownership of a conversation.
//
// The `assignedToId: null` in the WHERE clause is what makes this safe, and
// it is the whole point: two agents pressing Claim in the same second both
// run this UPDATE, but only one of them matches a row. The loser sees
// count 0 and is told who won. Reading the row first and writing second
// would let both through and put two agents in one chat.
export async function claimConversation(conversationId: string, adminId: string): Promise<ClaimOutcome> {
  const claimed = await prisma.chatConversation.updateMany({
    where: { id: conversationId, assignedToId: null },
    data: { assignedToId: adminId },
  });
  if (claimed.count > 0) return { ok: true };

  // No row matched — someone holds it, we already hold it, or the id is bad.
  const conv = await currentHolder(conversationId);
  if (!conv) return { ok: false, error: "Conversation not found." };
  // Re-claiming our own chat is a no-op, not an error: a double-click or a
  // stale tab shouldn't produce a scary message.
  if (conv.assignedTo?.id === adminId) return { ok: true };
  return { ok: false, error: `Already claimed by ${conv.assignedTo?.username ?? "another agent"}.` };
}

// Hand the conversation back to the pool. The merchant's chat stays OPEN and
// the transcript is untouched — this ends the *assignment*, not the chat, so
// another agent can pick it up later.
//
// Scoped to the holder so one agent can't quietly drop another's chat. An
// ADMIN can force it, because otherwise a conversation claimed by someone
// who then leaves for the day would stay locked with nobody able to take it.
export async function releaseConversation(
  conversationId: string,
  adminId: string,
  isAdmin: boolean,
): Promise<ClaimOutcome> {
  const released = await prisma.chatConversation.updateMany({
    where: {
      id: conversationId,
      ...(isAdmin ? { NOT: { assignedToId: null } } : { assignedToId: adminId }),
    },
    data: { assignedToId: null },
  });
  if (released.count > 0) return { ok: true };

  const conv = await currentHolder(conversationId);
  if (!conv) return { ok: false, error: "Conversation not found." };
  if (!conv.assignedTo) return { ok: true }; // already unassigned
  return { ok: false, error: `Held by ${conv.assignedTo.username} — only they or an admin can release it.` };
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
// Announces that the assistant is (or is no longer) composing a reply.
function setAiTyping(conversationId: string, active: boolean): void {
  chatEvents.emit("ai_typing", { type: "ai_typing", conversationId, active });
}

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
  let typing = false;
  try {
    if (!geminiEnabled()) return;
    if (await isAiDisabled(convId)) return;
    setAiTyping(convId, true);
    typing = true;
    // Brief pause so the greeting doesn't land instantaneously, which reads
    // as canned rather than answered.
    await new Promise((r) => setTimeout(r, 800));
    const reply = await generateSupportReply([
      { role: "user", text: "I just opened a support chat. Greet me briefly and ask how you can help." },
    ]);
    if (reply) await emitReply(convId, reply);
  } catch (err) {
    console.error("[Chat/AI] greeting failed:", err);
  } finally {
    if (typing) setAiTyping(convId, false);
  }
}

export async function generateAiReply(
  conv: { id: string; messages: { sender: string; text: string }[] },
): Promise<void> {
  let typing = false;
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

    // Only from here on is a reply genuinely on its way, so this is the
    // earliest honest moment to show the merchant a typing indicator.
    setAiTyping(conv.id, true);
    typing = true;

    await new Promise((r) => setTimeout(r, 1200));
    // Re-check after the delay — an agent may have jumped in meanwhile.
    if (await isAiDisabled(conv.id)) return;

    const reply = await generateSupportReply(turns);
    if (reply) await emitReply(conv.id, reply);
  } catch (err) {
    console.error("[Chat/AI] reply failed:", err);
  } finally {
    // finally, not the happy path: generateSupportReply returns null on an
    // API failure and an agent taking over returns early, and in both cases
    // no message is ever emitted to clear the indicator.
    if (typing) setAiTyping(conv.id, false);
  }
}
