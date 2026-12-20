import { useEffect, useMemo, useState } from 'react';
import { Minus, Plus, Package, Trash2, X } from 'lucide-react';
import type { ArgosSettings, Channel, Product } from '../../types';
import type { DataSourceMode } from '../../hooks/useArgosData';
import { useChannelProducts } from '../../hooks/useChannelProducts';

interface ChannelProductsPanelProps {
  channel: Channel;
  products: Product[];
  settings: ArgosSettings;
  mode: DataSourceMode;
  onClose?: () => void;
}

export function ChannelProductsPanel({
  channel,
  products,
  settings,
  mode,
  onClose,
}: ChannelProductsPanelProps) {
  const {
    channelProducts,
    loading,
    error,
    upsertChannelProduct,
    removeChannelProduct,
  } = useChannelProducts({
    settings,
    enabled: mode === 'supabase',
  });

  const [selectedProductId, setSelectedProductId] = useState('');
  const [newOverridePrice, setNewOverridePrice] = useState('');
  const [newStock, setNewStock] = useState('1');
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedProductId('');
    setNewOverridePrice('');
    setNewStock('1');
    setActionError(null);
  }, [channel.id]);

  const productById = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products]
  );

  const assigned = useMemo(
    () => channelProducts.filter((cp) => cp.channel_id === channel.id),
    [channelProducts, channel.id]
  );

  const assignedIds = useMemo(
    () => new Set(assigned.map((cp) => cp.product_id)),
    [assigned]
  );

  const availableProducts = useMemo(
    () =>
      products
        .filter((p) => p.is_active && !assignedIds.has(p.id))
        .sort((a, b) => a.name.localeCompare(b.name, 'fr')),
    [products, assignedIds]
  );

  async function handleAddProduct() {
    if (!selectedProductId) return;
    setSaving(true);
    setActionError(null);
    try {
      const parsedPrice = newOverridePrice.trim()
        ? Number.parseFloat(newOverridePrice.replace(',', '.'))
        : null;
      if (newOverridePrice.trim() && !Number.isFinite(parsedPrice)) {
        setActionError('Tarif canal invalide.');
        return;
      }
      const parsedStock = Math.max(0, Number.parseInt(newStock, 10) || 0);

      await upsertChannelProduct({
        channel_id: channel.id,
        product_id: selectedProductId,
        is_listed: true,
        override_price: Number.isFinite(parsedPrice) ? parsedPrice : null,
        allocated_stock: parsedStock,
        last_restocked_at: parsedStock > 0 ? new Date().toISOString() : null,
      });

      setSelectedProductId('');
      setNewOverridePrice('');
      setNewStock('1');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Impossible d’ajouter cet article.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAdjustStock(productId: string, currentStock: number, delta: number) {
    const nextStock = Math.max(0, currentStock + delta);
    const existing = assigned.find((cp) => cp.product_id === productId);
    if (!existing) return;

    setActionError(null);
    try {
      await upsertChannelProduct({
        channel_id: channel.id,
        product_id: productId,
        is_listed: existing.is_listed,
        override_price: existing.override_price,
        allocated_stock: nextStock,
        last_restocked_at: delta > 0 ? new Date().toISOString() : existing.last_restocked_at,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Impossible de mettre à jour le stock.');
    }
  }

  async function handlePriceChange(productId: string, rawValue: string) {
    const existing = assigned.find((cp) => cp.product_id === productId);
    if (!existing) return;

    const trimmed = rawValue.trim();
    const parsed = trimmed ? Number.parseFloat(trimmed.replace(',', '.')) : null;
    if (trimmed && !Number.isFinite(parsed)) {
      setActionError('Tarif spécifique invalide.');
      return;
    }

    const previous = existing.override_price !== null && existing.override_price !== undefined
      ? Number(existing.override_price)
      : null;
    if (previous === parsed) return;

    setActionError(null);
    try {
      await upsertChannelProduct({
        channel_id: channel.id,
        product_id: productId,
        is_listed: existing.is_listed,
        override_price: parsed,
        allocated_stock: existing.allocated_stock,
        last_restocked_at: existing.last_restocked_at,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Impossible de mettre à jour le tarif.');
    }
  }

  async function handleRemoveProduct(productId: string) {
    setActionError(null);
    try {
      await removeChannelProduct(channel.id, productId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Impossible de retirer cet article.');
    }
  }

  const displayedError = actionError ?? error;

  return (
    <div className="space-y-5">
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
              {assigned.length} article{assigned.length > 1 ? 's' : ''} rattaché{assigned.length > 1 ? 's' : ''} à ce canal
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

      {mode !== 'supabase' ? (
        <div className="rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-white/[0.03] p-4 text-sm text-stone-600 dark:text-stone-300">
          Connectez Supabase dans les Réglages pour gérer et enregistrer les articles, tarifs et stocks affectés à ce canal.
        </div>
      ) : (
        <>
          {/* Formulaire d'ajout opt-in */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end bg-stone-50 dark:bg-white/[0.03] p-3.5 rounded-xl border border-stone-200/80 dark:border-white/[0.07]">
            <div className="sm:col-span-5">
              <label
                htmlFor="channel-product-select"
                className="block text-[11px] font-medium text-stone-600 dark:text-stone-400 mb-1"
              >
                Ajouter un article du catalogue
              </label>
              <select
                id="channel-product-select"
                value={selectedProductId}
                onChange={(e) => setSelectedProductId(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-stone-300 dark:border-white/15 bg-white dark:bg-[#0d0e11] px-2.5 py-2 text-xs text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
              >
                <option value="">— Choisir un article ({availableProducts.length}) —</option>
                {availableProducts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({Number(p.sale_price).toFixed(2)} € atelier)
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="channel-product-price"
                className="block text-[11px] font-medium text-stone-600 dark:text-stone-400 mb-1"
              >
                Tarif canal (€, opt.)
              </label>
              <input
                id="channel-product-price"
                type="text"
                inputMode="decimal"
                value={newOverridePrice}
                onChange={(e) => setNewOverridePrice(e.target.value)}
                placeholder="Défaut atelier"
                className="w-full min-h-[40px] rounded-lg border border-stone-300 dark:border-white/15 bg-white dark:bg-[#0d0e11] px-2.5 py-2 text-xs font-mono text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="channel-product-stock"
                className="block text-[11px] font-medium text-stone-600 dark:text-stone-400 mb-1"
              >
                Stock déposé
              </label>
              <input
                id="channel-product-stock"
                type="number"
                min={0}
                value={newStock}
                onChange={(e) => setNewStock(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-stone-300 dark:border-white/15 bg-white dark:bg-[#0d0e11] px-2.5 py-2 text-xs font-mono text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
              />
            </div>

            <div className="sm:col-span-2">
              <button
                type="button"
                disabled={!selectedProductId || saving}
                onClick={() => void handleAddProduct()}
                className="w-full min-h-[40px] inline-flex items-center justify-center gap-1 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-stone-950 text-xs font-semibold px-3 py-2 cursor-pointer transition-colors"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Ajouter
              </button>
            </div>
          </div>

          {displayedError && (
            <p
              role="alert"
              className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 rounded-lg px-3 py-2"
            >
              {displayedError}
            </p>
          )}

          {/* Liste des articles affectés */}
          {loading ? (
            <p className="text-xs text-stone-500 dark:text-stone-400 py-4">Chargement des articles...</p>
          ) : assigned.length === 0 ? (
            <p className="text-xs text-stone-500 dark:text-stone-400 italic py-4">
              Aucun article affecté pour l’instant. Utilisez le sélecteur ci-dessus pour ajouter uniquement ceux présents sur ce canal.
            </p>
          ) : (
            <div className="divide-y divide-stone-200 dark:divide-white/[0.08]">
              {assigned.map((cp) => {
                const product = productById.get(cp.product_id);
                const defaultPrice = product ? Number(product.sale_price) : 0;
                const effectivePrice =
                  cp.override_price !== null && cp.override_price !== undefined
                    ? Number(cp.override_price)
                    : defaultPrice;

                return (
                  <div
                    key={cp.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                        {product?.name ?? 'Produit inconnu'}
                      </p>
                      <p className="text-xs text-stone-500 dark:text-stone-400 tabular-nums">
                        Atelier : {defaultPrice.toFixed(2)} € · Effectif :{' '}
                        <span className="font-medium text-amber-700 dark:text-amber-400">
                          {effectivePrice.toFixed(2)} €
                        </span>
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {/* Tarif spécifique */}
                      <input
                        key={`${cp.id}-${cp.override_price ?? ''}`}
                        type="text"
                        inputMode="decimal"
                        defaultValue={cp.override_price !== null ? String(cp.override_price) : ''}
                        placeholder={defaultPrice.toFixed(2)}
                        onBlur={(e) => void handlePriceChange(cp.product_id, e.target.value)}
                        title="Tarif spécifique (laisser vide = tarif atelier)"
                        aria-label={`Tarif spécifique pour ${product?.name ?? 'cet article'}`}
                        className="w-20 min-h-[36px] rounded-lg border border-stone-300 dark:border-white/15 bg-white dark:bg-[#0d0e11] px-2 py-1 text-xs font-mono text-right text-stone-900 dark:text-stone-100 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                      />

                      {/* Stock alloué */}
                      <div className="inline-flex items-center rounded-lg border border-stone-300 dark:border-white/15 overflow-hidden">
                        <button
                          type="button"
                          onClick={() => void handleAdjustStock(cp.product_id, cp.allocated_stock, -1)}
                          className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center hover:bg-stone-100 dark:hover:bg-white/10 cursor-pointer"
                          aria-label={`Retirer 1 exemplaire de ${product?.name ?? 'cet article'}`}
                        >
                          <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                        <span className="px-2 text-xs font-mono font-semibold min-w-[2.25rem] text-center tabular-nums text-stone-900 dark:text-stone-100">
                          {cp.allocated_stock}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleAdjustStock(cp.product_id, cp.allocated_stock, 1)}
                          className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center hover:bg-stone-100 dark:hover:bg-white/10 cursor-pointer"
                          aria-label={`Ajouter 1 exemplaire de ${product?.name ?? 'cet article'}`}
                        >
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>

                      {/* Retirer du canal */}
                      <button
                        type="button"
                        onClick={() => void handleRemoveProduct(cp.product_id)}
                        aria-label={`Retirer ${product?.name ?? 'cet article'} de ce canal`}
                        className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center text-stone-400 hover:text-red-600 dark:hover:text-red-400 rounded-lg hover:bg-red-50 dark:hover:bg-red-500/10 cursor-pointer"
                        title="Retirer de ce canal"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}