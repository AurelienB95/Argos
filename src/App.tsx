import React, {useEffect, useState} from 'react';
import type {SupabaseClient} from '@supabase/supabase-js';
import {getSupabaseClient, hasArgosRole, isSupabaseConfigured, signInArgosWithEmail} from './services/supabase';
import type {TabId} from './types';
import {useSettings} from './hooks/useSettings';
import {useTheme} from './hooks/useTheme';
import {useArgosData} from './hooks/useArgosData';
import {useChannelProducts} from './hooks/useChannelProducts';
import {useSumUpSync} from './hooks/useSumUpSync';
import {AppShell} from './components/layout/AppShell';
import {OfflineBanner} from './components/layout/OfflineBanner';
import {SumUpDiscrepancyBanner} from './components/sumup/SumUpDiscrepancyBanner';
import {SumUpReconcileModal} from './components/sumup/SumUpReconcileModal';
import {DashboardView} from './components/dashboard/DashboardView';
import {SalesView} from './components/sales/SalesView';
import {ControlView, type ControlViewMode} from './components/control/ControlView';
import {ProductsView} from './components/products/ProductsView';
import {ChannelsView} from './components/channels/ChannelsView';
import {SettingsView} from './components/settings/SettingsView';

const VALID_TABS: TabId[] = ['dashboard', 'sales', 'control', 'products', 'channels', 'settings'];

