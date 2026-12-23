import {useMemo, useState} from 'react';
import {
  ArrowRight,
  Banknote,
  Check,
  ChevronDown,
  ChevronRight,
  CreditCard,
  LayoutGrid,
  List,
  Minus,
  Pencil,
  Percent,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Channel,
  ChannelInput,
  ChannelProduct,
  DiscountType,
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
  buildDiscountSaleItem,
  calculateCartDiscount,
  calculateCartTotals,
  computeChannelCommissionAmount,
  computeMultiChannelLiveStats,
  computeSaleMarginBreakdown,
  computeSaleStockPlan,
  filterProductsForChannel,
  filterSalesByChannels,
  formatCurrency,
  formatDateTime,
  formatPercent,
  getChannelTypeLabel,
  groupProductsByCategory,
  resolveSaleChannel,
  roundCurrency,
  validateActiveSaleItems,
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

  const [cart, setCart] = useState<Record<string, number>>({});
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CB');
  const [discountType, setDiscountType] = useState<DiscountType>('none');
  const [discountValueInput, setDiscountValueInput] = useState<string>('');
  const [eventName, setEventName] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // null = linked to activeChannelId (default); string[] = custom multi-channel or 'Tous' ([]) filter
  const [selectedFilterChannelIds, setSelectedFilterChannelIds] = useState<string[] | null>(null);
  const [historyFilter, setHistoryFilter] = useState<PaymentFilter>('all');
  const [saleToEdit, setSaleToEdit] = useState<Sale | null>(null);
  const [saleToDelete, setSaleToDelete] = useState<Sale | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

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

  const effectiveFilterChannelIds = useMemo(() => {
    if (selectedFilterChannelIds === null) {
      return activeChannel ? [activeChannel.id] : [];
    }
    return selectedFilterChannelIds.filter(
      (id) => id === 'unassigned' || activeChannels.some((c) => c.id === id)
    );
  }, [selectedFilterChannelIds, activeChannel, activeChannels]);

  const isFollowingActiveChannel = useMemo(() => {
    if (!activeChannel) return effectiveFilterChannelIds.length === 0;
    return (
      selectedFilterChannelIds === null ||
      (effectiveFilterChannelIds.length === 1 && effectiveFilterChannelIds[0] === activeChannel.id)
    );
  }, [selectedFilterChannelIds, effectiveFilterChannelIds, activeChannel]);

  const singleFilterLabel = useMemo(() => {
    if (effectiveFilterChannelIds.length !== 1) return null;
    const id = effectiveFilterChannelIds[0];
    if (id === 'unassigned') return 'Non rattachées';
    return channels.find((c) => c.id === id)?.name ?? null;
  }, [effectiveFilterChannelIds, channels]);

  const hasUnassignedSales = useMemo(
    () => sales.some((sale) => resolveSaleChannel(sale, channels) === null),
    [sales, channels]
  );

  const channelFilteredSales = useMemo(
    () => filterSalesByChannels(sales, effectiveFilterChannelIds, channels),
    [sales, effectiveFilterChannelIds, channels]
  );

  const channelLiveStats = useMemo(
    () => computeMultiChannelLiveStats(sales, effectiveFilterChannelIds, channels),
    [sales, effectiveFilterChannelIds, channels]
  );

  function handleSelectActiveChannel(channelId: string | null) {
    onSelectChannel(channelId);
    // Keep totals and recent sales synchronized with the newly selected till channel
    setSelectedFilterChannelIds(null);
    // Reset catalog expansion so each channel starts filtered to its own sold/assigned articles
    setShowAllCatalog(false);
  }

  function handleToggleFilterChannel(channelId: string) {
    const base =
      selectedFilterChannelIds === null
        ? activeChannel
          ? [activeChannel.id]
          : []
        : selectedFilterChannelIds.filter(
            (id) => id === 'unassigned' || activeChannels.some((c) => c.id === id)
          );
    const next = base.includes(channelId)
      ? base.filter((id) => id !== channelId)
      : [...base, channelId];
    setSelectedFilterChannelIds(next);

    // Keep the till channel synced when a single active channel is isolated via the buttons
    if (next.length === 1 && next[0] !== 'unassigned' && next[0] !== activeChannel?.id) {
      onSelectChannel(next[0]);
      setShowAllCatalog(false);
    }
  }

  function handleSelectAllFilterChannels() {
    setSelectedFilterChannelIds([]);
  }

  function handleFollowActiveChannel() {
    setSelectedFilterChannelIds(null);
  }

  function setViewMode(nextMode: SalesViewMode) {
    setViewModeState(nextMode);
    saveSalesViewMode(nextMode);
  }

  const cartEntries = useMemo(() => {
    return Object.entries(cart)
      .map(([productId, quantity]) => {
        const product = activeProducts.find((p) => p.id === productId);
        if (!product || quantity <= 0) return null;
        const override = channelProductScope.overridePriceByProductId.get(product.id);
        const pricedProduct =
          override !== undefined ? {...product, sale_price: override} : product;
        return {product: pricedProduct, quantity};
      })
      .filter((entry): entry is {product: Product; quantity: number} => entry !== null);
  }, [cart, activeProducts, channelProductScope.overridePriceByProductId]);

  const totals = useMemo(() => calculateCartTotals(cartEntries), [cartEntries]);

  const cartStockWarnings = useMemo(() => {
    if (cartEntries.length === 0) return [];
    const items = cartEntries.map(({product, quantity}) => ({
      product_id: product.id,
      product_name: product.name,
      quantity,
      unit_price: product.sale_price,
    }));
    return computeSaleStockPlan(items, activeChannel?.id ?? null, products, channelProducts)
      .warnings;
  }, [cartEntries, activeChannel, products, channelProducts]);

  const parsedDiscountValue = useMemo(() => {
    const normalized = discountValueInput.trim().replace(',', '.');
    if (!normalized) return 0;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }, [discountValueInput]);

  const discountSummary = useMemo(
    () => calculateCartDiscount(totals.revenue, discountType, parsedDiscountValue),
    [totals.revenue, discountType, parsedDiscountValue]
  );

  const cartCommission = useMemo(
    () => computeChannelCommissionAmount(discountSummary.total, activeChannel),
    [discountSummary.total, activeChannel]
  );
  const discountedGrossMargin = roundCurrency(discountSummary.total - totals.cost);
  const discountedNetMargin = roundCurrency(discountedGrossMargin - cartCommission);
  const discountedMarginRate =
    discountSummary.total > 0
      ? roundCurrency((discountedNetMargin / discountSummary.total) * 100)
      : 0;

  const recentEvents = useMemo(() => {
    const set = new Set<string>();
    channels.forEach((c) => set.add(c.name));
    sales.forEach((s) => {
      if (s.event_name?.trim()) set.add(s.event_name.trim());
    });
    return Array.from(set).slice(0, 10);
  }, [channels, sales]);

  const filteredHistory = useMemo(() => {
    if (historyFilter === 'all') return channelFilteredSales.slice(0, 12);
    return channelFilteredSales.filter((sale) => sale.payment_method === historyFilter).slice(0, 12);
  }, [channelFilteredSales, historyFilter]);

  function updateQty(productId: string, delta: number) {
    setCart((prev) => {
      const nextQty = Math.max(0, (prev[productId] ?? 0) + delta);
      if (nextQty === 0) {
        const copy = {...prev};
        delete copy[productId];
        return copy;
      }
      return {...prev, [productId]: nextQty};
    });
  }

  function clearCart() {
    setCart({});
    setDiscountType('none');
    setDiscountValueInput('');
  }

  async function handleRecordSale() {
    if (cartEntries.length === 0) return;
    setSubmitting(true);
    setErrorBanner(null);
    setFeedback(null);

    const resolvedEventName = eventName.trim() || activeChannel?.name || null;
    const baseItems = cartEntries.map(({product, quantity}) => ({
      product_id: product.id,
      product_name: product.name,
      quantity,
      unit_price: product.sale_price,
      unit_cost: product.cost_price,
    }));

    const inactive = validateActiveSaleItems(baseItems, products);
    if (inactive.length > 0) {
      setErrorBanner(
        `Impossible de vendre un article inactif : ${inactive.map((i) => i.productName).join(', ')}.`
      );
      setSubmitting(false);
      return;
    }

    const stockPlan = computeSaleStockPlan(
      baseItems,
      activeChannel?.id ?? null,
      products,
      channelProducts
    );
    const discountLine = buildDiscountSaleItem(
      discountType,
      parsedDiscountValue,
      totals.revenue
    );
    const items = discountLine ? [...baseItems, discountLine] : baseItems;

    try {
      const recorded = await onAddSale({
        payment_method: paymentMethod,
        channel_id: activeChannel?.id ?? null,
        event_name: resolvedEventName,
        items,
      });
      setCart({});
      setDiscountType('none');
      setDiscountValueInput('');
      const warningSuffix =
        stockPlan.warnings.length > 0
          ? ` — Attention stock bas/rupture : ${stockPlan.warnings
              .map(
                (w) =>
                  `${w.productName} (${w.pool === 'channel' ? 'canal' : 'atelier'} : ${w.available} dispo)`
              )
              .join(', ')}.`
          : '';
      setFeedback(
        `${recorded.pendingSync ? 'Vente mise en file hors-ligne' : 'Vente enregistrée'} (${formatCurrency(discountSummary.total)} · ${paymentMethod}${
          discountSummary.discountAmount > 0
            ? ` · ${discountSummary.label}`
            : ''
        }${resolvedEventName ? ` · ${resolvedEventName}` : ''}).${warningSuffix}`
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Erreur lors de l’enregistrement de la vente.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleQuickSale(product: Product, method: PaymentMethod) {
    if (!product.is_active) {
      setErrorBanner(`Impossible de vendre « ${product.name} » : ce produit est inactif.`);
      return;
    }
    const busyKey = `${product.id}:${method}`;
    setQuickBusyKey(busyKey);
    setErrorBanner(null);
    setFeedback(null);

    const resolvedEventName = eventName.trim() || activeChannel?.name || null;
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
      const warningSuffix =
        stockPlan.warnings.length > 0
          ? ` — Attention : stock ${stockPlan.warnings[0].pool === 'channel' ? 'canal' : 'atelier'} à ${stockPlan.warnings[0].available} (ramené à 0).`
          : '';
      setFeedback(
        `${recorded.pendingSync ? 'Vente rapide en file hors-ligne' : 'Vente rapide'} : 1× ${product.name} · ${formatCurrency(effectivePrice)} · ${method}${warningSuffix}`
      );
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Erreur lors de l’encaissement rapide.'
      );
    } finally {
      setQuickBusyKey(null);
    }
  }

  async function handleConfirmDelete() {
    if (!saleToDelete) return;
    setDeleting(true);
    setErrorBanner(null);
    try {
      await onDeleteSale(saleToDelete.id);
      setSaleToDelete(null);
      setFeedback('Vente supprimée de l’historique.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Suppression impossible.');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header + shortcut to Contrôle */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-stone-900 dark:text-stone-50">
            Caisse
          </h1>
          <p className="mt-1.5 text-sm text-stone-600 dark:text-stone-400">
            Sélection rapide, snapshot des prix et marges, rattachement au canal actif.
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('control')}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl border border-stone-300 dark:border-white/15 bg-white dark:bg-[#14161b] text-sm font-medium text-stone-900 dark:text-stone-100 hover:bg-stone-100 dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <span>Contrôle & SumUp</span>
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Active Channel Selector & Multi-Channel Display Filter */}
      <ChannelSelector
        channels={activeChannels}
        activeChannelId={activeChannel?.id ?? null}
        onSelectChannel={handleSelectActiveChannel}
        onOpenCreateModal={() => setIsChannelModalOpen(true)}
        filterChannelIds={effectiveFilterChannelIds}
        hasUnassignedSales={hasUnassignedSales}
        isFollowingActiveChannel={isFollowingActiveChannel}
        onToggleFilterChannel={handleToggleFilterChannel}
        onSelectAllFilterChannels={handleSelectAllFilterChannels}
        onFollowActiveChannel={handleFollowActiveChannel}
      />

      {/* Real-time Summary Strip */}
      <section
        aria-label={
          effectiveFilterChannelIds.length === 0
            ? 'Totaux en direct — tous les canaux'
            : singleFilterLabel
              ? `Totaux en direct — ${singleFilterLabel}`
              : `Totaux en direct — ${effectiveFilterChannelIds.length} canaux`
        }
        className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] grid grid-cols-2 sm:grid-cols-4 sm:divide-x divide-stone-200/80 dark:divide-white/[0.07]"
      >
        <div className="px-4 py-3.5 border-b border-r sm:border-b-0 sm:border-r-0 border-stone-200/80 dark:border-white/[0.07] min-w-0">
          <p className="text-[11px] font-medium text-stone-500 dark:text-stone-400 truncate">
            {effectiveFilterChannelIds.length === 0
              ? 'CA total'
              : singleFilterLabel
                ? `CA · ${singleFilterLabel}`
                : `CA (${effectiveFilterChannelIds.length} canaux)`}
          </p>
          <p className="mt-1 font-mono tabular-nums text-lg font-semibold text-amber-700 dark:text-amber-400">
            {formatCurrency(channelLiveStats.revenue)}
          </p>
        </div>

        <div className="px-4 py-3.5 border-b sm:border-b-0 border-stone-200/80 dark:border-white/[0.07]">
          <p className="text-[11px] font-medium text-stone-500 dark:text-stone-400">CB</p>
          <p className="mt-1 font-mono tabular-nums text-lg font-semibold text-stone-900 dark:text-stone-50">
            {formatCurrency(channelLiveStats.cardTotal)}
          </p>
        </div>

        <div className="px-4 py-3.5 border-r sm:border-r-0 border-stone-200/80 dark:border-white/[0.07]">
          <p className="text-[11px] font-medium text-stone-500 dark:text-stone-400">Espèces</p>
          <p className="mt-1 font-mono tabular-nums text-lg font-semibold text-stone-900 dark:text-stone-50">
            {formatCurrency(channelLiveStats.cashTotal)}
          </p>
        </div>

        <div className="px-4 py-3.5">
          <p className="text-[11px] font-medium text-stone-500 dark:text-stone-400">Articles</p>
          <p className="mt-1 font-mono tabular-nums text-lg font-semibold text-stone-900 dark:text-stone-50">
            {channelLiveStats.itemCount}
            <span className="ml-1.5 text-xs font-normal text-stone-500 dark:text-stone-400">
              ({channelLiveStats.saleCount} ticket{channelLiveStats.saleCount > 1 ? 's' : ''})
            </span>
          </p>
        </div>
      </section>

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

      {/* Register Split: Product Picker + Cart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Product Picker */}
        <section aria-labelledby="picker-heading" className="lg:col-span-7 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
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
                    className={`min-h-[34px] px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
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
                    className={`min-h-[34px] px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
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
                  className={`min-h-[34px] px-2.5 inline-flex items-center gap-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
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
                  className={`min-h-[34px] px-2.5 inline-flex items-center gap-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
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
                  className="text-xs font-medium text-stone-600 dark:text-stone-400 hover:text-amber-700 dark:hover:text-amber-400 cursor-pointer whitespace-nowrap px-1"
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
                className="text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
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
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {group.products.map((product) => {
                            const qty = cart[product.id] ?? 0;
                            const busyCb = quickBusyKey === `${product.id}:CB`;
                            const busyCash = quickBusyKey === `${product.id}:Espèces`;
                            const isQuickBusy = quickBusyKey !== null;
                            const effectivePrice = getEffectiveProductPrice(product);
                            const hasOverride =
                              channelProductScope.overridePriceByProductId.has(product.id);
                            const isAssigned = channelProductScope.assignedIds.has(product.id);
                            const isSold = channelProductScope.soldIds.has(product.id);
                            const channelStock =
                              channelProductScope.allocatedStockByProductId.get(product.id);
                            return (
                              <div
                                key={product.id}
                                className={`rounded-2xl border p-4 transition-colors flex flex-col justify-between gap-4 ${
                                  qty > 0
                                    ? 'border-amber-500/60 bg-amber-50/40 dark:bg-amber-500/[0.07]'
                                    : 'border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b]'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <div className="min-w-0">
                                    <p className="text-sm font-semibold text-stone-900 dark:text-stone-100 leading-snug">
                                      {product.name}
                                    </p>
                                    <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
                                      {product.format || product.category}
                                      <span aria-hidden="true"> · </span>
                                      <span
                                        className={`tabular-nums ${
                                          isAssigned && (channelStock ?? 0) === 0
                                            ? 'text-red-600 dark:text-red-400 font-semibold'
                                            : isAssigned && (channelStock ?? 0) <= 3
                                              ? 'text-amber-700 dark:text-amber-400 font-medium'
                                              : !isAssigned && product.stock <= 3
                                                ? 'text-amber-700 dark:text-amber-400 font-medium'
                                                : ''
                                        }`}
                                      >
                                        {isAssigned
                                          ? (channelStock ?? 0) === 0
                                            ? 'Canal 0 (rupture)'
                                            : `Canal ${channelStock ?? 0}`
                                          : product.stock === 0
                                            ? 'Atelier 0 (rupture)'
                                            : `Atelier ${product.stock}`}
                                      </span>
                                      {(isAssigned || isSold) && activeChannel && (
                                        <>
                                          <span aria-hidden="true"> · </span>
                                          <span className="text-amber-700 dark:text-amber-400">
                                            {isAssigned ? 'Affecté' : 'Déjà vendu'}
                                          </span>
                                        </>
                                      )}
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

                                <div className="pt-3 border-t border-stone-200/70 dark:border-white/[0.06] space-y-2.5">
                                  {/* Direct Rush-Mode Buttons */}
                                  <div className="grid grid-cols-2 gap-2">
                                    <button
                                      type="button"
                                      disabled={isQuickBusy}
                                      onClick={() => void handleQuickSale(product, 'CB')}
                                      aria-label={`Vente rapide 1 ${product.name} en CB`}
                                      className="min-h-[40px] px-2.5 inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-xs font-semibold hover:bg-amber-500/20 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                                    >
                                      <CreditCard className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                      <span>{busyCb ? '…' : '+1 CB'}</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isQuickBusy}
                                      onClick={() => void handleQuickSale(product, 'Espèces')}
                                      aria-label={`Vente rapide 1 ${product.name} en Espèces`}
                                      className="min-h-[40px] px-2.5 inline-flex items-center justify-center gap-1.5 rounded-xl border border-stone-300 dark:border-white/15 bg-stone-50 dark:bg-white/[0.04] text-stone-800 dark:text-stone-200 text-xs font-semibold hover:bg-stone-100 dark:hover:bg-white/[0.08] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                                    >
                                      <Banknote className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                      <span>{busyCash ? '…' : '+1 Esp.'}</span>
                                    </button>
                                  </div>

                                  {/* Classic Cart Qty */}
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs text-stone-500 dark:text-stone-400">Panier</span>
                                    <div className="flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => updateQty(product.id, -1)}
                                        disabled={qty === 0}
                                        aria-label={`Retirer un ${product.name}`}
                                        className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl border border-stone-200 dark:border-white/10 bg-white dark:bg-[#0d0e11] text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/[0.06] disabled:opacity-35 cursor-pointer"
                                      >
                                        <Minus className="h-4 w-4" aria-hidden="true" />
                                      </button>

                                      <span
                                        aria-label={`Quantité ${product.name}`}
                                        className="min-w-[1.75rem] text-center font-mono tabular-nums text-sm font-semibold text-stone-900 dark:text-stone-50"
                                      >
                                        {qty}
                                      </span>

                                      <button
                                        type="button"
                                        onClick={() => updateQty(product.id, 1)}
                                        aria-label={`Ajouter un ${product.name}`}
                                        className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl bg-stone-900 text-white dark:bg-amber-500 dark:text-stone-950 hover:opacity-90 cursor-pointer"
                                      >
                                        <Plus className="h-4 w-4" aria-hidden="true" />
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] overflow-hidden divide-y divide-stone-200/70 dark:divide-white/[0.06]">
                          {group.products.map((product) => {
                            const qty = cart[product.id] ?? 0;
                            const busyCb = quickBusyKey === `${product.id}:CB`;
                            const busyCash = quickBusyKey === `${product.id}:Espèces`;
                            const isQuickBusy = quickBusyKey !== null;
                            const effectivePrice = getEffectiveProductPrice(product);
                            const hasOverride =
                              channelProductScope.overridePriceByProductId.has(product.id);
                            const isAssigned = channelProductScope.assignedIds.has(product.id);
                            const isSold = channelProductScope.soldIds.has(product.id);
                            const channelStock =
                              channelProductScope.allocatedStockByProductId.get(product.id);
                            return (
                              <div
                                key={product.id}
                                className={`px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition-colors ${
                                  qty > 0 ? 'bg-amber-50/40 dark:bg-amber-500/[0.07]' : ''
                                }`}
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
                                          isAssigned && (channelStock ?? 0) === 0
                                            ? 'text-red-600 dark:text-red-400 font-semibold'
                                            : isAssigned && (channelStock ?? 0) <= 3
                                              ? 'text-amber-700 dark:text-amber-400 font-medium'
                                              : !isAssigned && product.stock <= 3
                                                ? 'text-amber-700 dark:text-amber-400 font-medium'
                                                : ''
                                        }`}
                                      >
                                        {isAssigned
                                          ? (channelStock ?? 0) === 0
                                            ? 'Canal 0 (rupture)'
                                            : `Canal ${channelStock ?? 0}`
                                          : product.stock === 0
                                            ? 'Atelier 0 (rupture)'
                                            : `Atelier ${product.stock}`}
                                      </span>
                                      {(isAssigned || isSold) && activeChannel && (
                                        <>
                                          <span aria-hidden="true"> · </span>
                                          <span className="text-amber-700 dark:text-amber-400">
                                            {isAssigned ? 'Affecté' : 'Déjà vendu'}
                                          </span>
                                        </>
                                      )}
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

                                <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={isQuickBusy}
                                      onClick={() => void handleQuickSale(product, 'CB')}
                                      aria-label={`Vente rapide 1 ${product.name} en CB`}
                                      className="min-h-[38px] px-2.5 inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-xs font-semibold hover:bg-amber-500/20 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                                    >
                                      <span>{busyCb ? '…' : '+1 CB'}</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isQuickBusy}
                                      onClick={() => void handleQuickSale(product, 'Espèces')}
                                      aria-label={`Vente rapide 1 ${product.name} en Espèces`}
                                      className="min-h-[38px] px-2.5 inline-flex items-center gap-1 rounded-lg border border-stone-300 dark:border-white/15 bg-stone-50 dark:bg-white/[0.04] text-stone-800 dark:text-stone-200 text-xs font-semibold hover:bg-stone-100 dark:hover:bg-white/[0.08] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                                    >
                                      <span>{busyCash ? '…' : '+1 Esp.'}</span>
                                    </button>
                                  </div>

                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => updateQty(product.id, -1)}
                                      disabled={qty === 0}
                                      aria-label={`Retirer un ${product.name}`}
                                      className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg border border-stone-200 dark:border-white/10 bg-white dark:bg-[#0d0e11] text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/[0.06] disabled:opacity-35 cursor-pointer"
                                    >
                                      <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                                    </button>
                                    <span
                                      aria-label={`Quantité ${product.name}`}
                                      className="min-w-[1.5rem] text-center font-mono tabular-nums text-sm font-semibold text-stone-900 dark:text-stone-50"
                                    >
                                      {qty}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => updateQty(product.id, 1)}
                                      aria-label={`Ajouter un ${product.name}`}
                                      className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg bg-stone-900 text-white dark:bg-amber-500 dark:text-stone-950 hover:opacity-90 cursor-pointer"
                                    >
                                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                    </button>
                                  </div>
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

        {/* Cart Summary */}
        <section
          aria-labelledby="cart-heading"
          className="lg:col-span-5 lg:sticky lg:top-8 rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-6 space-y-5"
        >
          <div className="flex items-center justify-between gap-4">
            <h2
              id="cart-heading"
              className="text-base font-semibold text-stone-900 dark:text-stone-100 flex items-center gap-2"
            >
              <ShoppingBag className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <span>Panier en cours</span>
            </h2>
            {cartEntries.length > 0 && (
              <button
                type="button"
                onClick={clearCart}
                className="text-xs font-medium text-stone-500 hover:text-stone-900 dark:hover:text-stone-100 cursor-pointer"
              >
                Vider
              </button>
            )}
          </div>

          {cartEntries.length === 0 ? (
            <p className="py-5 text-sm text-stone-500 dark:text-stone-400 border-y border-stone-200/70 dark:border-white/[0.06]">
              Sélectionnez des articles avec le bouton + pour composer une vente.
            </p>
          ) : (
            <ul className="divide-y divide-stone-200/70 dark:divide-white/[0.06] border-y border-stone-200/70 dark:border-white/[0.06]">
              {cartEntries.map(({product, quantity}) => (
                <li key={product.id} className="py-3 flex items-center justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium text-stone-900 dark:text-stone-100 truncate">
                      {product.name}
                    </p>
                    <p className="text-xs font-mono tabular-nums text-stone-500 dark:text-stone-400">
                      {quantity} × {formatCurrency(product.sale_price)}
                    </p>
                  </div>
                  <span className="font-mono tabular-nums font-medium text-stone-900 dark:text-stone-100 shrink-0">
                    {formatCurrency(product.sale_price * quantity)}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {/* Payment method */}
          <div className="space-y-2">
            <span className="block text-xs font-medium text-stone-600 dark:text-stone-400">
              Mode de paiement
            </span>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Mode de paiement">
              <button
                type="button"
                onClick={() => setPaymentMethod('CB')}
                aria-pressed={paymentMethod === 'CB'}
                className={`min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border text-sm font-medium transition-colors cursor-pointer ${
                  paymentMethod === 'CB'
                    ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    : 'border-stone-200 dark:border-white/10 text-stone-600 dark:text-stone-400 hover:bg-stone-50 dark:hover:bg-white/[0.04]'
                }`}
              >
                <CreditCard className="h-4 w-4" aria-hidden="true" />
                <span>CB</span>
              </button>

              <button
                type="button"
                onClick={() => setPaymentMethod('Espèces')}
                aria-pressed={paymentMethod === 'Espèces'}
                className={`min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border text-sm font-medium transition-colors cursor-pointer ${
                  paymentMethod === 'Espèces'
                    ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    : 'border-stone-200 dark:border-white/10 text-stone-600 dark:text-stone-400 hover:bg-stone-50 dark:hover:bg-white/[0.04]'
                }`}
              >
                <Banknote className="h-4 w-4" aria-hidden="true" />
                <span>Espèces</span>
              </button>
            </div>
          </div>

          {/* Optional Event Name */}
          <div>
            <label
              htmlFor="sale-event-name"
              className="block text-xs font-medium text-stone-600 dark:text-stone-400 mb-1.5"
            >
              Libellé / événement (optionnel)
            </label>
            <input
              id="sale-event-name"
              type="text"
              list="argos-recent-events"
              value={eventName}
              onChange={(e) => setEventName(e.target.value)}
              placeholder={
                activeChannel ? `Par défaut : ${activeChannel.name}` : 'Ex. Marché de Noël, Boutique...'
              }
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
            />
            <datalist id="argos-recent-events">
              {recentEvents.map((evt) => (
                <option key={evt} value={evt} />
              ))}
            </datalist>
          </div>

          {/* Optional Discount */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-stone-600 dark:text-stone-400 flex items-center gap-1.5">
                <Percent className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Remise (optionnel)</span>
              </span>
              {discountType !== 'none' && (
                <button
                  type="button"
                  onClick={() => {
                    setDiscountType('none');
                    setDiscountValueInput('');
                  }}
                  className="text-[11px] font-medium text-stone-500 hover:text-stone-900 dark:hover:text-stone-100 cursor-pointer"
                >
                  Retirer
                </button>
              )}
            </div>

            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Type de remise">
              {(
                [
                  {id: 'none', label: 'Aucune'},
                  {id: 'percent', label: '%'},
                  {id: 'amount', label: '€'},
                ] as const
              ).map((option) => {
                const active = discountType === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => {
                      setDiscountType(option.id);
                      if (option.id === 'none') {
                        setDiscountValueInput('');
                      } else if (!discountValueInput) {
                        setDiscountValueInput(option.id === 'percent' ? '10' : '5');
                      }
                    }}
                    aria-pressed={active}
                    className={`min-h-[36px] rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                        : 'border-stone-200 dark:border-white/10 text-stone-600 dark:text-stone-400 hover:bg-stone-50 dark:hover:bg-white/[0.04]'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>

            {discountType !== 'none' && (
              <div className="relative">
                <input
                  id="cart-discount-value"
                  type="number"
                  min={0}
                  max={discountType === 'percent' ? 100 : undefined}
                  step={discountType === 'percent' ? '1' : '0.5'}
                  value={discountValueInput}
                  onChange={(e) => setDiscountValueInput(e.target.value)}
                  aria-label={
                    discountType === 'percent'
                      ? 'Pourcentage de remise'
                      : 'Montant de remise en euros'
                  }
                  placeholder={discountType === 'percent' ? 'Ex. 10' : 'Ex. 5,00'}
                  className="w-full min-h-[42px] pl-3.5 pr-10 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] font-mono tabular-nums text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                />
                <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-stone-500 dark:text-stone-400">
                  {discountType === 'percent' ? '%' : '€'}
                </span>
              </div>
            )}
          </div>

          {/* Totals */}
          <div className="space-y-2 pt-2">
            {discountSummary.discountAmount > 0 && (
              <div className="space-y-1 pb-2 border-b border-stone-200/70 dark:border-white/[0.06] text-xs">
                <div className="flex items-baseline justify-between text-stone-500 dark:text-stone-400">
                  <span>Sous-total</span>
                  <span className="font-mono tabular-nums">{formatCurrency(totals.revenue)}</span>
                </div>
                <div className="flex items-baseline justify-between text-amber-700 dark:text-amber-400 font-medium">
                  <span>{discountSummary.label}</span>
                  <span className="font-mono tabular-nums">
                    −{formatCurrency(discountSummary.discountAmount)}
                  </span>
                </div>
              </div>
            )}
            <div className="flex items-baseline justify-between">
              <span className="text-sm text-stone-600 dark:text-stone-400">
                Total ({totals.itemCount} article{totals.itemCount > 1 ? 's' : ''})
              </span>
              <span className="font-mono tabular-nums text-2xl font-semibold text-stone-900 dark:text-stone-50">
                {formatCurrency(discountSummary.total)}
              </span>
            </div>
            {cartCommission > 0 && activeChannel && (
              <div className="flex items-baseline justify-between text-xs text-stone-500 dark:text-stone-400">
                <span>
                  Commission canal ({formatPercent(activeChannel.commission_rate, 0)})
                </span>
                <span className="font-mono tabular-nums">
                  −{formatCurrency(cartCommission)}
                </span>
              </div>
            )}
            <div className="flex items-baseline justify-between text-xs">
              <span className="text-stone-500 dark:text-stone-400">
                {cartCommission > 0 ? 'Marge nette estimée' : 'Marge estimée'}
              </span>
              <span className="font-mono tabular-nums font-medium text-amber-700 dark:text-amber-400">
                {formatCurrency(discountedNetMargin)} ({formatPercent(discountedMarginRate)})
              </span>
            </div>
          </div>

          <div className="space-y-2.5">
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Canal enregistré sur la vente :{' '}
              <span className="font-medium text-stone-800 dark:text-stone-200">
                {activeChannel ? activeChannel.name : 'Aucun canal'}
              </span>
            </p>
            {cartStockWarnings.length > 0 && (
              <p
                role="status"
                className="rounded-xl border border-amber-400/40 bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
              >
                Stock insuffisant (vente autorisée) :{' '}
                {cartStockWarnings
                  .map(
                    (w) =>
                      `${w.productName} (${w.pool === 'channel' ? 'canal' : 'atelier'} ${w.available})`
                  )
                  .join(', ')}
                .
              </p>
            )}
            <button
              type="button"
              disabled={cartEntries.length === 0 || submitting}
              onClick={() => void handleRecordSale()}
              className="w-full min-h-[48px] rounded-xl bg-amber-500 text-stone-950 text-sm font-semibold hover:bg-amber-400 disabled:bg-stone-200 disabled:text-stone-500 dark:disabled:bg-white/[0.08] dark:disabled:text-stone-400 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              {submitting ? 'Enregistrement...' : 'Enregistrer la vente'}
            </button>
          </div>
        </section>
      </div>

      {/* Recent Sales History */}
      <section aria-labelledby="history-heading" className="space-y-4">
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

        <div className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] overflow-hidden">
          {filteredHistory.length === 0 ? (
            <div className="p-8 text-center text-sm text-stone-500 dark:text-stone-400">
              Aucune vente correspondant à ce filtre.
            </div>
          ) : (
            <ul className="divide-y divide-stone-200/70 dark:divide-white/[0.06]">
              {filteredHistory.map((sale) => {
                const channel = resolveSaleChannel(sale, channels);
                const saleMargin = computeSaleMarginBreakdown(sale, channel);
                const itemsSummary = sale.items
                  .map((i) => `${i.quantity}× ${i.product_name}`)
                  .join(', ');
                return (
                  <li
                    key={sale.id}
                    className="p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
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
                        <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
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
                              En attente de synchro
                            </span>
                          </>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
                        {formatDateTime(sale.created_at)}
                        {itemsSummary ? ` · ${itemsSummary}` : ''}
                      </p>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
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
                          onClick={() => setSaleToEdit(sale)}
                          aria-label={`Modifier la vente du ${formatDateTime(sale.created_at)}`}
                          className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-stone-400 hover:text-amber-700 dark:hover:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-500/10 cursor-pointer"
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setSaleToDelete(sale)}
                          aria-label={`Supprimer la vente du ${formatDateTime(sale.created_at)}`}
                          className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-stone-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer"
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
            ? `La vente du ${formatDateTime(saleToDelete.created_at)} d’un montant de ${formatCurrency(saleToDelete.total_amount)} (${saleToDelete.payment_method}) sera définitivement supprimée.`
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
