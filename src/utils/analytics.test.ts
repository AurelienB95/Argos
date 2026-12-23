import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCategoryAssignBatch,
  buildCopyChannelProductsPlan,
  buildDiscountSaleItem,
  calculateCartDiscount,
  calculateCartTotals,
  calculateUnitMargin,
  computeChannelCommissionAmount,
  computeChannelComparison,
  computeChannelLiveStats,
  computeChannelPriceSummary,
  computeDashboardStats,
  computeEditSaleStockPlan,
  computeHourlySalesSeries,
  computeMultiChannelLiveStats,
  computeProductStockBreakdown,
  computeReconciliation,
  computeSaleMarginBreakdown,
  computeSaleStockDeltas,
  computeSaleStockPlan,
  computeTransferStockAdjustment,
  countProductsByCategory,
  detectDuplicateSales,
  distributeDiscountAcrossPositiveItems,
  filterNewSumUpTransactions,
  filterProductsForChannel,
  filterSalesByChannels,
  filterSalesByDateRange,
  filterSalesByPeriod,
  findCategoryMatch,
  findChannelForDate,
  formatSaleItemPaymentMethod,
  generateUUID,
  getActiveChannelsWithProduct,
  getChannelSoldProductIds,
  getDefaultSumUpProxyUrl,
  getPaymentMethodCandidates,
  groupDiscrepanciesByAutoChannel,
  groupProductsByCategory,
  groupSalesChronologically,
  isLikelyNetworkError,
  isPaymentMethodCheckError,
  isValidSupabaseUrl,
  makeChannelProductKey,
  mergeProductCategories,
  mergeSalesWithQueue,
  normalizePaymentMethod,
  normalizeSaleItemPaymentMethod,
  parseSumUpAmount,
  reconcileSumUpTransactions,
  resolveEffectiveChannelPrice,
  toLocalDateKey,
  toSaleItemPaymentMethod,
  validateActiveSaleItems,
} from './analytics';
import type {Channel, ChannelProduct, Product, QueuedSale, Sale} from '../types';

const sampleProductA: Product = {
  id: 'p1',
  name: 'Bougie Ambre & Santal',
  category: 'Boisées',
  format: '180g',
  cost_price: 5.5,
  sale_price: 19.0,
  stock: 14,
  is_active: true,
  created_at: '2026-12-01T10:00:00.000Z',
};

const sampleProductB: Product = {
  id: 'p2',
  name: 'Bougie Fleur de Coton',
  category: 'Fraîches',
  format: '180g',
  cost_price: 4.8,
  sale_price: 18.0,
  stock: 9,
  is_active: true,
  created_at: '2026-12-01T10:00:00.000Z',
};

const sampleChannels: Channel[] = [
  {
    id: 'c-market',
    name: 'Marché de Noël',
    type: 'market',
    stand_fee: 25,
    commission_rate: 0,
    start_date: '2026-12-19',
    end_date: '2026-12-19',
    is_active: true,
    created_at: '2026-12-01T09:00:00.000Z',
  },
  {
    id: 'c-consign',
    name: 'Concept Store',
    type: 'consignment',
    stand_fee: 0,
    commission_rate: 20,
    start_date: null,
    end_date: null,
    is_active: true,
    created_at: '2026-12-01T09:00:00.000Z',
  },
];

function makeSale(overrides: Partial<Sale>): Sale {
  return {
    id: 's1',
    total_amount: 37,
    total_cost: 10.3,
    net_margin: 26.7,
    payment_method: 'CB',
    channel_id: null,
    event_name: 'Marché de Noël',
    sumup_transaction_id: null,
    created_at: '2026-12-19T09:00:00.000Z',
    items: [
      {
        id: 'i1',
        sale_id: 's1',
        product_id: 'p1',
        product_name: 'Bougie Ambre & Santal',
        quantity: 1,
        unit_price: 19,
        unit_cost: 5.5,
      },
      {
        id: 'i2',
        sale_id: 's1',
        product_id: 'p2',
        product_name: 'Bougie Fleur de Coton',
        quantity: 1,
        unit_price: 18,
        unit_cost: 4.8,
      },
    ],
    ...overrides,
  };
}

test('calculateUnitMargin computes amount and percentage accurately', () => {
  const margin = calculateUnitMargin(19, 5.5);
  assert.equal(margin.amount, 13.5);
  assert.equal(margin.rate, 71.05);

  const zeroPrice = calculateUnitMargin(0, 5);
  assert.equal(zeroPrice.amount, -5);
  assert.equal(zeroPrice.rate, 0);
});

test('calculateCartTotals aggregates items, revenue, cost, and margin', () => {
  const totals = calculateCartTotals([
    {product: sampleProductA, quantity: 2},
    {product: sampleProductB, quantity: 1},
  ]);

  assert.equal(totals.itemCount, 3);
  assert.equal(totals.revenue, 56);
  assert.equal(totals.cost, 15.8);
  assert.equal(totals.netMargin, 40.2);
  assert.equal(totals.marginRate, 71.79);
});

test('filterSalesByPeriod slices today, 7d, month, and all accurately', () => {
  const ref = new Date('2026-12-19T15:00:00.000Z');
  const sales = [
    makeSale({id: 'today', created_at: '2026-12-19T08:00:00.000Z'}),
    makeSale({id: 'days5', created_at: '2026-12-15T12:00:00.000Z'}),
    makeSale({id: 'month', created_at: '2026-12-03T12:00:00.000Z'}),
    makeSale({id: 'old', created_at: '2026-11-10T12:00:00.000Z'}),
  ];

  assert.deepEqual(
    filterSalesByPeriod(sales, 'today', ref).map((s) => s.id),
    ['today']
  );
  assert.deepEqual(
    filterSalesByPeriod(sales, '7d', ref).map((s) => s.id),
    ['today', 'days5']
  );
  assert.deepEqual(
    filterSalesByPeriod(sales, 'month', ref).map((s) => s.id),
    ['today', 'days5', 'month']
  );
  assert.equal(filterSalesByPeriod(sales, 'all', ref).length, 4);
});

test('computeDashboardStats computes KPIs, payment split, and top products', () => {
  const sales = [
    makeSale({
      id: 's1',
      total_amount: 60,
      total_cost: 20,
      net_margin: 40,
      payment_method: 'CB',
      event_name: 'Marché',
      items: [
        {
          id: 'i1',
          sale_id: 's1',
          product_id: 'p1',
          product_name: 'Ambre',
          quantity: 3,
          unit_price: 20,
          unit_cost: 6.67,
        },
      ],
    }),
    makeSale({
      id: 's2',
      total_amount: 40,
      total_cost: 10,
      net_margin: 30,
      payment_method: 'Espèces',
      event_name: 'Atelier',
      items: [
        {
          id: 'i2',
          sale_id: 's2',
          product_id: 'p2',
          product_name: 'Coton',
          quantity: 2,
          unit_price: 20,
          unit_cost: 5,
        },
      ],
    }),
  ];

  const stats = computeDashboardStats(sales);
  assert.equal(stats.revenue, 100);
  assert.equal(stats.grossMargin, 70);
  assert.equal(stats.netMargin, 70);
  assert.equal(stats.marginRate, 70);
  assert.equal(stats.saleCount, 2);
  assert.equal(stats.averageBasket, 50);
  assert.equal(stats.cardAmount, 60);
  assert.equal(stats.cardPercent, 60);
  assert.equal(stats.cashAmount, 40);
  assert.equal(stats.cashPercent, 40);
  assert.equal(stats.topProducts[0].name, 'Ambre');
  assert.equal(stats.topProducts[0].quantity, 3);
});

