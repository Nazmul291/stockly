import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";

export interface KiloMediaBackupItem {
  mediaId: string;
  originalSourceUrl: string;
  alt: string | null;
  position: number;
}

export interface KiloOptimizedItem {
  mediaId?: string;
  url: string;
  format?: string;
  alt?: string | null;
}

export interface KiloMediaBackupData {
  version: 1;
  status: "optimized" | "reverted";
  lastOptimizedAt: string;
  revertedAt?: string | null;
  mode: "replace" | "keep_both";
  savingsPercent?: number;
  totalOriginalBytes?: number;
  totalOptimizedBytes?: number;
  previousMedia: KiloMediaBackupItem[];
  kiloMedia: KiloOptimizedItem[];
}

const PRODUCT_MEDIA_AND_BACKUP_QUERY = `#graphql
  query GetProductMediaAndKiloBackup($id: ID!) {
    product(id: $id) {
      id
      title
      featuredMedia {
        id
      }
      media(first: 50) {
        nodes {
          id
          mediaContentType
          status
          alt
          ... on MediaImage {
            image {
              url
              width
              height
            }
          }
        }
      }
      metafield(namespace: "stockly", key: "kilo_media_backup") {
        id
        value
      }
    }
  }
`;

const METAFIELDS_SET_MUTATION = `#graphql
  mutation SetKiloMediaBackup($metafields: [MetafieldsSetInput!]!) {
    metafieldsSet(metafields: $metafields) {
      metafields {
        id
        namespace
        key
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const PRODUCT_CREATE_MEDIA_MUTATION = `#graphql
  mutation CreateProductMedia($productId: ID!, $media: [CreateMediaInput!]!) {
    productCreateMedia(productId: $productId, media: $media) {
      media {
        id
        status
        mediaContentType
        ... on MediaImage {
          image {
            url
          }
        }
      }
      mediaUserErrors {
        field
        message
      }
    }
  }
`;

const PRODUCT_DELETE_MEDIA_MUTATION = `#graphql
  mutation DeleteProductMedia($productId: ID!, $mediaIds: [ID!]!) {
    productDeleteMedia(productId: $productId, mediaIds: $mediaIds) {
      deletedMediaIds
      deletedProductImageIds
      mediaUserErrors {
        field
        message
      }
    }
  }
`;

/**
 * Normalizes a plain numeric product ID to Shopify GraphQL GID.
 */
export function toProductGid(id: string | number): string {
  const str = String(id).trim();
  if (str.startsWith("gid://shopify/Product/")) return str;
  const clean = str.replace(/[^0-9]/g, "");
  return `gid://shopify/Product/${clean}`;
}

/**
 * Retrieves the current media and Kilo optimization/backup status of a product.
 * Zero database storage — reads directly from the private Shopify product metafield.
 */
export async function getProductKiloStatus(admin: AdminApiContext, productId: string) {
  const gid = toProductGid(productId);
  const response = await admin.graphql(PRODUCT_MEDIA_AND_BACKUP_QUERY, {
    variables: { id: gid },
  });
  const json = await response.json();
  const product = json.data?.product;

  if (!product) {
    return {
      found: false,
      productTitle: "",
      mediaCount: 0,
      optimized: false,
      backupData: null,
    };
  }

  const metafieldValue = product.metafield?.value;
  let backupData: KiloMediaBackupData | null = null;
  if (metafieldValue) {
    try {
      backupData = JSON.parse(metafieldValue) as KiloMediaBackupData;
    } catch {}
  }

  const isOptimized = !!backupData && backupData.status === "optimized";

  return {
    found: true,
    productTitle: product.title,
    mediaCount: product.media?.nodes?.length ?? 0,
    optimized: isOptimized,
    backupData,
  };
}

/**
 * Saves or updates the private product metafield.
 * Metafield is internal to Stockly with Storefront Access = NONE.
 */
export async function saveKiloMediaBackup(
  admin: AdminApiContext,
  productId: string,
  backupData: KiloMediaBackupData
) {
  const gid = toProductGid(productId);
  const response = await admin.graphql(METAFIELDS_SET_MUTATION, {
    variables: {
      metafields: [
        {
          ownerId: gid,
          namespace: "stockly",
          key: "kilo_media_backup",
          type: "json",
          value: JSON.stringify(backupData),
        },
      ],
    },
  });

  const json = await response.json();
  const userErrors = json.data?.metafieldsSet?.userErrors;
  if (userErrors && userErrors.length > 0) {
    throw new Error(userErrors.map((e: any) => e.message).join(", "));
  }

  return true;
}

/**
 * Applies optimized media from Kilo to a Shopify product.
 * 1. Takes a full snapshot of current media and saves it to the private metafield FIRST (zero data loss).
 * 2. Creates the new optimized media on the product.
 * 3. In 'replace' mode, removes the previous media from the product view while keeping URLs in the backup.
 */
