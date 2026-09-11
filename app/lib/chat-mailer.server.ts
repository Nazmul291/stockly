import { Resend } from "resend";

// Support-chat emails: a heads-up to the support inbox when a merchant opens
// a chat, and a transcript to the merchant when it ends.
// Uses Resend HTTP API (port 443) instead of SMTP — immune to VPS firewall
// blocks on ports 465/587 that are common on cloud servers.
const resend = new Resend(process.env.RESEND_API_KEY);
const FROM = `Support Chat <stockly@nazmulcodes.org>`;

export async function sendNewChatNotification(opts: {
  shopId: string;
  conversationId: string;
  adminInboxUrl: string;
  assignedTo: string | null;
}): Promise<void> {
  const to = process.env.SUPPORT_EMAIL;
  // Nothing to notify — bail rather than throwing into a fire-and-forget path.
  if (!to) return;

  const assignLine = opts.assignedTo
    ? `Assigned to: ${opts.assignedTo}`
    : "No active support agents — please check the inbox.";

  await resend.emails.send({
    from: FROM,
    to,
    subject: `New support chat from ${opts.shopId}`,
    text: `${opts.shopId} started a support chat.\n${assignLine}\n\nView: ${opts.adminInboxUrl}`,
    html: `<p><strong>${opts.shopId}</strong> started a support chat.</p><p>${assignLine}</p><p><a href="${opts.adminInboxUrl}">Open inbox →</a></p>`,
  });
}

export async function sendChatTranscript(opts: {
  merchantEmail: string;
  shopId: string;
  messages: { sender: string; text: string }[];
  startedAt: Date;
  endedAt: Date | null;
}): Promise<void> {
  const label = (sender: string) =>
    sender === "MERCHANT" ? "You" : sender === "BOT" ? "Assistant" : "Support";
  const lines = opts.messages.map((m) => `[${label(m.sender)}] ${m.text}`).join("\n");
  const htmlLines = opts.messages
    .map((m) => `<p><strong>${label(m.sender)}:</strong> ${escapeHtml(m.text)}</p>`)
    .join("");

  await resend.emails.send({
    from: FROM,
    to: opts.merchantEmail,
    subject: "Your support chat transcript",
    text: `Support chat transcript for ${opts.shopId}:\n\n${lines}\n\nStarted: ${opts.startedAt.toISOString()}\nEnded: ${opts.endedAt?.toISOString() ?? ""}`,
    html: `<h2>Support chat transcript</h2>${htmlLines}<hr/><p style="color:#6d7175;font-size:12px">Started: ${opts.startedAt.toLocaleString()} — Ended: ${opts.endedAt?.toLocaleString() ?? ""}</p>`,
  });
}

// Message text is merchant-supplied and lands in an HTML email — escape it
// rather than interpolating raw.
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
