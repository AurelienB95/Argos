import {createClient, type SupabaseClient} from '@supabase/supabase-js';
import type {
  ArgosSettings,
  Channel,
  ChannelInput,
  ChannelType,
  NewSalePayload,
  PaymentMethod,
  Product,
  ProductInput,
  Sale,
  SaleItem,
  UpdateSalePayload,
} from '../types';
import {
  computeSaleStockDeltas,
  distributeDiscountAcrossPositiveItems,
  getPaymentMethodCandidates,
  isDiscountSaleItem,
  isPaymentMethodCheckError,
  isValidSupabaseUrl,
  normalizePaymentMethod,
  normalizeSaleItemPaymentMethod,
  roundCurrency,
  toSaleItemPaymentMethod,
} from '../utils/analytics';

let cachedClient: SupabaseClient | null = null;
let cachedSignature = '';
const salesPaymentValueCache = new WeakMap<
  SupabaseClient,
  Partial<Record<PaymentMethod, string>>
>();

function getSalesPaymentCache(client: SupabaseClient): Partial<Record<PaymentMethod, string>> {
  let entry = salesPaymentValueCache.get(client);
  if (!entry) {
    entry = {};
    salesPaymentValueCache.set(client, entry);
  }
  return entry;
}

function recordObservedSalesPaymentValue(client: SupabaseClient, raw: unknown): void {
  if (typeof raw !== 'string') return;
  const cleaned = raw.trim();
  if (!cleaned) return;
  const normalized = normalizePaymentMethod(cleaned);
  const cache = getSalesPaymentCache(client);
  if (!cache[normalized]) {
    cache[normalized] = cleaned;
  }
}

function getPreferredSalesPaymentValue(client: SupabaseClient, method: PaymentMethod): string {
  return getSalesPaymentCache(client)[method] ?? method;
}

async function detectSalesPaymentValuesFromDb(client: SupabaseClient): Promise<string[]> {
  const {data, error} = await client.from('sales').select('payment_method').limit(100);
  if (error || !Array.isArray(data)) return [];
  const observed: string[] = [];
  const seen = new Set<string>();
  for (const row of data) {
    const raw = (row as {payment_method?: unknown}).payment_method;
    if (typeof raw !== 'string') continue;
    const cleaned = raw.trim();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    observed.push(cleaned);
    recordObservedSalesPaymentValue(client, cleaned);
  }
  return observed;
}

export class SupabaseOperationError extends Error {
  code?: string;
  details?: string | null;
  hint?: string | null;

  constructor(
    message: string,
    meta?: {code?: string; details?: string | null; hint?: string | null}
  ) {
    super(message);
    this.name = 'SupabaseOperationError';
    this.code = meta?.code;
    this.details = meta?.details ?? null;
    this.hint = meta?.hint ?? null;
  }
}

export function isSupabaseConfigured(settings: ArgosSettings): boolean {
  return isValidSupabaseUrl(settings.supabaseUrl) && settings.supabaseKey.trim().length > 10;
}

export function getSupabaseClient(settings: ArgosSettings): SupabaseClient | null {
  const url = settings.supabaseUrl.trim();
  const key = settings.supabaseKey.trim();
  if (!isValidSupabaseUrl(url) || !key) return null;

  const signature = `${url}|${key}`;
  if (cachedClient && cachedSignature === signature) {
    return cachedClient;
  }

  cachedClient = createClient(url, key, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: 'argos_supabase_auth_v1',
    },
  });
  cachedSignature = signature;
  return cachedClient;
}

export function hasArgosRole(session: { user?: { app_metadata?: Record<string, unknown> } } | null): boolean {
  return session?.user?.app_metadata?.role === 'argos';
}

export async function signInArgosWithEmail(
  client: SupabaseClient,
  email: string,
  password: string
) {
  const { data, error } = await client.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) throw error;

  if (!hasArgosRole(data.session)) {
    await client.auth.signOut();
    throw new Error("Ce compte n'a pas le rôle 'argos' dans app_metadata.");
  }
  return data.session;
}

export async function signOutArgos(client: SupabaseClient): Promise<void> {
  const { error } = await client.auth.signOut();
  if (error) throw error;
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
  productCount?: number;
}