export async function applyKiloMediaOptimization(
  admin: AdminApiContext,
  productId: string,
  params: {
    mode: "replace" | "keep_both";
    optimizedImages: Array<{
      url: string;
      alt?: string | null;
      format?: string;
      sizeBytes?: number;
    }>;
    savingsPercent?: number;
    totalOriginalBytes?: number;
    totalOptimizedBytes?: number;
  }
) {
  const gid = toProductGid(productId);

  // 1. Fetch current media
  const res = await admin.graphql(PRODUCT_MEDIA_AND_BACKUP_QUERY, {
    variables: { id: gid },
  });
  const json = await res.json();
  const product = json.data?.product;

  if (!product) {
    throw new Error(`Product ${productId} not found on store.`);
  }

  const currentMediaNodes = product.media?.nodes || [];
  const previousMedia: KiloMediaBackupItem[] = currentMediaNodes
    .filter((m: any) => m.mediaContentType === "IMAGE" && m.image?.url)
    .map((m: any, index: number) => ({
      mediaId: m.id,
      originalSourceUrl: m.image.url,
      alt: m.alt ?? null,
      position: index + 1,
    }));

  // 2. Prepare and save backup snapshot to product metafield before mutating
  const backupData: KiloMediaBackupData = {
    version: 1,
    status: "optimized",
    lastOptimizedAt: new Date().toISOString(),
    revertedAt: null,
    mode: params.mode,
    savingsPercent: params.savingsPercent ?? 0,
    totalOriginalBytes: params.totalOriginalBytes,
    totalOptimizedBytes: params.totalOptimizedBytes,
    previousMedia,
    kiloMedia: [],
  };

  await saveKiloMediaBackup(admin, gid, backupData);

  // 3. Upload new optimized media to product
  const mediaInputs = params.optimizedImages.map((img) => ({
    originalSource: img.url,
    mediaContentType: "IMAGE",
    alt: img.alt || product.title,
  }));

  if (mediaInputs.length > 0) {
    const createRes = await admin.graphql(PRODUCT_CREATE_MEDIA_MUTATION, {
      variables: {
        productId: gid,
        media: mediaInputs,
      },
    });
    const createJson = await createRes.json();
    const mediaErrors = createJson.data?.productCreateMedia?.mediaUserErrors;
    if (mediaErrors && mediaErrors.length > 0) {
      throw new Error(mediaErrors.map((e: any) => e.message).join(", "));
    }

    const createdNodes = createJson.data?.productCreateMedia?.media || [];
    backupData.kiloMedia = createdNodes.map((node: any, idx: number) => ({
      mediaId: node.id,
      url: params.optimizedImages[idx]?.url || "",
      format: params.optimizedImages[idx]?.format || "webp",
      alt: node.alt || null,
    }));

    // Update backup with newly created Kilo media IDs
    await saveKiloMediaBackup(admin, gid, backupData);
  }

  // 4. In "replace" mode, remove previous media from the product
  if (params.mode === "replace" && previousMedia.length > 0) {
    const oldMediaIds = previousMedia.map((m) => m.mediaId);
    await admin.graphql(PRODUCT_DELETE_MEDIA_MUTATION, {
      variables: {
        productId: gid,
        mediaIds: oldMediaIds,
      },
    });
  }

  return {
    success: true,
    mode: params.mode,
    mediaCount: params.optimizedImages.length,
    savingsPercent: params.savingsPercent ?? 0,
  };
}

/**
 * 1-Click Rollback: Reverts product media back to original high-res photos
 * using the snapshot saved in the product's private metafield.
 */
export async function revertKiloMediaOptimization(admin: AdminApiContext, productId: string) {
  const gid = toProductGid(productId);

  // 1. Fetch current metafield backup
  const res = await admin.graphql(PRODUCT_MEDIA_AND_BACKUP_QUERY, {
    variables: { id: gid },
  });
  const json = await res.json();
  const product = json.data?.product;

  if (!product) {
    throw new Error(`Product ${productId} not found.`);
  }

  const rawMetafield = product.metafield?.value;
  if (!rawMetafield) {
    throw new Error("No backup snapshot found for this product.");
  }

  let backupData: KiloMediaBackupData;
  try {
    backupData = JSON.parse(rawMetafield);
  } catch {
    throw new Error("Invalid backup data format in product metafield.");
  }

  if (backupData.status === "reverted") {
    return {
      success: true,
      alreadyReverted: true,
      message: "Product media is already restored to original.",
    };
  }

  if (!backupData.previousMedia || backupData.previousMedia.length === 0) {
    throw new Error("No previous original images were recorded in the backup.");
  }

  // 2. Restore original media items using their preserved CDN URLs
  const restoreInputs = backupData.previousMedia.map((m) => ({
    originalSource: m.originalSourceUrl,
    mediaContentType: "IMAGE",
    alt: m.alt,
  }));

  const restoreRes = await admin.graphql(PRODUCT_CREATE_MEDIA_MUTATION, {
    variables: {
      productId: gid,
      media: restoreInputs,
    },
  });

  const restoreJson = await restoreRes.json();
  const mediaErrors = restoreJson.data?.productCreateMedia?.mediaUserErrors;
  if (mediaErrors && mediaErrors.length > 0) {
    throw new Error(mediaErrors.map((e: any) => e.message).join(", "));
  }

  // 3. If mode was 'replace', delete the Kilo media items that were created
  if (backupData.mode === "replace" && backupData.kiloMedia && backupData.kiloMedia.length > 0) {
    const kiloIdsToDelete = backupData.kiloMedia
      .map((k) => k.mediaId)
      .filter((id): id is string => Boolean(id));

    if (kiloIdsToDelete.length > 0) {
      await admin.graphql(PRODUCT_DELETE_MEDIA_MUTATION, {
        variables: {
          productId: gid,
          mediaIds: kiloIdsToDelete,
        },
      });
    }
  }

  // 4. Update metafield status to reverted
  backupData.status = "reverted";
  backupData.revertedAt = new Date().toISOString();
  await saveKiloMediaBackup(admin, gid, backupData);

  return {
    success: true,
    alreadyReverted: false,
    restoredCount: backupData.previousMedia.length,
    message: `Restored ${backupData.previousMedia.length} original images successfully.`,
  };
}
