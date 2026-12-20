export type TabId = 'dashboard' | 'sales' | 'control' | 'products' | 'channels' | 'settings';

export type PaymentMethod = 'CB' | 'Espèces';

export type PeriodFilter = 'today' | '7d' | 'month' | 'all';

export type ThemeMode = 'dark' | 'light';

export type ChannelType = 'market' | 'consignment' | 'direct' | 'online';

export type SalesViewMode = 'cards' | 'list';

export type DiscountType = 'none' | 'percent' | 'amount';

export interface ArgosSettings {
  supabaseUrl: string;
  supabaseKey: string;
  sumupProxyUrl: string;
  sumupApiKey: string;
  sumupMerchantCode: string;
}

export interface Channel {
  id: string;
  name: string;
  type: ChannelType;
  stand_fee: number;
  commission_rate: number;
  start_date: string | null;
  end_date: string | null;
  is_active: boolean;
  created_at: string;
}

export type ChannelInput = Omit<Channel, 'id' | 'created_at'>;

export interface Product {
  id: string;
  name: string;
  category: string;
  format: string;
  cost_price: number;
  sale_price: number;
  stock: number;
  sumup_sku?: string | null;
  is_active: boolean;
  created_at: string;
}

export type ProductInput = Omit<Product, 'id' | 'created_at'>;

export interface ChannelProduct {
  id: string;
  channel_id: string;
  product_id: string;
  is_listed: boolean;
  override_price: number | null;
  allocated_stock: number;
  last_restocked_at: string | null;
  created_at: string;
  updated_at: string;
}

export type ChannelProductInput = {
  channel_id: string;
  product_id: string;
  is_listed?: boolean;
  override_price?: number | null;
  allocated_stock?: number;
  last_restocked_at?: string | null;
};

export interface SyncLog {
  id: string;
  source: string;
  status: 'ok' | 'warning' | 'error';
  fetched_count: number;
  inserted_count: number;
  matched_count: number;
  unmatched_count: number;
  message: string | null;
  ran_at: string;
}

export interface SaleItem {
  id: string;
  sale_id: string;
  product_id: string | null;
  product_name: string;
  quantity: number;
  unit_price: number;
  unit_cost: number;
  payment_method?: 'cb' | 'especes';
}

export interface Sale {
  id: string;
  total_amount: number;
  total_cost: number;
  net_margin: number;
  payment_method: PaymentMethod;
  channel_id?: string | null;
  event_name: string | null;
  sumup_transaction_id: string | null;
  created_at: string;
  items: SaleItem[];
  pendingSync?: boolean;
}

export interface SaleItemInput {
  product_id: string | null;
  product_name: string;
  quantity: number;
  unit_price: number;
  unit_cost: number;
}

export interface NewSalePayload {
  id?: string;
  payment_method: PaymentMethod;
  channel_id?: string | null;
  event_name?: string | null;
  sumup_transaction_id?: string | null;
  created_at?: string;
  items: SaleItemInput[];
}

export interface UpdateSalePayload {
  payment_method: PaymentMethod;
  channel_id: string | null;
  event_name: string | null;
  created_at: string;
  items: SaleItemInput[];
}

export interface QueuedSale {
  id: string;
  payload: NewSalePayload;
  sale: Sale;
  attempts: number;
  lastError: string | null;
  queuedAt: string;
}

export interface ChannelLiveStats {
  revenue: number;
  cardTotal: number;
  cashTotal: number;
  itemCount: number;
  saleCount: number;
}

export interface HourlySalesPoint {
  hour: number;
  hourLabel: string;
  revenue: number;
  cumulativeRevenue: number;
  saleCount: number;
}

export interface CartEntry {
  product: Product;
  quantity: number;
}

export interface SumUpTransactionRaw {
  id?: string;
  transaction_code?: string;
  amount?: number | string;
  currency?: string;
  timestamp?: string;
  status?: string;
  payment_type?: string;
  product_summary?: string;
  simple_payment_type?: string;
}

export interface SumUpLinkRaw {
  rel?: string;
  href?: string;
}

export interface SumUpDateRange {
  oldestTime?: string;
  newestTime?: string;
  limit?: number;
  maxPages?: number;
}

export interface SumUpMatchedFuzzyPair {
  sale_id: string;
  sumup_transaction_id: string;
}

export type SumUpDiscrepancyType = 'missing_in_argos' | 'extra_in_argos';

export interface SumUpDiscrepancy {
  id: string;
  type: SumUpDiscrepancyType;
  amount: number;
  created_at: string;
  sumup_transaction_id: string | null;
  sale_id: string | null;
  channel_id: string | null;
  event_name: string | null;
  label: string;
  itemsSummary?: string;
}

export interface SumUpReconciliationResult {
  ok: boolean;
  error?: string;
  fetched: number;
  pagesFetched: number;
  hasMore: boolean;
  matchedExact: number;
  matchedFuzzy: number;
  fuzzyMatches: SumUpMatchedFuzzyPair[];
  ignored: number;
  discrepancies: SumUpDiscrepancy[];
  corsBlocked: boolean;
  usedProxy: boolean;
  message: string;
}

export interface SumUpSyncStatus {
  syncing: boolean;
  lastSyncedAt: string | null;
  lastMessage: string | null;
  lastKind: 'success' | 'warning' | 'error' | null;
  hasMore: boolean;
  pagesFetched: number;
}

export interface DashboardStats {
  revenue: number;
  totalCost: number;
  grossMargin: number;
  grossMarginRate: number;
  standFeesTotal: number;
  commissionsTotal: number;
  netMargin: number;
  marginRate: number;
  saleCount: number;
  averageBasket: number;
  cardAmount: number;
  cardCount: number;
  cardPercent: number;
  cashAmount: number;
  cashCount: number;
  cashPercent: number;
  topProducts: Array<{
    key: string;
    name: string;
    quantity: number;
    revenue: number;
    margin: number;
  }>;
  eventBreakdown: Array<{
    name: string;
    channelId: string | null;
    channelType: ChannelType | null;
    saleCount: number;
    revenue: number;
    grossMargin: number;
    standFee: number;
    commission: number;
    margin: number;
  }>;
}

export interface ReconciliationSummary {
  totalAmount: number;
  saleCount: number;
  cardTotal: number;
  cardCount: number;
  sumupCardTotal: number;
  sumupCardCount: number;
  manualCardTotal: number;
  manualCardCount: number;
  cashTotal: number;
  cashCount: number;
}

export interface ChannelComparisonRow {
  key: string;
  channelId: string | null;
  name: string;
  channelType: ChannelType | null;
  saleCount: number;
  itemCount: number;
  revenue: number;
  shareOfRevenue: number;
  averageBasket: number;
  grossMargin: number;
  standFee: number;
  commission: number;
  deductionsTotal: number;
  netMargin: number;
  netMarginRate: number;
}

export interface ChannelComparisonReport {
  rows: ChannelComparisonRow[];
  totalSales: number;
  totalItems: number;
  totalRevenue: number;
  totalGrossMargin: number;
  totalStandFees: number;
  totalCommissions: number;
  totalDeductions: number;
  totalNetMargin: number;
  overallNetMarginRate: number;
}
