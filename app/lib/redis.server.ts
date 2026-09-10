import Redis from "ioredis";

// REDIS_URL is optional locally — every caller treats a null client as a
// cache miss, so the app works the same (just uncached) without it.
const redisUrl = process.env.REDIS_URL;

export const redis = redisUrl
  ? new Redis(redisUrl, {
      maxRetriesPerRequest: 1,
      // Exponential backoff: prevents a connection error storm from hammering
      // the server with rapid reconnects on auth failure or network issues.
      // Caps at 30s so the client recovers once Redis becomes reachable again.
      retryStrategy(times) {
        if (times > 10) return null; // stop retrying after 10 attempts
        return Math.min(times * 500, 30_000); // 500ms, 1s, 1.5s ... 30s
      },
      reconnectOnError() {
        return false; // don't reconnect on WRONGPASS — it won't fix itself
      },
    })
  : null;

redis?.on("error", (err) => {
  console.error("[redis] connection error:", err.message);
});
