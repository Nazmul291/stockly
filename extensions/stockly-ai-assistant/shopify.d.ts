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
     * Product title, variant name, or SKU to calculate reorder quantities for.
     */
    productQuery: string;
    /**
     * Optional target quantity for calculation.
     */
    quantity?: number;
    /**
     * Optional supplier name to evaluate.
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
     * Optional product title or SKU to evaluate across store locations.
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

  interface GetAppPageLinkInput {
    /**
     * Target page in Stock Alert. Allowed values: 'notifications', 'settings', 'integrations', 'suppliers', 'forecast_rules', 'reorder_planner', 'purchase_orders', 'transfers', 'back_in_stock', 'products', 'alert_history', 'analytics', 'dashboard'.
     */
    page: string;
    [k: string]: unknown;
  }

  interface GetAppPageLinkOutput {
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
     * Calculates recommended reorder quantities, supplier lead times, and estimated costs in Stock Alert.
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
     * Calculates demand forecasts and stockout risk timelines based on inventory sales velocity and supplier lead times in Stock Alert.
     */
    register(
      name: 'check_stockout_risks',
      handler: (
        input: CheckStockoutRisksInput,
      ) => CheckStockoutRisksOutput | Promise<CheckStockoutRisksOutput>,
    ): () => void;
    /**
     * Identifies inventory imbalances between multi-location warehouses and retail stores in Stock Alert.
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
    /**
     * Provides direct navigation links to Stock Alert pages including Notification Center, Settings, Integrations, Suppliers, Forecast Rules, Reorder Planner, Purchase Orders, Transfers, Back in Stock, Products, Alert History, Analytics, or Dashboard.
     */
    register(
      name: 'get_app_page_link',
      handler: (
        input: GetAppPageLinkInput,
      ) => GetAppPageLinkOutput | Promise<GetAppPageLinkOutput>,
    ): () => void;
  }

  const shopify: import('@shopify/ui-extensions/admin').WithGeneratedTools<
    import('@shopify/ui-extensions/admin.app.tools.data').Api,
    ShopifyTools
  >;
  const globalThis: { shopify: typeof shopify };
}
