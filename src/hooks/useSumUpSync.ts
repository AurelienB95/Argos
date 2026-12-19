import {useCallback, useRef, useState} from 'react';
import type {
  ArgosSettings,
  NewSalePayload,
  PaymentMethod,
  Sale,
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
}

export function useSumUpSync({
  settings,
  sales,
  activeChannelId,
  onAddSale,
  onDeleteSale,
  onUpdateSalePaymentMethod,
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

  const addIgnoredId = useCallback((id: string) => {
    setIgnoredIds((prev) => {
      if (prev.includes(id)) return prev;
      const next = [...prev, id];
      saveIgnoredSumUpIds(next);
      return next;
    });
  }, []);

  const removeDiscrepancy = useCallback(
    (id: string) => {
      setDiscrepancies((prev) => {
        const next = prev.filter((item) => item.id !== id);
        saveSumUpDiscrepancies(next);
        return next;
      });
    },
    []
  );

  // Non-blocking background SumUp sync
  const startSync = useCallback(() => {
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
        });

        if (result.corsBlocked) {
          setStatus({
            syncing: false,
            lastSyncedAt: new Date().toISOString(),
            lastMessage: result.message,
            lastKind: 'warning',
          });
          return;
        }

        if (
          result.fetched === 0 &&
          (result.message.includes('refusée') ||
            result.message.includes('Erreur') ||
            result.message.includes('Configurez') ||
            result.message.includes('illisible'))
        ) {
          setStatus({
            syncing: false,
            lastSyncedAt: new Date().toISOString(),
            lastMessage: result.message,
            lastKind: 'error',
          });
          return;
        }

        persistDiscrepancies(result.discrepancies);
        if (result.discrepancies.length > 0) {
          setBannerDismissed(false);
          saveSumUpAlertDismissed(false);
        }

        setStatus({
          syncing: false,
          lastSyncedAt: new Date().toISOString(),
          lastMessage: result.message,
          lastKind: result.discrepancies.length > 0 ? 'warning' : 'success',
        });
      } catch (err) {
        setStatus({
          syncing: false,
          lastSyncedAt: new Date().toISOString(),
          lastMessage:
            err instanceof Error ? err.message : 'Erreur lors de la synchronisation SumUp.',
          lastKind: 'error',
        });
      } finally {
        syncingRef.current = false;
      }
    })();
  }, [persistDiscrepancies, settings]);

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
    async (discrepancy: SumUpDiscrepancy) => {
      if (discrepancy.type !== 'missing_in_argos' || !discrepancy.sumup_transaction_id) return;
      await onAddSale({
        payment_method: 'CB',
        channel_id: discrepancy.channel_id ?? activeChannelId ?? null,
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
