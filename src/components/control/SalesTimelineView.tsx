import {ArrowDown, ArrowUp, Calendar, Pencil, Trash2} from 'lucide-react';
import type {Channel, Sale} from '../../types';
import {
  computeSaleMarginBreakdown,
  formatCurrency,
  getChannelTypeLabel,
  groupSalesChronologically,
  resolveSaleChannel,
  roundCurrency,
} from '../../utils/analytics';

interface SalesTimelineViewProps {
  sales: Sale[];
  channels: Channel[];
  sortOrder: 'asc' | 'desc';
  onChangeSortOrder: (order: 'asc' | 'desc') => void;
  duplicateSaleIds: Set<string>;
  onEditSale: (sale: Sale) => void;
  onDeleteSale: (sale: Sale) => void;
}

export function SalesTimelineView({
  sales,
  channels,
  sortOrder,
  onChangeSortOrder,
  duplicateSaleIds,
  onEditSale,
  onDeleteSale,
}: SalesTimelineViewProps) {
  const days = groupSalesChronologically(sales, sortOrder);
  const {totalMargin, totalCommissions} = sales.reduce(
    (acc, sale) => {
      const channel = resolveSaleChannel(sale, channels);
      const breakdown = computeSaleMarginBreakdown(sale, channel);
      acc.totalMargin = roundCurrency(acc.totalMargin + breakdown.netMargin);
      acc.totalCommissions = roundCurrency(acc.totalCommissions + breakdown.commission);
      return acc;
    },
    {totalMargin: 0, totalCommissions: 0}
  );

  return (
    <section
      aria-labelledby="timeline-heading"
      className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] overflow-hidden"
    >
      <div className="px-5 py-4 border-b border-stone-200/80 dark:border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2
            id="timeline-heading"
            className="text-sm font-semibold text-stone-900 dark:text-stone-100"
          >
            Suivi chronologique ({sales.length} vente{sales.length > 1 ? 's' : ''} ·{' '}
            {days.length} jour{days.length > 1 ? 's' : ''})
          </h2>
          <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400 tabular-nums">
            Marge nette cumulée : {formatCurrency(totalMargin)}
            {totalCommissions > 0 ? ` · Com. −${formatCurrency(totalCommissions)}` : ''}
          </p>
        </div>

        <div
          role="group"
          aria-label="Ordre chronologique"
          className="inline-flex p-1 rounded-xl bg-stone-200/70 dark:bg-white/[0.06] self-start sm:self-auto shrink-0"
        >
          <button
            type="button"
            onClick={() => onChangeSortOrder('asc')}
            aria-pressed={sortOrder === 'asc'}
            className={`min-h-[34px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              sortOrder === 'asc'
                ? 'bg-white text-stone-900 shadow-xs dark:bg-[#1e2128] dark:text-stone-50'
                : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
            }`}
          >
            <ArrowUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Anciennes → récentes</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeSortOrder('desc')}
            aria-pressed={sortOrder === 'desc'}
            className={`min-h-[34px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              sortOrder === 'desc'
                ? 'bg-white text-stone-900 shadow-xs dark:bg-[#1e2128] dark:text-stone-50'
                : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
            }`}
          >
            <ArrowDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Récentes → anciennes</span>
          </button>
        </div>
      </div>

      {days.length === 0 ? (
        <div className="p-10 text-center text-sm text-stone-500 dark:text-stone-400">
          Aucune vente sur ce canal ou cette période.
        </div>
      ) : (
        <div className="divide-y divide-stone-200 dark:divide-white/[0.08]">
          {days.map((day) => (
            <div key={day.dateKey}>
              {/* Day Header */}
              <div className="px-5 py-3 bg-stone-50 dark:bg-white/[0.03] border-b border-stone-200/70 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-stone-900 dark:text-stone-100">
                  <Calendar className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
                  <span>{day.label}</span>
                  <span className="font-normal text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                    · {day.saleCount} vente{day.saleCount > 1 ? 's' : ''}
                  </span>
                </div>

                <div className="flex items-center gap-3 text-xs tabular-nums">
                  <span className="text-stone-500 dark:text-stone-400 hidden sm:inline">
                    CB {formatCurrency(day.cardTotal)} · Espèces {formatCurrency(day.cashTotal)}
                  </span>
                  <span className="font-mono font-semibold text-stone-900 dark:text-stone-50">
                    {formatCurrency(day.revenue)}
                  </span>
                </div>
              </div>

              {/* Chronological Rows */}
              <ul className="divide-y divide-stone-200/60 dark:divide-white/[0.05]">
                {day.entries.map(({sale, timeLabel, runningTotal}) => {
                  const channel = resolveSaleChannel(sale, channels);
                  const itemsSummary = sale.items
                    .map((item) => `${item.quantity}× ${item.product_name}`)
                    .join(', ');
                  const isDuplicate = duplicateSaleIds.has(sale.id);

                  return (
                    <li
                      key={sale.id}
                      className={`px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-stone-50/70 dark:hover:bg-white/[0.02] transition-colors ${
                        isDuplicate ? 'bg-amber-50/40 dark:bg-amber-500/[0.05]' : ''
                      }`}
                    >
                      <div className="flex items-start gap-3.5 min-w-0 flex-1">
                        <span className="font-mono tabular-nums text-xs sm:text-sm font-medium text-stone-500 dark:text-stone-400 w-11 shrink-0 pt-0.5">
                          {timeLabel}
                        </span>

                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                              {channel?.name || sale.event_name || 'Vente directe'}
                            </span>
                            {channel && (
                              <span className="text-xs text-stone-500 dark:text-stone-400">
                                {getChannelTypeLabel(channel.type)}
                              </span>
                            )}
                            <span
                              className={`text-xs font-medium ${
                                sale.payment_method === 'CB'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-stone-600 dark:text-stone-300'
                              }`}
                            >
                              · {sale.payment_method}
                            </span>
                            {isDuplicate && (
                              <span className="inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold bg-amber-500/20 text-amber-900 dark:text-amber-300">
                                Doublon potentiel
                              </span>
                            )}
                          </div>

                          <p className="text-xs text-stone-500 dark:text-stone-400 truncate">
                            {itemsSummary || (sale.sumup_transaction_id ? `SumUp ${sale.sumup_transaction_id}` : 'Vente sans détail')}
                            {sale.sumup_transaction_id && itemsSummary && (
                              <span className="font-mono"> · {sale.sumup_transaction_id}</span>
                            )}
                            {sale.pendingSync && (
                              <span className="text-amber-700 dark:text-amber-400">
                                {' · '}En attente de synchro
                              </span>
                            )}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-4 pl-14 sm:pl-0 shrink-0">
                        <div className="text-left sm:text-right">
                          <p className="font-mono tabular-nums text-sm font-semibold text-stone-900 dark:text-stone-50">
                            {formatCurrency(sale.total_amount)}
                          </p>
                          <p className="font-mono tabular-nums text-[11px] text-stone-500 dark:text-stone-400">
                            Cumul {formatCurrency(runningTotal)}
                          </p>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => onEditSale(sale)}
                            aria-label={`Modifier la vente de ${timeLabel}`}
                            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-stone-400 hover:text-amber-700 dark:hover:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-500/10 cursor-pointer"
                          >
                            <Pencil className="h-4 w-4" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteSale(sale)}
                            aria-label={`Annuler la vente de ${timeLabel}`}
                            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-stone-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
