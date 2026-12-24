import {type FormEvent, useEffect, useMemo, useRef, useState} from 'react';
import {AlertTriangle, Check, ChevronDown, Minus, Pencil, Plus, RotateCcw, Search, Tag, Trash2, X} from 'lucide-react';
import type {Channel, ChannelProduct, Product, ProductInput} from '../../types';
import {loadManagedCategories, saveManagedCategories} from '../../services/storage';
import {
  calculateUnitMargin,
  computeProductStockBreakdown,
  findCategoryMatch,
  formatCurrency,
  formatPercent,
  getActiveChannelsWithProduct,
  mergeProductCategories,
  normalizeProductCategory,
  normalizeSearchText,
} from '../../utils/analytics';
import {CategoriesManagerModal} from './CategoriesManagerModal';

interface ProductsViewProps {
  products: Product[];
  channels?: Channel[];
  channelProducts?: ChannelProduct[];
  loading: boolean;
  onAddProduct: (input: ProductInput) => Promise<Product>;
  onEditProduct: (id: string, input: Partial<ProductInput>) => Promise<Product>;
  onDeleteProduct: (id: string) => Promise<void>;
  onReassignCategory?: (fromCategory: string, toCategory: string) => Promise<number>;
  onReturnProductStockToAtelier?: (productId: string) => Promise<number>;
  onAdjustAtelierStock?: (deltas: Map<string, number>) => Promise<void>;
}

const DEFAULT_FORM: ProductInput = {
  name: '',
  category: 'Boisées',
  format: '180g',
  cost_price: 5,
  sale_price: 20,
  stock: 10,
  is_active: true,
};

type StatusFilter = 'all' | 'active' | 'inactive' | 'low';

