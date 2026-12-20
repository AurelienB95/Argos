import {useEffect, useState} from 'react';
import type {TabId} from './types';
import {useSettings} from './hooks/useSettings';
import {useTheme} from './hooks/useTheme';
import {useArgosData} from './hooks/useArgosData';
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

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>(() => getTabFromHash());
  const [controlLaunch, setControlLaunch] = useState<{mode: ControlViewMode; seq: number}>({
    mode: 'journal',
    seq: 0,
  });
  const {settings, updateSettings} = useSettings();
  const {theme, setTheme, toggleTheme} = useTheme();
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
    addSale,
    editSale,
    removeSale,
    updateSalePaymentMethod,
    linkSaleSumUpId,
    restoreDemoData,
  } = useArgosData(settings);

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
            loading={loading}
            onAddProduct={addProduct}
            onEditProduct={editProduct}
            onDeleteProduct={removeProduct}
          />
        )}

        {activeTab === 'channels' && (
          <ChannelsView
            channels={channels}
            sales={sales}
            activeChannelId={activeChannelId}
            loading={loading}
            products={products}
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