test('computeDashboardStats deducts market stand_fee once and consignment commission per sale', () => {
  const sales = [
    makeSale({
      id: 's1',
      total_amount: 100,
      total_cost: 30,
      net_margin: 70,
      channel_id: 'c-market',
      event_name: 'Marché de Noël',
    }),
    makeSale({
      id: 's2',
      total_amount: 50,
      total_cost: 15,
      net_margin: 35,
      channel_id: 'c-market',
      event_name: 'Marché de Noël',
    }),
    makeSale({
      id: 's3',
      total_amount: 50,
      total_cost: 10,
      net_margin: 40,
      channel_id: 'c-consign',
      event_name: 'Concept Store',
    }),
  ];

  const stats = computeDashboardStats(sales, sampleChannels);
  assert.equal(stats.revenue, 200);
  assert.equal(stats.grossMargin, 145);
  assert.equal(stats.standFeesTotal, 25);
  assert.equal(stats.commissionsTotal, 10);
  assert.equal(stats.netMargin, 110);
  assert.equal(stats.grossMarginRate, 72.5);
  assert.equal(stats.marginRate, 55);
});

test('computeReconciliation splits SumUp CB, manual CB, and cash correctly', () => {
  const sales = [
    makeSale({id: 'r1', total_amount: 40, payment_method: 'CB', sumup_transaction_id: 'SUM-1'}),
    makeSale({id: 'r2', total_amount: 25, payment_method: 'CB', sumup_transaction_id: null}),
    makeSale({id: 'r3', total_amount: 35, payment_method: 'Espèces', sumup_transaction_id: null}),
  ];

  const rec = computeReconciliation(sales);
  assert.equal(rec.totalAmount, 100);
  assert.equal(rec.cardTotal, 65);
  assert.equal(rec.cardCount, 2);
  assert.equal(rec.sumupCardTotal, 40);
  assert.equal(rec.sumupCardCount, 1);
  assert.equal(rec.manualCardTotal, 25);
  assert.equal(rec.manualCardCount, 1);
  assert.equal(rec.cashTotal, 35);
  assert.equal(rec.cashCount, 1);
});

test('filterNewSumUpTransactions deduplicates existing and batch ids and ignores failed', () => {
  const existing = new Set(['TX-100']);
  const raw = [
    {transaction_code: 'TX-100', amount: 18, status: 'SUCCESSFUL', timestamp: '2026-12-19T10:00:00Z'},
    {transaction_code: 'TX-101', amount: 24, status: 'SUCCESSFUL', timestamp: '2026-12-19T11:00:00Z'},
    {transaction_code: 'TX-101', amount: 24, status: 'SUCCESSFUL', timestamp: '2026-12-19T11:00:00Z'},
    {transaction_code: 'TX-102', amount: 19, status: 'FAILED', timestamp: '2026-12-19T11:30:00Z'},
    {id: 'TX-103', amount: 35, status: 'PAID', product_summary: 'Coffret trio'},
  ];

  const result = filterNewSumUpTransactions(raw, existing);
  assert.equal(result.toImport.length, 2);
  assert.equal(result.duplicates, 2);
  assert.equal(result.ignored, 1);
  assert.equal(result.toImport[0].sumup_transaction_id, 'TX-101');
  assert.equal(result.toImport[1].label, 'Coffret trio');
});

test('isValidSupabaseUrl validates http/https urls', () => {
  assert.equal(isValidSupabaseUrl('https://xyz.supabase.co'), true);
  assert.equal(isValidSupabaseUrl('http://localhost:54321'), true);
  assert.equal(isValidSupabaseUrl('not-a-url'), false);
  assert.equal(isValidSupabaseUrl(''), false);
});

test('generateUUID produces valid RFC4122 v4 UUID strings', () => {
  const idA = generateUUID();
  const idB = generateUUID();
  assert.match(idA, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.notEqual(idA, idB);
});

test('computeChannelLiveStats aggregates CA, CB, cash, and item counts for active channel', () => {
  const sales = [
    makeSale({
      id: 'l1',
      channel_id: 'c-market',
      payment_method: 'CB',
      total_amount: 44,
      items: [
        {
          id: 'i1',
          sale_id: 'l1',
          product_id: 'p1',
          product_name: 'Ambre',
          quantity: 2,
          unit_price: 22,
          unit_cost: 5,
        },
      ],
    }),
    makeSale({
      id: 'l2',
      channel_id: 'c-market',
      payment_method: 'Espèces',
      total_amount: 20,
      items: [
        {
          id: 'i2',
          sale_id: 'l2',
          product_id: 'p2',
          product_name: 'Coton',
          quantity: 1,
          unit_price: 20,
          unit_cost: 4,
        },
      ],
    }),
    makeSale({
      id: 'l3',
      channel_id: 'c-consign',
      payment_method: 'CB',
      total_amount: 100,
    }),
  ];

  const stats = computeChannelLiveStats(sales, sampleChannels[0], sampleChannels);
  assert.equal(stats.revenue, 64);
  assert.equal(stats.cardTotal, 44);
  assert.equal(stats.cashTotal, 20);
  assert.equal(stats.itemCount, 3);
  assert.equal(stats.saleCount, 2);
});

test('computeHourlySalesSeries builds hourly bars and cumulative revenue curve', () => {
  const d1 = new Date(2026, 11, 19, 10, 15, 0);
  const d2 = new Date(2026, 11, 19, 10, 45, 0);
  const d3 = new Date(2026, 11, 19, 14, 20, 0);

  const series = computeHourlySalesSeries([
    makeSale({id: 'h1', total_amount: 20, created_at: d1.toISOString()}),
    makeSale({id: 'h2', total_amount: 30, created_at: d2.toISOString()}),
    makeSale({id: 'h3', total_amount: 50, created_at: d3.toISOString()}),
  ]);

  const bucket10 = series.find((p) => p.hour === 10);
  const bucket12 = series.find((p) => p.hour === 12);
  const bucket14 = series.find((p) => p.hour === 14);

  assert.equal(bucket10?.revenue, 50);
  assert.equal(bucket10?.saleCount, 2);
  assert.equal(bucket10?.cumulativeRevenue, 50);
  assert.equal(bucket12?.revenue, 0);
  assert.equal(bucket12?.cumulativeRevenue, 50);
  assert.equal(bucket14?.revenue, 50);
  assert.equal(bucket14?.cumulativeRevenue, 100);
});

test('mergeSalesWithQueue deduplicates already-synced UUIDs and marks queued entries', () => {
  const synced = makeSale({id: 'uuid-1', created_at: '2026-12-19T09:00:00.000Z'});
  const pendingSale = makeSale({id: 'uuid-2', created_at: '2026-12-19T11:00:00.000Z'});

  const queue: QueuedSale[] = [
    {
      id: 'uuid-1',
      payload: {id: 'uuid-1', payment_method: 'CB', items: []},
      sale: synced,
      attempts: 1,
      lastError: null,
      queuedAt: '2026-12-19T09:00:00.000Z',
    },
    {
      id: 'uuid-2',
      payload: {id: 'uuid-2', payment_method: 'CB', items: []},
      sale: pendingSale,
      attempts: 1,
      lastError: 'Offline',
      queuedAt: '2026-12-19T11:00:00.000Z',
    },
  ];

  const merged = mergeSalesWithQueue([synced], queue);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 'uuid-2');
  assert.equal(merged[0].pendingSync, true);
  assert.equal(merged[1].id, 'uuid-1');
  assert.equal(merged[1].pendingSync, undefined);
});