export function ProductsView({
  products,
  channels = [],
  channelProducts = [],
  loading,
  onAddProduct,
  onEditProduct,
  onDeleteProduct,
  onReassignCategory,
  onReturnProductStockToAtelier,
  onAdjustAtelierStock,
}: ProductsViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');

  const [managedCategories, setManagedCategories] = useState<string[]>(() =>
    loadManagedCategories()
  );
  const [isCategoriesModalOpen, setIsCategoriesModalOpen] = useState(false);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [form, setForm] = useState<ProductInput>({...DEFAULT_FORM});
  const [costPriceInput, setCostPriceInput] = useState(String(DEFAULT_FORM.cost_price));
  const [salePriceInput, setSalePriceInput] = useState(String(DEFAULT_FORM.sale_price));
  const [stockInput, setStockInput] = useState(String(DEFAULT_FORM.stock));
  const [isCreatingCategory, setIsCreatingCategory] = useState(false);
  const [newCategoryInput, setNewCategoryInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDeactivateProductId, setConfirmDeactivateProductId] = useState<string | null>(null);
  const [togglingProductId, setTogglingProductId] = useState<string | null>(null);
  const [stockBusyId, setStockBusyId] = useState<string | null>(null);
  const [undoToast, setUndoToast] = useState<{product: Product; label: string} | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
    };
  }, []);

  function showUndoToast(product: Product, label: string) {
    if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
    setUndoToast({product, label});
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

  useEffect(() => {
    if (!isModalOpen && !confirmDeactivateProductId) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (confirmDeactivateProductId) {
          setConfirmDeactivateProductId(null);
        } else if (isModalOpen) {
          setIsModalOpen(false);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isModalOpen, confirmDeactivateProductId]);

  const categories = useMemo(
    () => mergeProductCategories(managedCategories, products),
    [managedCategories, products]
  );

  const modalCategories = useMemo(() => {
    const current = normalizeProductCategory(form.category);
    if (findCategoryMatch(categories, current)) return categories;
    return [...categories, current].sort((a, b) => a.localeCompare(b, 'fr'));
  }, [categories, form.category]);

  function persistCategories(next: string[]) {
    const byKey = new Map<string, string>();
    for (const raw of next) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const key = normalizeSearchText(trimmed);
      if (!byKey.has(key)) byKey.set(key, trimmed);
    }
    const cleaned = Array.from(byKey.values()).sort((a, b) => a.localeCompare(b, 'fr'));
    setManagedCategories(cleaned);
    saveManagedCategories(cleaned);
  }

  function handleAddCategory(name: string) {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (findCategoryMatch(categories, trimmed)) return;
    persistCategories([...managedCategories, trimmed]);
  }

  async function handleRenameOrMergeCategory(fromName: string, toName: string) {
    const normalizedTo = normalizeProductCategory(toName);
    const fromKey = normalizeSearchText(fromName);
    const toKey = normalizeSearchText(normalizedTo);

    if (onReassignCategory) {
      await onReassignCategory(fromName, normalizedTo);
    }

    const next = managedCategories.filter((cat) => {
      const key = normalizeSearchText(cat);
      return key !== fromKey && key !== toKey;
    });
    next.push(normalizedTo);
    persistCategories(next);

    if (categoryFilter !== 'all' && normalizeSearchText(categoryFilter) === fromKey) {
      setCategoryFilter(normalizedTo);
    }
  }

  async function handleDeleteCategory(name: string, reassignTo?: string) {
    const targetKey = normalizeSearchText(name);
    if (reassignTo && onReassignCategory) {
      await onReassignCategory(name, normalizeProductCategory(reassignTo));
    }

    const next = managedCategories.filter((cat) => normalizeSearchText(cat) !== targetKey);
    if (reassignTo) {
      const normalizedReassign = normalizeProductCategory(reassignTo);
      if (!findCategoryMatch(next, normalizedReassign)) {
        next.push(normalizedReassign);
      }
    }
    persistCategories(next);

    if (categoryFilter !== 'all' && normalizeSearchText(categoryFilter) === targetKey) {
      setCategoryFilter('all');
    }
  }

  const stockBreakdownByProductId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeProductStockBreakdown>>();
    for (const product of products) {
      map.set(product.id, computeProductStockBreakdown(product, channelProducts, channels));
    }
    return map;
  }, [products, channelProducts, channels]);

  const filteredProducts = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return products.filter((product) => {
      const breakdown = stockBreakdownByProductId.get(product.id);
      const globalStock = breakdown?.globalStock ?? product.stock;
      if (statusFilter === 'active' && !product.is_active) return false;
      if (statusFilter === 'inactive' && product.is_active) return false;
      if (statusFilter === 'low' && (!product.is_active || globalStock > 5)) return false;
      if (
        categoryFilter !== 'all' &&
        normalizeProductCategory(product.category) !== categoryFilter
      ) {
        return false;
      }
      if (
        query &&
        !product.name.toLowerCase().includes(query) &&
        !product.category.toLowerCase().includes(query) &&
        !product.format.toLowerCase().includes(query)
      ) {
        return false;
      }
      return true;
    });
  }, [products, searchQuery, categoryFilter, statusFilter, stockBreakdownByProductId]);

  const activeCount = products.filter((p) => p.is_active).length;
  const totalGlobalStock = useMemo(
    () =>
      products.reduce((sum, p) => {
        const b = stockBreakdownByProductId.get(p.id);
        return sum + (b?.globalStock ?? p.stock);
      }, 0),
    [products, stockBreakdownByProductId]
  );
  const lowStockCount = products.filter((p) => {
    if (!p.is_active) return false;
    const b = stockBreakdownByProductId.get(p.id);
    return (b?.globalStock ?? p.stock) <= 5;
  }).length;

  const editingBreakdown = editingProduct
    ? stockBreakdownByProductId.get(editingProduct.id) ?? null
    : null;
  const editingActiveChannels = useMemo(
    () =>
      editingProduct
        ? getActiveChannelsWithProduct(editingProduct.id, channelProducts, channels)
        : [],
    [editingProduct, channelProducts, channels]
  );
  const isDeactivatingEditingProduct = Boolean(editingProduct?.is_active && !form.is_active);
  const totalChannelStockToReturn = editingBreakdown?.channelStock ?? 0;

  const parseDecimalDraft = (raw: string): number => {
    const normalized = raw.trim().replace(',', '.');
    if (!normalized) return NaN;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : NaN;
  };

  const previewCost = costPriceInput.trim() === '' ? 0 : parseDecimalDraft(costPriceInput);
  const previewSalePrice = salePriceInput.trim() === '' ? 0 : parseDecimalDraft(salePriceInput);
  const previewStock =
    stockInput.trim() === '' ? 0 : Number.parseInt(stockInput.trim(), 10);
  const previewMargin = calculateUnitMargin(
    Number.isFinite(previewSalePrice) ? previewSalePrice : 0,
    Number.isFinite(previewCost) ? previewCost : 0
  );

  function openCreateModal() {
    setEditingProduct(null);
    setForm({
      ...DEFAULT_FORM,
      category: categories[0] ?? 'Classiques',
    });
    setCostPriceInput(String(DEFAULT_FORM.cost_price));
    setSalePriceInput(String(DEFAULT_FORM.sale_price));
    setStockInput(String(DEFAULT_FORM.stock));
    setIsCreatingCategory(false);
    setNewCategoryInput('');
    setFormError(null);
    setIsModalOpen(true);
  }

  function openEditModal(product: Product) {
    setEditingProduct(product);
    const normalized = normalizeProductCategory(product.category);
    const matchedCategory = findCategoryMatch(categories, normalized) ?? normalized;
    setForm({
      name: product.name,
      category: matchedCategory,
      format: product.format,
      cost_price: product.cost_price,
      sale_price: product.sale_price,
      stock: product.stock,
      is_active: product.is_active,
    });
    setCostPriceInput(String(product.cost_price));
    setSalePriceInput(String(product.sale_price));
    setStockInput(String(product.stock));
    setIsCreatingCategory(false);
    setNewCategoryInput('');
    setFormError(null);
    setIsModalOpen(true);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);

    if (!form.name.trim()) {
      setFormError('Le nom du produit est requis.');
      return;
    }

    const parsedCost = costPriceInput.trim() === '' ? 0 : parseDecimalDraft(costPriceInput);
    const parsedSalePrice = salePriceInput.trim() === '' ? NaN : parseDecimalDraft(salePriceInput);
    const parsedStock =
      stockInput.trim() === '' ? 0 : Number.parseInt(stockInput.trim(), 10);

    if (!Number.isFinite(parsedCost) || parsedCost < 0) {
      setFormError('Le coût de revient doit être positif ou nul.');
      return;
    }
    if (!Number.isFinite(parsedSalePrice) || parsedSalePrice <= 0) {
      setFormError('Le prix de vente doit être supérieur à 0 €.');
      return;
    }
    if (!Number.isFinite(parsedStock) || parsedStock < 0) {
      setFormError('Le stock doit être positif ou nul.');
      return;
    }

    let resolvedCategory = normalizeProductCategory(form.category);
    if (isCreatingCategory) {
      const trimmedNewCategory = newCategoryInput.trim();
      if (!trimmedNewCategory) {
        setFormError('Veuillez saisir le nom de la nouvelle catégorie.');
        return;
      }
      const existingMatch = findCategoryMatch(categories, trimmedNewCategory);
      resolvedCategory = existingMatch ?? trimmedNewCategory;
    }

    setSubmitting(true);
    try {
      if (isCreatingCategory && !findCategoryMatch(categories, resolvedCategory)) {
        handleAddCategory(resolvedCategory);
      }
      const payload: ProductInput = {
        ...form,
        name: form.name.trim(),
        category: resolvedCategory,
        format: form.format.trim(),
        cost_price: parsedCost,
        sale_price: parsedSalePrice,
        stock: parsedStock,
      };
      if (editingProduct) {
        let returnedFromChannels = 0;
        if (editingProduct.is_active && !payload.is_active && onReturnProductStockToAtelier) {
          returnedFromChannels = await onReturnProductStockToAtelier(editingProduct.id);
        }
        const finalPayload: ProductInput =
          returnedFromChannels > 0
            ? {...payload, stock: Math.max(0, Math.round(payload.stock) + returnedFromChannels)}
            : payload;
        await onEditProduct(editingProduct.id, finalPayload);
        if (returnedFromChannels > 0) {
          setFeedback(
            `« ${finalPayload.name} » désactivé (${returnedFromChannels} unité${returnedFromChannels > 1 ? 's' : ''} remise${returnedFromChannels > 1 ? 's' : ''} en stock atelier · liaisons canaux conservées).`
          );
        } else {
          setFeedback(`« ${finalPayload.name} » mis à jour.`);
        }
      } else {
        await onAddProduct(payload);
        setFeedback(`« ${payload.name} » ajouté au catalogue.`);
      }
      setIsModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Erreur lors de la sauvegarde.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(product: Product) {
    setActionError(null);
    try {
      await onDeleteProduct(product.id);
      setConfirmDeleteId(null);
      setFeedback(`« ${product.name} » supprimé.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Suppression impossible.');
    }
  }

  const confirmDeactivateProduct = useMemo(
    () =>
      confirmDeactivateProductId
        ? products.find((p) => p.id === confirmDeactivateProductId) ?? null
        : null,
    [confirmDeactivateProductId, products]
  );

  const confirmDeactivateActiveChannels = useMemo(
    () =>
      confirmDeactivateProduct
        ? getActiveChannelsWithProduct(confirmDeactivateProduct.id, channelProducts, channels)
        : [],
    [confirmDeactivateProduct, channelProducts, channels]
  );

  const confirmDeactivateChannelStock = confirmDeactivateProduct
    ? stockBreakdownByProductId.get(confirmDeactivateProduct.id)?.channelStock ?? 0
    : 0;

  async function applyToggleActive(product: Product, nextActive: boolean) {
    setActionError(null);
    setTogglingProductId(product.id);
    try {
      if (nextActive) {
        await onEditProduct(product.id, {is_active: true});
        setFeedback(`« ${product.name} » réactivé.`);
      } else {
        let returnedFromChannels = 0;
        if (onReturnProductStockToAtelier) {
          returnedFromChannels = await onReturnProductStockToAtelier(product.id);
        }
        const patch: Partial<ProductInput> =
          returnedFromChannels > 0
            ? {
                is_active: false,
                stock: Math.max(0, Math.round(product.stock) + returnedFromChannels),
              }
            : {is_active: false};
        await onEditProduct(product.id, patch);
        showUndoToast(
          product,
          returnedFromChannels > 0
            ? `« ${product.name} » désactivé (${returnedFromChannels} u. remises en stock atelier).`
            : `« ${product.name} » désactivé.`
        );
      }
      setConfirmDeactivateProductId(null);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Impossible de modifier le statut du produit.'
      );
    } finally {
      setTogglingProductId(null);
    }
  }

  async function handleQuickAtelierStock(product: Product, delta: 1 | -1) {
    if (!onAdjustAtelierStock) return;
    if (delta === -1 && product.stock <= 0) return;
    setActionError(null);
    setStockBusyId(product.id);
    try {
      // adjustAtelierStock expects consumed amount (+ reduces, - increases)
      await onAdjustAtelierStock(new Map([[product.id, -delta]]));
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Impossible de modifier le stock atelier.'
      );
    } finally {
      setStockBusyId(null);
    }
  }

  async function handleUndoDeactivate() {
    if (!undoToast) return;
    const target = undoToast.product;
    dismissUndoToast();
    await applyToggleActive(target, true);
  }

  function handleStatusClick(product: Product) {
    if (!product.is_active) {
      void applyToggleActive(product, true);
      return;
    }
    const activeChannels = getActiveChannelsWithProduct(product.id, channelProducts, channels);
    const channelStock = stockBreakdownByProductId.get(product.id)?.channelStock ?? 0;
    if (activeChannels.length > 0 || channelStock > 0) {
      setConfirmDeactivateProductId(product.id);
      return;
    }
    void applyToggleActive(product, false);
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-stone-900 dark:text-stone-50">
            Produits
          </h1>
          <p className="mt-1.5 text-sm text-stone-600 dark:text-stone-400 tabular-nums">
            {products.length} référence{products.length > 1 ? 's' : ''}
            <span aria-hidden="true"> · </span>
            {activeCount} active{activeCount > 1 ? 's' : ''}
            <span aria-hidden="true"> · </span>
            <span className="font-medium text-stone-800 dark:text-stone-200">
              {totalGlobalStock} unité{totalGlobalStock > 1 ? 's' : ''} en stock global
            </span>
            {lowStockCount > 0 && (
              <>
                <span aria-hidden="true"> · </span>
                <span className="text-amber-700 dark:text-amber-400">
                  {lowStockCount} en stock bas (≤ 5)
                </span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setIsCategoriesModalOpen(true)}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl border border-stone-200 dark:border-white/10 bg-white dark:bg-[#14161b] text-stone-800 dark:text-stone-100 text-sm font-medium hover:bg-stone-50 dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Tag className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <span>Catégories</span>
          </button>

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl bg-amber-500 text-stone-950 text-sm font-semibold hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Ajouter un produit</span>
          </button>
        </div>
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
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search
            className="h-4 w-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            inputMode="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Rechercher par nom, catégorie ou format..."
            aria-label="Rechercher un produit"
            className="w-full min-h-[44px] pl-10 pr-10 rounded-xl border border-stone-200 dark:border-white/10 bg-white dark:bg-[#14161b] text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Effacer la recherche"
              className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="relative shrink-0">
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filtrer par catégorie"
            className="appearance-none w-full sm:w-auto min-h-[44px] pl-3.5 pr-10 rounded-xl border border-stone-200 dark:border-white/10 bg-white dark:bg-[#14161b] text-sm text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500/50 cursor-pointer"
          >
            <option value="all">Toutes les catégories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
          <ChevronDown
            className="h-4 w-4 absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none"
            aria-hidden="true"
          />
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
              {id: 'low', label: 'Stock bas'},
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

      {/* Product List */}
      <section className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] overflow-hidden">
        {loading ? (
          <div className="p-8 text-sm text-stone-500 dark:text-stone-400">
            Chargement du catalogue...
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
              Aucun produit trouvé
            </p>
            <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
              Modifiez vos filtres ou ajoutez une nouvelle bougie au catalogue.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-stone-200 dark:border-white/[0.07] text-xs font-medium text-stone-500 dark:text-stone-400">
                    <th className="py-3.5 pl-6 pr-4">Produit</th>
                    <th className="py-3.5 px-4 text-right">Coût</th>
                    <th className="py-3.5 px-4 text-right">Prix vente</th>
                    <th className="py-3.5 px-4 text-right">Marge unitaire</th>
                    <th className="py-3.5 px-4 text-right">Stock global</th>
                    <th className="py-3.5 px-4">Statut</th>
                    <th className="py-3.5 pl-4 pr-6 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200/70 dark:divide-white/[0.06] text-sm">
                  {filteredProducts.map((product) => {
                    const margin = calculateUnitMargin(product.sale_price, product.cost_price);
                    const isConfirming = confirmDeleteId === product.id;
                    const breakdown = stockBreakdownByProductId.get(product.id);
                    const globalStock = breakdown?.globalStock ?? product.stock;
                    const atelierStock = breakdown?.atelierStock ?? product.stock;
                    const activeAllocations =
                      breakdown?.allocations.filter((a) => a.allocatedStock > 0) ?? [];
                    return (
                      <tr
                        key={product.id}
                        className="hover:bg-stone-50 dark:hover:bg-white/[0.02] transition-colors"
                      >
                        <td className="py-4 pl-6 pr-4">
                          <p className="font-medium text-stone-900 dark:text-stone-100">
                            {product.name}
                          </p>
                          <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
                            {product.category}
                            {product.format ? ` · ${product.format}` : ''}
                          </p>
                          {activeAllocations.length > 0 && (
                            <p className="mt-1 text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
                              {activeAllocations
                                .map((a) => `${a.channelName} : ${a.allocatedStock}`)
                                .join(' · ')}
                            </p>
                          )}
                        </td>
                        <td className="py-4 px-4 text-right font-mono tabular-nums text-stone-600 dark:text-stone-400">
                          {formatCurrency(product.cost_price)}
                        </td>
                        <td className="py-4 px-4 text-right font-mono tabular-nums font-medium text-stone-900 dark:text-stone-100">
                          {formatCurrency(product.sale_price)}
                        </td>
                        <td className="py-4 px-4 text-right font-mono tabular-nums">
                          <span
                            className={
                              margin.amount >= 0
                                ? 'text-amber-700 dark:text-amber-400 font-medium'
                                : 'text-red-600 dark:text-red-400 font-medium'
                            }
                          >
                            {formatCurrency(margin.amount)}
                          </span>
                          <span className="block text-xs text-stone-500 dark:text-stone-400">
                            {formatPercent(margin.rate)}
                          </span>
                        </td>
                        <td className="py-4 px-4 text-right font-mono tabular-nums">
                          <span
                            className={`font-semibold ${
                              product.is_active && globalStock <= 5
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-stone-900 dark:text-stone-100'
                            }`}
                          >
                            {globalStock}
                          </span>
                          <div className="mt-1 flex items-center justify-end gap-1.5 font-sans text-[11px] text-stone-500 dark:text-stone-400 whitespace-nowrap">
                            {onAdjustAtelierStock ? (
                              <div className="inline-flex items-center gap-1 rounded-lg border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-white/[0.03] px-1 py-0.5">
                                <button
                                  type="button"
                                  disabled={stockBusyId === product.id || atelierStock <= 0}
                                  onClick={() => void handleQuickAtelierStock(product, -1)}
                                  aria-label={`Retirer 1 du stock atelier de « ${product.name} »`}
                                  className="h-5 w-5 inline-flex items-center justify-center rounded hover:bg-stone-200 dark:hover:bg-white/10 text-stone-600 dark:text-stone-300 disabled:opacity-35 cursor-pointer"
                                >
                                  <Minus className="h-3 w-3" aria-hidden="true" />
                                </button>
                                <span className="font-mono tabular-nums text-[11px] font-medium text-stone-700 dark:text-stone-200 px-0.5">
                                  Atelier {atelierStock}
                                </span>
                                <button
                                  type="button"
                                  disabled={stockBusyId === product.id}
                                  onClick={() => void handleQuickAtelierStock(product, 1)}
                                  aria-label={`Ajouter 1 au stock atelier de « ${product.name} »`}
                                  className="h-5 w-5 inline-flex items-center justify-center rounded hover:bg-stone-200 dark:hover:bg-white/10 text-stone-600 dark:text-stone-300 disabled:opacity-35 cursor-pointer"
                                >
                                  <Plus className="h-3 w-3" aria-hidden="true" />
                                </button>
                              </div>
                            ) : (
                              <span>Atelier {atelierStock}</span>
                            )}
                          </div>
                        </td>
                        <td className="py-4 px-4 text-xs">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={product.is_active}
                            disabled={togglingProductId === product.id}
                            onClick={() => handleStatusClick(product)}
                            aria-label={
                              product.is_active
                                ? `Désactiver « ${product.name} »`
                                : `Activer « ${product.name} »`
                            }
                            title={
                              product.is_active
                                ? 'Basculer pour désactiver ce produit'
                                : 'Basculer pour réactiver ce produit'
                            }
                            className="inline-flex items-center gap-2 min-h-[32px] cursor-pointer disabled:opacity-60 whitespace-nowrap group"
                          >
                            <span
                              aria-hidden="true"
                              className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors ${
                                product.is_active
                                  ? 'bg-emerald-600 dark:bg-emerald-500'
                                  : 'bg-stone-300 dark:bg-white/15'
                              }`}
                            >
                              <span
                                className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow-xs transform transition-transform mt-0.5 ${
                                  product.is_active ? 'translate-x-4.5' : 'translate-x-0.5'
                                }`}
                              />
                            </span>
                            <span
                              className={`text-xs font-medium ${
                                product.is_active
                                  ? 'text-stone-900 dark:text-stone-100'
                                  : 'text-stone-500 dark:text-stone-400'
                              }`}
                            >
                              {togglingProductId === product.id
                                ? '...'
                                : product.is_active
                                  ? 'Actif'
                                  : 'Inactif'}
                            </span>
                          </button>
                        </td>
                        <td className="py-4 pl-4 pr-6 text-right">
                          {isConfirming ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handleDelete(product)}
                                className="min-h-[34px] px-2.5 rounded-lg bg-red-600 text-white text-xs font-medium hover:bg-red-500 cursor-pointer"
                              >
                                Supprimer
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="min-h-[34px] px-2.5 rounded-lg border border-stone-200 dark:border-white/10 text-xs text-stone-600 dark:text-stone-300 cursor-pointer"
                              >
                                Annuler
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditModal(product)}
                                aria-label={`Modifier « ${product.name} »`}
                                className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100 hover:bg-stone-100 dark:hover:bg-white/[0.06] cursor-pointer"
                              >
                                <Pencil className="h-4 w-4" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(product.id)}
                                aria-label={`Supprimer « ${product.name} »`}
                                className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-stone-500 hover:text-red-600 dark:text-stone-400 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer"
                              >
                                <Trash2 className="h-4 w-4" aria-hidden="true" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card Rows */}
            <div className="md:hidden divide-y divide-stone-200/70 dark:divide-white/[0.06]">
              {filteredProducts.map((product) => {
                const margin = calculateUnitMargin(product.sale_price, product.cost_price);
                const isConfirming = confirmDeleteId === product.id;
                const breakdown = stockBreakdownByProductId.get(product.id);
                const globalStock = breakdown?.globalStock ?? product.stock;
                const atelierStock = breakdown?.atelierStock ?? product.stock;
                const activeAllocations =
                  breakdown?.allocations.filter((a) => a.allocatedStock > 0) ?? [];
                return (
                  <div key={product.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-stone-900 dark:text-stone-100">
                          {product.name}
                        </p>
                        <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
                          {product.category}
                          {product.format ? ` · ${product.format}` : ''}
                        </p>
                      </div>
                      <p className="font-mono tabular-nums text-sm font-semibold text-stone-900 dark:text-stone-100 shrink-0">
                        {formatCurrency(product.sale_price)}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="text-stone-600 dark:text-stone-400 font-mono tabular-nums">
                        Coût {formatCurrency(product.cost_price)}
                        <span aria-hidden="true"> · </span>
                        <span
                          className={
                            margin.amount >= 0
                              ? 'text-amber-700 dark:text-amber-400 font-medium'
                              : 'text-red-600 dark:text-red-400 font-medium'
                          }
                        >
                          Marge {formatCurrency(margin.amount)} ({formatPercent(margin.rate)})
                        </span>
                      </div>
                      <span
                        className={`font-mono tabular-nums shrink-0 ${
                          product.is_active && globalStock <= 5
                            ? 'text-amber-700 dark:text-amber-400 font-semibold'
                            : 'text-stone-800 dark:text-stone-100 font-medium'
                        }`}
                      >
                        Global {globalStock}
                        <span className="font-sans font-normal text-stone-500 dark:text-stone-400">
                          {' '}
                          (Atelier {atelierStock})
                        </span>
                      </span>
                    </div>

                    {activeAllocations.length > 0 && (
                      <p className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums">
                        {activeAllocations
                          .map((a) => `${a.channelName} : ${a.allocatedStock}`)
                          .join(' · ')}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={product.is_active}
                        disabled={togglingProductId === product.id}
                        onClick={() => handleStatusClick(product)}
                        aria-label={
                          product.is_active
                            ? `Désactiver « ${product.name} »`
                            : `Activer « ${product.name} »`
                        }
                        className="inline-flex items-center gap-2 min-h-[40px] cursor-pointer disabled:opacity-60 whitespace-nowrap"
                      >
                        <span
                          aria-hidden="true"
                          className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors ${
                            product.is_active
                              ? 'bg-emerald-600 dark:bg-emerald-500'
                              : 'bg-stone-300 dark:bg-white/15'
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow-xs transform transition-transform mt-0.5 ${
                              product.is_active ? 'translate-x-4.5' : 'translate-x-0.5'
                            }`}
                          />
                        </span>
                        <span
                          className={`text-xs font-medium ${
                            product.is_active
                              ? 'text-stone-900 dark:text-stone-100'
                              : 'text-stone-500 dark:text-stone-400'
                          }`}
                        >
                          {togglingProductId === product.id
                            ? '...'
                            : product.is_active
                              ? 'Actif'
                              : 'Inactif'}
                        </span>
                      </button>

                      {onAdjustAtelierStock && (
                        <div className="inline-flex items-center gap-1 rounded-lg border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-white/[0.03] px-1.5 min-h-[36px]">
                          <button
                            type="button"
                            disabled={stockBusyId === product.id || atelierStock <= 0}
                            onClick={() => void handleQuickAtelierStock(product, -1)}
                            aria-label={`Retirer 1 du stock atelier de « ${product.name} »`}
                            className="h-7 w-7 inline-flex items-center justify-center rounded hover:bg-stone-200 dark:hover:bg-white/10 text-stone-700 dark:text-stone-200 disabled:opacity-35 cursor-pointer"
                          >
                            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <span className="font-mono tabular-nums text-xs font-medium text-stone-800 dark:text-stone-200 px-1 whitespace-nowrap">
                            Atelier {atelierStock}
                          </span>
                          <button
                            type="button"
                            disabled={stockBusyId === product.id}
                            onClick={() => void handleQuickAtelierStock(product, 1)}
                            aria-label={`Ajouter 1 au stock atelier de « ${product.name} »`}
                            className="h-7 w-7 inline-flex items-center justify-center rounded hover:bg-stone-200 dark:hover:bg-white/10 text-stone-700 dark:text-stone-200 disabled:opacity-35 cursor-pointer"
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      )}

                      <div className="flex items-center justify-end gap-2">
                        {isConfirming ? (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleDelete(product)}
                              className="min-h-[40px] px-3 rounded-lg bg-red-600 text-white text-xs font-medium cursor-pointer"
                            >
                              Confirmer la suppression
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[40px] px-3 rounded-lg border border-stone-200 dark:border-white/10 text-xs text-stone-600 dark:text-stone-300 cursor-pointer"
                            >
                              Annuler
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditModal(product)}
                              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-lg border border-stone-200 dark:border-white/10 text-xs font-medium text-stone-700 dark:text-stone-200 cursor-pointer"
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Modifier</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(product.id)}
                              aria-label={`Supprimer « ${product.name} »`}
                              className="inline-flex items-center justify-center min-h-[40px] min-w-[40px] rounded-lg border border-stone-200 dark:border-white/10 text-stone-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* Product Create / Edit Modal */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="product-modal-title"
        >
          <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl border border-stone-200 dark:border-white/10 bg-white dark:bg-[#14161b] p-6 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-4">
              <h2
                id="product-modal-title"
                className="text-lg font-semibold text-stone-900 dark:text-stone-50"
              >
                {editingProduct ? 'Modifier le produit' : 'Nouveau produit'}
              </h2>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                aria-label="Fermer la fenêtre produit"
                className="min-h-[40px] min-w-[40px] -mr-2 inline-flex items-center justify-center rounded-xl text-stone-500 hover:bg-stone-100 dark:hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="product-name"
                  className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5"
                >
                  Nom du produit
                </label>
                <input
                  id="product-name"
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm((f) => ({...f, name: e.target.value}))}
                  placeholder="Ex. Ambre & Bois de Santal"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] text-sm text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="product-category"
                    className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5"
                  >
                    Catégorie
                  </label>
                  {isCreatingCategory ? (
                    <div className="flex items-center gap-2">
                      <input
                        id="product-category"
                        type="text"
                        autoFocus
                        value={newCategoryInput}
                        onChange={(e) => setNewCategoryInput(e.target.value)}
                        placeholder="Nom de la nouvelle catégorie"
                        className="w-full min-w-0 min-h-[44px] px-3.5 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setIsCreatingCategory(false);
                          setNewCategoryInput('');
                          setFormError(null);
                        }}
                        title="Revenir à la liste des catégories"
                        aria-label="Revenir à la liste des catégories"
                        className="min-h-[44px] min-w-[44px] shrink-0 inline-flex items-center justify-center rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] text-stone-500 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100 cursor-pointer"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <div className="relative">
                      <select
                        id="product-category"
                        value={
                          findCategoryMatch(modalCategories, normalizeProductCategory(form.category)) ??
                          normalizeProductCategory(form.category)
                        }
                        onChange={(e) => {
                          if (e.target.value === '__new__') {
                            setIsCreatingCategory(true);
                            setNewCategoryInput('');
                            setFormError(null);
                          } else {
                            setForm((f) => ({...f, category: e.target.value}));
                          }
                        }}
                        className="appearance-none w-full min-h-[44px] pl-3.5 pr-10 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] text-sm text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500/50 cursor-pointer"
                      >
                        {modalCategories.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                        <option value="__new__">+ Nouvelle catégorie…</option>
                      </select>
                      <ChevronDown
                        className="h-4 w-4 absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none"
                        aria-hidden="true"
                      />
                    </div>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="product-format"
                    className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5"
                  >
                    Format
                  </label>
                  <input
                    id="product-format"
                    type="text"
                    value={form.format}
                    onChange={(e) => setForm((f) => ({...f, format: e.target.value}))}
                    placeholder="180g"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] text-sm text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label
                    htmlFor="product-cost"
                    className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5"
                  >
                    Coût (€)
                  </label>
                  <input
                    id="product-cost"
                    type="text"
                    inputMode="decimal"
                    value={costPriceInput}
                    placeholder="0"
                    onChange={(e) => {
                      setCostPriceInput(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] font-mono tabular-nums text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                  />
                </div>

                <div>
                  <label
                    htmlFor="product-price"
                    className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5"
                  >
                    Prix vente (€)
                  </label>
                  <input
                    id="product-price"
                    type="text"
                    inputMode="decimal"
                    value={salePriceInput}
                    placeholder="0"
                    onChange={(e) => {
                      setSalePriceInput(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] font-mono tabular-nums text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                  />
                </div>

                <div>
                  <label
                    htmlFor="product-stock"
                    className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5"
                  >
                    Stock atelier
                  </label>
                  <input
                    id="product-stock"
                    type="text"
                    inputMode="numeric"
                    value={stockInput}
                    placeholder="0"
                    onChange={(e) => {
                      setStockInput(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] font-mono tabular-nums text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                  />
                </div>
              </div>

              {editingProduct && editingBreakdown && editingBreakdown.allocations.length > 0 && (
                <div className="rounded-xl border border-stone-200 dark:border-white/[0.08] bg-stone-50 dark:bg-white/[0.03] p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-stone-700 dark:text-stone-200">
                      Répartition par canal
                    </span>
                    <span className="font-mono tabular-nums text-stone-600 dark:text-stone-300">
                      Stock global :{' '}
                      <strong className="text-stone-900 dark:text-stone-50">
                        {Math.max(0, Number.isFinite(previewStock) ? Math.round(previewStock) : 0) +
                          editingBreakdown.channelStock}
                      </strong>
                    </span>
                  </div>
                  <div className="divide-y divide-stone-200/70 dark:divide-white/[0.06] text-xs">
                    {editingBreakdown.allocations.map((alloc) => (
                      <div
                        key={alloc.channelId}
                        className="py-1.5 flex items-center justify-between gap-2"
                      >
                        <span className="text-stone-700 dark:text-stone-300 truncate">
                          {alloc.channelName}
                          {!alloc.isActive ? ' (inactif)' : ''}
                        </span>
                        <span className="font-mono tabular-nums text-stone-600 dark:text-stone-300 shrink-0">
                          {alloc.overridePrice !== null
                            ? `${formatCurrency(alloc.overridePrice)} · `
                            : ''}
                          {alloc.allocatedStock} u.
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Automatic unit margin preview */}
              <div className="rounded-xl bg-stone-100 dark:bg-white/[0.04] px-4 py-3 flex items-center justify-between gap-4">
                <span className="text-xs font-medium text-stone-600 dark:text-stone-400">
                  Marge unitaire calculée
                </span>
                <span
                  className={`font-mono tabular-nums text-sm font-semibold ${
                    previewMargin.amount >= 0
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {formatCurrency(previewMargin.amount)} · {formatPercent(previewMargin.rate)}
                </span>
              </div>

              <label className="flex items-center gap-3 pt-1 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(e) => setForm((f) => ({...f, is_active: e.target.checked}))}
                  className="h-4 w-4 rounded accent-amber-500"
                />
                <span className="text-sm text-stone-700 dark:text-stone-300">
                  Produit actif (vendable en Caisse et ajoutable aux canaux)
                </span>
              </label>

              {isDeactivatingEditingProduct &&
                (editingActiveChannels.length > 0 || totalChannelStockToReturn > 0) && (
                  <div
                    role="alert"
                    className="rounded-xl border border-amber-400/50 bg-amber-50 dark:bg-amber-500/10 px-3.5 py-3 text-xs text-amber-900 dark:text-amber-200 space-y-1.5"
                  >
                    <p className="font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>
                        {editingActiveChannels.length > 0
                          ? `Produit encore en vente dans ${editingActiveChannels.length} ${editingActiveChannels.length > 1 ? 'canaux actifs' : 'canal actif'}`
                          : 'Stock encore présent sur des canaux'}
                      </span>
                    </p>
                    {editingActiveChannels.length > 0 && (
                      <p>
                        {editingActiveChannels
                          .map((c) => `${c.channelName} (${c.allocatedStock} u.)`)
                          .join(', ')}
                        . Il ne sera pas retiré automatiquement de ces canaux, mais il ne sera plus
                        vendable en Caisse.
                      </p>
                    )}
                    {totalChannelStockToReturn > 0 && (
                      <p className="font-medium">
                        {totalChannelStockToReturn} unité
                        {totalChannelStockToReturn > 1 ? 's' : ''} reviendr
                        {totalChannelStockToReturn > 1 ? 'ont' : 'a'} automatiquement en stock
                        atelier à l’enregistrement.
                      </p>
                    )}
                  </div>
                )}

              {formError && (
                <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
                  {formError}
                </p>
              )}

              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="min-h-[44px] px-4 rounded-xl border border-stone-200 dark:border-white/10 text-sm font-medium text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-white/[0.05] cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[44px] px-5 rounded-xl bg-amber-500 text-stone-950 text-sm font-semibold hover:bg-amber-400 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {submitting
                    ? 'Enregistrement...'
                    : editingProduct
                      ? 'Mettre à jour'
                      : 'Créer le produit'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {confirmDeactivateProduct && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="deactivate-product-title"
          onClick={(event) => {
            if (event.target === event.currentTarget) setConfirmDeactivateProductId(null);
          }}
        >
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border border-stone-200 dark:border-white/10 bg-white dark:bg-[#14161b] p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <h2
                id="deactivate-product-title"
                className="text-base font-semibold text-stone-900 dark:text-stone-50 flex items-center gap-2"
              >
                <AlertTriangle
                  className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0"
                  aria-hidden="true"
                />
                <span>Désactiver « {confirmDeactivateProduct.name} » ?</span>
              </h2>
              <button
                type="button"
                onClick={() => setConfirmDeactivateProductId(null)}
                aria-label="Fermer la confirmation"
                className="min-h-[36px] min-w-[36px] -mr-1.5 -mt-1 inline-flex items-center justify-center rounded-xl text-stone-500 hover:bg-stone-100 dark:hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="rounded-xl border border-amber-400/50 bg-amber-50 dark:bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 space-y-2">
              {confirmDeactivateActiveChannels.length > 0 && (
                <p>
                  Ce produit est encore présent dans{' '}
                  <strong>
                    {confirmDeactivateActiveChannels.length}{' '}
                    {confirmDeactivateActiveChannels.length > 1 ? 'canaux actifs' : 'canal actif'}
                  </strong>{' '}
                  :{' '}
                  {confirmDeactivateActiveChannels
                    .map((c) => `${c.channelName} (${c.allocatedStock} u.)`)
                    .join(', ')}
                  . Il ne sera pas retiré automatiquement de ces canaux, mais il ne sera plus
                  vendable en Caisse.
                </p>
              )}
              {confirmDeactivateChannelStock > 0 && (
                <p className="font-medium">
                  {confirmDeactivateChannelStock} unité
                  {confirmDeactivateChannelStock > 1 ? 's' : ''} reviendr
                  {confirmDeactivateChannelStock > 1 ? 'ont' : 'a'} automatiquement en stock atelier
                  à la confirmation.
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDeactivateProductId(null)}
                className="min-h-[42px] px-4 rounded-xl border border-stone-200 dark:border-white/10 text-sm font-medium text-stone-700 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-white/[0.05] cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={togglingProductId === confirmDeactivateProduct.id}
                onClick={() => void applyToggleActive(confirmDeactivateProduct, false)}
                className="min-h-[42px] px-4 rounded-xl bg-amber-500 text-stone-950 text-sm font-semibold hover:bg-amber-400 disabled:opacity-60 transition-colors cursor-pointer"
              >
                {togglingProductId === confirmDeactivateProduct.id
                  ? 'Désactivation...'
                  : 'Désactiver'}
              </button>
            </div>
          </div>
        </div>
      )}

      <CategoriesManagerModal
        open={isCategoriesModalOpen}
        onClose={() => setIsCategoriesModalOpen(false)}
        categories={categories}
        products={products}
        onAddCategory={handleAddCategory}
        onRenameOrMergeCategory={handleRenameOrMergeCategory}
        onDeleteCategory={handleDeleteCategory}
      />
      {undoToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 lg:bottom-6 inset-x-4 lg:inset-x-auto lg:right-6 z-40 lg:max-w-md rounded-2xl border border-stone-700/80 bg-stone-900 text-stone-100 shadow-2xl px-4 py-3 flex items-center justify-between gap-3"
        >
          <span className="text-sm font-medium leading-snug">{undoToast.label}</span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleUndoDeactivate()}
              className="min-h-[34px] px-3 inline-flex items-center gap-1.5 rounded-lg bg-amber-500 text-stone-950 text-xs font-semibold hover:bg-amber-400 cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Annuler</span>
            </button>
            <button
              type="button"
              onClick={dismissUndoToast}
              aria-label="Fermer la notification"
              className="text-stone-400 hover:text-stone-100 cursor-pointer p-0.5"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
