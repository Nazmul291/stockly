import '@shopify/ui-extensions/preact';
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';

interface KiloMediaBackupItem {
  mediaId: string;
  originalSourceUrl: string;
  alt: string | null;
  position: number;
}

interface KiloOptimizedItem {
  mediaId?: string;
  url: string;
  format?: string;
  alt?: string | null;
}

interface KiloMediaBackupData {
  version: 1;
  status: 'optimized' | 'reverted';
  lastOptimizedAt: string;
  revertedAt?: string | null;
  mode: 'replace' | 'keep_both';
  savingsPercent?: number;
  totalOriginalBytes?: number;
  totalOptimizedBytes?: number;
  previousMedia: KiloMediaBackupItem[];
  kiloMedia: KiloOptimizedItem[];
}

interface ProductStatusResponse {
  success: boolean;
  found: boolean;
  productTitle: string;
  mediaCount: number;
  optimized: boolean;
  backupData: KiloMediaBackupData | null;
  error?: string;
}

export default async () => {
  render(<KiloActionExtension />, document.body);
};

function KiloActionExtension() {
  const { close, data } = shopify;
  const productGid = data.selected?.[0]?.id ?? '';
  const productId = productGid.split('/').pop() ?? '';

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [status, setStatus] = useState<ProductStatusResponse | null>(null);

  const [reverting, setReverting] = useState(false);
  const [revertSuccess, setRevertSuccess] = useState<string | null>(null);
  const [revertError, setRevertError] = useState<string | null>(null);

  async function loadStatus() {
    setLoading(true);
    setLoadError(null);
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (shopify?.auth?.idToken) {
        try {
          const token = await shopify.auth.idToken();
          if (token) headers.Authorization = `Bearer ${token}`;
        } catch {}
      }

      const res = await fetch(`/api/kilo/product-status?productId=${encodeURIComponent(productId)}`, {
        headers,
      });

      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as ProductStatusResponse;
      if (!json.success && json.error) throw new Error(json.error);
      setStatus(json);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load optimization status.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (productId) {
      loadStatus();
    }
  }, [productId]);

  async function handleRevert() {
    if (!productId) return;
    setReverting(true);
    setRevertError(null);
    setRevertSuccess(null);

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (shopify?.auth?.idToken) {
        try {
          const token = await shopify.auth.idToken();
          if (token) headers.Authorization = `Bearer ${token}`;
        } catch {}
      }

      const res = await fetch('/api/kilo/revert-product-media', {
        method: 'POST',
        headers,
        body: JSON.stringify({ productId }),
      });

      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { success: boolean; message?: string; error?: string };

      if (!json.success) {
        throw new Error(json.error || 'Failed to revert images.');
      }

      setRevertSuccess(json.message || 'Original product images restored successfully.');
      await loadStatus();
    } catch (err) {
      setRevertError(err instanceof Error ? err.message : 'Failed to rollback images.');
    } finally {
      setReverting(false);
    }
  }

  const backup = status?.backupData;
  const isOptimized = status?.optimized === true;

  return (
    <s-admin-action heading="Kilo Image Optimization & Rollback">
      {loading && (
        <s-stack direction="block" alignItems="center" gap="base">
          <s-text>Inspecting private product media backup…</s-text>
        </s-stack>
      )}

      {loadError && (
        <s-banner tone="critical" heading="Could not load media status">
          {loadError}
        </s-banner>
      )}

      {!loading && !loadError && (
        <s-stack direction="block" gap="base">
          {revertSuccess && (
            <s-banner tone="success" heading="Images Restored">
              {revertSuccess}
            </s-banner>
          )}

          {revertError && (
            <s-banner tone="critical" heading="Rollback Failed">
              {revertError}
            </s-banner>
          )}

          {isOptimized && backup && (
            <>
              <s-banner tone="success" heading="Optimized with Kilo">
                <s-stack direction="block" gap="small">
                  <s-paragraph>
                    <s-text type="strong">Savings:</s-text> {backup.savingsPercent ?? 0}% smaller image payload
                  </s-paragraph>
                  <s-paragraph>
                    <s-text type="strong">Mode:</s-text> {backup.mode === 'replace' ? 'Replaced Originals' : 'Kept Both'}
                  </s-paragraph>
                  <s-paragraph>
                    <s-text type="strong">Preserved in Private Backup:</s-text> {backup.previousMedia?.length ?? 0} original photos
                  </s-paragraph>
                </s-stack>
              </s-banner>

              <s-stack direction="block" gap="small">
                <s-heading>1-Click Image Rollback</s-heading>
                <s-text>
                  Need the original uncompressed assets back? Click below to restore all original photos from the
                  secure, private Shopify metafield snapshot with zero quality loss.
                </s-text>
              </s-stack>
            </>
          )}

          {!isOptimized && (
            <s-banner tone="info" heading={backup?.status === 'reverted' ? 'Original Media Active' : 'Not Yet Optimized'}>
              <s-text>
                {backup?.status === 'reverted'
                  ? 'Product media is currently restored to its original state.'
                  : 'Optimize your catalog photos into ultra-fast WebP/AVIF formats with Kilo. 100% private in-browser RAM compression with automatic backup.'}
              </s-text>
            </s-banner>
          )}
        </s-stack>
      )}

      {isOptimized && (
        <s-button
          slot="primary-action"
          tone="critical"
          disabled={reverting || loading}
          onClick={handleRevert}
        >
          {reverting ? 'Restoring Originals…' : 'Revert to Original Images'}
        </s-button>
      )}

      <s-button slot="secondary-actions" onClick={() => close()}>
        Close
      </s-button>
    </s-admin-action>
  );
}
