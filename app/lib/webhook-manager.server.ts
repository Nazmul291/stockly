import { authenticate } from "../shopify.server";
import type { PlanKey } from "./billing-plans";

type AdminClient = Awaited<ReturnType<typeof authenticate.admin>>["admin"];

export const PAID_WEBHOOK_TOPICS = [
  { topic: "INVENTORY_LEVELS_UPDATE", path: "/webhooks/inventory" },
  { topic: "PRODUCTS_CREATE", path: "/webhooks/products" },
  { topic: "PRODUCTS_UPDATE", path: "/webhooks/products" },
  { topic: "PRODUCTS_DELETE", path: "/webhooks/products" },
] as const;

type PaidTopic = typeof PAID_WEBHOOK_TOPICS[number]["topic"];

interface WebhookNode {
  id: string;
  topic: string;
  endpoint?: {
    __typename?: string;
    callbackUrl?: string;
  };
}

const GET_WEBHOOK_SUBSCRIPTIONS_QUERY = `#graphql
  query getWebhookSubscriptions($first: Int!) {
    webhookSubscriptions(first: $first) {
      edges {
        node {
          id
          topic
          endpoint {
            __typename
            ... on WebhookHttpEndpoint {
              callbackUrl
            }
          }
        }
      }
    }
  }
`;

const WEBHOOK_SUBSCRIPTION_CREATE_MUTATION = `#graphql
  mutation webhookSubscriptionCreate($topic: WebhookSubscriptionTopic!, $webhookSubscription: WebhookSubscriptionInput!) {
    webhookSubscriptionCreate(topic: $topic, webhookSubscription: $webhookSubscription) {
      userErrors {
        field
        message
      }
      webhookSubscription {
        id
        topic
      }
    }
  }
`;

const WEBHOOK_SUBSCRIPTION_DELETE_MUTATION = `#graphql
  mutation webhookSubscriptionDelete($id: ID!) {
    webhookSubscriptionDelete(id: $id) {
      deletedWebhookSubscriptionId
      userErrors {
        field
        message
      }
    }
  }
`;

function getBaseUrl(customBase?: string): string {
  const url = customBase || process.env.SHOPIFY_APP_URL || "";
  return url.replace(/\/$/, "");
}

/**
 * Fetch all existing webhook subscriptions for the shop.
 */
export async function getExistingWebhookSubscriptions(admin: AdminClient): Promise<WebhookNode[]> {
  try {
    const res = await admin.graphql(GET_WEBHOOK_SUBSCRIPTIONS_QUERY, {
      variables: { first: 50 },
    });
    const data = await res.json();
    const edges = data.data?.webhookSubscriptions?.edges ?? [];
    return edges.map((e: { node: WebhookNode }) => e.node);
  } catch (err) {
    console.error("[WebhookManager] Failed to fetch existing webhooks:", err);
    return [];
  }
}

/**
 * Registers paid webhooks (inventory_levels/update, products/*) for a shop with an active paid plan.
 * Idempotent: Skips topics that already have an active subscription pointing to the correct callback URL.
 */
export async function registerPaidWebhooks(
  admin: AdminClient,
  shop?: string,
  customBaseUrl?: string,
): Promise<{ registered: string[]; skipped: string[]; errors: string[] }> {
  const baseUrl = getBaseUrl(customBaseUrl);
  if (!baseUrl) {
    console.warn(`[WebhookManager] SHOPIFY_APP_URL not configured. Skipping webhook registration for ${shop || "shop"}`);
    return { registered: [], skipped: [], errors: ["SHOPIFY_APP_URL not configured"] };
  }

  const existing = await getExistingWebhookSubscriptions(admin);
  const registered: string[] = [];
  const skipped: string[] = [];
  const errors: string[] = [];

  for (const config of PAID_WEBHOOK_TOPICS) {
    const targetUrl = `${baseUrl}${config.path}`;
    const alreadySubscribed = existing.some(
      (sub) => sub.topic === config.topic && sub.endpoint?.callbackUrl === targetUrl,
    );

    if (alreadySubscribed) {
      skipped.push(config.topic);
      continue;
    }

    try {
      const res = await admin.graphql(WEBHOOK_SUBSCRIPTION_CREATE_MUTATION, {
        variables: {
          topic: config.topic,
          webhookSubscription: {
            callbackUrl: targetUrl,
            format: "JSON",
          },
        },
      });

      const data = await res.json();
      const userErrors = data.data?.webhookSubscriptionCreate?.userErrors ?? [];

      if (userErrors.length > 0) {
        const msg = `${config.topic}: ${userErrors.map((e: { message: string }) => e.message).join(", ")}`;
        console.error(`[WebhookManager] Error creating webhook for ${shop || "shop"}: ${msg}`);
        errors.push(msg);
      } else {
        registered.push(config.topic);
        console.log(`[WebhookManager] Registered webhook ${config.topic} -> ${targetUrl} for ${shop || "shop"}`);
      }
    } catch (err) {
      const msg = `${config.topic}: ${err instanceof Error ? err.message : String(err)}`;
      console.error(`[WebhookManager] Exception creating webhook for ${shop || "shop"}: ${msg}`);
      errors.push(msg);
    }
  }

  return { registered, skipped, errors };
}

/**
 * Revokes paid webhooks (inventory_levels/update, products/*) when a shop cancels or lapses subscription.
 */
export async function revokePaidWebhooks(
  admin: AdminClient,
  shop?: string,
): Promise<{ revoked: string[]; errors: string[] }> {
  const existing = await getExistingWebhookSubscriptions(admin);
  const paidTopicNames = new Set<string>(PAID_WEBHOOK_TOPICS.map((t) => t.topic));
  const toDelete = existing.filter((sub) => paidTopicNames.has(sub.topic as PaidTopic));

  const revoked: string[] = [];
  const errors: string[] = [];

  for (const sub of toDelete) {
    try {
      const res = await admin.graphql(WEBHOOK_SUBSCRIPTION_DELETE_MUTATION, {
        variables: { id: sub.id },
      });

      const data = await res.json();
      const userErrors = data.data?.webhookSubscriptionDelete?.userErrors ?? [];

      if (userErrors.length > 0) {
        const msg = `${sub.topic} (${sub.id}): ${userErrors.map((e: { message: string }) => e.message).join(", ")}`;
        console.error(`[WebhookManager] Error deleting webhook for ${shop || "shop"}: ${msg}`);
        errors.push(msg);
      } else {
        revoked.push(sub.topic);
        console.log(`[WebhookManager] Revoked webhook ${sub.topic} (${sub.id}) for ${shop || "shop"}`);
      }
    } catch (err) {
      const msg = `${sub.topic}: ${err instanceof Error ? err.message : String(err)}`;
      console.error(`[WebhookManager] Exception deleting webhook for ${shop || "shop"}: ${msg}`);
      errors.push(msg);
    }
  }

  return { revoked, errors };
}

export async function syncWebhooksForPlan(
  admin: AdminClient,
  plan: PlanKey | null,
  shop?: string,
  customBaseUrl?: string,
): Promise<void> {
  let isPaidOrPromo = Boolean(plan);
  if (!isPaidOrPromo && shop) {
    try {
      const { getPromotionalStatus } = await import("../services/promotions.server");
      const promo = await getPromotionalStatus(shop);
      if (promo.isPromotionalActive) {
        isPaidOrPromo = true;
      }
    } catch {
      // ignore
    }
  }

  if (isPaidOrPromo) {
    await registerPaidWebhooks(admin, shop, customBaseUrl);
  } else {
    await revokePaidWebhooks(admin, shop);
  }
}
