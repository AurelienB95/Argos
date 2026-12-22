import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {
  ArgosSettings,
  Channel,
  ChannelInput,
  ChannelProduct,
  NewSalePayload,
  PaymentMethod,
  Product,
  ProductInput,
  QueuedSale,
  Sale,
  SaleItem,
  UpdateSalePayload,
} from '../types';
import {
  generateLocalId,
  loadActiveChannelId,
  loadLocalChannels,
  loadLocalProducts,
  loadLocalSales,
  loadOfflineQueue,
  resetLocalDemoData,
  saveActiveChannelId,
  saveLocalChannels,
  saveLocalProducts,
  saveLocalSales,
  saveOfflineQueue,
} from '../services/storage';
import {
  createChannel as sbCreateChannel,
  createProduct as sbCreateProduct,
  createSale as sbCreateSale,
  deleteChannel as sbDeleteChannel,
  deleteProduct as sbDeleteProduct,
  deleteSale as sbDeleteSale,
  fetchChannels as sbFetchChannels,
  fetchProducts as sbFetchProducts,
  fetchSales as sbFetchSales,
  getSupabaseClient,
  isSupabaseConfigured,
  linkSaleSumUpTransaction as sbLinkSaleSumUpTransaction,
  updateChannel as sbUpdateChannel,
  updateProduct as sbUpdateProduct,
  updateSale as sbUpdateSale,
  updateSalePaymentMethod as sbUpdateSalePaymentMethod,
} from '../services/supabase';
import {
  computeEditSaleStockPlan,
  computeSaleStockPlan,
  generateUUID,
  isLikelyNetworkError,
  mergeSalesWithQueue,
  normalizeProductCategory,
  normalizeSearchText,
  roundCurrency,
  toSaleItemPaymentMethod,
  validateActiveSaleItems,
} from '../utils/analytics';

export type DataSourceMode = 'local' | 'supabase';

export interface ChannelStockAdapter {
  channelProducts: ChannelProduct[];
  onApplyChannelStockDeltas: (deltas: Map<string, number>) => Promise<void>;
  onReloadChannelProducts?: () => Promise<void>;
}

