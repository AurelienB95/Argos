import type {
  ArgosSettings,
  Sale,
  SumUpDateRange,
  SumUpLinkRaw,
  SumUpReconciliationResult,
  SumUpTransactionRaw,
} from '../types';
import {isValidSupabaseUrl, reconcileSumUpTransactions} from '../utils/analytics';

const SUMUP_ORIGIN = 'https://api.sumup.com';
const DEFAULT_LIMIT = 100;
const DEFAULT_MAX_PAGES = 5;

export interface ReconcileSumUpOptions {
  settings: ArgosSettings;
  existingSales: Sale[];
  ignoredIds?: Set<string>;
  dateRange?: SumUpDateRange;
}

interface RawHistoryEnvelope {
  ok?: boolean;
  error?: string;
  items?: unknown[];
  links?: SumUpLinkRaw[];
  pagesFetched?: number;
  hasMore?: boolean;
}

function buildErrorResult(
  message: string,
  options: {corsBlocked?: boolean; usedProxy?: boolean} = {}
): SumUpReconciliationResult {
  return {
    ok: false,
    error: message,
    fetched: 0,
    pagesFetched: 0,
    hasMore: false,
    matchedExact: 0,
    matchedFuzzy: 0,
    fuzzyMatches: [],
    ignored: 0,
    discrepancies: [],
    corsBlocked: Boolean(options.corsBlocked),
    usedProxy: Boolean(options.usedProxy),
    message,
  };
}