export async function testSupabaseConnection(
  settings: ArgosSettings
): Promise<ConnectionTestResult> {
  if (!settings.supabaseUrl.trim()) {
    return {ok: false, message: 'Renseignez une URL Supabase valide (https://...supabase.co).'};
  }
  if (!isValidSupabaseUrl(settings.supabaseUrl)) {
    return {ok: false, message: 'Le format de l’URL Supabase est invalide.'};
  }
  if (!settings.supabaseKey.trim()) {
    return {ok: false, message: 'Renseignez la clé Anon / Publishable Supabase.'};
  }

  const client = getSupabaseClient(settings);
  if (!client) {
    return {ok: false, message: 'Impossible d’initialiser le client Supabase.'};
  }

  try {
    const {count, error} = await client
      .from('products')
      .select('id', {count: 'exact', head: true});

    if (error) {
      if (error.message.includes('relation') || error.code === '42P01') {
        return {
          ok: false,
          message:
            'Connexion établie, mais la table "products" est introuvable. Copiez le schéma SQL ci-dessous dans Supabase.',
        };
      }
      return {
        ok: false,
        message: `Erreur Supabase : ${error.message}`,
      };
    }

    return {
      ok: true,
      productCount: count ?? 0,
      message: `Connexion réussie · ${count ?? 0} produit${(count ?? 0) > 1 ? 's' : ''} détecté${(count ?? 0) > 1 ? 's' : ''} dans "products".`,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Erreur réseau';
    return {
      ok: false,
      message: `Impossible de joindre Supabase : ${detail}`,
    };
  }
}

export async function fetchProducts(client: SupabaseClient): Promise<Product[]> {
  const {data, error} = await client
    .from('products')
    .select('id, name, category, format, cost_price, sale_price, stock, is_active, created_at')
    .order('name', {ascending: true});

  if (error) {
    throw new Error(`Lecture des produits impossible : ${error.message}`);
  }

  return (data ?? []).map((row) => ({
    id: String(row.id),
    name: String(row.name ?? ''),
    category: String(row.category ?? 'Classiques'),
    format: String(row.format ?? ''),
    cost_price: Number(row.cost_price ?? 0),
    sale_price: Number(row.sale_price ?? 0),
    stock: Number(row.stock ?? 0),
    is_active: Boolean(row.is_active),
    created_at: String(row.created_at ?? new Date().toISOString()),
  }));
}

export async function createProduct(
  client: SupabaseClient,
  input: ProductInput
): Promise<Product> {
  const {data, error} = await client
    .from('products')
    .insert({
      name: input.name.trim(),
      category: input.category.trim() || 'Classiques',
      format: input.format.trim(),
      cost_price: roundCurrency(input.cost_price),
      sale_price: roundCurrency(input.sale_price),
      stock: Math.max(0, Math.round(input.stock)),
      is_active: input.is_active,
    })
    .select('id, name, category, format, cost_price, sale_price, stock, is_active, created_at')
    .single();

  if (error || !data) {
    throw new Error(`Création du produit impossible : ${error?.message ?? 'Réponse vide'}`);
  }

  return {
    id: String(data.id),
    name: String(data.name),
    category: String(data.category ?? 'Classiques'),
    format: String(data.format ?? ''),
    cost_price: Number(data.cost_price ?? 0),
    sale_price: Number(data.sale_price ?? 0),
    stock: Number(data.stock ?? 0),
    is_active: Boolean(data.is_active),
    created_at: String(data.created_at ?? new Date().toISOString()),
  };
}

export async function updateProduct(
  client: SupabaseClient,
  id: string,
  input: Partial<ProductInput>
): Promise<Product> {
  const payload: Record<string, unknown> = {};
  if (input.name !== undefined) payload.name = input.name.trim();
  if (input.category !== undefined) payload.category = input.category.trim() || 'Classiques';
  if (input.format !== undefined) payload.format = input.format.trim();
  if (input.cost_price !== undefined) payload.cost_price = roundCurrency(input.cost_price);
  if (input.sale_price !== undefined) payload.sale_price = roundCurrency(input.sale_price);
  if (input.stock !== undefined) payload.stock = Math.max(0, Math.round(input.stock));
  if (input.is_active !== undefined) payload.is_active = input.is_active;

  const {data, error} = await client
    .from('products')
    .update(payload)
    .eq('id', id)
    .select('id, name, category, format, cost_price, sale_price, stock, is_active, created_at')
    .single();

  if (error || !data) {
    throw new Error(`Mise à jour du produit impossible : ${error?.message ?? 'Réponse vide'}`);
  }

  return {
    id: String(data.id),
    name: String(data.name),
    category: String(data.category ?? 'Classiques'),
    format: String(data.format ?? ''),
    cost_price: Number(data.cost_price ?? 0),
    sale_price: Number(data.sale_price ?? 0),
    stock: Number(data.stock ?? 0),
    is_active: Boolean(data.is_active),
    created_at: String(data.created_at ?? new Date().toISOString()),
  };
}

export async function deleteProduct(client: SupabaseClient, id: string): Promise<void> {
  const {error} = await client.from('products').delete().eq('id', id);
  if (error) {
    throw new Error(`Suppression du produit impossible : ${error.message}`);
  }
}

function normalizeChannelType(raw: unknown): ChannelType {
  const value = String(raw ?? '').toLowerCase();
  if (value === 'market' || value === 'marché' || value === 'marche') return 'market';
  if (value === 'consignment' || value === 'dépôt-vente' || value === 'depot-vente' || value === 'depot') {
    return 'consignment';
  }
  if (value === 'online' || value === 'en ligne' || value === 'en-ligne') return 'online';
  return 'direct';
}

function mapChannelRow(row: Record<string, unknown>): Channel {
  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    type: normalizeChannelType(row.type),
    stand_fee: Number(row.stand_fee ?? 0),
    commission_rate: Number(row.commission_rate ?? 0),
    start_date: row.start_date ? String(row.start_date) : null,
    end_date: row.end_date ? String(row.end_date) : null,
    is_active: row.is_active !== undefined ? Boolean(row.is_active) : true,
    created_at: String(row.created_at ?? new Date().toISOString()),
  };
}

