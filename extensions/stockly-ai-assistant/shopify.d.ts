import '@shopify/ui-extensions';

//@ts-ignore
declare module './src/index.js' {
  interface SearchInput {
    /**
     * Search query string (product title, SKU, supplier name, or subscriber email)
     */
    query?: string;
    /**
     * Cursor for pagination
     */
    after?: string;
    /**
     * Number of results to return (default: 10)
     */
    first?: number;
    [k: string]: unknown;
  }

  interface SearchOutput {
    results?: {
      /**
       * Unique identifier for the result
       */
      id: string;
      /**
       * The category/type of the result
       */
      type: string;
      /**
       * URL to view or act upon the resource
       */
      url?: string;
      /**
       * Display title for the result
       */
      title?: string;
      /**
       * Detailed summary or status
       */
      description?: string;
      [k: string]: unknown;
    }[];
    pageInfo?: {
      hasNextPage?: boolean;
      hasPreviousPage?: boolean;
      startCursor?: string;
      endCursor?: string;
      [k: string]: unknown;
    };
    [k: string]: unknown;
  }

  interface GetReorderRecommendationInput {
    /**
     * Product title, variant name, or SKU to check for reordering.
     */
    productQuery: string;
    /**
     * Optional desired number of units to order.
     */
    quantity?: number;
    /**
     * Optional supplier name if merchant prefers a specific vendor.
     */
    supplierName?: string;
    [k: string]: unknown;
  }

  interface GetReorderRecommendationOutput {
    results?: {
      id: string;
      type: string;
      url?: string;
      title?: string;
      description?: string;
      [k: string]: unknown;
    }[];
    pageInfo?: {
      hasNextPage?: boolean;
      hasPreviousPage?: boolean;
      startCursor?: string;
      endCursor?: string;
      [k: string]: unknown;
    };
    [k: string]: unknown;
  }

  interface CheckStockoutRisksInput {
    /**
     * Forecast horizon in days (e.g. 7, 14, or 30 days). Default is 14 days.
     */
    daysAhead?: number;
    [k: string]: unknown;
  }

  interface CheckStockoutRisksOutput {
    results?: {
      id: string;
      type: string;
      url?: string;
      title?: string;
      description?: string;
      [k: string]: unknown;
    }[];
    pageInfo?: {
      hasNextPage?: boolean;
      hasPreviousPage?: boolean;
      startCursor?: string;
      endCursor?: string;
      [k: string]: unknown;
    };
    [k: string]: unknown;
  }

  interface FindTransferRecommendationsInput {
    /**
     * Optional product title or SKU to balance across store locations.
     */
    productQuery?: string;
    [k: string]: unknown;
  }

  interface FindTransferRecommendationsOutput {
    results?: {
      id: string;
      type: string;
      url?: string;
      title?: string;
      description?: string;
      [k: string]: unknown;
    }[];
    pageInfo?: {
      hasNextPage?: boolean;
      hasPreviousPage?: boolean;
      startCursor?: string;
      endCursor?: string;
      [k: string]: unknown;
    };
    [k: string]: unknown;
  }

  interface GetLowStockSummaryInput {
    /**
     * Maximum number of low-stock items to retrieve (default: 10).
     */
    limit?: number;
    [k: string]: unknown;
  }

  interface GetLowStockSummaryOutput {
    results?: {
      id: string;
      type: string;
      url?: string;
      title?: string;
      description?: string;
      [k: string]: unknown;
    }[];
    pageInfo?: {
      hasNextPage?: boolean;
      hasPreviousPage?: boolean;
      startCursor?: string;
      endCursor?: string;
      [k: string]: unknown;
    };
    [k: string]: unknown;
  }

  interface SearchBackInStockSubscribersInput {
    /**
     * Optional product title or SKU to filter subscribers.
     */
    productQuery?: string;
    [k: string]: unknown;
  }

  interface SearchBackInStockSubscribersOutput {
    results?: {
      id: string;
      type: string;
      url?: string;
      title?: string;
      description?: string;
      [k: string]: unknown;
    }[];
    pageInfo?: {
      hasNextPage?: boolean;
      hasPreviousPage?: boolean;
      startCursor?: string;
      endCursor?: string;
      [k: string]: unknown;
    };
    [k: string]: unknown;
  }

  interface ShopifyTools {
    /**
     * Search for inventory alerts, purchase orders, suppliers, and back-in-stock subscribers in Stockly.
     */
    register(
      name: 'search',
      handler: (input: SearchInput) => SearchOutput | Promise<SearchOutput>,
    ): () => void;
    /**
     * Calculates purchase order reorder quantities, attached supplier lead times, and estimated costs in Stockly.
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
     * Calculates 7-day, 14-day, 30-day, and 60-day demand forecasts, stockout risks, and replenishment needs based on sales velocity and supplier lead times in Stockly / Stock Alert.
     */
    register(
      name: 'check_stockout_risks',
      handler: (
        input: CheckStockoutRisksInput,
      ) => CheckStockoutRisksOutput | Promise<CheckStockoutRisksOutput>,
    ): () => void;
    /**
     * Discovers inventory imbalances between multi-location warehouses and retail stores in Stockly.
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
     * Summarizes products currently at or below their low-stock threshold in Stockly.
     */
    register(
      name: 'get_low_stock_summary',
      handler: (
        input: GetLowStockSummaryInput,
      ) => GetLowStockSummaryOutput | Promise<GetLowStockSummaryOutput>,
    ): () => void;
    /**
     * Searches customer subscribers waiting for restock alerts on out-of-stock products in Stockly.
     */
    register(
      name: 'search_back_in_stock_subscribers',
      handler: (
        input: SearchBackInStockSubscribersInput,
      ) =>
        | SearchBackInStockSubscribersOutput
        | Promise<SearchBackInStockSubscribersOutput>,
    ): () => void;
  }

  const shopify: import('@shopify/ui-extensions/admin').WithGeneratedTools<
    import('@shopify/ui-extensions/admin.app.tools.data').Api,
    ShopifyTools
  >;
  const globalThis: { shopify: typeof shopify };
}