test('reconcileSumUpTransactions matches exact ID, ±5 min 1-to-1 same amount, and reports missing/extra discrepancies', () => {
  const baseMs = Date.parse('2025-05-10T12:00:00.000Z');
  const iso = (offsetMin: number) => new Date(baseMs + offsetMin * 60_000).toISOString();

  const existingSales: Sale[] = [
    makeSale({
      id: 'sale-exact',
      total_amount: 22,
      payment_method: 'CB',
      sumup_transaction_id: 'TX-EXACT',
      created_at: iso(0),
    }),
    makeSale({
      id: 'sale-fuzzy',
      total_amount: 34,
      payment_method: 'CB',
      sumup_transaction_id: null,
      created_at: iso(13),
      items: [
        {
          id: 'i1',
          sale_id: 'sale-fuzzy',
          product_id: 'p1',
          product_name: 'Cèdre',
          quantity: 1,
          unit_price: 34,
          unit_cost: 8,
        },
      ],
    }),
    makeSale({
      id: 'sale-extra',
      total_amount: 19.5,
      payment_method: 'CB',
      sumup_transaction_id: null,
      created_at: iso(25),
    }),
    makeSale({
      id: 'sale-extra-dup',
      total_amount: 34,
      payment_method: 'CB',
      sumup_transaction_id: null,
      created_at: iso(22),
    }),
    makeSale({
      id: 'sale-cash',
      total_amount: 14,
      payment_method: 'Espèces',
      sumup_transaction_id: null,
      created_at: iso(5),
    }),
    makeSale({
      id: 'sale-old',
      total_amount: 50,
      payment_method: 'CB',
      sumup_transaction_id: null,
      created_at: iso(-120),
    }),
  ];

  const txs = [
    {transaction_code: 'TX-EXACT', amount: 22, status: 'SUCCESSFUL', timestamp: iso(0)},
    {
      transaction_code: 'TX-FUZZY',
      amount: 34,
      status: 'PAID',
      timestamp: iso(10),
      product_summary: 'Bougie Cèdre',
    },
    {
      transaction_code: 'TX-MISSING',
      amount: 21,
      status: 'SUCCESSFUL',
      timestamp: iso(30),
      product_summary: 'Figue Sauvage',
    },
    {transaction_code: 'TX-IGNORED', amount: 15, status: 'SUCCESSFUL', timestamp: iso(35)},
    {transaction_code: 'TX-FAILED', amount: 99, status: 'FAILED', timestamp: iso(40)},
  ];

  const result = reconcileSumUpTransactions(txs, existingSales, {
    ignoredIds: new Set(['missing:TX-IGNORED']),
  });

  assert.equal(result.matchedExact, 1);
  assert.equal(result.matchedFuzzy, 1);
  assert.equal(result.ignored, 1);
  assert.equal(result.discrepancies.length, 3);

  const missing = result.discrepancies.filter((d) => d.type === 'missing_in_argos');
  const extra = result.discrepancies.filter((d) => d.type === 'extra_in_argos');
  assert.equal(missing.length, 1);
  assert.equal(missing[0].sumup_transaction_id, 'TX-MISSING');
  assert.equal(extra.length, 2);
  assert.deepEqual(
    extra.map((d) => d.sale_id).sort(),
    ['sale-extra', 'sale-extra-dup']
  );
});

test('reconcileSumUpTransactions respects ±5 minute tolerance strictly', () => {
  const baseMs = Date.parse('2025-05-10T12:00:00.000Z');
  const iso = (offsetMin: number) => new Date(baseMs + offsetMin * 60_000).toISOString();

  const result = reconcileSumUpTransactions(
    [{transaction_code: 'TX-1', amount: 20, status: 'SUCCESSFUL', timestamp: iso(0)}],
    [
      makeSale({
        id: 'sale-too-late',
        total_amount: 20,
        payment_method: 'CB',
        sumup_transaction_id: null,
        created_at: iso(6),
      }),
    ]
  );

  assert.equal(result.matchedExact, 0);
  assert.equal(result.matchedFuzzy, 0);
  assert.equal(result.discrepancies.length, 2);
});

test('normalizePaymentMethod returns CB only for uppercase-trimmed CB and Espèces otherwise', () => {
  assert.equal(normalizePaymentMethod('CB'), 'CB');
  assert.equal(normalizePaymentMethod('cb'), 'CB');
  assert.equal(normalizePaymentMethod('  Cb  '), 'CB');
  assert.equal(normalizePaymentMethod('Espèces'), 'Espèces');
  assert.equal(normalizePaymentMethod('especes'), 'Espèces');
  assert.equal(normalizePaymentMethod('CASH'), 'Espèces');
  assert.equal(normalizePaymentMethod(''), 'Espèces');
  assert.equal(normalizePaymentMethod(null), 'Espèces');
  assert.equal(normalizePaymentMethod(undefined), 'Espèces');
});

test('parseSumUpAmount handles numbers, decimal strings, commas, and invalid values', () => {
  assert.equal(parseSumUpAmount(22.5), 22.5);
  assert.equal(parseSumUpAmount('22.50'), 22.5);
  assert.equal(parseSumUpAmount(' 19,95 '), 19.95);
  assert.ok(Number.isNaN(parseSumUpAmount('')));
  assert.ok(Number.isNaN(parseSumUpAmount('abc')));
  assert.ok(Number.isNaN(parseSumUpAmount(null)));
});

test('getDefaultSumUpProxyUrl derives Edge Function URL from Supabase project URL', () => {
  assert.equal(
    getDefaultSumUpProxyUrl('https://abcxyz.supabase.co/'),
    'https://abcxyz.supabase.co/functions/v1/sumup-proxy'
  );
  assert.equal(
    getDefaultSumUpProxyUrl('https://abcxyz.supabase.co'),
    'https://abcxyz.supabase.co/functions/v1/sumup-proxy'
  );
  assert.equal(getDefaultSumUpProxyUrl('not-a-url'), '');
});

test('reconcileSumUpTransactions returns fuzzyMatches, parses string amounts, ignores refunds/non-EUR, and respects explicit date bounds', () => {
  const baseMs = Date.parse('2026-12-10T10:00:00.000Z');
  const iso = (offsetMin: number) => new Date(baseMs + offsetMin * 60_000).toISOString();

  const existingSales: Sale[] = [
    makeSale({
      id: 'sale-link',
      total_amount: 25.5,
      payment_method: 'CB',
      sumup_transaction_id: null,
      created_at: iso(2),
    }),
    makeSale({
      id: 'sale-extra-in-range',
      total_amount: 12,
      payment_method: 'CB',
      sumup_transaction_id: null,
      created_at: iso(30),
    }),
    makeSale({
      id: 'sale-after-range',
      total_amount: 40,
      payment_method: 'CB',
      sumup_transaction_id: null,
      created_at: iso(180),
    }),
  ];

  const txs = [
    {transaction_code: 'TX-STR', amount: '25,50', status: 'SUCCESSFUL', currency: 'EUR', timestamp: iso(0)},
    {transaction_code: 'TX-USD', amount: 12, status: 'SUCCESSFUL', currency: 'USD', timestamp: iso(30)},
    {transaction_code: 'TX-REFUND', amount: 25.5, status: 'REFUNDED', currency: 'EUR', timestamp: iso(5)},
  ];

  const result = reconcileSumUpTransactions(txs, existingSales, {
    oldestTimeMs: baseMs,
    newestTimeMs: baseMs + 60 * 60_000,
  });

  assert.equal(result.matchedExact, 0);
  assert.equal(result.matchedFuzzy, 1);
  assert.deepEqual(result.fuzzyMatches, [{sale_id: 'sale-link', sumup_transaction_id: 'TX-STR'}]);
  assert.equal(result.ignored, 2);
  assert.equal(result.discrepancies.length, 1);
  assert.equal(result.discrepancies[0].sale_id, 'sale-extra-in-range');

  // Empty SumUp response inside an explicit date range still surfaces Argos CB sales from that range
  const emptyRangeResult = reconcileSumUpTransactions([], existingSales, {
    oldestTimeMs: baseMs,
    newestTimeMs: baseMs + 60 * 60_000,
  });
  assert.equal(emptyRangeResult.discrepancies.length, 2);
});

