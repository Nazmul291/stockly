import nodemailer from "nodemailer";

// Support-chat emails: a heads-up to the support inbox when a merchant opens
// a chat, and a transcript to the merchant when it ends.
//
// Prefers the EMAIL_* variables the rest of the app already uses for alert
// delivery (notifications.ts), falling back to the SMTP_* names the previous
// chat package expected — so this keeps working whichever set is configured
// in production, without needing an env change at deploy time.
function createTransporter() {
  const host = process.env.EMAIL_HOST ?? process.env.SMTP_HOST ?? "smtp.gmail.com";
  const port = parseInt(process.env.EMAIL_PORT ?? process.env.SMTP_PORT ?? "465", 10);
  const secureRaw = process.env.EMAIL_SECURE ?? process.env.SMTP_SECURE;
  return nodemailer.createTransport({
    host,
    port,
    // EMAIL_SECURE is opt-in ("true"), SMTP_SECURE was opt-out ("false").
    // Default to secure, which is correct for the 465 default above.
    secure: secureRaw === undefined ? true : secureRaw !== "false" && secureRaw !== "0",
    auth: {
      user: process.env.EMAIL_USER ?? process.env.SMTP_USER,
      pass: process.env.EMAIL_PASS ?? process.env.SMTP_PASS,
    },
  });
}

function fromAddress(fromName: string): string {
  const user = process.env.EMAIL_USER ?? process.env.SMTP_USER ?? "";
  return `"${fromName}" <${user}>`;
}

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

  await createTransporter().sendMail({
    from: fromAddress("Support Chat"),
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
  const label = (sender: string) => (sender === "MERCHANT" ? "You" : sender === "BOT" ? "Assistant" : "Support");
  const lines = opts.messages.map((m) => `[${label(m.sender)}] ${m.text}`).join("\n");
  const htmlLines = opts.messages
    .map((m) => `<p><strong>${label(m.sender)}:</strong> ${escapeHtml(m.text)}</p>`)
    .join("");

  await createTransporter().sendMail({
    from: fromAddress("Support"),
    to: opts.merchantEmail,
    subject: "Your support chat transcript",
    text: `Support chat transcript for ${opts.shopId}:\n\n${lines}\n\nStarted: ${opts.startedAt.toISOString()}\nEnded: ${opts.endedAt?.toISOString() ?? ""}`,
    html: `<h2>Support chat transcript</h2>${htmlLines}<hr/><p style="color:#6d7175;font-size:12px">Started: ${opts.startedAt.toLocaleString()} — Ended: ${opts.endedAt?.toLocaleString() ?? ""}</p>`,
  });
}

// Message text is merchant-supplied and lands in an HTML email — escape it
// rather than interpolating raw (the previous implementation did not).
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
