import {useEffect, useMemo, useRef, useState} from 'react';
import {
  Banknote,
  Check,
  ChevronDown,
  ChevronRight,
  CreditCard,
  LayoutGrid,
  List,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Channel,
  ChannelInput,
  ChannelProduct,
  NewSalePayload,
  PaymentMethod,
  Product,
  Sale,
  SalesViewMode,
  TabId,
  UpdateSalePayload,
} from '../../types';
import {loadSalesViewMode, saveSalesViewMode} from '../../services/storage';
import {
  computeMultiChannelLiveStats,
  computeSaleMarginBreakdown,
  computeSaleStockPlan,
  filterProductsForChannel,
  filterSalesByChannels,
  formatCurrency,
  formatDateTime,
  getChannelTypeLabel,
  groupProductsByCategory,
  resolveSaleChannel,
  roundCurrency,
} from '../../utils/analytics';
import {ChannelSelector} from '../channels/ChannelSelector';
import {ChannelModal} from '../channels/ChannelModal';
import {ConfirmDialog} from '../common/ConfirmDialog';
import {EditSaleModal} from '../control/EditSaleModal';

interface SalesViewProps {
  products: Product[];
  sales: Sale[];
  channels: Channel[];
  channelProducts?: ChannelProduct[];
  activeChannelId: string | null;
  onSelectChannel: (channelId: string | null) => void;
  onAddChannel: (input: ChannelInput) => Promise<Channel>;
  onAddSale: (payload: NewSalePayload) => Promise<Sale>;
  onEditSale: (id: string, payload: UpdateSalePayload) => Promise<Sale>;
  onDeleteSale: (id: string) => Promise<void>;
  onNavigate: (tab: TabId) => void;
}

type PaymentFilter = 'all' | PaymentMethod;

interface SaleUndoToast {
  saleId: string;
  label: string;
  warning?: string;
}