function resolveNextSumUpUrl(currentUrl: string, nextHref: string): string | null {
  const trimmed = nextHref.trim();
  if (!trimmed) return null;

  try {
    let resolved: URL;
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      resolved = new URL(trimmed);
    } else if (trimmed.startsWith('/')) {
      resolved = new URL(trimmed, SUMUP_ORIGIN);
    } else if (trimmed.startsWith('?')) {
      const base = new URL(currentUrl);
      resolved = new URL(`${base.origin}${base.pathname}${trimmed}`);
    } else {
      const base = new URL(currentUrl);
      resolved = new URL(`${base.origin}${base.pathname}?${trimmed}`);
    }
    if (resolved.origin !== SUMUP_ORIGIN) return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

function extractItemsAndNext(payload: unknown): {
  items: SumUpTransactionRaw[];
  nextHref: string | null;
} {
  if (Array.isArray(payload)) {
    return {items: payload as SumUpTransactionRaw[], nextHref: null};
  }
  if (typeof payload !== 'object' || payload === null) {
    return {items: [], nextHref: null};
  }
  const envelope = payload as RawHistoryEnvelope;
  const items = Array.isArray(envelope.items) ? (envelope.items as SumUpTransactionRaw[]) : [];
  const nextLink = Array.isArray(envelope.links)
    ? envelope.links.find((link) => link?.rel === 'next' && typeof link?.href === 'string')
    : undefined;
  return {items, nextHref: nextLink?.href?.trim() || null};
}

function buildSumUpQueryParams(settings: ArgosSettings, dateRange?: SumUpDateRange): URLSearchParams {
  const limit = Math.max(1, Math.min(100, dateRange?.limit ?? DEFAULT_LIMIT));
  const params = new URLSearchParams({
    limit: String(limit),
    order: 'descending',
  });
  const merchantCode = settings.sumupMerchantCode.trim();
  if (merchantCode) {
    params.set('merchant_code', merchantCode);
  }
  if (dateRange?.oldestTime) {
    params.set('oldest_time', new Date(dateRange.oldestTime).toISOString());
  }
  if (dateRange?.newestTime) {
    params.set('newest_time', new Date(dateRange.newestTime).toISOString());
  }
  return params;
}

async function fetchViaProxy(
  proxyUrl: string,
  settings: ArgosSettings,
  dateRange?: SumUpDateRange
): Promise<
  | {ok: true; items: SumUpTransactionRaw[]; pagesFetched: number; hasMore: boolean}
  | {ok: false; result: SumUpReconciliationResult}
> {
  if (!isValidSupabaseUrl(proxyUrl)) {
    return {
      ok: false,
      result: buildErrorResult('L’URL du proxy SumUp est invalide (https://... attendu).', {
        usedProxy: true,
      }),
    };
  }

  const maxPages = Math.max(1, Math.min(20, dateRange?.maxPages ?? DEFAULT_MAX_PAGES));
  const params = buildSumUpQueryParams(settings, dateRange);
  params.set('max_pages', String(maxPages));

  const targetUrl = `${proxyUrl.replace(/\/+$/, '')}?${params.toString()}`;
  const headers: Record<string, string> = {Accept: 'application/json'};

  // Supabase Edge Functions expect apikey / Bearer anon key when JWT verification is active
  const sbKey = settings.supabaseKey.trim();
  if (sbKey && (proxyUrl.includes('.supabase.co') || proxyUrl.includes('/functions/v1/'))) {
    headers.apikey = sbKey;
    headers.Authorization = `Bearer ${sbKey}`;
  }

  let response: Response;
  try {
    response = await fetch(targetUrl, {method: 'GET', headers});
  } catch {
    return {
      ok: false,
      result: buildErrorResult(
        'Impossible de joindre le proxy SumUp (CORS ou réseau indisponible). Vérifiez l’URL de la Supabase Edge Function.',
        {corsBlocked: true, usedProxy: true}
      ),
    };
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    return {
      ok: false,
      result: buildErrorResult(
        `Réponse invalide du proxy SumUp (HTTP ${response.status}).`,
        {usedProxy: true}
      ),
    };
  }

  if (!response.ok) {
    const errMsg =
      typeof payload === 'object' &&
      payload !== null &&
      typeof (payload as RawHistoryEnvelope).error === 'string'
        ? (payload as RawHistoryEnvelope).error!
        : `Erreur proxy SumUp (HTTP ${response.status}).`;
    return {ok: false, result: buildErrorResult(errMsg, {usedProxy: true})};
  }

  if (
    typeof payload === 'object' &&
    payload !== null &&
    (payload as RawHistoryEnvelope).ok === false
  ) {
    return {
      ok: false,
      result: buildErrorResult(
        (payload as RawHistoryEnvelope).error || 'Erreur retournée par le proxy SumUp.',
        {usedProxy: true}
      ),
    };
  }

  const envelope = (typeof payload === 'object' && payload !== null
    ? payload
    : {}) as RawHistoryEnvelope;
  const items = Array.isArray(payload)
    ? (payload as SumUpTransactionRaw[])
    : Array.isArray(envelope.items)
      ? (envelope.items as SumUpTransactionRaw[])
      : [];

  return {
    ok: true,
    items,
    pagesFetched:
      typeof envelope.pagesFetched === 'number' && envelope.pagesFetched > 0
        ? envelope.pagesFetched
        : 1,
    hasMore: Boolean(envelope.hasMore),
  };
}

async function fetchDirectPaginated(
  settings: ArgosSettings,
  dateRange?: SumUpDateRange
): Promise<
  | {ok: true; items: SumUpTransactionRaw[]; pagesFetched: number; hasMore: boolean}
  | {ok: false; result: SumUpReconciliationResult}
> {
  const token = settings.sumupApiKey.trim();
  const merchantCode = settings.sumupMerchantCode.trim();
  const maxPages = Math.max(1, Math.min(20, dateRange?.maxPages ?? DEFAULT_MAX_PAGES));

  const params = buildSumUpQueryParams(settings, dateRange);
  const endpointPath = merchantCode
    ? `/v2.1/merchants/${encodeURIComponent(merchantCode)}/transactions/history`
    : '/v0.1/me/transactions/history';

  let nextUrl: string | null = `${SUMUP_ORIGIN}${endpointPath}?${params.toString()}`;
  const allItems: SumUpTransactionRaw[] = [];
  const seenUrls = new Set<string>();
  let pagesFetched = 0;

  while (nextUrl && pagesFetched < maxPages) {
    if (seenUrls.has(nextUrl)) {
      nextUrl = null;
      break;
    }
    seenUrls.add(nextUrl);

    let response: Response;
    try {
      response = await fetch(nextUrl, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
    } catch {
      return {
        ok: false,
        result: buildErrorResult(
          'Appel bloqué par le navigateur (CORS) ou réseau indisponible. Sur GitHub Pages, configurez l’URL du proxy Supabase Edge Function dans Réglages.',
          {corsBlocked: true, usedProxy: false}
        ),
      };
    }

    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        result: buildErrorResult(
          `Clé SumUp refusée (HTTP ${response.status}). Vérifiez votre token personnel et les permissions transactions.`,
          {usedProxy: false}
        ),
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        result: buildErrorResult(
          `Erreur API SumUp (HTTP ${response.status}). Réessayez dans quelques instants.`,
          {usedProxy: false}
        ),
      };
    }

    let data: unknown;
    try {
      data = await response.json();
    } catch {
      return {
        ok: false,
        result: buildErrorResult('Réponse SumUp illisible (JSON invalide).', {usedProxy: false}),
      };
    }

    const {items, nextHref} = extractItemsAndNext(data);
    allItems.push(...items);
    pagesFetched += 1;
    nextUrl = nextHref ? resolveNextSumUpUrl(nextUrl, nextHref) : null;
  }

  return {
    ok: true,
    items: allItems,
    pagesFetched,
    hasMore: Boolean(nextUrl),
  };
}

