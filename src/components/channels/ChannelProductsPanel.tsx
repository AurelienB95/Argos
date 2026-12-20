import { useMemo, useState } from 'react';
import { Minus, Plus, Store, Trash2 } from 'lucide-react';
import type { ArgosSettings, Channel, Product } from '../../types';
import { useChannelProducts } from '../../hooks/useChannelProducts';

interface ChannelProductsPanelProps {
  channel: Channel;
  products: Product[];
  settings: ArgosSettings;
  mode: 'supabase' | 'demo';
}

export function ChannelProductsPanel({
  channel,
  products,
  settings,
  mode,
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
    try {
      const parsedPrice = newOverridePrice.trim()
        ? Number.parseFloat(newOverridePrice.replace(',', '.'))
        : null;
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
    } finally {
      setSaving(false);
    }
  }

  async function handleAdjustStock(productId: string, currentStock: number, delta: number) {
    const nextStock = Math.max(0, currentStock + delta);
    const existing = assigned.find((cp) => cp.product_id === productId);
    if (!existing) return;

    await upsertChannelProduct({
      channel_id: channel.id,
      product_id: productId,
      is_listed: existing.is_listed,
      override_price: existing.override_price,
      allocated_stock: nextStock,
      last_restocked_at: delta > 0 ? new Date().toISOString() : existing.last_restocked_at,
    });
  }

  async function handlePriceChange(productId: string, rawValue: string) {
    const existing = assigned.find((cp) => cp.product_id === productId);
    if (!existing) return;

    const trimmed = rawValue.trim();
    const parsed = trimmed ? Number.parseFloat(trimmed.replace(',', '.')) : null;
    if (trimmed && !Number.isFinite(parsed)) return;

    await upsertChannelProduct({
      channel_id: channel.id,
      product_id: productId,
      is_listed: existing.is_listed,
      override_price: parsed,
      allocated_stock: existing.allocated_stock,
      last_restocked_at: existing.last_restocked_at,
    });
  }

  if (mode !== 'supabase') {
    return (
      <div className="rounded-xl border border-stone-200 dark:border-white/10 p-4 text-xs text-stone-500">
        Connectez Supabase dans les Réglages pour gérer les articles affectés à ce canal.
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-stone-200 dark:border-white/10 bg-white/80 dark:bg-stone-900/60 p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Store className="w-4 h-4 text-indigo-500" />
          <h3 className="text-sm font-semibold text-stone-900 dark:text-stone-100">
            Articles affectés — {channel.name}
          </h3>
        </div>
        <span className="text-xs px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 font-medium">
          {assigned.length} article{assigned.length > 1 ? 's' : ''}
        </span>
      </div>

      {/* Formulaire d'ajout opt-in */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end bg-stone-50 dark:bg-white/[0.03] p-3 rounded-xl border border-stone-200/70 dark:border-white/5">
        <div className="sm:col-span-5">
          <label className="block text-[11px] font-medium text-stone-500 mb-1">
            Ajouter un article du catalogue
          </label>
          <select
            value={selectedProductId}
            onChange={(e) => setSelectedProductId(e.target.value)}
            className="w-full rounded-lg border border-stone-300 dark:border-white/15 bg-white dark:bg-stone-950 px-2.5 py-2 text-xs"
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
          <label className="block text-[11px] font-medium text-stone-500 mb-1">
            Tarif canal (€, opt.)
          </label>
          <input
            type="text"
            inputMode="decimal"
            value={newOverridePrice}
            onChange={(e) => setNewOverridePrice(e.target.value)}
            placeholder="Défaut atelier"
            className="w-full rounded-lg border border-stone-300 dark:border-white/15 bg-white dark:bg-stone-950 px-2.5 py-2 text-xs"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="block text-[11px] font-medium text-stone-500 mb-1">
            Stock déposé
          </label>
          <input
            type="number"
            min={0}
            value={newStock}
            onChange={(e) => setNewStock(e.target.value)}
            className="w-full rounded-lg border border-stone-300 dark:border-white/15 bg-white dark:bg-stone-950 px-2.5 py-2 text-xs"
          />
        </div>

        <div className="sm:col-span-2">
          <button
            type="button"
            disabled={!selectedProductId || saving}
            onClick={() => void handleAddProduct()}
            className="w-full inline-flex items-center justify-center gap-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold px-3 py-2 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Ajouter
          </button>
        </div>
      </div>

      {error && (
        <p className="text-xs text-red-500 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2">
          {error}
        </p>
      )}

      {/* Liste des articles affectés */}
      {loading ? (
        <p className="text-xs text-stone-500">Chargement des articles...</p>
      ) : assigned.length === 0 ? (
        <p className="text-xs text-stone-500 italic py-2">
          Aucun article affecté pour l’instant. Utilise le sélecteur ci-dessus pour ajouter uniquement ceux présents sur ce canal.
        </p>
      ) : (
        <div className="divide-y divide-stone-200 dark:divide-white/10">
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
                className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-stone-900 dark:text-stone-100 truncate">
                    {product?.name ?? 'Produit inconnu'}
                  </p>
                  <p className="text-[11px] text-stone-500">
                    Atelier : {defaultPrice.toFixed(2)} € · Effectif :{' '}
                    <span className="font-medium text-indigo-600 dark:text-indigo-300">
                      {effectivePrice.toFixed(2)} €
                    </span>
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {/* Tarif spécifique */}
                  <input
                    type="text"
                    inputMode="decimal"
                    defaultValue={cp.override_price !== null ? String(cp.override_price) : ''}
                    placeholder={defaultPrice.toFixed(2)}
                    onBlur={(e) => void handlePriceChange(cp.product_id, e.target.value)}
                    title="Tarif spécifique (laisser vide = tarif atelier)"
                    className="w-20 rounded-lg border border-stone-300 dark:border-white/15 bg-white dark:bg-stone-950 px-2 py-1 text-xs text-right"
                  />

                  {/* Stock alloué */}
                  <div className="inline-flex items-center rounded-lg border border-stone-300 dark:border-white/15 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => void handleAdjustStock(cp.product_id, cp.allocated_stock, -1)}
                      className="p-1.5 hover:bg-stone-100 dark:hover:bg-white/10 cursor-pointer"
                      aria-label="Retirer 1"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="px-2 text-xs font-mono font-semibold min-w-[2rem] text-center">
                      {cp.allocated_stock}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleAdjustStock(cp.product_id, cp.allocated_stock, 1)}
                      className="p-1.5 hover:bg-stone-100 dark:hover:bg-white/10 cursor-pointer"
                      aria-label="Ajouter 1"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>

                  {/* Retirer du canal */}
                  <button
                    type="button"
                    onClick={() => void removeChannelProduct(channel.id, cp.product_id)}
                    className="p-1.5 text-stone-400 hover:text-red-500 rounded-lg hover:bg-red-500/10 cursor-pointer"
                    title="Retirer de ce canal"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}