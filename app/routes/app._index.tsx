import { useEffect, useState } from "react";
import type { LoaderFunctionArgs, ActionFunctionArgs, HeadersFunction } from "react-router";
import { useLoaderData, useActionData, useFetcher } from "react-router";
import { useSyncStream } from "../hooks/use-sync-stream";
import { useSSECacheStore } from "../hooks/use-sse-cache-store";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getCachedSettings, getCachedShopEmail, getCachedShopName } from "../lib/shop-cache.server";
import { getWizardProgress } from "../lib/wizard-progress.server";
import { deriveShopDisplayName } from "../lib/shop-display";
import { requestPlanSubscription } from "../lib/billing-request.server";
import { enrollPromotionalAccess } from "../services/promotions.server";
import type { PlanKey } from "../lib/billing-plans";
import { loadDashboardData, type DashboardData } from "../lib/dashboard-data.server";
import { useDashboardStore, type DashboardStore } from "../stores/dashboard-store";
import { useWizardProgressStore } from "../stores/wizard-progress-store";
import { SSEErrorRetry } from "../components/Skeleton";
import { SetupChecklist } from "../components/dashboard/SetupChecklist";
import { DashboardHero } from "../components/dashboard/DashboardHero";
import { InventoryHealthDonut } from "../components/dashboard/InventoryHealthDonut";
import { InventoryHealthInsight } from "../components/dashboard/InventoryHealthInsight";
import { RecommendedActionBanner } from "../components/dashboard/RecommendedActionBanner";
import { TopItemsToWatch } from "../components/dashboard/TopItemsToWatch";
import { AlertsAttentionBar } from "../components/dashboard/AlertsAttentionBar";
import { OnboardingCard } from "../components/onboarding/OnboardingCard";
import { TermsAcceptanceStep } from "../components/onboarding/TermsAcceptanceStep";
import { OnboardingConfirmStep } from "../components/onboarding/OnboardingConfirmStep";
import { OnboardingSettingsStep } from "../components/onboarding/OnboardingSettingsStep";
import { OnboardingStepIndicator } from "../components/onboarding/OnboardingStepIndicator";
import { PlanSelectionStep } from "../components/billing/PlanSelectionStep";

// Synchronous SSR Fast-Path loader:
// For merchants with setup completed, pre-fetches dashboard metrics directly on the server
// in parallel with the auth check (< 120ms), rendering real numbers on frame 0 to achieve
// an instant LCP (< 1.5s). The background SSE stream (/api/dashboard-stream) continues to
// live-update reactively without blocking initial paint.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  const progress = await getWizardProgress(shop);
  const isReadyForDashboard = progress.termsAccepted && progress.onboardingDone && progress.hasPlan;
  const needsOnboardingData = !progress.onboardingDone;

  const [settings, ownerEmail, initialDashboardData] = await Promise.all([
    needsOnboardingData ? getCachedSettings(shop) : Promise.resolve(null),
    needsOnboardingData ? getCachedShopEmail(shop) : Promise.resolve(null),
    isReadyForDashboard ? loadDashboardData(shop).catch(() => null) : Promise.resolve(null),
  ]);

  const shopInfo = needsOnboardingData
    ? {
        name: deriveShopDisplayName(shop),
        email: ownerEmail ?? "",
        domain: shop,
      }
    : null;
  const existingSettings = needsOnboardingData
    ? {
        lowStockThreshold: settings?.lowStockThreshold ?? 5,
        autoHideEnabled: settings?.autoHideEnabled ?? false,
        autoRepublishEnabled: settings?.autoRepublishEnabled ?? false,
      }
    : null;

  return { shop, progress, shopInfo, existingSettings, initialDashboardData };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const auth = await authenticate.admin(request);
  const { session } = auth;
  const shop = session.shop;
  const form = await request.formData();
  const intent = form.get("intent") as string;

  if (intent === "accept_terms") {
    await prisma.setupProgress.upsert({
      where: { shop },
      update: { termsAccepted: true, termsAcceptedAt: new Date() },
      create: {
        shop,
        termsAccepted: true,
        termsAcceptedAt: new Date(),
        appInstalled: true,
        globalSettingsConfigured: false,
        notificationsConfigured: false,
        productThresholdsConfigured: false,
        firstProductTracked: false,
      },
    });
    return null;
  }

  if (intent === "save_settings") {
    const data = {
      lowStockThreshold: parseInt(form.get("lowStockThreshold") as string) || 5,
      autoHideEnabled: form.get("autoHideEnabled") === "true",
      autoRepublishEnabled: form.get("autoRepublishEnabled") === "true",
    };

    // Auto-set notification email from the shop's owner email
    const notificationEmail = await getCachedShopEmail(shop);

    await prisma.storeSettings.upsert({
      where: { shop },
      update: { ...data, emailNotifications: true, notificationEmail },
      create: { shop, ...data, emailNotifications: true, notificationEmail },
    });
    await prisma.setupProgress.upsert({
      where: { shop },
      update: { globalSettingsConfigured: true, notificationsConfigured: true },
      create: {
        shop,
        termsAccepted: true,
        appInstalled: true,
        globalSettingsConfigured: true,
        notificationsConfigured: true,
        productThresholdsConfigured: false,
        firstProductTracked: false,
      },
    });
    return null;
  }

  if (intent === "select_plan") {
    return requestPlanSubscription(auth, form.get("plan") as string);
  }

  if (intent === "claim_promotional_access") {
    const [storeName, ownerEmail] = await Promise.all([
      getCachedShopName(shop),
      getCachedShopEmail(shop),
    ]);
    await enrollPromotionalAccess(shop, {
      storeName: storeName || undefined,
      ownerEmail: ownerEmail || undefined,
    });
    return null;
  }

  return null;
};

