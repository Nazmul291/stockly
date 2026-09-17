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

const STAGED_UPLOADS_CREATE_MUTATION = `#graphql
  mutation CreateStagedUploads($input: [StagedUploadInput!]!) {
    stagedUploadsCreate(input: $input) {
      stagedTargets {
        url
        resourceUrl
        parameters {
          name
          value
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

/**
 * Uploads a base64 encoded image buffer to Shopify's staged upload target
 * and returns the staged resourceUrl ready for productCreateMedia.
 */
export async function uploadBase64ToShopifyStaged(
  admin: AdminApiContext,
  base64Data: string,
  options?: { format?: string; filename?: string }
): Promise<string> {
  let mimeType = "image/webp";
  let format = options?.format || "webp";
  let rawBase64 = base64Data.trim();

  const dataUriMatch = rawBase64.match(/^data:([^;]+);base64,(.+)$/);
  if (dataUriMatch) {
    mimeType = dataUriMatch[1];
    rawBase64 = dataUriMatch[2];
    const sub = mimeType.split("/")[1];
    if (sub) format = sub;
  } else if (format === "png") {
    mimeType = "image/png";
  } else if (format === "jpeg" || format === "jpg") {
    mimeType = "image/jpeg";
  } else if (format === "avif") {
    mimeType = "image/avif";
  }

  const buffer = Buffer.from(rawBase64, "base64");
  const filename =
    options?.filename || `kilo_opt_${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${format}`;

  // 1. Request Staged Upload Target from Shopify
  const stageRes = await admin.graphql(STAGED_UPLOADS_CREATE_MUTATION, {
    variables: {
      input: [
        {
          resource: "PRODUCT_IMAGE",
          filename,
          mimeType,
          fileSize: String(buffer.byteLength),
          httpMethod: "POST",
        },
      ],
    },
  });

  const stageJson = await stageRes.json();
  const userErrors = stageJson.data?.stagedUploadsCreate?.userErrors;
  if (userErrors && userErrors.length > 0) {
    throw new Error(`Shopify staged upload error: ${userErrors.map((e: any) => e.message).join(", ")}`);
  }

  const target = stageJson.data?.stagedUploadsCreate?.stagedTargets?.[0];
  if (!target || !target.url) {
    throw new Error("Failed to generate Shopify staged upload target.");
  }

  // 2. Upload file buffer to Shopify target
  const formData = new FormData();
  if (Array.isArray(target.parameters)) {
    for (const p of target.parameters) {
      formData.append(p.name, p.value);
    }
  }

  const blob = new Blob([buffer], { type: mimeType });
  formData.append("file", blob, filename);

  const uploadRes = await fetch(target.url, {
    method: "POST",
    body: formData,
  });

  if (!uploadRes.ok && uploadRes.status !== 201 && uploadRes.status !== 204) {
    const errText = await uploadRes.text().catch(() => "");
    throw new Error(`Failed to upload media to Shopify storage (${uploadRes.status}): ${errText || uploadRes.statusText}`);
  }

  return target.resourceUrl || target.url;
}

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
      url?: string;
      base64?: string;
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

  // 3. Resolve media URLs (auto-stage Base64 buffers via Shopify stagedUploadsCreate if url is absent)
  const mediaInputs = await Promise.all(
    params.optimizedImages.map(async (img, idx) => {
      let sourceUrl = img.url;
      if (!sourceUrl && img.base64) {
        sourceUrl = await uploadBase64ToShopifyStaged(admin, img.base64, {
          format: img.format || "webp",
          filename: `opt_${Date.now()}_${idx}.${img.format || "webp"}`,
        });
      }

      if (!sourceUrl) {
        throw new Error(
          `Optimized image at index ${idx} must provide either 'base64' data or an accessible 'url'.`
        );
      }

      return {
        originalSource: sourceUrl,
        mediaContentType: "IMAGE",
        alt: img.alt || product.title,
      };
    })
  );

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
      url: mediaInputs[idx]?.originalSource || params.optimizedImages[idx]?.url || "",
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
