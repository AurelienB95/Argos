import {useCallback, useState} from 'react';
import type {ArgosSettings} from '../types';
import {loadSettings, saveSettings as persistSettings} from '../services/storage';

export function useSettings() {
  const [settings, setSettings] = useState<ArgosSettings>(() => loadSettings());

  const updateSettings = useCallback((next: ArgosSettings) => {
    const cleaned: ArgosSettings = {
      supabaseUrl: next.supabaseUrl.trim(),
      supabaseKey: next.supabaseKey.trim(),
      sumupProxyUrl: next.sumupProxyUrl.trim(),
      sumupApiKey: next.sumupApiKey.trim(),
      sumupMerchantCode: next.sumupMerchantCode.trim(),
    };
    persistSettings(cleaned);
    setSettings(cleaned);
  }, []);

  return {
    settings,
    updateSettings,
  };
}
