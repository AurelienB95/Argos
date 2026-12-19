import {useCallback, useEffect, useRef, useState} from 'react';
import type {
  ArgosSettings,
  NewSalePayload,
  PaymentMethod,
  Sale,
  SumUpDateRange,
  SumUpDiscrepancy,
  SumUpSyncStatus,
} from '../types';
import {
  loadIgnoredSumUpIds,
  loadSumUpAlertDismissed,
  loadSumUpDiscrepancies,
  saveIgnoredSumUpIds,
  saveSumUpAlertDismissed,
  saveSumUpDiscrepancies,
} from '../services/storage';
import {fetchAndReconcileSumUp} from '../services/sumup';

interface UseSumUpSyncOptions {
  settings: ArgosSettings;
  sales: Sale[];
  activeChannelId: string | null;
  onAddSale: (payload: NewSalePayload) => Promise<Sale>;
  onDeleteSale: (id: string) => Promise<void>;
  onUpdateSalePaymentMethod: (id: string, method: PaymentMethod) => Promise<void>;
  onLinkSaleSumUpId: (id: string, sumupTransactionId: string) => Promise<void>;
}

export function useSumUpSync({
  settings,
  sales,
  activeChannelId,
  onAddSale,
  onDeleteSale,
  onUpdateSalePaymentMethod,
  onLinkSaleSumUpId,
}: UseSumUpSyncOptions) {
  const [discrepancies, setDiscrepancies] = useState<SumUpDiscrepancy[]>(() =>
    loadSumUpDiscrepancies()
  );
  const [ignoredIds, setIgnoredIds] = useState<string[]>(() => loadIgnoredSumUpIds());
  const [bannerDismissed, setBannerDismissed] = useState<boolean>(() =>
    loadSumUpAlertDismissed()
  );
  const [isReviewOpen, setIsReviewOpen] = useState(false);
  const [status, setStatus] = useState<SumUpSyncStatus>({
    syncing: false,
    lastSyncedAt: null,
    lastMessage: null,
    lastKind: null,
    hasMore: false,
    pagesFetched: 0,
  });

  const syncingRef = useRef(false);
  const salesRef = useRef(sales);
  salesRef.current = sales;
  const ignoredRef = useRef(ignoredIds);
  ignoredRef.current = ignoredIds;

  const persistDiscrepancies = useCallback((next: SumUpDiscrepancy[]) => {
    setDiscrepancies(next);
    saveSumUpDiscrepancies(next);
  }, []);

  // Auto-prune stale discrepancies if sales were modified or deleted outside the modal
  useEffect(() => {
    setDiscrepancies((prev) => {
      if (prev.length === 0) return prev;
      const salesById = new Map(sales.map((s) => [s.id, s]));
      const next = prev.filter((item) => {
        if (item.type === 'extra_in_argos' && item.sale_id) {
          const sale = salesById.get(item.sale_id);
          if (!sale) return false;
          if (sale.payment_method !== 'CB') return false;
          return true;
        }
        if (item.type === 'missing_in_argos' && item.sumup_transaction_id) {
          const alreadyImported = sales.some(
            (s) => s.sumup_transaction_id?.trim() === item.sumup_transaction_id
          );
          if (alreadyImported) return false;
        }
        return true;
      });
      if (next.length === prev.length) return prev;
      saveSumUpDiscrepancies(next);
      return next;
    });
  }, [sales]);

  const addIgnoredId = useCallback((id: string) => {
    setIgnoredIds((prev) => {
      if (prev.includes(id)) return prev;
      const next = [...prev, id];
      saveIgnoredSumUpIds(next);
      return next;
    });
  }, []);

  const removeDiscrepancy = useCallback((id: string) => {
    setDiscrepancies((prev) => {
      const next = prev.filter((item) => item.id !== id);
      saveSumUpDiscrepancies(next);
      return next;
    });
  }, []);

  // Non-blocking background SumUp sync
  const startSync = useCallback(
    (dateRange?: SumUpDateRange) => {
      if (syncingRef.current) return;
      syncingRef.current = true;
      setStatus((prev) => ({
        ...prev,
        syncing: true,
        lastMessage: null,
        lastKind: null,
      }));

      void (async () => {
        try {
          const result = await fetchAndReconcileSumUp({
            settings,
            existingSales: salesRef.current,
            ignoredIds: new Set(ignoredRef.current),
            dateRange,
          });

          if (!result.ok) {
            setStatus({
              syncing: false,
              lastSyncedAt: new Date().toISOString(),
              lastMessage: result.message,
              lastKind: result.corsBlocked ? 'warning' : 'error',
              hasMore: false,
              pagesFetched: 0,
            });
            return;
          }

          // Persist fuzzy-matched sumup_transaction_id back to Supabase / local store
          let linkedCount = 0;
          let linkErrorCount = 0;
          for (const pair of result.fuzzyMatches) {
            try {
              await onLinkSaleSumUpId(pair.sale_id, pair.sumup_transaction_id);
              linkedCount += 1;
            } catch {
              linkErrorCount += 1;
            }
          }

          persistDiscrepancies(result.discrepancies);
          if (result.discrepancies.length > 0) {
            setBannerDismissed(false);
            saveSumUpAlertDismissed(false);
          }

          const linkedNote =
            linkedCount > 0
              ? ` ${linkedCount} vente${linkedCount > 1 ? 's' : ''} liée${linkedCount > 1 ? 's' : ''} automatiquement.`
              : '';
          const linkWarn =
            linkErrorCount > 0
              ? ` (${linkErrorCount} liaison${linkErrorCount > 1 ? 's' : ''} non enregistrée${linkErrorCount > 1 ? 's' : ''})`
              : '';

          setStatus({
            syncing: false,
            lastSyncedAt: new Date().toISOString(),
            lastMessage: `${result.message}${linkedNote}${linkWarn}`,
            lastKind:
              result.discrepancies.length > 0 || result.hasMore || linkErrorCount > 0
                ? 'warning'
                : 'success',
            hasMore: result.hasMore,
            pagesFetched: result.pagesFetched,
          });
        } catch (err) {
          setStatus({
            syncing: false,
            lastSyncedAt: new Date().toISOString(),
            lastMessage:
              err instanceof Error ? err.message : 'Erreur lors de la synchronisation SumUp.',
            lastKind: 'error',
            hasMore: false,
            pagesFetched: 0,
          });
        } finally {
          syncingRef.current = false;
        }
      })();
    },
    [onLinkSaleSumUpId, persistDiscrepancies, settings]
  );

  const dismissBanner = useCallback(() => {
    setBannerDismissed(true);
    saveSumUpAlertDismissed(true);
  }, []);

  const clearNotice = useCallback(() => {
    setStatus((prev) => ({...prev, lastMessage: null, lastKind: null}));
  }, []);

  const openReview = useCallback(() => {
    setIsReviewOpen(true);
  }, []);

  const closeReview = useCallback(() => {
    setIsReviewOpen(false);
  }, []);

  const resolveAddMissing = useCallback(
    async (discrepancy: SumUpDiscrepancy, overrideChannelId?: string | null) => {
      if (discrepancy.type !== 'missing_in_argos' || !discrepancy.sumup_transaction_id) return;
      const chosenChannelId =
        overrideChannelId !== undefined
          ? overrideChannelId
          : discrepancy.channel_id ?? activeChannelId ?? null;

      await onAddSale({
        payment_method: 'CB',
        channel_id: chosenChannelId,
        event_name: discrepancy.event_name || 'Import SumUp',
        sumup_transaction_id: discrepancy.sumup_transaction_id,
        created_at: discrepancy.created_at,
        items: [
          {
            product_id: null,
            product_name: discrepancy.label || 'Paiement SumUp',
            quantity: 1,
            unit_price: discrepancy.amount,
            unit_cost: 0,
          },
        ],
      });
      removeDiscrepancy(discrepancy.id);
    },
    [activeChannelId, onAddSale, removeDiscrepancy]
  );

  const resolveIgnoreMissing = useCallback(
    (discrepancy: SumUpDiscrepancy) => {
      addIgnoredId(discrepancy.id);
      removeDiscrepancy(discrepancy.id);
    },
    [addIgnoredId, removeDiscrepancy]
  );

  const resolveDeleteExtra = useCallback(
    async (discrepancy: SumUpDiscrepancy) => {
      if (discrepancy.type !== 'extra_in_argos' || !discrepancy.sale_id) return;
      await onDeleteSale(discrepancy.sale_id);
      removeDiscrepancy(discrepancy.id);
    },
    [onDeleteSale, removeDiscrepancy]
  );

  const resolveSwitchToCash = useCallback(
    async (discrepancy: SumUpDiscrepancy) => {
      if (discrepancy.type !== 'extra_in_argos' || !discrepancy.sale_id) return;
      await onUpdateSalePaymentMethod(discrepancy.sale_id, 'Espèces');
      removeDiscrepancy(discrepancy.id);
    },
    [onUpdateSalePaymentMethod, removeDiscrepancy]
  );

  const resolveKeepExtra = useCallback(
    (discrepancy: SumUpDiscrepancy) => {
      addIgnoredId(discrepancy.id);
      removeDiscrepancy(discrepancy.id);
    },
    [addIgnoredId, removeDiscrepancy]
  );

  return {
    discrepancies,
    bannerDismissed,
    isReviewOpen,
    status,
    startSync,
    dismissBanner,
    clearNotice,
    openReview,
    closeReview,
    resolveAddMissing,
    resolveIgnoreMissing,
    resolveDeleteExtra,
    resolveSwitchToCash,
    resolveKeepExtra,
  };
}
