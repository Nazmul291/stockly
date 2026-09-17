import '@shopify/ui-extensions';

//@ts-ignore
declare module './src/index.ts' {
  interface CreatePurchaseOrderDraftInput {
    /**
     * Product title, variant name, or SKU to reorder.
     */
    productQuery: string;
    /**
     * Number of units to order. If not provided, Stockly will calculate recommended quantity based on sales velocity.
     */
    quantity?: number;
    /**
     * Name of the supplier. If not provided, Stockly automatically uses the supplier already linked to this product.
     */
    supplierName?: string;
    /**
     * Warehouse or store location receiving the inventory.
     */
    destinationLocation?: string;
    /**
     * Special instructions or notes for the purchase order.
     */
    notes?: string;
    /**
     * Set to true only when the merchant has explicitly confirmed the staging preview card.
     */
    confirm?: boolean;
    [k: string]: unknown;
  }

  type CreatePurchaseOrderDraftOutput = unknown;
  interface CheckStockoutRisksInput {
    /**
     * Forecast horizon in days (e.g., 7, 14, or 30 days). Default is 14 days.
     */
    daysAhead?: number;
    [k: string]: unknown;
  }

  type CheckStockoutRisksOutput = unknown;
  interface SuggestInventoryTransferInput {
    /**
     * Optional product title or SKU to balance across locations.
     */
    productQuery?: string;
    /**
     * Source location name or ID with surplus stock.
     */
    originLocation?: string;
    /**
     * Destination location name or ID needing inventory.
     */
    destinationLocation?: string;
    /**
     * Set to true to commit and create the transfer draft in Stockly.
     */
    confirm?: boolean;
    [k: string]: unknown;
  }

  type SuggestInventoryTransferOutput = unknown;
  interface UpdateInventoryThresholdInput {
    /**
     * Product title or SKU to update.
     */
    productQuery: string;
    /**
     * New low-stock threshold quantity.
     */
    threshold: number;
    [k: string]: unknown;
  }

  type UpdateInventoryThresholdOutput = unknown;
  interface ShopifyTools {
    /**
     * Prepares or creates a Purchase Order draft in Stockly. Automatically checks if the product has an attached supplier, calculates costs and lead times, and prompts if supplier info is missing.
     */
    register(
      name: 'create_purchase_order_draft',
      handler: (
        input: CreatePurchaseOrderDraftInput,
      ) =>
        | CreatePurchaseOrderDraftOutput
        | Promise<CreatePurchaseOrderDraftOutput>,
    ): () => void;
    /**
     * Discovers products running out of stock soon based on real-time sales velocity, current inventory, and supplier lead times.
     */
    register(
      name: 'check_stockout_risks',
      handler: (
        input: CheckStockoutRisksInput,
      ) => CheckStockoutRisksOutput | Promise<CheckStockoutRisksOutput>,
    ): () => void;
    /**
     * Finds inventory imbalances between multi-location warehouses and retail stores, recommending optimal stock transfers.
     */
    register(
      name: 'suggest_inventory_transfer',
      handler: (
        input: SuggestInventoryTransferInput,
      ) =>
        | SuggestInventoryTransferOutput
        | Promise<SuggestInventoryTransferOutput>,
    ): () => void;
    /**
     * Adjusts the low-stock alert threshold for a specific product or SKU in Stockly.
     */
    register(
      name: 'update_inventory_threshold',
      handler: (
        input: UpdateInventoryThresholdInput,
      ) =>
        | UpdateInventoryThresholdOutput
        | Promise<UpdateInventoryThresholdOutput>,
    ): () => void;
  }

  const shopify: import('@shopify/ui-extensions/admin').WithGeneratedTools<
    import('@shopify/ui-extensions/admin.app.tools.data').Api,
    ShopifyTools
  >;
  const globalThis: { shopify: typeof shopify };
}
