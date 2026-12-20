import {Check, ChevronDown, Plus} from 'lucide-react';
import type {Channel} from '../../types';
import {
  formatChannelDateRange,
  formatCurrency,
  formatPercent,
  getChannelTypeLabel,
} from '../../utils/analytics';

interface ChannelSelectorProps {
  channels: Channel[];
  activeChannelId: string | null;
  onSelectChannel: (channelId: string | null) => void;
  onOpenCreateModal: () => void;
  filterChannelIds?: string[];
  hasUnassignedSales?: boolean;
  isFollowingActiveChannel?: boolean;
  onToggleFilterChannel?: (channelId: string) => void;
  onSelectAllFilterChannels?: () => void;
  onFollowActiveChannel?: () => void;
}

export function ChannelSelector({
  channels,
  activeChannelId,
  onSelectChannel,
  onOpenCreateModal,
  filterChannelIds = [],
  hasUnassignedSales = false,
  isFollowingActiveChannel = true,
  onToggleFilterChannel,
  onSelectAllFilterChannels,
  onFollowActiveChannel,
}: ChannelSelectorProps) {
  const activeChannel = channels.find((c) => c.id === activeChannelId) ?? null;
  const showMultiFilter = Boolean(onToggleFilterChannel && onSelectAllFilterChannels);
  const allSelected = filterChannelIds.length === 0;
  const selectedSet = new Set(filterChannelIds);

  const filterSummary = allSelected
    ? 'Tous les canaux'
    : filterChannelIds.length === 1
      ? filterChannelIds[0] === 'unassigned'
        ? 'Non rattachées'
        : channels.find((c) => c.id === filterChannelIds[0])?.name ?? '1 canal'
      : `${filterChannelIds.length} canaux sélectionnés`;

  return (
    <div className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-4 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <label
              htmlFor="active-channel-select"
              className="text-xs font-medium text-stone-500 dark:text-stone-400"
            >
              Canal d’encaissement
            </label>
            {activeChannel && (
              <span className="text-xs text-amber-700 dark:text-amber-400 font-medium">
                · {getChannelTypeLabel(activeChannel.type)}
                {activeChannel.type === 'market' && activeChannel.stand_fee > 0
                  ? ` · Stand ${formatCurrency(activeChannel.stand_fee)}`
                  : ''}
                {activeChannel.type === 'consignment' && activeChannel.commission_rate > 0
                  ? ` · Commission ${formatPercent(activeChannel.commission_rate, 0)}`
                  : ''}
                {formatChannelDateRange(activeChannel)
                  ? ` · ${formatChannelDateRange(activeChannel)}`
                  : ''}
              </span>
            )}
          </div>

          <div className="relative max-w-md">
            <select
              id="active-channel-select"
              value={activeChannelId ?? ''}
              onChange={(e) => onSelectChannel(e.target.value || null)}
              aria-label="Sélectionner le canal d'encaissement"
              className="appearance-none w-full min-h-[42px] pl-3.5 pr-10 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] text-sm font-medium text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500/50 cursor-pointer"
            >
              {channels.length === 0 ? (
                <option value="">Aucun canal — créez un Marché ou Dépôt-vente</option>
              ) : (
                channels.map((channel) => (
                  <option key={channel.id} value={channel.id}>
                    {channel.name} ({getChannelTypeLabel(channel.type)})
                  </option>
                ))
              )}
            </select>
            <ChevronDown
              className="h-4 w-4 absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none"
              aria-hidden="true"
            />
          </div>

          <p className="text-xs text-stone-500 dark:text-stone-400">
            {isFollowingActiveChannel && activeChannel
              ? 'Rattache vos nouvelles ventes et filtre les totaux ci-dessous.'
              : activeChannel
                ? `Nouvelles ventes rattachées à ${activeChannel.name} (affichage personnalisé).`
                : 'Créez un canal pour rattacher vos nouvelles ventes.'}
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenCreateModal}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl border border-stone-300 dark:border-white/15 bg-stone-50 dark:bg-white/[0.04] text-sm font-medium text-stone-900 dark:text-stone-100 hover:bg-stone-100 dark:hover:bg-white/[0.08] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Nouveau canal</span>
        </button>
      </div>

      {showMultiFilter && channels.length > 0 && (
        <div className="pt-3 border-t border-stone-200/70 dark:border-white/[0.06] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-stone-500 dark:text-stone-400">
              Affichage des totaux &amp; dernières ventes
            </span>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-xs text-stone-600 dark:text-stone-300 font-medium">
                {filterSummary}
              </span>
              {!isFollowingActiveChannel && activeChannel && onFollowActiveChannel && (
                <button
                  type="button"
                  onClick={onFollowActiveChannel}
                  className="text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline cursor-pointer whitespace-nowrap"
                >
                  Revenir au canal actif
                </button>
              )}
            </div>
          </div>

          <div
            role="group"
            aria-label="Filtrer les totaux et l'historique par canaux"
            className="flex flex-wrap items-center gap-2"
          >
            <button
              type="button"
              onClick={onSelectAllFilterChannels}
              aria-pressed={allSelected}
              className={`min-h-[34px] px-3 inline-flex items-center gap-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                allSelected
                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                  : 'border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-white/[0.03] text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
              }`}
            >
              {allSelected && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
              <span>Tous</span>
            </button>

            {channels.map((channel) => {
              const selected = !allSelected && selectedSet.has(channel.id);
              return (
                <button
                  key={channel.id}
                  type="button"
                  onClick={() => onToggleFilterChannel?.(channel.id)}
                  aria-pressed={selected}
                  className={`min-h-[34px] px-3 inline-flex items-center gap-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer max-w-full ${
                    selected
                      ? 'border-amber-500/60 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                      : 'border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-white/[0.03] text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                  }`}
                >
                  {selected && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                  <span className="truncate">{channel.name}</span>
                </button>
              );
            })}

            {hasUnassignedSales && (
              <button
                type="button"
                onClick={() => onToggleFilterChannel?.('unassigned')}
                aria-pressed={!allSelected && selectedSet.has('unassigned')}
                className={`min-h-[34px] px-3 inline-flex items-center gap-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  !allSelected && selectedSet.has('unassigned')
                    ? 'border-amber-500/60 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    : 'border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-white/[0.03] text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                }`}
              >
                {!allSelected && selectedSet.has('unassigned') && (
                  <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>Non rattachées</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
