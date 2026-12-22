import type {
  ArgosSettings,
  Channel,
  ChannelProduct,
  Product,
  QueuedSale,
  Sale,
  SalesViewMode,
  SumUpDiscrepancy,
  ThemeMode,
} from '../types';

export const SETTINGS_STORAGE_KEY = 'argos_settings_v1';
export const THEME_STORAGE_KEY = 'argos_theme';
export const LOCAL_PRODUCTS_KEY = 'argos_local_products_v1';
export const LOCAL_SALES_KEY = 'argos_local_sales_v1';
export const LOCAL_CHANNELS_KEY = 'argos_local_channels_v1';
export const LOCAL_CHANNEL_PRODUCTS_KEY = 'argos_local_channel_products_v1';
export const PRODUCT_CATEGORIES_KEY = 'argos_product_categories_v1';
export const ACTIVE_CHANNEL_KEY = 'argos_active_channel_v1';
export const OFFLINE_QUEUE_KEY = 'argos_offline_queue_v1';
export const SALES_VIEW_MODE_KEY = 'argos_sales_view_mode_v1';
export const SUMUP_DISCREPANCIES_KEY = 'argos_sumup_discrepancies_v1';
export const SUMUP_IGNORED_IDS_KEY = 'argos_sumup_ignored_ids_v1';
export const SUMUP_ALERT_DISMISSED_KEY = 'argos_sumup_alert_dismissed_v1';

export const DEFAULT_SETTINGS: ArgosSettings = {
  supabaseUrl: '',
  supabaseKey: '',
  sumupProxyUrl: '',
  sumupApiKey: '',
  sumupMerchantCode: '',
};

export function loadSettings(): ArgosSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return {...DEFAULT_SETTINGS};
    const parsed = JSON.parse(raw) as Partial<ArgosSettings>;
    return {
      supabaseUrl: typeof parsed.supabaseUrl === 'string' ? parsed.supabaseUrl : '',
      supabaseKey: typeof parsed.supabaseKey === 'string' ? parsed.supabaseKey : '',
      sumupProxyUrl: typeof parsed.sumupProxyUrl === 'string' ? parsed.sumupProxyUrl : '',
      sumupApiKey: typeof parsed.sumupApiKey === 'string' ? parsed.sumupApiKey : '',
      sumupMerchantCode:
        typeof parsed.sumupMerchantCode === 'string' ? parsed.sumupMerchantCode : '',
    };
  } catch {
    return {...DEFAULT_SETTINGS};
  }
}

export function saveSettings(settings: ArgosSettings): void {
  localStorage.setItem(
    SETTINGS_STORAGE_KEY,
    JSON.stringify({
      supabaseUrl: settings.supabaseUrl.trim(),
      supabaseKey: settings.supabaseKey.trim(),
      sumupProxyUrl: settings.sumupProxyUrl.trim(),
      sumupApiKey: settings.sumupApiKey.trim(),
      sumupMerchantCode: settings.sumupMerchantCode.trim(),
    })
  );
}

export function loadTheme(): ThemeMode {
  try {
    const value = localStorage.getItem(THEME_STORAGE_KEY);
    return value === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function saveTheme(theme: ThemeMode): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // ignore storage quota errors
  }
}

function isoHoursAgo(hoursAgo: number): string {
  return new Date(Date.now() - hoursAgo * 3600 * 1000).toISOString();
}

function isoDaysAgo(daysAgo: number, hour = 14): string {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  date.setHours(hour, 25, 0, 0);
  return date.toISOString();
}

export function buildSeedProducts(): Product[] {
  const createdAt = isoDaysAgo(30, 9);
  return [
    {
      id: 'seed-p1',
      name: 'Ambre & Bois de Santal',
      category: 'Boisées',
      format: '180g',
      cost_price: 5.4,
      sale_price: 22.0,
      stock: 18,
      is_active: true,
      created_at: createdAt,
    },
    {
      id: 'seed-p2',
      name: 'Fleur de Coton',
      category: 'Fraîches',
      format: '180g',
      cost_price: 4.8,
      sale_price: 19.5,
      stock: 14,
      is_active: true,
      created_at: createdAt,
    },
    {
      id: 'seed-p3',
      name: 'Figue Sauvage',
      category: 'Fruitées',
      format: '180g',
      cost_price: 5.1,
      sale_price: 21.0,
      stock: 9,
      is_active: true,
      created_at: createdAt,
    },
    {
      id: 'seed-p4',
      name: 'Cèdre & Feu de Bois',
      category: 'Boisées',
      format: '320g',
      cost_price: 8.6,
      sale_price: 34.0,
      stock: 7,
      is_active: true,
      created_at: createdAt,
    },
    {
      id: 'seed-p5',
      name: 'Vanille Bourbon',
      category: 'Gourmandes',
      format: '110g',
      cost_price: 3.4,
      sale_price: 14.0,
      stock: 22,
      is_active: true,
      created_at: createdAt,
    },
    {
      id: 'seed-p6',
      name: 'Coffret Trio Atelier',
      category: 'Coffrets',
      format: '3 × 90g',
      cost_price: 11.2,
      sale_price: 39.0,
      stock: 4,
      is_active: true,
      created_at: createdAt,
    },
    {
      id: 'seed-p7',
      name: 'Cire d’abeille brute',
      category: 'Naturelles',
      format: '180g',
      cost_price: 6.2,
      sale_price: 24.0,
      stock: 0,
      is_active: false,
      created_at: createdAt,
    },
  ];
}