export async function fetchChannels(client: SupabaseClient): Promise<Channel[]> {
  const {data, error} = await client
    .from('channels')
    .select('id, name, type, stand_fee, commission_rate, start_date, end_date, is_active, created_at')
    .order('created_at', {ascending: false});

  if (error) {
    if (error.message.includes('relation') || error.code === '42P01') {
      return [];
    }
    throw new Error(`Lecture des canaux impossible : ${error.message}`);
  }

  return (data ?? []).map((row) => mapChannelRow(row as Record<string, unknown>));
}

export async function createChannel(
  client: SupabaseClient,
  input: ChannelInput
): Promise<Channel> {
  const {data, error} = await client
    .from('channels')
    .insert({
      name: input.name.trim(),
      type: input.type,
      stand_fee: input.type === 'market' ? roundCurrency(Math.max(0, input.stand_fee)) : 0,
      commission_rate:
        input.type === 'consignment' || input.type === 'online'
          ? roundCurrency(Math.max(0, Math.min(100, input.commission_rate)))
          : 0,
      start_date: input.start_date || null,
      end_date: input.end_date || null,
      is_active: input.is_active,
    })
    .select('id, name, type, stand_fee, commission_rate, start_date, end_date, is_active, created_at')
    .single();

  if (error || !data) {
    if (error?.code === '23514' && error.message.includes('channels_type_check')) {
      throw new Error(
        "Votre table Supabase « channels » n'accepte pas encore le type « En ligne ». Exécutez la mise à jour SQL dans Réglages / Supabase pour autoriser le type 'online'."
      );
    }
    throw new Error(`Création du canal impossible : ${error?.message ?? 'Réponse vide'}`);
  }

  return mapChannelRow(data as Record<string, unknown>);
}

export async function updateChannel(
  client: SupabaseClient,
  id: string,
  input: Partial<ChannelInput>
): Promise<Channel> {
  const payload: Record<string, unknown> = {};
  if (input.name !== undefined) payload.name = input.name.trim();
  if (input.type !== undefined) payload.type = input.type;
  if (input.stand_fee !== undefined) payload.stand_fee = roundCurrency(Math.max(0, input.stand_fee));
  if (input.commission_rate !== undefined) {
    payload.commission_rate = roundCurrency(Math.max(0, Math.min(100, input.commission_rate)));
  }
  if (input.start_date !== undefined) payload.start_date = input.start_date || null;
  if (input.end_date !== undefined) payload.end_date = input.end_date || null;
  if (input.is_active !== undefined) payload.is_active = input.is_active;

  const {data, error} = await client
    .from('channels')
    .update(payload)
    .eq('id', id)
    .select('id, name, type, stand_fee, commission_rate, start_date, end_date, is_active, created_at')
    .single();

  if (error || !data) {
    if (error?.code === '23514' && error.message.includes('channels_type_check')) {
      throw new Error(
        "Votre table Supabase « channels » n'accepte pas encore le type « En ligne ». Exécutez la mise à jour SQL dans Réglages / Supabase pour autoriser le type 'online'."
      );
    }
    throw new Error(`Mise à jour du canal impossible : ${error?.message ?? 'Réponse vide'}`);
  }

  return mapChannelRow(data as Record<string, unknown>);
}

export async function deleteChannel(client: SupabaseClient, id: string): Promise<void> {
  const {error} = await client.from('channels').delete().eq('id', id);
  if (error) {
    throw new Error(`Suppression du canal impossible : ${error.message}`);
  }
}

export interface FetchSalesOptions {
  pageSize?: number;
  maxRows?: number;
  sinceIso?: string;
  untilIso?: string;
}

