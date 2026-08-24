import type { LoaderFunctionArgs, ActionFunctionArgs } from "react-router";
import { useLoaderData, useFetcher, useRevalidator } from "react-router";
import { useState, useEffect, useRef } from "react";
import prisma from "../db.server";
import { requireAdmin } from "../lib/admin-auth.server";
import { chatEvents } from "../lib/chat-events.server";
import { addMessage, endConversation, getAllConversations, serializeConversation, markHumanTakeover } from "../lib/chat.server";
import { AdminCard, AdminButton, adminInput, ADMIN_ACCENT } from "../components/admin/AdminUI";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const me = await requireAdmin(request);
  const conversations = await getAllConversations(50);
  return {
    me,
    conversations: conversations.map((c) => ({
      ...serializeConversation(c),
      assignedTo: c.assignedTo?.username ?? null,
    })),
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
    // Claiming is an explicit "I've got this" — same effect as replying.
    await markHumanTakeover(conversationId);
    await prisma.chatConversation.update({ where: { id: conversationId }, data: { assignedToId: me.id } });
    return { success: true };
  }

  if (intent === "end") {
    const conv = await endConversation(conversationId);
    chatEvents.emit("conversation_ended", {
      type: "conversation_ended",
      conversationId,
      conversation: serializeConversation(conv),
    });
    return { success: true };
  }

  return { error: "Unknown action." };
};

type Conv = ReturnType<typeof useLoaderData<typeof loader>>["conversations"][number];

export default function AdminSupport() {
  const { me, conversations } = useLoaderData<typeof loader>();
  const revalidator = useRevalidator();
  const [selectedId, setSelectedId] = useState<string | null>(conversations[0]?.id ?? null);
  const fetcher = useFetcher<{ success?: boolean; error?: string }>();
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  const selected: Conv | undefined = conversations.find((c) => c.id === selectedId) ?? conversations[0];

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

      {conversations.length === 0 ? (
        <AdminCard><p style={{ margin: 0, fontSize: 13, color: "#9ca3af" }}>No conversations yet.</p></AdminCard>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "300px 1fr", gap: 16, alignItems: "start" }}>
          {/* Conversation list */}
          <div style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 10, overflow: "hidden", maxHeight: "70vh", overflowY: "auto" }}>
            {conversations.map((c) => {
              const isSel = c.id === selected?.id;
              const last = c.messages[c.messages.length - 1];
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedId(c.id)}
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
                    {last ? `${last.sender === "MERCHANT" ? "" : "↩ "}${last.text}` : "No messages yet"}
                  </div>
                  <div style={{ fontSize: 10.5, color: "#9ca3af", marginTop: 3 }}>
                    {c.assignedTo ? `Assigned: ${c.assignedTo}` : "Unassigned"} · {new Date(c.startedAt).toLocaleDateString()}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Transcript + reply */}
          {selected && (
            <div style={{ background: "#fff", border: "1px solid #e5e7eb", borderRadius: 10, display: "flex", flexDirection: "column", height: "70vh" }}>
              <div style={{ padding: "12px 16px", borderBottom: "1px solid #f3f4f6", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14, color: "#111827" }}>{selected.shopId}</div>
                  <div style={{ fontSize: 11.5, color: "#6b7280" }}>
                    {selected.merchantEmail ?? "No email on file"} · {selected.assignedTo ?? "Unassigned"}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  {selected.assignedTo !== me.username && (
                    <AdminButton variant="secondary" small onClick={() => submit("claim")}>Claim</AdminButton>
                  )}
                  {selected.status === "OPEN" && (
                    <AdminButton variant="danger" small onClick={() => submit("end")}>End chat</AdminButton>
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
                          <div style={{
                            background: fromUs ? ADMIN_ACCENT : "#fff",
                            color: fromUs ? "#fff" : "#111827",
                            border: fromUs ? "none" : "1px solid #ececec",
                            borderRadius: 10, padding: "9px 12px", fontSize: 13, lineHeight: 1.5,
                            whiteSpace: "pre-wrap", wordBreak: "break-word",
                          }}>
                            {m.text}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {selected.status === "OPEN" ? (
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
                    placeholder="Reply to the merchant…"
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
              ) : (
                <div style={{ borderTop: "1px solid #f3f4f6", padding: 12, textAlign: "center", fontSize: 12, color: "#9ca3af" }}>
                  This conversation has ended.
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}
