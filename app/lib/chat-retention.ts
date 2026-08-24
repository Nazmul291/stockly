// Retention policy for support conversations.
//
// Two independent rules, either of which retires a conversation:
//   * older than CHAT_MAX_AGE_DAYS since its last activity
//   * beyond the newest CHAT_MAX_CONVERSATIONS
//
// "Last activity" is deliberately the newest message, not startedAt. A thread
// opened five weeks ago that got a reply this morning is live support, and
// deleting it out from under the agent handling it would be the worst
// possible bug in this file. Conversely a thread opened yesterday that never
// went anywhere still ages out on schedule.
//
// Pure and DB-free so the decision can be tested directly, which matters
// because the only way to check the alternative is to delete real data.

export const CHAT_MAX_CONVERSATIONS = 500;
export const CHAT_MAX_AGE_DAYS = 30;

export type RetentionCandidate = { id: string; lastActivityAt: Date };

export type RetentionPolicy = {
  maxConversations: number;
  maxAgeDays: number;
};

export const DEFAULT_RETENTION: RetentionPolicy = {
  maxConversations: CHAT_MAX_CONVERSATIONS,
  maxAgeDays: CHAT_MAX_AGE_DAYS,
};

export type RetentionPlan = {
  purgeIds: string[];
  /** Split out purely so the cron log can say *why* rows went. */
  expiredCount: number;
  overflowCount: number;
  keptCount: number;
};

export function planChatRetention(
  candidates: RetentionCandidate[],
  now: Date,
  policy: RetentionPolicy = DEFAULT_RETENTION,
): RetentionPlan {
  const cutoff = now.getTime() - policy.maxAgeDays * 24 * 60 * 60 * 1000;

  // Newest first, so "the ones we keep" is simply the head of the list.
  const ordered = [...candidates].sort(
    (a, b) => b.lastActivityAt.getTime() - a.lastActivityAt.getTime(),
  );

  const purge = new Set<string>();
  let expiredCount = 0;
  let overflowCount = 0;

  ordered.forEach((c, index) => {
    const expired = c.lastActivityAt.getTime() < cutoff;
    const overflow = index >= policy.maxConversations;
    if (!expired && !overflow) return;
    purge.add(c.id);
    // Counted by reason, and a row can trip both — attribute it to age, the
    // more meaningful of the two, rather than double-counting.
    if (expired) expiredCount += 1;
    else overflowCount += 1;
  });

  return {
    purgeIds: [...purge],
    expiredCount,
    overflowCount,
    keptCount: candidates.length - purge.size,
  };
}