export async function fetchSales(
  client: SupabaseClient,
  options: FetchSalesOptions = {}
): Promise<Sale[]> {
  const pageSize = Math.max(50, Math.min(1000, options.pageSize ?? 500));
  const maxRows = Math.max(pageSize, options.maxRows ?? 5000);
  const fullSelect =
    'id, total_amount, total_cost, net_margin, payment_method, channel_id, event_name, sumup_transaction_id, created_at, sale_items (id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, payment_method)' as const;
  const fallbackSelect =
    'id, total_amount, total_cost, net_margin, payment_method, event_name, sumup_transaction_id, created_at, sale_items (id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, payment_method)' as const;

  let includeChannelId = true;
  const rows: Array<Record<string, unknown>> = [];
  const seenIds = new Set<string>();

  for (let offset = 0; offset < maxRows; offset += pageSize) {
    const upper = Math.min(offset + pageSize - 1, maxRows - 1);
    let batchRows: Array<Record<string, unknown>> = [];

    const runQuery = async (withChannelId: boolean) => {
      let query = withChannelId
        ? client
            .from('sales')
            .select(fullSelect)
            .order('created_at', {ascending: false})
            .order('id', {ascending: false})
            .range(offset, upper)
        : client
            .from('sales')
            .select(fallbackSelect)
            .order('created_at', {ascending: false})
            .order('id', {ascending: false})
            .range(offset, upper);

      if (options.sinceIso) query = query.gte('created_at', options.sinceIso);
      if (options.untilIso) query = query.lte('created_at', options.untilIso);
      return query;
    };

    let {data, error} = await runQuery(includeChannelId);

    // Graceful fallback if an existing Supabase sales table does not yet have channel_id column
    if (includeChannelId && error && error.message.toLowerCase().includes('channel_id')) {
      includeChannelId = false;
      const fallback = await runQuery(false);
      error = fallback.error;
      batchRows = ((fallback.data ?? []) as unknown as Array<Record<string, unknown>>).map(
        (row) => ({...row, channel_id: null})
      );
    } else {
      batchRows = (data ?? []) as unknown as Array<Record<string, unknown>>;
    }

    if (error) {
      throw new Error(`Lecture des ventes impossible : ${error.message}`);
    }

    for (const row of batchRows) {
      const id = String(row.id ?? '');
      if (id && seenIds.has(id)) continue;
      if (id) seenIds.add(id);
      rows.push(row);
    }
    if (batchRows.length < pageSize) {
      break;
    }
  }

  return rows.map((row) => {
    const rawItems = Array.isArray(row.sale_items)
      ? (row.sale_items as Array<Record<string, unknown>>)
      : [];
    const items: SaleItem[] = rawItems.map((item) => ({
      id: String(item.id),
      sale_id: String(item.sale_id),
      product_id: item.product_id ? String(item.product_id) : null,
      product_name: String(item.product_name ?? 'Article'),
      quantity: Number(item.quantity ?? 1),
      unit_price: Number(item.unit_price ?? 0),
      unit_cost: Number(item.unit_cost ?? 0),
      payment_method: normalizeSaleItemPaymentMethod(item.payment_method),
    }));

    recordObservedSalesPaymentValue(client, row.payment_method);
    const payment = normalizePaymentMethod(row.payment_method);
    const totalAmount = Number(row.total_amount ?? 0);
    const totalCost = Number(row.total_cost ?? 0);

    return {
      id: String(row.id),
      total_amount: totalAmount,
      total_cost: totalCost,
      net_margin: Number(row.net_margin ?? roundCurrency(totalAmount - totalCost)),
      payment_method: payment,
      channel_id: row.channel_id ? String(row.channel_id) : null,
      event_name: row.event_name ? String(row.event_name) : null,
      sumup_transaction_id: row.sumup_transaction_id ? String(row.sumup_transaction_id) : null,
      created_at: String(row.created_at ?? new Date().toISOString()),
      items,
    };
  });
}