test('sale_items payment_method helpers map, normalize, and format values consistently', () => {
  assert.equal(toSaleItemPaymentMethod('CB'), 'cb');
  assert.equal(toSaleItemPaymentMethod('Espèces'), 'especes');

  assert.equal(normalizeSaleItemPaymentMethod('cb'), 'cb');
  assert.equal(normalizeSaleItemPaymentMethod('CB'), 'cb');
  assert.equal(normalizeSaleItemPaymentMethod('especes'), 'especes');
  assert.equal(normalizeSaleItemPaymentMethod('Espèces'), 'especes');
  assert.equal(normalizeSaleItemPaymentMethod('unknown'), undefined);
  assert.equal(normalizeSaleItemPaymentMethod(null), undefined);

  assert.equal(formatSaleItemPaymentMethod('cb'), 'CB');
  assert.equal(formatSaleItemPaymentMethod('especes'), 'Espèces');
  assert.equal(formatSaleItemPaymentMethod(undefined), null);
});

test('isLikelyNetworkError separates network drops from PostgreSQL/PostgREST errors', () => {
  assert.equal(isLikelyNetworkError({code: '23505', message: 'duplicate key value'}), false);
  assert.equal(isLikelyNetworkError({code: '23502', message: 'null value in column'}), false);
  assert.equal(isLikelyNetworkError({code: 'PGRST204', message: 'Could not find column'}), false);
  assert.equal(isLikelyNetworkError({code: '42501', message: 'permission denied'}), false);
  assert.equal(isLikelyNetworkError(new Error('Enregistrement des lignes impossible')), false);

  const fetchErr = new TypeError('Failed to fetch');
  assert.equal(isLikelyNetworkError(fetchErr), true);
  assert.equal(isLikelyNetworkError(new Error('NetworkError when attempting to fetch')), true);
});

test('toLocalDateKey preserves pure YYYY-MM-DD and formats local calendar days', () => {
  assert.equal(toLocalDateKey('2026-12-19'), '2026-12-19');
  const local = new Date(2026, 11, 5, 14, 30, 0);
  assert.equal(toLocalDateKey(local.toISOString()), '2026-12-05');
  assert.equal(toLocalDateKey('not-a-date'), null);
});

test('findChannelForDate prefers market over consignment and shorter date range on overlap', () => {
  const channels: Channel[] = [
    {
      id: 'perm-direct',
      name: 'Boutique Atelier',
      type: 'direct',
      stand_fee: 0,
      commission_rate: 0,
      start_date: null,
      end_date: null,
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'wide-consign',
      name: 'Pop-up Dépôt',
      type: 'consignment',
      stand_fee: 0,
      commission_rate: 20,
      start_date: '2026-12-01',
      end_date: '2026-12-31',
      is_active: true,
      created_at: '2026-12-01T00:00:00Z',
    },
    {
      id: 'wide-market',
      name: 'Salon Hiver',
      type: 'market',
      stand_fee: 100,
      commission_rate: 0,
      start_date: '2026-12-10',
      end_date: '2026-12-15',
      is_active: true,
      created_at: '2026-12-02T00:00:00Z',
    },
    {
      id: 'one-day-market',
      name: 'Marché Samedi',
      type: 'market',
      stand_fee: 30,
      commission_rate: 0,
      start_date: '2026-12-12',
      end_date: null,
      is_active: true,
      created_at: '2026-12-03T00:00:00Z',
    },
    {
      id: 'inverted-market',
      name: 'Marché Inversé',
      type: 'market',
      stand_fee: 20,
      commission_rate: 0,
      start_date: '2026-12-22',
      end_date: '2026-12-20',
      is_active: true,
      created_at: '2026-12-04T00:00:00Z',
    },
  ];

  // Exact single-day market wins over overlapping multi-day market and month-long consignment
  assert.equal(findChannelForDate(new Date(2026, 11, 12, 11, 0).toISOString(), channels)?.id, 'one-day-market');
  // Multi-day market wins over month-long consignment
  assert.equal(findChannelForDate(new Date(2026, 11, 14, 15, 0).toISOString(), channels)?.id, 'wide-market');
  // Inverted start/end still matches
  assert.equal(findChannelForDate(new Date(2026, 11, 21, 10, 0).toISOString(), channels)?.id, 'inverted-market');
  // Outside all markets falls back to dated consignment
  assert.equal(findChannelForDate(new Date(2026, 11, 5, 10, 0).toISOString(), channels)?.id, 'wide-consign');
  // Outside all dated channels returns null (undated direct channel is ignored)
  assert.equal(findChannelForDate(new Date(2026, 10, 15, 10, 0).toISOString(), channels), null);
});

test('groupDiscrepanciesByAutoChannel summarizes auto-matched and fallback groups', () => {
  const channels: Channel[] = [
    {
      id: 'm1',
      name: 'Marché A',
      type: 'market',
      stand_fee: 20,
      commission_rate: 0,
      start_date: '2026-12-10',
      end_date: '2026-12-10',
      is_active: true,
      created_at: '2026-12-01T00:00:00Z',
    },
    {
      id: 'd1',
      name: 'Boutique Atelier',
      type: 'direct',
      stand_fee: 0,
      commission_rate: 0,
      start_date: null,
      end_date: null,
      is_active: true,
      created_at: '2026-12-01T00:00:00Z',
    },
  ];

  const summary = groupDiscrepanciesByAutoChannel(
    [
      {
        id: 'missing:TX1',
        type: 'missing_in_argos',
        amount: 20,
        created_at: new Date(2026, 11, 10, 11, 0).toISOString(),
        sumup_transaction_id: 'TX1',
        sale_id: null,
        channel_id: null,
        event_name: null,
        label: 'SumUp 1',
      },
      {
        id: 'missing:TX2',
        type: 'missing_in_argos',
        amount: 15.5,
        created_at: new Date(2026, 11, 10, 16, 0).toISOString(),
        sumup_transaction_id: 'TX2',
        sale_id: null,
        channel_id: null,
        event_name: null,
        label: 'SumUp 2',
      },
      {
        id: 'missing:TX3',
        type: 'missing_in_argos',
        amount: 30,
        created_at: new Date(2026, 11, 18, 12, 0).toISOString(),
        sumup_transaction_id: 'TX3',
        sale_id: null,
        channel_id: null,
        event_name: null,
        label: 'SumUp 3',
      },
    ],
    channels,
    'd1'
  );

  assert.equal(summary.matchedCount, 2);
  assert.equal(summary.unmatchedCount, 1);
  assert.equal(summary.totalAmount, 65.5);
  assert.equal(summary.groups.length, 2);
  assert.equal(summary.groups[0].label, 'Marché A');
  assert.equal(summary.groups[0].isAutoMatched, true);
  assert.equal(summary.groups[0].totalAmount, 35.5);
  assert.equal(summary.groups[1].label, 'Boutique Atelier');
  assert.equal(summary.groups[1].isAutoMatched, false);
});

