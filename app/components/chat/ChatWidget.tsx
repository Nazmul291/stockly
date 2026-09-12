import { useState, useEffect, useRef, useCallback } from "react";
import { ChatMarkdown } from "./ChatMarkdown";

// Floating support-chat bubble, mounted once in app.tsx for the whole
// embedded admin. Talks to /api/chat (REST) and /api/chat-stream (SSE).
//
// Rendered inline rather than through a portal: unlike the PO modals, this
// isn't triggered from inside a <table>, and Shopify's app frame already
// provides a normal stacking context at this level.

type Message = { id: string; sender: string; text: string; sentAt: string };
type Conversation = { id: string; status: string; messages: Message[] };

const ACCENT = "#00857a";

export function ChatWidget({ shop }: { shop: string }) {
  const [open, setOpen] = useState(false);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  // Text of an in-flight AI reply, rendered as a live "typing" bubble until
  // stream_done replaces it with the persisted message.
  const [streaming, setStreaming] = useState("");
  // Whether the assistant is composing. Set optimistically from the send
  // response and corrected by ai_typing events from the server.
  const [aiTyping, setAiTyping] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Pull any already-open conversation as soon as the widget is opened, so
  // reloading the page doesn't lose the thread.
  useEffect(() => {
    if (!open || conversation || !shop) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/chat?shop=${encodeURIComponent(shop)}`);
        const data = await res.json();
        if (cancelled || !data.conversation) return;
        setConversation(data.conversation);
        setMessages(data.conversation.messages ?? []);
      } catch {
        // Non-fatal: the merchant can still press "Start chat".
      }
    })();
    return () => { cancelled = true; };
  }, [open, conversation, shop]);

  // Live updates for this conversation only (the endpoint filters by id).
  useEffect(() => {
    if (!conversation?.id || !shop) return;
    const src = new EventSource(
      `/api/chat-stream?shop=${encodeURIComponent(shop)}&conversationId=${encodeURIComponent(conversation.id)}`,
    );
    src.onmessage = (e) => {
      let event: Record<string, unknown>;
      try {
        event = JSON.parse(e.data);
      } catch {
        return;
      }
      switch (event.type) {
        case "ai_typing":
          setAiTyping(event.active as boolean);
          break;
        case "new_message": {
          const msg = event.message as Message;
          // Any reply landing means the wait is over — including one typed by
          // a human agent, who produces no ai_typing event at all.
          if (msg.sender !== "MERCHANT") setAiTyping(false);
          // The merchant's own message is already on screen from the POST
          // response — dedupe by id so it doesn't appear twice.
          setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
          break;
        }
        case "stream_chunk":
          // Real text is arriving; the dots have done their job.
          setAiTyping(false);
          setStreaming((prev) => prev + (event.chunk as string));
          break;
        case "stream_done": {
          const msg = event.message as Message;
          setAiTyping(false);
          setStreaming("");
          setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
          break;
        }
        case "conversation_ended":
          setAiTyping(false);
          setConversation((prev) => (prev ? { ...prev, status: "ENDED" } : prev));
          break;
      }
    };
    return () => src.close();
  }, [conversation?.id, shop]);

  // Backstop. The server closes the indicator in a finally block, so this
  // only fires if that event never arrives — a dropped SSE frame, or the tab
  // waking from sleep mid-reply. Better a lost indicator than dots that spin
  // forever.
  useEffect(() => {
    if (!aiTyping) return;
    const timer = setTimeout(() => setAiTyping(false), 45_000);
    return () => clearTimeout(timer);
  }, [aiTyping]);

  // Keep the newest message in view, including while a reply streams in.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, streaming, aiTyping]);

  const post = useCallback(async (body: Record<string, unknown>) => {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shop, ...body }),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Request failed");
    return res.json();
  }, [shop]);

  async function startChat() {
    setBusy(true);
    setError(null);
    try {
      const data = await post({ action: "start" });
      if (data.aiReplyPending) setAiTyping(true);
      setConversation(data.conversation);
      setMessages(data.conversation?.messages ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't start the chat.");
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    const text = input.trim();
    if (!text || !conversation || busy) return;
    setInput("");
    setBusy(true);
    setError(null);
    try {
      const data = await post({ action: "message", conversationId: conversation.id, text });
      if (data.conversation?.messages) setMessages(data.conversation.messages);
      // The server says whether a reply is actually coming, so the dots never
      // appear for a conversation a human has taken over.
      if (data.aiReplyPending) setAiTyping(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Message didn't send.");
      setInput(text); // don't lose what they typed
    } finally {
      setBusy(false);
    }
  }

  async function endChat() {
    if (!conversation) return;
    setBusy(true);
    try {
      await post({ action: "end", conversationId: conversation.id });
      setConversation(null);
      setMessages([]);
      setStreaming("");
      setAiTyping(false);
    } catch {
      setError("Couldn't end the chat.");
    } finally {
      setBusy(false);
    }
  }

  const isEnded = conversation?.status === "ENDED";

  if (!open) {
    return (
      <button
        type="button"
        className="no-print stockly-chat-widget"
        onClick={() => setOpen(true)}
        aria-label="Open support chat"
        style={{
          position: "fixed", right: 20, bottom: 20, zIndex: 999,
          width: 56, height: 56, borderRadius: "50%", border: "none",
          background: ACCENT, color: "#fff", cursor: "pointer",
          boxShadow: "0 6px 20px rgba(0,0,0,0.22)",
          display: "flex", alignItems: "center", justifyContent: "center",
        }}
      >
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
        </svg>
      </button>
    );
  }

  return (
    <div
      className="no-print stockly-chat-widget"
      style={{
        position: "fixed", right: 20, bottom: 20, zIndex: 999,
        width: 348, maxWidth: "calc(100vw - 40px)", height: 520, maxHeight: "calc(100vh - 40px)",
        background: "#fff", borderRadius: 12, overflow: "hidden",
        display: "flex", flexDirection: "column",
        boxShadow: "0 20px 60px rgba(0,0,0,0.25)",
        fontFamily: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
      }}
    >
      <div style={{ background: ACCENT, color: "#fff", padding: "14px 16px", display: "flex", alignItems: "center", justifyContent: "space-between", flexShrink: 0 }}>
        <div>
          <div style={{ fontWeight: 700, fontSize: 15 }}>Support Chat</div>
          <div style={{ fontSize: 12, opacity: 0.85 }}>
            {conversation && !isEnded ? "We'll reply here" : "Start a conversation"}
          </div>
        </div>
        <button type="button" onClick={() => setOpen(false)} aria-label="Close support chat"
          style={{ background: "none", border: "none", color: "#fff", fontSize: 20, lineHeight: 1, cursor: "pointer", padding: 4 }}>
          ✕
        </button>
      </div>

      <div ref={scrollRef} style={{ flex: 1, overflowY: "auto", padding: 16, background: "#fafafa" }}>
        {!conversation ? (
          <div style={{ textAlign: "center", paddingTop: 60 }}>
            <div style={{ fontSize: 34, marginBottom: 10 }}>💬</div>
            <p style={{ margin: "0 0 6px", fontWeight: 700, fontSize: 15, color: "#111827" }}>How can we help?</p>
            <p style={{ margin: "0 0 18px", fontSize: 13, color: "#6b7280" }}>
              Start a chat and we&apos;ll get back to you as soon as possible.
            </p>
            <button type="button" onClick={startChat} disabled={busy}
              style={{ padding: "10px 22px", borderRadius: 8, border: "none", background: busy ? "#9ca3af" : ACCENT, color: "#fff", fontSize: 14, fontWeight: 600, cursor: busy ? "not-allowed" : "pointer" }}>
              {busy ? "Starting…" : "Start chat"}
            </button>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {messages.map((m) => <Bubble key={m.id} sender={m.sender} text={m.text} />)}
            {streaming && <Bubble sender="BOT" text={streaming} typing />}
            {aiTyping && !streaming && <TypingBubble />}
            {isEnded && (
              <p style={{ textAlign: "center", fontSize: 12, color: "#9ca3af", margin: "8px 0 0" }}>
                This conversation has ended.
              </p>
            )}
          </div>
        )}
      </div>

      {error && (
        <div style={{ background: "#fee2e2", color: "#991b1b", fontSize: 12, padding: "8px 16px", flexShrink: 0 }}>{error}</div>
      )}

      {conversation && !isEnded && (
        <div style={{ borderTop: "1px solid #f0f0f0", padding: 10, display: "flex", gap: 8, alignItems: "center", flexShrink: 0 }}>
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
            placeholder="Type a message…"
            aria-label="Message"
            style={{ flex: 1, border: "1px solid #e5e7eb", borderRadius: 20, padding: "9px 14px", fontSize: 13, outline: "none" }}
          />
          <button type="button" onClick={send} disabled={busy || !input.trim()} aria-label="Send message"
            style={{ width: 36, height: 36, borderRadius: "50%", border: "none", flexShrink: 0, background: busy || !input.trim() ? "#d1d5db" : ACCENT, color: "#fff", cursor: busy || !input.trim() ? "not-allowed" : "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="m22 2-7 20-4-9-9-4 20-7z" />
            </svg>
          </button>
        </div>
      )}

      {conversation && !isEnded && (
        <button type="button" onClick={endChat} disabled={busy}
          style={{ background: "none", border: "none", borderTop: "1px solid #f6f6f6", color: "#9ca3af", fontSize: 11.5, padding: "7px 0", cursor: "pointer", flexShrink: 0 }}>
          End conversation
        </button>
      )}
    </div>
  );
}

// Three pulsing dots in an assistant-styled bubble, shown while a reply is
// being composed. Keyframes are injected inline because this widget renders
// on the storefront with no stylesheet of its own.
function TypingBubble() {
  return (
    <div style={{ display: "flex", justifyContent: "flex-start" }}>
      <style>{`@keyframes sa-chat-dot{0%,80%,100%{opacity:.25;transform:translateY(0)}40%{opacity:1;transform:translateY(-3px)}}`}</style>
      <div style={{ maxWidth: "82%" }}>
        <div style={{ fontSize: 10.5, color: "#9ca3af", marginBottom: 3, fontWeight: 600 }}>Assistant</div>
        <div
          // Screen readers get a word, not three decorative dots.
          role="status"
          aria-label="Assistant is typing"
          style={{
            background: "#fff",
            border: "1px solid #ececec",
            borderRadius: 12,
            padding: "11px 14px",
            display: "flex",
            gap: 4,
            alignItems: "center",
            width: "fit-content",
          }}
        >
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              style={{
                width: 6,
                height: 6,
                borderRadius: "50%",
                background: "#9ca3af",
                display: "inline-block",
                animation: "sa-chat-dot 1.4s infinite ease-in-out",
                animationDelay: `${i * 0.16}s`,
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function Bubble({ sender, text, typing }: { sender: string; text: string; typing?: boolean }) {
  const mine = sender === "MERCHANT";
  const label = sender === "ADMIN" ? "Support" : sender === "BOT" ? "Assistant" : null;
  // Only assistant replies are parsed as Markdown. What a merchant or an
  // agent types is shown exactly as they typed it — someone writing "2 * 3 *
  // 4" in a support chat means asterisks, not italics.
  const isBot = sender === "BOT";
  return (
    <div style={{ display: "flex", justifyContent: mine ? "flex-end" : "flex-start" }}>
      <div style={{ maxWidth: "82%" }}>
        {label && <div style={{ fontSize: 10.5, color: "#9ca3af", marginBottom: 3, fontWeight: 600 }}>{label}</div>}
        <div
          style={{
            background: mine ? ACCENT : "#fff",
            color: mine ? "#fff" : "#111827",
            border: mine ? "none" : "1px solid #ececec",
            borderRadius: 12,
            padding: "9px 12px",
            fontSize: 13,
            lineHeight: 1.5,
            // The Markdown renderer emits real paragraphs and lists, so
            // pre-wrap on top of it would double every blank line.
            whiteSpace: isBot ? "normal" : "pre-wrap",
            wordBreak: "break-word",
          }}
        >
          {isBot ? <ChatMarkdown text={text} /> : text}
          {typing && <span style={{ opacity: 0.5 }}>▍</span>}
        </div>
      </div>
    </div>
  );
}
