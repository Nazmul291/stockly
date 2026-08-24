import type { LoaderFunctionArgs, ActionFunctionArgs } from "react-router";
import { useLoaderData, useFetcher, useRevalidator, useSearchParams } from "react-router";
import { useState, useEffect, useRef } from "react";
import prisma from "../db.server";
import { requireAdmin } from "../lib/admin-auth.server";
import { chatEvents } from "../lib/chat-events.server";
import {
  addMessage, serializeConversation, markHumanTakeover,
  claimConversation, releaseConversation,
  getConversationSummaries, countConversations, getConversationForAgent,
} from "../lib/chat.server";
import { SUPPORT_PAGE_SIZE, parsePageLimit } from "../lib/support-inbox";
import { AdminCard, AdminButton, adminInput, ADMIN_ACCENT } from "../components/admin/AdminUI";
import { ChatMarkdown } from "../components/chat/ChatMarkdown";
import { toPlainText } from "../lib/markdown-lite";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const me = await requireAdmin(request);
  const url = new URL(request.url);

  // Page size lives in the URL rather than component state so the SSE-driven
  // revalidate keeps whatever the agent has loaded. Held in React state it
  // would snap back to the first 20 the moment any chat event arrived.
  const limit = parsePageLimit(url.searchParams.get("limit"));

  const [summaries, total] = await Promise.all([
    getConversationSummaries(limit),
    countConversations(),
  ]);

  // The transcript is fetched for the selected conversation only. Loading
  // every message of every listed conversation would make Load more steadily
  // more expensive, and the inbox refetches on each chat event.
  const selectedId = url.searchParams.get("c") ?? summaries[0]?.id ?? null;
  const selectedRow = selectedId ? await getConversationForAgent(selectedId) : null;

  return {
    me,
    total,
    limit,
    hasMore: total > summaries.length,
    conversations: summaries.map((c) => ({
      id: c.id,
      shopId: c.shopId,
      status: c.status,
      startedAt: c.startedAt.toISOString(),
      // The name is for display; the id is what the UI compares against to
      // decide whose chat this is. Comparing usernames would break the moment
      // two agents were renamed into each other's old handle.
      assignedTo: c.assignedTo?.username ?? null,
      assignedToId: c.assignedToId,
      lastMessage: c.messages[0] ? { sender: c.messages[0].sender, text: c.messages[0].text } : null,
    })),
    selected: selectedRow
      ? {
          ...serializeConversation(selectedRow),
          assignedTo: selectedRow.assignedTo?.username ?? null,
          assignedToId: selectedRow.assignedToId,
        }
      : null,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const me = await requireAdmin(request);
  const form = await request.formData();
  const intent = form.get("intent") as string;
  const conversationId = ((form.get("conversationId") as string) ?? "").trim();
  if (!conversationId) return { error: "Missing conversation." };

  if (intent === "reply") {
    const text = ((form.get("text") as string) ?? "").trim();
    if (!text) return { error: "Message is empty." };
    // Sending is gated on the same claim as the button, or "claimed" would be
    // a label rather than a lock: another agent could type into a chat
    // someone else is handling and the merchant would get two people
    // answering at once. Replying to a free chat claims it in the process.
    const claim = await claimConversation(conversationId, me.id);
    if (!claim.ok) return { error: claim.error };
    // A human is now in this conversation — permanently stand the AI down
    // before the message lands, so it can't answer alongside the agent.
    await markHumanTakeover(conversationId);
    const msg = await addMessage(conversationId, "ADMIN", text);
    // Push to the merchant's widget and any other open inbox.
    chatEvents.emit("new_message", {
      type: "new_message",
      conversationId,
      message: { id: msg.id, sender: msg.sender, text: msg.text, sentAt: msg.sentAt.toISOString() },
    });
    // Replying is the strongest possible "I'm here" signal — refresh the
    // heartbeat so the AI stays out of the way.
    await prisma.adminUser.update({ where: { id: me.id }, data: { lastSeenAt: new Date() } }).catch(() => {});
    return { success: true };
  }

  if (intent === "claim") {
    const res = await claimConversation(conversationId, me.id);
    if (!res.ok) return { error: res.error };
    // Claiming is an explicit "I've got this" — same effect as replying.
    await markHumanTakeover(conversationId);
    chatEvents.emit("conversation_assigned", {
      type: "conversation_assigned",
      conversationId,
      assignedToId: me.id,
      assignedTo: me.username,
    });
    return { success: true };
  }

  if (intent === "release") {
    const res = await releaseConversation(conversationId, me.id, me.role === "ADMIN");
    if (!res.ok) return { error: res.error };
    // Note what this deliberately does NOT do: it doesn't end the
    // conversation (the merchant's chat stays OPEN and the transcript is
    // intact), and it doesn't bring the AI back. Once a human has been in a
    // thread the bot stays out of it, even after the agent steps away —
    // an unclaimed chat waits for a person, it doesn't fall back to the bot.
    chatEvents.emit("conversation_assigned", {
      type: "conversation_assigned",
      conversationId,
      assignedToId: null,
      assignedTo: null,
    });
    return { success: true };
  }

  return { error: "Unknown action." };
};

