import type { LoaderFunctionArgs, ActionFunctionArgs } from "react-router";
import prisma from "../db.server";
import { chatEvents } from "../lib/chat-events.server";
import { pickLeastLoadedAgent, isAgentOnline } from "../lib/admin-auth.server";
import { sendNewChatNotification, sendChatTranscript } from "../lib/chat-mailer.server";
import {
  getOpenConversation, getConversationById, createConversation, addMessage, endConversation,
  serializeConversation, generateGreeting, generateAiReply, aiEnabled, type AiConfig,
} from "../lib/chat.server";

// Merchant-facing chat endpoint, called by ChatWidget inside the embedded app.
// Request/response shapes are unchanged from the previous package-backed
// implementation so the widget contract stays stable.
//
// Auth note: identity here is the shop domain, validated against an installed
// Session row below. This isn't an authenticated admin route — it's reachable
// from the embedded app frame, same as before.

const aiConfig = (): AiConfig => ({
  accessToken: process.env.AI_ACCESS_TOKEN,
  baseUrl: process.env.AI_BASE_URL,
  appName: "Stock Alert",
});

// A chat may only be opened for a shop that still has the app installed.
async function requireInstalledShop(shopDomain: string) {
  return prisma.session.findUnique({ where: { shop: shopDomain } });
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const shopDomain = new URL(request.url).searchParams.get("shop");
  if (!shopDomain) return Response.json({ error: "Missing shop" }, { status: 400 });

  const shop = await requireInstalledShop(shopDomain);
  if (!shop) return Response.json({ error: "Shop not found" }, { status: 404 });

  const conv = await getOpenConversation(shopDomain);
  return Response.json({ conversation: conv ? serializeConversation(conv) : null });
};

type ChatActionBody = {
  shop?: string;
  action?: "start" | "message" | "end";
  conversationId?: string;
  text?: string;
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const body = (await request.json().catch(() => null)) as ChatActionBody | null;
  if (!body?.shop) return Response.json({ error: "Missing shop" }, { status: 400 });

  const shopId = body.shop;
  const shop = await requireInstalledShop(shopId);
  if (!shop) return Response.json({ error: "Shop not found" }, { status: 404 });

  // ── Open (or re-join) a conversation ──
  if (body.action === "start") {
    const existing = await getOpenConversation(shopId);
    if (existing) return Response.json({ conversation: serializeConversation(existing) });

    const agent = await pickLeastLoadedAgent(prisma.adminUser);
    const conv = await createConversation(shopId, shop.email ?? null);

    if (agent) {
      try {
        await prisma.chatConversation.update({ where: { id: conv.id }, data: { assignedToId: agent.id } });
      } catch (err) {
        // Assignment is best-effort — an unassigned chat still reaches the
        // inbox, so this must not fail the merchant's request.
        console.error("[Chat] Failed to assign agent:", err);
      }
    }

    const appUrl = process.env.SHOPIFY_APP_URL ?? "";
    sendNewChatNotification({
      shopId,
      conversationId: conv.id,
      adminInboxUrl: `${appUrl}/admin/support`,
      assignedTo: agent?.username ?? null,
    }).catch((err) => console.error("[Chat] Notification email failed:", err));

    // Only let the AI greet when no human is actually around to answer.
    if (!isAgentOnline(agent?.lastSeenAt) && aiEnabled(aiConfig())) {
      generateGreeting(conv.id, aiConfig()).catch((err) => console.error("[Chat] Greeting error:", err));
    }

    const serialized = serializeConversation(conv);
    chatEvents.emit("new_conversation", {
      type: "new_conversation",
      conversation: {
        ...serialized,
        assignedToId: agent?.id ?? null,
        assignedTo: agent ? { username: agent.username } : null,
      },
    });
    return Response.json({ conversation: serialized });
  }

  // ── Merchant sends a message ──
  if (body.action === "message" && body.conversationId && body.text?.trim()) {
    const msg = await addMessage(body.conversationId, "MERCHANT", body.text.trim());
    chatEvents.emit("new_message", {
      type: "new_message",
      conversationId: body.conversationId,
      message: { id: msg.id, sender: msg.sender, text: msg.text, sentAt: msg.sentAt.toISOString() },
    });

    const conv = await getConversationById(body.conversationId);
    let agentOnline = false;
    if (conv?.assignedToId) {
      const agent = await prisma.adminUser.findUnique({ where: { id: conv.assignedToId } });
      agentOnline = isAgentOnline(agent?.lastSeenAt);
    }
    if (conv && !agentOnline && aiEnabled(aiConfig())) {
      generateAiReply(conv, aiConfig()).catch((err) => console.error("[Chat] AI reply error:", err));
    }
    return Response.json({ conversation: conv ? serializeConversation(conv) : null });
  }

  // ── Merchant ends the chat ──
  if (body.action === "end" && body.conversationId) {
    const conv = await endConversation(body.conversationId);
    const serialized = serializeConversation(conv);
    chatEvents.emit("conversation_ended", {
      type: "conversation_ended",
      conversationId: conv.id,
      conversation: serialized,
    });
    if (conv.merchantEmail) {
      sendChatTranscript({
        merchantEmail: conv.merchantEmail,
        shopId,
        messages: conv.messages ?? [],
        startedAt: conv.startedAt,
        endedAt: conv.endedAt,
      }).catch((err) => console.error("[Chat] Transcript email failed:", err));
    }
    return Response.json({ ended: true, conversation: serialized });
  }

  return Response.json({ error: "Invalid action" }, { status: 400 });
};
