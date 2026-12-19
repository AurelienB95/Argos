import {ChevronDown, Plus} from 'lucide-react';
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
}

export function ChannelSelector({
  channels,
  activeChannelId,
  onSelectChannel,
  onOpenCreateModal,
}: ChannelSelectorProps) {
  const activeChannel = channels.find((c) => c.id === activeChannelId) ?? null;

  return (
    <div className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <label
            htmlFor="active-channel-select"
            className="text-xs font-medium text-stone-500 dark:text-stone-400"
          >
            Canal actif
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
            aria-label="Sélectionner le canal actif"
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
  );
}
