import type {ReactNode} from 'react';
import {
  ClipboardCheck,
  Flame,
  LayoutDashboard,
  Moon,
  Package,
  ReceiptText,
  Settings,
  Store,
  Sun,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type {TabId, ThemeMode} from '../../types';
import type {DataSourceMode} from '../../hooks/useArgosData';
import {useOnlineStatus} from '../../hooks/useOnlineStatus';
import {PWAInstallButton} from './PWAInstallButton';

interface AppShellProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  mode: DataSourceMode;
  pendingCount?: number;
  isSyncingQueue?: boolean;
  onSyncQueue?: () => void;
  sumupDiscrepancyCount?: number;
  onOpenSumUpReview?: () => void;
  topBanner?: ReactNode;
  children: ReactNode;
}

const NAV_ITEMS: Array<{id: TabId; label: string; icon: typeof LayoutDashboard}> = [
  {id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard},
  {id: 'sales', label: 'Caisse', icon: ReceiptText},
  {id: 'control', label: 'Contrôle', icon: ClipboardCheck},
  {id: 'products', label: 'Produits', icon: Package},
  {id: 'channels', label: 'Canaux', icon: Store},
  {id: 'settings', label: 'Réglages', icon: Settings},
];

const MOBILE_NAV_ITEMS = NAV_ITEMS.filter((item) => item.id !== 'settings');

const TAB_TITLES: Record<TabId, string> = {
  dashboard: 'Pilotage',
  sales: 'Caisse',
  control: 'Contrôle',
  products: 'Produits',
  channels: 'Canaux',
  settings: 'Réglages',
};

