import type {
  ArgosSettings,
  NewSalePayload,
  Sale,
  SumUpReconciliationResult,
  SumUpSyncResult,
  SumUpTransactionRaw,
} from '../types';
import {filterNewSumUpTransactions, reconcileSumUpTransactions} from '../utils/analytics';

const SUMUP_HISTORY_ENDPOINT = 'https://api.sumup.com/v0.1/me/transactions/history';

export interface SyncSumUpOptions {
  settings: ArgosSettings;
  existingSales: Sale[];
  onImportSale: (payload: NewSalePayload) => Promise<void>;
}

export async function syncSumUpTransactions({
  settings,
  existingSales,
  onImportSale,
}: SyncSumUpOptions): Promise<SumUpSyncResult> {
  const token = settings.sumupApiKey.trim();
  if (!token) {
    return {
      fetched: 0,
      imported: 0,
      duplicates: 0,
      ignored: 0,
      corsBlocked: false,
      message: 'Configurez votre SumUp API Key dans Réglages avant de lancer la synchronisation.',
    };
  }

  const params = new URLSearchParams({limit: '50', order: 'descending'});
  if (settings.sumupMerchantCode.trim()) {
    params.set('merchant_code', settings.sumupMerchantCode.trim());
  }

  const url = `${SUMUP_HISTORY_ENDPOINT}?${params.toString()}`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    });
  } catch {
    return {
      fetched: 0,
      imported: 0,
      duplicates: 0,
      ignored: 0,
      corsBlocked: true,
      message:
        'Appel bloqué par le navigateur (CORS) ou réseau indisponible. L’API SumUp bloque généralement les requêtes directes depuis un site statique (GitHub Pages). Passez par un petit proxy serveur (Cloudflare Worker ou Edge Function Supabase).',
    };
  }

  if (response.status === 401 || response.status === 403) {
    return {
      fetched: 0,
      imported: 0,
      duplicates: 0,
      ignored: 0,
      corsBlocked: false,
      message: `Clé SumUp refusée (HTTP ${response.status}). Vérifiez votre token personnel et les permissions transactions.`,
    };
  }

  if (!response.ok) {
    return {
      fetched: 0,
      imported: 0,
      duplicates: 0,
      ignored: 0,
      corsBlocked: false,
      message: `Erreur API SumUp (HTTP ${response.status}). Réessayez dans quelques instants.`,
    };
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    return {
      fetched: 0,
      imported: 0,
      duplicates: 0,
      ignored: 0,
      corsBlocked: false,
      message: 'Réponse SumUp illisible (JSON invalide).',
    };
  }

  const items: SumUpTransactionRaw[] = Array.isArray(data)
    ? (data as SumUpTransactionRaw[])
    : typeof data === 'object' && data !== null && Array.isArray((data as {items?: unknown}).items)
      ? ((data as {items: SumUpTransactionRaw[]}).items)
      : [];

  const existingIds = new Set<string>(
    existingSales
      .map((sale) => sale.sumup_transaction_id?.trim())
      .filter((id): id is string => Boolean(id))
  );

  const parsed = filterNewSumUpTransactions(items, existingIds);

  let imported = 0;
  for (const tx of parsed.toImport) {
    await onImportSale({
      payment_method: 'CB',
      event_name: 'Import SumUp',
      sumup_transaction_id: tx.sumup_transaction_id,
      created_at: tx.created_at,
      items: [
        {
          product_id: null,
          product_name: tx.label,
          quantity: 1,
          unit_price: tx.amount,
          unit_cost: 0,
        },
      ],
    });
    imported += 1;
  }

  const summary =
    imported > 0
      ? `${imported} vente${imported > 1 ? 's' : ''} SumUp importée${imported > 1 ? 's' : ''} (${parsed.duplicates} doublon${parsed.duplicates > 1 ? 's' : ''} ignoré${parsed.duplicates > 1 ? 's' : ''}).`
      : `Aucune nouvelle transaction SumUp (${parsed.duplicates} doublon${parsed.duplicates > 1 ? 's' : ''} déjà présent${parsed.duplicates > 1 ? 's' : ''}).`;

  return {
    fetched: items.length,
    imported,
    duplicates: parsed.duplicates,
    ignored: parsed.ignored,
    corsBlocked: false,
    message: summary,
  };
}

