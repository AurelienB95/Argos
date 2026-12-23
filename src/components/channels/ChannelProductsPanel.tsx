import {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Copy,
  Minus,
  Package,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ArgosSettings,
  Channel,
  ChannelProduct,
  ChannelProductInput,
  Product,
} from '../../types';
import type {DataSourceMode} from '../../hooks/useArgosData';
import {
  buildCategoryAssignBatch,
  buildCopyChannelProductsPlan,
  computeChannelPriceSummary,
  computeTransferStockAdjustment,
  formatCurrency,
  formatPercent,
  groupProductsByCategory,
} from '../../utils/analytics';

interface ChannelProductsPanelProps {
  channel: Channel;
  allChannels?: Channel[];
  products: Product[];
  channelProducts: ChannelProduct[];
  loading: boolean;
  error: string | null;
  onUpsertChannelProduct?: (
    input: ChannelProductInput,
    options?: {product?: Product | null; requireActiveOnCreate?: boolean}
  ) => Promise<ChannelProduct | null>;
  onBulkUpsertChannelProducts?: (inputs: ChannelProductInput[]) => Promise<ChannelProduct[]>;
  onRemoveChannelProduct?: (channelId: string, productId: string) => Promise<number | void>;
  onAdjustAtelierStock?: (deltas: Map<string, number>) => Promise<void>;
  settings: ArgosSettings;
  mode: DataSourceMode;
  onClose?: () => void;
}

type AssignmentFilter = 'all' | 'assigned' | 'unassigned';

