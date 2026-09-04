import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";

// Deprecated legacy webhook endpoint.
// Returning HTTP 410 Gone instructs Shopify to permanently delete and unregister
// any legacy webhook subscription targeting this URL so Shopify stops sending requests here.
export const action = async ({ request: _request }: ActionFunctionArgs) => {
  return new Response("Gone", { status: 410 });
};

export const loader = async ({ request: _request }: LoaderFunctionArgs) => {
  return new Response("Gone", { status: 410 });
};