export interface ReconcileSumUpOptions {
  settings: ArgosSettings;
  existingSales: Sale[];
  ignoredIds?: Set<string>;
}

export async function fetchAndReconcileSumUp({
  settings,
  existingSales,
  ignoredIds,
}: ReconcileSumUpOptions): Promise<SumUpReconciliationResult> {
  const token = settings.sumupApiKey.trim();
  if (!token) {
    return {
      fetched: 0,
      matchedExact: 0,
      matchedFuzzy: 0,
      ignored: 0,
      discrepancies: [],
      corsBlocked: false,
      message: 'Configurez votre SumUp API Key dans Réglages avant de lancer la synchronisation.',
    };
  }

  const params = new URLSearchParams({limit: '50', order: 'descending'});
  if (settings.sumupMerchantCode.trim()) {
    params.set('merchant_code', settings.sumupMerchantCode.trim());
  }

  const url = `${SUMUP_HISTORY_ENDPOINT}?${params.toString()}`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    });
  } catch {
    return {
      fetched: 0,
      matchedExact: 0,
      matchedFuzzy: 0,
      ignored: 0,
      discrepancies: [],
      corsBlocked: true,
      message:
        'Appel bloqué par le navigateur (CORS) ou réseau indisponible. L’API SumUp bloque généralement les requêtes directes depuis un site statique (GitHub Pages). Passez par un petit proxy serveur (Cloudflare Worker ou Edge Function Supabase).',
    };
  }

  if (response.status === 401 || response.status === 403) {
    return {
      fetched: 0,
      matchedExact: 0,
      matchedFuzzy: 0,
      ignored: 0,
      discrepancies: [],
      corsBlocked: false,
      message: `Clé SumUp refusée (HTTP ${response.status}). Vérifiez votre token personnel et les permissions transactions.`,
    };
  }

  if (!response.ok) {
    return {
      fetched: 0,
      matchedExact: 0,
      matchedFuzzy: 0,
      ignored: 0,
      discrepancies: [],
      corsBlocked: false,
      message: `Erreur API SumUp (HTTP ${response.status}). Réessayez dans quelques instants.`,
    };
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    return {
      fetched: 0,
      matchedExact: 0,
      matchedFuzzy: 0,
      ignored: 0,
      discrepancies: [],
      corsBlocked: false,
      message: 'Réponse SumUp illisible (JSON invalide).',
    };
  }

  const items: SumUpTransactionRaw[] = Array.isArray(data)
    ? (data as SumUpTransactionRaw[])
    : typeof data === 'object' && data !== null && Array.isArray((data as {items?: unknown}).items)
      ? ((data as {items: SumUpTransactionRaw[]}).items)
      : [];

  const reconciled = reconcileSumUpTransactions(items, existingSales, {
    toleranceMs: 5 * 60 * 1000,
    ignoredIds,
  });

  const totalMatched = reconciled.matchedExact + reconciled.matchedFuzzy;
  const diffCount = reconciled.discrepancies.length;
  const message =
    diffCount > 0
      ? `${diffCount} écart${diffCount > 1 ? 's' : ''} SumUp détecté${diffCount > 1 ? 's' : ''} (${totalMatched} vente${totalMatched > 1 ? 's' : ''} rapprochée${totalMatched > 1 ? 's' : ''}).`
      : `Tout est rapproché : ${totalMatched} vente${totalMatched > 1 ? 's' : ''} CB vérifiée${totalMatched > 1 ? 's' : ''}, aucun écart.`;

  return {
    fetched: items.length,
    matchedExact: reconciled.matchedExact,
    matchedFuzzy: reconciled.matchedFuzzy,
    ignored: reconciled.ignored,
    discrepancies: reconciled.discrepancies,
    corsBlocked: false,
    message,
  };
}