export function SalesView({
  products,
  sales,
  channels,
  channelProducts = [],
  activeChannelId,
  onSelectChannel,
  onAddChannel,
  onAddSale,
  onEditSale,
  onDeleteSale,
  onNavigate,
}: SalesViewProps) {
  const activeProducts = useMemo(() => products.filter((p) => p.is_active), [products]);
  const activeChannels = useMemo(() => channels.filter((c) => c.is_active), [channels]);
  const activeChannel = useMemo(
    () =>
      activeChannels.find((c) => c.id === activeChannelId) ?? activeChannels[0] ?? null,
    [activeChannels, activeChannelId]
  );

  const [isChannelModalOpen, setIsChannelModalOpen] = useState(false);
  const [viewMode, setViewModeState] = useState<SalesViewMode>(() => loadSalesViewMode());
  const [quickBusyKey, setQuickBusyKey] = useState<string | null>(null);
  const [showAllCatalog, setShowAllCatalog] = useState(false);
  const [productSearch, setProductSearch] = useState('');
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(() => new Set());

  const [attachingSaleId, setAttachingSaleId] = useState<string | null>(null);
  const [undoToast, setUndoToast] = useState<SaleUndoToast | null>(null);
  const [undoing, setUndoing] = useState(false);
  const undoTimerRef = useRef<number | null>(null);

  const [historyFilter, setHistoryFilter] = useState<PaymentFilter>('all');
  const [saleToEdit, setSaleToEdit] = useState<Sale | null>(null);
  const [saleToDelete, setSaleToDelete] = useState<Sale | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const attachingSale = useMemo(
    () => (attachingSaleId ? sales.find((s) => s.id === attachingSaleId) ?? null : null),
    [attachingSaleId, sales]
  );

  useEffect(() => {
    if (attachingSaleId && !attachingSale) {
      setAttachingSaleId(null);
    }
  }, [attachingSaleId, attachingSale]);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current !== null) {
        window.clearTimeout(undoTimerRef.current);
      }
    };
  }, []);

  function showUndoToast(toast: SaleUndoToast) {
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
    }
    setUndoToast(toast);
    undoTimerRef.current = window.setTimeout(() => {
      setUndoToast(null);
      undoTimerRef.current = null;
    }, 7000);
  }

  function dismissUndoToast() {
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    setUndoToast(null);
  }

  const channelProductScope = useMemo(
    () =>
      filterProductsForChannel(
        products,
        activeChannel?.id ?? null,
        channelProducts,
        sales,
        channels,
        {showAll: showAllCatalog}
      ),
    [products, activeChannel, channelProducts, sales, channels, showAllCatalog]
  );

  const productCategoryGroups = useMemo(
    () => groupProductsByCategory(channelProductScope.products, productSearch),
    [channelProductScope.products, productSearch]
  );

  const visibleProductCount = useMemo(
    () => productCategoryGroups.reduce((sum, group) => sum + group.products.length, 0),
    [productCategoryGroups]
  );

  const isSearchingProducts = productSearch.trim().length > 0;
  const allProductCategoriesCollapsed =
    productCategoryGroups.length > 0 &&
    productCategoryGroups.every((group) => collapsedCategories.has(group.category));

  function getEffectiveProductPrice(product: Product): number {
    const override = channelProductScope.overridePriceByProductId.get(product.id);
    return override !== undefined ? override : product.sale_price;
  }

  function toggleProductCategory(category: string) {
    setCollapsedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(category)) {
        next.delete(category);
      } else {
        next.add(category);
      }
      return next;
    });
  }

  function handleToggleAllProductCategories() {
    if (allProductCategoriesCollapsed) {
      setCollapsedCategories(new Set());
    } else {
      setCollapsedCategories(new Set(productCategoryGroups.map((group) => group.category)));
    }
  }

  const activeChannelFilterIds = useMemo(
    () => (activeChannel ? [activeChannel.id] : []),
    [activeChannel]
  );

  const channelFilteredSales = useMemo(
    () => filterSalesByChannels(sales, activeChannelFilterIds, channels),
    [sales, activeChannelFilterIds, channels]
  );

  const channelLiveStats = useMemo(
    () => computeMultiChannelLiveStats(sales, activeChannelFilterIds, channels),
    [sales, activeChannelFilterIds, channels]
  );

  function handleSelectActiveChannel(channelId: string | null) {
    onSelectChannel(channelId);
    setShowAllCatalog(false);
    setAttachingSaleId(null);
  }

  function setViewMode(nextMode: SalesViewMode) {
    setViewModeState(nextMode);
    saveSalesViewMode(nextMode);
  }

  const filteredHistory = useMemo(() => {
    if (historyFilter === 'all') return channelFilteredSales.slice(0, 12);
    return channelFilteredSales.filter((sale) => sale.payment_method === historyFilter).slice(0, 12);
  }, [channelFilteredSales, historyFilter]);

  async function handleQuickSale(product: Product, method: PaymentMethod) {
    if (!product.is_active) {
      setErrorBanner(`Impossible de vendre « ${product.name} » : ce produit est inactif.`);
      return;
    }
    const busyKey = `${product.id}:${method}`;
    setQuickBusyKey(busyKey);
    setErrorBanner(null);
    setFeedback(null);

    const resolvedEventName = activeChannel?.name || null;
    const effectivePrice = getEffectiveProductPrice(product);
    const quickItems = [
      {
        product_id: product.id,
        product_name: product.name,
        quantity: 1,
        unit_price: effectivePrice,
        unit_cost: product.cost_price,
      },
    ];
    const stockPlan = computeSaleStockPlan(
      quickItems,
      activeChannel?.id ?? null,
      products,
      channelProducts
    );

    try {
      const recorded = await onAddSale({
        payment_method: method,
        channel_id: activeChannel?.id ?? null,
        event_name: resolvedEventName,
        items: quickItems,
      });
      const warning =
        stockPlan.warnings.length > 0
          ? `Stock ${stockPlan.warnings[0].pool === 'channel' ? 'canal' : 'atelier'} épuisé (ramené à 0)`
          : undefined;
      showUndoToast({
        saleId: recorded.id,
        label: `${recorded.pendingSync ? 'En file hors-ligne' : 'Vendu'} : 1× ${product.name} · ${formatCurrency(effectivePrice)} (${method})`,
        warning,
      });
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Erreur lors de l’encaissement rapide.'
      );
    } finally {
      setQuickBusyKey(null);
    }
  }

  async function handleAttachProductToSale(product: Product) {
    if (!attachingSale) return;
    if (!product.is_active) {
      setErrorBanner(`Impossible d’ajouter « ${product.name} » : ce produit est inactif.`);
      return;
    }

    const busyKey = `attach:${product.id}`;
    setQuickBusyKey(busyKey);
    setErrorBanner(null);
    setFeedback(null);

    const targetChannelId = attachingSale.channel_id ?? activeChannel?.id ?? null;
    const override = targetChannelId
      ? channelProducts.find(
          (cp) => cp.channel_id === targetChannelId && cp.product_id === product.id
        )?.override_price
      : null;
    const effectivePrice =
      override !== null && override !== undefined ? override : product.sale_price;

    const existingItems = attachingSale.items.map((item) => ({
      product_id: item.product_id,
      product_name: item.product_name,
      quantity: item.quantity,
      unit_price: item.unit_price,
      unit_cost: item.unit_cost,
    }));

    const matchingIdx = existingItems.findIndex(
      (item) =>
        item.product_id === product.id &&
        roundCurrency(item.unit_price) === roundCurrency(effectivePrice)
    );
    const nextItems =
      matchingIdx >= 0
        ? existingItems.map((item, idx) =>
            idx === matchingIdx ? {...item, quantity: item.quantity + 1} : item
          )
        : [
            ...existingItems,
            {
              product_id: product.id,
              product_name: product.name,
              quantity: 1,
              unit_price: effectivePrice,
              unit_cost: product.cost_price,
            },
          ];

    try {
      const updated = await onEditSale(attachingSale.id, {
        payment_method: attachingSale.payment_method,
        channel_id: attachingSale.channel_id ?? null,
        event_name: attachingSale.event_name ?? null,
        created_at: attachingSale.created_at,
        items: nextItems,
      });
      setFeedback(
        `« ${product.name} » ajouté au ticket (${formatCurrency(updated.total_amount)} · ${updated.payment_method}).`
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Impossible d’ajouter l’article au ticket.'
      );
    } finally {
      setQuickBusyKey(null);
    }
  }

  async function handleUndoSale() {
    if (!undoToast || undoing) return;
    setUndoing(true);
    setErrorBanner(null);
    try {
      const saleId = undoToast.saleId;
      await onDeleteSale(saleId);
      if (attachingSaleId === saleId) {
        setAttachingSaleId(null);
      }
      dismissUndoToast();
      setFeedback('Vente annulée et stock rétabli.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Annulation impossible.');
    } finally {
      setUndoing(false);
    }
  }

  async function handleConfirmDelete() {
    if (!saleToDelete) return;
    setDeleting(true);
    setErrorBanner(null);
    try {
      const deletedId = saleToDelete.id;
      await onDeleteSale(deletedId);
      if (attachingSaleId === deletedId) setAttachingSaleId(null);
      if (undoToast?.saleId === deletedId) dismissUndoToast();
      setSaleToDelete(null);
      setFeedback('Vente supprimée et stock rétabli.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Suppression impossible.');
    } finally {
      setDeleting(false);
    }
  }

  const attachingItemCount = attachingSale
    ? attachingSale.items.reduce((sum, i) => sum + (i.quantity > 0 ? i.quantity : 0), 0)
    : 0;

  return (
    <div className="space-y-4">
      {/* Compact Active Channel Selector */}
      <ChannelSelector
        channels={activeChannels}
        activeChannelId={activeChannel?.id ?? null}
        onSelectChannel={handleSelectActiveChannel}
        onOpenCreateModal={() => setIsChannelModalOpen(true)}
      />

      {/* Compact Real-time Recap Strip for Active Channel */}
      <section
        aria-label={
          activeChannel ? `Récapitulatif en direct — ${activeChannel.name}` : 'Récapitulatif en direct'
        }
        className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] grid grid-cols-2 sm:grid-cols-4 sm:divide-x divide-stone-200/80 dark:divide-white/[0.07]"
      >
        <div className="px-3.5 py-2.5 border-b border-r sm:border-b-0 sm:border-r-0 border-stone-200/80 dark:border-white/[0.07] min-w-0">
          <p className="text-[11px] font-medium text-stone-500 dark:text-stone-400 truncate">
            {activeChannel ? `CA · ${activeChannel.name}` : 'CA total'}
          </p>
          <p className="mt-0.5 font-mono tabular-nums text-base sm:text-lg font-semibold text-stone-900 dark:text-stone-50">
            {formatCurrency(channelLiveStats.revenue)}
          </p>
        </div>

        <div className="px-3.5 py-2.5 border-b sm:border-b-0 border-stone-200/80 dark:border-white/[0.07]">
          <p className="text-[11px] font-medium text-stone-500 dark:text-stone-400">CB</p>
          <p className="mt-0.5 font-mono tabular-nums text-base sm:text-lg font-semibold text-stone-900 dark:text-stone-50">
            {formatCurrency(channelLiveStats.cardTotal)}
          </p>
        </div>

        <div className="px-3.5 py-2.5 border-r sm:border-r-0 border-stone-200/80 dark:border-white/[0.07]">
          <p className="text-[11px] font-medium text-stone-500 dark:text-stone-400">Espèces</p>
          <p className="mt-0.5 font-mono tabular-nums text-base sm:text-lg font-semibold text-stone-900 dark:text-stone-50">
            {formatCurrency(channelLiveStats.cashTotal)}
          </p>
        </div>

        <div className="px-3.5 py-2.5">
          <p className="text-[11px] font-medium text-stone-500 dark:text-stone-400">Articles</p>
          <p className="mt-0.5 font-mono tabular-nums text-base sm:text-lg font-semibold text-stone-900 dark:text-stone-50">
            {channelLiveStats.itemCount}
            <span className="ml-1.5 text-[11px] font-normal text-stone-500 dark:text-stone-400">
              ({channelLiveStats.saleCount} ticket{channelLiveStats.saleCount > 1 ? 's' : ''})
            </span>
          </p>
        </div>
      </section>

      {/* Active multi-article attach banner */}
      {attachingSale && (
        <div
          role="region"
          aria-label="Ajout d'articles à la vente en cours"
          className="sticky top-14 lg:top-4 z-20 rounded-2xl border border-amber-500/60 bg-amber-50/95 dark:bg-[#1e1a12]/95 backdrop-blur-md px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-md"
        >
          <div className="min-w-0">
            <p className="text-sm font-semibold text-stone-900 dark:text-stone-50">
              Ajout au ticket {attachingSale.payment_method} ·{' '}
              <span className="font-mono tabular-nums">{formatCurrency(attachingSale.total_amount)}</span>
              <span className="ml-1.5 text-xs font-normal text-stone-600 dark:text-stone-300">
                ({attachingItemCount} article{attachingItemCount > 1 ? 's' : ''})
              </span>
            </p>
            <p className="text-xs text-stone-600 dark:text-stone-400 truncate">
              Touchez un article ci-dessous pour l’ajouter à ce même paiement.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSaleToEdit(attachingSale)}
              className="min-h-[38px] px-3 rounded-xl border border-stone-300 dark:border-white/15 bg-white dark:bg-[#14161b] text-xs font-medium text-stone-800 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/[0.06] cursor-pointer whitespace-nowrap"
            >
              Détails / Remise
            </button>
            <button
              type="button"
              onClick={() => setAttachingSaleId(null)}
              className="min-h-[38px] px-4 rounded-xl bg-amber-500 text-stone-950 text-xs font-semibold hover:bg-amber-400 transition-colors cursor-pointer whitespace-nowrap"
            >
              Terminer
            </button>
          </div>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className="flex items-center justify-between gap-4 rounded-xl border border-stone-200 dark:border-white/10 bg-white dark:bg-[#14161b] px-4 py-2.5 text-sm text-stone-800 dark:text-stone-100"
        >
          <span className="flex items-center gap-2 min-w-0">
            <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
            <span className="truncate">{feedback}</span>
          </span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Fermer la confirmation"
            className="text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer shrink-0"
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

      {/* Full-Width Product Catalog */}
      <section aria-labelledby="picker-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="picker-heading"
            className="text-sm font-semibold text-stone-700 dark:text-stone-300"
          >
            {activeChannel && channelProductScope.isRestrictedToChannel
              ? `Articles du canal (${visibleProductCount})`
              : `Articles actifs (${visibleProductCount})`}
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            {activeChannel && (
              <div
                role="group"
                aria-label="Périmètre des articles affichés"
                className="inline-flex p-1 rounded-xl bg-stone-200/70 dark:bg-white/[0.06] shrink-0"
              >
                <button
                  type="button"
                  onClick={() => setShowAllCatalog(false)}
                  aria-pressed={!showAllCatalog}
                  className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    !showAllCatalog
                      ? 'bg-white text-stone-900 shadow-xs dark:bg-[#1e2128] dark:text-stone-50'
                      : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                  }`}
                >
                  Canal ({channelProductScope.channelEligibleCount})
                </button>
                <button
                  type="button"
                  onClick={() => setShowAllCatalog(true)}
                  aria-pressed={showAllCatalog}
                  className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    showAllCatalog
                      ? 'bg-white text-stone-900 shadow-xs dark:bg-[#1e2128] dark:text-stone-50'
                      : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                  }`}
                >
                  Tout ({activeProducts.length})
                </button>
              </div>
            )}

            <div
              role="group"
              aria-label="Mode d'affichage des articles"
              className="inline-flex p-1 rounded-xl bg-stone-200/70 dark:bg-white/[0.06] shrink-0"
            >
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                aria-pressed={viewMode === 'cards'}
                className={`min-h-[32px] px-2.5 inline-flex items-center gap-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  viewMode === 'cards'
                    ? 'bg-white text-stone-900 shadow-xs dark:bg-[#1e2128] dark:text-stone-50'
                    : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Cartes</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                aria-pressed={viewMode === 'list'}
                className={`min-h-[32px] px-2.5 inline-flex items-center gap-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  viewMode === 'list'
                    ? 'bg-white text-stone-900 shadow-xs dark:bg-[#1e2128] dark:text-stone-50'
                    : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                }`}
              >
                <List className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Liste</span>
              </button>
            </div>
          </div>
        </div>

        {channelProductScope.products.length > 0 && (
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search
                className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                inputMode="search"
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                placeholder="Rechercher un article ou une catégorie..."
                aria-label="Rechercher un article ou une catégorie en caisse"
                className="w-full min-h-[40px] pl-9 pr-9 rounded-xl border border-stone-200 dark:border-white/10 bg-white dark:bg-[#14161b] text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
              />
              {productSearch && (
                <button
                  type="button"
                  onClick={() => setProductSearch('')}
                  aria-label="Effacer la recherche"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>

            {productCategoryGroups.length > 1 && !isSearchingProducts && (
              <button
                type="button"
                onClick={handleToggleAllProductCategories}
                className="text-xs font-medium text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100 cursor-pointer whitespace-nowrap px-1"
              >
                {allProductCategoriesCollapsed ? 'Tout déplier' : 'Tout replier'}
              </button>
            )}
          </div>
        )}

        {activeProducts.length === 0 ? (
          <div className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-8 text-center text-sm text-stone-500 dark:text-stone-400">
            Aucun produit actif. Activez ou créez une bougie dans l’onglet Produits.
          </div>
        ) : channelProductScope.products.length === 0 && channelProductScope.isRestrictedToChannel ? (
          <div className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-8 text-center space-y-4">
            <div className="space-y-1">
              <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
                Aucun article affecté ni déjà vendu sur « {activeChannel?.name} »
              </p>
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Affectez des articles depuis l’onglet Canaux ou affichez tout le catalogue pour encaisser maintenant.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => setShowAllCatalog(true)}
                className="min-h-[40px] px-4 rounded-xl bg-amber-500 text-stone-950 text-xs font-semibold hover:bg-amber-400 transition-colors cursor-pointer"
              >
                Afficher tout le catalogue ({activeProducts.length})
              </button>
              <button
                type="button"
                onClick={() => onNavigate('channels')}
                className="min-h-[40px] px-4 rounded-xl border border-stone-300 dark:border-white/15 bg-white dark:bg-[#0d0e11] text-xs font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-50 dark:hover:bg-white/[0.05] cursor-pointer"
              >
                Gérer les articles du canal
              </button>
            </div>
          </div>
        ) : productCategoryGroups.length === 0 ? (
          <div className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-8 text-center space-y-3">
            <p className="text-sm text-stone-500 dark:text-stone-400">
              Aucun article ne correspond à « {productSearch} ».
            </p>
            <button
              type="button"
              onClick={() => setProductSearch('')}
              className="text-xs font-medium text-stone-700 dark:text-stone-300 underline cursor-pointer"
            >
              Effacer la recherche
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {productCategoryGroups.map((group) => {
              const isExpanded = isSearchingProducts || !collapsedCategories.has(group.category);
              return (
                <div key={group.category} className="space-y-2.5">
                  <button
                    type="button"
                    onClick={() => toggleProductCategory(group.category)}
                    aria-expanded={isExpanded}
                    className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-stone-200/60 dark:bg-white/[0.04] hover:bg-stone-200/90 dark:hover:bg-white/[0.07] text-left cursor-pointer transition-colors"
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
                      <span className="text-xs font-semibold uppercase tracking-wide text-stone-700 dark:text-stone-300 truncate">
                        {group.category}
                      </span>
                    </span>
                    <span className="text-xs font-mono tabular-nums text-stone-500 dark:text-stone-400 shrink-0">
                      {group.products.length}
                    </span>
                  </button>

                  {isExpanded &&
                    (viewMode === 'cards' ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        {group.products.map((product) => {
                          const busyCb = quickBusyKey === `${product.id}:CB`;
                          const busyCash = quickBusyKey === `${product.id}:Espèces`;
                          const busyAttach = quickBusyKey === `attach:${product.id}`;
                          const isQuickBusy = quickBusyKey !== null;
                          const effectivePrice = getEffectiveProductPrice(product);
                          const hasOverride =
                            channelProductScope.overridePriceByProductId.has(product.id);
                          const isAssigned = channelProductScope.assignedIds.has(product.id);
                          const channelStock =
                            channelProductScope.allocatedStockByProductId.get(product.id);
                          const currentStock = isAssigned ? (channelStock ?? 0) : product.stock;
                          return (
                            <div
                              key={product.id}
                              className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-4 flex flex-col justify-between gap-3.5"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 leading-snug">
                                    {product.name}
                                  </p>
                                  <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
                                    {product.format || product.category}
                                    <span aria-hidden="true"> · </span>
                                    <span
                                      className={`tabular-nums ${
                                        currentStock === 0
                                          ? 'text-red-600 dark:text-red-400 font-semibold'
                                          : currentStock <= 3
                                            ? 'text-amber-700 dark:text-amber-400 font-medium'
                                            : ''
                                      }`}
                                    >
                                      {currentStock === 0
                                        ? isAssigned
                                          ? 'Rupture canal'
                                          : 'Rupture'
                                        : isAssigned
                                          ? `Stock canal : ${currentStock}`
                                          : `Stock atelier : ${currentStock}`}
                                    </span>
                                  </p>
                                </div>
                                <div className="text-right shrink-0">
                                  <p className="font-mono tabular-nums text-sm font-semibold text-stone-900 dark:text-stone-100">
                                    {formatCurrency(effectivePrice)}
                                  </p>
                                  {hasOverride && (
                                    <p className="font-mono tabular-nums text-[10px] text-stone-400 line-through">
                                      {formatCurrency(product.sale_price)}
                                    </p>
                                  )}
                                </div>
                              </div>

                              {attachingSale ? (
                                <button
                                  type="button"
                                  disabled={isQuickBusy}
                                  onClick={() => void handleAttachProductToSale(product)}
                                  className="w-full min-h-[42px] px-3 inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-500 text-stone-950 text-xs font-semibold hover:bg-amber-400 disabled:opacity-50 transition-colors cursor-pointer"
                                >
                                  <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                                  <span>{busyAttach ? 'Ajout…' : 'Ajouter au ticket'}</span>
                                </button>
                              ) : (
                                <div className="grid grid-cols-2 gap-2">
                                  <button
                                    type="button"
                                    disabled={isQuickBusy}
                                    onClick={() => void handleQuickSale(product, 'CB')}
                                    aria-label={`Vendre 1 ${product.name} en CB`}
                                    className="min-h-[42px] px-2.5 inline-flex items-center justify-center gap-1.5 rounded-xl border border-stone-300 dark:border-white/15 bg-stone-50 dark:bg-white/[0.04] text-stone-900 dark:text-stone-100 text-xs font-semibold hover:bg-stone-100 dark:hover:bg-white/[0.1] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                                  >
                                    <CreditCard className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                    <span>{busyCb ? '…' : '+1 CB'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isQuickBusy}
                                    onClick={() => void handleQuickSale(product, 'Espèces')}
                                    aria-label={`Vendre 1 ${product.name} en Espèces`}
                                    className="min-h-[42px] px-2.5 inline-flex items-center justify-center gap-1.5 rounded-xl border border-stone-300 dark:border-white/15 bg-stone-50 dark:bg-white/[0.04] text-stone-900 dark:text-stone-100 text-xs font-semibold hover:bg-stone-100 dark:hover:bg-white/[0.1] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                                  >
                                    <Banknote className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                    <span>{busyCash ? '…' : '+1 Esp.'}</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] overflow-hidden divide-y divide-stone-200/70 dark:divide-white/[0.06]">
                        {group.products.map((product) => {
                          const busyCb = quickBusyKey === `${product.id}:CB`;
                          const busyCash = quickBusyKey === `${product.id}:Espèces`;
                          const busyAttach = quickBusyKey === `attach:${product.id}`;
                          const isQuickBusy = quickBusyKey !== null;
                          const effectivePrice = getEffectiveProductPrice(product);
                          const hasOverride =
                            channelProductScope.overridePriceByProductId.has(product.id);
                          const isAssigned = channelProductScope.assignedIds.has(product.id);
                          const channelStock =
                            channelProductScope.allocatedStockByProductId.get(product.id);
                          const currentStock = isAssigned ? (channelStock ?? 0) : product.stock;
                          return (
                            <div
                              key={product.id}
                              className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                            >
                              <div className="flex items-baseline justify-between sm:justify-start gap-3 min-w-0 flex-1">
                                <div className="min-w-0">
                                  <p className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                                    {product.name}
                                  </p>
                                  <p className="text-xs text-stone-500 dark:text-stone-400">
                                    {product.format || product.category}
                                    <span aria-hidden="true"> · </span>
                                    <span
                                      className={`tabular-nums ${
                                        currentStock === 0
                                          ? 'text-red-600 dark:text-red-400 font-semibold'
                                          : currentStock <= 3
                                            ? 'text-amber-700 dark:text-amber-400 font-medium'
                                            : ''
                                      }`}
                                    >
                                      {currentStock === 0
                                        ? isAssigned
                                          ? 'Rupture canal'
                                          : 'Rupture'
                                        : isAssigned
                                          ? `Stock canal : ${currentStock}`
                                          : `Stock atelier : ${currentStock}`}
                                    </span>
                                  </p>
                                </div>
                                <div className="text-right shrink-0 sm:ml-auto sm:mr-2">
                                  <span className="font-mono tabular-nums text-sm font-semibold text-stone-900 dark:text-stone-100">
                                    {formatCurrency(effectivePrice)}
                                  </span>
                                  {hasOverride && (
                                    <span className="ml-1.5 font-mono tabular-nums text-[10px] text-stone-400 line-through">
                                      {formatCurrency(product.sale_price)}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center justify-end gap-2 shrink-0">
                                {attachingSale ? (
                                  <button
                                    type="button"
                                    disabled={isQuickBusy}
                                    onClick={() => void handleAttachProductToSale(product)}
                                    className="min-h-[38px] px-3.5 inline-flex items-center gap-1.5 rounded-lg bg-amber-500 text-stone-950 text-xs font-semibold hover:bg-amber-400 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                                  >
                                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>{busyAttach ? 'Ajout…' : 'Ajouter au ticket'}</span>
                                  </button>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      disabled={isQuickBusy}
                                      onClick={() => void handleQuickSale(product, 'CB')}
                                      aria-label={`Vendre 1 ${product.name} en CB`}
                                      className="min-h-[38px] px-3 inline-flex items-center gap-1.5 rounded-lg border border-stone-300 dark:border-white/15 bg-stone-50 dark:bg-white/[0.04] text-stone-900 dark:text-stone-100 text-xs font-semibold hover:bg-stone-100 dark:hover:bg-white/[0.1] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                                    >
                                      <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
                                      <span>{busyCb ? '…' : '+1 CB'}</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isQuickBusy}
                                      onClick={() => void handleQuickSale(product, 'Espèces')}
                                      aria-label={`Vendre 1 ${product.name} en Espèces`}
                                      className="min-h-[38px] px-3 inline-flex items-center gap-1.5 rounded-lg border border-stone-300 dark:border-white/15 bg-stone-50 dark:bg-white/[0.04] text-stone-900 dark:text-stone-100 text-xs font-semibold hover:bg-stone-100 dark:hover:bg-white/[0.1] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                                    >
                                      <Banknote className="h-3.5 w-3.5" aria-hidden="true" />
                                      <span>{busyCash ? '…' : '+1 Esp.'}</span>
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ))}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Recent Sales History */}
      <section aria-labelledby="history-heading" className="space-y-3 pt-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2
            id="history-heading"
            className="text-lg font-semibold text-stone-900 dark:text-stone-100"
          >
            Dernières ventes
          </h2>

          <div
            role="group"
            aria-label="Filtrer l'historique par mode de paiement"
            className="inline-flex p-1 rounded-xl bg-stone-200/70 dark:bg-white/[0.06] self-start sm:self-auto"
          >
            {(['all', 'CB', 'Espèces'] as const).map((option) => {
              const active = historyFilter === option;
              return (
                <button
                  key={option}
                  type="button"
                  onClick={() => setHistoryFilter(option)}
                  aria-pressed={active}
                  className={`min-h-[34px] px-3.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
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

        <div className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] overflow-hidden">
          {filteredHistory.length === 0 ? (
            <div className="p-8 text-center text-sm text-stone-500 dark:text-stone-400">
              Aucune vente enregistrée sur ce filtre.
            </div>
          ) : (
            <ul className="divide-y divide-stone-200/70 dark:divide-white/[0.06]">
              {filteredHistory.map((sale) => {
                const channel = resolveSaleChannel(sale, channels);
                const saleMargin = computeSaleMarginBreakdown(sale, channel);
                const itemsSummary = sale.items
                  .map((i) => `${i.quantity}× ${i.product_name}`)
                  .join(', ');
                const isAttachingThis = attachingSaleId === sale.id;
                return (
                  <li
                    key={sale.id}
                    className={`p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                      isAttachingThis ? 'bg-amber-50/60 dark:bg-amber-500/[0.06]' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-medium text-stone-900 dark:text-stone-100">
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
                        <span className="text-xs font-medium text-stone-700 dark:text-stone-300">
                          {sale.payment_method}
                        </span>
                        {sale.sumup_transaction_id && (
                          <>
                            <span className="text-stone-400 font-normal" aria-hidden="true">
                              ·
                            </span>
                            <span className="text-xs font-mono text-stone-500 dark:text-stone-400">
                              SumUp {sale.sumup_transaction_id}
                            </span>
                          </>
                        )}
                        {sale.pendingSync && (
                          <>
                            <span className="text-stone-400 font-normal" aria-hidden="true">
                              ·
                            </span>
                            <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
                              En attente d’envoi
                            </span>
                          </>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
                        {formatDateTime(sale.created_at)}
                        {itemsSummary ? ` · ${itemsSummary}` : ''}
                      </p>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                      <div className="text-left sm:text-right">
                        <p className="font-mono tabular-nums text-sm font-semibold text-stone-900 dark:text-stone-100">
                          {formatCurrency(sale.total_amount)}
                        </p>
                        <p className="font-mono tabular-nums text-xs text-stone-500 dark:text-stone-400">
                          {saleMargin.commission > 0
                            ? `Marge nette ${formatCurrency(saleMargin.netMargin)} · Com. −${formatCurrency(saleMargin.commission)}`
                            : `Marge ${formatCurrency(saleMargin.netMargin)}`}
                        </p>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            if (isAttachingThis) {
                              setAttachingSaleId(null);
                            } else {
                              setAttachingSaleId(sale.id);
                              dismissUndoToast();
                              window.scrollTo({top: 0, behavior: 'smooth'});
                            }
                          }}
                          aria-label={`Ajouter un article à la vente du ${formatDateTime(sale.created_at)}`}
                          title="Ajouter un article à cette même vente"
                          className={`min-h-[36px] px-2.5 inline-flex items-center gap-1 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                            isAttachingThis
                              ? 'border-amber-500 bg-amber-500 text-stone-950 font-semibold'
                              : 'border-stone-200 dark:border-white/10 text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/[0.06]'
                          }`}
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{isAttachingThis ? 'En cours' : 'Article'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSaleToEdit(sale)}
                          aria-label={`Modifier la vente du ${formatDateTime(sale.created_at)}`}
                          className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-stone-400 hover:text-stone-900 dark:hover:text-stone-100 hover:bg-stone-100 dark:hover:bg-white/[0.06] cursor-pointer"
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setSaleToDelete(sale)}
                          aria-label={`Supprimer la vente du ${formatDateTime(sale.created_at)}`}
                          className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-stone-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {/* Floating Undo & Attach Toast */}
      {undoToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 lg:bottom-6 inset-x-4 lg:inset-x-auto lg:right-6 z-40 lg:max-w-md rounded-2xl border border-stone-700/80 bg-stone-900 text-stone-100 shadow-2xl px-4 py-3 flex flex-col gap-2.5"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium leading-snug">{undoToast.label}</p>
              {undoToast.warning && (
                <p className="mt-0.5 text-xs text-amber-300">{undoToast.warning}</p>
              )}
            </div>
            <button
              type="button"
              onClick={dismissUndoToast}
              aria-label="Fermer la notification"
              className="text-stone-400 hover:text-stone-100 cursor-pointer shrink-0 p-0.5"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setAttachingSaleId(undoToast.saleId);
                dismissUndoToast();
              }}
              className="min-h-[34px] px-3 inline-flex items-center gap-1.5 rounded-lg bg-amber-500 text-stone-950 text-xs font-semibold hover:bg-amber-400 cursor-pointer whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Ajouter un article</span>
            </button>
            <button
              type="button"
              disabled={undoing}
              onClick={() => void handleUndoSale()}
              className="min-h-[34px] px-3 inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 text-stone-100 text-xs font-medium hover:bg-white/15 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{undoing ? 'Annulation…' : 'Annuler'}</span>
            </button>
          </div>
        </div>
      )}

      <ChannelModal
        open={isChannelModalOpen}
        onClose={() => setIsChannelModalOpen(false)}
        onCreate={onAddChannel}
      />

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
        title="Supprimer cette vente ?"
        description={
          saleToDelete
            ? `La vente du ${formatDateTime(saleToDelete.created_at)} d’un montant de ${formatCurrency(saleToDelete.total_amount)} (${saleToDelete.payment_method}) sera définitivement supprimée et le stock rétabli.`
            : ''
        }
        confirmLabel="Supprimer"
        cancelLabel="Annuler"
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