export function buildSeedChannels(): Channel[] {
  const createdAt = isoDaysAgo(30, 9);
  const todayStr = new Date().toISOString().slice(0, 10);
  const popupDate = isoDaysAgo(11, 10).slice(0, 10);
  return [
    {
      id: 'seed-c-market',
      name: 'Marché des Créateurs',
      type: 'market',
      stand_fee: 35,
      commission_rate: 0,
      start_date: todayStr,
      end_date: todayStr,
      is_active: true,
      created_at: createdAt,
    },
    {
      id: 'seed-c-direct',
      name: 'Boutique Atelier',
      type: 'direct',
      stand_fee: 0,
      commission_rate: 0,
      start_date: null,
      end_date: null,
      is_active: true,
      created_at: createdAt,
    },
    {
      id: 'seed-c-popup',
      name: 'Pop-up Hiver',
      type: 'market',
      stand_fee: 20,
      commission_rate: 0,
      start_date: popupDate,
      end_date: popupDate,
      is_active: true,
      created_at: createdAt,
    },
    {
      id: 'seed-c-consign',
      name: "Concept Store L'Atelier",
      type: 'consignment',
      stand_fee: 0,
      commission_rate: 25,
      start_date: null,
      end_date: null,
      is_active: true,
      created_at: createdAt,
    },
  ];
}

export function buildSeedSales(): Sale[] {
  return [
    {
      id: 'seed-s1',
      total_amount: 61.0,
      total_cost: 16.6,
      net_margin: 44.4,
      payment_method: 'CB',
      channel_id: 'seed-c-market',
      event_name: 'Marché des Créateurs',
      sumup_transaction_id: 'SUMUP-DEMO-101',
      created_at: isoHoursAgo(2),
      items: [
        {
          id: 'seed-i1',
          sale_id: 'seed-s1',
          product_id: 'seed-p1',
          product_name: 'Ambre & Bois de Santal',
          quantity: 1,
          unit_price: 22.0,
          unit_cost: 5.4,
          payment_method: 'cb',
        },
        {
          id: 'seed-i2',
          sale_id: 'seed-s1',
          product_id: 'seed-p6',
          product_name: 'Coffret Trio Atelier',
          quantity: 1,
          unit_price: 39.0,
          unit_cost: 11.2,
          payment_method: 'cb',
        },
      ],
    },
    {
      id: 'seed-s2',
      total_amount: 33.5,
      total_cost: 8.2,
      net_margin: 25.3,
      payment_method: 'Espèces',
      event_name: 'Marché des Créateurs',
      sumup_transaction_id: null,
      created_at: isoHoursAgo(4),
      items: [
        {
          id: 'seed-i3',
          sale_id: 'seed-s2',
          product_id: 'seed-p2',
          product_name: 'Fleur de Coton',
          quantity: 1,
          unit_price: 19.5,
          unit_cost: 4.8,
          payment_method: 'especes',
        },
        {
          id: 'seed-i4',
          sale_id: 'seed-s2',
          product_id: 'seed-p5',
          product_name: 'Vanille Bourbon',
          quantity: 1,
          unit_price: 14.0,
          unit_cost: 3.4,
          payment_method: 'especes',
        },
      ],
    },
    {
      id: 'seed-s3',
      total_amount: 55.0,
      total_cost: 13.7,
      net_margin: 41.3,
      payment_method: 'CB',
      event_name: 'Boutique Atelier',
      sumup_transaction_id: 'SUMUP-DEMO-102',
      created_at: isoDaysAgo(2, 16),
      items: [
        {
          id: 'seed-i5',
          sale_id: 'seed-s3',
          product_id: 'seed-p4',
          product_name: 'Cèdre & Feu de Bois',
          quantity: 1,
          unit_price: 34.0,
          unit_cost: 8.6,
          payment_method: 'cb',
        },
        {
          id: 'seed-i6',
          sale_id: 'seed-s3',
          product_id: 'seed-p3',
          product_name: 'Figue Sauvage',
          quantity: 1,
          unit_price: 21.0,
          unit_cost: 5.1,
          payment_method: 'cb',
        },
      ],
    },
    {
      id: 'seed-s4',
      total_amount: 44.0,
      total_cost: 10.8,
      net_margin: 33.2,
      payment_method: 'CB',
      event_name: 'Boutique Atelier',
      sumup_transaction_id: null,
      created_at: isoDaysAgo(5, 11),
      items: [
        {
          id: 'seed-i7',
          sale_id: 'seed-s4',
          product_id: 'seed-p1',
          product_name: 'Ambre & Bois de Santal',
          quantity: 2,
          unit_price: 22.0,
          unit_cost: 5.4,
          payment_method: 'cb',
        },
      ],
    },
    {
      id: 'seed-s5',
      total_amount: 28.0,
      total_cost: 6.8,
      net_margin: 21.2,
      payment_method: 'Espèces',
      event_name: 'Pop-up Hiver',
      sumup_transaction_id: null,
      created_at: isoDaysAgo(11, 17),
      items: [
        {
          id: 'seed-i8',
          sale_id: 'seed-s5',
          product_id: 'seed-p5',
          product_name: 'Vanille Bourbon',
          quantity: 2,
          unit_price: 14.0,
          unit_cost: 3.4,
          payment_method: 'especes',
        },
      ],
    },
  ];
}

