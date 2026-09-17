# Kilo ↔ Stockly Integration Specification & API Reference 🚀

This document defines the complete technical architecture and API contracts for connecting **Kilo** (`kilo.nazmulcodes.org`) with **Stockly** (`stockly.nazmulcodes.org`) for Shopify product image optimization, private metafield backups, and 1-click rollbacks.

---

## 1. Architectural Tenets & Core Guarantees

1. **Zero Database Overhead (0 Bytes Storage in DBs):**
   - Neither Kilo nor Stockly stores image binaries or backup snapshots in SQL/NoSQL databases.
   - All rollback snapshots are committed directly into the merchant's store inside private Shopify Product Metafields:
     - **Namespace:** `stockly`
     - **Key:** `kilo_media_backup`
     - **Type:** `json`
     - **Storefront Access:** `NONE`

2. **100% Storefront Isolation:**
   - The backup metafield has zero storefront exposure.
   - It is inaccessible to Theme Liquid templates, Storefront GraphQL APIs, search crawlers, or customer inspection.
   - Only authenticated Shopify Admin sessions and Stockly's backend can read/write this metafield.

3. **Zero Data Loss Guarantee:**
   - Before any image is replaced or detached from a product, Stockly creates and saves a snapshot of the current media (original CDN URLs, alt text, positions, variant associations) into the private metafield.
   - If a merchant dislikes the optimization or encounters any issue, original high-resolution assets are 100% restorable with a single click.

4. **1-Click Rollback via Shopify Admin Extension:**
   - A native Shopify Admin Product Action Extension (**Kilo Image Optimization & Rollback**) is rendered on the product details page under "More actions".
   - Merchants can view real-time optimization status (savings %, mode used, backup photo count) and trigger a 1-click restore.

---

## 2. Authentication & Single Sign-On (SSO) Handshake

When a merchant accesses Kilo from Stockly, Stockly mints an HMAC-SHA256 signed JWT token and redirects them:

* **Redirect URL:**
  `https://kilo.nazmulcodes.org/auth/shopify?shop={shop}&token={token}&source=stockly`

### Token Structure (HS256)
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
    "email": "merchant@example.com",
    "plan": "basic",
    "source": "stockly",
    "iat": 1758110000,
    "exp": 1758110600
  }
  ```
* **Secret:** Signed with the app's `SHOPIFY_API_SECRET`.

### Action in Kilo:
Upon receiving the redirect at `/auth/shopify`, parse and save `shop` and `token` in `localStorage` or session state. Pass this token as:
```http
Authorization: Bearer <token>
```
for all subsequent cross-origin API calls to Stockly.

---

## 3. Stockly Backend API Endpoints

* **Production URL:** `https://stockly.nazmulcodes.org`
* **Development/Staging URL:** `https://dev.nazmulcodes.org`
* **CORS Policy:** Whitelisted for `https://kilo.nazmulcodes.org` with preflight `OPTIONS` support.

---

### Endpoint 1: Push Optimized Images to Shopify
Dispatches client-side compressed images to Stockly. Stockly backs up current product media to the private metafield, then attaches the optimized images to the product in Shopify.

* **Method:** `POST`
* **Path:** `/api/kilo/sync-product-media`
* **Headers:**
  ```http
  Content-Type: application/json
  Authorization: Bearer <token>
  ```

* **Request Body:**
  ```json
  {
    "productId": "1234567890",
    "mode": "replace",
    "savingsPercent": 74,
    "totalOriginalBytes": 8420000,
    "totalOptimizedBytes": 2189000,
    "optimizedImages": [
      {
        "url": "https://kilo-cdn.nazmulcodes.org/temp/optimized-variant-1.webp",
        "format": "webp",
        "alt": "Smart generated descriptive alt text",
        "sizeBytes": 24500
      }
    ]
  }
  ```

| Parameter | Type | Description |
| :--- | :--- | :--- |
| `productId` | `string` | **Required.** Plain numeric ID or GraphQL GID (`gid://shopify/Product/1234567890`). |
| `mode` | `string` | **Required.** `"replace"` (replaces previous product media) or `"keep_both"` (adds optimized media alongside existing photos). |
| `savingsPercent` | `number` | Calculated percentage of payload size saved. |
| `totalOriginalBytes` | `number` | Original uncompressed media total bytes. |
| `totalOptimizedBytes` | `number` | Total bytes of optimized media. |
| `optimizedImages` | `array` | Array of optimized image objects containing `url`, `format`, `alt`, and `sizeBytes`. |

* **Response (`200 OK`):**
  ```json
  {
    "success": true,
    "shop": "example-store.myshopify.com",
    "productId": "1234567890",
    "mode": "replace",
    "mediaCount": 1,
    "savingsPercent": 74
  }
  ```

---

### Endpoint 2: Query Product Optimization & Backup Status
Queries real-time optimization status, savings data, and backup state for a product directly from Shopify.

* **Method:** `GET`
* **Path:** `/api/kilo/product-status?productId={productId}`
* **Headers:**
  ```http
  Authorization: Bearer <token>
  ```

* **Response (`200 OK`):**
  ```json
  {
    "success": true,
    "shop": "example-store.myshopify.com",
    "productId": "1234567890",
    "found": true,
    "productTitle": "Classic Cotton T-Shirt",
    "mediaCount": 4,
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
          "mediaId": "gid://shopify/MediaImage/11223344",
          "originalSourceUrl": "https://cdn.shopify.com/.../original-1.jpg",
          "alt": "Front View",
          "position": 1
        }
      ],
      "kiloMedia": [
        {
          "mediaId": "gid://shopify/MediaImage/55667788",
          "url": "https://...",
          "format": "webp"
        }
      ]
    }
  }
  ```

---

### Endpoint 3: 1-Click Rollback / Revert Media
Restores the original high-resolution photos from the private Shopify metafield snapshot and cleans up modified assets.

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
    "productId": "1234567890"
  }
  ```

* **Response (`200 OK`):**
  ```json
  {
    "success": true,
    "shop": "example-store.myshopify.com",
    "productId": "1234567890",
    "alreadyReverted": false,
    "restoredCount": 4,
    "message": "Restored 4 original images successfully."
  }
  ```

---

## 4. Shopify Admin Product Extension Reference

Stockly includes an Admin UI Extension on the Shopify Product Details page:
* **Handle:** `product-kilo-media`
* **Target:** `admin.product-details.action.render`
* **Menu Title:** `"Kilo Image Optimization & Rollback"` (accessible via **More actions** on any product page)

### Extension Capabilities:
1. Displays real-time optimization status (Savings %, Mode used, Preserved backup photo count).
2. Provides a **"Revert to Original Images"** button that executes the rollback without data loss.
3. Provides an **"Open in Kilo"** deep link to launch the batch optimizer directly for that product.
