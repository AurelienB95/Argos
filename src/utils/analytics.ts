import type {
  CartEntry,
  Channel,
  ChannelLiveStats,
  ChannelType,
  DashboardStats,
  HourlySalesPoint,
  PaymentMethod,
  PeriodFilter,
  QueuedSale,
  ReconciliationSummary,
  Sale,
  SumUpDiscrepancy,
  SumUpMatchedFuzzyPair,
  SumUpTransactionRaw,
} from '../types';

export function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(value) ? value : 0);
}

export function formatPercent(value: number, digits = 1): string {
  const safe = Number.isFinite(value) ? value : 0;
  return `${new Intl.NumberFormat('fr-FR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(safe)} %`;
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatDateShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: 'short',
  }).format(date);
}

export function getChannelTypeLabel(type: ChannelType): string {
  switch (type) {
    case 'market':
      return 'Marché';
    case 'consignment':
      return 'Dépôt-vente';
    case 'direct':
      return 'Direct';
  }
}

export function resolveSaleChannel(sale: Sale, channels: Channel[]): Channel | null {
  if (channels.length === 0) return null;
  if (sale.channel_id) {
    const byId = channels.find((c) => c.id === sale.channel_id);
    if (byId) return byId;
  }
  const eventLabel = sale.event_name?.trim().toLowerCase();
  if (eventLabel) {
    const byName = channels.find((c) => c.name.trim().toLowerCase() === eventLabel);
    if (byName) return byName;
  }
  return null;
}

export function formatChannelDateRange(channel: Pick<Channel, 'start_date' | 'end_date'>): string {
  if (!channel.start_date && !channel.end_date) return '';
  if (channel.start_date && channel.end_date && channel.start_date !== channel.end_date) {
    return `${formatDateShort(channel.start_date)} – ${formatDateShort(channel.end_date)}`;
  }
  return formatDateShort((channel.start_date || channel.end_date) as string);
}

function normalizeDateKey(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
  return match ? match[1] : null;
}