export function loadLocalProducts(): Product[] {
  try {
    const raw = localStorage.getItem(LOCAL_PRODUCTS_KEY);
    if (!raw) {
      const seeded = buildSeedProducts();
      saveLocalProducts(seeded);
      return seeded;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Product[]) : buildSeedProducts();
  } catch {
    return buildSeedProducts();
  }
}

export function saveLocalProducts(products: Product[]): void {
  localStorage.setItem(LOCAL_PRODUCTS_KEY, JSON.stringify(products));
}

export function loadLocalSales(): Sale[] {
  try {
    const raw = localStorage.getItem(LOCAL_SALES_KEY);
    if (!raw) {
      const seeded = buildSeedSales();
      saveLocalSales(seeded);
      return seeded;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Sale[]) : buildSeedSales();
  } catch {
    return buildSeedSales();
  }
}

export function saveLocalSales(sales: Sale[]): void {
  localStorage.setItem(LOCAL_SALES_KEY, JSON.stringify(sales));
}

export function loadLocalChannels(): Channel[] {
  try {
    const raw = localStorage.getItem(LOCAL_CHANNELS_KEY);
    if (!raw) {
      const seeded = buildSeedChannels();
      saveLocalChannels(seeded);
      return seeded;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Channel[]) : buildSeedChannels();
  } catch {
    return buildSeedChannels();
  }
}

export function saveLocalChannels(channels: Channel[]): void {
  localStorage.setItem(LOCAL_CHANNELS_KEY, JSON.stringify(channels));
}

export function loadActiveChannelId(): string | null {
  try {
    const value = localStorage.getItem(ACTIVE_CHANNEL_KEY);
    return value && value.trim() ? value : null;
  } catch {
    return null;
  }
}

export function saveActiveChannelId(channelId: string | null): void {
  try {
    if (!channelId) {
      localStorage.removeItem(ACTIVE_CHANNEL_KEY);
    } else {
      localStorage.setItem(ACTIVE_CHANNEL_KEY, channelId);
    }
  } catch {
    // ignore storage quota errors
  }
}

export function buildSeedChannelProducts(): ChannelProduct[] {
  const createdAt = isoDaysAgo(20, 9);
  return [
    {
      id: 'seed-cp-1',
      channel_id: 'seed-c-market',
      product_id: 'seed-p1',
      is_listed: true,
      override_price: null,
      allocated_stock: 6,
      last_restocked_at: createdAt,
      created_at: createdAt,
      updated_at: createdAt,
    },
    {
      id: 'seed-cp-2',
      channel_id: 'seed-c-market',
      product_id: 'seed-p2',
      is_listed: true,
      override_price: null,
      allocated_stock: 5,
      last_restocked_at: createdAt,
      created_at: createdAt,
      updated_at: createdAt,
    },
    {
      id: 'seed-cp-3',
      channel_id: 'seed-c-market',
      product_id: 'seed-p5',
      is_listed: true,
      override_price: 13.0,
      allocated_stock: 8,
      last_restocked_at: createdAt,
      created_at: createdAt,
      updated_at: createdAt,
    },
    {
      id: 'seed-cp-4',
      channel_id: 'seed-c-market',
      product_id: 'seed-p6',
      is_listed: true,
      override_price: null,
      allocated_stock: 2,
      last_restocked_at: createdAt,
      created_at: createdAt,
      updated_at: createdAt,
    },
    {
      id: 'seed-cp-5',
      channel_id: 'seed-c-consign',
      product_id: 'seed-p1',
      is_listed: true,
      override_price: 25.0,
      allocated_stock: 4,
      last_restocked_at: createdAt,
      created_at: createdAt,
      updated_at: createdAt,
    },
    {
      id: 'seed-cp-6',
      channel_id: 'seed-c-consign',
      product_id: 'seed-p3',
      is_listed: true,
      override_price: 23.0,
      allocated_stock: 3,
      last_restocked_at: createdAt,
      created_at: createdAt,
      updated_at: createdAt,
    },
  ];
}

