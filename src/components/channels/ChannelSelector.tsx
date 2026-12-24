import {Check, Plus} from 'lucide-react';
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
  const activeChannels = channels.filter((c) => c.is_active);
  const activeChannel =
    activeChannels.find((c) => c.id === activeChannelId) ?? activeChannels[0] ?? null;
  const showMultiFilter = Boolean(onToggleFilterChannel && onSelectAllFilterChannels);
  const activeChannelIdSet = new Set(activeChannels.map((c) => c.id));
  const visibleFilterIds = filterChannelIds.filter(
    (id) => id === 'unassigned' || activeChannelIdSet.has(id)
  );
  const allSelected = visibleFilterIds.length === 0;
  const selectedSet = new Set(visibleFilterIds);

  const filterSummary = allSelected
    ? 'Tous les canaux'
    : visibleFilterIds.length === 1
      ? visibleFilterIds[0] === 'unassigned'
        ? 'Non rattachées'
        : activeChannels.find((c) => c.id === visibleFilterIds[0])?.name ?? '1 canal'
      : `${visibleFilterIds.length} canaux sélectionnés`;

  return (
    <div className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-4 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-xs font-medium text-stone-500 dark:text-stone-400">
              Canal d’encaissement
            </span>
            {activeChannel ? (
              <>
                <span className="text-sm font-semibold text-stone-900 dark:text-stone-50">
                  {activeChannel.name}
                </span>
                <span className="text-xs text-amber-700 dark:text-amber-400 font-medium">
                  · {getChannelTypeLabel(activeChannel.type)}
                  {activeChannel.type === 'market' && activeChannel.stand_fee > 0
                    ? ` · Stand ${formatCurrency(activeChannel.stand_fee)}`
                    : ''}
                  {(activeChannel.type === 'consignment' || activeChannel.type === 'online') &&
                  activeChannel.commission_rate > 0
                    ? ` · Commission ${formatPercent(activeChannel.commission_rate, activeChannel.type === 'online' ? 2 : 0)}`
                    : ''}
                  {formatChannelDateRange(activeChannel)
                    ? ` · ${formatChannelDateRange(activeChannel)}`
                    : ''}
                </span>
              </>
            ) : (
              <span className="text-xs text-stone-500 dark:text-stone-400">
                Aucun canal actif
              </span>
            )}
          </div>

          <p className="text-xs text-stone-500 dark:text-stone-400">
            {activeChannel
              ? isFollowingActiveChannel
                ? 'Rattache vos nouvelles ventes et filtre les totaux ci-dessous.'
                : `Nouvelles ventes rattachées à ${activeChannel.name} (sélectionnez un seul canal pour en changer).`
              : 'Activez ou créez un canal pour rattacher vos nouvelles ventes.'}
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenCreateModal}
          className="inline-flex items-center justify-center gap-2 min-h-[40px] px-4 rounded-xl border border-stone-300 dark:border-white/15 bg-stone-50 dark:bg-white/[0.04] text-sm font-medium text-stone-900 dark:text-stone-100 hover:bg-stone-100 dark:hover:bg-white/[0.08] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Nouveau canal</span>
        </button>
      </div>

      {activeChannels.length > 0 && (
        <div className="pt-3 border-t border-stone-200/70 dark:border-white/[0.06] space-y-2">
          {showMultiFilter && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-stone-500 dark:text-stone-400">
                Canaux actifs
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
          )}

          <div
            role="group"
            aria-label="Sélectionner les canaux actifs"
            className="flex flex-wrap items-center gap-2"
          >
            {showMultiFilter && (
              <button
                type="button"
                onClick={onSelectAllFilterChannels}
                aria-pressed={allSelected}
                className={`min-h-[36px] px-3 inline-flex items-center gap-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  allSelected
                    ? 'border-amber-500/60 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    : 'border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-white/[0.03] text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                }`}
              >
                {allSelected && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                <span>Tous</span>
              </button>
            )}

            {activeChannels.map((channel) => {
              const selected = showMultiFilter
                ? !allSelected && selectedSet.has(channel.id)
                : activeChannel?.id === channel.id;
              return (
                <button
                  key={channel.id}
                  type="button"
                  onClick={() =>
                    showMultiFilter
                      ? onToggleFilterChannel?.(channel.id)
                      : onSelectChannel(channel.id)
                  }
                  aria-pressed={selected}
                  className={`min-h-[36px] px-3 inline-flex items-center gap-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer max-w-full ${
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

            {showMultiFilter && hasUnassignedSales && (
              <button
                type="button"
                onClick={() => onToggleFilterChannel?.('unassigned')}
                aria-pressed={!allSelected && selectedSet.has('unassigned')}
                className={`min-h-[36px] px-3 inline-flex items-center gap-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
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
