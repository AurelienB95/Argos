import {useCallback, useEffect, useState} from 'react';
import type {ArgosSettings, ChannelProduct, ChannelProductInput, Product} from '../types';
import {getSupabaseClient} from '../services/supabase';

interface UseChannelProductsOptions {
settings: ArgosSettings;
enabled: boolean; // true quand mode === 'supabase'
}

/

Gère les affectations opt-in d'articles par canal (table public.channel_products).

Aucun article n'est pré-rempli : seules les lignes explicitement ajoutées existent.
*/
export function useChannelProducts({settings, enabled}: UseChannelProductsOptions) {
const [channelProducts, setChannelProducts] = useState<ChannelProduct[]>([]);
const [loading, setLoading] = useState(false);
const [error, setError] = useState<string | null>(null);

const loadChannelProducts = useCallback(async () => {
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
  setChannelProducts((data as ChannelProduct[]) ?? []);
} catch (err) {
  setError(err instanceof Error ? err.message : 'Erreur chargement channel_products');
} finally {
  setLoading(false);
}


}, [enabled, settings]);

useEffect(() => {
void loadChannelProducts();
}, [loadChannelProducts]);

/

Ajoute ou met à jour l'affectation d'un produit sur un canal (upsert opt-in).
*/
const upsertChannelProduct = useCallback(
async (input: ChannelProductInput): Promise<ChannelProduct | null> => {
const client = getSupabaseClient(settings);
if (!client) return null;

const payload = {
channel_id: input.channel_id,
product_id: input.product_id,
is_listed: input.is_listed ?? true,
override_price: input.override_price ?? null,
allocated_stock: Math.max(0, input.allocated_stock ?? 0),
last_restocked_at: input.last_restocked_at ?? null,
updated_at: new Date().toISOString(),
};

const {data, error: sbError} = await client
.from('channel_products')
.upsert(payload, {onConflict: 'channel_id,product_id'})
.select('*')
.single();

if (sbError) throw sbError;
const saved = data as ChannelProduct;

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
[settings]
);

/

Retire un article d'un canal (supprime la ligne pivot, le produit reste au catalogue atelier).
*/
const removeChannelProduct = useCallback(
async (channelId: string, productId: string): Promise => {
const client = getSupabaseClient(settings);
if (!client) return;

const {error: sbError} = await client
.from('channel_products')
.delete()
.eq('channel_id', channelId)
.eq('product_id', productId);

if (sbError) throw sbError;
setChannelProducts((prev) =>
prev.filter((cp) => !(cp.channel_id === channelId && cp.product_id === productId))
);
},
[settings]
);

/

Renvoie uniquement les affectations d'un canal donné.
*/
const getProductsForChannel = useCallback(
(channelId: string) => channelProducts.filter((cp) => cp.channel_id === channelId),
[channelProducts]
);

/

Renvoie le prix effectif d'un produit sur un canal (override_price ou sale_price par défaut).
*/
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
removeChannelProduct,
getProductsForChannel,
getEffectivePrice,
};
}