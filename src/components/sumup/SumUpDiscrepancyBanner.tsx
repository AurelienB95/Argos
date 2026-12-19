import {AlertTriangle, ArrowRight, RefreshCw, X} from 'lucide-react';
import type {SumUpSyncStatus} from '../../types';

interface SumUpDiscrepancyBannerProps {
  discrepancyCount: number;
  bannerDismissed: boolean;
  status: SumUpSyncStatus;
  onOpenReview: () => void;
  onDismiss: () => void;
}

export function SumUpDiscrepancyBanner({
  discrepancyCount,
  bannerDismissed,
  status,
  onOpenReview,
  onDismiss,
}: SumUpDiscrepancyBannerProps) {
  const showDiscrepancies = discrepancyCount > 0 && !bannerDismissed;
  if (!status.syncing && !showDiscrepancies) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="mb-6 rounded-2xl border border-amber-500/35 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-amber-950 dark:text-amber-100"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        {status.syncing ? (
          <RefreshCw
            className="h-4 w-4 text-amber-700 dark:text-amber-400 animate-spin shrink-0"
            aria-hidden="true"
          />
        ) : (
          <AlertTriangle
            className="h-4 w-4 text-amber-700 dark:text-amber-400 shrink-0"
            aria-hidden="true"
          />
        )}

        <span className="font-medium leading-snug">
          {status.syncing
            ? 'Synchronisation SumUp en arrière-plan…'
            : `${discrepancyCount} écart${discrepancyCount > 1 ? 's' : ''} SumUp à vérifier`}
        </span>
      </div>

      {showDiscrepancies && !status.syncing && (
        <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
          <button
            type="button"
            onClick={onOpenReview}
            className="min-h-[38px] px-3.5 inline-flex items-center gap-1.5 rounded-xl bg-amber-500 text-stone-950 text-xs font-semibold hover:bg-amber-400 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>Vérifier</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onDismiss}
            aria-label="Fermer la notification des écarts SumUp"
            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl text-amber-900/70 dark:text-amber-200/70 hover:bg-amber-500/15 cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