export async function createSale(
  client: SupabaseClient,
  payload: NewSalePayload,
  currentProducts: Product[],
  options?: {skipProductStockUpdate?: boolean}
): Promise<Sale> {
  const totalAmount = roundCurrency(
    payload.items.reduce((acc, item) => acc + item.unit_price * item.quantity, 0)
  );
  const totalCost = roundCurrency(
    payload.items.reduce((acc, item) => acc + item.unit_cost * item.quantity, 0)
  );
  const netMargin = roundCurrency(totalAmount - totalCost);

  const attemptSaleInsert = async (paymentValue: string) => {
    const saleInsert: Record<string, unknown> = {
      total_amount: totalAmount,
      total_cost: totalCost,
      payment_method: paymentValue,
      channel_id: payload.channel_id || null,
      event_name: payload.event_name?.trim() || null,
      sumup_transaction_id: payload.sumup_transaction_id?.trim() || null,
    };
    if (payload.id) {
      saleInsert.id = payload.id;
    }
    if (payload.created_at) {
      saleInsert.created_at = payload.created_at;
    }

    let {data, error} = await client
      .from('sales')
      .insert(saleInsert)
      .select(
        'id, total_amount, total_cost, net_margin, payment_method, channel_id, event_name, sumup_transaction_id, created_at'
      )
      .single();

    if (error && error.message.toLowerCase().includes('channel_id')) {
      delete saleInsert.channel_id;
      const retry = await client
        .from('sales')
        .insert(saleInsert)
        .select(
          'id, total_amount, total_cost, net_margin, payment_method, event_name, sumup_transaction_id, created_at'
        )
        .single();
      data = retry.data ? {...retry.data, channel_id: null} : null;
      error = retry.error;
    }

    return {data, error};
  };

  const preferredPaymentValue = getPreferredSalesPaymentValue(client, payload.payment_method);
  const triedPaymentValues = new Set<string>([preferredPaymentValue]);
  let {data: saleRow, error: saleError} = await attemptSaleInsert(preferredPaymentValue);

  if (saleError && isPaymentMethodCheckError(saleError)) {
    const observed = await detectSalesPaymentValuesFromDb(client);
    const candidates = getPaymentMethodCandidates(payload.payment_method, observed);
    for (const candidate of candidates) {
      if (triedPaymentValues.has(candidate)) continue;
      triedPaymentValues.add(candidate);
      const retry = await attemptSaleInsert(candidate);
      saleRow = retry.data;
      saleError = retry.error;
      if (!saleError || saleError.code === '23505') {
        getSalesPaymentCache(client)[payload.payment_method] = candidate;
        break;
      }
      if (!isPaymentMethodCheckError(saleError)) {
        break;
      }
    }
  } else if (!saleError || saleError.code === '23505') {
    getSalesPaymentCache(client)[payload.payment_method] = preferredPaymentValue;
  }

  // Idempotent replay: if the client UUID OR sumup_transaction_id already exists in Supabase (23505), return existing sale
  if (saleError && saleError.code === '23505') {
    const existingById = payload.id
      ? await client
          .from('sales')
          .select(
            'id, total_amount, total_cost, net_margin, payment_method, channel_id, event_name, sumup_transaction_id, created_at, sale_items (id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, payment_method)'
          )
          .eq('id', payload.id)
          .maybeSingle()
      : null;

    const existingBySumUp =
      !existingById?.data && payload.sumup_transaction_id?.trim()
        ? await client
            .from('sales')
            .select(
              'id, total_amount, total_cost, net_margin, payment_method, channel_id, event_name, sumup_transaction_id, created_at, sale_items (id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, payment_method)'
            )
            .eq('sumup_transaction_id', payload.sumup_transaction_id.trim())
            .maybeSingle()
        : null;

    const existingRow = existingById?.data ?? existingBySumUp?.data ?? null;
    if (existingRow) {
      const rawItems = Array.isArray(existingRow.sale_items) ? existingRow.sale_items : [];
      return {
        id: String(existingRow.id),
        total_amount: Number(existingRow.total_amount ?? totalAmount),
        total_cost: Number(existingRow.total_cost ?? totalCost),
        net_margin: Number(existingRow.net_margin ?? netMargin),
        payment_method: normalizePaymentMethod(existingRow.payment_method),
        channel_id: existingRow.channel_id ? String(existingRow.channel_id) : null,
        event_name: existingRow.event_name ? String(existingRow.event_name) : null,
        sumup_transaction_id: existingRow.sumup_transaction_id
          ? String(existingRow.sumup_transaction_id)
          : null,
        created_at: String(existingRow.created_at ?? new Date().toISOString()),
        items: rawItems.map((item) => ({
          id: String(item.id),
          sale_id: String(item.sale_id),
          product_id: item.product_id ? String(item.product_id) : null,
          product_name: String(item.product_name ?? 'Article'),
          quantity: Number(item.quantity ?? 1),
          unit_price: Number(item.unit_price ?? 0),
          unit_cost: Number(item.unit_cost ?? 0),
          payment_method: normalizeSaleItemPaymentMethod(item.payment_method),
        })),
      };
    }
  }

  if (saleError || !saleRow) {
    const checkHint = isPaymentMethodCheckError(saleError)
      ? ` (valeurs testées : ${Array.from(triedPaymentValues).join(', ')} — vérifiez la contrainte sales_payment_method_check dans Supabase)`
      : '';
    throw new SupabaseOperationError(
      `Enregistrement de la vente impossible : ${saleError?.message ?? 'Réponse vide'}${checkHint}`,
      {
        code: saleError?.code,
        details: saleError?.details,
        hint: saleError?.hint,
      }
    );
  }

  const saleId = String(saleRow.id);
  const itemPaymentMethod = toSaleItemPaymentMethod(normalizePaymentMethod(saleRow.payment_method));
  const itemsToInsert = payload.items.map((item) => ({
    sale_id: saleId,
    product_id: item.product_id,
    product_name: item.product_name,
    quantity: item.quantity,
    unit_price: roundCurrency(item.unit_price),
    unit_cost: roundCurrency(item.unit_cost),
    payment_method: itemPaymentMethod,
  }));

  let savedItems: SaleItem[] = [];
  if (itemsToInsert.length > 0) {
    let {data: itemRows, error: itemError} = await client
      .from('sale_items')
      .insert(itemsToInsert)
      .select(
        'id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, payment_method'
      );

    // Fallback if live DB has a check constraint forbidding negative unit_price on discount lines
    if (
      itemError &&
      itemError.code === '23514' &&
      payload.items.some((item) => isDiscountSaleItem(item))
    ) {
      const distributed = distributeDiscountAcrossPositiveItems(payload.items).map((item) => ({
        sale_id: saleId,
        product_id: item.product_id,
        product_name: item.product_name,
        quantity: item.quantity,
        unit_price: roundCurrency(item.unit_price),
        unit_cost: roundCurrency(item.unit_cost),
        payment_method: itemPaymentMethod,
      }));
      const retry = await client
        .from('sale_items')
        .insert(distributed)
        .select(
          'id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, payment_method'
        );
      itemRows = retry.data;
      itemError = retry.error;
    }

    if (itemError) {
      await client.from('sales').delete().eq('id', saleId);
      throw new SupabaseOperationError(
        `Enregistrement des lignes impossible : ${itemError.message}`,
        {
          code: itemError.code,
          details: itemError.details,
          hint: itemError.hint,
        }
      );
    }

    savedItems = (itemRows ?? []).map((item) => ({
      id: String(item.id),
      sale_id: String(item.sale_id),
      product_id: item.product_id ? String(item.product_id) : null,
      product_name: String(item.product_name ?? 'Article'),
      quantity: Number(item.quantity ?? 1),
      unit_price: Number(item.unit_price ?? 0),
      unit_cost: Number(item.unit_cost ?? 0),
      payment_method: normalizeSaleItemPaymentMethod(item.payment_method) ?? itemPaymentMethod,
    }));

    // Best-effort stock decrement for linked products when not delegated to channel-aware stock adapter
    if (!options?.skipProductStockUpdate) {
      for (const item of payload.items) {
        if (!item.product_id) continue;
        const matching = currentProducts.find((p) => p.id === item.product_id);
        if (!matching) continue;
        const nextStock = Math.max(0, matching.stock - item.quantity);
        await client.from('products').update({stock: nextStock}).eq('id', item.product_id);
      }
    }
  }

  return {
    id: saleId,
    total_amount: Number(saleRow.total_amount ?? totalAmount),
    total_cost: Number(saleRow.total_cost ?? totalCost),
    net_margin: Number(saleRow.net_margin ?? netMargin),
    payment_method: normalizePaymentMethod(saleRow.payment_method),
    channel_id: saleRow.channel_id ? String(saleRow.channel_id) : payload.channel_id ?? null,
    event_name: saleRow.event_name ? String(saleRow.event_name) : null,
    sumup_transaction_id: saleRow.sumup_transaction_id
      ? String(saleRow.sumup_transaction_id)
      : null,
    created_at: String(saleRow.created_at ?? new Date().toISOString()),
    items: savedItems,
  };
}