test('normalizePaymentMethod recognizes card/cb aliases and getPaymentMethodCandidates prioritizes observed DB values', () => {
  assert.equal(normalizePaymentMethod('CB'), 'CB');
  assert.equal(normalizePaymentMethod('cb'), 'CB');
  assert.equal(normalizePaymentMethod('card'), 'CB');
  assert.equal(normalizePaymentMethod('Carte Bancaire'), 'CB');
  assert.equal(normalizePaymentMethod('carte'), 'CB');
  assert.equal(normalizePaymentMethod('especes'), 'Espèces');
  assert.equal(normalizePaymentMethod('Espèces'), 'Espèces');
  assert.equal(normalizePaymentMethod('cash'), 'Espèces');

  const cardCandidates = getPaymentMethodCandidates('CB', ['especes', 'cb', 'cash']);
  assert.equal(cardCandidates[0], 'cb');
  assert.equal(cardCandidates.includes('especes'), false);
  assert.equal(cardCandidates.includes('cash'), false);

  const cashCandidates = getPaymentMethodCandidates('Espèces', ['cb', 'cash']);
  assert.equal(cashCandidates[0], 'cash');
  assert.equal(cashCandidates.includes('cb'), false);

  assert.equal(
    isPaymentMethodCheckError({
      code: '23514',
      message: 'new row for relation "sales" violates check constraint "sales_payment_method_check"',
    }),
    true
  );
  assert.equal(
    isPaymentMethodCheckError({
      code: '23505',
      message: 'duplicate key value violates unique constraint',
    }),
    false
  );
});

test('filterSalesByChannels and computeMultiChannelLiveStats support all, single, multi, and unassigned channels', () => {
  const channels: Channel[] = [
    {
      id: 'c1',
      name: 'Marché A',
      type: 'market',
      stand_fee: 30,
      commission_rate: 0,
      start_date: '2026-12-01',
      end_date: '2026-12-01',
      is_active: true,
      created_at: '2026-12-01T08:00:00Z',
    },
    {
      id: 'c2',
      name: 'Marché B',
      type: 'market',
      stand_fee: 20,
      commission_rate: 0,
      start_date: '2026-12-02',
      end_date: '2026-12-02',
      is_active: true,
      created_at: '2026-12-02T08:00:00Z',
    },
  ];
  const sales: Sale[] = [
    makeSale({id: 's1', total_amount: 40, payment_method: 'CB', channel_id: 'c1', items: []}),
    makeSale({id: 's2', total_amount: 25, payment_method: 'Espèces', channel_id: 'c2', items: []}),
    makeSale({id: 's3', total_amount: 15, payment_method: 'CB', channel_id: null, event_name: 'Import SumUp', items: []}),
  ];

  assert.equal(filterSalesByChannels(sales, [], channels).length, 3);
  assert.equal(computeMultiChannelLiveStats(sales, [], channels).revenue, 80);

  assert.equal(computeMultiChannelLiveStats(sales, ['c1'], channels).revenue, 40);
  assert.equal(computeMultiChannelLiveStats(sales, ['c1', 'c2'], channels).revenue, 65);
  assert.equal(computeMultiChannelLiveStats(sales, ['c1', 'c2'], channels).cardTotal, 40);
  assert.equal(computeMultiChannelLiveStats(sales, ['c1', 'c2'], channels).cashTotal, 25);
  assert.equal(computeMultiChannelLiveStats(sales, ['unassigned'], channels).revenue, 15);
  assert.equal(computeMultiChannelLiveStats(sales, ['c1', 'unassigned'], channels).revenue, 55);
});

test('detectDuplicateSales flags duplicate SumUp IDs and exact same-second manual sales without flagging distinct rush sales', () => {
  const sales: Sale[] = [
    makeSale({id: 'd1', total_amount: 20, payment_method: 'CB', sumup_transaction_id: 'TX-DUP', created_at: '2026-12-20T10:00:00.000Z'}),
    makeSale({id: 'd2', total_amount: 20, payment_method: 'CB', sumup_transaction_id: 'TX-DUP', created_at: '2026-12-20T10:00:05.000Z'}),
    makeSale({id: 'd3', total_amount: 19, payment_method: 'Espèces', sumup_transaction_id: null, event_name: 'Marché', created_at: '2026-12-20T10:05:12.100Z'}),
    makeSale({id: 'd4', total_amount: 19, payment_method: 'Espèces', sumup_transaction_id: null, event_name: 'Marché', created_at: '2026-12-20T10:05:12.400Z'}),
    makeSale({id: 'd5', total_amount: 19, payment_method: 'Espèces', sumup_transaction_id: null, event_name: 'Marché', created_at: '2026-12-20T10:05:40.000Z'}),
  ];

  const report = detectDuplicateSales(sales);
  assert.equal(report.duplicateCount, 2);
  assert.equal(report.duplicateSumUpCount, 1);
  assert.equal(report.duplicateExactCount, 1);
  assert.equal(report.duplicateAmount, 39);
  assert.equal(report.duplicateSaleIds.has('d2'), true);
  assert.equal(report.duplicateSaleIds.has('d4'), true);
  assert.equal(report.duplicateSaleIds.has('d5'), false);
});

test('mergeSalesWithQueue deduplicates queued sales matching an existing sumup_transaction_id', () => {
  const existing: Sale[] = [
    makeSale({id: 'db-1', total_amount: 30, payment_method: 'CB', sumup_transaction_id: 'TX-SAME'}),
  ];
  const queue: QueuedSale[] = [
    {
      id: 'local-new-uuid',
      payload: {payment_method: 'CB', sumup_transaction_id: 'TX-SAME', items: []},
      sale: makeSale({id: 'local-new-uuid', total_amount: 30, payment_method: 'CB', sumup_transaction_id: 'TX-SAME'}),
      attempts: 1,
      lastError: null,
      queuedAt: '2026-12-20T10:00:00.000Z',
    },
    {
      id: 'local-unique-uuid',
      payload: {payment_method: 'CB', sumup_transaction_id: 'TX-NEW', items: []},
      sale: makeSale({id: 'local-unique-uuid', total_amount: 15, payment_method: 'CB', sumup_transaction_id: 'TX-NEW'}),
      attempts: 0,
      lastError: null,
      queuedAt: '2026-12-20T10:01:00.000Z',
    },
  ];

  const merged = mergeSalesWithQueue(existing, queue);
  assert.equal(merged.length, 2);
  assert.equal(merged.some((s) => s.id === 'local-new-uuid'), false);
  assert.equal(merged.some((s) => s.id === 'local-unique-uuid'), true);
});

test('filterSalesByDateRange and groupSalesChronologically order days and compute chronological cumulative totals', () => {
  const s1 = makeSale({
    id: 't1',
    total_amount: 20,
    payment_method: 'CB',
    created_at: new Date(2026, 11, 10, 9, 15).toISOString(),
  });
  const s2 = makeSale({
    id: 't2',
    total_amount: 35,
    payment_method: 'Espèces',
    created_at: new Date(2026, 11, 10, 14, 45).toISOString(),
  });
  const s3 = makeSale({
    id: 't3',
    total_amount: 15,
    payment_method: 'CB',
    created_at: new Date(2026, 11, 12, 11, 0).toISOString(),
  });

  const ranged = filterSalesByDateRange([s1, s2, s3], '2026-12-10', '2026-12-11');
  assert.equal(ranged.length, 2);

  const ascDays = groupSalesChronologically([s3, s1, s2], 'asc');
  assert.equal(ascDays.length, 2);
  assert.equal(ascDays[0].dateKey, '2026-12-10');
  assert.equal(ascDays[0].revenue, 55);
  assert.equal(ascDays[0].entries[0].sale.id, 't1');
  assert.equal(ascDays[0].entries[0].runningTotal, 20);
  assert.equal(ascDays[0].entries[1].sale.id, 't2');
  assert.equal(ascDays[0].entries[1].runningTotal, 55);
  assert.equal(ascDays[1].dateKey, '2026-12-12');
  assert.equal(ascDays[1].entries[0].runningTotal, 70);

  const descDays = groupSalesChronologically([s1, s2, s3], 'desc');
  assert.equal(descDays[0].dateKey, '2026-12-12');
  assert.equal(descDays[0].entries[0].runningTotal, 70);
  assert.equal(descDays[1].entries[0].sale.id, 't2');
  assert.equal(descDays[1].entries[0].runningTotal, 55);
  assert.equal(descDays[1].entries[1].sale.id, 't1');
  assert.equal(descDays[1].entries[1].runningTotal, 20);
});

