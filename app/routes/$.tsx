// Catch-all route: silently absorbs every URL that doesn't match any other
// route (WordPress scanners, path probers, stale bookmarks, etc.) and returns
// a clean 404 response. Without this, React Router throws an unhandled
// ErrorResponseImpl for every bot request and logs a full stack trace.
import type { LoaderFunctionArgs } from "react-router";

export const loader = ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  // Only log unexpected paths — skip obvious bot probes to keep logs clean.
  const botPatterns = /\.(php|xml|asp|aspx|env|git|bak|sql|cgi|cfg)$|wp-|\.well-known\/|phpmy|admin\/|cgi-bin/i;
  if (!botPatterns.test(url.pathname)) {
    console.warn(`[404] Unmatched route: ${url.pathname}`);
  }
  throw new Response("Not Found", { status: 404 });
};

export default function NotFound() {
  return null; // loader always throws, this never renders
}