export function useArgosData(settings: ArgosSettings, channelStockAdapter?: ChannelStockAdapter) {
  const usingSupabase = useMemo(() => isSupabaseConfigured(settings), [settings]);
  const mode: DataSourceMode = usingSupabase ? 'supabase' : 'local';
  const channelProducts = channelStockAdapter?.channelProducts ?? [];
  const onApplyChannelStockDeltas = channelStockAdapter?.onApplyChannelStockDeltas;
  const onReloadChannelProducts = channelStockAdapter?.onReloadChannelProducts;

  const [products, setProducts] = useState<Product[]>(() =>
    usingSupabase ? [] : loadLocalProducts()
  );
  const [sales, setSales] = useState<Sale[]>(() => (usingSupabase ? [] : loadLocalSales()));
  const [offlineQueue, setOfflineQueue] = useState<QueuedSale[]>(() => loadOfflineQueue());
  const [isSyncingQueue, setIsSyncingQueue] = useState(false);
  const [queueError, setQueueError] = useState<string | null>(null);
  const syncingRef = useRef(false);
  const queueEpochRef = useRef(0);
  const [channels, setChannels] = useState<Channel[]>(() =>
    usingSupabase ? [] : loadLocalChannels()
  );
  const [activeChannelId, setActiveChannelIdState] = useState<string | null>(() =>
    loadActiveChannelId()
  );
  const [loading, setLoading] = useState(usingSupabase);
  const [error, setError] = useState<string | null>(null);

  const setActiveChannelId = useCallback((channelId: string | null) => {
    setActiveChannelIdState(channelId);
    saveActiveChannelId(channelId);
  }, []);

  const refresh = useCallback(async () => {
    setError(null);
    if (!usingSupabase) {
      const localProducts = loadLocalProducts();
      const localSales = loadLocalSales();
      const localChannels = loadLocalChannels();
      setProducts(localProducts);
      setSales(localSales);
      setChannels(localChannels);
      setLoading(false);
      return;
    }

    const client = getSupabaseClient(settings);
    if (!client) {
      setError('Configuration Supabase invalide.');
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const [fetchedProducts, fetchedSales, fetchedChannels] = await Promise.all([
        sbFetchProducts(client),
        sbFetchSales(client),
        sbFetchChannels(client),
      ]);
      setProducts(fetchedProducts);
      setSales(fetchedSales);
      setChannels(fetchedChannels);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors du chargement Supabase.');
    } finally {
      setLoading(false);
    }
  }, [settings, usingSupabase]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const syncOfflineQueue = useCallback(async () => {
    if (!usingSupabase || syncingRef.current) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    const currentQueue = loadOfflineQueue();
    if (currentQueue.length === 0) return;

    const client = getSupabaseClient(settings);
    if (!client) return;

    const epoch = queueEpochRef.current;
    syncingRef.current = true;
    setIsSyncingQueue(true);
    setQueueError(null);

    const remaining: QueuedSale[] = [];
    const syncedSales: Sale[] = [];
    let lastFailureMessage: string | null = null;

    try {
      for (const item of currentQueue) {
        if (epoch !== queueEpochRef.current) {
          break;
        }
        try {
          const synced = await sbCreateSale(
            client,
            {...item.payload, id: item.id},
            products,
            {skipProductStockUpdate: true}
          );
          const plan = computeSaleStockPlan(
            item.payload.items,
            item.payload.channel_id ?? null,
            products,
            channelProducts
          );
          if (plan.channelDeltas.size > 0 && onApplyChannelStockDeltas) {
            await onApplyChannelStockDeltas(plan.channelDeltas);
          }
          if (plan.atelierDeltas.size > 0) {
            for (const [productId, consumed] of Array.from(plan.atelierDeltas.entries())) {
              const {data: latest} = await client
                .from('products')
                .select('stock')
                .eq('id', productId)
                .maybeSingle();
              const baseStock =
                latest && typeof latest.stock === 'number'
                  ? latest.stock
                  : products.find((p) => p.id === productId)?.stock ?? 0;
              await client
                .from('products')
                .update({stock: Math.max(0, Math.round(baseStock) - consumed)})
                .eq('id', productId);
            }
          }
          syncedSales.push(synced);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Erreur de synchronisation';
          lastFailureMessage = msg;
          remaining.push({
            ...item,
            attempts: item.attempts + 1,
            lastError: msg,
          });
        }
      }

      if (epoch === queueEpochRef.current) {
        saveOfflineQueue(remaining);
        setOfflineQueue(remaining);
        setQueueError(lastFailureMessage);
      }

      if (syncedSales.length > 0) {
        setSales((prev) => {
          const byId = new Map(prev.map((s) => [s.id, s]));
          for (const sale of syncedSales) {
            byId.set(sale.id, sale);
          }
          return Array.from(byId.values()).sort(
            (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
          );
        });
      }
    } finally {
      syncingRef.current = false;
      setIsSyncingQueue(false);
    }
  }, [channelProducts, onApplyChannelStockDeltas, products, settings, usingSupabase]);

  const clearOfflineQueue = useCallback(() => {
    const currentQueue = loadOfflineQueue();
    queueEpochRef.current += 1;
    saveOfflineQueue([]);
    setOfflineQueue([]);
    setQueueError(null);

    if (currentQueue.length > 0 && usingSupabase) {
      const restoreByProductId = new Map<string, number>();
      for (const queued of currentQueue) {
        for (const item of queued.sale.items) {
          if (!item.product_id) continue;
          restoreByProductId.set(
            item.product_id,
            (restoreByProductId.get(item.product_id) ?? 0) + item.quantity
          );
        }
      }
      if (restoreByProductId.size > 0) {
        setProducts((prev) =>
          prev.map((product) => {
            const delta = restoreByProductId.get(product.id);
            return delta ? {...product, stock: product.stock + delta} : product;
          })
        );
      }
    }
  }, [usingSupabase]);

  // Auto-replay queued sales when the browser comes back online
  useEffect(() => {
    if (!usingSupabase) return;
    const handleOnline = () => {
      void syncOfflineQueue();
    };
    window.addEventListener('online', handleOnline);
    if (navigator.onLine && offlineQueue.length > 0) {
      void syncOfflineQueue();
    }
    return () => window.removeEventListener('online', handleOnline);
  }, [offlineQueue.length, syncOfflineQueue, usingSupabase]);

  // Keep activeChannelId valid when channels list loads/updates
  useEffect(() => {
    if (channels.length === 0) return;
    if (activeChannelId && channels.some((c) => c.id === activeChannelId)) return;
    const firstActive = channels.find((c) => c.is_active) ?? channels[0];
    if (firstActive) {
      setActiveChannelIdState(firstActive.id);
      saveActiveChannelId(firstActive.id);
    }
  }, [channels, activeChannelId]);

  const addChannel = useCallback(
    async (input: ChannelInput): Promise<Channel> => {
      setError(null);
      if (!usingSupabase) {
        const created: Channel = {
          id: generateLocalId('chan'),
          name: input.name.trim(),
          type: input.type,
          stand_fee: input.type === 'market' ? roundCurrency(Math.max(0, input.stand_fee)) : 0,
          commission_rate:
            input.type === 'consignment'
              ? roundCurrency(Math.max(0, Math.min(100, input.commission_rate)))
              : 0,
          start_date: input.start_date || null,
          end_date: input.end_date || null,
          is_active: input.is_active,
          created_at: new Date().toISOString(),
        };
        setChannels((prev) => {
          const next = [created, ...prev];
          saveLocalChannels(next);
          return next;
        });
        setActiveChannelId(created.id);
        return created;
      }

      const client = getSupabaseClient(settings);
      if (!client) throw new Error('Supabase non configuré.');
      const created = await sbCreateChannel(client, input);
      setChannels((prev) => [created, ...prev]);
      setActiveChannelId(created.id);
      return created;
    },
    [settings, usingSupabase, setActiveChannelId]
  );

  const editChannel = useCallback(
    async (id: string, input: Partial<ChannelInput>): Promise<Channel> => {
      setError(null);
      if (!usingSupabase) {
        let updated: Channel | null = null;
        setChannels((prev) => {
          const next = prev.map((channel) => {
            if (channel.id !== id) return channel;
            const nextType = input.type ?? channel.type;
            const nextStandFee =
              nextType === 'market'
                ? roundCurrency(Math.max(0, input.stand_fee ?? channel.stand_fee))
                : 0;
            const nextCommission =
              nextType === 'consignment'
                ? roundCurrency(
                    Math.max(0, Math.min(100, input.commission_rate ?? channel.commission_rate))
                  )
                : 0;
            updated = {
              ...channel,
              ...input,
              type: nextType,
              stand_fee: nextStandFee,
              commission_rate: nextCommission,
              name: input.name !== undefined ? input.name.trim() : channel.name,
            };
            return updated;
          });
          saveLocalChannels(next);
          return next;
        });
        if (!updated) throw new Error('Canal introuvable.');
        return updated;
      }

      const client = getSupabaseClient(settings);
      if (!client) throw new Error('Supabase non configuré.');
      const updated = await sbUpdateChannel(client, id, input);
      setChannels((prev) => prev.map((c) => (c.id === id ? updated : c)));
      return updated;
    },
    [settings, usingSupabase]
  );

  const removeChannel = useCallback(
    async (id: string): Promise<void> => {
      setError(null);
      if (!usingSupabase) {
        setChannels((prev) => {
          const next = prev.filter((c) => c.id !== id);
          saveLocalChannels(next);
          return next;
        });
        if (activeChannelId === id) setActiveChannelId(null);
        return;
      }

      const client = getSupabaseClient(settings);
      if (!client) throw new Error('Supabase non configuré.');
      await sbDeleteChannel(client, id);
      setChannels((prev) => prev.filter((c) => c.id !== id));
      if (activeChannelId === id) setActiveChannelId(null);
    },
    [activeChannelId, setActiveChannelId, settings, usingSupabase]
  );

  const addProduct = useCallback(
    async (input: ProductInput): Promise<Product> => {
      setError(null);
      if (!usingSupabase) {
        const created: Product = {
          id: generateLocalId('prod'),
          name: input.name.trim(),
          category: input.category.trim() || 'Classiques',
          format: input.format.trim(),
          cost_price: roundCurrency(input.cost_price),
          sale_price: roundCurrency(input.sale_price),
          stock: Math.max(0, Math.round(input.stock)),
          is_active: input.is_active,
          created_at: new Date().toISOString(),
        };
        setProducts((prev) => {
          const next = [...prev, created].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
          saveLocalProducts(next);
          return next;
        });
        return created;
      }

      const client = getSupabaseClient(settings);
      if (!client) throw new Error('Supabase non configuré.');
      const created = await sbCreateProduct(client, input);
      setProducts((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name, 'fr')));
      return created;
    },
    [settings, usingSupabase]
  );

  const editProduct = useCallback(
    async (id: string, input: Partial<ProductInput>): Promise<Product> => {
      setError(null);
      if (!usingSupabase) {
        let updated: Product | null = null;
        setProducts((prev) => {
          const next = prev
            .map((product) => {
              if (product.id !== id) return product;
              updated = {
                ...product,
                ...input,
                name: input.name !== undefined ? input.name.trim() : product.name,
                category:
                  input.category !== undefined
                    ? input.category.trim() || 'Classiques'
                    : product.category,
                format: input.format !== undefined ? input.format.trim() : product.format,
                cost_price:
                  input.cost_price !== undefined
                    ? roundCurrency(input.cost_price)
                    : product.cost_price,
                sale_price:
                  input.sale_price !== undefined
                    ? roundCurrency(input.sale_price)
                    : product.sale_price,
                stock:
                  input.stock !== undefined ? Math.max(0, Math.round(input.stock)) : product.stock,
              };
              return updated;
            })
            .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
          saveLocalProducts(next);
          return next;
        });
        if (!updated) throw new Error('Produit introuvable.');
        return updated;
      }

      const client = getSupabaseClient(settings);
      if (!client) throw new Error('Supabase non configuré.');
      const updated = await sbUpdateProduct(client, id, input);
      setProducts((prev) =>
        prev
          .map((product) => (product.id === id ? updated : product))
          .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
      );
      return updated;
    },
    [settings, usingSupabase]
  );

  const removeProduct = useCallback(
    async (id: string): Promise<void> => {
      setError(null);
      if (!usingSupabase) {
        setProducts((prev) => {
          const next = prev.filter((product) => product.id !== id);
          saveLocalProducts(next);
          return next;
        });
        return;
      }

      const client = getSupabaseClient(settings);
      if (!client) throw new Error('Supabase non configuré.');
      await sbDeleteProduct(client, id);
      setProducts((prev) => prev.filter((product) => product.id !== id));
    },
    [settings, usingSupabase]
  );

  const reassignProductCategory = useCallback(
    async (fromCategory: string, toCategory: string): Promise<number> => {
      setError(null);
      const fromNormalized = normalizeProductCategory(fromCategory);
      const toNormalized = normalizeProductCategory(toCategory);
      const fromKey = normalizeSearchText(fromNormalized);

      const targets = products.filter((product) => {
        const currentCategory = normalizeProductCategory(product.category);
        return normalizeSearchText(currentCategory) === fromKey && currentCategory !== toNormalized;
      });

      if (targets.length === 0) return 0;

      const targetIds = new Set(targets.map((product) => product.id));

      if (!usingSupabase) {
        setProducts((prev) => {
          const next = prev
            .map((product) =>
              targetIds.has(product.id) ? {...product, category: toNormalized} : product
            )
            .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
          saveLocalProducts(next);
          return next;
        });
        return targets.length;
      }

      const client = getSupabaseClient(settings);
      if (!client) throw new Error('Supabase non configuré.');

      const updatedById = new Map<string, Product>();
      for (const product of targets) {
        const updated = await sbUpdateProduct(client, product.id, {category: toNormalized});
        updatedById.set(product.id, updated);
      }

      setProducts((prev) =>
        prev
          .map((product) => updatedById.get(product.id) ?? product)
          .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
      );

      return targets.length;
    },
    [products, settings, usingSupabase]
  );

  // Adjust atelier stock (`+qty` = consume/decrease, `-qty` = restore/increase)
  const adjustAtelierStock = useCallback(
    async (deltas: Map<string, number>, options?: {skipRemote?: boolean}): Promise<void> => {
      if (deltas.size === 0) return;

      if (!usingSupabase) {
        setProducts((prev) => {
          const next = prev.map((product) => {
            const consumed = deltas.get(product.id);
            if (!consumed) return product;
            return {...product, stock: Math.max(0, Math.round(product.stock) - consumed)};
          });
          saveLocalProducts(next);
          return next;
        });
        return;
      }

      setProducts((prev) =>
        prev.map((product) => {
          const consumed = deltas.get(product.id);
          if (!consumed) return product;
          return {...product, stock: Math.max(0, Math.round(product.stock) - consumed)};
        })
      );

      if (options?.skipRemote) return;
      const client = getSupabaseClient(settings);
      if (!client) return;

      for (const [productId, consumed] of Array.from(deltas.entries())) {
        if (!consumed) continue;
        try {
          const {data: latest} = await client
            .from('products')
            .select('stock')
            .eq('id', productId)
            .maybeSingle();
          const currentDbStock =
            latest && typeof latest.stock === 'number'
              ? latest.stock
              : products.find((p) => p.id === productId)?.stock ?? 0;
          const nextStock = Math.max(0, Math.round(currentDbStock) - consumed);
          await client.from('products').update({stock: nextStock}).eq('id', productId);
        } catch (err) {
          console.error('Erreur mise à jour stock atelier:', err);
        }
      }
    },
    [products, settings, usingSupabase]
  );

  const addSale = useCallback(
    async (payload: NewSalePayload): Promise<Sale> => {
      setError(null);
      const invalidItems = validateActiveSaleItems(payload.items, products);
      if (invalidItems.length > 0) {
        const names = invalidItems.map((i) => i.productName).join(', ');
        throw new Error(
          `Vente bloquée : ${invalidItems.length > 1 ? 'les articles suivants sont inactifs' : 'l’article suivant est inactif'} (${names}).`
        );
      }

      const saleId = payload.id?.trim() || generateUUID();
      const createdAt = payload.created_at || new Date().toISOString();
      const totalAmount = roundCurrency(
        payload.items.reduce((acc, item) => acc + item.unit_price * item.quantity, 0)
      );
      const totalCost = roundCurrency(
        payload.items.reduce((acc, item) => acc + item.unit_cost * item.quantity, 0)
      );
      const itemPaymentMethod = toSaleItemPaymentMethod(payload.payment_method);
      const items: SaleItem[] = payload.items.map((item) => ({
        id: generateUUID(),
        sale_id: saleId,
        product_id: item.product_id,
        product_name: item.product_name,
        quantity: item.quantity,
        unit_price: roundCurrency(item.unit_price),
        unit_cost: roundCurrency(item.unit_cost),
        payment_method: itemPaymentMethod,
      }));

      const payloadWithId: NewSalePayload = {
        ...payload,
        id: saleId,
        created_at: createdAt,
      };

      const optimisticSale: Sale = {
        id: saleId,
        total_amount: totalAmount,
        total_cost: totalCost,
        net_margin: roundCurrency(totalAmount - totalCost),
        payment_method: payload.payment_method,
        channel_id: payload.channel_id ?? null,
        event_name: payload.event_name?.trim() || null,
        sumup_transaction_id: payload.sumup_transaction_id?.trim() || null,
        created_at: createdAt,
        items,
      };

      const stockPlan = computeSaleStockPlan(
        items,
        payload.channel_id ?? null,
        products,
        channelProducts
      );

      const applyStockPlanAfterSale = async (skipRemoteAtelier: boolean) => {
        if (stockPlan.atelierDeltas.size > 0) {
          await adjustAtelierStock(stockPlan.atelierDeltas, {skipRemote: skipRemoteAtelier});
        }
        if (stockPlan.channelDeltas.size > 0 && onApplyChannelStockDeltas) {
          await onApplyChannelStockDeltas(stockPlan.channelDeltas);
        }
      };

      if (!usingSupabase) {
        setSales((prev) => {
          const next = [optimisticSale, ...prev].sort(
            (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
          );
          saveLocalSales(next);
          return next;
        });
        await applyStockPlanAfterSale(true);
        return optimisticSale;
      }

      const enqueuePending = (reason: string): Sale => {
        const pendingSale: Sale = {...optimisticSale, pendingSync: true};
        const queued: QueuedSale = {
          id: saleId,
          payload: payloadWithId,
          sale: pendingSale,
          attempts: 0,
          lastError: reason,
          queuedAt: new Date().toISOString(),
        };
        setOfflineQueue((prev) => {
          const next = prev.some((item) => item.id === saleId) ? prev : [queued, ...prev];
          saveOfflineQueue(next);
          return next;
        });
        void applyStockPlanAfterSale(true);
        return pendingSale;
      };

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return enqueuePending('Hors-ligne au moment de l’encaissement');
      }

      const client = getSupabaseClient(settings);
      if (!client) {
        return enqueuePending('Client Supabase indisponible');
      }

      try {
        const created = await sbCreateSale(client, payloadWithId, products, {
          skipProductStockUpdate: true,
        });
        setSales((prev) =>
          [created, ...prev.filter((s) => s.id !== created.id)].sort(
            (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
          )
        );
        await applyStockPlanAfterSale(false);
        return created;
      } catch (err) {
        if (isLikelyNetworkError(err)) {
          const reason = err instanceof Error ? err.message : 'Erreur réseau Supabase';
          return enqueuePending(reason);
        }
        throw err;
      }
    },
    [adjustAtelierStock, channelProducts, onApplyChannelStockDeltas, products, settings, usingSupabase]
  );

  const removeSale = useCallback(
    async (id: string): Promise<void> => {
      setError(null);
      const queuedMatch = offlineQueue.find((item) => item.id === id);
      const existingSale = queuedMatch?.sale ?? sales.find((sale) => sale.id === id) ?? null;

      const restoreSaleStock = async (skipRemoteAtelier: boolean) => {
        if (!existingSale) return;
        const plan = computeSaleStockPlan(
          existingSale.items,
          existingSale.channel_id ?? null,
          products,
          channelProducts
        );
        const restoreAtelier = new Map<string, number>();
        for (const [productId, qty] of Array.from(plan.atelierDeltas.entries())) {
          restoreAtelier.set(productId, -qty);
        }
        const restoreChannel = new Map<string, number>();
        for (const [key, qty] of Array.from(plan.channelDeltas.entries())) {
          restoreChannel.set(key, -qty);
        }
        if (restoreAtelier.size > 0) {
          await adjustAtelierStock(restoreAtelier, {skipRemote: skipRemoteAtelier});
        }
        if (restoreChannel.size > 0 && onApplyChannelStockDeltas) {
          await onApplyChannelStockDeltas(restoreChannel);
        }
      };

      if (queuedMatch) {
        setOfflineQueue((prev) => {
          const next = prev.filter((item) => item.id !== id);
          saveOfflineQueue(next);
          return next;
        });
        await restoreSaleStock(true);
        return;
      }

      if (!usingSupabase) {
        setSales((prev) => {
          const next = prev.filter((sale) => sale.id !== id);
          saveLocalSales(next);
          return next;
        });
        await restoreSaleStock(true);
        return;
      }

      const client = getSupabaseClient(settings);
      if (!client) throw new Error('Supabase non configuré.');
      await sbDeleteSale(client, id);
      setSales((prev) => prev.filter((sale) => sale.id !== id));
      await restoreSaleStock(false);
    },
    [
      adjustAtelierStock,
      channelProducts,
      offlineQueue,
      onApplyChannelStockDeltas,
      products,
      sales,
      settings,
      usingSupabase,
    ]
  );

  const updateSalePaymentMethod = useCallback(
    async (id: string, paymentMethod: PaymentMethod): Promise<void> => {
      setError(null);
      const itemPaymentMethod = toSaleItemPaymentMethod(paymentMethod);
      const applyPaymentMethodToSale = (sale: Sale): Sale => ({
        ...sale,
        payment_method: paymentMethod,
        items: sale.items.map((item) => ({...item, payment_method: itemPaymentMethod})),
      });

      if (offlineQueue.some((item) => item.id === id)) {
        setOfflineQueue((prev) => {
          const next = prev.map((item) =>
            item.id === id
              ? {
                  ...item,
                  payload: {...item.payload, payment_method: paymentMethod},
                  sale: applyPaymentMethodToSale(item.sale),
                }
              : item
          );
          saveOfflineQueue(next);
          return next;
        });
        return;
      }

      if (!usingSupabase) {
        setSales((prev) => {
          const next = prev.map((sale) => (sale.id === id ? applyPaymentMethodToSale(sale) : sale));
          saveLocalSales(next);
          return next;
        });
        return;
      }

      const client = getSupabaseClient(settings);
      if (!client) throw new Error('Supabase non configuré.');
      await sbUpdateSalePaymentMethod(client, id, paymentMethod);
      setSales((prev) =>
        prev.map((sale) => (sale.id === id ? applyPaymentMethodToSale(sale) : sale))
      );
    },
    [offlineQueue, settings, usingSupabase]
  );

  const linkSaleSumUpId = useCallback(
    async (id: string, sumupTransactionId: string): Promise<void> => {
      const cleaned = sumupTransactionId.trim();
      if (!cleaned) return;
      setError(null);

      if (offlineQueue.some((item) => item.id === id)) {
        setOfflineQueue((prev) => {
          const next = prev.map((item) =>
            item.id === id
              ? {
                  ...item,
                  payload: {...item.payload, sumup_transaction_id: cleaned},
                  sale: {...item.sale, sumup_transaction_id: cleaned},
                }
              : item
          );
          saveOfflineQueue(next);
          return next;
        });
        return;
      }

      if (!usingSupabase) {
        setSales((prev) => {
          const next = prev.map((sale) =>
            sale.id === id ? {...sale, sumup_transaction_id: cleaned} : sale
          );
          saveLocalSales(next);
          return next;
        });
        return;
      }

      const client = getSupabaseClient(settings);
      if (!client) throw new Error('Supabase non configuré.');
      await sbLinkSaleSumUpTransaction(client, id, cleaned);
      setSales((prev) =>
        prev.map((sale) =>
          sale.id === id ? {...sale, sumup_transaction_id: cleaned} : sale
        )
      );
    },
    [offlineQueue, settings, usingSupabase]
  );

  const editSale = useCallback(
    async (id: string, payload: UpdateSalePayload): Promise<Sale> => {
      setError(null);
      const queuedEntry = offlineQueue.find((item) => item.id === id);
      const previousSale =
        queuedEntry?.sale ?? sales.find((sale) => sale.id === id) ?? null;
      if (!previousSale) {
        throw new Error('Vente introuvable.');
      }

      const totalAmount = roundCurrency(
        payload.items.reduce((acc, item) => acc + item.unit_price * item.quantity, 0)
      );
      const totalCost = roundCurrency(
        payload.items.reduce((acc, item) => acc + item.unit_cost * item.quantity, 0)
      );
      const itemPaymentMethod = toSaleItemPaymentMethod(payload.payment_method);
      const nextItems: SaleItem[] = payload.items.map((item) => ({
        id: generateUUID(),
        sale_id: id,
        product_id: item.product_id,
        product_name: item.product_name,
        quantity: item.quantity,
        unit_price: roundCurrency(item.unit_price),
        unit_cost: roundCurrency(item.unit_cost),
        payment_method: itemPaymentMethod,
      }));

      const nextSale: Sale = {
        ...previousSale,
        total_amount: totalAmount,
        total_cost: totalCost,
        net_margin: roundCurrency(totalAmount - totalCost),
        payment_method: payload.payment_method,
        channel_id: payload.channel_id ?? null,
        event_name: payload.event_name?.trim() || null,
        created_at: payload.created_at,
        items: nextItems,
      };

      const editStockPlan = computeEditSaleStockPlan(
        previousSale,
        payload.channel_id ?? null,
        payload.items,
        channelProducts
      );

      const applyEditStockPlan = async (skipRemoteAtelier: boolean) => {
        if (editStockPlan.atelierDeltas.size > 0) {
          await adjustAtelierStock(editStockPlan.atelierDeltas, {skipRemote: skipRemoteAtelier});
        }
        if (editStockPlan.channelDeltas.size > 0 && onApplyChannelStockDeltas) {
          await onApplyChannelStockDeltas(editStockPlan.channelDeltas);
        }
      };

      if (queuedEntry) {
        const pendingSale: Sale = {...nextSale, pendingSync: true};
        setOfflineQueue((prev) => {
          const next = prev.map((item) =>
            item.id === id
              ? {
                  ...item,
                  payload: {
                    ...item.payload,
                    payment_method: payload.payment_method,
                    channel_id: payload.channel_id ?? null,
                    event_name: payload.event_name?.trim() || null,
                    created_at: payload.created_at,
                    items: payload.items,
                  },
                  sale: pendingSale,
                }
              : item
          );
          saveOfflineQueue(next);
          return next;
        });
        await applyEditStockPlan(true);
        return pendingSale;
      }

      if (!usingSupabase) {
        setSales((prev) => {
          const next = prev
            .map((sale) => (sale.id === id ? nextSale : sale))
            .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
          saveLocalSales(next);
          return next;
        });
        await applyEditStockPlan(true);
        return nextSale;
      }

      const client = getSupabaseClient(settings);
      if (!client) throw new Error('Supabase non configuré.');
      const updated = await sbUpdateSale(client, id, payload, previousSale, products, {
        skipProductStockUpdate: true,
      });
      setSales((prev) =>
        prev
          .map((sale) => (sale.id === id ? updated : sale))
          .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      );
      await applyEditStockPlan(false);
      return updated;
    },
    [
      adjustAtelierStock,
      channelProducts,
      offlineQueue,
      onApplyChannelStockDeltas,
      products,
      sales,
      settings,
      usingSupabase,
    ]
  );

  const restoreDemoData = useCallback(() => {
    if (usingSupabase) return;
    const restored = resetLocalDemoData();
    setProducts(restored.products);
    setSales(restored.sales);
    setChannels(restored.channels);
    if (restored.channels[0]) {
      setActiveChannelId(restored.channels[0].id);
    }
    if (onReloadChannelProducts) {
      void onReloadChannelProducts();
    }
  }, [onReloadChannelProducts, setActiveChannelId, usingSupabase]);

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === activeChannelId) ?? null,
    [channels, activeChannelId]
  );

  const mergedSales = useMemo(
    () => mergeSalesWithQueue(sales, offlineQueue),
    [sales, offlineQueue]
  );

  return {
    mode,
    products,
    sales: mergedSales,
    pendingCount: offlineQueue.length,
    isSyncingQueue,
    queueError,
    syncOfflineQueue,
    clearOfflineQueue,
    clearQueueError: useCallback(() => setQueueError(null), []),
    channels,
    activeChannelId,
    activeChannel,
    setActiveChannelId,
    loading,
    error,
    setError,
    refresh,
    addChannel,
    editChannel,
    removeChannel,
    addProduct,
    editProduct,
    removeProduct,
    reassignProductCategory,
    adjustAtelierStock,
    addSale,
    editSale,
    removeSale,
    updateSalePaymentMethod,
    linkSaleSumUpId,
    restoreDemoData,
  };
}