export function AppShell({
  activeTab,
  onSelectTab,
  theme,
  onToggleTheme,
  mode,
  pendingCount = 0,
  isSyncingQueue = false,
  onSyncQueue,
  sumupDiscrepancyCount = 0,
  onOpenSumUpReview,
  topBanner,
  children,
}: AppShellProps) {
  const isOnline = useOnlineStatus();
  return (
    <div className="min-h-screen bg-[#f6f5f2] text-stone-900 dark:bg-[#0d0e11] dark:text-[#f2f1ee] transition-colors duration-200">
      {/* Desktop Sidebar */}
      <aside
        aria-label="Navigation principale"
        className="hidden lg:flex lg:fixed lg:inset-y-0 lg:left-0 lg:w-64 lg:flex-col border-r border-stone-200 dark:border-white/[0.07] bg-white dark:bg-[#111318] px-4 py-6 z-30"
      >
        <div className="flex items-center gap-3 px-2.5">
          <div className="h-9 w-9 rounded-xl bg-stone-900 dark:bg-[#1b1e25] border border-stone-200 dark:border-amber-400/25 flex items-center justify-center shrink-0">
            <Flame className="h-5 w-5 text-amber-400" aria-hidden="true" />
          </div>
          <span className="text-lg font-semibold tracking-tight whitespace-nowrap">Argos</span>
        </div>

        <nav className="mt-8 flex flex-col gap-1.5" aria-label="Menu latéral">
          {NAV_ITEMS.map(({id, label, icon: Icon}) => {
            const isActive = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectTab(id)}
                aria-current={isActive ? 'page' : undefined}
                className={`flex items-center gap-3 min-h-[44px] px-3 rounded-xl text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                  isActive
                    ? 'bg-stone-900 text-white dark:bg-amber-500/15 dark:text-amber-300'
                    : 'text-stone-600 dark:text-stone-400 hover:bg-stone-100 dark:hover:bg-white/[0.05] hover:text-stone-900 dark:hover:text-stone-100'
                }`}
              >
                <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="mt-auto space-y-3 pt-6 border-t border-stone-200 dark:border-white/[0.07]">
          {sumupDiscrepancyCount > 0 && onOpenSumUpReview && (
            <button
              type="button"
              onClick={onOpenSumUpReview}
              className="w-full min-h-[38px] px-3 rounded-xl text-left text-xs font-semibold text-amber-800 dark:text-amber-300 bg-amber-500/15 hover:bg-amber-500/25 transition-colors cursor-pointer tabular-nums"
            >
              {sumupDiscrepancyCount} écart{sumupDiscrepancyCount > 1 ? 's' : ''} SumUp à vérifier
            </button>
          )}

          <PWAInstallButton />

          <button
            type="button"
            onClick={onToggleTheme}
            className="w-full flex items-center justify-between min-h-[42px] px-3 rounded-xl text-sm font-medium text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-white/[0.05] transition-colors cursor-pointer whitespace-nowrap"
          >
            <span className="flex items-center gap-2.5">
              {theme === 'dark' ? (
                <Sun className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span>{theme === 'dark' ? 'Thème clair' : 'Thème sombre'}</span>
            </span>
          </button>

          <div className="px-3 flex items-center justify-between text-xs text-stone-500 dark:text-stone-400">
            <span>{mode === 'supabase' ? 'Supabase' : 'Local'}</span>
            <span
              className={`inline-flex items-center gap-1.5 ${
                isOnline
                  ? 'text-stone-600 dark:text-stone-300'
                  : 'text-amber-700 dark:text-amber-400 font-medium'
              }`}
            >
              {isOnline ? (
                <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{isOnline ? 'En ligne' : 'Hors-ligne'}</span>
            </span>
          </div>

          {pendingCount > 0 && (
            <button
              type="button"
              disabled={!isOnline || isSyncingQueue}
              onClick={() => onSyncQueue?.()}
              className="w-full px-3 py-1.5 rounded-lg text-left text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 disabled:opacity-70 disabled:cursor-default transition-colors cursor-pointer tabular-nums"
            >
              {isSyncingQueue
                ? 'Synchronisation…'
                : `${pendingCount} vente${pendingCount > 1 ? 's' : ''} en attente`}
            </button>
          )}
        </div>
      </aside>

      {/* Mobile Top Bar (56px compact header to respect 15% sticky cap with bottom bar) */}
      <header className="lg:hidden sticky top-0 z-30 h-14 px-4 pt-safe flex items-center justify-between border-b border-stone-200 dark:border-white/[0.07] bg-white/90 dark:bg-[#111318]/90 backdrop-blur-md">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-8 w-8 rounded-lg bg-stone-900 dark:bg-[#1b1e25] border border-stone-200 dark:border-amber-400/25 flex items-center justify-center shrink-0">
            <Flame className="h-4 w-4 text-amber-400" aria-hidden="true" />
          </div>
          <span className="text-base font-semibold tracking-tight truncate">
            Argos · {TAB_TITLES[activeTab]}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {pendingCount > 0 && (
            <button
              type="button"
              disabled={!isOnline || isSyncingQueue}
              onClick={() => onSyncQueue?.()}
              aria-label={`${pendingCount} vente${pendingCount > 1 ? 's' : ''} en attente de synchronisation`}
              className="min-h-[36px] px-2 rounded-lg text-[11px] font-medium font-mono tabular-nums text-amber-800 dark:text-amber-300 bg-amber-500/15 disabled:opacity-80 cursor-pointer shrink-0"
            >
              {isSyncingQueue ? '…' : `${pendingCount} att.`}
            </button>
          )}

          <span
            aria-label={isOnline ? 'Réseau en ligne' : 'Réseau hors-ligne'}
            title={isOnline ? 'En ligne' : 'Hors-ligne'}
            className={`min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg ${
              isOnline
                ? 'text-stone-500 dark:text-stone-400'
                : 'text-amber-700 dark:text-amber-400'
            }`}
          >
            {isOnline ? (
              <Wifi className="h-4 w-4" aria-hidden="true" />
            ) : (
              <WifiOff className="h-4 w-4" aria-hidden="true" />
            )}
          </span>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Passer en thème clair' : 'Passer en thème sombre'}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-white/[0.06] cursor-pointer shrink-0"
          >
            {theme === 'dark' ? (
              <Sun className="h-[18px] w-[18px]" aria-hidden="true" />
            ) : (
              <Moon className="h-[18px] w-[18px]" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('settings')}
            aria-label="Ouvrir les réglages"
            aria-current={activeTab === 'settings' ? 'page' : undefined}
            className={`min-h-[40px] min-w-[40px] -mr-2 inline-flex items-center justify-center rounded-xl transition-colors cursor-pointer shrink-0 ${
              activeTab === 'settings'
                ? 'bg-stone-900 text-white dark:bg-amber-500/15 dark:text-amber-300'
                : 'text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-white/[0.06]'
            }`}
          >
            <Settings className="h-[18px] w-[18px]" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="lg:pl-64 pb-24 lg:pb-12">
        <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-10 py-6 lg:py-9">
          {topBanner}
          {children}
        </div>
      </main>

      {/* Mobile Bottom Tab Bar (64px) */}
      <nav
        aria-label="Navigation mobile"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 border-t border-stone-200 dark:border-white/[0.08] bg-white/95 dark:bg-[#111318]/95 backdrop-blur-md pb-safe"
      >
        <div className="grid grid-cols-5 h-16">
          {MOBILE_NAV_ITEMS.map(({id, label, icon: Icon}) => {
            const isActive = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectTab(id)}
                aria-current={isActive ? 'page' : undefined}
                className={`flex flex-col items-center justify-center gap-1 min-h-[44px] px-0.5 transition-colors cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-stone-500 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                }`}
              >
                <Icon className="h-5 w-5" strokeWidth={isActive ? 2.25 : 1.75} aria-hidden="true" />
                <span className="text-[11px] font-medium tracking-tight">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