test('calculateCartDiscount, buildDiscountSaleItem, and distributeDiscountAcrossPositiveItems handle percent and euro discounts accurately', () => {
  const pct = calculateCartDiscount(50, 'percent', 10);
  assert.equal(pct.discountAmount, 5);
  assert.equal(pct.total, 45);
  assert.equal(pct.label, 'Remise (−10 %)');

  const euro = calculateCartDiscount(20, 'amount', 35);
  assert.equal(euro.discountAmount, 20);
  assert.equal(euro.total, 0);

  const line = buildDiscountSaleItem('percent', 15, 40);
  assert.ok(line);
  assert.equal(line.product_id, null);
  assert.equal(line.unit_price, -6);
  assert.equal(line.unit_cost, 0);

  const distributed = distributeDiscountAcrossPositiveItems([
    {product_id: 'p1', product_name: 'Bougie A', quantity: 1, unit_price: 20, unit_cost: 6},
    {product_id: 'p2', product_name: 'Bougie B', quantity: 1, unit_price: 10, unit_cost: 3},
    {product_id: null, product_name: 'Remise (−10 %)', quantity: 1, unit_price: -3, unit_cost: 0},
  ]);
  assert.equal(distributed.length, 2);
  const distributedSum = distributed.reduce((sum, i) => sum + i.unit_price * i.quantity, 0);
  assert.equal(Math.round(distributedSum * 100) / 100, 27);
});

test('computeSaleStockDeltas tracks quantity changes, removals, and product swaps', () => {
  const deltas = computeSaleStockDeltas(
    [
      {product_id: 'p1', quantity: 2},
      {product_id: 'p2', quantity: 1},
    ],
    [
      {product_id: 'p1', quantity: 5},
      {product_id: 'p3', quantity: 2},
      {product_id: null, quantity: 1},
    ]
  );

  assert.equal(deltas.get('p1'), 3); // consume 3 more
  assert.equal(deltas.get('p2'), -1); // restore 1
  assert.equal(deltas.get('p3'), 2); // consume 2
  assert.equal(deltas.size, 3);
});

test('computeChannelComparison calculates stand fees once, consignment commissions, shares, and ignores discount lines in itemCount', () => {
  const channels: Channel[] = [
    {
      id: 'm1',
      name: 'Marché Noël',
      type: 'market',
      stand_fee: 40,
      commission_rate: 0,
      start_date: '2026-12-10',
      end_date: '2026-12-10',
      is_active: true,
      created_at: '2026-12-01T00:00:00Z',
    },
    {
      id: 'c1',
      name: 'Concept Store',
      type: 'consignment',
      stand_fee: 0,
      commission_rate: 20,
      start_date: null,
      end_date: null,
      is_active: true,
      created_at: '2026-12-01T00:00:00Z',
    },
  ];
  const sales: Sale[] = [
    makeSale({
      id: 's1',
      channel_id: 'm1',
      total_amount: 60,
      total_cost: 20,
      net_margin: 40,
      items: [
        {id: 'i1', sale_id: 's1', product_id: 'p1', product_name: 'A', quantity: 3, unit_price: 22, unit_cost: 6.67},
        {id: 'i2', sale_id: 's1', product_id: null, product_name: 'Remise (−6,00 €)', quantity: 1, unit_price: -6, unit_cost: 0},
      ],
    }),
    makeSale({
      id: 's2',
      channel_id: 'm1',
      total_amount: 40,
      total_cost: 10,
      net_margin: 30,
      items: [{id: 'i3', sale_id: 's2', product_id: 'p2', product_name: 'B', quantity: 2, unit_price: 20, unit_cost: 5}],
    }),
    makeSale({
      id: 's3',
      channel_id: 'c1',
      total_amount: 100,
      total_cost: 30,
      net_margin: 70,
      items: [{id: 'i4', sale_id: 's3', product_id: 'p1', product_name: 'A', quantity: 5, unit_price: 20, unit_cost: 6}],
    }),
  ];

  const report = computeChannelComparison(sales, channels);
  assert.equal(report.rows.length, 2);
  assert.equal(report.totalRevenue, 200);
  assert.equal(report.totalItems, 10); // discount line excluded
  assert.equal(report.totalStandFees, 40); // applied once per market
  assert.equal(report.totalCommissions, 20); // 20% of 100€
  assert.equal(report.totalNetMargin, 80); // (40 + 30 + 70) - 40 - 20

  const marketRow = report.rows.find((r) => r.channelId === 'm1');
  assert.ok(marketRow);
  assert.equal(marketRow.saleCount, 2);
  assert.equal(marketRow.itemCount, 5);
  assert.equal(marketRow.averageBasket, 50);
  assert.equal(marketRow.shareOfRevenue, 50);
  assert.equal(marketRow.standFee, 40);
  assert.equal(marketRow.netMargin, 30);

  const dashStats = computeDashboardStats(sales, channels);
  assert.equal(dashStats.topProducts.some((p) => p.name.includes('Remise')), false);
});

test('groupProductsByCategory groups alphabetically and matches diacritic-insensitive queries', () => {
  const products: Product[] = [
    sampleProductB, // Fraîches
    sampleProductA, // Boisées
    {
      id: 'p3',
      name: 'Bougie Cèdre Épicé',
      category: 'Boisées',
      format: '250g',
      cost_price: 6,
      sale_price: 25,
      stock: 5,
      is_active: true,
      created_at: '2026-12-01T10:00:00.000Z',
    },
  ];

  const allGroups = groupProductsByCategory(products);
  assert.deepEqual(
    allGroups.map((g) => g.category),
    ['Boisées', 'Fraîches']
  );
  assert.deepEqual(
    allGroups[0].products.map((p) => p.id),
    ['p1', 'p3']
  );

  // Search matching category without accent
  const byCat = groupProductsByCategory(products, 'fraiches');
  assert.equal(byCat.length, 1);
  assert.equal(byCat[0].category, 'Fraîches');
  assert.equal(byCat[0].products[0].id, 'p2');

  // Search matching product name without accent
  const byName = groupProductsByCategory(products, 'cedre epice');
  assert.equal(byName.length, 1);
  assert.equal(byName[0].products[0].id, 'p3');
});

