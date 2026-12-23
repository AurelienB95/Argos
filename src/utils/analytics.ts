import type {
  CartEntry,
  Channel,
  ChannelComparisonReport,
  ChannelComparisonRow,
  ChannelLiveStats,
  ChannelProduct,
  ChannelType,
  DashboardStats,
  DiscountType,
  HourlySalesPoint,
  PaymentMethod,
  PeriodFilter,
  Product,
  QueuedSale,
  ReconciliationSummary,
  Sale,
  SaleItem,
  SaleItemInput,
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
    case 'online':
      return 'En ligne';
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

export function isDiscountSaleItem(
  item: Pick<SaleItemInput, 'product_id' | 'unit_price'>
): boolean {
  return !item.product_id && Number.isFinite(item.unit_price) && item.unit_price < 0;
}

export interface CartDiscountResult {
  subtotal: number;
  discountAmount: number;
  total: number;
  label: string | null;
}

export function calculateCartDiscount(
  subtotal: number,
  discountType: DiscountType,
  rawDiscountValue: number
): CartDiscountResult {
  const safeSubtotal = Math.max(0, roundCurrency(Number.isFinite(subtotal) ? subtotal : 0));
  if (discountType === 'none' || safeSubtotal <= 0) {
    return {subtotal: safeSubtotal, discountAmount: 0, total: safeSubtotal, label: null};
  }
  const safeValue = Math.max(0, Number.isFinite(rawDiscountValue) ? rawDiscountValue : 0);
  if (safeValue <= 0) {
    return {subtotal: safeSubtotal, discountAmount: 0, total: safeSubtotal, label: null};
  }

  let discountAmount = 0;
  let label = '';
  if (discountType === 'percent') {
    const clampedPct = Math.min(100, safeValue);
    discountAmount = roundCurrency((safeSubtotal * clampedPct) / 100);
    const pctLabel = new Intl.NumberFormat('fr-FR', {
      minimumFractionDigits: Number.isInteger(clampedPct) ? 0 : 1,
      maximumFractionDigits: 1,
    }).format(clampedPct);
    label = `Remise (−${pctLabel} %)`;
  } else {
    discountAmount = roundCurrency(Math.min(safeSubtotal, safeValue));
    label = `Remise (−${formatCurrency(discountAmount)})`;
  }

  const clampedDiscount = Math.min(safeSubtotal, Math.max(0, discountAmount));
  if (clampedDiscount <= 0) {
    return {subtotal: safeSubtotal, discountAmount: 0, total: safeSubtotal, label: null};
  }

  return {
    subtotal: safeSubtotal,
    discountAmount: clampedDiscount,
    total: roundCurrency(Math.max(0, safeSubtotal - clampedDiscount)),
    label,
  };
}

export function buildDiscountSaleItem(
  discountType: DiscountType,
  rawDiscountValue: number,
  subtotal: number
): SaleItemInput | null {
  const result = calculateCartDiscount(subtotal, discountType, rawDiscountValue);
  if (result.discountAmount <= 0 || !result.label) return null;
  return {
    product_id: null,
    product_name: result.label,
    quantity: 1,
    unit_price: -result.discountAmount,
    unit_cost: 0,
  };
}

export function distributeDiscountAcrossPositiveItems(
  items: SaleItemInput[]
): SaleItemInput[] {
  const discountTotal = roundCurrency(
    items
      .filter((item) => isDiscountSaleItem(item))
      .reduce((sum, item) => sum + Math.abs(item.unit_price * item.quantity), 0)
  );
  const positives = items.filter((item) => !isDiscountSaleItem(item));
  if (discountTotal <= 0 || positives.length === 0) return items;

  const grossTotal = roundCurrency(
    positives.reduce((sum, item) => sum + item.unit_price * item.quantity, 0)
  );
  if (grossTotal <= 0) return positives;

  const targetTotal = Math.max(0, roundCurrency(grossTotal - discountTotal));
  const ratio = targetTotal / grossTotal;
  const distributed: SaleItemInput[] = positives.map((item) => ({
    ...item,
    unit_price: roundCurrency(Math.max(0, item.unit_price * ratio)),
  }));

  // Adjust rounding cent difference on a single-quantity line when possible
  const currentTotal = roundCurrency(
    distributed.reduce((sum, item) => sum + item.unit_price * item.quantity, 0)
  );
  const diff = roundCurrency(targetTotal - currentTotal);
  if (diff !== 0) {
    const unitIdx = distributed.findIndex(
      (item) => item.quantity === 1 && item.unit_price + diff >= 0
    );
    if (unitIdx >= 0) {
      distributed[unitIdx] = {
        ...distributed[unitIdx],
        unit_price: roundCurrency(distributed[unitIdx].unit_price + diff),
      };
    }
  }

  return distributed;
}

export function computeSaleStockDeltas(
  previousItems: Array<Pick<SaleItemInput, 'product_id' | 'quantity'>>,
  nextItems: Array<Pick<SaleItemInput, 'product_id' | 'quantity'>>
): Map<string, number> {
  const deltas = new Map<string, number>();

  for (const item of previousItems) {
    if (!item.product_id) continue;
    const qty = Number.isFinite(item.quantity) ? item.quantity : 0;
    if (qty <= 0) continue;
    // Removing previous item restores stock (negative delta consumed)
    deltas.set(item.product_id, (deltas.get(item.product_id) ?? 0) - qty);
  }

  for (const item of nextItems) {
    if (!item.product_id) continue;
    const qty = Number.isFinite(item.quantity) ? item.quantity : 0;
    if (qty <= 0) continue;
    // Adding next item consumes stock (positive delta consumed)
    deltas.set(item.product_id, (deltas.get(item.product_id) ?? 0) + qty);
  }

  for (const [productId, delta] of Array.from(deltas.entries())) {
    if (delta === 0) deltas.delete(productId);
  }

  return deltas;
}

export function toDateTimeLocalInputValue(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromDateTimeLocalInputValue(value: string, fallbackIso: string): string {
  const trimmed = value.trim();
  if (!trimmed) return fallbackIso;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return fallbackIso;
  return parsed.toISOString();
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

export function filterSalesByDateRange(
  sales: Sale[],
  fromDate?: string,
  toDate?: string
): Sale[] {
  const fromKey = normalizeDateKey(fromDate);
  const toKey = normalizeDateKey(toDate);
  if (!fromKey && !toKey) return sales;

  return sales.filter((sale) => {
    const dayKey = toLocalDateKey(sale.created_at);
    if (!dayKey) return false;
    if (fromKey && dayKey < fromKey) return false;
    if (toKey && dayKey > toKey) return false;
    return true;
  });
}

export interface ChronologicalSaleEntry {
  sale: Sale;
  timeLabel: string;
  runningTotal: number;
}

export interface ChronologicalSalesDay {
  dateKey: string;
  label: string;
  saleCount: number;
  revenue: number;
  cardTotal: number;
  cashTotal: number;
  margin: number;
  entries: ChronologicalSaleEntry[];
}

export function groupSalesChronologically(
  sales: Sale[],
  sortOrder: 'asc' | 'desc' = 'asc'
): ChronologicalSalesDay[] {
  if (sales.length === 0) return [];

  // Always compute running cumulative revenue in true chronological order (oldest -> newest)
  const chronologicalAsc = [...sales].sort((a, b) => {
    const diff = Date.parse(a.created_at) - Date.parse(b.created_at);
    if (Number.isFinite(diff) && diff !== 0) return diff;
    return a.id.localeCompare(b.id);
  });

  const timeFormatter = new Intl.DateTimeFormat('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
  });
  const dayFormatter = new Intl.DateTimeFormat('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  let cumulative = 0;
  const entriesAsc: Array<{dateKey: string; entry: ChronologicalSaleEntry}> = [];

  for (const sale of chronologicalAsc) {
    const amount = Number.isFinite(sale.total_amount) ? sale.total_amount : 0;
    cumulative = roundCurrency(cumulative + amount);
    const parsed = new Date(sale.created_at);
    const isValidDate = !Number.isNaN(parsed.getTime());
    const dateKey = toLocalDateKey(sale.created_at) ?? 'unknown';
    const timeLabel = isValidDate ? timeFormatter.format(parsed) : '—';
    entriesAsc.push({
      dateKey,
      entry: {
        sale,
        timeLabel,
        runningTotal: cumulative,
      },
    });
  }

  const dayMap = new Map<string, ChronologicalSalesDay>();
  const ordered = sortOrder === 'asc' ? entriesAsc : [...entriesAsc].reverse();

  for (const {dateKey, entry} of ordered) {
    let day = dayMap.get(dateKey);
    if (!day) {
      let label = 'Date inconnue';
      if (dateKey !== 'unknown') {
        const [y, m, d] = dateKey.split('-').map(Number);
        const localNoon = new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
        const formatted = dayFormatter.format(localNoon);
        label = formatted.charAt(0).toUpperCase() + formatted.slice(1);
      }
      day = {
        dateKey,
        label,
        saleCount: 0,
        revenue: 0,
        cardTotal: 0,
        cashTotal: 0,
        margin: 0,
        entries: [],
      };
      dayMap.set(dateKey, day);
    }

    const amount = Number.isFinite(entry.sale.total_amount) ? entry.sale.total_amount : 0;
    const margin = Number.isFinite(entry.sale.net_margin)
      ? entry.sale.net_margin
      : amount - (Number.isFinite(entry.sale.total_cost) ? entry.sale.total_cost : 0);

    day.saleCount += 1;
    day.revenue = roundCurrency(day.revenue + amount);
    day.margin = roundCurrency(day.margin + margin);
    if (entry.sale.payment_method === 'CB') {
      day.cardTotal = roundCurrency(day.cardTotal + amount);
    } else {
      day.cashTotal = roundCurrency(day.cashTotal + amount);
    }
    day.entries.push(entry);
  }

  return Array.from(dayMap.values());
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
    const channel = resolveSaleChannel(sale, channels);
    const {grossMargin: saleGross, commission: saleCommission} = computeSaleMarginBreakdown(
      {total_amount: saleRev, total_cost: saleCost, net_margin: sale.net_margin},
      channel
    );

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
      if (isDiscountSaleItem(item)) continue;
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
      const itemCommission = computeChannelCommissionAmount(itemRev, channel);
      existing.quantity += item.quantity;
      existing.revenue = roundCurrency(existing.revenue + itemRev);
      existing.margin = roundCurrency(existing.margin + (itemRev - itemCost - itemCommission));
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

export function computeChannelComparison(
  sales: Sale[],
  channels: Channel[]
): ChannelComparisonReport {
  const rowMap = new Map<string, ChannelComparisonRow>();
  const appliedStandFeeChannelIds = new Set<string>();

  for (const sale of sales) {
    const channel = resolveSaleChannel(sale, channels);
    const saleRev = Number.isFinite(sale.total_amount) ? sale.total_amount : 0;
    const saleCost = Number.isFinite(sale.total_cost) ? sale.total_cost : 0;
    const saleGross = Number.isFinite(sale.net_margin) ? sale.net_margin : saleRev - saleCost;
    const saleItems = (sale.items ?? []).reduce(
      (sum, item) =>
        isDiscountSaleItem(item)
          ? sum
          : sum + (Number.isFinite(item.quantity) ? item.quantity : 0),
      0
    );

    const key = channel ? `ch:${channel.id}` : `ev:${(sale.event_name?.trim() || 'Direct').toLowerCase()}`;
    const existing = rowMap.get(key) ?? {
      key,
      channelId: channel?.id ?? null,
      name: channel?.name || sale.event_name?.trim() || 'Direct',
      channelType: channel?.type ?? null,
      saleCount: 0,
      itemCount: 0,
      revenue: 0,
      shareOfRevenue: 0,
      averageBasket: 0,
      grossMargin: 0,
      standFee: 0,
      commission: 0,
      deductionsTotal: 0,
      netMargin: 0,
      netMarginRate: 0,
    };

    if (
      channel &&
      channel.type === 'market' &&
      channel.stand_fee > 0 &&
      !appliedStandFeeChannelIds.has(channel.id)
    ) {
      appliedStandFeeChannelIds.add(channel.id);
      existing.standFee = roundCurrency(channel.stand_fee);
    }

    const commission = computeChannelCommissionAmount(saleRev, channel);

    existing.saleCount += 1;
    existing.itemCount += saleItems;
    existing.revenue = roundCurrency(existing.revenue + saleRev);
    existing.grossMargin = roundCurrency(existing.grossMargin + saleGross);
    existing.commission = roundCurrency(existing.commission + commission);
    rowMap.set(key, existing);
  }

  const totalRevenue = roundCurrency(
    Array.from(rowMap.values()).reduce((sum, row) => sum + row.revenue, 0)
  );
  const totalSales = Array.from(rowMap.values()).reduce((sum, row) => sum + row.saleCount, 0);
  const totalItems = Array.from(rowMap.values()).reduce((sum, row) => sum + row.itemCount, 0);
  const totalGrossMargin = roundCurrency(
    Array.from(rowMap.values()).reduce((sum, row) => sum + row.grossMargin, 0)
  );
  const totalStandFees = roundCurrency(
    Array.from(rowMap.values()).reduce((sum, row) => sum + row.standFee, 0)
  );
  const totalCommissions = roundCurrency(
    Array.from(rowMap.values()).reduce((sum, row) => sum + row.commission, 0)
  );
  const totalDeductions = roundCurrency(totalStandFees + totalCommissions);
  const totalNetMargin = roundCurrency(totalGrossMargin - totalDeductions);
  const overallNetMarginRate =
    totalRevenue > 0 ? roundCurrency((totalNetMargin / totalRevenue) * 100) : 0;

  const rows = Array.from(rowMap.values())
    .map((row) => {
      const deductionsTotal = roundCurrency(row.standFee + row.commission);
      const netMargin = roundCurrency(row.grossMargin - deductionsTotal);
      return {
        ...row,
        deductionsTotal,
        netMargin,
        shareOfRevenue: totalRevenue > 0 ? roundCurrency((row.revenue / totalRevenue) * 100) : 0,
        averageBasket: row.saleCount > 0 ? roundCurrency(row.revenue / row.saleCount) : 0,
        netMarginRate: row.revenue > 0 ? roundCurrency((netMargin / row.revenue) * 100) : 0,
      };
    })
    .sort((a, b) => b.revenue - a.revenue || b.netMargin - a.netMargin);

  return {
    rows,
    totalSales,
    totalItems,
    totalRevenue,
    totalGrossMargin,
    totalStandFees,
    totalCommissions,
    totalDeductions,
    totalNetMargin,
    overallNetMarginRate,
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
      if (isDiscountSaleItem(item)) continue;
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

export const DEFAULT_PRODUCT_CATEGORIES = [
  'Boisées',
  'Coffrets',
  'Fraîches',
  'Fruitées',
  'Gourmandes',
] as const;

export function normalizeProductCategory(category: string): string {
  const trimmed = category.trim();
  return trimmed || 'Classiques';
}

export function findCategoryMatch(categories: string[], candidate: string): string | null {
  const target = normalizeSearchText(candidate);
  if (!target) return null;
  for (const cat of categories) {
    if (normalizeSearchText(cat) === target) {
      return cat;
    }
  }
  return null;
}

export function mergeProductCategories(
  managedCategories: string[],
  products: ReadonlyArray<Pick<Product, 'category'>>
): string[] {
  const byKey = new Map<string, string>();
  const add = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const key = normalizeSearchText(trimmed);
    if (!byKey.has(key)) {
      byKey.set(key, trimmed);
    }
  };
  for (const cat of managedCategories) add(cat);
  for (const product of products) {
    add(normalizeProductCategory(product.category));
  }
  return Array.from(byKey.values()).sort((a, b) => a.localeCompare(b, 'fr'));
}

export function countProductsByCategory(
  products: ReadonlyArray<Pick<Product, 'category' | 'is_active'>>
): Map<string, {total: number; active: number}> {
  const counts = new Map<string, {total: number; active: number}>();
  for (const product of products) {
    const name = normalizeProductCategory(product.category);
    const current = counts.get(name) ?? {total: 0, active: 0};
    current.total += 1;
    if (product.is_active) current.active += 1;
    counts.set(name, current);
  }
  return counts;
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

export function normalizeSearchText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export interface ProductCategoryGroup {
  category: string;
  products: Product[];
}

export function groupProductsByCategory(
  products: Product[],
  searchQuery = ''
): ProductCategoryGroup[] {
  const normalizedQuery = normalizeSearchText(searchQuery);
  const groups = new Map<string, Product[]>();

  for (const product of products) {
    const category = normalizeProductCategory(product.category || '');
    if (normalizedQuery) {
      const haystack = normalizeSearchText(
        `${product.name} ${category} ${product.format || ''} ${product.sumup_sku || ''}`
      );
      if (!haystack.includes(normalizedQuery)) {
        continue;
      }
    }
    const existing = groups.get(category);
    if (existing) {
      existing.push(product);
    } else {
      groups.set(category, [product]);
    }
  }

  return Array.from(groups.entries())
    .sort(([a], [b]) => a.localeCompare(b, 'fr'))
    .map(([category, items]) => ({
      category,
      products: [...items].sort((a, b) => a.name.localeCompare(b.name, 'fr')),
    }));
}

export function getChannelSoldProductIds(
  sales: Sale[],
  channelId: string | null | undefined,
  channels: Channel[]
): Set<string> {
  const soldIds = new Set<string>();
  if (!channelId) return soldIds;

  for (const sale of sales) {
    const resolved = resolveSaleChannel(sale, channels);
    if (!resolved || resolved.id !== channelId) continue;
    for (const item of sale.items) {
      if (!item.product_id || isDiscountSaleItem(item)) continue;
      soldIds.add(item.product_id);
    }
  }

  return soldIds;
}

export interface ChannelFilteredProductsResult {
  products: Product[];
  assignedIds: Set<string>;
  soldIds: Set<string>;
  overridePriceByProductId: Map<string, number>;
  allocatedStockByProductId: Map<string, number>;
  channelEligibleCount: number;
  isRestrictedToChannel: boolean;
}

export function filterProductsForChannel(
  products: Product[],
  channelId: string | null | undefined,
  channelProducts: ChannelProduct[],
  sales: Sale[],
  channels: Channel[],
  options: {showAll?: boolean} = {}
): ChannelFilteredProductsResult {
  const activeProducts = products.filter((p) => p.is_active);
  const assignedIds = new Set<string>();
  const overridePriceByProductId = new Map<string, number>();
  const allocatedStockByProductId = new Map<string, number>();

  if (channelId) {
    for (const cp of channelProducts) {
      if (cp.channel_id !== channelId) continue;
      if (cp.is_listed === false) continue;
      assignedIds.add(cp.product_id);
      if (cp.override_price !== null && cp.override_price !== undefined) {
        const parsed = Number(cp.override_price);
        if (Number.isFinite(parsed)) {
          overridePriceByProductId.set(cp.product_id, parsed);
        }
      }
      allocatedStockByProductId.set(cp.product_id, Math.max(0, Number(cp.allocated_stock) || 0));
    }
  }

  const soldIds = getChannelSoldProductIds(sales, channelId, channels);
  const eligibleProducts = channelId
    ? activeProducts.filter((p) => assignedIds.has(p.id) || soldIds.has(p.id))
    : activeProducts;

  const isRestrictedToChannel = Boolean(channelId) && !options.showAll;

  return {
    products: isRestrictedToChannel ? eligibleProducts : activeProducts,
    assignedIds,
    soldIds,
    overridePriceByProductId,
    allocatedStockByProductId,
    channelEligibleCount: eligibleProducts.length,
    isRestrictedToChannel,
  };
}

export interface ProductChannelAllocation {
  channelId: string;
  channelName: string;
  channelType: Channel['type'];
  isActive: boolean;
  allocatedStock: number;
  overridePrice: number | null;
  isListed: boolean;
}

export interface ProductStockBreakdown {
  productId: string;
  atelierStock: number;
  channelStock: number;
  activeChannelStock: number;
  globalStock: number;
  allocations: ProductChannelAllocation[];
}

export function makeChannelProductKey(channelId: string, productId: string): string {
  return `${channelId}::${productId}`;
}

export function parseChannelProductKey(key: string): {channelId: string; productId: string} | null {
  const sep = key.indexOf('::');
  if (sep <= 0 || sep >= key.length - 2) return null;
  return {
    channelId: key.slice(0, sep),
    productId: key.slice(sep + 2),
  };
}

export function computeProductStockBreakdown(
  product: Pick<Product, 'id' | 'stock'>,
  channelProducts: ChannelProduct[],
  channels: Channel[]
): ProductStockBreakdown {
  const channelById = new Map(channels.map((channel) => [channel.id, channel]));
  const atelierStock = Math.max(0, Math.round(Number(product.stock) || 0));

  let channelStock = 0;
  let activeChannelStock = 0;
  const allocations: ProductChannelAllocation[] = [];

  for (const cp of channelProducts) {
    if (cp.product_id !== product.id) continue;
    const channel = channelById.get(cp.channel_id);
    if (!channel) continue;
    const allocatedStock = Math.max(0, Math.round(Number(cp.allocated_stock) || 0));
    channelStock += allocatedStock;
    if (channel.is_active) {
      activeChannelStock += allocatedStock;
    }
    allocations.push({
      channelId: channel.id,
      channelName: channel.name,
      channelType: channel.type,
      isActive: channel.is_active,
      allocatedStock,
      overridePrice:
        cp.override_price !== null && cp.override_price !== undefined
          ? roundCurrency(Number(cp.override_price))
          : null,
      isListed: cp.is_listed !== false,
    });
  }

  allocations.sort((a, b) => {
    if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
    if (a.allocatedStock !== b.allocatedStock) return b.allocatedStock - a.allocatedStock;
    return a.channelName.localeCompare(b.channelName, 'fr');
  });

  return {
    productId: product.id,
    atelierStock,
    channelStock,
    activeChannelStock,
    globalStock: atelierStock + channelStock,
    allocations,
  };
}

export function resolveEffectiveChannelPrice(
  baseSalePrice: number,
  overridePrice?: number | null
): number {
  if (overridePrice !== null && overridePrice !== undefined) {
    const parsed = Number(overridePrice);
    if (Number.isFinite(parsed)) {
      return roundCurrency(Math.max(0, parsed));
    }
  }
  return roundCurrency(Math.max(0, Number(baseSalePrice) || 0));
}

export function computeChannelCommissionAmount(
  saleAmount: number,
  channelOrRate?: Channel | number | null
): number {
  const rateRaw =
    typeof channelOrRate === 'number'
      ? channelOrRate
      : channelOrRate?.commission_rate ?? 0;
  const rate = Math.max(0, Math.min(100, Number(rateRaw) || 0));
  if (rate <= 0 || !Number.isFinite(saleAmount) || saleAmount <= 0) return 0;
  return roundCurrency(saleAmount * (rate / 100));
}

export interface SaleMarginBreakdown {
  grossMargin: number;
  commission: number;
  netMargin: number;
  netMarginRate: number;
}

export function computeSaleMarginBreakdown(
  sale: Pick<Sale, 'total_amount' | 'total_cost' | 'net_margin'>,
  channel?: Channel | null
): SaleMarginBreakdown {
  const saleRev = Number.isFinite(sale.total_amount) ? sale.total_amount : 0;
  const saleCost = Number.isFinite(sale.total_cost) ? sale.total_cost : 0;
  const grossMargin = roundCurrency(
    Number.isFinite(sale.net_margin) ? sale.net_margin : saleRev - saleCost
  );
  const commission = computeChannelCommissionAmount(saleRev, channel);
  const netMargin = roundCurrency(grossMargin - commission);
  const netMarginRate = saleRev > 0 ? roundCurrency((netMargin / saleRev) * 100) : 0;
  return {grossMargin, commission, netMargin, netMarginRate};
}

export interface ChannelPriceSummary {
  basePrice: number;
  effectivePrice: number;
  hasOverride: boolean;
  diffAmount: number;
  diffPercent: number;
  unitMargin: number;
  commissionAmount: number;
  netUnitMargin: number;
  netMarginRate: number;
}

export function computeChannelPriceSummary(
  basePrice: number,
  overridePrice: number | null | undefined,
  costPrice: number,
  commissionRate = 0
): ChannelPriceSummary {
  const normalizedBase = roundCurrency(Math.max(0, Number(basePrice) || 0));
  const hasOverrideRaw =
    overridePrice !== null &&
    overridePrice !== undefined &&
    Number.isFinite(Number(overridePrice));
  const effectivePrice = resolveEffectiveChannelPrice(normalizedBase, overridePrice);
  const normalizedCost = roundCurrency(Math.max(0, Number(costPrice) || 0));

  const diffAmount = roundCurrency(effectivePrice - normalizedBase);
  const diffPercent =
    normalizedBase > 0 ? roundCurrency((diffAmount / normalizedBase) * 100) : 0;
  const unitMargin = roundCurrency(effectivePrice - normalizedCost);
  const commissionAmount = computeChannelCommissionAmount(effectivePrice, commissionRate);
  const netUnitMargin = roundCurrency(unitMargin - commissionAmount);
  const netMarginRate =
    effectivePrice > 0 ? roundCurrency((netUnitMargin / effectivePrice) * 100) : 0;

  return {
    basePrice: normalizedBase,
    effectivePrice,
    hasOverride: hasOverrideRaw && Math.abs(diffAmount) >= 0.001,
    diffAmount,
    diffPercent,
    unitMargin,
    commissionAmount,
    netUnitMargin,
    netMarginRate,
  };
}

export interface StockTransferAdjustment {
  nextAtelierStock: number;
  nextAllocatedStock: number;
  deltaToChannel: number;
  atelierDelta: number;
  shortAtelier: boolean;
}

export function computeTransferStockAdjustment(
  atelierStock: number,
  currentAllocatedStock: number,
  targetAllocatedStock: number
): StockTransferAdjustment {
  const safeAtelier = Math.max(0, Math.round(Number(atelierStock) || 0));
  const safeCurrent = Math.max(0, Math.round(Number(currentAllocatedStock) || 0));
  const safeTarget = Math.max(0, Math.round(Number(targetAllocatedStock) || 0));
  const deltaToChannel = safeTarget - safeCurrent;

  if (deltaToChannel > 0) {
    const takenFromAtelier = Math.min(safeAtelier, deltaToChannel);
    return {
      nextAtelierStock: safeAtelier - takenFromAtelier,
      nextAllocatedStock: safeTarget,
      deltaToChannel,
      atelierDelta: -takenFromAtelier,
      shortAtelier: deltaToChannel > safeAtelier,
    };
  }

  const returnedToAtelier = Math.abs(deltaToChannel);
  return {
    nextAtelierStock: safeAtelier + returnedToAtelier,
    nextAllocatedStock: safeTarget,
    deltaToChannel,
    atelierDelta: returnedToAtelier,
    shortAtelier: false,
  };
}

export interface StockWarningEntry {
  productId: string;
  productName: string;
  pool: 'channel' | 'atelier';
  available: number;
  requested: number;
}

export interface SaleStockPlan {
  channelDeltas: Map<string, number>;
  atelierDeltas: Map<string, number>;
  warnings: StockWarningEntry[];
}

function accumulateSaleStockIntoPlan(
  items: ReadonlyArray<Pick<SaleItem, 'product_id' | 'product_name' | 'quantity' | 'unit_price'>>,
  channelId: string | null | undefined,
  channelProducts: ChannelProduct[],
  direction: 1 | -1,
  channelDeltas: Map<string, number>,
  atelierDeltas: Map<string, number>
): void {
  const assignedLookup = new Map<string, ChannelProduct>();
  if (channelId) {
    for (const cp of channelProducts) {
      if (cp.channel_id === channelId && cp.is_listed !== false) {
        assignedLookup.set(cp.product_id, cp);
      }
    }
  }

  for (const item of items) {
    if (!item.product_id || isDiscountSaleItem(item)) continue;
    const qty = Math.max(0, Math.round(Number(item.quantity) || 0));
    if (qty <= 0) continue;
    const signed = qty * direction;

    if (channelId && assignedLookup.has(item.product_id)) {
      const key = makeChannelProductKey(channelId, item.product_id);
      const next = (channelDeltas.get(key) ?? 0) + signed;
      if (next === 0) {
        channelDeltas.delete(key);
      } else {
        channelDeltas.set(key, next);
      }
    } else {
      const next = (atelierDeltas.get(item.product_id) ?? 0) + signed;
      if (next === 0) {
        atelierDeltas.delete(item.product_id);
      } else {
        atelierDeltas.set(item.product_id, next);
      }
    }
  }
}

export function computeSaleStockPlan(
  items: ReadonlyArray<Pick<SaleItem, 'product_id' | 'product_name' | 'quantity' | 'unit_price'>>,
  channelId: string | null | undefined,
  products: Product[],
  channelProducts: ChannelProduct[]
): SaleStockPlan {
  const channelDeltas = new Map<string, number>();
  const atelierDeltas = new Map<string, number>();
  accumulateSaleStockIntoPlan(items, channelId, channelProducts, 1, channelDeltas, atelierDeltas);

  const productById = new Map(products.map((p) => [p.id, p]));
  const cpByKey = new Map(
    channelProducts.map((cp) => [makeChannelProductKey(cp.channel_id, cp.product_id), cp])
  );
  const warnings: StockWarningEntry[] = [];

  for (const [key, qty] of Array.from(channelDeltas.entries())) {
    if (qty <= 0) continue;
    const parsed = parseChannelProductKey(key);
    const cp = cpByKey.get(key);
    if (!parsed || !cp) continue;
    const available = Math.max(0, Math.round(Number(cp.allocated_stock) || 0));
    if (qty > available) {
      warnings.push({
        productId: parsed.productId,
        productName: productById.get(parsed.productId)?.name ?? 'Article',
        pool: 'channel',
        available,
        requested: qty,
      });
    }
  }

  for (const [productId, qty] of Array.from(atelierDeltas.entries())) {
    if (qty <= 0) continue;
    const product = productById.get(productId);
    if (!product) continue;
    const available = Math.max(0, Math.round(Number(product.stock) || 0));
    if (qty > available) {
      warnings.push({
        productId,
        productName: product.name,
        pool: 'atelier',
        available,
        requested: qty,
      });
    }
  }

  return {channelDeltas, atelierDeltas, warnings};
}

export function computeEditSaleStockPlan(
  previousSale: Pick<Sale, 'channel_id' | 'items'>,
  nextChannelId: string | null | undefined,
  nextItems: ReadonlyArray<Pick<SaleItem, 'product_id' | 'product_name' | 'quantity' | 'unit_price'>>,
  channelProducts: ChannelProduct[]
): {channelDeltas: Map<string, number>; atelierDeltas: Map<string, number>} {
  const channelDeltas = new Map<string, number>();
  const atelierDeltas = new Map<string, number>();

  // Restore previous sale quantities into its original pool
  accumulateSaleStockIntoPlan(
    previousSale.items,
    previousSale.channel_id ?? null,
    channelProducts,
    -1,
    channelDeltas,
    atelierDeltas
  );

  // Consume next sale quantities from the new pool
  accumulateSaleStockIntoPlan(
    nextItems,
    nextChannelId ?? null,
    channelProducts,
    1,
    channelDeltas,
    atelierDeltas
  );

  return {channelDeltas, atelierDeltas};
}

export function validateActiveSaleItems(
  items: ReadonlyArray<Pick<SaleItem, 'product_id' | 'product_name' | 'unit_price'>>,
  products: Product[]
): Array<{productId: string; productName: string}> {
  const productById = new Map(products.map((p) => [p.id, p]));
  const invalid: Array<{productId: string; productName: string}> = [];
  const seen = new Set<string>();

  for (const item of items) {
    if (!item.product_id || isDiscountSaleItem(item)) continue;
    if (seen.has(item.product_id)) continue;
    const found = productById.get(item.product_id);
    if (!found || !found.is_active) {
      seen.add(item.product_id);
      invalid.push({
        productId: item.product_id,
        productName: found?.name ?? item.product_name ?? 'Article',
      });
    }
  }
  return invalid;
}

export function getActiveChannelsWithProduct(
  productId: string,
  channelProducts: ChannelProduct[],
  channels: Channel[]
): Array<{
  channelId: string;
  channelName: string;
  allocatedStock: number;
  overridePrice: number | null;
}> {
  const activeChannelById = new Map(
    channels.filter((channel) => channel.is_active).map((channel) => [channel.id, channel])
  );
  const result: Array<{
    channelId: string;
    channelName: string;
    allocatedStock: number;
    overridePrice: number | null;
  }> = [];

  for (const cp of channelProducts) {
    if (cp.product_id !== productId || cp.is_listed === false) continue;
    const channel = activeChannelById.get(cp.channel_id);
    if (!channel) continue;
    result.push({
      channelId: channel.id,
      channelName: channel.name,
      allocatedStock: Math.max(0, Math.round(Number(cp.allocated_stock) || 0)),
      overridePrice:
        cp.override_price !== null && cp.override_price !== undefined
          ? roundCurrency(Number(cp.override_price))
          : null,
    });
  }

  return result.sort((a, b) => a.channelName.localeCompare(b.channelName, 'fr'));
}

export function buildCategoryAssignBatch(
  categoryProducts: Product[],
  existingChannelProducts: ChannelProduct[],
  channelId: string
): Product[] {
  const existingIds = new Set(
    existingChannelProducts
      .filter((cp) => cp.channel_id === channelId)
      .map((cp) => cp.product_id)
  );
  return categoryProducts.filter((product) => product.is_active && !existingIds.has(product.id));
}

export interface CopyChannelProductsPlan {
  items: Array<{
    channel_id: string;
    product_id: string;
    is_listed: boolean;
    override_price: number | null;
    allocated_stock: number;
    last_restocked_at: string | null;
  }>;
  skippedExisting: number;
  skippedInactive: number;
}

export function buildCopyChannelProductsPlan(
  sourceChannelId: string,
  targetChannelId: string,
  allChannelProducts: ChannelProduct[],
  products: Product[],
  options: {copyPrices: boolean; copyStock: boolean}
): CopyChannelProductsPlan {
  if (!sourceChannelId || !targetChannelId || sourceChannelId === targetChannelId) {
    return {items: [], skippedExisting: 0, skippedInactive: 0};
  }

  const productById = new Map(products.map((product) => [product.id, product]));
  const existingTargetIds = new Set(
    allChannelProducts
      .filter((cp) => cp.channel_id === targetChannelId)
      .map((cp) => cp.product_id)
  );

  const items: CopyChannelProductsPlan['items'] = [];
  let skippedExisting = 0;
  let skippedInactive = 0;
  const nowIso = new Date().toISOString();

  for (const cp of allChannelProducts) {
    if (cp.channel_id !== sourceChannelId || cp.is_listed === false) continue;
    const product = productById.get(cp.product_id);
    if (!product || !product.is_active) {
      skippedInactive += 1;
      continue;
    }
    if (existingTargetIds.has(cp.product_id)) {
      skippedExisting += 1;
      continue;
    }
    const desiredStock = options.copyStock
      ? Math.max(0, Math.round(Number(cp.allocated_stock) || 0))
      : 0;
    items.push({
      channel_id: targetChannelId,
      product_id: cp.product_id,
      is_listed: true,
      override_price: options.copyPrices ? cp.override_price : null,
      allocated_stock: desiredStock,
      last_restocked_at: desiredStock > 0 ? nowIso : null,
    });
  }

  return {items, skippedExisting, skippedInactive};
}



