import {useMemo, useState} from 'react';
import {
  AlertCircle,
  Banknote,
  Check,
  ChevronDown,
  CreditCard,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Channel,
  ChannelProduct,
  PaymentMethod,
  PeriodFilter,
  Product,
  Sale,
  SumUpDateRange,
  SumUpSyncStatus,
  UpdateSalePayload,
} from '../../types';
import {
  computeReconciliation,
  computeSaleMarginBreakdown,
  detectDuplicateSales,
  filterSalesByDateRange,
  filterSalesByPeriod,
  formatCurrency,
  formatDateTime,
  formatSaleItemPaymentMethod,
  getChannelTypeLabel,
  resolveSaleChannel,
} from '../../utils/analytics';
import {ConfirmDialog} from '../common/ConfirmDialog';
import {EditSaleModal} from './EditSaleModal';
import {SalesTimelineView} from './SalesTimelineView';

export type ControlViewMode = 'journal' | 'timeline';

interface ControlViewProps {
  channels: Channel[];
  products: Product[];
  channelProducts?: ChannelProduct[];
  sales: Sale[];
  sumupStatus: SumUpSyncStatus;
  discrepancyCount: number;
  initialViewMode?: ControlViewMode;
  initialChannelId?: string | null;
  onStartSumUpSync: (dateRange?: SumUpDateRange) => void;
  onClearSumUpNotice: () => void;
  onOpenSumUpReview: () => void;
  onEditSale: (id: string, payload: UpdateSalePayload) => Promise<Sale>;
  onDeleteSale: (id: string) => Promise<void>;
}

type PaymentFilter = 'all' | PaymentMethod;

const PERIOD_OPTIONS: Array<{id: PeriodFilter; label: string}> = [
  {id: 'today', label: "Aujourd'hui"},
  {id: '7d', label: '7 jours'},
  {id: 'month', label: 'Ce mois'},
  {id: 'all', label: 'Tout'},
];

const PERIOD_LABELS: Record<PeriodFilter, string> = {
  today: "Aujourd'hui",
  '7d': '7 jours',
  month: 'Ce mois',
  all: "Tout l'historique",
};