export function ChannelProductsPanel({
  channel,
  allChannels = [],
  products,
  channelProducts,
  loading,
  error,
  onUpsertChannelProduct,
  onBulkUpsertChannelProducts,
  onRemoveChannelProduct,
  onAdjustAtelierStock,
  mode,
  onClose,
}: ChannelProductsPanelProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [assignmentFilter, setAssignmentFilter] = useState<AssignmentFilter>('all');
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(() => new Set());
  const [hasInitializedExpand, setHasInitializedExpand] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  // Copy from another channel panel state
  const [showCopyPanel, setShowCopyPanel] = useState(false);
  const [copySourceId, setCopySourceId] = useState<string>('');
  const [copyPrices, setCopyPrices] = useState(true);
  const [copyStock, setCopyStock] = useState(false);
  const [showInactiveAttached, setShowInactiveAttached] = useState(false);

  const activeProducts = useMemo(() => products.filter((p) => p.is_active), [products]);
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const otherChannelsWithProducts = useMemo(() => {
    const countByChannel = new Map<string, number>();
    for (const cp of channelProducts) {
      if (cp.is_listed === false) continue;
      const product = productById.get(cp.product_id);
      if (!product || !product.is_active) continue;
      countByChannel.set(cp.channel_id, (countByChannel.get(cp.channel_id) ?? 0) + 1);
    }
    return allChannels
      .filter((c) => c.id !== channel.id && (countByChannel.get(c.id) ?? 0) > 0)
      .map((c) => ({channel: c, activeCount: countByChannel.get(c.id) ?? 0}));
  }, [allChannels, channel.id, channelProducts, productById]);

  const assignedByProductId = useMemo(() => {
    const map = new Map<string, ChannelProduct>();
    for (const cp of channelProducts) {
      if (cp.channel_id === channel.id) {
        map.set(cp.product_id, cp);
      }
    }
    return map;
  }, [channelProducts, channel.id]);

  const inactiveAttachedRows = useMemo(() => {
    const rows: Array<{cp: ChannelProduct; product: Product}> = [];
    for (const cp of Array.from(assignedByProductId.values())) {
      const product = productById.get(cp.product_id);
      if (product && !product.is_active) {
        rows.push({cp, product});
      }
    }
    return rows.sort((a, b) => a.product.name.localeCompare(b.product.name, 'fr'));
  }, [assignedByProductId, productById]);

  const activeAssignedCount = useMemo(
    () => activeProducts.filter((p) => assignedByProductId.has(p.id)).length,
    [activeProducts, assignedByProductId]
  );

  const totalAllocatedUnits = useMemo(() => {
    let sum = 0;
    for (const cp of Array.from(assignedByProductId.values())) {
      sum += Math.max(0, Math.round(Number(cp.allocated_stock) || 0));
    }
    return sum;
  }, [assignedByProductId]);

  const filteredProducts = useMemo(() => {
    if (assignmentFilter === 'assigned') {
      return activeProducts.filter((p) => assignedByProductId.has(p.id));
    }
    if (assignmentFilter === 'unassigned') {
      return activeProducts.filter((p) => !assignedByProductId.has(p.id));
    }
    return activeProducts;
  }, [activeProducts, assignedByProductId, assignmentFilter]);

  const categoryGroups = useMemo(
    () => groupProductsByCategory(filteredProducts, searchQuery),
    [filteredProducts, searchQuery]
  );

  useEffect(() => {
    setSearchQuery('');
    setAssignmentFilter('all');
    setActionError(null);
    setActionNotice(null);
    setShowCopyPanel(false);
    setShowInactiveAttached(false);
    setHasInitializedExpand(false);
  }, [channel.id]);

  useEffect(() => {
    if (otherChannelsWithProducts.length > 0 && !otherChannelsWithProducts.some((o) => o.channel.id === copySourceId)) {
      setCopySourceId(otherChannelsWithProducts[0].channel.id);
    }
  }, [otherChannelsWithProducts, copySourceId]);

  useEffect(() => {
    if (hasInitializedExpand || loading) return;
    const allGroups = groupProductsByCategory(activeProducts);
    const categoriesWithAssigned = allGroups
      .filter((group) => group.products.some((p) => assignedByProductId.has(p.id)))
      .map((group) => group.category);

    if (categoriesWithAssigned.length > 0) {
      setExpandedCategories(new Set(categoriesWithAssigned));
    } else if (allGroups.length <= 3) {
      setExpandedCategories(new Set(allGroups.map((g) => g.category)));
    } else {
      setExpandedCategories(new Set());
    }
    setHasInitializedExpand(true);
  }, [activeProducts, assignedByProductId, hasInitializedExpand, loading]);

  const isSearching = searchQuery.trim().length > 0;
  const allVisibleExpanded =
    categoryGroups.length > 0 &&
    categoryGroups.every((group) => expandedCategories.has(group.category));

  function toggleCategory(category: string) {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(category)) {
        next.delete(category);
      } else {
        next.add(category);
      }
      return next;
    });
  }

  function handleToggleAllCategories() {
    if (allVisibleExpanded) {
      setExpandedCategories((prev) => {
        const next = new Set(prev);
        for (const group of categoryGroups) {
          next.delete(group.category);
        }
        return next;
      });
    } else {
      setExpandedCategories((prev) => {
        const next = new Set(prev);
        for (const group of categoryGroups) {
          next.add(group.category);
        }
        return next;
      });
    }
  }

  async function handleAssignProduct(product: Product) {
    if (!onUpsertChannelProduct) return;
    if (!product.is_active) {
      setActionError('Seul un produit actif peut être ajouté à un canal.');
      return;
    }
    setBusyKey(product.id);
    setActionError(null);
    setActionNotice(null);
    try {
      await onUpsertChannelProduct(
        {
          channel_id: channel.id,
          product_id: product.id,
          is_listed: true,
          override_price: null,
          allocated_stock: 0,
          last_restocked_at: null,
        },
        {product, requireActiveOnCreate: true}
      );
      setActionNotice(`« ${product.name} » affecté à ${channel.name}.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Impossible d’affecter cet article.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleAssignCategory(category: string, categoryProducts: Product[]) {
    const missing = buildCategoryAssignBatch(categoryProducts, channelProducts, channel.id);
    if (missing.length === 0) return;

    setBusyKey(`cat:${category}`);
    setActionError(null);
    setActionNotice(null);
    try {
      const inputs: ChannelProductInput[] = missing.map((product) => ({
        channel_id: channel.id,
        product_id: product.id,
        is_listed: true,
        override_price: null,
        allocated_stock: 0,
        last_restocked_at: null,
      }));
      if (onBulkUpsertChannelProducts) {
        await onBulkUpsertChannelProducts(inputs);
      } else if (onUpsertChannelProduct) {
        for (const product of missing) {
          await onUpsertChannelProduct(
            {
              channel_id: channel.id,
              product_id: product.id,
              is_listed: true,
              override_price: null,
              allocated_stock: 0,
              last_restocked_at: null,
            },
            {product, requireActiveOnCreate: true}
          );
        }
      }
      setExpandedCategories((prev) => {
        const next = new Set(prev);
        next.add(category);
        return next;
      });
      setActionNotice(
        `${missing.length} article${missing.length > 1 ? 's' : ''} de « ${category} » affecté${missing.length > 1 ? 's' : ''}.`
      );
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Impossible d’affecter cette catégorie.'
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleCopyFromChannel() {
    if (!copySourceId) return;
    const plan = buildCopyChannelProductsPlan(
      copySourceId,
      channel.id,
      channelProducts,
      products,
      {copyPrices, copyStock}
    );
    if (plan.items.length === 0) {
      setActionNotice(
        plan.skippedExisting > 0
          ? 'Tous les articles actifs de ce canal sont déjà présents ici.'
          : 'Aucun article actif à copier depuis ce canal.'
      );
      setShowCopyPanel(false);
      return;
    }

    setBusyKey('copy-channel');
    setActionError(null);
    setActionNotice(null);
    try {
      const atelierDeltas = new Map<string, number>();
      const finalizedInputs: ChannelProductInput[] = plan.items.map((item) => {
        const product = productById.get(item.product_id);
        if (copyStock && item.allocated_stock > 0 && product) {
          const adj = computeTransferStockAdjustment(product.stock, 0, item.allocated_stock);
          if (adj.atelierDelta !== 0) {
            // adjustAtelierStock expects +consumed / -restored
            atelierDeltas.set(product.id, -adj.atelierDelta);
          }
        }
        return item;
      });

      if (onBulkUpsertChannelProducts) {
        await onBulkUpsertChannelProducts(finalizedInputs);
      } else if (onUpsertChannelProduct) {
        for (const item of finalizedInputs) {
          await onUpsertChannelProduct(item, {
            product: productById.get(item.product_id) ?? null,
            requireActiveOnCreate: true,
          });
        }
      }

      if (atelierDeltas.size > 0 && onAdjustAtelierStock) {
        await onAdjustAtelierStock(atelierDeltas);
      }

      const sourceName =
        allChannels.find((c) => c.id === copySourceId)?.name ?? 'autre canal';
      const extraParts: string[] = [];
      if (plan.skippedExisting > 0) extraParts.push(`${plan.skippedExisting} déjà présent${plan.skippedExisting > 1 ? 's' : ''}`);
      if (plan.skippedInactive > 0) extraParts.push(`${plan.skippedInactive} inactif${plan.skippedInactive > 1 ? 's' : ''} ignoré${plan.skippedInactive > 1 ? 's' : ''}`);
      setActionNotice(
        `${finalizedInputs.length} article${finalizedInputs.length > 1 ? 's' : ''} copié${finalizedInputs.length > 1 ? 's' : ''} depuis « ${sourceName} »${extraParts.length > 0 ? ` (${extraParts.join(' · ')})` : ''}.`
      );
      setShowCopyPanel(false);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Copie impossible.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSetChannelStock(
    existing: ChannelProduct,
    product: Product,
    targetStock: number
  ) {
    if (!onUpsertChannelProduct) return;
    const safeTarget = Math.max(0, Math.round(targetStock));
    if (safeTarget === existing.allocated_stock) return;

    const adj = computeTransferStockAdjustment(
      product.stock,
      existing.allocated_stock,
      safeTarget
    );

    setBusyKey(existing.product_id);
    setActionError(null);
    setActionNotice(null);
    try {
      await onUpsertChannelProduct({
        channel_id: channel.id,
        product_id: existing.product_id,
        is_listed: existing.is_listed,
        override_price: existing.override_price,
        allocated_stock: adj.nextAllocatedStock,
        last_restocked_at:
          adj.deltaToChannel > 0 ? new Date().toISOString() : existing.last_restocked_at,
      });

      if (adj.atelierDelta !== 0 && onAdjustAtelierStock) {
        // adjustAtelierStock uses +consumed (decrements atelier), -restored (increments atelier)
        await onAdjustAtelierStock(new Map([[product.id, -adj.atelierDelta]]));
      }

      if (adj.shortAtelier) {
        setActionNotice(
          `Stock de « ${product.name} » mis à ${adj.nextAllocatedStock} (stock atelier ramené à 0).`
        );
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Impossible de mettre à jour le stock.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handlePriceChange(existing: ChannelProduct, rawValue: string) {
    if (!onUpsertChannelProduct) return;
    const trimmed = rawValue.trim();
    const parsed = trimmed ? Number.parseFloat(trimmed.replace(',', '.')) : null;
    if (trimmed && (!Number.isFinite(parsed) || (parsed as number) < 0)) {
      setActionError('Tarif spécifique invalide.');
      return;
    }

    const previous =
      existing.override_price !== null && existing.override_price !== undefined
        ? Number(existing.override_price)
        : null;
    if (previous === parsed) return;

    setBusyKey(existing.product_id);
    setActionError(null);
    setActionNotice(null);
    try {
      await onUpsertChannelProduct({
        channel_id: channel.id,
        product_id: existing.product_id,
        is_listed: existing.is_listed,
        override_price: parsed,
        allocated_stock: existing.allocated_stock,
        last_restocked_at: existing.last_restocked_at,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Impossible de mettre à jour le tarif.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRemoveProduct(product: Product) {
    if (!onRemoveChannelProduct) return;
    setBusyKey(product.id);
    setActionError(null);
    setActionNotice(null);
    try {
      const returned = await onRemoveChannelProduct(channel.id, product.id);
      const returnedQty = typeof returned === 'number' ? returned : 0;
      if (returnedQty > 0 && onAdjustAtelierStock) {
        await onAdjustAtelierStock(new Map([[product.id, -returnedQty]]));
        setActionNotice(
          `« ${product.name} » retiré (${returnedQty} unité${returnedQty > 1 ? 's' : ''} remise${returnedQty > 1 ? 's' : ''} en stock atelier).`
        );
      } else {
        setActionNotice(`« ${product.name} » retiré de ${channel.name}.`);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Impossible de retirer cet article.');
    } finally {
      setBusyKey(null);
    }
  }

  const displayedError = actionError ?? error;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-9 w-9 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-400 flex items-center justify-center shrink-0">
            <Package className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2
              id="channel-products-modal-title"
              className="text-base sm:text-lg font-semibold text-stone-900 dark:text-stone-50 truncate"
            >
              Articles affectés — {channel.name}
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
              {activeAssignedCount} actif{activeAssignedCount > 1 ? 's' : ''} affecté{activeAssignedCount > 1 ? 's' : ''} sur {activeProducts.length}
              <span aria-hidden="true"> · </span>
              {totalAllocatedUnits} unité{totalAllocatedUnits > 1 ? 's' : ''} en stock canal
              {channel.commission_rate > 0 ? (
                <>
                  <span aria-hidden="true"> · </span>
                  Commission {formatPercent(channel.commission_rate, 0)}
                </>
              ) : null}
              {mode === 'local' ? ' · Local' : ''}
            </p>
          </div>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer le gestionnaire d’articles"
            className="min-h-[40px] min-w-[40px] -mr-2 inline-flex items-center justify-center rounded-xl text-stone-500 hover:bg-stone-100 dark:hover:bg-white/[0.06] cursor-pointer shrink-0"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Quick Actions: Search + Copy from channel + Filter */}
      <div className="space-y-2.5">
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search
              className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              inputMode="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Rechercher un article, une catégorie ou un format..."
              aria-label="Rechercher un article ou une catégorie"
              className="w-full min-h-[42px] pl-9 pr-9 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Effacer la recherche"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>

          {otherChannelsWithProducts.length > 0 && (
            <button
              type="button"
              onClick={() => setShowCopyPanel((prev) => !prev)}
              aria-expanded={showCopyPanel}
              className={`min-h-[42px] px-3 inline-flex items-center justify-center gap-1.5 rounded-xl border text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                showCopyPanel
                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                  : 'border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-white/[0.03] text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/[0.06]'
              }`}
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Copier d’un canal</span>
            </button>
          )}
        </div>

        {showCopyPanel && otherChannelsWithProducts.length > 0 && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-50/60 dark:bg-amber-500/[0.07] p-3 space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <label
                htmlFor="copy-source-channel"
                className="text-xs font-medium text-stone-700 dark:text-stone-200 shrink-0"
              >
                Source :
              </label>
              <select
                id="copy-source-channel"
                value={copySourceId}
                onChange={(e) => setCopySourceId(e.target.value)}
                className="flex-1 min-h-[38px] px-2.5 rounded-lg border border-stone-300 dark:border-white/15 bg-white dark:bg-[#0d0e11] text-xs text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
              >
                {otherChannelsWithProducts.map(({channel: src, activeCount}) => (
                  <option key={src.id} value={src.id}>
                    {src.name} ({activeCount} article{activeCount > 1 ? 's' : ''})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-stone-700 dark:text-stone-300">
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={copyPrices}
                    onChange={(e) => setCopyPrices(e.target.checked)}
                    className="h-3.5 w-3.5 accent-amber-500 rounded"
                  />
                  <span>Reprendre les prix spécifiques</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={copyStock}
                    onChange={(e) => setCopyStock(e.target.checked)}
                    className="h-3.5 w-3.5 accent-amber-500 rounded"
                  />
                  <span>Allouer les mêmes quantités</span>
                </label>
              </div>

              <button
                type="button"
                disabled={busyKey === 'copy-channel'}
                onClick={() => void handleCopyFromChannel()}
                className="min-h-[34px] px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-stone-950 text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {busyKey === 'copy-channel' ? 'Copie...' : 'Importer'}
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="group"
            aria-label="Filtrer par affectation"
            className="inline-flex p-1 rounded-xl bg-stone-200/70 dark:bg-white/[0.06]"
          >
            {(
              [
                {id: 'all', label: `Tous (${activeProducts.length})`},
                {id: 'assigned', label: `Affectés (${activeAssignedCount})`},
                {
                  id: 'unassigned',
                  label: `Non affectés (${Math.max(0, activeProducts.length - activeAssignedCount)})`,
                },
              ] as const
            ).map((opt) => {
              const active = assignmentFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setAssignmentFilter(opt.id)}
                  aria-pressed={active}
                  className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-white text-stone-900 shadow-xs dark:bg-[#1e2128] dark:text-stone-50'
                      : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {categoryGroups.length > 1 && !isSearching && (
            <button
              type="button"
              onClick={handleToggleAllCategories}
              className="text-xs font-medium text-stone-600 dark:text-stone-400 hover:text-amber-700 dark:hover:text-amber-400 cursor-pointer whitespace-nowrap px-1"
            >
              {allVisibleExpanded ? 'Tout replier' : 'Tout déplier'}
            </button>
          )}
        </div>
      </div>

      {actionNotice && (
        <p
          role="status"
          className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20 rounded-lg px-3 py-2"
        >
          {actionNotice}
        </p>
      )}

      {displayedError && (
        <p
          role="alert"
          className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 rounded-lg px-3 py-2"
        >
          {displayedError}
        </p>
      )}

      {/* Collapsible Category List (Active products only) */}
      {loading ? (
        <p className="text-xs text-stone-500 dark:text-stone-400 py-6 text-center">
          Chargement des articles...
        </p>
      ) : categoryGroups.length === 0 ? (
        <p className="text-sm text-stone-500 dark:text-stone-400 py-6 text-center">
          Aucun article actif ne correspond à cette recherche.
        </p>
      ) : (
        <div className="space-y-2.5">
          {categoryGroups.map((group) => {
            const isExpanded = isSearching || expandedCategories.has(group.category);
            const assignedInGroup = group.products.filter((p) =>
              assignedByProductId.has(p.id)
            ).length;
            const missingInGroup = group.products.length - assignedInGroup;
            const catBusy = busyKey === `cat:${group.category}`;

            return (
              <section
                key={group.category}
                className="rounded-xl border border-stone-200 dark:border-white/[0.08] overflow-hidden"
              >
                <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-stone-50 dark:bg-white/[0.03]">
                  <button
                    type="button"
                    onClick={() => toggleCategory(group.category)}
                    aria-expanded={isExpanded}
                    className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left cursor-pointer"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {isExpanded ? (
                        <ChevronDown
                          className="h-4 w-4 text-stone-500 dark:text-stone-400 shrink-0"
                          aria-hidden="true"
                        />
                      ) : (
                        <ChevronRight
                          className="h-4 w-4 text-stone-500 dark:text-stone-400 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <span className="text-sm font-semibold text-stone-900 dark:text-stone-100 truncate">
                        {group.category}
                      </span>
                    </span>

                    <span className="text-xs tabular-nums shrink-0 text-stone-500 dark:text-stone-400">
                      {assignedInGroup > 0 ? (
                        <span className="font-medium text-amber-700 dark:text-amber-400">
                          {assignedInGroup}/{group.products.length} affecté{assignedInGroup > 1 ? 's' : ''}
                        </span>
                      ) : (
                        <span>
                          {group.products.length} article{group.products.length > 1 ? 's' : ''}
                        </span>
                      )}
                    </span>
                  </button>

                  {missingInGroup > 0 && assignmentFilter !== 'assigned' && (
                    <button
                      type="button"
                      disabled={catBusy}
                      onClick={() => void handleAssignCategory(group.category, group.products)}
                      className="min-h-[28px] px-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-800 dark:text-amber-300 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {catBusy ? 'Ajout...' : `Tout affecter (${missingInGroup})`}
                    </button>
                  )}
                </div>

                {isExpanded && (
                  <div className="divide-y divide-stone-200/70 dark:divide-white/[0.06] bg-white dark:bg-[#14161b]">
                    {group.products.map((product) => {
                      const existing = assignedByProductId.get(product.id);
                      const isBusy = busyKey === product.id;
                      const priceSummary = computeChannelPriceSummary(
                        product.sale_price,
                        existing?.override_price,
                        product.cost_price,
                        channel.commission_rate
                      );

                      return (
                        <div
                          key={product.id}
                          className={`px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                            existing ? 'bg-amber-50/40 dark:bg-amber-500/[0.05]' : ''
                          }`}
                        >
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                              {product.name}
                            </p>
                            <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                              {product.format ? `${product.format} · ` : ''}
                              Atelier {formatCurrency(priceSummary.basePrice)} · Stock atelier{' '}
                              <span className="font-medium text-stone-700 dark:text-stone-200">
                                {product.stock}
                              </span>
                            </p>
                            {existing && (
                              <p className="text-[11px] tabular-nums text-stone-600 dark:text-stone-300">
                                Prix canal{' '}
                                <span className="font-semibold text-amber-700 dark:text-amber-400">
                                  {formatCurrency(priceSummary.effectivePrice)}
                                </span>
                                {priceSummary.hasOverride && (
                                  <span className="ml-1 text-amber-700 dark:text-amber-400">
                                    ({priceSummary.diffAmount > 0 ? '+' : ''}
                                    {formatCurrency(priceSummary.diffAmount)} /{' '}
                                    {priceSummary.diffPercent > 0 ? '+' : ''}
                                    {formatPercent(priceSummary.diffPercent, 1)})
                                  </span>
                                )}
                                {priceSummary.commissionAmount > 0 && (
                                  <>
                                    <span aria-hidden="true"> · </span>
                                    <span>
                                      Com. −{formatCurrency(priceSummary.commissionAmount)}
                                    </span>
                                  </>
                                )}
                                <span aria-hidden="true"> · </span>
                                Marge nette {formatCurrency(priceSummary.netUnitMargin)} (
                                {formatPercent(priceSummary.netMarginRate, 0)})
                              </p>
                            )}
                          </div>

                          {existing ? (
                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <div className="relative">
                                <input
                                  key={`${existing.id}-${existing.override_price ?? ''}`}
                                  type="text"
                                  inputMode="decimal"
                                  disabled={isBusy}
                                  defaultValue={
                                    existing.override_price !== null
                                      ? String(existing.override_price)
                                      : ''
                                  }
                                  placeholder={priceSummary.basePrice.toFixed(2)}
                                  onBlur={(e) => void handlePriceChange(existing, e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.currentTarget.blur();
                                    }
                                  }}
                                  title="Tarif spécifique (laisser vide = tarif atelier · Entrée pour enregistrer)"
                                  aria-label={`Tarif spécifique pour ${product.name}`}
                                  className="w-20 min-h-[36px] rounded-lg border border-stone-300 dark:border-white/15 bg-white dark:bg-[#0d0e11] px-2 pr-5 py-1 text-xs font-mono text-right text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500/50 disabled:opacity-50"
                                />
                                <span
                                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] text-stone-400 pointer-events-none"
                                  aria-hidden="true"
                                >
                                  €
                                </span>
                              </div>

                              <div
                                className="inline-flex items-center rounded-lg border border-stone-300 dark:border-white/15 overflow-hidden bg-white dark:bg-[#0d0e11]"
                                title="Stock affecté à ce canal (transféré depuis l'atelier)"
                              >
                                <button
                                  type="button"
                                  disabled={isBusy || existing.allocated_stock <= 0}
                                  onClick={() =>
                                    void handleSetChannelStock(
                                      existing,
                                      product,
                                      existing.allocated_stock - 1
                                    )
                                  }
                                  className="min-h-[34px] min-w-[32px] inline-flex items-center justify-center hover:bg-stone-100 dark:hover:bg-white/10 disabled:opacity-40 cursor-pointer"
                                  aria-label={`Renvoyer 1 exemplaire de ${product.name} vers l’atelier`}
                                >
                                  <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                                <input
                                  key={`stock-${existing.id}-${existing.allocated_stock}`}
                                  type="number"
                                  min={0}
                                  step={1}
                                  disabled={isBusy}
                                  defaultValue={existing.allocated_stock}
                                  onBlur={(e) => {
                                    const parsed = parseInt(e.target.value, 10);
                                    if (!Number.isFinite(parsed) || parsed < 0) return;
                                    void handleSetChannelStock(existing, product, parsed);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.currentTarget.blur();
                                    }
                                  }}
                                  aria-label={`Stock canal pour ${product.name}`}
                                  className="w-11 min-h-[34px] bg-transparent text-xs font-mono font-semibold text-center tabular-nums text-stone-900 dark:text-stone-100 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                />
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleSetChannelStock(
                                      existing,
                                      product,
                                      existing.allocated_stock + 1
                                    )
                                  }
                                  className="min-h-[34px] min-w-[32px] inline-flex items-center justify-center hover:bg-stone-100 dark:hover:bg-white/10 disabled:opacity-40 cursor-pointer"
                                  aria-label={`Transférer 1 exemplaire de ${product.name} depuis l’atelier`}
                                >
                                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              </div>

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleRemoveProduct(product)}
                                aria-label={`Retirer ${product.name} de ce canal`}
                                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-stone-400 hover:text-red-600 dark:hover:text-red-400 rounded-lg hover:bg-red-50 dark:hover:bg-red-500/10 disabled:opacity-50 cursor-pointer"
                                title="Retirer de ce canal (rend le stock à l’atelier)"
                              >
                                <Trash2 className="w-4 h-4" aria-hidden="true" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleAssignProduct(product)}
                              className="self-start sm:self-auto min-h-[36px] px-3 inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-800 dark:text-amber-300 text-xs font-semibold disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                            >
                              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{isBusy ? 'Ajout...' : 'Affecter'}</span>
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Inactive products still attached to this channel (not auto-removed per user preference) */}
      {inactiveAttachedRows.length > 0 && (
        <section className="rounded-xl border border-stone-200 dark:border-white/[0.08] overflow-hidden">
          <button
            type="button"
            onClick={() => setShowInactiveAttached((prev) => !prev)}
            aria-expanded={showInactiveAttached}
            className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 bg-stone-50 dark:bg-white/[0.03] text-left cursor-pointer"
          >
            <span className="inline-flex items-center gap-2 text-xs font-medium text-stone-600 dark:text-stone-300">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
              <span>
                Produits inactifs encore rattachés ({inactiveAttachedRows.length}) — non vendables en caisse
              </span>
            </span>
            {showInactiveAttached ? (
              <ChevronDown className="h-4 w-4 text-stone-400 shrink-0" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-4 w-4 text-stone-400 shrink-0" aria-hidden="true" />
            )}
          </button>

          {showInactiveAttached && (
            <div className="divide-y divide-stone-200/70 dark:divide-white/[0.06] bg-white dark:bg-[#14161b]">
              {inactiveAttachedRows.map(({cp, product}) => {
                const isBusy = busyKey === product.id;
                return (
                  <div
                    key={cp.id}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-stone-600 dark:text-stone-300 truncate">
                        {product.name}
                      </p>
                      <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                        Inactif · Stock canal {cp.allocated_stock}
                        {cp.override_price !== null
                          ? ` · Tarif mémorisé ${formatCurrency(cp.override_price)}`
                          : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleRemoveProduct(product)}
                      className="min-h-[34px] px-2.5 inline-flex items-center gap-1 rounded-lg border border-stone-200 dark:border-white/10 text-xs text-stone-600 dark:text-stone-300 hover:text-red-600 dark:hover:text-red-400 hover:border-red-300 cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Retirer</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}