export default function AdminSupport() {
  const { me, conversations, selected, hasMore, limit, total } = useLoaderData<typeof loader>();
  const revalidator = useRevalidator();
  const [searchParams, setSearchParams] = useSearchParams();
  const fetcher = useFetcher<{ success?: boolean; error?: string }>();
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  const selectedId = selected?.id ?? null;

  // Selection and page size both live in the URL: the loader needs them to
  // decide which transcript to fetch, and it keeps a chat deep-linkable.
  function setParam(key: string, value: string) {
    const next = new URLSearchParams(searchParams);
    next.set(key, value);
    setSearchParams(next, { preventScrollReset: true, replace: true });
  }

  // Who holds this chat drives the whole right-hand pane: which button shows,
  // and whether the composer is usable at all.
  const mine = !!selected && selected.assignedToId === me.id;
  const heldByOther = !!selected?.assignedToId && !mine;

  // One admin stream for the whole inbox — every chat event triggers a
  // revalidate, which is simpler and less bug-prone than surgically patching
  // local state, and the payload here is small.
  useEffect(() => {
    const src = new EventSource(`/api/chat-stream?type=admin&adminId=${encodeURIComponent(me.id)}`);
    src.onmessage = (e) => {
      let event: { type?: string };
      try {
        event = JSON.parse(e.data);
      } catch {
        return;
      }
      // Ignore transport noise; only real chat activity should refetch.
      if (event.type === "connected" || event.type === "ping" || event.type === "stream_chunk") return;
      revalidator.revalidate();
    };
    return () => src.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.id]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [selected?.messages.length, selectedId]);

  // Clear the box only once the reply has actually been accepted, so a
  // failed send doesn't silently discard what was typed.
  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.success) setDraft("");
  }, [fetcher.state, fetcher.data]);

  function submit(intent: string, extra: Record<string, string> = {}) {
    if (!selected) return;
    fetcher.submit({ intent, conversationId: selected.id, ...extra }, { method: "post" });
  }

  return (
    <>
      <h1 style={{ margin: "0 0 20px", fontSize: 20, fontWeight: 700, color: "#111827" }}>Support</h1>

      {/* Losing a claim race is a normal outcome, not a crash — but silence
          would leave the agent thinking the button did nothing. */}
      {fetcher.data?.error && (
        <div role="alert" style={{
          margin: "0 0 14px", padding: "9px 13px", borderRadius: 8, fontSize: 12.5,
          background: "#fef2f2", border: "1px solid #fecaca", color: "#991b1b",
        }}>
          {fetcher.data.error}
        </div>
      )}

      {conversations.length === 0 ? (
        <AdminCard><p style={{ margin: 0, fontSize: 13, color: "#9ca3af" }}>No conversations yet.</p></AdminCard>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "300px 1fr", gap: 16, alignItems: "start" }}>
          {/* Conversation list */}
          <div style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 10, overflow: "hidden", maxHeight: "70vh", overflowY: "auto" }}>
            {conversations.map((c) => {
              const isSel = c.id === selected?.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setParam("c", c.id)}
                  style={{
                    display: "block", width: "100%", textAlign: "left", border: "none",
                    borderBottom: "1px solid #f3f4f6", cursor: "pointer",
                    background: isSel ? "#eef0fb" : "#fff", padding: "11px 14px",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <span style={{ fontWeight: 600, fontSize: 13, color: "#111827", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {c.shopId}
                    </span>
                    <span style={{
                      fontSize: 10.5, fontWeight: 700, borderRadius: 20, padding: "2px 8px", flexShrink: 0,
                      background: c.status === "OPEN" ? "#d1fae5" : "#f3f4f6",
                      color: c.status === "OPEN" ? "#065f46" : "#6b7280",
                    }}>
                      {c.status}
                    </span>
                  </div>
                  <div style={{ fontSize: 11.5, color: "#6b7280", marginTop: 3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {/* One truncated line, so the markers are stripped
                        rather than rendered. */}
                    {c.lastMessage
                      ? `${c.lastMessage.sender === "MERCHANT" ? "" : "↩ "}${toPlainText(c.lastMessage.text)}`
                      : "No messages yet"}
                  </div>
                  <div style={{ fontSize: 10.5, color: "#9ca3af", marginTop: 3 }}>
                    {c.assignedTo ? `Assigned: ${c.assignedTo}` : "Unassigned"} · {new Date(c.startedAt).toLocaleDateString()}
                  </div>
                </button>
              );
            })}

            {/* Conversations run newest-first, so older history is downwards
                and the control belongs at the end of the list. */}
            {hasMore ? (
              <div style={{ padding: 10, textAlign: "center", borderTop: "1px solid #f3f4f6" }}>
                <AdminButton
                  variant="secondary"
                  small
                  disabled={revalidator.state !== "idle"}
                  onClick={() => setParam("limit", String(limit + SUPPORT_PAGE_SIZE))}
                >
                  {revalidator.state !== "idle" ? "Loading…" : "Load more"}
                </AdminButton>
                <div style={{ fontSize: 10.5, color: "#9ca3af", marginTop: 6 }}>
                  Showing {conversations.length} of {total}
                </div>
              </div>
            ) : (
              total > SUPPORT_PAGE_SIZE && (
                <div style={{ padding: 10, textAlign: "center", fontSize: 10.5, color: "#9ca3af" }}>
                  All {total} conversations loaded
                </div>
              )
            )}
          </div>

          {/* Transcript + reply */}
          {selected && (
            <div style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 10, display: "flex", flexDirection: "column", height: "70vh" }}>
              <div style={{ padding: "12px 16px", borderBottom: "1px solid #f3f4f6", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14, color: "#111827" }}>{selected.shopId}</div>
                  <div style={{ fontSize: 11.5, color: "#6b7280" }}>
                    {selected.merchantEmail ?? "No email on file"}
                    {" · "}
                    <span style={{ color: mine ? "#065f46" : heldByOther ? "#b45309" : "#6b7280", fontWeight: 600 }}>
                      {mine ? "You're handling this" : heldByOther ? `Claimed by ${selected.assignedTo}` : "Unclaimed"}
                    </span>
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  {/* Exactly one of these three states is ever true. */}
                  {!selected.assignedToId && (
                    <AdminButton variant="secondary" small onClick={() => submit("claim")}>Claim</AdminButton>
                  )}
                  {mine && (
                    <AdminButton
                      variant="danger"
                      small
                      title="Hands this chat back so another agent can claim it. The conversation stays open."
                      onClick={() => submit("release")}
                    >
                      End chat
                    </AdminButton>
                  )}
                  {/* Without an admin override a chat claimed by someone who
                      then goes offline would stay locked to them forever. */}
                  {heldByOther && me.role === "ADMIN" && (
                    <AdminButton
                      variant="secondary"
                      small
                      title={`Force ${selected.assignedTo} off this chat and return it to the pool.`}
                      onClick={() => submit("release")}
                    >
                      Force release
                    </AdminButton>
                  )}
                </div>
              </div>

              <div ref={scrollRef} style={{ flex: 1, overflowY: "auto", padding: 16, background: "#fafafa", display: "flex", flexDirection: "column", gap: 10 }}>
                {selected.messages.length === 0 ? (
                  <p style={{ fontSize: 13, color: "#9ca3af", margin: 0 }}>No messages yet.</p>
                ) : (
                  selected.messages.map((m) => {
                    // "Ours" = anything not from the merchant, so an AI reply
                    // sits on the support side of the thread.
                    const fromUs = m.sender !== "MERCHANT";
                    return (
                      <div key={m.id} style={{ display: "flex", justifyContent: fromUs ? "flex-end" : "flex-start" }}>
                        <div style={{ maxWidth: "78%" }}>
                          <div style={{ fontSize: 10.5, color: "#9ca3af", marginBottom: 3, textAlign: fromUs ? "right" : "left" }}>
                            {m.sender === "MERCHANT" ? "Merchant" : m.sender === "BOT" ? "Assistant" : "Support"}
                            {" · "}
                            {new Date(m.sentAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                          </div>
                          {/* The agent sees the assistant's replies rendered
                              the same way the merchant does, so what's on
                              their screen matches what's on the merchant's. */}
                          <div style={{
                            background: fromUs ? ADMIN_ACCENT : "#fff",
                            color: fromUs ? "#fff" : "#111827",
                            border: fromUs ? "none" : "1px solid #ececec",
                            borderRadius: 10, padding: "9px 12px", fontSize: 13, lineHeight: 1.5,
                            whiteSpace: m.sender === "BOT" ? "normal" : "pre-wrap",
                            wordBreak: "break-word",
                          }}>
                            {m.sender === "BOT" ? <ChatMarkdown text={m.text} /> : m.text}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {selected.status !== "OPEN" ? (
                <div style={{ borderTop: "1px solid #f3f4f6", padding: 12, textAlign: "center", fontSize: 12, color: "#9ca3af" }}>
                  This conversation has ended.
                </div>
              ) : heldByOther ? (
                <div style={{ borderTop: "1px solid #f3f4f6", padding: 12, textAlign: "center", fontSize: 12, color: "#9ca3af" }}>
                  {selected.assignedTo} is handling this chat.
                  {me.role === "ADMIN" ? " Force release it to take over." : ""}
                </div>
              ) : (
                <div style={{ borderTop: "1px solid #f3f4f6", padding: 12, display: "flex", gap: 8 }}>
                  <input
                    type="text"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && draft.trim()) {
                        e.preventDefault();
                        submit("reply", { text: draft.trim() });
                      }
                    }}
                    placeholder={mine ? "Reply to the merchant…" : "Reply (this claims the chat)…"}
                    aria-label="Reply"
                    style={{ ...adminInput, flex: 1 }}
                  />
                  <AdminButton
                    disabled={fetcher.state !== "idle" || !draft.trim()}
                    onClick={() => submit("reply", { text: draft.trim() })}
                  >
                    Send
                  </AdminButton>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}
