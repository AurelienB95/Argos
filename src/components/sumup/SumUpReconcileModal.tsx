import {useEffect, useState} from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import type {Channel, SumUpDiscrepancy} from '../../types';
import type {BulkAddMissingOptions} from '../../hooks/useSumUpSync';
import {
  findChannelForDate,
  formatCurrency,
  formatDateTime,
  getChannelTypeLabel,
  groupDiscrepanciesByAutoChannel,
} from '../../utils/analytics';

interface SumUpReconcileModalProps {
  open: boolean;
  discrepancies: SumUpDiscrepancy[];
  channels: Channel[];
  activeChannelId: string | null;
  onClose: () => void;
  onAddMissing: (discrepancy: SumUpDiscrepancy, overrideChannelId?: string | null) => Promise<void>;
  onAddAllMissing: (
    options: BulkAddMissingOptions,
    onProgress?: (current: number, total: number) => void
  ) => Promise<{added: number; failed: number; lastError: string | null}>;
  onIgnoreMissing: (discrepancy: SumUpDiscrepancy) => void;
  onDeleteExtra: (discrepancy: SumUpDiscrepancy) => Promise<void>;
  onSwitchToCash: (discrepancy: SumUpDiscrepancy) => Promise<void>;
  onKeepExtra: (discrepancy: SumUpDiscrepancy) => void;
}

