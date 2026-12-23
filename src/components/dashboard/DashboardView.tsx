import {useMemo, useState} from 'react';
import {
  ArrowRight,
  Banknote,
  ChevronDown,
  CreditCard,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import type {Channel, PeriodFilter, Sale, SyncLog, TabId, ThemeMode} from '../../types';
import type {DataSourceMode} from '../../hooks/useArgosData';
import {
  computeChannelComparison,
  computeDashboardStats,
  computeSaleMarginBreakdown,
  filterSalesByPeriod,
  formatCurrency,
  formatDateTime,
  formatPercent,
  getChannelTypeLabel,
  resolveSaleChannel,
} from '../../utils/analytics';
import {HourlySalesChart} from './HourlySalesChart';

interface DashboardViewProps {
  sales: Sale[];
  channels: Channel[];
  mode: DataSourceMode;
  theme: ThemeMode;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onNavigate: (tab: TabId) => void;
  onOpenTimeline?: () => void;
  lastSyncLog?: SyncLog | null;
}

const PERIOD_OPTIONS: Array<{id: PeriodFilter; label: string}> = [
  {id: 'today', label: "Aujourd'hui"},
  {id: '7d', label: '7 jours'},
  {id: 'month', label: 'Ce mois'},
  {id: 'all', label: 'Tout'},
];

const PERIOD_DESCRIPTIONS: Record<PeriodFilter, string> = {
  today: "Aujourd'hui",
  '7d': '7 derniers jours',
  month: 'Mois en cours',
  all: 'Depuis le début',
};

export function DashboardView({
  sales,
  channels,
  mode,
  theme,
  loading,
  error,
  onRefresh,
  onNavigate,
  onOpenTimeline,
  lastSyncLog,
}: DashboardViewProps) {
  const [period, setPeriod] = useState<PeriodFilter>('month');
  const [channelFilter, setChannelFilter] = useState<string>('all');

  const filteredSales = useMemo(() => {
    const byPeriod = filterSalesByPeriod(sales, period);
    if (channelFilter === 'all') return byPeriod;
    return byPeriod.filter((sale) => {
      const resolved = resolveSaleChannel(sale, channels);
      return resolved?.id === channelFilter;
    });
  }, [sales, channels, period, channelFilter]);

  const stats = useMemo(
    () =>
      computeDashboardStats(filteredSales, channels, {
        selectedChannelId: channelFilter,
      }),
    [filteredSales, channels, channelFilter]
  );

  // Always compare channels over the selected period (ignoring single-channel filter so side-by-side comparison stays useful)
  const periodSales = useMemo(
    () => filterSalesByPeriod(sales, period),
    [sales, period]
  );
  const channelComparison = useMemo(
    () => computeChannelComparison(periodSales, channels),
    [periodSales, channels]
  );

  const maxProductRevenue = stats.topProducts[0]?.revenue || 1;
  const recentSales = filteredSales.slice(0, 5);
  const totalDeductions = stats.standFeesTotal + stats.commissionsTotal;

  return (
    <div className="space-y-8">
      {/* Header & Period + Channel Filters */}
      <div className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-stone-900 dark:text-stone-50">
            Tableau de bord
          </h1>
          <p className="mt-1.5 text-sm text-stone-600 dark:text-stone-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>{PERIOD_DESCRIPTIONS[period]}</span>
            <span aria-hidden="true">·</span>
            {mode === 'supabase' ? (
              <span>
                Connecté à Supabase · Synchro SumUp 22h
                {lastSyncLog ? ' (' + lastSyncLog.matched_count + ' rapprochés)' : ''}
              </span>
            ) : (
              <>
                <span>Mode local (démo)</span>
                <span aria-hidden="true" className="hidden sm:inline">·</span>
                <button
                  type="button"
                  onClick={() => onNavigate('settings')}
                  className="underline underline-offset-4 text-amber-700 dark:text-amber-400 hover:text-amber-600 dark:hover:text-amber-300 cursor-pointer whitespace-nowrap"
                >
                  Configurer Supabase
                </button>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {channels.length > 0 && (
            <div className="relative">
              <select
                value={channelFilter}
                onChange={(e) => setChannelFilter(e.target.value)}
                aria-label="Filtrer les rapports par canal"
                className="appearance-none min-h-[44px] pl-3.5 pr-9 rounded-xl border border-stone-200 dark:border-white/10 bg-white dark:bg-[#14161b] text-xs sm:text-sm text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500/50 cursor-pointer"
              >
                <option value="all">Tous les canaux</option>
                {channels.map((channel) => (
                  <option key={channel.id} value={channel.id}>
                    {channel.name} ({getChannelTypeLabel(channel.type)})
                  </option>
                ))}
              </select>
              <ChevronDown
                className="h-4 w-4 absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none"
                aria-hidden="true"
              />
            </div>
          )}

          <div
            role="group"
            aria-label="Filtrer par période"
            className="inline-flex items-center gap-1 p-1 rounded-xl bg-stone-200/70 dark:bg-white/[0.06] overflow-x-auto max-w-full"
          >
            {PERIOD_OPTIONS.map((option) => {
              const active = period === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setPeriod(option.id)}
                  aria-pressed={active}
                  className={`min-h-[38px] px-3 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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

          {mode === 'supabase' && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              aria-label="Actualiser les données"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-stone-200 dark:border-white/10 bg-white dark:bg-[#14161b] text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-stone-100 disabled:opacity-50 cursor-pointer shrink-0"
            >
              <RefreshCw
                className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            </button>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-sm text-red-800 dark:text-red-200"
        >
          {error}
        </div>
      )}

      {/* KPI Row: CA, Marge brute, Marge nette réelle, Nombre de ventes */}
      <section aria-label="Indicateurs clés" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-5">
          <p className="text-xs font-medium text-stone-500 dark:text-stone-400">
            Chiffre d’affaires
          </p>
          <p className="mt-2 font-mono tabular-nums text-2xl sm:text-3xl font-semibold tracking-tight text-stone-900 dark:text-stone-50">
            {formatCurrency(stats.revenue)}
          </p>
          <p className="mt-2 text-xs text-stone-500 dark:text-stone-400 tabular-nums">
            Panier moyen {formatCurrency(stats.averageBasket)}
          </p>
        </div>

        <div className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-5">
          <p className="text-xs font-medium text-stone-500 dark:text-stone-400">Marge brute</p>
          <p className="mt-2 font-mono tabular-nums text-2xl sm:text-3xl font-semibold tracking-tight text-stone-900 dark:text-stone-50">
            {formatCurrency(stats.grossMargin)}
          </p>
          <p className="mt-2 text-xs text-stone-500 dark:text-stone-400 tabular-nums">
            {formatPercent(stats.grossMarginRate)} · Coût {formatCurrency(stats.totalCost)}
          </p>
        </div>

        <div className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-5">
          <p className="text-xs font-medium text-stone-500 dark:text-stone-400">
            Marge nette réelle
          </p>
          <p
            className={`mt-2 font-mono tabular-nums text-2xl sm:text-3xl font-semibold tracking-tight ${
              stats.netMargin >= 0
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {formatCurrency(stats.netMargin)}
          </p>
          <p className="mt-2 text-xs text-stone-500 dark:text-stone-400 tabular-nums">
            {formatPercent(stats.marginRate)}
            {totalDeductions > 0
              ? ` · −${formatCurrency(totalDeductions)} de frais`
              : ' · Aucun frais déduit'}
          </p>
        </div>

        <div className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-5">
          <p className="text-xs font-medium text-stone-500 dark:text-stone-400">
            Nombre de ventes
          </p>
          <p className="mt-2 font-mono tabular-nums text-2xl sm:text-3xl font-semibold tracking-tight text-stone-900 dark:text-stone-50">
            {stats.saleCount}
          </p>
          <p className="mt-2 text-xs text-stone-500 dark:text-stone-400 tabular-nums">
            {stats.cardCount} CB · {stats.cashCount} Espèces
          </p>
        </div>
      </section>

      {/* Stand fees & commissions deduction strip when applicable */}
      {totalDeductions > 0 && (
        <section
          aria-label="Détail des frais déduits"
          className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] px-5 py-4 flex flex-wrap items-center justify-between gap-4 text-sm"
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-stone-600 dark:text-stone-400">
            <span className="font-medium text-stone-900 dark:text-stone-100">
              Calcul de la marge nette réelle
            </span>
            <span aria-hidden="true" className="hidden sm:inline">·</span>
            <span className="font-mono tabular-nums">
              Brute {formatCurrency(stats.grossMargin)}
            </span>
            {stats.standFeesTotal > 0 && (
              <>
                <span aria-hidden="true">−</span>
                <span className="font-mono tabular-nums">
                  Stands {formatCurrency(stats.standFeesTotal)}
                </span>
              </>
            )}
            {stats.commissionsTotal > 0 && (
              <>
                <span aria-hidden="true">−</span>
                <span className="font-mono tabular-nums">
                  Commissions {formatCurrency(stats.commissionsTotal)}
                </span>
              </>
            )}
          </div>
          <span className="font-mono tabular-nums font-semibold text-amber-700 dark:text-amber-400">
            = {formatCurrency(stats.netMargin)}
          </span>
        </section>
      )}

      {stats.saleCount === 0 && !loading ? (
        <section className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-10 text-center">
          <TrendingUp
            className="h-8 w-8 mx-auto text-stone-400 dark:text-stone-500"
            aria-hidden="true"
          />
          <h2 className="mt-4 text-base font-semibold text-stone-900 dark:text-stone-100">
            Aucune vente sur cette sélection
          </h2>
          <p className="mt-1.5 text-sm text-stone-600 dark:text-stone-400 max-w-md mx-auto">
            Enregistrez une première vente depuis la Caisse ou élargissez vos filtres de période
            et de canal.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('sales')}
            className="mt-6 inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl bg-amber-500 text-stone-950 text-sm font-semibold hover:bg-amber-400 transition-colors cursor-pointer"
          >
            <span>Ouvrir la Caisse</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </section>
      ) : (
        <>
          {/* Hourly sales bars + Cumulative CA line */}
          <HourlySalesChart sales={filteredSales} theme={theme} />

          {/* Payment Split + Top Products */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <section
              aria-labelledby="payment-split-heading"
              className="lg:col-span-5 rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-6 flex flex-col"
            >
              <div className="flex items-center justify-between gap-4">
                <h2
                  id="payment-split-heading"
                  className="text-base font-semibold text-stone-900 dark:text-stone-100"
                >
                  Répartition CB vs Espèces
                </h2>
                <span className="text-xs font-mono tabular-nums text-stone-500 dark:text-stone-400">
                  {formatCurrency(stats.revenue)}
                </span>
              </div>

              <div
                className="mt-5 h-3 w-full rounded-full overflow-hidden bg-stone-200 dark:bg-white/[0.08] flex"
                role="img"
                aria-label={`Carte bancaire ${formatPercent(stats.cardPercent)}, Espèces ${formatPercent(stats.cashPercent)}`}
              >
                <div
                  className="h-full bg-amber-500 transition-[width] duration-300"
                  style={{width: `${stats.cardPercent}%`}}
                />
                <div
                  className="h-full bg-stone-600 dark:bg-stone-300 transition-[width] duration-300"
                  style={{width: `${stats.cashPercent}%`}}
                />
              </div>

              <div className="mt-6 space-y-5 flex-1">
                <div className="flex items-center justify-between gap-4 pb-4 border-b border-stone-200/80 dark:border-white/[0.06]">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-9 w-9 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
                      <CreditCard className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
                        Carte bancaire (CB)
                      </p>
                      <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                        {stats.cardCount} transaction{stats.cardCount > 1 ? 's' : ''}
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono tabular-nums text-sm font-semibold text-stone-900 dark:text-stone-100">
                      {formatCurrency(stats.cardAmount)}
                    </p>
                    <p className="font-mono tabular-nums text-xs text-amber-700 dark:text-amber-400">
                      {formatPercent(stats.cardPercent)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-9 w-9 rounded-xl bg-stone-200/80 dark:bg-white/[0.08] text-stone-700 dark:text-stone-200 flex items-center justify-center shrink-0">
                      <Banknote className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
                        Espèces
                      </p>
                      <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                        {stats.cashCount} transaction{stats.cashCount > 1 ? 's' : ''}
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono tabular-nums text-sm font-semibold text-stone-900 dark:text-stone-100">
                      {formatCurrency(stats.cashAmount)}
                    </p>
                    <p className="font-mono tabular-nums text-xs text-stone-500 dark:text-stone-400">
                      {formatPercent(stats.cashPercent)}
                    </p>
                  </div>
                </div>
              </div>
            </section>

            {/* Top produits vendus */}
            <section
              aria-labelledby="top-products-heading"
              className="lg:col-span-7 rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-6"
            >
              <div className="flex items-center justify-between gap-4">
                <h2
                  id="top-products-heading"
                  className="text-base font-semibold text-stone-900 dark:text-stone-100"
                >
                  Top produits vendus
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate('products')}
                  className="text-xs font-medium text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100 cursor-pointer whitespace-nowrap"
                >
                  Voir le catalogue
                </button>
              </div>

              {stats.topProducts.length === 0 ? (
                <p className="mt-6 text-sm text-stone-500 dark:text-stone-400">
                  Aucun article détaillé sur cette période.
                </p>
              ) : (
                <div className="mt-5 divide-y divide-stone-200/70 dark:divide-white/[0.06]">
                  {stats.topProducts.map((item, idx) => {
                    const widthPct = Math.max(
                      4,
                      Math.round((item.revenue / maxProductRevenue) * 100)
                    );
                    return (
                      <div key={item.key} className="py-3.5 first:pt-1 last:pb-1">
                        <div className="flex items-baseline justify-between gap-4">
                          <div className="min-w-0">
                            <span className="text-xs font-mono text-stone-400 dark:text-stone-500 mr-2 tabular-nums">
                              0{idx + 1}.
                            </span>
                            <span className="text-sm font-medium text-stone-900 dark:text-stone-100">
                              {item.name}
                            </span>
                          </div>
                          <div className="flex items-baseline gap-4 shrink-0">
                            <span className="text-xs text-stone-500 dark:text-stone-400 tabular-nums whitespace-nowrap">
                              {item.quantity} vendu{item.quantity > 1 ? 's' : ''}
                            </span>
                            <span className="font-mono tabular-nums text-sm font-semibold text-stone-900 dark:text-stone-100 min-w-[78px] text-right">
                              {formatCurrency(item.revenue)}
                            </span>
                          </div>
                        </div>
                        <div className="mt-2 h-1.5 w-full rounded-full bg-stone-100 dark:bg-white/[0.05] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-amber-500/85"
                            style={{width: `${widthPct}%`}}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Comparative table: CA & net margin by channel */}
          <section
            aria-labelledby="channel-comparison-heading"
            className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-stone-200/80 dark:border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2
                  id="channel-comparison-heading"
                  className="text-base font-semibold text-stone-900 dark:text-stone-100"
                >
                  Comparatif CA &amp; marge nette par canal
                </h2>
                <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
                  {PERIOD_DESCRIPTIONS[period]} · frais de stand déduits une fois par marché, commissions appliquées aux dépôts-ventes.
                </p>
              </div>
              {channelFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setChannelFilter('all')}
                  className="text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline cursor-pointer whitespace-nowrap"
                >
                  Afficher tous les canaux
                </button>
              )}
            </div>

            {channelComparison.rows.length === 0 ? (
              <div className="p-8 text-center text-sm text-stone-500 dark:text-stone-400">
                Aucune vente sur cette période.
              </div>
            ) : (
              <>
                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-stone-200/70 dark:border-white/[0.06] text-[11px] uppercase tracking-wider text-stone-500 dark:text-stone-400 bg-stone-50/70 dark:bg-white/[0.02]">
                        <th className="py-3 pl-6 pr-3 font-semibold">Canal</th>
                        <th className="py-3 px-3 font-semibold text-right">Ventes</th>
                        <th className="py-3 px-3 font-semibold text-right">CA</th>
                        <th className="py-3 px-3 font-semibold text-right">Part CA</th>
                        <th className="py-3 px-3 font-semibold text-right">Panier moy.</th>
                        <th className="py-3 px-3 font-semibold text-right">Frais / Com.</th>
                        <th className="py-3 px-3 font-semibold text-right">Marge nette</th>
                        <th className="py-3 pl-3 pr-6 font-semibold text-right">Taux</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-200/60 dark:divide-white/[0.05] text-sm">
                      {channelComparison.rows.map((row) => {
                        const isSelected = Boolean(row.channelId && channelFilter === row.channelId);
                        const canSelect = Boolean(row.channelId);
                        return (
                          <tr
                            key={row.key}
                            onClick={() => {
                              if (!row.channelId) return;
                              setChannelFilter((prev) =>
                                prev === row.channelId ? 'all' : row.channelId!
                              );
                            }}
                            className={`transition-colors ${
                              canSelect ? 'cursor-pointer hover:bg-stone-50 dark:hover:bg-white/[0.03]' : ''
                            } ${isSelected ? 'bg-amber-50/60 dark:bg-amber-500/[0.07]' : ''}`}
                          >
                            <td className="py-3.5 pl-6 pr-3">
                              <div className="font-medium text-stone-900 dark:text-stone-100">
                                {row.name}
                              </div>
                              {row.channelType && (
                                <div className="text-xs text-stone-500 dark:text-stone-400">
                                  {getChannelTypeLabel(row.channelType)}
                                </div>
                              )}
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono tabular-nums text-stone-700 dark:text-stone-300">
                              {row.saleCount}
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono tabular-nums font-semibold text-stone-900 dark:text-stone-50">
                              {formatCurrency(row.revenue)}
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs text-stone-500 dark:text-stone-400">
                              {formatPercent(row.shareOfRevenue)}
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono tabular-nums text-stone-700 dark:text-stone-300">
                              {formatCurrency(row.averageBasket)}
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs text-stone-500 dark:text-stone-400">
                              {row.deductionsTotal > 0 ? `−${formatCurrency(row.deductionsTotal)}` : '—'}
                            </td>
                            <td
                              className={`py-3.5 px-3 text-right font-mono tabular-nums font-semibold ${
                                row.netMargin < 0
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              {formatCurrency(row.netMargin)}
                            </td>
                            <td className="py-3.5 pl-3 pr-6 text-right font-mono tabular-nums text-xs text-stone-600 dark:text-stone-300">
                              {formatPercent(row.netMarginRate)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-stone-200 dark:border-white/[0.1] bg-stone-50 dark:bg-white/[0.03] text-sm font-semibold">
                        <td className="py-3.5 pl-6 pr-3 text-stone-900 dark:text-stone-100">
                          Total période
                        </td>
                        <td className="py-3.5 px-3 text-right font-mono tabular-nums text-stone-900 dark:text-stone-100">
                          {channelComparison.totalSales}
                        </td>
                        <td className="py-3.5 px-3 text-right font-mono tabular-nums text-stone-900 dark:text-stone-50">
                          {formatCurrency(channelComparison.totalRevenue)}
                        </td>
                        <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs text-stone-500 dark:text-stone-400">
                          100,0 %
                        </td>
                        <td className="py-3.5 px-3 text-right font-mono tabular-nums text-stone-700 dark:text-stone-300">
                          {channelComparison.totalSales > 0
                            ? formatCurrency(
                                channelComparison.totalRevenue / channelComparison.totalSales
                              )
                            : formatCurrency(0)}
                        </td>
                        <td className="py-3.5 px-3 text-right font-mono tabular-nums text-xs text-stone-500 dark:text-stone-400">
                          {channelComparison.totalDeductions > 0
                            ? `−${formatCurrency(channelComparison.totalDeductions)}`
                            : '—'}
                        </td>
                        <td
                          className={`py-3.5 px-3 text-right font-mono tabular-nums ${
                            channelComparison.totalNetMargin < 0
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {formatCurrency(channelComparison.totalNetMargin)}
                        </td>
                        <td className="py-3.5 pl-3 pr-6 text-right font-mono tabular-nums text-xs text-stone-700 dark:text-stone-300">
                          {formatPercent(channelComparison.overallNetMarginRate)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* Mobile Stacked Cards */}
                <div className="md:hidden divide-y divide-stone-200/70 dark:divide-white/[0.06]">
                  {channelComparison.rows.map((row) => (
                    <div key={row.key} className="p-4 space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">
                            {row.name}
                          </p>
                          <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                            {row.channelType ? `${getChannelTypeLabel(row.channelType)} · ` : ''}
                            {row.saleCount} vente{row.saleCount > 1 ? 's' : ''} · {formatPercent(row.shareOfRevenue)}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="font-mono tabular-nums text-sm font-semibold text-stone-900 dark:text-stone-50">
                            {formatCurrency(row.revenue)}
                          </p>
                          <p
                            className={`font-mono tabular-nums text-xs font-medium ${
                              row.netMargin < 0
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            Nette {formatCurrency(row.netMargin)} ({formatPercent(row.netMarginRate)})
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
                        <span>Panier moy. {formatCurrency(row.averageBasket)}</span>
                        <span>
                          {row.deductionsTotal > 0
                            ? `Frais / Com. −${formatCurrency(row.deductionsTotal)}`
                            : 'Aucun frais'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>

          {/* Recent sales */}
          <section
            aria-labelledby="recent-sales-heading"
            className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-6"
          >
            <div className="flex items-center justify-between gap-4">
              <h2
                id="recent-sales-heading"
                className="text-base font-semibold text-stone-900 dark:text-stone-100"
              >
                Dernières ventes
              </h2>
              <button
                type="button"
                onClick={() => (onOpenTimeline ? onOpenTimeline() : onNavigate('control'))}
                className="text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline cursor-pointer whitespace-nowrap"
              >
                Suivi chronologique
              </button>
            </div>
            <div className="mt-4 divide-y divide-stone-200/70 dark:divide-white/[0.06]">
              {recentSales.map((sale) => {
                const itemCount = sale.items.reduce(
                  (sum, i) => (!i.product_id && i.unit_price < 0 ? sum : sum + i.quantity),
                  0
                );
                const channel = resolveSaleChannel(sale, channels);
                const saleMargin = computeSaleMarginBreakdown(sale, channel);
                return (
                  <div key={sale.id} className="py-3 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                        {channel?.name || sale.event_name || 'Vente directe'}
                      </p>
                      <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                        {formatDateTime(sale.created_at)}
                        <span aria-hidden="true"> · </span>
                        <span>{sale.payment_method}</span>
                        {itemCount > 0 && (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span className="tabular-nums">
                              {itemCount} article{itemCount > 1 ? 's' : ''}
                            </span>
                          </>
                        )}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono tabular-nums text-sm font-semibold text-stone-900 dark:text-stone-100">
                        {formatCurrency(sale.total_amount)}
                      </p>
                      <p className="font-mono tabular-nums text-xs text-stone-500 dark:text-stone-400">
                        {saleMargin.netMargin >= 0 ? '+' : ''}
                        {formatCurrency(saleMargin.netMargin)}
                        {saleMargin.commission > 0
                          ? ` (com. −${formatCurrency(saleMargin.commission)})`
                          : ''}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
