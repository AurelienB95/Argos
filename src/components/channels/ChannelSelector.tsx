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
}

export function ChannelSelector({
  channels,
  activeChannelId,
  onSelectChannel,
  onOpenCreateModal,
}: ChannelSelectorProps) {
  const activeChannels = channels.filter((c) => c.is_active);
  const activeChannel =
    activeChannels.find((c) => c.id === activeChannelId) ?? activeChannels[0] ?? null;

  const metaParts: string[] = [];
  if (activeChannel) {
    metaParts.push(getChannelTypeLabel(activeChannel.type));
    if (activeChannel.type === 'market' && activeChannel.stand_fee > 0) {
      metaParts.push(`Stand ${formatCurrency(activeChannel.stand_fee)}`);
    }
    if (
      (activeChannel.type === 'consignment' || activeChannel.type === 'online') &&
      activeChannel.commission_rate > 0
    ) {
      metaParts.push(
        `Com. ${formatPercent(activeChannel.commission_rate, activeChannel.type === 'online' ? 2 : 0)}`
      );
    }
    const dateRange = formatChannelDateRange(activeChannel);
    if (dateRange) metaParts.push(dateRange);
  }

  return (
    <div className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] px-3.5 py-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label="Choisir le canal actif"
          className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0"
        >
          {activeChannels.length === 0 ? (
            <span className="text-xs text-stone-500 dark:text-stone-400">
              Aucun canal actif — créez-en un pour encaisser.
            </span>
          ) : (
            activeChannels.map((channel) => {
              const selected = activeChannel?.id === channel.id;
              return (
                <button
                  key={channel.id}
                  type="button"
                  onClick={() => onSelectChannel(channel.id)}
                  aria-pressed={selected}
                  className={`min-h-[36px] px-3 inline-flex items-center gap-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer max-w-full ${
                    selected
                      ? 'border-stone-900 bg-stone-900 text-white dark:border-stone-100 dark:bg-stone-100 dark:text-stone-950'
                      : 'border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-white/[0.03] text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-white/[0.08]'
                  }`}
                >
                  {selected && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                  <span className="truncate">{channel.name}</span>
                </button>
              );
            })
          )}
        </div>

        <button
          type="button"
          onClick={onOpenCreateModal}
          aria-label="Nouveau canal"
          title="Nouveau canal"
          className="inline-flex items-center justify-center gap-1 min-h-[36px] px-2.5 rounded-lg border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-white/[0.03] text-xs font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/[0.08] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Canal</span>
        </button>
      </div>

      {activeChannel && metaParts.length > 0 && (
        <p className="text-[11px] text-stone-500 dark:text-stone-400 truncate">
          {metaParts.join(' · ')}
        </p>
      )}
    </div>
  );
}