export function SumUpReconcileModal({
  open,
  discrepancies,
  channels,
  activeChannelId,
  onClose,
  onAddMissing,
  onAddAllMissing,
  onIgnoreMissing,
  onDeleteExtra,
  onSwitchToCash,
  onKeepExtra,
}: SumUpReconcileModalProps) {
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{current: number; total: number} | null>(null);
  const [bulkNotice, setBulkNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [selectedChannelId, setSelectedChannelId] = useState<string>(activeChannelId ?? '');
  const [fallbackChannelId, setFallbackChannelId] = useState<string>(activeChannelId ?? '');
  const [bulkMode, setBulkMode] = useState<'auto' | 'single'>('auto');

  useEffect(() => {
    if (open) {
      setActionError(null);
      setBulkNotice(null);
      setBulkProgress(null);
      setIndex(0);
      setSelectedChannelId(activeChannelId ?? '');
      setFallbackChannelId(activeChannelId ?? '');
      const hasAnyMatch = discrepancies.some(
        (d) =>
          d.type === 'missing_in_argos' &&
          Boolean(d.sumup_transaction_id) &&
          findChannelForDate(d.created_at, channels) !== null
      );
      setBulkMode(hasAnyMatch ? 'auto' : 'single');
    }
    // Only reset modal mode/index when opened or active channel changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChannelId, open]);

  // Keep index inside bounds as items are resolved one by one
  const safeIndex =
    discrepancies.length === 0 ? 0 : Math.min(index, discrepancies.length - 1);
  const current = discrepancies[safeIndex] ?? null;

  useEffect(() => {
    if (!current || current.type !== 'missing_in_argos') return;
    const autoMatch = findChannelForDate(current.created_at, channels);
    setSelectedChannelId(autoMatch?.id ?? current.channel_id ?? activeChannelId ?? '');
  }, [activeChannelId, channels, current]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onClose]);

  if (!open) return null;

  async function runAction(action: () => Promise<void> | void) {
    setBusy(true);
    setActionError(null);
    setBulkNotice(null);
    try {
      await action();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Impossible de traiter cet écart.'
      );
    } finally {
      setBusy(false);
    }
  }

  const missingDiscrepancies = discrepancies.filter(
    (d) => d.type === 'missing_in_argos' && Boolean(d.sumup_transaction_id)
  );
  const missingTotalAmount = missingDiscrepancies.reduce((sum, d) => sum + d.amount, 0);
  const currentAutoMatch =
    current?.type === 'missing_in_argos'
      ? findChannelForDate(current.created_at, channels)
      : null;
  const autoSummary = groupDiscrepanciesByAutoChannel(
    missingDiscrepancies,
    channels,
    fallbackChannelId || null
  );
  const effectiveBulkMode: 'auto' | 'single' =
    autoSummary.matchedCount > 0 ? bulkMode : 'single';
  const bulkTargetChannelId =
    current?.type === 'missing_in_argos'
      ? selectedChannelId || null
      : activeChannelId ?? null;
  const bulkTargetChannel = bulkTargetChannelId
    ? channels.find((c) => c.id === bulkTargetChannelId) ?? null
    : null;

  async function runAddAllMissing() {
    if (missingDiscrepancies.length === 0) return;
    setBusy(true);
    setActionError(null);
    setBulkNotice(null);
    setBulkProgress({current: 1, total: missingDiscrepancies.length});
    try {
      const options: BulkAddMissingOptions =
        effectiveBulkMode === 'auto'
          ? {mode: 'auto', channelId: fallbackChannelId || null}
          : {mode: 'single', channelId: bulkTargetChannelId};

      const result = await onAddAllMissing(options, (currentStep, total) => {
        setBulkProgress({current: currentStep, total});
      });
      if (result.failed > 0) {
        setActionError(
          `${result.added} ajoutée(s), ${result.failed} échec(s) : ${
            result.lastError ?? 'erreur inconnue'
          }`
        );
      } else if (result.added > 0) {
        setBulkNotice(
          `${result.added} vente${result.added > 1 ? 's' : ''} SumUp enregistrée${
            result.added > 1 ? 's' : ''
          }.`
        );
      }
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Impossible de valider les écarts SumUp.'
      );
    } finally {
      setBulkProgress(null);
      setBusy(false);
    }
  }

  const resolvedChannel = (() => {
    if (!current) return null;
    if (current.type === 'missing_in_argos') {
      return selectedChannelId
        ? channels.find((c) => c.id === selectedChannelId) ?? null
        : null;
    }
    if (current.channel_id) {
      return channels.find((c) => c.id === current.channel_id) ?? null;
    }
    return null;
  })();

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sumup-reconcile-title"
    >
      <div
        className="absolute inset-0 bg-stone-950/60 backdrop-blur-[2px]"
        onClick={() => {
          if (!busy) onClose();
        }}
        aria-hidden="true"
      />

      <div className="relative z-10 w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl border border-stone-200 dark:border-white/[0.1] bg-white dark:bg-[#14161b] p-5 sm:p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto pb-safe">
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2
              id="sumup-reconcile-title"
              className="text-lg font-semibold text-stone-900 dark:text-stone-50"
            >
              Arbitrage des écarts SumUp
            </h2>
            {discrepancies.length > 0 && (
              <p className="mt-1 text-xs font-mono tabular-nums text-stone-500 dark:text-stone-400">
                Écart {safeIndex + 1} sur {discrepancies.length}
              </p>
            )}
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Fermer l’arbitrage SumUp"
            className="min-h-[40px] min-w-[40px] -mt-1 -mr-1 inline-flex items-center justify-center rounded-xl text-stone-500 hover:text-stone-900 dark:hover:text-stone-100 hover:bg-stone-100 dark:hover:bg-white/[0.06] cursor-pointer shrink-0"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {actionError && (
          <div
            role="alert"
            className="rounded-xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-3.5 py-2.5 text-xs text-red-800 dark:text-red-200"
          >
            {actionError}
          </div>
        )}

        {bulkNotice && !actionError && (
          <div
            role="status"
            className="rounded-xl border border-emerald-300 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-200"
          >
            {bulkNotice}
          </div>
        )}

        {!current ? (
          <div className="py-8 text-center space-y-4">
            <div className="h-12 w-12 mx-auto rounded-2xl bg-amber-500/15 text-amber-700 dark:text-amber-400 flex items-center justify-center">
              <Check className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <p className="text-base font-semibold text-stone-900 dark:text-stone-100">
                Tous les écarts SumUp sont traités
              </p>
              <p className="mt-1 text-sm text-stone-500 dark:text-stone-400">
                Votre journal CB et votre historique SumUp sont alignés.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-6 rounded-xl bg-amber-500 text-stone-950 text-sm font-semibold hover:bg-amber-400 cursor-pointer"
            >
              Fermer
            </button>
          </div>
        ) : (
          <>
            {/* Discrepancy Details Card */}
            <div className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-stone-50 dark:bg-[#0d0e11] p-4 sm:p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="h-9 w-9 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
                    {current.type === 'missing_in_argos' ? (
                      <ArrowDownLeft className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 leading-snug">
                      {current.type === 'missing_in_argos'
                        ? 'Transaction SumUp absente d’Argos'
                        : 'Vente CB Argos absente de SumUp'}
                    </p>
                    <p className="text-xs text-stone-500 dark:text-stone-400">
                      {current.type === 'missing_in_argos'
                        ? 'Encaissement détecté côté SumUp'
                        : 'Aucun paiement SumUp correspondant (± 5 min)'}
                    </p>
                  </div>
                </div>

                <p className="font-mono tabular-nums text-xl font-semibold text-amber-700 dark:text-amber-400 shrink-0">
                  {formatCurrency(current.amount)}
                </p>
              </div>

              <dl className="pt-3 border-t border-stone-200/80 dark:border-white/[0.07] grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <dt className="text-stone-500 dark:text-stone-400">Date & heure</dt>
                  <dd className="mt-0.5 font-mono tabular-nums font-medium text-stone-900 dark:text-stone-100">
                    {formatDateTime(current.created_at)}
                  </dd>
                </div>

                <div>
                  <dt className="text-stone-500 dark:text-stone-400">
                    {current.type === 'missing_in_argos' ? 'Canal d’affectation' : 'Canal'}
                  </dt>
                  <dd className="mt-0.5 font-medium text-stone-900 dark:text-stone-100">
                    {resolvedChannel
                      ? `${resolvedChannel.name} (${getChannelTypeLabel(resolvedChannel.type)})`
                      : current.event_name || 'Direct'}
                  </dd>
                </div>

                {current.sumup_transaction_id && (
                  <div className="sm:col-span-2">
                    <dt className="text-stone-500 dark:text-stone-400">Code transaction SumUp</dt>
                    <dd className="mt-0.5 font-mono text-stone-900 dark:text-stone-100 break-all">
                      {current.sumup_transaction_id}
                    </dd>
                  </div>
                )}

                <div className="sm:col-span-2">
                  <dt className="text-stone-500 dark:text-stone-400">Libellé / articles</dt>
                  <dd className="mt-0.5 text-stone-800 dark:text-stone-200">
                    {current.itemsSummary || current.label}
                  </dd>
                </div>
              </dl>
            </div>

            {/* Action Buttons */}
            {current.type === 'missing_in_argos' ? (
              <div className="space-y-3">
                {channels.length > 0 && (
                  <div>
                    <label
                      htmlFor="sumup-missing-channel"
                      className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1"
                    >
                      Rattacher au canal
                      {currentAutoMatch && selectedChannelId === currentAutoMatch.id && (
                        <span className="ml-1.5 text-emerald-700 dark:text-emerald-400 font-normal">
                          · détecté par date
                        </span>
                      )}
                    </label>
                    <select
                      id="sumup-missing-channel"
                      value={selectedChannelId}
                      onChange={(e) => setSelectedChannelId(e.target.value)}
                      className="w-full min-h-[42px] px-3 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] text-sm text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500/50 cursor-pointer"
                    >
                      <option value="">Direct (aucun canal)</option>
                      {channels.map((channel) => (
                        <option key={channel.id} value={channel.id}>
                          {channel.name} ({getChannelTypeLabel(channel.type)})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <p className="text-[11px] text-stone-500 dark:text-stone-400">
                  Importée en CB avec un coût matière initial de 0 € (SumUp ne fournit que le
                  montant encaissé).
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(() =>
                        onAddMissing(current, selectedChannelId ? selectedChannelId : null)
                      )
                    }
                    className="min-h-[46px] px-4 inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 text-stone-950 text-sm font-semibold hover:bg-amber-400 disabled:opacity-60 cursor-pointer"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>{busy ? 'Ajout…' : 'Ajouter la vente CB'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runAction(() => onIgnoreMissing(current))}
                    className="min-h-[46px] px-4 inline-flex items-center justify-center rounded-xl border border-stone-300 dark:border-white/15 bg-white dark:bg-transparent text-sm font-medium text-stone-800 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/[0.06] disabled:opacity-60 cursor-pointer"
                  >
                    Ignorer
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction(() => onSwitchToCash(current))}
                  className="w-full min-h-[46px] px-4 inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 text-stone-950 text-sm font-semibold hover:bg-amber-400 disabled:opacity-60 cursor-pointer"
                >
                  <Banknote className="h-4 w-4" aria-hidden="true" />
                  <span>{busy ? 'Mise à jour…' : 'Passer en Espèces'}</span>
                </button>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runAction(() => onKeepExtra(current))}
                    className="min-h-[44px] px-4 inline-flex items-center justify-center rounded-xl border border-stone-300 dark:border-white/15 bg-white dark:bg-transparent text-sm font-medium text-stone-800 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/[0.06] disabled:opacity-60 cursor-pointer"
                  >
                    Garder telle quelle
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runAction(() => onDeleteExtra(current))}
                    className="min-h-[44px] px-4 inline-flex items-center justify-center gap-2 rounded-xl border border-red-300 dark:border-red-500/35 bg-red-50 dark:bg-red-500/10 text-sm font-medium text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-500/20 disabled:opacity-60 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    <span>Supprimer la vente</span>
                  </button>
                </div>
              </div>
            )}

            {/* Bulk Add Missing SumUp Discrepancies */}
            {missingDiscrepancies.length > 1 && (
              <div className="pt-3 border-t border-stone-200/80 dark:border-white/[0.07] space-y-2.5">
                {autoSummary.matchedCount > 0 && (
                  <div
                    role="group"
                    aria-label="Mode d’attribution des ventes SumUp"
                    className="grid grid-cols-2 gap-1 p-1 rounded-xl border border-stone-200 dark:border-white/[0.08] bg-stone-100/80 dark:bg-[#0d0e11]"
                  >
                    <button
                      type="button"
                      disabled={busy}
                      aria-pressed={effectiveBulkMode === 'auto'}
                      onClick={() => setBulkMode('auto')}
                      className={`min-h-[34px] px-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                        effectiveBulkMode === 'auto'
                          ? 'bg-white dark:bg-[#1d2028] text-stone-900 dark:text-stone-100 shadow-sm'
                          : 'text-stone-500 dark:text-stone-400 hover:text-stone-800 dark:hover:text-stone-200'
                      }`}
                    >
                      Auto par date ({autoSummary.matchedCount}/{missingDiscrepancies.length})
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      aria-pressed={effectiveBulkMode === 'single'}
                      onClick={() => setBulkMode('single')}
                      className={`min-h-[34px] px-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                        effectiveBulkMode === 'single'
                          ? 'bg-white dark:bg-[#1d2028] text-stone-900 dark:text-stone-100 shadow-sm'
                          : 'text-stone-500 dark:text-stone-400 hover:text-stone-800 dark:hover:text-stone-200'
                      }`}
                    >
                      Tout sur un canal
                    </button>
                  </div>
                )}

                {effectiveBulkMode === 'auto' && autoSummary.matchedCount > 0 && (
                  <div className="rounded-xl border border-stone-200/80 dark:border-white/[0.08] bg-stone-50 dark:bg-[#0d0e11] p-2.5 space-y-2">
                    <ul className="max-h-32 overflow-y-auto divide-y divide-stone-200/60 dark:divide-white/[0.05] text-xs">
                      {autoSummary.groups.map((group) => (
                        <li
                          key={group.key}
                          className="py-1.5 first:pt-0 last:pb-0 flex items-center justify-between gap-2"
                        >
                          <span className="min-w-0 truncate text-stone-800 dark:text-stone-200">
                            {group.label}
                            {!group.isAutoMatched && (
                              <span className="ml-1 text-[10px] text-stone-500 dark:text-stone-400">
                                (sans date correspondante)
                              </span>
                            )}
                          </span>
                          <span className="font-mono tabular-nums text-[11px] text-stone-600 dark:text-stone-300 shrink-0">
                            {group.count} · {formatCurrency(group.totalAmount)}
                          </span>
                        </li>
                      ))}
                    </ul>

                    {autoSummary.unmatchedCount > 0 && channels.length > 0 && (
                      <div className="pt-2 border-t border-stone-200/60 dark:border-white/[0.05] flex items-center gap-2">
                        <label
                          htmlFor="sumup-fallback-channel"
                          className="text-[11px] text-stone-500 dark:text-stone-400 shrink-0"
                        >
                          Canal par défaut
                        </label>
                        <select
                          id="sumup-fallback-channel"
                          value={fallbackChannelId}
                          onChange={(e) => setFallbackChannelId(e.target.value)}
                          className="flex-1 min-w-0 min-h-[32px] px-2 rounded-lg border border-stone-200 dark:border-white/10 bg-white dark:bg-[#14161b] text-xs text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500/50 cursor-pointer"
                        >
                          <option value="">Direct (aucun canal)</option>
                          {channels.map((channel) => (
                            <option key={channel.id} value={channel.id}>
                              {channel.name} ({getChannelTypeLabel(channel.type)})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAddAllMissing()}
                  className="w-full min-h-[44px] px-4 inline-flex items-center justify-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-sm font-semibold hover:bg-amber-500/20 disabled:opacity-60 cursor-pointer"
                >
                  <CheckCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {bulkProgress
                      ? `Ajout ${bulkProgress.current} / ${bulkProgress.total}…`
                      : effectiveBulkMode === 'auto'
                        ? `Valider les ${missingDiscrepancies.length} ventes (auto · ${formatCurrency(
                            missingTotalAmount
                          )})`
                        : `Valider les ${missingDiscrepancies.length} ventes SumUp (${formatCurrency(
                            missingTotalAmount
                          )})`}
                  </span>
                </button>
                <p className="text-[11px] text-center text-stone-500 dark:text-stone-400">
                  {effectiveBulkMode === 'auto' ? (
                    <>
                      Attribue automatiquement chaque vente selon la date du marché (
                      <span className="font-medium text-stone-700 dark:text-stone-300">
                        {autoSummary.matchedCount}/{missingDiscrepancies.length} détectées
                      </span>
                      ).
                    </>
                  ) : (
                    <>
                      Enregistre toutes les lignes SumUp en attente sur{' '}
                      <span className="font-medium text-stone-700 dark:text-stone-300">
                        {bulkTargetChannel ? bulkTargetChannel.name : 'Direct'}
                      </span>
                      .
                    </>
                  )}
                </p>
              </div>
            )}

            {/* Pagination Controls when multiple discrepancies exist */}
            {discrepancies.length > 1 && (
              <div className="pt-2 flex items-center justify-between border-t border-stone-200/70 dark:border-white/[0.06]">
                <button
                  type="button"
                  disabled={busy || safeIndex === 0}
                  onClick={() => setIndex((prev) => Math.max(0, prev - 1))}
                  className="min-h-[40px] px-3 inline-flex items-center gap-1 rounded-xl text-xs font-medium text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-white/[0.06] disabled:opacity-35 cursor-pointer"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  <span>Précédent</span>
                </button>

                <button
                  type="button"
                  disabled={busy || safeIndex >= discrepancies.length - 1}
                  onClick={() =>
                    setIndex((prev) => Math.min(discrepancies.length - 1, prev + 1))
                  }
                  className="min-h-[40px] px-3 inline-flex items-center gap-1 rounded-xl text-xs font-medium text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-white/[0.06] disabled:opacity-35 cursor-pointer"
                >
                  <span>Suivant</span>
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