function getTabFromHash(): TabId {
  if (typeof window === 'undefined') return 'dashboard';
  const raw = window.location.hash.replace(/^#\/?/, '').trim();
  return (VALID_TABS as string[]).includes(raw) ? (raw as TabId) : 'dashboard';
}

function AuthGate({client, onAuthenticated}: {client: SupabaseClient; onAuthenticated: () => void}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await signInArgosWithEmail(client, email, password);
      setPassword('');
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connexion impossible.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0d0e11]/95 p-4">
      <form onSubmit={handleSubmit} className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#15171c] p-6 text-[#f2f1ee] space-y-4">
        <h1 className="text-lg font-semibold">Connexion Argos</h1>
        <p className="text-xs text-white/60">Session conservée automatiquement sur cet appareil.</p>
        <label className="block text-sm space-y-1">
          <span>E-mail</span>
          <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full rounded-lg border border-white/15 bg-[#0d0e11] px-3 py-2" />
        </label>
        <label className="block text-sm space-y-1">
          <span>Mot de passe</span>
          <input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full rounded-lg border border-white/15 bg-[#0d0e11] px-3 py-2" />
        </label>
        {error && <p className="text-sm text-rose-400">{error}</p>}
        <button type="submit" disabled={loading} className="w-full rounded-lg bg-amber-500 py-2.5 font-medium text-black disabled:opacity-50">
          {loading ? 'Connexion…' : 'Se connecter'}
        </button>
      </form>
    </div>
  );
}

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>(() => getTabFromHash());
  const [controlLaunch, setControlLaunch] = useState<{mode: ControlViewMode; seq: number}>({
    mode: 'journal',
    seq: 0,
  });
  const {settings, updateSettings} = useSettings();
  const {theme, setTheme, toggleTheme} = useTheme();
  const supabaseClient = isSupabaseConfigured(settings) ? getSupabaseClient(settings) : null;
  const usingSupabase = Boolean(supabaseClient);
  const [authReady, setAuthReady] = useState(!supabaseClient);
  const [isArgosAuthenticated, setIsArgosAuthenticated] = useState(!supabaseClient);

  const {
    channelProducts,
    loading: channelProductsLoading,
    error: channelProductsError,
    reload: reloadChannelProducts,
    upsertChannelProduct,
    bulkUpsertChannelProducts,
    removeChannelProduct,
    applyChannelStockDeltas,
    returnProductStockToAtelier,
  } = useChannelProducts({
    settings,
    enabled: usingSupabase && isArgosAuthenticated,
    localMode: !usingSupabase,
  });

  const {
    mode,
    products,
    sales,
    pendingCount,
    isSyncingQueue,
    queueError,
    syncOfflineQueue,
    clearOfflineQueue,
    channels,
    activeChannelId,
    setActiveChannelId,
    loading,
    error,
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
  } = useArgosData(settings, {
    channelProducts,
    onApplyChannelStockDeltas: applyChannelStockDeltas,
    onReloadChannelProducts: reloadChannelProducts,
  });

  const sumup = useSumUpSync({
    settings,
    sales,
    channels,
    activeChannelId,
    onAddSale: addSale,
    onDeleteSale: removeSale,
    onUpdateSalePaymentMethod: updateSalePaymentMethod,
    onLinkSaleSumUpId: linkSaleSumUpId,
  });

  useEffect(() => {
    if (!supabaseClient) {
      setAuthReady(true);
      setIsArgosAuthenticated(true);
      return;
    }
    let active = true;
    supabaseClient.auth.getSession().then(({data}) => {
      if (!active) return;
      setIsArgosAuthenticated(hasArgosRole(data.session));
      setAuthReady(true);
    });
    const {data: sub} = supabaseClient.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      const ok = hasArgosRole(session);
      setIsArgosAuthenticated(ok);
      setAuthReady(true);
      if (ok) void refresh();
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [supabaseClient]);

  useEffect(() => {
    const handleHashChange = () => {
      setActiveTab(getTabFromHash());
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  function navigateTo(tab: TabId) {
    setActiveTab(tab);
    if (window.location.hash !== `#${tab}`) {
      window.location.hash = tab;
    }
    window.scrollTo({top: 0, behavior: 'auto'});
  }

  if (supabaseClient && !authReady) {
    return <div className="fixed inset-0 flex items-center justify-center bg-[#0d0e11] text-white/70">Vérification de session…</div>;
  }
  if (supabaseClient && !isArgosAuthenticated) {
    return <AuthGate client={supabaseClient} onAuthenticated={() => { setIsArgosAuthenticated(true); void refresh(); }} />;
  }

  return (
    <>
      <AppShell
        activeTab={activeTab}
        onSelectTab={navigateTo}
        theme={theme}
        onToggleTheme={toggleTheme}
        mode={mode}
        pendingCount={pendingCount}
        isSyncingQueue={isSyncingQueue}
        onSyncQueue={() => void syncOfflineQueue()}
        sumupDiscrepancyCount={sumup.discrepancies.length}
        onOpenSumUpReview={sumup.openReview}
        topBanner={
          <SumUpDiscrepancyBanner
            discrepancyCount={sumup.discrepancies.length}
            bannerDismissed={sumup.bannerDismissed}
            status={sumup.status}
            onOpenReview={sumup.openReview}
            onDismiss={sumup.dismissBanner}
          />
        }
      >
        {activeTab === 'dashboard' && (
          <DashboardView
            sales={sales}
            channels={channels}
            mode={mode}
            theme={theme}
            loading={loading}
            error={error}
            onRefresh={() => void refresh()}
            onNavigate={navigateTo}
            onOpenTimeline={() => {
              setControlLaunch((prev) => ({mode: 'timeline', seq: prev.seq + 1}));
              navigateTo('control');
            }}
          />
        )}

        {activeTab === 'sales' && (
          <SalesView
            products={products}
            sales={sales}
            channels={channels}
            channelProducts={channelProducts}
            activeChannelId={activeChannelId}
            onSelectChannel={setActiveChannelId}
            onAddChannel={addChannel}
            onAddSale={addSale}
            onEditSale={editSale}
            onDeleteSale={removeSale}
            onNavigate={navigateTo}
          />
        )}

        {activeTab === 'control' && (
          <ControlView
            key={controlLaunch.seq}
            initialViewMode={controlLaunch.mode}
            channels={channels}
            products={products}
            channelProducts={channelProducts}
            sales={sales}
            sumupStatus={sumup.status}
            discrepancyCount={sumup.discrepancies.length}
            onStartSumUpSync={sumup.startSync}
            onClearSumUpNotice={sumup.clearNotice}
            onOpenSumUpReview={sumup.openReview}
            onEditSale={editSale}
            onDeleteSale={removeSale}
          />
        )}

        {activeTab === 'products' && (
          <ProductsView
            products={products}
            channels={channels}
            channelProducts={channelProducts}
            loading={loading}
            onAddProduct={addProduct}
            onEditProduct={editProduct}
            onDeleteProduct={removeProduct}
            onReassignCategory={reassignProductCategory}
            onReturnProductStockToAtelier={returnProductStockToAtelier}
            onAdjustAtelierStock={adjustAtelierStock}
          />
        )}

        {activeTab === 'channels' && (
          <ChannelsView
            channels={channels}
            sales={sales}
            activeChannelId={activeChannelId}
            loading={loading}
            products={products}
            channelProducts={channelProducts}
            channelProductsLoading={channelProductsLoading}
            channelProductsError={channelProductsError}
            onUpsertChannelProduct={upsertChannelProduct}
            onBulkUpsertChannelProducts={bulkUpsertChannelProducts}
            onRemoveChannelProduct={removeChannelProduct}
            onAdjustAtelierStock={adjustAtelierStock}
            settings={settings}
            mode={mode}
            onSelectActiveChannel={setActiveChannelId}
            onAddChannel={addChannel}
            onEditChannel={editChannel}
            onDeleteChannel={removeChannel}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            settings={settings}
            onSaveSettings={updateSettings}
            theme={theme}
            onSetTheme={setTheme}
            mode={mode}
            onRestoreDemoData={restoreDemoData}
          />
        )}
      </AppShell>

      <SumUpReconcileModal
        open={sumup.isReviewOpen}
        discrepancies={sumup.discrepancies}
        channels={channels}
        activeChannelId={activeChannelId}
        onClose={sumup.closeReview}
        onAddMissing={sumup.resolveAddMissing}
        onAddAllMissing={sumup.resolveAddAllMissing}
        onIgnoreMissing={sumup.resolveIgnoreMissing}
        onDeleteExtra={sumup.resolveDeleteExtra}
        onSwitchToCash={sumup.resolveSwitchToCash}
        onKeepExtra={sumup.resolveKeepExtra}
      />

      <OfflineBanner
        pendingCount={pendingCount}
        isSyncingQueue={isSyncingQueue}
        queueError={queueError}
        onSyncQueue={() => void syncOfflineQueue()}
        onClearQueue={clearOfflineQueue}
      />
    </>
  );
}