export async function deleteSale(client: SupabaseClient, id: string): Promise<void> {
  const {error: itemsError} = await client.from('sale_items').delete().eq('sale_id', id);
  if (itemsError) {
    throw new Error(`Suppression des lignes impossible : ${itemsError.message}`);
  }
  const {error} = await client.from('sales').delete().eq('id', id);
  if (error) {
    throw new Error(`Suppression de la vente impossible : ${error.message}`);
  }
}

export async function updateSalePaymentMethod(
  client: SupabaseClient,
  id: string,
  paymentMethod: PaymentMethod
): Promise<void> {
  const preferredPaymentValue = getPreferredSalesPaymentValue(client, paymentMethod);
  const triedPaymentValues = new Set<string>([preferredPaymentValue]);
  let {error} = await client
    .from('sales')
    .update({payment_method: preferredPaymentValue})
    .eq('id', id);

  if (error && isPaymentMethodCheckError(error)) {
    const observed = await detectSalesPaymentValuesFromDb(client);
    const candidates = getPaymentMethodCandidates(paymentMethod, observed);
    for (const candidate of candidates) {
      if (triedPaymentValues.has(candidate)) continue;
      triedPaymentValues.add(candidate);
      const retry = await client
        .from('sales')
        .update({payment_method: candidate})
        .eq('id', id);
      error = retry.error;
      if (!error) {
        getSalesPaymentCache(client)[paymentMethod] = candidate;
        break;
      }
      if (!isPaymentMethodCheckError(error)) {
        break;
      }
    }
  } else if (!error) {
    getSalesPaymentCache(client)[paymentMethod] = preferredPaymentValue;
  }

  if (error) {
    throw new Error(`Mise à jour du mode de paiement impossible : ${error.message}`);
  }

  const {error: itemsError} = await client
    .from('sale_items')
    .update({payment_method: toSaleItemPaymentMethod(paymentMethod)})
    .eq('sale_id', id);
  if (itemsError) {
    throw new Error(
      `Mise à jour du mode de paiement des lignes impossible : ${itemsError.message}`
    );
  }
}