test('filterProductsForChannel keeps only sold or assigned active products with effective pricing', () => {
  const productC: Product = {
    id: 'p3',
    name: 'Bougie Vanille',
    category: 'Gourmandes',
    format: '180g',
    cost_price: 5,
    sale_price: 20,
    stock: 7,
    is_active: true,
    created_at: '2026-12-01T10:00:00.000Z',
  };
  const productInactive: Product = {
    ...productC,
    id: 'p4',
    name: 'Ancienne Édition',
    is_active: false,
  };
  const allProducts = [sampleProductA, sampleProductB, productC, productInactive];

  const channelProducts: ChannelProduct[] = [
    {
      id: 'cp1',
      channel_id: 'c-market',
      product_id: 'p3',
      is_listed: true,
      override_price: 22.5,
      allocated_stock: 4,
      last_restocked_at: null,
      created_at: '2026-12-01T10:00:00.000Z',
      updated_at: '2026-12-01T10:00:00.000Z',
    },
    {
      id: 'cp2',
      channel_id: 'c-consign',
      product_id: 'p2',
      is_listed: true,
      override_price: 24,
      allocated_stock: 3,
      last_restocked_at: null,
      created_at: '2026-12-01T10:00:00.000Z',
      updated_at: '2026-12-01T10:00:00.000Z',
    },
    {
      id: 'cp-inactive',
      channel_id: 'c-market',
      product_id: 'p4',
      is_listed: true,
      override_price: null,
      allocated_stock: 2,
      last_restocked_at: null,
      created_at: '2026-12-01T10:00:00.000Z',
      updated_at: '2026-12-01T10:00:00.000Z',
    },
  ];

  const sales: Sale[] = [
    makeSale({
      id: 's-market',
      channel_id: 'c-market',
      items: [
        {id: 'i1', sale_id: 's-market', product_id: 'p1', product_name: 'Ambre', quantity: 1, unit_price: 19, unit_cost: 5.5},
        {id: 'i2', sale_id: 's-market', product_id: null, product_name: 'Remise (−2,00 €)', quantity: 1, unit_price: -2, unit_cost: 0},
      ],
    }),
  ];

  const soldIds = getChannelSoldProductIds(sales, 'c-market', sampleChannels);
  assert.deepEqual(Array.from(soldIds), ['p1']);

  const restricted = filterProductsForChannel(allProducts, 'c-market', channelProducts, sales, sampleChannels);
  assert.equal(restricted.isRestrictedToChannel, true);
  assert.equal(restricted.channelEligibleCount, 2);
  assert.deepEqual(
    restricted.products.map((p) => p.id).sort(),
    ['p1', 'p3']
  );
  assert.equal(restricted.overridePriceByProductId.get('p3'), 22.5);
  assert.equal(restricted.allocatedStockByProductId.get('p3'), 4);
  assert.equal(restricted.soldIds.has('p1'), true);
  assert.equal(restricted.assignedIds.has('p3'), true);

  // showAll exposes full active catalog while retaining channel metadata
  const expanded = filterProductsForChannel(allProducts, 'c-market', channelProducts, sales, sampleChannels, {
    showAll: true,
  });
  assert.equal(expanded.isRestrictedToChannel, false);
  assert.deepEqual(
    expanded.products.map((p) => p.id).sort(),
    ['p1', 'p2', 'p3']
  );
  assert.equal(expanded.overridePriceByProductId.get('p3'), 22.5);
});

test('computeProductStockBreakdown sums atelier and channel allocations into global stock', () => {
  const product: Product = {...sampleProductA, id: 'p1', stock: 12};
  const channels: Channel[] = [
    ...sampleChannels,
    {
      id: 'c-old',
      name: 'Ancien Marché',
      type: 'market',
      stand_fee: 0,
      commission_rate: 0,
      start_date: null,
      end_date: null,
      is_active: false,
      created_at: '2026-10-01T00:00:00.000Z',
    },
  ];
  const cps: ChannelProduct[] = [
    {
      id: 'cp1',
      channel_id: 'c-market',
      product_id: 'p1',
      is_listed: true,
      override_price: 24,
      allocated_stock: 6,
      last_restocked_at: null,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    },
    {
      id: 'cp2',
      channel_id: 'c-consign',
      product_id: 'p1',
      is_listed: true,
      override_price: null,
      allocated_stock: 4,
      last_restocked_at: null,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    },
    {
      id: 'cp3',
      channel_id: 'c-old',
      product_id: 'p1',
      is_listed: true,
      override_price: null,
      allocated_stock: 2,
      last_restocked_at: null,
      created_at: '2026-10-01T00:00:00.000Z',
      updated_at: '2026-10-01T00:00:00.000Z',
    },
  ];

  const breakdown = computeProductStockBreakdown(product, cps, channels);
  assert.equal(breakdown.atelierStock, 12);
  assert.equal(breakdown.channelStock, 12);
  assert.equal(breakdown.activeChannelStock, 10);
  assert.equal(breakdown.globalStock, 24);
  assert.equal(breakdown.allocations[0].channelId, 'c-market');
  assert.equal(breakdown.allocations[2].isActive, false);
});

test('computeChannelPriceSummary computes override delta and net margin after commission', () => {
  const summary = computeChannelPriceSummary(20, 25, 5, 20);
  assert.equal(summary.hasOverride, true);
  assert.equal(summary.diffAmount, 5);
  assert.equal(summary.diffPercent, 25);
  assert.equal(summary.unitMargin, 20);
  // 25 * 0.20 = 5; 25 - 5 - 5 = 15
  assert.equal(summary.commissionAmount, 5);
  assert.equal(summary.netUnitMargin, 15);
  assert.equal(summary.netMarginRate, 60);

  const same = computeChannelPriceSummary(20, 20, 5, 0);
  assert.equal(same.hasOverride, false);
  assert.equal(same.diffAmount, 0);
  assert.equal(same.commissionAmount, 0);
});

test('channel price priority, commission on sale price, and net margin apply across helpers', () => {
  // Channel override takes priority over atelier price; null/undefined falls back to atelier
  assert.equal(resolveEffectiveChannelPrice(18, 20), 20);
  assert.equal(resolveEffectiveChannelPrice(18, null), 18);
  assert.equal(resolveEffectiveChannelPrice(18, undefined), 18);

  const consignment20: Channel = {
    id: 'ch-c20',
    name: 'Boutique 20%',
    type: 'consignment',
    stand_fee: 0,
    commission_rate: 20,
    start_date: null,
    end_date: null,
    is_active: true,
    created_at: '2026-12-01T10:00:00.000Z',
  };
  const online10: Channel = {
    id: 'ch-o10',
    name: 'Marketplace 10%',
    type: 'online',
    stand_fee: 0,
    commission_rate: 10,
    start_date: null,
    end_date: null,
    is_active: true,
    created_at: '2026-12-01T10:00:00.000Z',
  };

  // 20€ sale, 6€ cost, 20% commission = 4€ -> net margin 20 - 6 - 4 = 10€ (50%)
  assert.equal(computeChannelCommissionAmount(20, consignment20), 4);
  const b20 = computeSaleMarginBreakdown(
    {total_amount: 20, total_cost: 6, net_margin: 14},
    consignment20
  );
  assert.equal(b20.grossMargin, 14);
  assert.equal(b20.commission, 4);
  assert.equal(b20.netMargin, 10);
  assert.equal(b20.netMarginRate, 50);

  // 20€ sale, 6€ cost, 10% commission on online channel = 2€ -> net margin 20 - 6 - 2 = 12€ (60%)
  assert.equal(computeChannelCommissionAmount(20, online10), 2);
  const b10 = computeSaleMarginBreakdown(
    {total_amount: 20, total_cost: 6, net_margin: 14},
    online10
  );
  assert.equal(b10.netMargin, 12);
  assert.equal(b10.netMarginRate, 60);

  // Dashboard topProducts deducts commission on each item's sale price
  const sales: Sale[] = [
    {
      id: 's-c20',
      total_amount: 20,
      total_cost: 6,
      net_margin: 14,
      payment_method: 'CB',
      channel_id: consignment20.id,
      event_name: consignment20.name,
      sumup_transaction_id: null,
      created_at: '2026-12-20T12:00:00.000Z',
      items: [
        {
          id: 'i1',
          sale_id: 's-c20',
          product_id: 'p-test',
          product_name: 'Bougie Test',
          quantity: 1,
          unit_price: 20,
          unit_cost: 6,
        },
      ],
    },
    {
      id: 's-o10',
      total_amount: 20,
      total_cost: 6,
      net_margin: 14,
      payment_method: 'CB',
      channel_id: online10.id,
      event_name: online10.name,
      sumup_transaction_id: null,
      created_at: '2026-12-20T13:00:00.000Z',
      items: [
        {
          id: 'i2',
          sale_id: 's-o10',
          product_id: 'p-test',
          product_name: 'Bougie Test',
          quantity: 1,
          unit_price: 20,
          unit_cost: 6,
        },
      ],
    },
  ];
  const stats = computeDashboardStats(sales, [consignment20, online10]);
  assert.equal(stats.commissionsTotal, 6);
  assert.equal(stats.netMargin, 22);
  assert.equal(stats.topProducts[0].margin, 22);
});

