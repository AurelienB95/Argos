import {useCallback, useEffect, useRef, useState} from 'react';
import type {
  ArgosSettings,
  Channel,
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
import {findChannelForDate} from '../utils/analytics';

export interface BulkAddMissingOptions {
  mode: 'auto' | 'single';
  channelId: string | null;
}

interface UseSumUpSyncOptions {
  settings: ArgosSettings;
  sales: Sale[];
  channels: Channel[];
  activeChannelId: string | null;
  onAddSale: (payload: NewSalePayload) => Promise<Sale>;
  onDeleteSale: (id: string) => Promise<void>;
  onUpdateSalePaymentMethod: (id: string, method: PaymentMethod) => Promise<void>;
  onLinkSaleSumUpId: (id: string, sumupTransactionId: string) => Promise<void>;
}

export function useSumUpSync({
  settings,
  sales,
  channels,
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
  const channelsRef = useRef(channels);
  channelsRef.current = channels;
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

          // Auto-attribute missing SumUp transactions to dated markets/channels immediately
          let autoAttributedCount = 0;
          const enrichedDiscrepancies = result.discrepancies.map((item) => {
            if (item.type !== 'missing_in_argos') return item;
            const matched = findChannelForDate(item.created_at, channelsRef.current);
            if (!matched) return item;
            autoAttributedCount += 1;
            return {
              ...item,
              channel_id: matched.id,
              event_name: matched.name,
            };
          });

          persistDiscrepancies(enrichedDiscrepancies);
          if (enrichedDiscrepancies.length > 0) {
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

          const autoNote =
            autoAttributedCount > 0
              ? ` ${autoAttributedCount} rattachée${autoAttributedCount > 1 ? 's' : ''} automatiquement par date.`
              : '';

          setStatus({
            syncing: false,
            lastSyncedAt: new Date().toISOString(),
            lastMessage: `${result.message}${linkedNote}${autoNote}${linkWarn}`,
            lastKind:
              enrichedDiscrepancies.length > 0 || result.hasMore || linkErrorCount > 0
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

  const buildMissingSalePayload = useCallback(
    (discrepancy: SumUpDiscrepancy, overrideChannelId?: string | null): NewSalePayload => {
      const chosenChannelId =
        overrideChannelId !== undefined
          ? overrideChannelId
          : discrepancy.channel_id ?? activeChannelId ?? null;
      const chosenChannel = chosenChannelId
        ? channels.find((c) => c.id === chosenChannelId) ?? null
        : null;

      return {
        payment_method: 'CB',
        channel_id: chosenChannelId,
        event_name:
          chosenChannel?.name ||
          (overrideChannelId === null
            ? 'Import SumUp'
            : discrepancy.event_name || 'Import SumUp'),
        sumup_transaction_id: discrepancy.sumup_transaction_id ?? null,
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
      };
    },
    [activeChannelId, channels]
  );

  const resolveAddMissing = useCallback(
    async (discrepancy: SumUpDiscrepancy, overrideChannelId?: string | null) => {
      if (discrepancy.type !== 'missing_in_argos' || !discrepancy.sumup_transaction_id) return;
      await onAddSale(buildMissingSalePayload(discrepancy, overrideChannelId));
      removeDiscrepancy(discrepancy.id);
    },
    [buildMissingSalePayload, onAddSale, removeDiscrepancy]
  );

  const resolveAddAllMissing = useCallback(
    async (
      options: BulkAddMissingOptions,
      onProgress?: (current: number, total: number) => void
    ): Promise<{added: number; failed: number; lastError: string | null}> => {
      const missingItems = discrepancies.filter(
        (d) => d.type === 'missing_in_argos' && Boolean(d.sumup_transaction_id)
      );
      if (missingItems.length === 0) {
        return {added: 0, failed: 0, lastError: null};
      }

      let added = 0;
      let failed = 0;
      let lastError: string | null = null;

      for (let i = 0; i < missingItems.length; i += 1) {
        const item = missingItems[i];
        onProgress?.(i + 1, missingItems.length);
        const targetChannelId =
          options.mode === 'auto'
            ? findChannelForDate(item.created_at, channels)?.id ?? options.channelId
            : options.channelId;

        try {
          await onAddSale(buildMissingSalePayload(item, targetChannelId));
          removeDiscrepancy(item.id);
          added += 1;
        } catch (err) {
          failed += 1;
          lastError =
            err instanceof Error ? err.message : 'Erreur lors de l’ajout de la vente SumUp.';
        }
      }

      return {added, failed, lastError};
    },
    [buildMissingSalePayload, channels, discrepancies, onAddSale, removeDiscrepancy]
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
    resolveAddAllMissing,
    resolveIgnoreMissing,
    resolveDeleteExtra,
    resolveSwitchToCash,
    resolveKeepExtra,
  };
}
