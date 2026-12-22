import {useCallback, useEffect, useState} from 'react';
import type {ArgosSettings, ChannelProduct, ChannelProductInput, Product} from '../types';
import {getSupabaseClient} from '../services/supabase';
import {
  generateLocalId,
  loadLocalChannelProducts,
  saveLocalChannelProducts,
} from '../services/storage';
import {makeChannelProductKey, parseChannelProductKey} from '../utils/analytics';

interface UseChannelProductsOptions {
  settings: ArgosSettings;
  enabled: boolean;
  localMode?: boolean;
}

export function useChannelProducts({
  settings,
  enabled,
  localMode = false,
}: UseChannelProductsOptions) {
  const [channelProducts, setChannelProducts] = useState<ChannelProduct[]>(() =>
    localMode ? loadLocalChannelProducts() : []
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadChannelProducts = useCallback(async () => {
    if (localMode) {
      setError(null);
      setChannelProducts(loadLocalChannelProducts());
      setLoading(false);
      return;
    }

    if (!enabled) {
      setChannelProducts([]);
      return;
    }
    const client = getSupabaseClient(settings);
    if (!client) return;

    setLoading(true);
    setError(null);
    try {
      const {data, error: sbError} = await client
        .from('channel_products')
        .select('*')
        .order('updated_at', {ascending: false});

      if (sbError) throw sbError;
      setChannelProducts(
        ((data as ChannelProduct[]) ?? []).map((row) => ({
          ...row,
          override_price:
            row.override_price !== null && row.override_price !== undefined
              ? Number(row.override_price)
              : null,
          allocated_stock: Math.max(0, Math.round(Number(row.allocated_stock) || 0)),
          is_listed: row.is_listed !== false,
        }))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur chargement channel_products');
    } finally {
      setLoading(false);
    }
  }, [enabled, localMode, settings]);

  useEffect(() => {
    void loadChannelProducts();
  }, [loadChannelProducts]);

  const upsertChannelProduct = useCallback(
    async (
      input: ChannelProductInput,
      options?: {product?: Product | null; requireActiveOnCreate?: boolean}
    ): Promise<ChannelProduct | null> => {
      const existing = channelProducts.find(
        (cp) => cp.channel_id === input.channel_id && cp.product_id === input.product_id
      );

      if (
        !existing &&
        options?.requireActiveOnCreate !== false &&
        options?.product &&
        !options.product.is_active
      ) {
        throw new Error(
          `Impossible d’ajouter « ${options.product.name} » : seul un produit actif peut être affecté à un canal.`
        );
      }

      const nowIso = new Date().toISOString();
      const nextStock = Math.max(0, Math.round(input.allocated_stock ?? existing?.allocated_stock ?? 0));
      const payload = {
        channel_id: input.channel_id,
        product_id: input.product_id,
        is_listed: input.is_listed ?? existing?.is_listed ?? true,
        override_price:
          input.override_price !== undefined
            ? input.override_price
            : existing?.override_price ?? null,
        allocated_stock: nextStock,
        last_restocked_at:
          input.last_restocked_at !== undefined
            ? input.last_restocked_at
            : existing?.last_restocked_at ?? null,
        updated_at: nowIso,
      };

      if (localMode) {
        const saved: ChannelProduct = {
          id: existing?.id ?? generateLocalId('cp'),
          created_at: existing?.created_at ?? nowIso,
          ...payload,
        };
        setChannelProducts((prev) => {
          const idx = prev.findIndex(
            (cp) => cp.channel_id === saved.channel_id && cp.product_id === saved.product_id
          );
          const next =
            idx === -1
              ? [saved, ...prev]
              : prev.map((item, i) => (i === idx ? saved : item));
          saveLocalChannelProducts(next);
          return next;
        });
        return saved;
      }

      const client = getSupabaseClient(settings);
      if (!client) return null;

      const {data, error: sbError} = await client
        .from('channel_products')
        .upsert(payload, {onConflict: 'channel_id,product_id'})
        .select('*')
        .single();

      if (sbError) throw sbError;
      const saved: ChannelProduct = {
        ...(data as ChannelProduct),
        override_price:
          data.override_price !== null && data.override_price !== undefined
            ? Number(data.override_price)
            : null,
        allocated_stock: Math.max(0, Math.round(Number(data.allocated_stock) || 0)),
        is_listed: data.is_listed !== false,
      };

      setChannelProducts((prev) => {
        const idx = prev.findIndex(
          (cp) => cp.channel_id === saved.channel_id && cp.product_id === saved.product_id
        );
        if (idx === -1) return [saved, ...prev];
        const copy = [...prev];
        copy[idx] = saved;
        return copy;
      });
      return saved;
    },
    [channelProducts, localMode, settings]
  );

  const bulkUpsertChannelProducts = useCallback(
    async (inputs: ChannelProductInput[]): Promise<ChannelProduct[]> => {
      if (inputs.length === 0) return [];
      const nowIso = new Date().toISOString();

      if (localMode) {
        const savedList: ChannelProduct[] = [];
        setChannelProducts((prev) => {
          const byKey = new Map(
            prev.map((cp) => [makeChannelProductKey(cp.channel_id, cp.product_id), cp])
          );
          for (const input of inputs) {
            const key = makeChannelProductKey(input.channel_id, input.product_id);
            const existing = byKey.get(key);
            const saved: ChannelProduct = {
              id: existing?.id ?? generateLocalId('cp'),
              channel_id: input.channel_id,
              product_id: input.product_id,
              is_listed: input.is_listed ?? true,
              override_price: input.override_price ?? null,
              allocated_stock: Math.max(0, Math.round(input.allocated_stock ?? 0)),
              last_restocked_at: input.last_restocked_at ?? existing?.last_restocked_at ?? null,
              created_at: existing?.created_at ?? nowIso,
              updated_at: nowIso,
            };
            byKey.set(key, saved);
            savedList.push(saved);
          }
          const next = Array.from(byKey.values());
          saveLocalChannelProducts(next);
          return next;
        });
        return savedList;
      }

      const client = getSupabaseClient(settings);
      if (!client) return [];

      const payloads = inputs.map((input) => ({
        channel_id: input.channel_id,
        product_id: input.product_id,
        is_listed: input.is_listed ?? true,
        override_price: input.override_price ?? null,
        allocated_stock: Math.max(0, Math.round(input.allocated_stock ?? 0)),
        last_restocked_at: input.last_restocked_at ?? null,
        updated_at: nowIso,
      }));

      const {data, error: sbError} = await client
        .from('channel_products')
        .upsert(payloads, {onConflict: 'channel_id,product_id'})
        .select('*');

      if (sbError) throw sbError;
      const savedRows = ((data as ChannelProduct[]) ?? []).map((row) => ({
        ...row,
        override_price:
          row.override_price !== null && row.override_price !== undefined
            ? Number(row.override_price)
            : null,
        allocated_stock: Math.max(0, Math.round(Number(row.allocated_stock) || 0)),
        is_listed: row.is_listed !== false,
      }));

      setChannelProducts((prev) => {
        const byKey = new Map(
          prev.map((cp) => [makeChannelProductKey(cp.channel_id, cp.product_id), cp])
        );
        for (const row of savedRows) {
          byKey.set(makeChannelProductKey(row.channel_id, row.product_id), row);
        }
        return Array.from(byKey.values());
      });
      return savedRows;
    },
    [localMode, settings]
  );

  const removeChannelProduct = useCallback(
    async (channelId: string, productId: string): Promise<number> => {
      const existing = channelProducts.find(
        (cp) => cp.channel_id === channelId && cp.product_id === productId
      );
      const returnedStock = Math.max(0, Math.round(Number(existing?.allocated_stock) || 0));

      if (localMode) {
        setChannelProducts((prev) => {
          const next = prev.filter(
            (cp) => !(cp.channel_id === channelId && cp.product_id === productId)
          );
          saveLocalChannelProducts(next);
          return next;
        });
        return returnedStock;
      }

      const client = getSupabaseClient(settings);
      if (!client) return 0;

      const {error: sbError} = await client
        .from('channel_products')
        .delete()
        .eq('channel_id', channelId)
        .eq('product_id', productId);

      if (sbError) throw sbError;
      setChannelProducts((prev) =>
        prev.filter((cp) => !(cp.channel_id === channelId && cp.product_id === productId))
      );
      return returnedStock;
    },
    [channelProducts, localMode, settings]
  );

  // Apply net consumed deltas (`+qty` = sell/decrease, `-qty` = restore/increase)
  const applyChannelStockDeltas = useCallback(
    async (deltas: Map<string, number>): Promise<void> => {
      if (deltas.size === 0) return;
      const nowIso = new Date().toISOString();

      if (localMode) {
        setChannelProducts((prev) => {
          const next = prev.map((cp) => {
            const key = makeChannelProductKey(cp.channel_id, cp.product_id);
            const consumed = deltas.get(key);
            if (!consumed) return cp;
            return {
              ...cp,
              allocated_stock: Math.max(0, cp.allocated_stock - consumed),
              updated_at: nowIso,
            };
          });
          saveLocalChannelProducts(next);
          return next;
        });
        return;
      }

      // Optimistic state update + persisted read-fresh updates per channel row on Supabase
      setChannelProducts((prev) =>
        prev.map((cp) => {
          const key = makeChannelProductKey(cp.channel_id, cp.product_id);
          const consumed = deltas.get(key);
          if (!consumed) return cp;
          return {
            ...cp,
            allocated_stock: Math.max(0, cp.allocated_stock - consumed),
            updated_at: nowIso,
          };
        })
      );

      const client = getSupabaseClient(settings);
      if (!client || !enabled) return;

      for (const [key, consumed] of Array.from(deltas.entries())) {
        if (!consumed) continue;
        const parsed = parseChannelProductKey(key);
        if (!parsed) continue;
        try {
          const {data: latest} = await client
            .from('channel_products')
            .select('allocated_stock')
            .eq('channel_id', parsed.channelId)
            .eq('product_id', parsed.productId)
            .maybeSingle();
          const currentDbStock =
            latest && typeof latest.allocated_stock === 'number'
              ? latest.allocated_stock
              : channelProducts.find(
                  (cp) =>
                    cp.channel_id === parsed.channelId && cp.product_id === parsed.productId
                )?.allocated_stock ?? 0;
          const nextStock = Math.max(0, Math.round(currentDbStock) - consumed);
          await client
            .from('channel_products')
            .update({allocated_stock: nextStock, updated_at: nowIso})
            .eq('channel_id', parsed.channelId)
            .eq('product_id', parsed.productId);
        } catch (err) {
          console.error('Erreur mise à jour stock canal:', err);
        }
      }
    },
    [channelProducts, enabled, localMode, settings]
  );

  // Zero allocated_stock across all channels for a deactivated product WITHOUT removing rows
  const returnProductStockToAtelier = useCallback(
    async (productId: string): Promise<number> => {
      const affected = channelProducts.filter(
        (cp) => cp.product_id === productId && cp.allocated_stock > 0
      );
      if (affected.length === 0) return 0;

      const returnedTotal = affected.reduce(
        (sum, cp) => sum + Math.max(0, Math.round(Number(cp.allocated_stock) || 0)),
        0
      );
      const nowIso = new Date().toISOString();

      if (localMode) {
        setChannelProducts((prev) => {
          const next = prev.map((cp) =>
            cp.product_id === productId && cp.allocated_stock > 0
              ? {...cp, allocated_stock: 0, updated_at: nowIso}
              : cp
          );
          saveLocalChannelProducts(next);
          return next;
        });
        return returnedTotal;
      }

      const client = getSupabaseClient(settings);
      if (!client) return 0;

      const {error: sbError} = await client
        .from('channel_products')
        .update({allocated_stock: 0, updated_at: nowIso})
        .eq('product_id', productId)
        .gt('allocated_stock', 0);

      if (sbError) throw sbError;

      setChannelProducts((prev) =>
        prev.map((cp) =>
          cp.product_id === productId && cp.allocated_stock > 0
            ? {...cp, allocated_stock: 0, updated_at: nowIso}
            : cp
        )
      );
      return returnedTotal;
    },
    [channelProducts, localMode, settings]
  );

  const getProductsForChannel = useCallback(
    (channelId: string) => channelProducts.filter((cp) => cp.channel_id === channelId),
    [channelProducts]
  );

  const getEffectivePrice = useCallback(
    (product: Pick<Product, 'id' | 'sale_price'>, channelId: string | null | undefined): number => {
      if (!channelId) return product.sale_price;
      const found = channelProducts.find(
        (cp) => cp.channel_id === channelId && cp.product_id === product.id
      );
      if (found && found.override_price !== null && found.override_price !== undefined) {
        return Number(found.override_price);
      }
      return Number(product.sale_price);
    },
    [channelProducts]
  );

  return {
    channelProducts,
    loading,
    error,
    reload: loadChannelProducts,
    upsertChannelProduct,
    bulkUpsertChannelProducts,
    removeChannelProduct,
    applyChannelStockDeltas,
    returnProductStockToAtelier,
    getProductsForChannel,
    getEffectivePrice,
  };
}