test('computeTransferStockAdjustment transfers between atelier and channel without losing units', () => {
  // Normal transfer +4 from atelier to channel
  const up = computeTransferStockAdjustment(10, 3, 7);
  assert.equal(up.nextAtelierStock, 6);
  assert.equal(up.nextAllocatedStock, 7);
  assert.equal(up.atelierDelta, -4);
  assert.equal(up.shortAtelier, false);

  // Returning 2 units from channel to atelier
  const down = computeTransferStockAdjustment(6, 7, 5);
  assert.equal(down.nextAtelierStock, 8);
  assert.equal(down.nextAllocatedStock, 5);
  assert.equal(down.atelierDelta, 2);
  assert.equal(down.shortAtelier, false);

  // Allocating beyond atelier clamps atelier at 0 and flags shortAtelier
  const over = computeTransferStockAdjustment(2, 1, 6);
  assert.equal(over.nextAtelierStock, 0);
  assert.equal(over.nextAllocatedStock, 6);
  assert.equal(over.atelierDelta, -2);
  assert.equal(over.shortAtelier, true);
});

test('computeSaleStockPlan and computeEditSaleStockPlan route decrements to channel vs atelier pools', () => {
  const products: Product[] = [
    {...sampleProductA, id: 'p1', stock: 5, is_active: true},
    {...sampleProductB, id: 'p2', stock: 3, is_active: true},
  ];
  const cps: ChannelProduct[] = [
    {
      id: 'cp-m-p1',
      channel_id: 'c-market',
      product_id: 'p1',
      is_listed: true,
      override_price: null,
      allocated_stock: 1,
      last_restocked_at: null,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    },
    {
      id: 'cp-c-p1',
      channel_id: 'c-consign',
      product_id: 'p1',
      is_listed: true,
      override_price: null,
      allocated_stock: 4,
      last_restocked_at: null,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    },
  ];

  // p1 is assigned to c-market (only 1 left, requested 2 => warning), p2 not assigned => atelier
  const plan = computeSaleStockPlan(
    [
      {product_id: 'p1', product_name: 'Ambre', quantity: 2, unit_price: 22},
      {product_id: 'p2', product_name: 'Coton', quantity: 1, unit_price: 19.5},
      {product_id: null, product_name: 'Remise', quantity: 1, unit_price: -2},
    ],
    'c-market',
    products,
    cps
  );

  assert.equal(plan.channelDeltas.get(makeChannelProductKey('c-market', 'p1')), 2);
  assert.equal(plan.atelierDeltas.get('p2'), 1);
  assert.equal(plan.warnings.length, 1);
  assert.equal(plan.warnings[0].pool, 'channel');
  assert.equal(plan.warnings[0].available, 1);
  assert.equal(plan.warnings[0].requested, 2);

  // Reassigning sale from c-market to c-consign restores 2 to c-market and consumes 2 from c-consign
  const editPlan = computeEditSaleStockPlan(
    {
      channel_id: 'c-market',
      items: [
        {id: 'i1', sale_id: 's1', product_id: 'p1', product_name: 'Ambre', quantity: 2, unit_price: 22, unit_cost: 5},
      ],
    },
    'c-consign',
    [{product_id: 'p1', product_name: 'Ambre', quantity: 2, unit_price: 22}],
    cps
  );
  assert.equal(editPlan.channelDeltas.get(makeChannelProductKey('c-market', 'p1')), -2);
  assert.equal(editPlan.channelDeltas.get(makeChannelProductKey('c-consign', 'p1')), 2);
  assert.equal(editPlan.atelierDeltas.size, 0);
});

test('validateActiveSaleItems, getActiveChannelsWithProduct, category batch, and copy channel helpers', () => {
  const products: Product[] = [
    {...sampleProductA, id: 'p1', category: 'Boisées', is_active: true},
    {...sampleProductB, id: 'p2', category: 'Boisées', is_active: true},
    {...sampleProductA, id: 'p3', name: 'Archivée', category: 'Boisées', is_active: false},
  ];
  const cps: ChannelProduct[] = [
    {
      id: 'cp1',
      channel_id: 'c-market',
      product_id: 'p1',
      is_listed: true,
      override_price: 25,
      allocated_stock: 5,
      last_restocked_at: null,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    },
    {
      id: 'cp2',
      channel_id: 'c-market',
      product_id: 'p3',
      is_listed: true,
      override_price: null,
      allocated_stock: 2,
      last_restocked_at: null,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    },
    {
      id: 'cp3',
      channel_id: 'c-consign',
      product_id: 'p1',
      is_listed: true,
      override_price: 24,
      allocated_stock: 3,
      last_restocked_at: null,
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    },
  ];

  const invalid = validateActiveSaleItems(
    [
      {product_id: 'p1', product_name: 'Ambre', unit_price: 22},
      {product_id: 'p3', product_name: 'Archivée', unit_price: 18},
      {product_id: null, product_name: 'Remise', unit_price: -2},
    ],
    products
  );
  assert.equal(invalid.length, 1);
  assert.equal(invalid[0].productId, 'p3');

  const activeChannels = getActiveChannelsWithProduct('p1', cps, sampleChannels);
  assert.equal(activeChannels.length, 2);

  const batch = buildCategoryAssignBatch(products, cps, 'c-market');
  assert.deepEqual(
    batch.map((p) => p.id),
    ['p2']
  );

  // Add p2 to c-market to test copy skips existing p1 and inactive p3
  const copyPlan = buildCopyChannelProductsPlan(
    'c-market',
    'c-consign',
    [
      ...cps,
      {
        id: 'cp4',
        channel_id: 'c-market',
        product_id: 'p2',
        is_listed: true,
        override_price: 18,
        allocated_stock: 4,
        last_restocked_at: null,
        created_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-01T00:00:00.000Z',
      },
    ],
    products,
    {copyPrices: true, copyStock: true}
  );
  assert.equal(copyPlan.items.length, 1);
  assert.equal(copyPlan.items[0].product_id, 'p2');
  assert.equal(copyPlan.items[0].override_price, 18);
  assert.equal(copyPlan.items[0].allocated_stock, 4);
  assert.equal(copyPlan.skippedExisting, 1);
  assert.equal(copyPlan.skippedInactive, 1);
});

test('mergeProductCategories, findCategoryMatch, and countProductsByCategory deduplicate and count accurately', () => {
  const products = [
    {category: 'Boisées', is_active: true},
    {category: 'boisees', is_active: false},
    {category: 'Saisonnières', is_active: true},
    {category: '', is_active: true},
  ];

  const merged = mergeProductCategories(['Boisées', 'Coffrets'], products);
  assert.deepEqual(merged, ['Boisées', 'Classiques', 'Coffrets', 'Saisonnières']);
  assert.equal(findCategoryMatch(merged, 'boisees'), 'Boisées');
  assert.equal(findCategoryMatch(merged, 'inexistante'), null);

  const counts = countProductsByCategory([
    {category: 'Boisées', is_active: true},
    {category: 'Boisées', is_active: false},
    {category: '', is_active: true},
  ]);
  assert.deepEqual(counts.get('Boisées'), {total: 2, active: 1});
  assert.deepEqual(counts.get('Classiques'), {total: 1, active: 1});
});




