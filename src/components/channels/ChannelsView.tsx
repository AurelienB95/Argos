import {useEffect, useMemo, useState} from 'react';
import {
  Calendar,
  Check,
  Globe,
  Package,
  Pencil,
  Plus,
  Search,
  Store,
  Tag,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type {
  ArgosSettings,
  Channel,
  ChannelInput,
  ChannelProduct,
  ChannelProductInput,
  ChannelType,
  Product,
  Sale,
} from '../../types';
import type {DataSourceMode} from '../../hooks/useArgosData';
import {
  formatChannelDateRange,
  formatCurrency,
  formatPercent,
  getChannelTypeLabel,
  resolveSaleChannel,
  roundCurrency,
} from '../../utils/analytics';
import {ChannelModal} from './ChannelModal';
import {ChannelProductsPanel} from './ChannelProductsPanel';
import {ConfirmDialog} from '../common/ConfirmDialog';

interface ChannelsViewProps {
  channels: Channel[];
  sales: Sale[];
  activeChannelId: string | null;
  loading: boolean;
  products?: Product[];
  channelProducts?: ChannelProduct[];
  channelProductsLoading?: boolean;
  channelProductsError?: string | null;
  onUpsertChannelProduct?: (
    input: ChannelProductInput,
    options?: {product?: Product | null; requireActiveOnCreate?: boolean}
  ) => Promise<ChannelProduct | null>;
  onBulkUpsertChannelProducts?: (inputs: ChannelProductInput[]) => Promise<ChannelProduct[]>;
  onRemoveChannelProduct?: (channelId: string, productId: string) => Promise<number | void>;
  onAdjustAtelierStock?: (deltas: Map<string, number>) => Promise<void>;
  settings?: ArgosSettings;
  mode?: DataSourceMode;
  onSelectActiveChannel: (channelId: string) => void;
  onAddChannel: (input: ChannelInput) => Promise<Channel>;
  onEditChannel: (id: string, input: Partial<ChannelInput>) => Promise<Channel>;
  onDeleteChannel: (id: string) => Promise<void>;
}

type TypeFilter = 'all' | ChannelType;
type StatusFilter = 'all' | 'active' | 'inactive';

function getChannelIcon(type: ChannelType) {
  switch (type) {
    case 'market':
      return Tag;
    case 'consignment':
      return Store;
    case 'direct':
      return Zap;
    case 'online':
      return Globe;
  }
}

export function ChannelsView({
  channels,
  sales,
  activeChannelId,
  loading,
  products = [],
  channelProducts = [],
  channelProductsLoading = false,
  channelProductsError = null,
  onUpsertChannelProduct,
  onBulkUpsertChannelProducts,
  onRemoveChannelProduct,
  onAdjustAtelierStock,
  settings,
  mode = 'local',
  onSelectActiveChannel,
  onAddChannel,
  onEditChannel,
  onDeleteChannel,
}: ChannelsViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingChannel, setEditingChannel] = useState<Channel | null>(null);
  const [selectedProductsChannelId, setSelectedProductsChannelId] = useState<string | null>(null);
  const [deletingChannel, setDeletingChannel] = useState<Channel | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const selectedProductsChannel = useMemo(
    () =>
      selectedProductsChannelId
        ? channels.find((channel) => channel.id === selectedProductsChannelId) ?? null
        : null,
    [channels, selectedProductsChannelId]
  );

  useEffect(() => {
    if (!selectedProductsChannel) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSelectedProductsChannelId(null);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [selectedProductsChannel]);

  const statsByChannelId = useMemo(() => {
    const map = new Map<string, {saleCount: number; revenue: number}>();
    for (const sale of sales) {
      const resolved = resolveSaleChannel(sale, channels);
      if (!resolved) continue;
      const current = map.get(resolved.id) ?? {saleCount: 0, revenue: 0};
      current.saleCount += 1;
      current.revenue = roundCurrency(
        current.revenue + (Number.isFinite(sale.total_amount) ? sale.total_amount : 0)
      );
      map.set(resolved.id, current);
    }
    return map;
  }, [sales, channels]);

  const filteredChannels = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return [...channels]
      .filter((channel) => {
        if (typeFilter !== 'all' && channel.type !== typeFilter) return false;
        if (statusFilter === 'active' && !channel.is_active) return false;
        if (statusFilter === 'inactive' && channel.is_active) return false;
        if (query && !channel.name.toLowerCase().includes(query)) return false;
        return true;
      })
      .sort((a, b) => {
        if (a.is_active !== b.is_active) return a.is_active ? -1 : 1;
        const aDate = a.start_date ?? '';
        const bDate = b.start_date ?? '';
        if (aDate && bDate && aDate !== bDate) return bDate.localeCompare(aDate);
        if (aDate !== bDate) return aDate ? -1 : 1;
        return a.name.localeCompare(b.name, 'fr');
      });
  }, [channels, searchQuery, typeFilter, statusFilter]);

  const marketCount = channels.filter((c) => c.type === 'market').length;
  const activeCount = channels.filter((c) => c.is_active).length;

  function openCreateModal() {
    setEditingChannel(null);
    setActionError(null);
    setIsModalOpen(true);
  }

  function openEditModal(channel: Channel) {
    setEditingChannel(channel);
    setActionError(null);
    setIsModalOpen(true);
  }

  async function handleCreate(input: ChannelInput): Promise<Channel> {
    const created = await onAddChannel(input);
    setFeedback(`« ${created.name} » ajouté.`);
    return created;
  }

  async function handleUpdate(id: string, input: Partial<ChannelInput>): Promise<Channel> {
    const updated = await onEditChannel(id, input);
    setFeedback(`« ${updated.name} » mis à jour.`);
    return updated;
  }

  async function handleToggleActive(channel: Channel) {
    setTogglingId(channel.id);
    setActionError(null);
    try {
      const updated = await onEditChannel(channel.id, {is_active: !channel.is_active});
      setFeedback(
        `« ${updated.name} » ${updated.is_active ? 'activé' : 'désactivé'}.`
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Mise à jour impossible.');
    } finally {
      setTogglingId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deletingChannel) return;
    setDeleting(true);
    setActionError(null);
    try {
      const name = deletingChannel.name;
      await onDeleteChannel(deletingChannel.id);
      setDeletingChannel(null);
      setFeedback(`« ${name} » supprimé.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Suppression impossible.');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-stone-900 dark:text-stone-50">
            Canaux &amp; marchés
          </h1>
          <p className="mt-1.5 text-sm text-stone-600 dark:text-stone-400 tabular-nums">
            {channels.length} {channels.length > 1 ? 'canaux' : 'canal'}
            <span aria-hidden="true"> · </span>
            {marketCount} marché{marketCount > 1 ? 's' : ''}
            <span aria-hidden="true"> · </span>
            {activeCount} actif{activeCount > 1 ? 's' : ''}
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl bg-amber-500 text-stone-950 text-sm font-semibold hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Nouveau canal</span>
        </button>
      </div>

      {feedback && (
        <div
          role="status"
          className="flex items-center justify-between gap-4 rounded-xl border border-stone-200 dark:border-white/10 bg-white dark:bg-[#14161b] px-4 py-3 text-sm text-stone-800 dark:text-stone-200"
        >
          <span className="flex items-center gap-2">
            <Check className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
            {feedback}
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Fermer le message"
            className="text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-sm text-red-800 dark:text-red-200"
        >
          {actionError}
        </div>
      )}

      {/* Search & Filters */}
      <div className="flex flex-col lg:flex-row gap-3">
        <div className="relative flex-1">
          <Search
            className="h-4 w-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Rechercher un marché, dépôt-vente ou canal..."
            aria-label="Rechercher un canal"
            className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-stone-200 dark:border-white/10 bg-white dark:bg-[#14161b] text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
          />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div
            role="group"
            aria-label="Filtrer par type"
            className="inline-flex p-1 rounded-xl bg-stone-200/70 dark:bg-white/[0.06] shrink-0"
          >
            {(
              [
                {id: 'all', label: 'Tous'},
                {id: 'market', label: 'Marchés'},
                {id: 'consignment', label: 'Dépôt-vente'},
                {id: 'direct', label: 'Direct'},
                {id: 'online', label: 'En ligne'},
              ] as const
            ).map((option) => {
              const active = typeFilter === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setTypeFilter(option.id)}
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

          <div
            role="group"
            aria-label="Filtrer par statut"
            className="inline-flex p-1 rounded-xl bg-stone-200/70 dark:bg-white/[0.06] shrink-0"
          >
            {(
              [
                {id: 'all', label: 'Tous'},
                {id: 'active', label: 'Actifs'},
                {id: 'inactive', label: 'Inactifs'},
              ] as const
            ).map((option) => {
              const active = statusFilter === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setStatusFilter(option.id)}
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
        </div>
      </div>

      {/* Channels List */}
      <section className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] overflow-hidden">
        {loading ? (
          <div className="p-8 text-sm text-stone-500 dark:text-stone-400">
            Chargement des canaux...
          </div>
        ) : filteredChannels.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
              Aucun canal trouvé
            </p>
            <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
              Modifiez vos filtres ou créez un nouveau marché, dépôt-vente, canal direct ou en ligne.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-stone-200 dark:border-white/[0.07] text-xs font-medium text-stone-500 dark:text-stone-400">
                    <th className="py-3.5 pl-6 pr-4">Canal</th>
                    <th className="py-3.5 px-4">Dates</th>
                    <th className="py-3.5 px-4 text-right">Frais / Com.</th>
                    <th className="py-3.5 px-4 text-right">Ventes</th>
                    <th className="py-3.5 px-4 text-right">CA</th>
                    <th className="py-3.5 px-4">Statut</th>
                    <th className="py-3.5 pl-4 pr-6 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200/70 dark:divide-white/[0.06] text-sm">
                  {filteredChannels.map((channel) => {
                    const Icon = getChannelIcon(channel.type);
                    const dateLabel = formatChannelDateRange(channel);
                    const stats = statsByChannelId.get(channel.id) ?? {saleCount: 0, revenue: 0};
                    const isSelectedInCashier = activeChannelId === channel.id;
                    const isToggling = togglingId === channel.id;

                    return (
                      <tr
                        key={channel.id}
                        className="hover:bg-stone-50 dark:hover:bg-white/[0.02] transition-colors"
                      >
                        <td className="py-4 pl-6 pr-4">
                          <div className="flex items-center gap-3 min-w-0">
                            <div
                              className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 ${
                                isSelectedInCashier
                                  ? 'bg-amber-500/20 text-amber-700 dark:text-amber-400'
                                  : 'bg-stone-100 dark:bg-white/[0.05] text-stone-600 dark:text-stone-400'
                              }`}
                            >
                              <Icon className="h-4 w-4" aria-hidden="true" />
                            </div>
                            <div className="min-w-0">
                              <p className="font-medium text-stone-900 dark:text-stone-100 truncate">
                                {channel.name}
                              </p>
                              <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
                                {getChannelTypeLabel(channel.type)}
                                {isSelectedInCashier && (
                                  <span className="ml-1.5 text-amber-700 dark:text-amber-400 font-medium">
                                    · actif en Caisse
                                  </span>
                                )}
                              </p>
                            </div>
                          </div>
                        </td>

                        <td className="py-4 px-4 text-xs text-stone-600 dark:text-stone-400 font-mono tabular-nums whitespace-nowrap">
                          {dateLabel || <span className="font-sans text-stone-400 dark:text-stone-500">Sans dates</span>}
                        </td>

                        <td className="py-4 px-4 text-right font-mono tabular-nums text-xs text-stone-700 dark:text-stone-300 whitespace-nowrap">
                          {channel.type === 'market'
                            ? `Stand ${formatCurrency(channel.stand_fee)}`
                            : channel.type === 'consignment'
                              ? formatPercent(channel.commission_rate, 0)
                              : channel.type === 'online' && channel.commission_rate > 0
                                ? formatPercent(channel.commission_rate, 2)
                                : '—'}
                        </td>

                        <td className="py-4 px-4 text-right font-mono tabular-nums text-stone-600 dark:text-stone-400">
                          {stats.saleCount}
                        </td>

                        <td className="py-4 px-4 text-right font-mono tabular-nums font-medium text-stone-900 dark:text-stone-100 whitespace-nowrap">
                          {formatCurrency(stats.revenue)}
                        </td>

                        <td className="py-4 px-4">
                          <button
                            type="button"
                            disabled={isToggling}
                            onClick={() => void handleToggleActive(channel)}
                            className={`text-xs font-medium cursor-pointer hover:underline disabled:opacity-50 ${
                              channel.is_active
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-stone-500 dark:text-stone-400'
                            }`}
                          >
                            {channel.is_active ? 'Actif' : 'Inactif'}
                          </button>
                        </td>

                        <td className="py-4 pl-4 pr-6 text-right">
                          <div className="inline-flex items-center gap-1">
                            {!isSelectedInCashier && (
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectActiveChannel(channel.id);
                                  setFeedback(`« ${channel.name} » sélectionné pour la Caisse.`);
                                }}
                                title="Sélectionner comme canal actif en Caisse"
                                className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-white/[0.06] cursor-pointer whitespace-nowrap"
                              >
                                Utiliser
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setSelectedProductsChannelId(channel.id)}
                              aria-label={`Gérer les articles de « ${channel.name} »`}
                              title="Gérer les articles, tarifs et stocks"
                              className={`min-h-[36px] px-2.5 inline-flex items-center gap-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                                selectedProductsChannelId === channel.id
                                  ? 'border-stone-900 bg-stone-900 text-white dark:border-amber-400/50 dark:bg-amber-500/15 dark:text-amber-300'
                                  : 'border-stone-200 dark:border-white/10 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/[0.06]'
                              }`}
                            >
                              <Package className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>Articles</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(channel)}
                              aria-label={`Modifier « ${channel.name} »`}
                              className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100 hover:bg-stone-100 dark:hover:bg-white/[0.06] cursor-pointer"
                            >
                              <Pencil className="h-4 w-4" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingChannel(channel)}
                              aria-label={`Supprimer « ${channel.name} »`}
                              className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-stone-500 hover:text-red-600 dark:text-stone-400 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-stone-200/70 dark:divide-white/[0.06]">
              {filteredChannels.map((channel) => {
                const Icon = getChannelIcon(channel.type);
                const dateLabel = formatChannelDateRange(channel);
                const stats = statsByChannelId.get(channel.id) ?? {saleCount: 0, revenue: 0};
                const isSelectedInCashier = activeChannelId === channel.id;
                const isToggling = togglingId === channel.id;

                return (
                  <div key={channel.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div
                          className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                            isSelectedInCashier
                              ? 'bg-amber-500/20 text-amber-700 dark:text-amber-400'
                              : 'bg-stone-100 dark:bg-white/[0.05] text-stone-600 dark:text-stone-400'
                          }`}
                        >
                          <Icon className="h-4 w-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                            {channel.name}
                          </p>
                          <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
                            {getChannelTypeLabel(channel.type)}
                            <span aria-hidden="true"> · </span>
                            <button
                              type="button"
                              disabled={isToggling}
                              onClick={() => void handleToggleActive(channel)}
                              className={`cursor-pointer ${
                                channel.is_active
                                  ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                  : 'text-stone-500 dark:text-stone-400'
                              }`}
                            >
                              {channel.is_active ? 'Actif' : 'Inactif'}
                            </button>
                            {isSelectedInCashier && (
                              <span className="text-amber-700 dark:text-amber-400 font-medium">
                                {' · '}Caisse
                              </span>
                            )}
                          </p>
                        </div>
                      </div>
                      <p className="font-mono tabular-nums text-sm font-semibold text-stone-900 dark:text-stone-100 shrink-0">
                        {formatCurrency(stats.revenue)}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-600 dark:text-stone-400">
                      <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                        <Calendar className="h-3.5 w-3.5 text-stone-400" aria-hidden="true" />
                        <span>{dateLabel || 'Sans dates'}</span>
                      </span>
                      <span className="font-mono tabular-nums">
                        {stats.saleCount} vente{stats.saleCount > 1 ? 's' : ''}
                        {channel.type === 'market'
                          ? ` · Stand ${formatCurrency(channel.stand_fee)}`
                          : channel.type === 'consignment'
                            ? ` · Com. ${formatPercent(channel.commission_rate, 0)}`
                            : channel.type === 'online' && channel.commission_rate > 0
                              ? ` · Com. ${formatPercent(channel.commission_rate, 2)}`
                              : ''}
                      </span>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-1">
                      {!isSelectedInCashier && (
                        <button
                          type="button"
                          onClick={() => {
                            onSelectActiveChannel(channel.id);
                            setFeedback(`« ${channel.name} » sélectionné pour la Caisse.`);
                          }}
                          className="mr-auto min-h-[40px] px-3 rounded-lg border border-stone-200 dark:border-white/10 text-xs font-medium text-stone-700 dark:text-stone-200 cursor-pointer"
                        >
                          Utiliser en Caisse
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedProductsChannelId(channel.id)}
                        aria-label={`Gérer les articles de « ${channel.name} »`}
                        className={`inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                          selectedProductsChannelId === channel.id
                            ? 'border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                            : 'border-stone-200 dark:border-white/10 text-stone-700 dark:text-stone-200'
                        }`}
                      >
                        <Package className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Articles</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(channel)}
                        className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-lg border border-stone-200 dark:border-white/10 text-xs font-medium text-stone-700 dark:text-stone-200 cursor-pointer"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Modifier</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingChannel(channel)}
                        aria-label={`Supprimer « ${channel.name} »`}
                        className="inline-flex items-center justify-center min-h-[40px] min-w-[40px] rounded-lg border border-stone-200 dark:border-white/10 text-stone-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      {selectedProductsChannel && settings && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="channel-products-modal-title"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setSelectedProductsChannelId(null);
            }
          }}
        >
          <div className="w-full sm:max-w-2xl rounded-t-3xl sm:rounded-2xl border border-stone-200 dark:border-white/10 bg-white dark:bg-[#14161b] p-5 sm:p-6 max-h-[90vh] overflow-y-auto">
            <ChannelProductsPanel
              channel={selectedProductsChannel}
              allChannels={channels}
              products={products}
              channelProducts={channelProducts}
              loading={channelProductsLoading}
              error={channelProductsError}
              onUpsertChannelProduct={onUpsertChannelProduct}
              onBulkUpsertChannelProducts={onBulkUpsertChannelProducts}
              onRemoveChannelProduct={onRemoveChannelProduct}
              onAdjustAtelierStock={onAdjustAtelierStock}
              settings={settings}
              mode={mode}
              onClose={() => setSelectedProductsChannelId(null)}
            />
          </div>
        </div>
      )}

      <ChannelModal
        open={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setEditingChannel(null);
        }}
        onCreate={handleCreate}
        onUpdate={handleUpdate}
        editingChannel={editingChannel}
      />

      <ConfirmDialog
        open={Boolean(deletingChannel)}
        title="Supprimer ce canal ?"
        description={
          deletingChannel
            ? `« ${deletingChannel.name} » sera retiré de la liste des canaux. Les ventes déjà enregistrées seront conservées.`
            : ''
        }
        confirmLabel="Supprimer"
        cancelLabel="Annuler"
        destructive
        busy={deleting}
        onCancel={() => {
          if (!deleting) setDeletingChannel(null);
        }}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
