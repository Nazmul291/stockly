import { CHAT_MAX_CONVERSATIONS } from "./chat-retention";

// Paging rules for the support inbox. Client-safe (no prisma import) because
// the Load more button needs the page size too, and importing it from
// chat.server.ts would drag the server module into the browser bundle.

export const SUPPORT_PAGE_SIZE = 20;

// Retention keeps at most CHAT_MAX_CONVERSATIONS, so that is also the most a
// page can usefully ask for — tying the two together means "Load more" can
// always reach the end of history, and can never be used to request a page
// larger than the table is allowed to grow.
export const SUPPORT_MAX_LIMIT = CHAT_MAX_CONVERSATIONS;

// The limit arrives from a query string, so it is user input: anything
// missing, non-numeric, zero, negative or oversized falls back to a sane page
// rather than reaching the database.
export function parsePageLimit(raw: string | null): number {
  const parsed = parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return SUPPORT_PAGE_SIZE;
  return Math.min(parsed, SUPPORT_MAX_LIMIT);
}