export default function Dashboard() {
  const { shop, progress: loaderProgress, shopInfo, existingSettings, initialDashboardData } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();

  // Hydrate the shared store from this route's own loader data on every
  // mount/revalidation — app.tsx hydrates the same store from its own copy
  // of this same DB-only check, so a step completed here shows up in its
  // nav-hide decision immediately (see below), not just after its own next
  // revalidation. patchProgress calls below (on submit, before the server
  // round trip resolves) are what make that "immediately" real — without
  // them this would show last-render's data for one frame after each step,
  // since the store doesn't otherwise know a step completed until this
  // effect re-runs with fresh loader data.
  const setProgress = useWizardProgressStore((s) => s.setProgress);
  useEffect(() => { setProgress(loaderProgress); }, [loaderProgress, setProgress]);
  const patchProgress = useWizardProgressStore((s) => s.patchProgress);
  const storeProgress = useWizardProgressStore((s) => s.progress);
  const progress = storeProgress ?? loaderProgress;

  // Which of the two onboarding sub-steps (confirm info / settings) is
  // showing. Purely local — neither sub-step needs a DB flag of its own,
  // since accepting terms already marks the install confirmed and only the
  // settings sub-step actually persists anything (globalSettingsConfigured).
  const [onboardingStep, setOnboardingStep] = useState<1 | 2>(1);

  if (!progress.termsAccepted) {
    return (
      <OnboardingCard title="Welcome to Stockly!" subtitle="Let's confirm a few things before we get started.">
        <TermsAcceptanceStep onSubmit={() => patchProgress({ termsAccepted: true })} />
      </OnboardingCard>
    );
  }

  if (!progress.onboardingDone) {
    return (
      <OnboardingCard
        title={onboardingStep === 1 ? "Confirm your store details" : "Configure inventory settings"}
        subtitle={onboardingStep === 1 ? "Let's confirm your store details before we get started." : "Set your low-stock threshold and automation preferences."}
      >
        <OnboardingStepIndicator step={onboardingStep} />
        {onboardingStep === 1 && shopInfo && (
          <OnboardingConfirmStep shopInfo={shopInfo} onContinue={() => setOnboardingStep(2)} />
        )}
        {onboardingStep === 2 && existingSettings && (
          <OnboardingSettingsStep
            existingSettings={existingSettings}
            onSubmit={() => patchProgress({ onboardingDone: true })}
          />
        )}
      </OnboardingCard>
    );
  }

  if (!progress.hasPlan) {
    return (
      <PlanSelectionStep
        activePlan={(progress.activePlan ?? null) as PlanKey | null}
        error={actionData && "error" in actionData ? actionData.error : null}
        isPromoConsumed={progress.isPromoConsumed}
        onSubmitPromo={() =>
          patchProgress({
            hasPlan: true,
            activePlan: "enterprise",
            isPromotionalActive: true,
            isPromoConsumed: false,
            promotionalDaysRemaining: 14,
          })
        }
      />
    );
  }

  return <DashboardShell shop={shop} initialData={initialDashboardData} />;
}