export async function fetchAndReconcileSumUp({
  settings,
  existingSales,
  ignoredIds,
  dateRange,
}: ReconcileSumUpOptions): Promise<SumUpReconciliationResult> {
  const proxyUrl = settings.sumupProxyUrl.trim();
  const hasDirectKey = settings.sumupApiKey.trim().length > 0;
  const usingProxy = proxyUrl.length > 0;

  if (!usingProxy && !hasDirectKey) {
    return buildErrorResult(
      'Configurez l’URL du proxy SumUp (recommandé sur GitHub Pages) ou votre SumUp API Key dans Réglages.'
    );
  }

  const fetchedResult = usingProxy
    ? await fetchViaProxy(proxyUrl, settings, dateRange)
    : await fetchDirectPaginated(settings, dateRange);

  if (!fetchedResult.ok) {
    return fetchedResult.result;
  }

  const oldestTimeMs = dateRange?.oldestTime ? Date.parse(dateRange.oldestTime) : null;
  const newestTimeMs = dateRange?.newestTime ? Date.parse(dateRange.newestTime) : null;

  // All SumUp arrivals are treated as CB per merchant operating mode.
  const reconciled = reconcileSumUpTransactions(fetchedResult.items, existingSales, {
    toleranceMs: 5 * 60 * 1000,
    ignoredIds,
    oldestTimeMs: oldestTimeMs !== null && Number.isFinite(oldestTimeMs) ? oldestTimeMs : null,
    newestTimeMs: newestTimeMs !== null && Number.isFinite(newestTimeMs) ? newestTimeMs : null,
    hasMore: fetchedResult.hasMore,
  });

  const totalMatched = reconciled.matchedExact + reconciled.matchedFuzzy;
  const diffCount = reconciled.discrepancies.length;
  const pageNote =
    fetchedResult.pagesFetched > 1 ? ` · ${fetchedResult.pagesFetched} pages` : '';
  const moreNote = fetchedResult.hasMore
    ? ' (plus de transactions disponibles : affinez la plage de dates)'
    : '';

  const message =
    diffCount > 0
      ? `${diffCount} écart${diffCount > 1 ? 's' : ''} SumUp détecté${diffCount > 1 ? 's' : ''} (${totalMatched} vente${totalMatched > 1 ? 's' : ''} rapprochée${totalMatched > 1 ? 's' : ''}${pageNote})${moreNote}.`
      : `Tout est rapproché : ${totalMatched} vente${totalMatched > 1 ? 's' : ''} CB vérifiée${totalMatched > 1 ? 's' : ''}, aucun écart${pageNote}${moreNote}.`;

  return {
    ok: true,
    fetched: fetchedResult.items.length,
    pagesFetched: fetchedResult.pagesFetched,
    hasMore: fetchedResult.hasMore,
    matchedExact: reconciled.matchedExact,
    matchedFuzzy: reconciled.matchedFuzzy,
    fuzzyMatches: reconciled.fuzzyMatches,
    ignored: reconciled.ignored,
    discrepancies: reconciled.discrepancies,
    corsBlocked: false,
    usedProxy: usingProxy,
    message,
  };
}
