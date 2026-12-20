import {RefreshCw, WifiOff} from 'lucide-react';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';

interface OfflineBannerProps {
  pendingCount?: number;
  isSyncingQueue?: boolean;
  queueError?: string | null;
  onSyncQueue?: () => void;
}

export function OfflineBanner({
  pendingCount = 0,
  isSyncingQueue = false,
  queueError = null,
  onSyncQueue,
}: OfflineBannerProps) {
  const isOnline = useOnlineStatus();

  if (isOnline && pendingCount === 0) return null;

  return (
    <div
      role="status"
      className="fixed bottom-20 lg:bottom-5 left-4 right-4 lg:left-auto lg:right-6 z-50 flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/15 dark:bg-[#1f1a10] backdrop-blur-md px-4 py-2.5 text-xs font-medium text-amber-900 dark:text-amber-200 max-w-md"
    >
      <div className="flex items-start gap-2.5 min-w-0">
        {!isOnline ? (
          <WifiOff className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
        ) : (
          <RefreshCw
            className={`h-4 w-4 shrink-0 mt-0.5 ${isSyncingQueue ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
        )}
        <div className="min-w-0 space-y-0.5">
          <p className="truncate">
            {!isOnline
              ? pendingCount > 0
                ? `Hors-ligne · ${pendingCount} vente${pendingCount > 1 ? 's' : ''} en file locale`
                : 'Mode hors-ligne — vos ventes seront mises en file locale.'
              : isSyncingQueue
                ? `Synchronisation de ${pendingCount} vente${pendingCount > 1 ? 's' : ''}…`
                : `${pendingCount} vente${pendingCount > 1 ? 's' : ''} en attente de synchronisation`}
          </p>
          {queueError && isOnline && !isSyncingQueue && (
            <p className="text-[11px] font-normal text-red-700 dark:text-red-300 leading-snug break-words">
              {queueError}
            </p>
          )}
        </div>
      </div>

      {isOnline && pendingCount > 0 && onSyncQueue && (
        <button
          type="button"
          onClick={onSyncQueue}
          disabled={isSyncingQueue}
          className="shrink-0 px-2.5 py-1 rounded-lg bg-amber-500 text-stone-950 font-semibold hover:bg-amber-400 disabled:opacity-60 cursor-pointer"
        >
          Synchroniser
        </button>
      )}
    </div>
  );
}