export async function linkSaleSumUpTransaction(
  client: SupabaseClient,
  id: string,
  sumupTransactionId: string
): Promise<void> {
  const cleaned = sumupTransactionId.trim();
  if (!cleaned) return;
  const {error} = await client
    .from('sales')
    .update({sumup_transaction_id: cleaned})
    .eq('id', id);
  if (error) {
    throw new Error(`Association de l’ID SumUp impossible : ${error.message}`);
  }
}

export async function updateSale(
  client: SupabaseClient,
  id: string,
  payload: UpdateSalePayload,
  previousSale: Sale,
  currentProducts: Product[],
  options?: {skipProductStockUpdate?: boolean}
): Promise<Sale> {
  const totalAmount = roundCurrency(
    payload.items.reduce((acc, item) => acc + item.unit_price * item.quantity, 0)
  );
  const totalCost = roundCurrency(
    payload.items.reduce((acc, item) => acc + item.unit_cost * item.quantity, 0)
  );
  const netMargin = roundCurrency(totalAmount - totalCost);

  const attemptSaleUpdate = async (paymentValue: string) => {
    const updateBody: Record<string, unknown> = {
      total_amount: totalAmount,
      total_cost: totalCost,
      payment_method: paymentValue,
      channel_id: payload.channel_id || null,
      event_name: payload.event_name?.trim() || null,
      created_at: payload.created_at,
    };

    let {data, error} = await client
      .from('sales')
      .update(updateBody)
      .eq('id', id)
      .select(
        'id, total_amount, total_cost, net_margin, payment_method, channel_id, event_name, sumup_transaction_id, created_at'
      )
      .single();

    if (error && error.message.toLowerCase().includes('channel_id')) {
      delete updateBody.channel_id;
      const retry = await client
        .from('sales')
        .update(updateBody)
        .eq('id', id)
        .select(
          'id, total_amount, total_cost, net_margin, payment_method, event_name, sumup_transaction_id, created_at'
        )
        .single();
      data = retry.data ? {...retry.data, channel_id: null} : null;
      error = retry.error;
    }

    return {data, error};
  };

  const preferredPaymentValue = getPreferredSalesPaymentValue(client, payload.payment_method);
  const triedPaymentValues = new Set<string>([preferredPaymentValue]);
  let {data: saleRow, error: saleError} = await attemptSaleUpdate(preferredPaymentValue);

  if (saleError && isPaymentMethodCheckError(saleError)) {
    const observed = await detectSalesPaymentValuesFromDb(client);
    const candidates = getPaymentMethodCandidates(payload.payment_method, observed);
    for (const candidate of candidates) {
      if (triedPaymentValues.has(candidate)) continue;
      triedPaymentValues.add(candidate);
      const retry = await attemptSaleUpdate(candidate);
      saleRow = retry.data;
      saleError = retry.error;
      if (!saleError) {
        getSalesPaymentCache(client)[payload.payment_method] = candidate;
        break;
      }
      if (!isPaymentMethodCheckError(saleError)) {
        break;
      }
    }
  } else if (!saleError) {
    getSalesPaymentCache(client)[payload.payment_method] = preferredPaymentValue;
  }

  if (saleError || !saleRow) {
    throw new SupabaseOperationError(
      `Mise à jour de la vente impossible : ${saleError?.message ?? 'Réponse vide'}`,
      {
        code: saleError?.code,
        details: saleError?.details,
        hint: saleError?.hint,
      }
    );
  }

  // Replace sale_items cleanly
  const {error: deleteItemsError} = await client.from('sale_items').delete().eq('sale_id', id);
  if (deleteItemsError) {
    throw new Error(`Remplacement des lignes impossible : ${deleteItemsError.message}`);
  }

  const itemPaymentMethod = toSaleItemPaymentMethod(normalizePaymentMethod(saleRow.payment_method));
  const itemsToInsert = payload.items.map((item) => ({
    sale_id: id,
    product_id: item.product_id,
    product_name: item.product_name,
    quantity: item.quantity,
    unit_price: roundCurrency(item.unit_price),
    unit_cost: roundCurrency(item.unit_cost),
    payment_method: itemPaymentMethod,
  }));

  let savedItems: SaleItem[] = [];
  if (itemsToInsert.length > 0) {
    let {data: itemRows, error: insertItemsError} = await client
      .from('sale_items')
      .insert(itemsToInsert)
      .select(
        'id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, payment_method'
      );

    if (
      insertItemsError &&
      insertItemsError.code === '23514' &&
      payload.items.some((item) => isDiscountSaleItem(item))
    ) {
      const distributed = distributeDiscountAcrossPositiveItems(payload.items).map((item) => ({
        sale_id: id,
        product_id: item.product_id,
        product_name: item.product_name,
        quantity: item.quantity,
        unit_price: roundCurrency(item.unit_price),
        unit_cost: roundCurrency(item.unit_cost),
        payment_method: itemPaymentMethod,
      }));
      const retry = await client
        .from('sale_items')
        .insert(distributed)
        .select(
          'id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, payment_method'
        );
      itemRows = retry.data;
      insertItemsError = retry.error;
    }

    if (insertItemsError) {
      throw new Error(`Enregistrement des nouvelles lignes impossible : ${insertItemsError.message}`);
    }

    savedItems = (itemRows ?? []).map((item) => ({
      id: String(item.id),
      sale_id: String(item.sale_id),
      product_id: item.product_id ? String(item.product_id) : null,
      product_name: String(item.product_name ?? 'Article'),
      quantity: Number(item.quantity ?? 1),
      unit_price: Number(item.unit_price ?? 0),
      unit_cost: Number(item.unit_cost ?? 0),
      payment_method: normalizeSaleItemPaymentMethod(item.payment_method) ?? itemPaymentMethod,
    }));
  }

  // Best-effort stock delta update for linked products when not delegated to channel-aware stock adapter
  if (!options?.skipProductStockUpdate) {
    const deltas = computeSaleStockDeltas(previousSale.items, payload.items);
    for (const [productId, consumedDelta] of Array.from(deltas.entries())) {
      const matching = currentProducts.find((p) => p.id === productId);
      if (!matching) continue;
      const nextStock = Math.max(0, matching.stock - consumedDelta);
      await client.from('products').update({stock: nextStock}).eq('id', productId);
    }
  }

  return {
    id,
    total_amount: Number(saleRow.total_amount ?? totalAmount),
    total_cost: Number(saleRow.total_cost ?? totalCost),
    net_margin: Number(saleRow.net_margin ?? netMargin),
    payment_method: normalizePaymentMethod(saleRow.payment_method),
    channel_id: saleRow.channel_id ? String(saleRow.channel_id) : payload.channel_id ?? null,
    event_name: saleRow.event_name ? String(saleRow.event_name) : null,
    sumup_transaction_id: saleRow.sumup_transaction_id
      ? String(saleRow.sumup_transaction_id)
      : previousSale.sumup_transaction_id,
    created_at: String(saleRow.created_at ?? payload.created_at),
    items: savedItems,
  };
}

