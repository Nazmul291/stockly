import '@shopify/ui-extensions';

//@ts-ignore
declare module './src/index.ts' {
  interface GetReorderRecommendationInput {
    /**
     * Product title, variant name, or SKU to check for reordering.
     */
    productQuery: string;
    /**
     * Optional desired number of units. If not provided, Stock Alert calculates optimal quantity based on sales velocity.
     */
    quantity?: number;
    /**
     * Optional supplier name if merchant prefers a specific supplier.
     */
    supplierName?: string;
    [k: string]: unknown;
  }

  type GetReorderRecommendationOutput = unknown;
  interface CheckStockoutRisksInput {
    /**
     * Forecast horizon in days (e.g. 7, 14, or 30 days). Default is 14 days.
     */
    daysAhead?: number;
    [k: string]: unknown;
  }

  type CheckStockoutRisksOutput = unknown;
  interface FindTransferRecommendationsInput {
    /**
     * Optional product title or SKU to check for location transfers.
     */
    productQuery?: string;
    [k: string]: unknown;
  }

  type FindTransferRecommendationsOutput = unknown;
  interface GetLowStockSummaryInput {
    /**
     * Maximum number of low-stock items to retrieve (default: 10).
     */
    limit?: number;
    [k: string]: unknown;
  }

  type GetLowStockSummaryOutput = unknown;
  interface ShopifyTools {
    /**
     * Calculates purchase order reorder quantities, attached supplier lead times, and estimated costs for products in Stock Alert. Returns recommendations and direct link to open the purchase order draft in the app.
     */
    register(
      name: 'get_reorder_recommendation',
      handler: (
        input: GetReorderRecommendationInput,
      ) =>
        | GetReorderRecommendationOutput
        | Promise<GetReorderRecommendationOutput>,
    ): () => void;
    /**
     * Discovers products running out of stock soon in Stock Alert based on real-time sales velocity, current inventory levels, and supplier lead times.
     */
    register(
      name: 'check_stockout_risks',
      handler: (
        input: CheckStockoutRisksInput,
      ) => CheckStockoutRisksOutput | Promise<CheckStockoutRisksOutput>,
    ): () => void;
    /**
     * Discovers inventory imbalances between multi-location warehouses and retail stores in Stock Alert, recommending optimal stock transfers to prevent stockouts.
     */
    register(
      name: 'find_transfer_recommendations',
      handler: (
        input: FindTransferRecommendationsInput,
      ) =>
        | FindTransferRecommendationsOutput
        | Promise<FindTransferRecommendationsOutput>,
    ): () => void;
    /**
     * Summarizes products currently at or below their low-stock threshold in Stock Alert with sales velocity and reorder suggestions.
     */
    register(
      name: 'get_low_stock_summary',
      handler: (
        input: GetLowStockSummaryInput,
      ) => GetLowStockSummaryOutput | Promise<GetLowStockSummaryOutput>,
    ): () => void;
  }

  const shopify: import('@shopify/ui-extensions/admin').WithGeneratedTools<
    import('@shopify/ui-extensions/admin.app.tools.data').Api,
    ShopifyTools
  >;
  const globalThis: { shopify: typeof shopify };
}