export function toLocalDateKey(iso: string): string | null {
  const trimmed = iso?.trim();
  if (!trimmed) return null;
  // Pure YYYY-MM-DD strings stay untouched to avoid UTC shift
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) return null;
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getDateSpanDays(startKey: string, endKey: string): number {
  const startMs = Date.parse(`${startKey}T00:00:00Z`);
  const endMs = Date.parse(`${endKey}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return Number.MAX_SAFE_INTEGER;
  return Math.max(0, Math.round(Math.abs(endMs - startMs) / 86_400_000));
}

export function findChannelForDate(isoDate: string, channels: Channel[]): Channel | null {
  const txDay = toLocalDateKey(isoDate);
  if (!txDay || channels.length === 0) return null;

  const candidates: Array<{channel: Channel; spanDays: number}> = [];

  for (const channel of channels) {
    const startRaw = normalizeDateKey(channel.start_date);
    const endRaw = normalizeDateKey(channel.end_date);
    if (!startRaw && !endRaw) continue;

    const boundA = startRaw ?? endRaw!;
    const boundB = endRaw ?? startRaw!;
    const minDay = boundA <= boundB ? boundA : boundB;
    const maxDay = boundA <= boundB ? boundB : boundA;

    if (txDay >= minDay && txDay <= maxDay) {
      candidates.push({channel, spanDays: getDateSpanDays(minDay, maxDay)});
    }
  }

  if (candidates.length === 0) return null;

  // Prefer markets over other dated channels, then shortest (most specific) date span, then active, then newest
  candidates.sort((a, b) => {
    const aMarket = a.channel.type === 'market' ? 0 : 1;
    const bMarket = b.channel.type === 'market' ? 0 : 1;
    if (aMarket !== bMarket) return aMarket - bMarket;
    if (a.spanDays !== b.spanDays) return a.spanDays - b.spanDays;
    const aActive = a.channel.is_active ? 0 : 1;
    const bActive = b.channel.is_active ? 0 : 1;
    if (aActive !== bActive) return aActive - bActive;
    return (
      new Date(b.channel.created_at).getTime() - new Date(a.channel.created_at).getTime()
    );
  });

  return candidates[0].channel;
}

export interface AutoChannelGroup {
  key: string;
  channel: Channel | null;
  label: string;
  count: number;
  totalAmount: number;
  isAutoMatched: boolean;
}

export interface AutoChannelAttributionSummary {
  groups: AutoChannelGroup[];
  matchedCount: number;
  unmatchedCount: number;
  totalAmount: number;
}

export function groupDiscrepanciesByAutoChannel(
  discrepancies: SumUpDiscrepancy[],
  channels: Channel[],
  fallbackChannelId: string | null = null
): AutoChannelAttributionSummary {
  const fallbackChannel = fallbackChannelId
    ? channels.find((c) => c.id === fallbackChannelId) ?? null
    : null;

  const groupMap = new Map<string, AutoChannelGroup>();
  let matchedCount = 0;
  let unmatchedCount = 0;
  let totalAmount = 0;

  for (const item of discrepancies) {
    if (item.type !== 'missing_in_argos' || !item.sumup_transaction_id) continue;

    const autoChannel = findChannelForDate(item.created_at, channels);
    const resolved = autoChannel ?? fallbackChannel;
    const isAutoMatched = autoChannel !== null;

    if (isAutoMatched) matchedCount += 1;
    else unmatchedCount += 1;

    const amount = Number.isFinite(item.amount) ? item.amount : 0;
    totalAmount += amount;

    const key = resolved ? `${resolved.id}:${isAutoMatched ? 'auto' : 'fallback'}` : 'direct:fallback';
    const existing = groupMap.get(key) ?? {
      key,
      channel: resolved,
      label: resolved ? resolved.name : 'Direct (aucun canal)',
      count: 0,
      totalAmount: 0,
      isAutoMatched,
    };
    existing.count += 1;
    existing.totalAmount = roundCurrency(existing.totalAmount + amount);
    groupMap.set(key, existing);
  }

  const groups = Array.from(groupMap.values()).sort((a, b) => {
    if (a.isAutoMatched !== b.isAutoMatched) return a.isAutoMatched ? -1 : 1;
    return b.count - a.count || b.totalAmount - a.totalAmount;
  });

  return {
    groups,
    matchedCount,
    unmatchedCount,
    totalAmount: roundCurrency(totalAmount),
  };
}

export interface UnitMargin {
  amount: number;
  rate: number;
}

export function calculateUnitMargin(salePrice: number, costPrice: number): UnitMargin {
  const safeSale = Number.isFinite(salePrice) ? salePrice : 0;
  const safeCost = Number.isFinite(costPrice) ? costPrice : 0;
  const amount = roundCurrency(safeSale - safeCost);
  const rate = safeSale > 0 ? roundCurrency((amount / safeSale) * 100) : 0;
  return {amount, rate};
}

export interface CartTotals {
  itemCount: number;
  revenue: number;
  cost: number;
  netMargin: number;
  marginRate: number;
}

export function calculateCartTotals(entries: CartEntry[]): CartTotals {
  let itemCount = 0;
  let revenue = 0;
  let cost = 0;

  for (const entry of entries) {
    if (entry.quantity <= 0) continue;
    itemCount += entry.quantity;
    revenue += entry.product.sale_price * entry.quantity;
    cost += entry.product.cost_price * entry.quantity;
  }

  const roundedRevenue = roundCurrency(revenue);
  const roundedCost = roundCurrency(cost);
  const netMargin = roundCurrency(roundedRevenue - roundedCost);
  const marginRate = roundedRevenue > 0 ? roundCurrency((netMargin / roundedRevenue) * 100) : 0;

  return {
    itemCount,
    revenue: roundedRevenue,
    cost: roundedCost,
    netMargin,
    marginRate,
  };
}

export function filterSalesByPeriod(
  sales: Sale[],
  period: PeriodFilter,
  referenceDate: Date = new Date()
): Sale[] {
  if (period === 'all') return sales;

  const start = new Date(referenceDate);
  if (period === 'today') {
    start.setHours(0, 0, 0, 0);
  } else if (period === '7d') {
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - 6);
  } else if (period === 'month') {
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
  }

  const startMs = start.getTime();
  return sales.filter((sale) => {
    const saleMs = new Date(sale.created_at).getTime();
    return Number.isFinite(saleMs) && saleMs >= startMs;
  });
}

export function computeDashboardStats(
  sales: Sale[],
  channels: Channel[] = [],
  options?: {selectedChannelId?: string | 'all'}
): DashboardStats {
  let revenue = 0;
  let totalCost = 0;
  let grossMargin = 0;
  let commissionsTotal = 0;
  let cardAmount = 0;
  let cardCount = 0;
  let cashAmount = 0;
  let cashCount = 0;

  const appliedStandFeeChannelIds = new Set<string>();
  let standFeesTotal = 0;

  const productMap = new Map<
    string,
    {key: string; name: string; quantity: number; revenue: number; margin: number}
  >();
  const eventMap = new Map<
    string,
    {
      name: string;
      channelId: string | null;
      channelType: ChannelType | null;
      saleCount: number;
      revenue: number;
      grossMargin: number;
      standFee: number;
      commission: number;
      margin: number;
    }
  >();

  for (const sale of sales) {
    const saleRev = Number.isFinite(sale.total_amount) ? sale.total_amount : 0;
    const saleCost = Number.isFinite(sale.total_cost) ? sale.total_cost : 0;
    const saleGross = Number.isFinite(sale.net_margin) ? sale.net_margin : saleRev - saleCost;

    const channel = resolveSaleChannel(sale, channels);
    const saleCommission =
      channel && channel.type === 'consignment' && channel.commission_rate > 0
        ? roundCurrency(saleRev * (channel.commission_rate / 100))
        : 0;

    revenue += saleRev;
    totalCost += saleCost;
    grossMargin += saleGross;
    commissionsTotal += saleCommission;

    if (sale.payment_method === 'CB') {
      cardAmount += saleRev;
      cardCount += 1;
    } else {
      cashAmount += saleRev;
      cashCount += 1;
    }

    const eventLabel = channel?.name || sale.event_name?.trim() || 'Direct';
    const existingEvent = eventMap.get(eventLabel) || {
      name: eventLabel,
      channelId: channel?.id ?? null,
      channelType: channel?.type ?? null,
      saleCount: 0,
      revenue: 0,
      grossMargin: 0,
      standFee: 0,
      commission: 0,
      margin: 0,
    };

    if (
      channel &&
      channel.type === 'market' &&
      channel.stand_fee > 0 &&
      !appliedStandFeeChannelIds.has(channel.id)
    ) {
      appliedStandFeeChannelIds.add(channel.id);
      const fee = roundCurrency(channel.stand_fee);
      standFeesTotal += fee;
      existingEvent.standFee = fee;
    }

    existingEvent.saleCount += 1;
    existingEvent.revenue = roundCurrency(existingEvent.revenue + saleRev);
    existingEvent.grossMargin = roundCurrency(existingEvent.grossMargin + saleGross);
    existingEvent.commission = roundCurrency(existingEvent.commission + saleCommission);
    existingEvent.margin = roundCurrency(
      existingEvent.grossMargin - existingEvent.standFee - existingEvent.commission
    );
    eventMap.set(eventLabel, existingEvent);

    for (const item of sale.items ?? []) {
      const key = item.product_id || `name:${item.product_name.toLowerCase().trim()}`;
      const existing = productMap.get(key) || {
        key,
        name: item.product_name,
        quantity: 0,
        revenue: 0,
        margin: 0,
      };
      const itemRev = item.unit_price * item.quantity;
      const itemCost = item.unit_cost * item.quantity;
      existing.quantity += item.quantity;
      existing.revenue = roundCurrency(existing.revenue + itemRev);
      existing.margin = roundCurrency(existing.margin + (itemRev - itemCost));
      productMap.set(key, existing);
    }
  }

  // If a specific market channel is selected even with 0 sales, still surface its stand fee
  const selectedChannelId = options?.selectedChannelId;
  if (selectedChannelId && selectedChannelId !== 'all') {
    const selected = channels.find((c) => c.id === selectedChannelId);
    if (
      selected &&
      selected.type === 'market' &&
      selected.stand_fee > 0 &&
      !appliedStandFeeChannelIds.has(selected.id)
    ) {
      appliedStandFeeChannelIds.add(selected.id);
      standFeesTotal += roundCurrency(selected.stand_fee);
    }
  }

  const roundedRevenue = roundCurrency(revenue);
  const roundedCost = roundCurrency(totalCost);
  const roundedGrossMargin = roundCurrency(grossMargin);
  const roundedStandFees = roundCurrency(standFeesTotal);
  const roundedCommissions = roundCurrency(commissionsTotal);
  const netMargin = roundCurrency(roundedGrossMargin - roundedStandFees - roundedCommissions);

  const grossMarginRate =
    roundedRevenue > 0 ? roundCurrency((roundedGrossMargin / roundedRevenue) * 100) : 0;
  const marginRate = roundedRevenue > 0 ? roundCurrency((netMargin / roundedRevenue) * 100) : 0;
  const saleCount = sales.length;
  const averageBasket = saleCount > 0 ? roundCurrency(roundedRevenue / saleCount) : 0;

  const roundedCard = roundCurrency(cardAmount);
  const roundedCash = roundCurrency(cashAmount);
  const cardPercent = roundedRevenue > 0 ? roundCurrency((roundedCard / roundedRevenue) * 100) : 0;
  const cashPercent = roundedRevenue > 0 ? roundCurrency(100 - cardPercent) : 0;

  const topProducts = Array.from(productMap.values())
    .sort((a, b) => b.revenue - a.revenue || b.quantity - a.quantity)
    .slice(0, 6);

  const eventBreakdown = Array.from(eventMap.values())
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 6);

  return {
    revenue: roundedRevenue,
    totalCost: roundedCost,
    grossMargin: roundedGrossMargin,
    grossMarginRate,
    standFeesTotal: roundedStandFees,
    commissionsTotal: roundedCommissions,
    netMargin,
    marginRate,
    saleCount,
    averageBasket,
    cardAmount: roundedCard,
    cardCount,
    cardPercent,
    cashAmount: roundedCash,
    cashCount,
    cashPercent,
    topProducts,
    eventBreakdown,
  };
}

export function computeReconciliation(sales: Sale[]): ReconciliationSummary {
  let cardTotal = 0;
  let cardCount = 0;
  let sumupCardTotal = 0;
  let sumupCardCount = 0;
  let manualCardTotal = 0;
  let manualCardCount = 0;
  let cashTotal = 0;
  let cashCount = 0;

  for (const sale of sales) {
    const amount = Number.isFinite(sale.total_amount) ? sale.total_amount : 0;
    if (sale.payment_method === 'CB') {
      cardTotal += amount;
      cardCount += 1;
      if (sale.sumup_transaction_id?.trim()) {
        sumupCardTotal += amount;
        sumupCardCount += 1;
      } else {
        manualCardTotal += amount;
        manualCardCount += 1;
      }
    } else {
      cashTotal += amount;
      cashCount += 1;
    }
  }

  return {
    totalAmount: roundCurrency(cardTotal + cashTotal),
    saleCount: sales.length,
    cardTotal: roundCurrency(cardTotal),
    cardCount,
    sumupCardTotal: roundCurrency(sumupCardTotal),
    sumupCardCount,
    manualCardTotal: roundCurrency(manualCardTotal),
    manualCardCount,
    cashTotal: roundCurrency(cashTotal),
    cashCount,
  };
}

export interface ParsedSumUpResult {
  toImport: Array<{
    sumup_transaction_id: string;
    amount: number;
    created_at: string;
    label: string;
  }>;
  duplicates: number;
  ignored: number;
}

const VALID_SUMUP_STATUSES = new Set(['SUCCESSFUL', 'PAID', 'COMPLETED']);

export function parseSumUpAmount(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? roundCurrency(raw) : NaN;
  }
  if (typeof raw === 'string') {
    const normalized = raw.trim().replace(/\s+/g, '').replace(',', '.');
    if (!normalized) return NaN;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? roundCurrency(parsed) : NaN;
  }
  return NaN;
}

export function getDefaultSumUpProxyUrl(supabaseUrl: string): string {
  const trimmed = supabaseUrl.trim().replace(/\/+$/, '');
  if (!isValidSupabaseUrl(trimmed)) return '';
  return `${trimmed}/functions/v1/sumup-proxy`;
}

export function filterNewSumUpTransactions(
  transactions: SumUpTransactionRaw[],
  existingSumUpIds: Set<string>
): ParsedSumUpResult {
  const seenInBatch = new Set<string>();
  const toImport: ParsedSumUpResult['toImport'] = [];
  let duplicates = 0;
  let ignored = 0;

  for (const tx of transactions) {
    const txId = (tx.transaction_code || tx.id || '').trim();
    const status = (tx.status || '').trim().toUpperCase();
    const currency = (tx.currency || '').trim().toUpperCase();
    const amount = parseSumUpAmount(tx.amount);

    if (!txId || !Number.isFinite(amount) || amount <= 0) {
      ignored += 1;
      continue;
    }

    if (currency && currency !== 'EUR') {
      ignored += 1;
      continue;
    }

    if (status && !VALID_SUMUP_STATUSES.has(status)) {
      ignored += 1;
      continue;
    }

    if (existingSumUpIds.has(txId) || seenInBatch.has(txId)) {
      duplicates += 1;
      continue;
    }

    seenInBatch.add(txId);
    const parsedDate = tx.timestamp ? new Date(tx.timestamp) : new Date();
    const iso = Number.isNaN(parsedDate.getTime()) ? new Date().toISOString() : parsedDate.toISOString();

    toImport.push({
      sumup_transaction_id: txId,
      amount,
      created_at: iso,
      label: tx.product_summary?.trim() || 'Paiement SumUp',
    });
  }

  return {toImport, duplicates, ignored};
}

export interface ReconcileSumUpOptions {
  toleranceMs?: number;
  ignoredIds?: Set<string>;
  oldestTimeMs?: number | null;
  newestTimeMs?: number | null;
  hasMore?: boolean;
}

export interface ReconcileSumUpOutput {
  matchedExact: number;
  matchedFuzzy: number;
  fuzzyMatches: SumUpMatchedFuzzyPair[];
  ignored: number;
  discrepancies: SumUpDiscrepancy[];
}

export function reconcileSumUpTransactions(
  transactions: SumUpTransactionRaw[],
  existingSales: Sale[],
  options: ReconcileSumUpOptions = {}
): ReconcileSumUpOutput {
  const toleranceMs = options.toleranceMs ?? 5 * 60 * 1000;
  const ignoredIds = options.ignoredIds ?? new Set<string>();
  const explicitOldestMs =
    typeof options.oldestTimeMs === 'number' && Number.isFinite(options.oldestTimeMs)
      ? options.oldestTimeMs
      : null;
  const explicitNewestMs =
    typeof options.newestTimeMs === 'number' && Number.isFinite(options.newestTimeMs)
      ? options.newestTimeMs
      : null;

  const seenTxIds = new Set<string>();
  const validTxs: Array<{
    txId: string;
    amount: number;
    created_at: string;
    timeMs: number;
    label: string;
  }> = [];
  let ignored = 0;

  for (const tx of transactions) {
    const txId = (tx.transaction_code || tx.id || '').trim();
    const status = (tx.status || '').trim().toUpperCase();
    const currency = (tx.currency || '').trim().toUpperCase();
    const amount = parseSumUpAmount(tx.amount);

    if (!txId || !Number.isFinite(amount) || amount <= 0) {
      ignored += 1;
      continue;
    }

    if (currency && currency !== 'EUR') {
      ignored += 1;
      continue;
    }

    if (status && !VALID_SUMUP_STATUSES.has(status)) {
      ignored += 1;
      continue;
    }

    if (seenTxIds.has(txId)) {
      continue;
    }
    seenTxIds.add(txId);

    const parsedDate = tx.timestamp ? new Date(tx.timestamp) : new Date();
    const validDate = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

    validTxs.push({
      txId,
      amount,
      created_at: validDate.toISOString(),
      timeMs: validDate.getTime(),
      label: tx.product_summary?.trim() || 'Paiement SumUp',
    });
  }

  // Only inspect Argos CB sales inside the fetched SumUp window (minus tolerance)
  // so older historical sales aren't flagged as missing from a paginated SumUp fetch.
  const oldestTxMs =
    validTxs.length > 0 ? Math.min(...validTxs.map((t) => t.timeMs)) : null;

  const windowStartMs = (() => {
    if (options.hasMore && oldestTxMs !== null) {
      return explicitOldestMs !== null ? Math.max(explicitOldestMs, oldestTxMs) : oldestTxMs;
    }
    if (explicitOldestMs !== null) return explicitOldestMs;
    return oldestTxMs;
  })();

  const windowEndMs = explicitNewestMs;

  const cbSales = existingSales.filter((sale) => {
    if (sale.payment_method !== 'CB') return false;
    if (sale.pendingSync) return false;
    if (windowStartMs === null && windowEndMs === null) return false;
    const saleMs = new Date(sale.created_at).getTime();
    if (!Number.isFinite(saleMs)) return false;
    if (windowStartMs !== null && saleMs < windowStartMs - toleranceMs) return false;
    if (windowEndMs !== null && saleMs > windowEndMs + toleranceMs) return false;
    return true;
  });

  const matchedTxIds = new Set<string>();
  const matchedSaleIds = new Set<string>();
  const fuzzyMatches: SumUpMatchedFuzzyPair[] = [];
  let matchedExact = 0;
  let matchedFuzzy = 0;

  // Pass 1: exact sumup_transaction_id match
  for (const tx of validTxs) {
    const exactSale = cbSales.find(
      (sale) =>
        !matchedSaleIds.has(sale.id) &&
        sale.sumup_transaction_id?.trim() === tx.txId
    );
    if (exactSale) {
      matchedTxIds.add(tx.txId);
      matchedSaleIds.add(exactSale.id);
      matchedExact += 1;
    }
  }

  // Pass 2: greedy 1-to-1 fuzzy match on same amount + closest time within ± toleranceMs
  const candidatePairs: Array<{txId: string; saleId: string; deltaMs: number}> = [];
  for (const tx of validTxs) {
    if (matchedTxIds.has(tx.txId)) continue;
    for (const sale of cbSales) {
      if (matchedSaleIds.has(sale.id)) continue;
      // Do not fuzzy-match a sale that is already explicitly bound to another SumUp ID
      if (sale.sumup_transaction_id?.trim()) continue;
      const saleAmount = roundCurrency(Number.isFinite(sale.total_amount) ? sale.total_amount : 0);
      if (Math.abs(tx.amount - saleAmount) >= 0.005) continue;
      const saleMs = new Date(sale.created_at).getTime();
      const deltaMs = Math.abs(tx.timeMs - saleMs);
      if (deltaMs <= toleranceMs) {
        candidatePairs.push({txId: tx.txId, saleId: sale.id, deltaMs});
      }
    }
  }

  candidatePairs.sort((a, b) => a.deltaMs - b.deltaMs);
  for (const pair of candidatePairs) {
    if (matchedTxIds.has(pair.txId) || matchedSaleIds.has(pair.saleId)) continue;
    matchedTxIds.add(pair.txId);
    matchedSaleIds.add(pair.saleId);
    fuzzyMatches.push({sale_id: pair.saleId, sumup_transaction_id: pair.txId});
    matchedFuzzy += 1;
  }

  const discrepancies: SumUpDiscrepancy[] = [];

  for (const tx of validTxs) {
    if (matchedTxIds.has(tx.txId)) continue;
    const id = `missing:${tx.txId}`;
    if (ignoredIds.has(id)) continue;
    discrepancies.push({
      id,
      type: 'missing_in_argos',
      amount: tx.amount,
      created_at: tx.created_at,
      sumup_transaction_id: tx.txId,
      sale_id: null,
      channel_id: null,
      event_name: 'Import SumUp',
      label: tx.label,
    });
  }

  for (const sale of cbSales) {
    if (matchedSaleIds.has(sale.id)) continue;
    const id = `extra:${sale.id}`;
    if (ignoredIds.has(id)) continue;
    const itemsSummary = sale.items.map((i) => `${i.quantity}× ${i.product_name}`).join(', ');
    discrepancies.push({
      id,
      type: 'extra_in_argos',
      amount: roundCurrency(sale.total_amount),
      created_at: sale.created_at,
      sumup_transaction_id: sale.sumup_transaction_id ?? null,
      sale_id: sale.id,
      channel_id: sale.channel_id ?? null,
      event_name: sale.event_name ?? null,
      label: sale.event_name?.trim() || 'Vente CB Argos',
      itemsSummary: itemsSummary || undefined,
    });
  }

  discrepancies.sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );

  return {matchedExact, matchedFuzzy, fuzzyMatches, ignored, discrepancies};
}

export function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // RFC4122 v4 fallback
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const rand = (Math.random() * 16) | 0;
    const value = char === 'x' ? rand : (rand & 0x3) | 0x8;
    return value.toString(16);
  });
}

export function filterSalesByChannels(
  sales: Sale[],
  selectedChannelIds: string[],
  channels: Channel[]
): Sale[] {
  if (selectedChannelIds.length === 0) return sales;
  const selectedSet = new Set(selectedChannelIds);
  const includeUnassigned = selectedSet.has('unassigned');

  return sales.filter((sale) => {
    const resolved = resolveSaleChannel(sale, channels);
    if (!resolved) {
      if (sale.channel_id && selectedSet.has(sale.channel_id)) return true;
      return includeUnassigned;
    }
    return selectedSet.has(resolved.id);
  });
}

export function computeMultiChannelLiveStats(
  sales: Sale[],
  selectedChannelIds: string[],
  allChannels: Channel[] = []
): ChannelLiveStats {
  const filtered = filterSalesByChannels(sales, selectedChannelIds, allChannels);
  let revenue = 0;
  let cardTotal = 0;
  let cashTotal = 0;
  let itemCount = 0;

  for (const sale of filtered) {
    const amount = Number.isFinite(sale.total_amount) ? sale.total_amount : 0;
    revenue += amount;

    if (sale.payment_method === 'CB') {
      cardTotal += amount;
    } else {
      cashTotal += amount;
    }

    for (const item of sale.items ?? []) {
      itemCount += Number.isFinite(item.quantity) ? item.quantity : 0;
    }
  }

  return {
    revenue: roundCurrency(revenue),
    cardTotal: roundCurrency(cardTotal),
    cashTotal: roundCurrency(cashTotal),
    itemCount,
    saleCount: filtered.length,
  };
}

export function computeChannelLiveStats(
  sales: Sale[],
  activeChannel: Channel | null,
  allChannels: Channel[] = []
): ChannelLiveStats {
  if (!activeChannel) {
    return computeMultiChannelLiveStats(sales, [], allChannels);
  }
  return computeMultiChannelLiveStats(sales, [activeChannel.id], allChannels);
}

export interface DuplicateSalesReport {
  duplicateSaleIds: Set<string>;
  duplicateCount: number;
  duplicateSumUpCount: number;
  duplicateExactCount: number;
  duplicateAmount: number;
}

export function detectDuplicateSales(sales: Sale[]): DuplicateSalesReport {
  const seenSumUpIds = new Set<string>();
  const seenExactKeys = new Set<string>();
  const duplicateSaleIds = new Set<string>();
  let duplicateSumUpCount = 0;
  let duplicateExactCount = 0;
  let duplicateAmount = 0;

  for (const sale of sales) {
    const amount = Number.isFinite(sale.total_amount) ? roundCurrency(sale.total_amount) : 0;
    const sumUpId = sale.sumup_transaction_id?.trim() ?? '';

    if (sumUpId) {
      if (seenSumUpIds.has(sumUpId)) {
        duplicateSaleIds.add(sale.id);
        duplicateSumUpCount += 1;
        duplicateAmount += amount;
        continue;
      }
      seenSumUpIds.add(sumUpId);
    }

    const parsedMs = Date.parse(sale.created_at);
    const secondBucket = Number.isFinite(parsedMs) ? Math.floor(parsedMs / 1000) : sale.created_at;
    const eventKey = (sale.event_name ?? '').trim().toLowerCase();
    const exactKey = `${secondBucket}|${amount}|${sale.payment_method}|${eventKey}`;

    if (!sumUpId) {
      if (seenExactKeys.has(exactKey)) {
        duplicateSaleIds.add(sale.id);
        duplicateExactCount += 1;
        duplicateAmount += amount;
        continue;
      }
      seenExactKeys.add(exactKey);
    }
  }

  return {
    duplicateSaleIds,
    duplicateCount: duplicateSumUpCount + duplicateExactCount,
    duplicateSumUpCount,
    duplicateExactCount,
    duplicateAmount: roundCurrency(duplicateAmount),
  };
}

export function computeHourlySalesSeries(sales: Sale[]): HourlySalesPoint[] {
  const byHour = new Map<number, {revenue: number; saleCount: number}>();
  let minHour = 23;
  let maxHour = 0;

  for (const sale of sales) {
    const date = new Date(sale.created_at);
    if (Number.isNaN(date.getTime())) continue;
    const hour = date.getHours();
    minHour = Math.min(minHour, hour);
    maxHour = Math.max(maxHour, hour);

    const existing = byHour.get(hour) || {revenue: 0, saleCount: 0};
    existing.revenue = roundCurrency(existing.revenue + (Number.isFinite(sale.total_amount) ? sale.total_amount : 0));
    existing.saleCount += 1;
    byHour.set(hour, existing);
  }

  if (byHour.size === 0) {
    return [];
  }

  const start = Math.max(0, Math.min(minHour, 9));
  const end = Math.min(23, Math.max(maxHour, 18));

  const points: HourlySalesPoint[] = [];
  let cumulative = 0;
  for (let h = start; h <= end; h += 1) {
    const bucket = byHour.get(h) || {revenue: 0, saleCount: 0};
    cumulative = roundCurrency(cumulative + bucket.revenue);
    points.push({
      hour: h,
      hourLabel: `${String(h).padStart(2, '0')}h`,
      revenue: bucket.revenue,
      cumulativeRevenue: cumulative,
      saleCount: bucket.saleCount,
    });
  }

  return points;
}

export function mergeSalesWithQueue(sales: Sale[], queue: QueuedSale[]): Sale[] {
  const existingIds = new Set(sales.map((s) => s.id));
  const existingSumUpIds = new Set(
    sales
      .map((s) => s.sumup_transaction_id?.trim())
      .filter((id): id is string => Boolean(id))
  );
  const pendingSales: Sale[] = [];

  for (const item of queue) {
    if (existingIds.has(item.id)) continue;
    const queuedSumUpId = item.sale.sumup_transaction_id?.trim();
    if (queuedSumUpId && existingSumUpIds.has(queuedSumUpId)) continue;
    existingIds.add(item.id);
    if (queuedSumUpId) existingSumUpIds.add(queuedSumUpId);
    pendingSales.push({...item.sale, pendingSync: true});
  }

  if (pendingSales.length === 0) return sales;

  return [...pendingSales, ...sales].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
}

export function isValidSupabaseUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function normalizeProductCategory(category: string): string {
  const trimmed = category.trim();
  return trimmed || 'Classiques';
}

const CARD_PAYMENT_ALIASES = new Set([
  'cb',
  'card',
  'carte',
  'carte bancaire',
  'carte_bancaire',
  'carte-bancaire',
  'credit card',
  'debit card',
]);

const CASH_PAYMENT_ALIASES = new Set([
  'especes',
  'espèces',
  'espece',
  'espèce',
  'cash',
  'liquide',
]);

const DEFAULT_CARD_DB_CANDIDATES = [
  'CB',
  'cb',
  'card',
  'carte',
  'Carte',
  'Carte Bancaire',
  'Carte bancaire',
  'CARD',
  'CARTE',
];

const DEFAULT_CASH_DB_CANDIDATES = [
  'Espèces',
  'especes',
  'espece',
  'espèces',
  'cash',
  'Cash',
  'ESPECES',
  'Especes',
  'CASH',
];

export function normalizePaymentMethod(raw: unknown): PaymentMethod {
  const normalized = String(raw ?? '').trim().toLowerCase();
  if (CARD_PAYMENT_ALIASES.has(normalized)) return 'CB';
  return 'Espèces';
}

export function getPaymentMethodCandidates(
  method: PaymentMethod,
  observedValues: string[] = []
): string[] {
  const allowedAliases = method === 'CB' ? CARD_PAYMENT_ALIASES : CASH_PAYMENT_ALIASES;
  const defaults = method === 'CB' ? DEFAULT_CARD_DB_CANDIDATES : DEFAULT_CASH_DB_CANDIDATES;
  const result: string[] = [];
  const seen = new Set<string>();

  for (const raw of observedValues) {
    const cleaned = raw.trim();
    if (!cleaned || seen.has(cleaned)) continue;
    if (allowedAliases.has(cleaned.toLowerCase())) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }

  for (const candidate of defaults) {
    if (!seen.has(candidate)) {
      seen.add(candidate);
      result.push(candidate);
    }
  }

  return result;
}

export function isPaymentMethodCheckError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as {code?: unknown; message?: unknown};
  const code = typeof candidate.code === 'string' ? candidate.code.trim() : '';
  const message = typeof candidate.message === 'string' ? candidate.message.toLowerCase() : '';
  return (
    (code === '23514' || message.includes('check constraint')) &&
    (message.includes('sales_payment_method_check') || message.includes('payment_method'))
  );
}

export function toSaleItemPaymentMethod(method: PaymentMethod): 'cb' | 'especes' {
  return method === 'Espèces' ? 'especes' : 'cb';
}

export function normalizeSaleItemPaymentMethod(value: unknown): 'cb' | 'especes' | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'especes' || normalized === 'espèces') return 'especes';
  if (normalized === 'cb') return 'cb';
  return undefined;
}

export function formatSaleItemPaymentMethod(value?: string | null): PaymentMethod | null {
  const normalized = normalizeSaleItemPaymentMethod(value);
  if (normalized === 'especes') return 'Espèces';
  if (normalized === 'cb') return 'CB';
  return null;
}

export function isLikelyNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (!err || typeof err !== 'object') return false;

  const candidate = err as {name?: unknown; message?: unknown; code?: unknown};
  const code = typeof candidate.code === 'string' ? candidate.code.trim() : '';
  // Any PostgreSQL (5-char alphanumeric) or PostgREST (PGRST*) error code came from the server DB, not a network drop.
  if (code && (/^[0-9A-Z]{5}$/i.test(code) || code.toUpperCase().startsWith('PGRST'))) {
    return false;
  }

  const message =
    typeof candidate.message === 'string' ? candidate.message.toLowerCase() : '';
  const name = typeof candidate.name === 'string' ? candidate.name.toLowerCase() : '';

  if (name === 'typeerror' && message.includes('fetch')) return true;
  return (
    message.includes('failed to fetch') ||
    message.includes('networkerror') ||
    message.includes('network request failed') ||
    message.includes('load failed') ||
    message.includes('fetch failed') ||
    message.includes('err_internet_disconnected') ||
    message.includes('err_network') ||
    message.includes('timeout') ||
    message.includes('abort')
  );
}