export function ControlView({
  channels,
  products,
  channelProducts = [],
  sales,
  sumupStatus,
  discrepancyCount,
  initialViewMode = 'journal',
  initialChannelId = null,
  onStartSumUpSync,
  onClearSumUpNotice,
  onOpenSumUpReview,
  onEditSale,
  onDeleteSale,
}: ControlViewProps) {
  const [viewMode, setViewMode] = useState<ControlViewMode>(initialViewMode);
  const [timelineSortOrder, setTimelineSortOrder] = useState<'asc' | 'desc'>('asc');
  const [period, setPeriod] = useState<PeriodFilter>('month');
  const [filterFromDate, setFilterFromDate] = useState('');
  const [filterToDate, setFilterToDate] = useState('');
  const [channelFilter, setChannelFilter] = useState<string>(initialChannelId ?? 'all');
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [syncFromDate, setSyncFromDate] = useState('');
  const [syncToDate, setSyncToDate] = useState('');

  const [saleToEdit, setSaleToEdit] = useState<Sale | null>(null);
  const [saleToDelete, setSaleToDelete] = useState<Sale | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const hasCustomDateRange = Boolean(filterFromDate || filterToDate);

  const filteredSales = useMemo(() => {
    const byPeriod = hasCustomDateRange
      ? filterSalesByDateRange(sales, filterFromDate, filterToDate)
      : filterSalesByPeriod(sales, period);
    const query = searchQuery.trim().toLowerCase();
    return byPeriod.filter((sale) => {
      if (paymentFilter !== 'all' && sale.payment_method !== paymentFilter) return false;
      if (channelFilter !== 'all') {
        const resolved = resolveSaleChannel(sale, channels);
        if (channelFilter === 'unassigned') {
          if (resolved) return false;
        } else if (resolved?.id !== channelFilter) {
          return false;
        }
      }
      if (query) {
        const haystack = [
          sale.event_name ?? '',
          sale.sumup_transaction_id ?? '',
          ...sale.items.map((i) => i.product_name),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    });
  }, [
    sales,
    channels,
    period,
    hasCustomDateRange,
    filterFromDate,
    filterToDate,
    channelFilter,
    paymentFilter,
    searchQuery,
  ]);

  const activePeriodLabel = hasCustomDateRange
    ? filterFromDate && filterToDate
      ? `${filterFromDate} → ${filterToDate}`
      : filterFromDate
        ? `Depuis ${filterFromDate}`
        : `Jusqu'au ${filterToDate}`
    : PERIOD_LABELS[period];

  const reconciliation = useMemo(() => computeReconciliation(filteredSales), [filteredSales]);
  const duplicateReport = useMemo(() => detectDuplicateSales(filteredSales), [filteredSales]);

  async function handleConfirmDelete() {
    if (!saleToDelete) return;
    setDeleting(true);
    setErrorBanner(null);
    try {
      await onDeleteSale(saleToDelete.id);
      setFeedback(`Vente du ${formatDateTime(saleToDelete.created_at)} supprimée.`);
      setSaleToDelete(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Suppression impossible.');
    } finally {
      setDeleting(false);
    }
  }

  function handleTriggerSync() {
    setErrorBanner(null);
    if (syncFromDate && syncToDate && syncFromDate > syncToDate) {
      setErrorBanner('La date de début de synchronisation doit être antérieure à la date de fin.');
      return;
    }
    const range: SumUpDateRange = {};
    if (syncFromDate) {
      range.oldestTime = new Date(`${syncFromDate}T00:00:00`).toISOString();
    }
    if (syncToDate) {
      range.newestTime = new Date(`${syncToDate}T23:59:59.999`).toISOString();
    }
    onStartSumUpSync(
      range.oldestTime || range.newestTime ? range : undefined
    );
  }

  return (
    <div className="space-y-8">
      {/* Header + SumUp Sync */}
      <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-stone-900 dark:text-stone-50">
            Contrôle
          </h1>
          <p className="mt-1.5 text-sm text-stone-600 dark:text-stone-400">
            Journal détaillé des ventes, pointage CB / Espèces et synchronisation SumUp.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-1.5 rounded-xl border border-stone-200 dark:border-white/10 bg-white dark:bg-[#14161b] px-2.5 min-h-[44px]">
            <label htmlFor="sumup-sync-from" className="text-[11px] text-stone-500 dark:text-stone-400 whitespace-nowrap">
              Du
            </label>
            <input
              id="sumup-sync-from"
              type="date"
              value={syncFromDate}
              max={syncToDate || undefined}
              onChange={(e) => setSyncFromDate(e.target.value)}
              aria-label="Date de début de synchro SumUp"
              className="bg-transparent text-xs text-stone-900 dark:text-stone-100 [color-scheme:light] dark:[color-scheme:dark] focus:outline-none"
            />
            <label htmlFor="sumup-sync-to" className="text-[11px] text-stone-500 dark:text-stone-400 whitespace-nowrap pl-1">
              Au
            </label>
            <input
              id="sumup-sync-to"
              type="date"
              value={syncToDate}
              min={syncFromDate || undefined}
              onChange={(e) => setSyncToDate(e.target.value)}
              aria-label="Date de fin de synchro SumUp"
              className="bg-transparent text-xs text-stone-900 dark:text-stone-100 [color-scheme:light] dark:[color-scheme:dark] focus:outline-none"
            />
            {(syncFromDate || syncToDate) && (
              <button
                type="button"
                onClick={() => {
                  setSyncFromDate('');
                  setSyncToDate('');
                }}
                aria-label="Effacer la plage de dates SumUp"
                className="text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer pl-0.5"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {discrepancyCount > 0 && (
            <button
              type="button"
              onClick={onOpenSumUpReview}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl border border-amber-500/45 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-sm font-semibold hover:bg-amber-500/20 transition-colors whitespace-nowrap cursor-pointer"
            >
              <span>
                Traiter {discrepancyCount} écart{discrepancyCount > 1 ? 's' : ''}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={handleTriggerSync}
            disabled={sumupStatus.syncing}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl bg-amber-500 text-stone-950 text-sm font-semibold hover:bg-amber-400 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
          >
            <RefreshCw
              className={`h-4 w-4 ${sumupStatus.syncing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>
              {sumupStatus.syncing ? 'Synchro en cours…' : 'Synchroniser SumUp'}
            </span>
          </button>
        </div>
      </div>

      {/* Notices */}
      {sumupStatus.lastMessage && (
        <div
          role="alert"
          className={`flex items-start justify-between gap-4 rounded-2xl border px-4 py-3.5 text-sm ${
            sumupStatus.lastKind === 'success'
              ? 'border-stone-200 dark:border-white/15 bg-white dark:bg-[#14161b] text-stone-800 dark:text-stone-100'
              : sumupStatus.lastKind === 'warning'
                ? 'border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 text-amber-950 dark:text-amber-200'
                : 'border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 text-red-800 dark:text-red-200'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {sumupStatus.lastKind === 'success' ? (
              <Check className="h-4 w-4 mt-0.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
            )}
            <span>{sumupStatus.lastMessage}</span>
          </div>
          <button
            type="button"
            onClick={onClearSumUpNotice}
            aria-label="Fermer le message SumUp"
            className="opacity-70 hover:opacity-100 cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className="flex items-center justify-between gap-4 rounded-xl border border-stone-200 dark:border-white/10 bg-white dark:bg-[#14161b] px-4 py-3 text-sm text-stone-800 dark:text-stone-100"
        >
          <span className="flex items-center gap-2">
            <Check className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
            {feedback}
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Fermer la confirmation"
            className="text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {errorBanner && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-sm text-red-800 dark:text-red-200"
        >
          {errorBanner}
        </div>
      )}

      {duplicateReport.duplicateCount > 0 && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-sm text-amber-950 dark:text-amber-200"
        >
          <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            {duplicateReport.duplicateCount} doublon{duplicateReport.duplicateCount > 1 ? 's' : ''}{' '}
            détecté{duplicateReport.duplicateCount > 1 ? 's' : ''} dans les ventes affichées (+
            {formatCurrency(duplicateReport.duplicateAmount)}). Vérifiez les lignes signalées
            ci-dessous pour corriger le total.
          </span>
        </div>
      )}

      {/* Réconciliation CB / Espèces */}
      <section aria-label="Réconciliation des encaissements" className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-stone-500 dark:text-stone-400">
              Total journal · {activePeriodLabel}
            </p>
            <span className="text-xs font-mono tabular-nums text-stone-500 dark:text-stone-400">
              {reconciliation.saleCount} vente{reconciliation.saleCount > 1 ? 's' : ''}
            </span>
          </div>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-stone-900 dark:text-stone-50">
            {formatCurrency(reconciliation.totalAmount)}
          </p>
          <p className="mt-2 text-xs text-stone-500 dark:text-stone-400 tabular-nums">
            CB {formatCurrency(reconciliation.cardTotal)} · Espèces{' '}
            {formatCurrency(reconciliation.cashTotal)}
          </p>
        </div>

        <div className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-stone-500 dark:text-stone-400 flex items-center gap-1.5">
              <CreditCard className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <span>Pointage CB (SumUp)</span>
            </p>
            <span className="text-xs font-mono tabular-nums text-stone-500 dark:text-stone-400">
              {reconciliation.cardCount} txn
            </span>
          </div>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-amber-700 dark:text-amber-400">
            {formatCurrency(reconciliation.cardTotal)}
          </p>
          <p className="mt-2 text-xs text-stone-500 dark:text-stone-400 tabular-nums">
            Liées SumUp : {formatCurrency(reconciliation.sumupCardTotal)} (
            {reconciliation.sumupCardCount}) · Manuelles :{' '}
            {formatCurrency(reconciliation.manualCardTotal)} ({reconciliation.manualCardCount})
          </p>
        </div>

        <div className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-stone-500 dark:text-stone-400 flex items-center gap-1.5">
              <Banknote className="h-3.5 w-3.5 text-stone-500 dark:text-stone-300" aria-hidden="true" />
              <span>Pointage Espèces</span>
            </p>
            <span className="text-xs font-mono tabular-nums text-stone-500 dark:text-stone-400">
              {reconciliation.cashCount} txn
            </span>
          </div>
          <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-stone-900 dark:text-stone-50">
            {formatCurrency(reconciliation.cashTotal)}
          </p>
          <p className="mt-2 text-xs text-stone-500 dark:text-stone-400">
            Montant théorique attendu en caisse
          </p>
        </div>
      </section>

      {/* Filters Toolbar */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="group"
            aria-label="Mode d'affichage du suivi"
            className="inline-flex p-1 rounded-xl bg-stone-200/70 dark:bg-white/[0.06] shrink-0"
          >
            {(
              [
                {id: 'journal', label: 'Journal & pointage'},
                {id: 'timeline', label: 'Suivi chronologique'},
              ] as const
            ).map((option) => {
              const active = viewMode === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setViewMode(option.id)}
                  aria-pressed={active}
                  className={`min-h-[36px] px-3.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-white text-stone-900 shadow-xs dark:bg-[#1e2128] dark:text-stone-50'
                      : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div
              role="group"
              aria-label="Filtrer le journal par période"
              className="inline-flex p-1 rounded-xl bg-stone-200/70 dark:bg-white/[0.06] shrink-0"
            >
              {PERIOD_OPTIONS.map((option) => {
                const active = !hasCustomDateRange && period === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => {
                      setFilterFromDate('');
                      setFilterToDate('');
                      setPeriod(option.id);
                    }}
                    aria-pressed={active}
                    className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-white text-stone-900 shadow-xs dark:bg-[#1e2128] dark:text-stone-50'
                        : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 rounded-xl border border-stone-200 dark:border-white/10 bg-white dark:bg-[#14161b] px-2.5 min-h-[44px]">
              <label
                htmlFor="journal-filter-from"
                className="text-[11px] text-stone-500 dark:text-stone-400 whitespace-nowrap"
              >
                Du
              </label>
              <input
                id="journal-filter-from"
                type="date"
                value={filterFromDate}
                max={filterToDate || undefined}
                onChange={(e) => setFilterFromDate(e.target.value)}
                aria-label="Date de début du suivi"
                className="bg-transparent text-xs text-stone-900 dark:text-stone-100 [color-scheme:light] dark:[color-scheme:dark] focus:outline-none"
              />
              <label
                htmlFor="journal-filter-to"
                className="text-[11px] text-stone-500 dark:text-stone-400 whitespace-nowrap pl-1"
              >
                Au
              </label>
              <input
                id="journal-filter-to"
                type="date"
                value={filterToDate}
                min={filterFromDate || undefined}
                onChange={(e) => setFilterToDate(e.target.value)}
                aria-label="Date de fin du suivi"
                className="bg-transparent text-xs text-stone-900 dark:text-stone-100 [color-scheme:light] dark:[color-scheme:dark] focus:outline-none"
              />
              {hasCustomDateRange && (
                <button
                  type="button"
                  onClick={() => {
                    setFilterFromDate('');
                    setFilterToDate('');
                  }}
                  aria-label="Réinitialiser la période personnalisée"
                  className="text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer pl-0.5"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
          <Search
            className="h-4 w-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Rechercher par produit, événement ou ID SumUp..."
            aria-label="Rechercher dans le journal"
            className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-stone-200 dark:border-white/10 bg-white dark:bg-[#14161b] text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
          />
        </div>

        <div className="relative shrink-0">
          <select
            value={channelFilter}
            onChange={(e) => setChannelFilter(e.target.value)}
            aria-label="Filtrer par canal"
            className="appearance-none w-full sm:w-auto min-h-[44px] pl-3.5 pr-10 rounded-xl border border-stone-200 dark:border-white/10 bg-white dark:bg-[#14161b] text-sm text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500/50 cursor-pointer"
          >
            <option value="all">Tous les canaux</option>
            {channels.map((channel) => (
              <option key={channel.id} value={channel.id}>
                {channel.name} ({getChannelTypeLabel(channel.type)})
              </option>
            ))}
            <option value="unassigned">Non rattachées</option>
          </select>
          <ChevronDown
            className="h-4 w-4 absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none"
            aria-hidden="true"
          />
        </div>

        <div
          role="group"
          aria-label="Filtrer par mode de paiement"
          className="inline-flex p-1 rounded-xl bg-stone-200/70 dark:bg-white/[0.06] shrink-0 self-start sm:self-auto"
        >
          {(['all', 'CB', 'Espèces'] as const).map((option) => {
            const active = paymentFilter === option;
            return (
              <button
                key={option}
                type="button"
                onClick={() => setPaymentFilter(option)}
                aria-pressed={active}
                className={`min-h-[36px] px-3.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-white text-stone-900 shadow-xs dark:bg-[#1e2128] dark:text-stone-50'
                    : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                }`}
              >
                {option === 'all' ? 'Toutes' : option}
              </button>
            );
          })}
        </div>
        </div>
      </div>

      {viewMode === 'timeline' ? (
        <SalesTimelineView
          sales={filteredSales}
          channels={channels}
          sortOrder={timelineSortOrder}
          onChangeSortOrder={setTimelineSortOrder}
          duplicateSaleIds={duplicateReport.duplicateSaleIds}
          onEditSale={setSaleToEdit}
          onDeleteSale={setSaleToDelete}
        />
      ) : (
        /* Detailed Journal (sales + sale_items) */
        <section
          aria-labelledby="journal-heading"
          className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] overflow-hidden"
        >
        <div className="px-5 py-4 border-b border-stone-200/80 dark:border-white/[0.07] flex items-center justify-between">
          <h2
            id="journal-heading"
            className="text-sm font-semibold text-stone-900 dark:text-stone-100"
          >
            Journal détaillé ({filteredSales.length})
          </h2>
        </div>

        {filteredSales.length === 0 ? (
          <div className="p-10 text-center text-sm text-stone-500 dark:text-stone-400">
            Aucune vente ne correspond aux filtres sélectionnés.
          </div>
        ) : (
          <ul className="divide-y divide-stone-200/70 dark:divide-white/[0.06]">
            {filteredSales.map((sale) => {
              const channel = resolveSaleChannel(sale, channels);
              const {commission, netMargin} = computeSaleMarginBreakdown(sale, channel);
              const isDuplicate = duplicateReport.duplicateSaleIds.has(sale.id);
              return (
                <li
                  key={sale.id}
                  className={`p-5 space-y-3 ${
                    isDuplicate ? 'bg-amber-50/40 dark:bg-amber-500/[0.05]' : ''
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-semibold text-stone-900 dark:text-stone-100">
                        <span>{channel?.name || sale.event_name || 'Vente directe'}</span>
                        {channel && (
                          <>
                            <span className="text-stone-400 font-normal" aria-hidden="true">
                              ·
                            </span>
                            <span className="text-xs font-normal text-stone-500 dark:text-stone-400">
                              {getChannelTypeLabel(channel.type)}
                            </span>
                          </>
                        )}
                        <span className="text-stone-400 font-normal" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
                          {sale.payment_method}
                        </span>
                        {isDuplicate && (
                          <span className="inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold bg-amber-500/20 text-amber-900 dark:text-amber-300">
                            Doublon potentiel
                          </span>
                        )}
                      </div>

                      <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400 font-mono tabular-nums">
                        {formatDateTime(sale.created_at)}
                        <span aria-hidden="true"> · </span>
                        {sale.sumup_transaction_id ? (
                          <span>SumUp {sale.sumup_transaction_id}</span>
                        ) : sale.pendingSync ? (
                          <span className="font-sans text-amber-700 dark:text-amber-400">
                            En attente de synchro
                          </span>
                        ) : (
                          <span>Saisie manuelle</span>
                        )}
                      </p>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                      <div className="text-left sm:text-right">
                        <p className="font-mono tabular-nums text-base font-semibold text-stone-900 dark:text-stone-50">
                          {formatCurrency(sale.total_amount)}
                        </p>
                        <p className="font-mono tabular-nums text-xs text-stone-500 dark:text-stone-400">
                          {commission > 0
                            ? `Marge nette ${formatCurrency(netMargin)} · Com. −${formatCurrency(commission)}`
                            : `Marge nette ${formatCurrency(netMargin)}`}
                        </p>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setSaleToEdit(sale)}
                          aria-label={`Modifier la vente du ${formatDateTime(sale.created_at)}`}
                          className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl text-stone-400 hover:text-amber-700 dark:hover:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-500/10 cursor-pointer"
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setSaleToDelete(sale)}
                          aria-label={`Annuler la vente du ${formatDateTime(sale.created_at)}`}
                          className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl text-stone-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {sale.items.length > 0 && (
                    <div className="rounded-xl bg-stone-50 dark:bg-white/[0.03] px-3.5 py-2.5 divide-y divide-stone-200/60 dark:divide-white/[0.05]">
                      {sale.items.map((item) => {
                        const itemPaymentLabel = formatSaleItemPaymentMethod(item.payment_method);
                        return (
                          <div
                            key={item.id}
                            className="py-1.5 flex items-center justify-between gap-3 text-xs"
                          >
                            <span className="text-stone-700 dark:text-stone-300 flex items-center flex-wrap gap-x-2 gap-y-1 min-w-0">
                              <span className="min-w-0">
                                <span className="font-mono tabular-nums font-medium mr-1.5">
                                  {item.quantity}×
                                </span>
                                {item.product_name}
                              </span>
                              {itemPaymentLabel && (
                                <span
                                  className={
                                    itemPaymentLabel === 'CB'
                                      ? 'inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold tracking-wide bg-amber-500/12 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300 shrink-0'
                                      : 'inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold tracking-wide bg-stone-200/80 text-stone-700 dark:bg-white/[0.08] dark:text-stone-300 shrink-0'
                                  }
                                >
                                  {itemPaymentLabel}
                                </span>
                              )}
                            </span>
                            <span className="font-mono tabular-nums text-stone-600 dark:text-stone-400 shrink-0">
                              {formatCurrency(item.unit_price * item.quantity)}
                              <span className="text-stone-400 dark:text-stone-500 ml-2">
                                (coût {formatCurrency(item.unit_cost * item.quantity)})
                              </span>
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      )}

      <EditSaleModal
        sale={saleToEdit}
        channels={channels}
        products={products}
        channelProducts={channelProducts}
        onClose={() => setSaleToEdit(null)}
        onSave={async (id, payload) => {
          const updated = await onEditSale(id, payload);
          setFeedback(`Vente du ${formatDateTime(updated.created_at)} mise à jour.`);
          return updated;
        }}
      />

      <ConfirmDialog
        open={Boolean(saleToDelete)}
        title="Annuler cette vente ?"
        description={
          saleToDelete
            ? `La vente du ${formatDateTime(saleToDelete.created_at)} d’un montant de ${formatCurrency(saleToDelete.total_amount)} (${saleToDelete.payment_method}) sera définitivement supprimée ainsi que ses lignes d’articles.`
            : ''
        }
        confirmLabel="Supprimer la vente"
        cancelLabel="Conserver"
        destructive
        busy={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          if (!deleting) setSaleToDelete(null);
        }}
      />
    </div>
  );
}