export const SUPABASE_SCHEMA_SQL = `-- Schéma SQL Argos pour Supabase
create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text not null default 'Classiques',
  format text not null default '',
  cost_price numeric(10,2) not null default 0,
  sale_price numeric(10,2) not null default 0,
  stock integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.channels (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  type text not null check (type in ('market', 'consignment', 'direct', 'online')) default 'market',
  stand_fee numeric(10,2) not null default 0,
  commission_rate numeric(5,2) not null default 0,
  start_date date,
  end_date date,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Migration pour les tables existantes afin d'autoriser le type 'online' (En ligne) :
alter table public.channels drop constraint if exists channels_type_check;
alter table public.channels add constraint channels_type_check check (type in ('market', 'consignment', 'direct', 'online'));

create table if not exists public.consignment_items (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.channels(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  quantity_deposited integer not null default 0,
  quantity_sold integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.sales (
  id uuid primary key default gen_random_uuid(),
  total_amount numeric(10,2) not null default 0,
  total_cost numeric(10,2) not null default 0,
  net_margin numeric(10,2) generated always as (total_amount - total_cost) stored,
  payment_method text not null check (payment_method in ('CB', 'Espèces')),
  channel_id uuid references public.channels(id) on delete set null,
  event_name text,
  sumup_transaction_id text unique,
  created_at timestamptz not null default now()
);

create table if not exists public.sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.sales(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  product_name text not null,
  quantity integer not null default 1,
  unit_price numeric(10,2) not null default 0,
  unit_cost numeric(10,2) not null default 0,
  payment_method text check (payment_method in ('cb', 'especes'))
);

create table if not exists public.channel_products (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.channels(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  is_listed boolean not null default true,
  override_price numeric(10,2),
  allocated_stock integer not null default 0,
  last_restocked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (channel_id, product_id)
);

-- Politiques RLS simples (usage personnel avec clé anon — adaptez si multi-utilisateurs)
alter table public.products enable row level security;
alter table public.channels enable row level security;
alter table public.channel_products enable row level security;
alter table public.consignment_items enable row level security;
alter table public.sales enable row level security;
alter table public.sale_items enable row level security;

create policy "argos_products_all" on public.products for all using (true) with check (true);
create policy "argos_channels_all" on public.channels for all using (true) with check (true);
create policy "argos_channel_products_all" on public.channel_products for all using (true) with check (true);
create policy "argos_consignment_items_all" on public.consignment_items for all using (true) with check (true);
create policy "argos_sales_all" on public.sales for all using (true) with check (true);
create policy "argos_sale_items_all" on public.sale_items for all using (true) with check (true);`;
