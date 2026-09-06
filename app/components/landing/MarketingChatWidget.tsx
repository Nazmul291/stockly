import { useState, useEffect, useRef, useCallback } from "react";
import { ChatMarkdown } from "../chat/ChatMarkdown";

type Message = {
  id: string;
  role: "user" | "model";
  text: string;
  time: string;
};

const DEFAULT_PROMPTS = [
  "How does the 7-day free trial work?",
  "Does Stockly support Slack & Email alerts?",
  "How does the Reorder Planner calculate POs?",
  "Does it support multi-location inventory?",
];

const APP_STORE_URL = "https://apps.shopify.com/stock-alert-4";

export function MarketingChatWidget() {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([
    {
      id: "welcome-1",
      role: "model",
      text: "👋 Hi there! I'm **Stockly AI**, your inventory assistant.\n\nAsk me anything about real-time low stock alerts, Slack integrations, purchase orders, or our **7-day free trial**!",
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    },
  ]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [hasInteracted, setHasInteracted] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, []);

  useEffect(() => {
    if (isOpen) {
      scrollToBottom();
      setTimeout(() => inputRef.current?.focus(), 150);
    }
  }, [isOpen, messages, scrollToBottom]);

  const sendMessage = async (textToSend: string) => {
    const text = textToSend.trim();
    if (!text || isLoading) return;

    setHasInteracted(true);
    const userMsg: Message = {
      id: `user-${Date.now()}`,
      role: "user",
      text,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setIsLoading(true);

    try {
      const historyToSend = [...messages, userMsg].map((m) => ({
        role: m.role,
        text: m.text,
      }));

      const res = await fetch("/api/marketing-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: historyToSend }),
      });

      const data = await res.json();
      const replyText =
        data.reply ||
        `Stockly protects your Shopify store from stockouts with real-time alerts. [Start Free Trial](${APP_STORE_URL})`;

      const botMsg: Message = {
        id: `bot-${Date.now()}`,
        role: "model",
        text: replyText,
        time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      };

      setMessages((prev) => [...prev, botMsg]);
    } catch (err) {
      console.error("[MarketingChat] Request failed:", err);
      setMessages((prev) => [
        ...prev,
        {
          id: `bot-err-${Date.now()}`,
          role: "model",
          text: `Stockly monitors your inventory 24/7 with Email & Slack alerts and automated POs. [Install Stockly on Shopify](${APP_STORE_URL}) with a 7-day free trial!`,
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    sendMessage(input);
  };

  return (
    <div className="sa-marketingChatWrapper" aria-label="Stockly AI Pre-Sales Support">
      {/* Floating Trigger Button */}
      {!isOpen && (
        <button
          type="button"
          className="sa-chatTriggerBtn"
          onClick={() => setIsOpen(true)}
          aria-expanded={isOpen}
          aria-label="Open Stockly AI Assistant"
        >
          <img src="/stockly-ai-logo.png" alt="Stockly AI" width="22" height="22" style={{ objectFit: "contain" }} />
          <span className="sa-chatTriggerLabel">Ask Stockly AI</span>
          <span className="sa-chatTriggerBadge">Online</span>
        </button>
      )}

      {/* Chat Window Modal */}
      {isOpen && (
        <div className="sa-chatWindow" role="dialog" aria-modal="false" aria-label="Stockly AI Chat">
          {/* Header */}
          <div className="sa-chatHeader">
            <div className="sa-chatHeaderBrand">
              <div className="sa-chatHeaderAvatar">
                <img src="/stockly-ai-logo.png" alt="Stockly AI" width="28" height="28" style={{ objectFit: "contain" }} />
                <span className="sa-chatStatusDot" />
              </div>
              <div className="sa-chatHeaderText">
                <div className="sa-chatHeaderTitle">Stockly AI Assistant</div>
                <div className="sa-chatHeaderSub">Pre-Sales & FAQ Specialist</div>
              </div>
            </div>
            <div className="sa-chatHeaderActions">
              <a
                href={APP_STORE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="sa-chatHeaderInstallLink"
                title="Install Stockly on Shopify App Store"
              >
                7-Day Free Trial
              </a>
              <button
                type="button"
                className="sa-chatCloseBtn"
                onClick={() => setIsOpen(false)}
                aria-label="Close Chat"
              >
                ✕
              </button>
            </div>
          </div>

          {/* Messages Body */}
          <div className="sa-chatBody">
            <div className="sa-chatMessagesList">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`sa-chatMsg ${m.role === "user" ? "sa-chatMsgUser" : "sa-chatMsgBot"}`}
                >
                  {m.role === "model" && (
                    <div className="sa-chatMsgAvatar">
                      <img src="/stockly-ai-logo.png" alt="Stockly AI" width="20" height="20" style={{ objectFit: "contain" }} />
                    </div>
                  )}
                  <div className="sa-chatMsgBubble">
                    <div className="sa-chatMsgContent">
                      <ChatMarkdown text={m.text} />
                    </div>
                    <div className="sa-chatMsgTime">{m.time}</div>
                  </div>
                </div>
              ))}

              {isLoading && (
                <div className="sa-chatMsg sa-chatMsgBot">
                  <div className="sa-chatMsgAvatar">
                    <img src="/stockly-ai-logo.png" alt="Stockly AI" width="20" height="20" style={{ objectFit: "contain" }} />
                  </div>
                  <div className="sa-chatMsgBubble sa-chatTypingBubble">
                    <span className="sa-chatDot" />
                    <span className="sa-chatDot" />
                    <span className="sa-chatDot" />
                  </div>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Quick Suggestion Pills */}
            {!hasInteracted && (
              <div className="sa-chatPillsContainer">
                <div className="sa-chatPillsLabel">💡 Frequently Asked Questions:</div>
                <div className="sa-chatPillsList">
                  {DEFAULT_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      className="sa-chatPill"
                      onClick={() => sendMessage(prompt)}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Footer Input Area */}
          <div className="sa-chatFooter">
            <form onSubmit={handleSubmit} className="sa-chatInputForm">
              <input
                ref={inputRef}
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask about features, pricing, Slack alerts..."
                className="sa-chatInputField"
                disabled={isLoading}
              />
              <button
                type="submit"
                disabled={!input.trim() || isLoading}
                className="sa-chatSendBtn"
                aria-label="Send Message"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="22" y1="2" x2="11" y2="13" />
                  <polygon points="22 2 15 22 11 13 2 9 22 2" />
                </svg>
              </button>
            </form>
            <div className="sa-chatFooterCtaBar">
              <span>Ready to stop stockouts?</span>
              <a
                href={APP_STORE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="sa-chatFooterCtaLink"
              >
                Install Stockly (7-Day Trial) →
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