export function loadLocalChannelProducts(): ChannelProduct[] {
  try {
    const raw = localStorage.getItem(LOCAL_CHANNEL_PRODUCTS_KEY);
    if (!raw) {
      const seeded = buildSeedChannelProducts();
      saveLocalChannelProducts(seeded);
      return seeded;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ChannelProduct[]) : buildSeedChannelProducts();
  } catch {
    return buildSeedChannelProducts();
  }
}

export function saveLocalChannelProducts(items: ChannelProduct[]): void {
  localStorage.setItem(LOCAL_CHANNEL_PRODUCTS_KEY, JSON.stringify(items));
}

const DEFAULT_MANAGED_CATEGORIES = [
  'Boisées',
  'Coffrets',
  'Fraîches',
  'Fruitées',
  'Gourmandes',
];

export function loadManagedCategories(): string[] {
  try {
    const raw = localStorage.getItem(PRODUCT_CATEGORIES_KEY);
    if (raw === null) {
      return [...DEFAULT_MANAGED_CATEGORIES];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_MANAGED_CATEGORIES];
    return parsed
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean);
  } catch {
    return [...DEFAULT_MANAGED_CATEGORIES];
  }
}

export function saveManagedCategories(categories: string[]): void {
  try {
    const seen = new Set<string>();
    const cleaned: string[] = [];
    for (const raw of categories) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const key = trimmed.toLocaleLowerCase('fr');
      if (seen.has(key)) continue;
      seen.add(key);
      cleaned.push(trimmed);
    }
    cleaned.sort((a, b) => a.localeCompare(b, 'fr'));
    localStorage.setItem(PRODUCT_CATEGORIES_KEY, JSON.stringify(cleaned));
  } catch {
    // ignore storage quota errors
  }
}

export function resetLocalDemoData(): {
  products: Product[];
  sales: Sale[];
  channels: Channel[];
  channelProducts: ChannelProduct[];
} {
  const products = buildSeedProducts();
  const sales = buildSeedSales();
  const channels = buildSeedChannels();
  const channelProducts = buildSeedChannelProducts();
  saveLocalProducts(products);
  saveLocalSales(sales);
  saveLocalChannels(channels);
  saveLocalChannelProducts(channelProducts);
  return {products, sales, channels, channelProducts};
}

export function loadOfflineQueue(): QueuedSale[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QueuedSale[]) : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(queue: QueuedSale[]): void {
  try {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // ignore storage quota errors
  }
}

export function loadSalesViewMode(): SalesViewMode {
  try {
    const value = localStorage.getItem(SALES_VIEW_MODE_KEY);
    return value === 'list' ? 'list' : 'cards';
  } catch {
    return 'cards';
  }
}

export function saveSalesViewMode(mode: SalesViewMode): void {
  try {
    localStorage.setItem(SALES_VIEW_MODE_KEY, mode);
  } catch {
    // ignore storage quota errors
  }
}

export function loadSumUpDiscrepancies(): SumUpDiscrepancy[] {
  try {
    const raw = localStorage.getItem(SUMUP_DISCREPANCIES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SumUpDiscrepancy[]) : [];
  } catch {
    return [];
  }
}

export function saveSumUpDiscrepancies(items: SumUpDiscrepancy[]): void {
  try {
    localStorage.setItem(SUMUP_DISCREPANCIES_KEY, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

export function loadIgnoredSumUpIds(): string[] {
  try {
    const raw = localStorage.getItem(SUMUP_IGNORED_IDS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export function saveIgnoredSumUpIds(ids: string[]): void {
  try {
    localStorage.setItem(SUMUP_IGNORED_IDS_KEY, JSON.stringify(ids));
  } catch {
    // ignore storage quota errors
  }
}

export function loadSumUpAlertDismissed(): boolean {
  try {
    return localStorage.getItem(SUMUP_ALERT_DISMISSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveSumUpAlertDismissed(dismissed: boolean): void {
  try {
    if (dismissed) {
      localStorage.setItem(SUMUP_ALERT_DISMISSED_KEY, 'true');
    } else {
      localStorage.removeItem(SUMUP_ALERT_DISMISSED_KEY);
    }
  } catch {
    // ignore storage quota errors
  }
}

export function generateLocalId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
