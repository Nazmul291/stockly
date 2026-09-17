# Kilo ↔ Stockly Integration Specification & Developer Reference 🚀

This document defines the complete technical architecture, security guarantees, data contracts, and API reference for the end-to-end integration between **Kilo** (`kilo.nazmulcodes.org`) and **Stockly** (`stockly.nazmulcodes.org`).

---

## 1. Architectural Tenets & Core Guarantees

### 1.1 100% Stockly Proxy Architecture (Zero Direct Shopify Operations from Kilo)
> [!IMPORTANT]
> **Kilo NEVER makes direct API calls or operations to Shopify under any circumstance.**
> 1. Kilo accepts **NO external inbound API calls or webhooks** (the only entry point is the merchant's initial browser OAuth redirect at `/auth/shopify`).
> 2. Kilo sends **NO direct requests to Shopify**. Kilo does not hold Shopify app secrets, offline access tokens, or GraphQL endpoints.
> 3. **Stockly acts as the 100% complete proxy gateway**:
>    - Every single operation (catalog browsing, image upload/staging, media replacement, rollback, status query) is executed by calling Stockly's API (`https://stockly.nazmulcodes.org/api/kilo/*`).
>    - Stockly securely authenticates the merchant, communicates directly with Shopify Admin GraphQL API, stages image binaries, and updates product metafields.

```mermaid
sequenceDiagram
    autonumber
    actor Merchant as Merchant
    participant StocklyUI as Stockly App (Shopify Admin)
    participant StocklyAPI as Stockly Backend API (Proxy)
    participant KiloApp as Kilo App (kilo.nazmulcodes.org)
    participant Shopify as Shopify Admin GraphQL & Storage

    Merchant->>StocklyUI: Clicks "Open in Kilo" / "Optimize Media"
    StocklyUI->>StocklyAPI: Request SSO Redirect
    StocklyAPI-->>Merchant: 302 Redirect to Kilo with HMAC-SHA256 JWT
    Merchant->>KiloApp: GET /auth/shopify?shop={shop}&token={token}
    Note over KiloApp: Kilo stores Bearer token in client state.<br/>Zero inbound endpoints. Zero Shopify keys.
    
    rect rgb(240, 248, 255)
    Note over KiloApp,StocklyAPI: All Requests Proxied Exclusively via Stockly
    KiloApp->>StocklyAPI: GET /api/kilo/products (Bearer token)
    StocklyAPI->>Shopify: Query products, media & backup metafield
    Shopify-->>StocklyAPI: Product catalog payload
    StocklyAPI-->>KiloApp: 200 OK (Paginated products & image URLs)

    Note over KiloApp: Kilo compresses images in browser/worker as Blobs.<br/>Converts Blob to Base64 (or uses URL).

    KiloApp->>StocklyAPI: POST /api/kilo/sync-product-media (base64 or url)
    Note over StocklyAPI,Shopify: Stockly proxies image upload into Shopify
    StocklyAPI->>Shopify: 1. stagedUploadsCreate (requests staged upload target)
    Shopify-->>StocklyAPI: Signed upload URL & parameters (Google Cloud Storage)
    StocklyAPI->>Shopify: 2. Streams Base64 buffer directly to Shopify storage
    StocklyAPI->>Shopify: 3. Snapshots current images to private product metafield
    StocklyAPI->>Shopify: 4. productCreateMedia with staged resource URL
    StocklyAPI->>Shopify: 5. productDeleteMedia (in replace mode)
    Shopify-->>StocklyAPI: Mutation success confirmation
    StocklyAPI-->>KiloApp: 200 OK (Optimization applied)
    end
```

### 1.2 Zero Database Overhead (0 Bytes Storage in DBs)
* Neither Kilo nor Stockly stores image binaries, raw image blobs, or rollback snapshots in SQL or NoSQL databases.
* All original image URLs, alt texts, dimensions, and positions are committed directly into the merchant's Shopify store as a private Product Metafield:
  * **Namespace:** `stockly`
  * **Key:** `kilo_media_backup`
  * **Type:** `json`
  * **Storefront Access:** `NONE`

### 1.3 100% Storefront Isolation
* The backup metafield is strictly private.
* It is inaccessible to Theme Liquid templates, Storefront GraphQL queries, search engine crawlers, or customer inspection.
* Only authenticated Shopify Admin sessions and Stockly's backend can read/write this metafield.

### 1.4 Zero Data Loss & 1-Click Rollback
* Before replacing or detaching any product media, Stockly automatically snapshots the current media configuration into the private metafield.
* If a merchant wishes to revert, original high-resolution assets are 100% restored with a single click.
* Rollback can be triggered from:
  1. **Kilo's web interface** via `POST /api/kilo/revert-product-media`.
  2. **Native Shopify Admin Product Details Page** via Stockly's installed Admin Action Extension (`product-kilo-media`).

---

## 2. Authentication & Single Sign-On (SSO) Handshake

### 2.1 The Handshake Flow
When a merchant clicks **"Open in Kilo"** inside Stockly, Stockly creates a signed HMAC-SHA256 JWT token valid for **24 hours** (`86,400 seconds`) and redirects the merchant:

```http
GET https://kilo.nazmulcodes.org/auth/shopify?shop={shop}&token={token}&source=stockly
```

### 2.2 JWT Token Structure (HS256)
* **Algorithm:** HMAC-SHA256 (`HS256`)
* **Header:**
  ```json
  {
    "alg": "HS256",
    "typ": "JWT"
  }
  ```
* **Payload:**
  ```json
  {
    "shop": "example-store.myshopify.com",
    "name": "example-store",
    "plan": "basic",
    "source": "stockly",
    "iat": 1758110000,
    "exp": 1758196400
  }
  ```
* **Validity Period:** 24 hours (`exp - iat = 86400`).

### 2.3 Kilo Client Implementation Requirement:
Upon receiving the browser request at `/auth/shopify`:
1. Parse `shop` and `token` from URL query parameters.
2. Store `token` in `localStorage` or session storage (e.g., key `kilo_stockly_token`).
3. For **every subsequent API call** from Kilo to Stockly, include the token in the `Authorization` header:
   ```http
   Authorization: Bearer <token>
   ```
4. If a request returns `401 Unauthorized`, notify the merchant that their 24-hour session has expired and prompt them to re-launch Kilo from their Stockly dashboard.

---

## 3. Stockly Backend API Reference

* **Production Base URL:** `https://stockly.nazmulcodes.org`
* **Development/Staging Base URL:** `https://dev.nazmulcodes.org`
* **CORS Whitelist:** Whitelisted for origin `https://kilo.nazmulcodes.org` with preflight `OPTIONS` handling.

---

### Endpoint 1: List Products & Media (`GET /api/kilo/products`)
Fetches the store's product catalog with pagination, current image URLs, image dimensions, alt text, and existing optimization status.

* **Method:** `GET`
* **Path:** `/api/kilo/products`
* **Query Parameters:**
  | Parameter | Type | Required | Default | Description |
  | :--- | :--- | :--- | :--- | :--- |
  | `limit` | `number` | No | `20` | Items per page (min: `1`, max: `50`). |
  | `cursor` | `string` | No | `null` | Pagination cursor (`endCursor` from previous page). |
  | `query` | `string` | No | `null` | Optional Shopify search filter (e.g. `status:active` or `title:shirt*`). |

* **Headers:**
  ```http
  Authorization: Bearer <token>
  ```

* **Response (`200 OK`):**
  ```json
  {
    "success": true,
    "shop": "example-store.myshopify.com",
    "pageInfo": {
      "hasNextPage": true,
      "endCursor": "eyJsYXN0X2lkIjoxMjM0NTZ9"
    },
    "products": [
      {
        "id": "9876543210",
        "gid": "gid://shopify/Product/9876543210",
        "title": "Classic Cotton T-Shirt",
        "handle": "classic-cotton-t-shirt",
        "status": "ACTIVE",
        "featuredImageUrl": "https://cdn.shopify.com/s/files/1/0000/0001/files/shirt-front.jpg",
        "mediaCount": 2,
        "optimized": false,
        "savingsPercent": null,
        "mode": null,
        "lastOptimizedAt": null,
        "images": [
          {
            "mediaId": "gid://shopify/MediaImage/11111111",
            "url": "https://cdn.shopify.com/s/files/1/0000/0001/files/shirt-front.jpg",
            "alt": "Front view of white cotton t-shirt",
            "width": 2048,
            "height": 2048
          },
          {
            "mediaId": "gid://shopify/MediaImage/22222222",
            "url": "https://cdn.shopify.com/s/files/1/0000/0001/files/shirt-back.jpg",
            "alt": "Back view of white cotton t-shirt",
            "width": 2048,
            "height": 2048
          }
        ]
      }
    ]
  }
  ```

#### Cursor-Based Pagination & Infinite Scroll Guide:
Because stores can have thousands of products, this endpoint uses Shopify's cursor pagination model to ensure constant `O(1)` performance:

1. **First Page Request:**
   ```http
   GET https://stockly.nazmulcodes.org/api/kilo/products?limit=20
   ```
2. **Next Page Request:**
   Extract `endCursor` from `response.pageInfo.endCursor` and pass it in `cursor`:
   ```http
   GET https://stockly.nazmulcodes.org/api/kilo/products?limit=20&cursor=eyJsYXN0X2lkIjoxMjM0NTZ9
   ```
3. **Frontend Implementation Example (Infinite Scroll / Load More):**
   ```typescript
   let nextCursor: string | null = null;
   let hasMore = true;

   async function loadNextProductBatch() {
     if (!hasMore) return;

     const token = localStorage.getItem('kilo_stockly_token');
     const url = new URL('https://stockly.nazmulcodes.org/api/kilo/products');
     url.searchParams.set('limit', '20');
     if (nextCursor) url.searchParams.set('cursor', nextCursor);

     const res = await fetch(url.toString(), {
       headers: { 'Authorization': `Bearer ${token}` }
     });
     const data = await res.json();

     if (data.success) {
       renderProducts(data.products);
       nextCursor = data.pageInfo.endCursor;
       hasMore = data.pageInfo.hasNextPage;
     }
   }
   ```

---

### Endpoint 2: Push Optimized Images to Shopify (`POST /api/kilo/sync-product-media`)
Uploads optimized images and updates product media in Shopify. 

> [!TIP]
> **Base64 or Hosted URL Support:**
> Kilo can send compressed images **directly as Base64 strings** (`"base64": "data:image/webp;base64,..."` or raw base64) OR as public URLs (`"url": "https://..."`).
> 
> When `base64` is passed, **Stockly automatically proxies the upload** into Shopify's staged upload infrastructure (`stagedUploadsCreate` -> Google Cloud Storage) and creates the media. Kilo never needs to pay for or maintain an external image CDN!

* **Method:** `POST`
* **Path:** `/api/kilo/sync-product-media`
* **Headers:**
  ```http
  Content-Type: application/json
  Authorization: Bearer <token>
  ```

* **Request Body (Example with Base64 - Recommended for Browser Blobs):**
  ```json
  {
    "productId": "9876543210",
    "mode": "replace",
    "savingsPercent": 74,
    "totalOriginalBytes": 8420000,
    "totalOptimizedBytes": 2189000,
    "optimizedImages": [
      {
        "base64": "data:image/webp;base64,UklGRmYAAABXRUJQVlA4...",
        "format": "webp",
        "alt": "Optimized front view of white cotton t-shirt",
        "sizeBytes": 245000
      },
      {
        "base64": "data:image/webp;base64,UklGRkIAAABXRUJQVlA4...",
        "format": "webp",
        "alt": "Optimized back view of white cotton t-shirt",
        "sizeBytes": 210000
      }
    ]
  }
  ```

* **Request Body (Example with Hosted URLs - Alternative):**
  ```json
  {
    "productId": "9876543210",
    "mode": "replace",
    "savingsPercent": 74,
    "totalOriginalBytes": 8420000,
    "totalOptimizedBytes": 2189000,
    "optimizedImages": [
      {
        "url": "https://kilo-cdn.nazmulcodes.org/temp/opt-shirt-front.webp",
        "format": "webp",
        "alt": "Optimized front view of white cotton t-shirt",
        "sizeBytes": 245000
      }
    ]
  }
  ```

* **Parameter Specifications:**
  | Field | Type | Required | Description |
  | :--- | :--- | :--- | :--- |
  | `productId` | `string` | **Yes** | Plain numeric ID (`"9876543210"`) or GraphQL GID (`"gid://shopify/Product/9876543210"`). |
  | `mode` | `string` | **Yes** | `"replace"` (detaches existing images, sets optimized images as primary) or `"keep_both"` (appends optimized images). |
  | `savingsPercent` | `number` | **Yes** | Integer or float percentage saved (e.g. `74` for 74%). |
  | `totalOriginalBytes` | `number` | No | Total uncompressed size before optimization. |
  | `totalOptimizedBytes` | `number` | No | Total compressed size after optimization. |
  | `optimizedImages` | `array` | **Yes** | Array of image objects. Each image object **must contain either `base64` or `url`**, plus optional `alt`, `format`, and `sizeBytes`. |

* **Response (`200 OK`):**
  ```json
  {
    "success": true,
    "shop": "example-store.myshopify.com",
    "productId": "9876543210",
    "mode": "replace",
    "mediaCount": 2,
    "savingsPercent": 74
  }
  ```

---

### Endpoint 3: Query Product Optimization & Backup Status (`GET /api/kilo/product-status`)
Reads real-time optimization status and private backup metadata for a single product directly from Shopify.

* **Method:** `GET`
* **Path:** `/api/kilo/product-status?productId={productId}`
* **Headers:**
  ```http
  Authorization: Bearer <token>
  ```

* **Response (`200 OK` - Optimized Product):**
  ```json
  {
    "success": true,
    "shop": "example-store.myshopify.com",
    "productId": "9876543210",
    "found": true,
    "productTitle": "Classic Cotton T-Shirt",
    "mediaCount": 2,
    "optimized": true,
    "backupData": {
      "version": 1,
      "status": "optimized",
      "lastOptimizedAt": "2026-09-17T12:40:00.000Z",
      "revertedAt": null,
      "mode": "replace",
      "savingsPercent": 74,
      "totalOriginalBytes": 8420000,
      "totalOptimizedBytes": 2189000,
      "previousMedia": [
        {
          "mediaId": "gid://shopify/MediaImage/11111111",
          "originalSourceUrl": "https://cdn.shopify.com/s/files/1/0000/0001/files/shirt-front.jpg",
          "alt": "Front view of white cotton t-shirt",
          "position": 1
        },
        {
          "mediaId": "gid://shopify/MediaImage/22222222",
          "originalSourceUrl": "https://cdn.shopify.com/s/files/1/0000/0001/files/shirt-back.jpg",
          "alt": "Back view of white cotton t-shirt",
          "position": 2
        }
      ],
      "kiloMedia": [
        {
          "mediaId": "gid://shopify/MediaImage/33333333",
          "url": "https://cdn.shopify.com/...",
          "format": "webp"
        },
        {
          "mediaId": "gid://shopify/MediaImage/44444444",
          "url": "https://cdn.shopify.com/...",
          "format": "webp"
        }
      ]
    }
  }
  ```

---

### Endpoint 4: 1-Click Rollback / Revert Media (`POST /api/kilo/revert-product-media`)
Restores the original high-resolution photos from the private Shopify metafield snapshot and detaches the optimized assets.

* **Method:** `POST`
* **Path:** `/api/kilo/revert-product-media`
* **Headers:**
  ```http
  Content-Type: application/json
  Authorization: Bearer <token>
  ```

* **Request Body:**
  ```json
  {
    "productId": "9876543210"
  }
  ```

* **Response (`200 OK`):**
  ```json
  {
    "success": true,
    "shop": "example-store.myshopify.com",
    "productId": "9876543210",
    "alreadyReverted": false,
    "restoredCount": 2,
    "message": "Restored 2 original images successfully."
  }
  ```

---

### 3.5 Standard Error Responses

All Stockly API endpoints return uniform JSON error responses accompanied by standard HTTP status codes:

```json
{
  "success": false,
  "error": "Descriptive error message"
}
```

| HTTP Status Code | Reason | Resolution |
| :--- | :--- | :--- |
| `401 Unauthorized` | Missing, tampered, or expired Bearer token. | Prompt merchant to re-authenticate by clicking "Open in Kilo" from Stockly. |
| `400 Bad Request` | Missing `productId`, empty `optimizedImages`, or missing both `base64` and `url`. | Validate request payload before calling the endpoint. |
| `404 Not Found` | Product ID does not exist in the merchant's store, or offline session missing. | Verify `productId`. |
| `405 Method Not Allowed` | Incorrect HTTP method (e.g. `GET` on a `POST` route). | Use the documented HTTP method. |
| `500 Internal Server Error` | Shopify Admin GraphQL rate limit or unexpected API error. | Retry with exponential backoff. |

---

## 4. Converting Browser Image Blobs to Base64 in Kilo

When Kilo compresses images in the browser or a web worker, the result is a JavaScript `Blob`. Kilo can convert the Blob to Base64 and dispatch it directly to Stockly:

```typescript
// Helper to convert a Blob to a Base64 data URL
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

// Example usage inside Kilo's optimization workflow
async function syncOptimizedImagesToStockly(productId: string, compressedBlobs: { blob: Blob; alt: string }[]) {
  const token = localStorage.getItem('kilo_stockly_token');

  const optimizedImages = await Promise.all(
    compressedBlobs.map(async (item) => ({
      base64: await blobToBase64(item.blob),
      format: "webp",
      alt: item.alt,
      sizeBytes: item.blob.size,
    }))
  );

  const response = await fetch('https://stockly.nazmulcodes.org/api/kilo/sync-product-media', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
    },
    body: JSON.stringify({
      productId,
      mode: 'replace',
      savingsPercent: 74,
      optimizedImages,
    }),
  });

  return await response.json();
}
```

---

## 5. Shopify Admin Product Extension Reference

Stockly includes an Admin UI Extension pre-installed on the Shopify Product Details page:
* **Handle:** `product-kilo-media`
* **Target:** `admin.product-details.action.render`
* **Menu Entry:** Under **More actions** -> `"Kilo Image Optimization & Rollback"`
* **Features:**
  1. Displays live savings statistics (`Savings %`, `Preserved Backup Photo Count`, `Optimization Date`).
  2. One-click **"Revert to Original Images"** button that executes rollback without opening any external tool.
  3. **"Open in Kilo"** button linking directly to Kilo's editor for that specific product.

---

## 6. Developer Implementation Checklist for Kilo Team

Follow this checklist to complete the integration inside Kilo:

1. [ ] **Route Handler for SSO:**
   - Implement route `/auth/shopify` in Kilo.
   - Extract `shop` and `token` from `window.location.search`.
   - Store in `localStorage.setItem('kilo_stockly_token', token)`.

2. [ ] **API Client Helper:**
   - Create a central fetch wrapper in Kilo pointing to `https://stockly.nazmulcodes.org/api/kilo/*`.
   - Automatically inject `Authorization: Bearer ${localStorage.getItem('kilo_stockly_token')}`.
   - **Important:** Kilo never contacts Shopify directly. All operations are sent to Stockly.

3. [ ] **Product Catalog & Browser UI:**
   - Call `GET /api/kilo/products?limit=20` to render store items with their current photos.
   - Implement infinite scroll or pagination using `pageInfo.endCursor`.

4. [ ] **Media Optimization & Direct Base64 Sync:**
   - Compress images in WebP/AVIF format client-side as `Blob`.
   - Convert `Blob` to Base64 data URLs.
   - Call `POST /api/kilo/sync-product-media` with the Base64 payloads. Stockly will proxy the staged upload to Shopify and register the media.

5. [ ] **Rollback Support:**
   - Display a "Revert" button for products marked with `"optimized": true`.
   - Call `POST /api/kilo/revert-product-media` on click.

---

## 7. Official Support & Inquiries

For technical coordination, API secret keys, or questions:
* **Official Business Email:** `info@nazmulcodes.org`
* **Production Status & Dashboard:** `https://stockly.nazmulcodes.org`