// Split out from Dashboard() so its dashboard-data SSE connection (which
// triggers a real backend aggregation query) only opens once the wizard is
// actually done — Dashboard()'s early-return branches above never mount
// this, so a merchant still on the terms/onboarding/plan steps costs
// nothing on the dashboard-stream endpoint.
function DashboardShell({ shop, initialData }: { shop: string; initialData?: DashboardData | null }) {
  const setLoaderData = useDashboardStore((s) => s.setLoaderData);
  useEffect(() => { setLoaderData({ shop, initialData }); }, [shop, initialData, setLoaderData]);

  useSSECacheStore<DashboardData, DashboardStore>(useDashboardStore, "", () => `/api/dashboard-stream`, "dashboard");

  const retry = useDashboardStore((s) => s.retry);
  const storeError = useDashboardStore((s) => s.error);

  return (
    <s-page heading="Dashboard" sub-heading="Monitor your inventory and alerts">
      {/* suppressHydrationWarning: s-button is a Shopify Polaris web
          component that injects its own `style` attribute during server
          rendering, outside anything declared in this JSX — React's
          hydration diff otherwise flags that as a false-positive mismatch.
          The generated JSX type for this custom element doesn't extend
          React's base DOM attributes (so it doesn't know about this prop),
          even though React honors it on any element at runtime. */}
      {/* @ts-expect-error — suppressHydrationWarning is valid at runtime but missing from Button's generated JSX type */}
      <s-button slot="primary-action" variant="primary" href="/app/products" suppressHydrationWarning>
        Manage Products
      </s-button>

      {storeError ? (
        <SSEErrorRetry message={storeError} onRetry={retry ?? (() => {})} />
      ) : (
        <DashboardContent />
      )}
    </s-page>
  );
}

// Always renders the real layout — descendants read `loading` off the store
// themselves and apply the shared `.skeleton-text` class to just their
// dynamic value nodes, so there's a single markup tree for both states
// instead of a separate skeleton component to keep in sync.
function DashboardContent() {
  const shop = useDashboardStore((s) => s.shop);
  const data = useDashboardStore((s) => s.data);
  const loading = !data;

  const syncFetcher = useFetcher<{ status?: string; error?: string }>();
  const { syncPct, openStream } = useSyncStream(shop ?? "", data?.syncRunning ?? false);

  useEffect(() => {
    if (syncFetcher.data?.status === "started") openStream();
  }, [syncFetcher.data, openStream]);

  const progressPct = data?.progressPct ?? 0;

  return (
    <>
      {/* Setup checklist — held back until data confirms setup is actually
          incomplete, rather than reserving space on every load; most
          merchants complete setup once and shouldn't see this flash back in
          on every reload. */}
      {(!loading && progressPct < 100) && (
        <SetupChecklist
          syncPct={syncPct}
          syncSubmitting={syncFetcher.state !== "idle"}
          onSync={() => {
            if (syncPct === null && syncFetcher.state === "idle")
              syncFetcher.submit({ intent: "sync" }, { method: "post", action: "/app/products" });
          }}
        />
      )}

      <DashboardHero />

      {/* Equal-width, equal-height columns (grid default alignItems:
          stretch — deliberately not overridden — so both cards match
          height regardless of which has more content). Card chrome
          (border/radius/padding) lives here rather than inside each
          component — matches the design reference's two side-by-side white
          cards, each with its own title row.
          Both columns stay permanently mounted to prevent Cumulative Layout Shift (CLS). */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
        <div style={{ border: "1px solid #e9e7f2", borderRadius: 18, background: "#fff", padding: "18px 18px 16px", display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ fontSize: 15, fontWeight: 800, letterSpacing: "-.2px", color: "#15151f" }}>Inventory Health</div>
          <InventoryHealthDonut />
          <InventoryHealthInsight />
        </div>

        <div style={{ border: "1px solid #e9e7f2", borderRadius: 18, background: "#fff", padding: 18, display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ fontSize: 15, fontWeight: 800, letterSpacing: "-.2px", color: "#15151f" }}>Top Items to Watch</div>
            <s-link href="/app/products?filter=out_of_stock">View all</s-link>
          </div>
          <TopItemsToWatch />
        </div>
      </div>

      {/* Self-gates on its own store read (renders nothing once loaded with
          nothing to recommend) — no external loading/empty conditional needed. */}
      <RecommendedActionBanner />

      <AlertsAttentionBar />
    </>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
