import {useState} from 'react';
import {RefreshCw, WifiOff, X} from 'lucide-react';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {ConfirmDialog} from '../common/ConfirmDialog';

interface OfflineBannerProps {
  pendingCount?: number;
  isSyncingQueue?: boolean;
  queueError?: string | null;
  onSyncQueue?: () => void;
  onClearQueue?: () => void;
}

export function OfflineBanner({
  pendingCount = 0,
  isSyncingQueue = false,
  queueError = null,
  onSyncQueue,
  onClearQueue,
}: OfflineBannerProps) {
  const isOnline = useOnlineStatus();
  const [confirmOpen, setConfirmOpen] = useState(false);

  if (isOnline && pendingCount === 0) return null;

  const isDialogVisible = confirmOpen && pendingCount > 0;

  return (
    <>
      <div
        role="status"
        className="fixed bottom-20 lg:bottom-5 left-4 right-4 lg:left-auto lg:right-6 z-50 flex items-center justify-between gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/15 dark:bg-[#1f1a10] backdrop-blur-md pl-4 pr-2.5 py-2.5 text-xs font-medium text-amber-900 dark:text-amber-200 max-w-md"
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
            <p className="leading-snug">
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

        <div className="flex items-center gap-1.5 shrink-0">
          {isOnline && pendingCount > 0 && onSyncQueue && (
            <button
              type="button"
              onClick={onSyncQueue}
              disabled={isSyncingQueue}
              className="shrink-0 px-2.5 py-1.5 rounded-lg bg-amber-500 text-stone-950 font-semibold hover:bg-amber-400 disabled:opacity-60 cursor-pointer"
            >
              Synchroniser
            </button>
          )}

          {pendingCount > 0 && onClearQueue && (
            <button
              type="button"
              onClick={() => setConfirmOpen(true)}
              aria-label="Annuler les ventes en attente de synchronisation"
              title="Arrêter et vider la file d'attente"
              className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg text-amber-800/80 hover:text-amber-950 hover:bg-amber-500/20 dark:text-amber-300/80 dark:hover:text-amber-100 dark:hover:bg-amber-400/15 transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={isDialogVisible}
        title="Annuler les ventes en attente ?"
        description={
          pendingCount > 1
            ? `Les ${pendingCount} ventes en attente de synchronisation seront retirées de la file locale${
                isSyncingQueue ? ' et la synchronisation en cours sera arrêtée' : ''
              }. Les ventes déjà enregistrées dans Supabase seront conservées.`
            : `La vente en attente de synchronisation sera retirée de la file locale${
                isSyncingQueue ? ' et la synchronisation en cours sera arrêtée' : ''
              }. Les ventes déjà enregistrées dans Supabase seront conservées.`
        }
        confirmLabel="Tout annuler"
        cancelLabel="Garder"
        destructive
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          setConfirmOpen(false);
          onClearQueue?.();
        }}
      />
    </>
  );
}
