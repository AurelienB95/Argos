import {type FormEvent, useEffect, useState} from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Copy,
  Eye,
  EyeOff,
  Moon,
  RotateCcw,
  Sun,
} from 'lucide-react';
import type {ArgosSettings, ThemeMode} from '../../types';
import type {DataSourceMode} from '../../hooks/useArgosData';
import {SUPABASE_SCHEMA_SQL, getSupabaseClient, testSupabaseConnection} from '../../services/supabase';
import {getDefaultSumUpProxyUrl} from '../../utils/analytics';
import {PWAInstallButton} from '../layout/PWAInstallButton';

interface SettingsViewProps {
  settings: ArgosSettings;
  onSaveSettings: (next: ArgosSettings) => void;
  theme: ThemeMode;
  onSetTheme: (theme: ThemeMode) => void;
  mode: DataSourceMode;
  onRestoreDemoData: () => void;
}

export function SettingsView({
  settings,
  onSaveSettings,
  theme,
  onSetTheme,
  mode,
  onRestoreDemoData,
}: SettingsViewProps) {
  const [draft, setDraft] = useState<ArgosSettings>(settings);
  const [showSupabaseKey, setShowSupabaseKey] = useState(false);
  const [showSumUpKey, setShowSumUpKey] = useState(false);

  const [savedNotice, setSavedNotice] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ok: boolean; message: string} | null>(null);

  const [schemaOpen, setSchemaOpen] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetDone, setResetDone] = useState(false);
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [manualSyncing, setManualSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<{ok: boolean; text: string} | null>(null);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  useEffect(() => {
    if (mode !== 'supabase') return;
    const sb = getSupabaseClient(settings);
    if (!sb) return;
    sb.from('app_settings').select('sumup_auto_sync_enabled, sumup_last_sync_at').eq('id', 1).maybeSingle().then(({data}) => {
      if (data) {
        setAutoSyncEnabled(Boolean(data.sumup_auto_sync_enabled));
        setLastSyncAt(data.sumup_last_sync_at ?? null);
      }
    });
  }, [mode, settings]);

  async function handleToggleAutoSync() {
    const sb = getSupabaseClient(draft);
    if (!sb) return;
    const next = !autoSyncEnabled;
    setAutoSyncEnabled(next);
    setSyncMsg(null);
    const {error} = await sb.from('app_settings').update({sumup_auto_sync_enabled: next}).eq('id', 1);
    if (error) {
      setAutoSyncEnabled(!next);
      setSyncMsg({ok: false, text: error.message});
    } else {
      setSyncMsg({ok: true, text: next ? 'Synchro auto (22h) activée.' : 'Synchro auto désactivée.'});
    }
  }

  async function handleManualSync() {
    const sb = getSupabaseClient(draft);
    if (!sb) return;
    setManualSyncing(true);
    setSyncMsg(null);
    try {
      const {data, error} = await sb.functions.invoke('sumup-nightly-sync', {body: {force: true}});
      if (error) throw error;
      setSyncMsg({ok: true, text: data?.message || 'Synchro manuelle terminée.'});
      setLastSyncAt(new Date().toISOString());
    } catch (err) {
      setSyncMsg({ok: false, text: err instanceof Error ? err.message : 'Erreur synchro.'});
    } finally {
      setManualSyncing(false);
    }
  }

  function handleSave(event: FormEvent) {
    event.preventDefault();
    onSaveSettings(draft);
    setSavedNotice(true);
    setTestResult(null);
    window.setTimeout(() => setSavedNotice(false), 3500);
  }

  async function handleTestSupabase() {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await testSupabaseConnection(draft);
      setTestResult({ok: result.ok, message: result.message});
    } finally {
      setTesting(false);
    }
  }

  async function handleCopySql() {
    try {
      await navigator.clipboard.writeText(SUPABASE_SCHEMA_SQL);
      setCopiedSql(true);
      window.setTimeout(() => setCopiedSql(false), 2500);
    } catch {
      setCopiedSql(false);
    }
  }

  function handleConfirmReset() {
    onRestoreDemoData();
    setConfirmReset(false);
    setResetDone(true);
    window.setTimeout(() => setResetDone(false), 3000);
  }

  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-stone-900 dark:text-stone-50">
          Réglages
        </h1>
        <p className="mt-1.5 text-sm text-stone-600 dark:text-stone-400">
          Les clés sont enregistrées uniquement dans le stockage local de cet appareil
          (localStorage).
        </p>
      </div>

      <form onSubmit={handleSave} className="space-y-8">
        {/* Supabase Section */}
        <section
          aria-labelledby="supabase-section-heading"
          className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-6 space-y-5"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2
              id="supabase-section-heading"
              className="text-base font-semibold text-stone-900 dark:text-stone-100"
            >
              Base de données Supabase
            </h2>
            <span className="text-xs text-stone-500 dark:text-stone-400">
              {mode === 'supabase' ? 'Configurée' : 'Mode local actif'}
            </span>
          </div>

          <div className="space-y-4">
            <div>
              <label
                htmlFor="supabase-url"
                className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5"
              >
                Supabase URL
              </label>
              <input
                id="supabase-url"
                type="url"
                value={draft.supabaseUrl}
                onChange={(e) => setDraft((d) => ({...d, supabaseUrl: e.target.value}))}
                placeholder="https://votre-projet.supabase.co"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] font-mono text-xs sm:text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
              />
            </div>

            <div>
              <label
                htmlFor="supabase-key"
                className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5"
              >
                Supabase Anon / Publishable Key
              </label>
              <div className="relative">
                <input
                  id="supabase-key"
                  type={showSupabaseKey ? 'text' : 'password'}
                  value={draft.supabaseKey}
                  onChange={(e) => setDraft((d) => ({...d, supabaseKey: e.target.value}))}
                  placeholder="eyJhbGciOi... ou sb_publishable_..."
                  className="w-full min-h-[44px] pl-3.5 pr-12 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] font-mono text-xs sm:text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                />
                <button
                  type="button"
                  onClick={() => setShowSupabaseKey((v) => !v)}
                  aria-label={
                    showSupabaseKey ? 'Masquer la clé Supabase' : 'Afficher la clé Supabase'
                  }
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-stone-500 hover:text-stone-900 dark:hover:text-stone-100 cursor-pointer"
                >
                  {showSupabaseKey ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => void handleTestSupabase()}
              disabled={testing}
              className="min-h-[44px] px-4 rounded-xl border border-stone-300 dark:border-white/15 text-sm font-medium text-stone-800 dark:text-stone-100 hover:bg-stone-100 dark:hover:bg-white/[0.06] disabled:opacity-60 transition-colors cursor-pointer"
            >
              {testing ? 'Test en cours...' : 'Tester la connexion Supabase'}
            </button>

            <button
              type="button"
              onClick={() => setSchemaOpen((v) => !v)}
              aria-expanded={schemaOpen}
              className="inline-flex items-center gap-1.5 min-h-[44px] px-2 text-xs font-medium text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100 cursor-pointer"
            >
              <span>Schéma SQL des tables</span>
              <ChevronDown
                className={`h-4 w-4 transition-transform ${schemaOpen ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>
          </div>

          {testResult && (
            <div
              role="status"
              className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-xs sm:text-sm ${
                testResult.ok
                  ? 'border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 text-amber-950 dark:text-amber-200'
                  : 'border-red-300 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 text-red-800 dark:text-red-200'
              }`}
            >
              {testResult.ok ? (
                <Check className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
              ) : (
                <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
              )}
              <span>{testResult.message}</span>
            </div>
          )}

          {schemaOpen && (
            <div className="space-y-2.5 pt-2 border-t border-stone-200/70 dark:border-white/[0.06]">
              <div className="flex items-center justify-between gap-4">
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  À exécuter dans Supabase SQL Editor pour créer products, sales et sale_items.
                </p>
                <button
                  type="button"
                  onClick={() => void handleCopySql()}
                  className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg border border-stone-200 dark:border-white/10 text-xs font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/[0.06] cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copiedSql ? (
                    <>
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Copié</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Copier le SQL</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="rounded-xl bg-stone-950 text-stone-200 p-4 text-[11px] font-mono overflow-x-auto leading-relaxed">
                <code>{SUPABASE_SCHEMA_SQL}</code>
              </pre>
            </div>
          )}
        </section>

        {/* SumUp Section */}
        <section
          aria-labelledby="sumup-section-heading"
          className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-6 space-y-5"
        >
          <div>
            <h2
              id="sumup-section-heading"
              className="text-base font-semibold text-stone-900 dark:text-stone-100"
            >
              Terminal SumUp
            </h2>
            <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
              Utilisé par le bouton « Synchroniser SumUp » dans Contrôle. Sur GitHub Pages,
              utilisez la Supabase Edge Function proxy pour éviter les blocages CORS et garder
              votre clé SumUp hors du navigateur. Toutes les transactions SumUp sont considérées
              comme des paiements CB.
            </p>
          </div>

          <div className="space-y-4">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="sumup-proxy-url"
                  className="block text-xs font-medium text-stone-600 dark:text-stone-300"
                >
                  URL du Proxy SumUp (recommandé)
                </label>
                {draft.supabaseUrl.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      const suggested = getDefaultSumUpProxyUrl(draft.supabaseUrl);
                      if (suggested) {
                        setDraft((d) => ({...d, sumupProxyUrl: suggested}));
                      }
                    }}
                    className="text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                  >
                    Utiliser l’Edge Function Supabase
                  </button>
                )}
              </div>
              <input
                id="sumup-proxy-url"
                type="url"
                value={draft.sumupProxyUrl}
                onChange={(e) => setDraft((d) => ({...d, sumupProxyUrl: e.target.value}))}
                placeholder="https://votre-projet.supabase.co/functions/v1/sumup-proxy"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] font-mono text-xs sm:text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
              />
              <p className="mt-1.5 text-[11px] text-stone-500 dark:text-stone-400">
                Avec le proxy, la clé SumUp se configure dans les secrets Supabase (
                <code className="font-mono">SUMUP_API_KEY</code>) — voir{' '}
                <code className="font-mono">supabase/functions/README.md</code>.
              </p>
            </div>

            <div>
              <label
                htmlFor="sumup-merchant-code"
                className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5"
              >
                SumUp Merchant Code (optionnel — active l’API v2.1)
              </label>
              <input
                id="sumup-merchant-code"
                type="text"
                value={draft.sumupMerchantCode}
                onChange={(e) => setDraft((d) => ({...d, sumupMerchantCode: e.target.value}))}
                placeholder="Ex. M1A2B3C4"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] font-mono text-xs sm:text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
              />
            </div>

            <div>
              <label
                htmlFor="sumup-api-key"
                className="block text-xs font-medium text-stone-600 dark:text-stone-300 mb-1.5"
              >
                SumUp API Key (mode direct uniquement — ignorée si un proxy est renseigné)
              </label>
              <div className="relative">
                <input
                  id="sumup-api-key"
                  type={showSumUpKey ? 'text' : 'password'}
                  value={draft.sumupApiKey}
                  onChange={(e) => setDraft((d) => ({...d, sumupApiKey: e.target.value}))}
                  placeholder="sup_sk_..."
                  className="w-full min-h-[44px] pl-3.5 pr-12 rounded-xl border border-stone-200 dark:border-white/10 bg-stone-50 dark:bg-[#0d0e11] font-mono text-xs sm:text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                />
                <button
                  type="button"
                  onClick={() => setShowSumUpKey((v) => !v)}
                  aria-label={showSumUpKey ? 'Masquer la clé SumUp' : 'Afficher la clé SumUp'}
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-stone-500 hover:text-stone-900 dark:hover:text-stone-100 cursor-pointer"
                >
                  {showSumUpKey ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>
          </div>
          {mode === 'supabase' && (
            <div className="pt-4 border-t border-stone-200 dark:border-white/10 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">Synchro auto SumUp (22h)</span>
                <button type="button" onClick={() => void handleToggleAutoSync()} className="px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer">{autoSyncEnabled ? 'Activée' : 'Désactivée'}</button>
              </div>
              <p className="text-xs text-stone-500">{lastSyncAt ? 'Dernière : ' + new Date(lastSyncAt).toLocaleString('fr-FR') : 'Désactivée par défaut'}</p>
              <button type="button" disabled={manualSyncing} onClick={() => void handleManualSync()} className="px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer">{manualSyncing ? 'Synchro...' : 'Synchroniser maintenant (manuel)'}</button>
              {syncMsg && <p className="text-xs text-amber-500">{syncMsg.text}</p>}
            </div>
          )}
        </section>

        {/* Save Action Bar */}
        <div className="flex flex-wrap items-center gap-4">
          <button
            type="submit"
            className="min-h-[46px] px-6 rounded-xl bg-amber-500 text-stone-950 text-sm font-semibold hover:bg-amber-400 transition-colors cursor-pointer"
          >
            Enregistrer les réglages
          </button>

          {savedNotice && (
            <span
              role="status"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-amber-700 dark:text-amber-400"
            >
              <Check className="h-4 w-4" aria-hidden="true" />
              Paramètres enregistrés localement.
            </span>
          )}
        </div>
      </form>

      {/* Appearance & App Installation */}
      <section
        aria-labelledby="appearance-heading"
        className="rounded-2xl border border-stone-200 dark:border-white/[0.08] bg-white dark:bg-[#14161b] p-6 space-y-5"
      >
        <h2
          id="appearance-heading"
          className="text-base font-semibold text-stone-900 dark:text-stone-100"
        >
          Apparence & Application
        </h2>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-stone-900 dark:text-stone-100">Thème</p>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Sombre sobre par défaut pour le confort en atelier ou sur marché.
            </p>
          </div>
          <div className="inline-flex p-1 rounded-xl bg-stone-200/70 dark:bg-white/[0.06] self-start sm:self-auto">
            <button
              type="button"
              onClick={() => onSetTheme('dark')}
              aria-pressed={theme === 'dark'}
              className={`min-h-[38px] px-3.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
                theme === 'dark'
                  ? 'bg-white text-stone-900 shadow-xs dark:bg-[#1e2128] dark:text-stone-50'
                  : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
              }`}
            >
              <Moon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Sombre</span>
            </button>
            <button
              type="button"
              onClick={() => onSetTheme('light')}
              aria-pressed={theme === 'light'}
              className={`min-h-[38px] px-3.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer ${
                theme === 'light'
                  ? 'bg-white text-stone-900 shadow-xs dark:bg-[#1e2128] dark:text-stone-50'
                  : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
              }`}
            >
              <Sun className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Clair</span>
            </button>
          </div>
        </div>

        <div className="pt-4 border-t border-stone-200/70 dark:border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
              Installation PWA
            </p>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Installez Argos sur votre écran d’accueil Android, iPhone/iPad ou PC.
            </p>
          </div>
          <div className="shrink-0">
            <PWAInstallButton compact />
          </div>
        </div>

        {mode === 'local' && (
          <div className="pt-4 border-t border-stone-200/70 dark:border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
                Données de démonstration locales
              </p>
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Restaure le catalogue de bougies et les ventes d’exemple enregistrés localement.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {confirmReset ? (
                <>
                  <button
                    type="button"
                    onClick={handleConfirmReset}
                    className="min-h-[40px] px-3.5 rounded-xl bg-amber-500 text-stone-950 text-xs font-semibold cursor-pointer"
                  >
                    Confirmer
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="min-h-[40px] px-3 rounded-xl border border-stone-200 dark:border-white/10 text-xs text-stone-600 dark:text-stone-300 cursor-pointer"
                  >
                    Annuler
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl border border-stone-300 dark:border-white/15 text-xs font-medium text-stone-700 dark:text-stone-200 hover:bg-stone-100 dark:hover:bg-white/[0.06] cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{resetDone ? 'Données restaurées' : 'Réinitialiser la démo'}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
