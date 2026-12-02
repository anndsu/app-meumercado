import { createClient } from '@supabase/supabase-js';

const STORAGE_KEY = 'meu_mercado_state_v1';
const CLOUD_CFG_KEY = 'meu_mercado_cloud_cfg_v1';

export const DEFAULT_DATA = {
  regras: {
    'Proteína': {
      nome: 'Proteínas (Carnes, Frango, Peixe)',
      emoji: '🥩',
      consumoDiario: 500,
      fatorCoccao: 0.75,
      dica: 'Média ideal: 200g a 250g prontos/pessoa no dia.'
    },
    'Carboidrato': {
      nome: 'Carboidratos (Arroz, Macarrão, Feijão)',
      emoji: '🍚',
      consumoDiario: 350,
      fatorCoccao: 2.50,
      dica: 'Arroz e feijão absorvem água e multiplicam o peso.'
    },
    'Mercearia': {
      nome: 'Mercearia & Café (Café, Azeite, Aveia)',
      emoji: '☕',
      consumoDiario: 30,
      fatorCoccao: 1.00,
      dica: 'Itens de uso contínuo sem perda de cocção.'
    }
  },
  estoque: [
    {
      id: 1,
      nome: 'Peito de Frango Sassami',
      categoria: 'Proteína',
      pesoBrutoInicial: 2000,
      pesoBrutoAtual: 1500,
      valorPago: 38.90
    },
    {
      id: 2,
      nome: 'Arroz Branco Tipo 1',
      categoria: 'Carboidrato',
      pesoBrutoInicial: 5000,
      pesoBrutoAtual: 3600,
      valorPago: 27.50
    },
    {
      id: 3,
      nome: 'Feijão Carioca Camil',
      categoria: 'Carboidrato',
      pesoBrutoInicial: 2000,
      pesoBrutoAtual: 1400,
      valorPago: 16.80
    },
    {
      id: 4,
      nome: 'Café Torrado e Moído',
      categoria: 'Mercearia',
      pesoBrutoInicial: 500,
      pesoBrutoAtual: 320,
      valorPago: 19.90
    },
    {
      id: 5,
      nome: 'Patinho Moído Fresco',
      categoria: 'Proteína',
      pesoBrutoInicial: 1500,
      pesoBrutoAtual: 1200,
      valorPago: 54.00
    }
  ],
  updatedAt: new Date(0).toISOString()
};

let supabaseClient = null;
let realtimeChannel = null;
let pushTimer = null;
let lastPushedAt = null;

export function getCloudConfig() {
  try {
    const raw = localStorage.getItem(CLOUD_CFG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed.url && parsed.anonKey && parsed.syncCode) {
        return parsed;
      }
    }
  } catch {
    // ignora erro de parse
  }

  const envUrl = import.meta.env.VITE_SUPABASE_URL || '';
  const envKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
  const envCode = import.meta.env.VITE_SYNC_CODE || 'minha-casa-01';

  if (envUrl && envKey && !envUrl.includes('SEU-PROJETO')) {
    return { url: envUrl.trim(), anonKey: envKey.trim(), syncCode: envCode.trim() };
  }

  return { url: '', anonKey: '', syncCode: envCode };
}

export function isCloudConfigured() {
  const cfg = getCloudConfig();
  return Boolean(cfg.url && cfg.anonKey && cfg.syncCode);
}

export function saveCloudConfig({ url, anonKey, syncCode }) {
  const clean = {
    url: url.trim().replace(/\/+$/, ''),
    anonKey: anonKey.trim(),
    syncCode: syncCode.trim() || 'minha-casa-01'
  };
  localStorage.setItem(CLOUD_CFG_KEY, JSON.stringify(clean));
  supabaseClient = null;
  disconnectRealtime();
  return clean;
}

export function clearCloudConfig() {
  localStorage.removeItem(CLOUD_CFG_KEY);
  supabaseClient = null;
  disconnectRealtime();
}

function getClient() {
  const cfg = getCloudConfig();
  if (!cfg.url || !cfg.anonKey) return null;
  if (!supabaseClient) {
    supabaseClient = createClient(cfg.url, cfg.anonKey);
  }
  return supabaseClient;
}

export function loadSavedData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_DATA);
    const parsed = JSON.parse(raw);
    return {
      regras: parsed.regras || structuredClone(DEFAULT_DATA.regras),
      estoque: Array.isArray(parsed.estoque) ? parsed.estoque : structuredClone(DEFAULT_DATA.estoque),
      updatedAt: parsed.updatedAt || new Date().toISOString()
    };
  } catch (err) {
    console.warn('Falha ao carregar dados locais, usando padrão:', err);
    return structuredClone(DEFAULT_DATA);
  }
}

export function saveLocalData({ regras, estoque, updatedAt }) {
  const payload = {
    regras,
    estoque,
    updatedAt: updatedAt || new Date().toISOString()
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch (err) {
    console.error('Erro ao salvar dados localmente:', err);
  }
  return payload;
}

export function saveData({ regras, estoque }, onStatusChange) {
  const payload = saveLocalData({ regras, estoque });

  if (!isCloudConfigured()) return payload;

  if (pushTimer) clearTimeout(pushTimer);
  if (onStatusChange) onStatusChange('syncing');

  pushTimer = setTimeout(async () => {
    const ok = await pushToCloud(payload);
    if (onStatusChange) onStatusChange(ok ? 'synced' : 'offline');
  }, 350);

  return payload;
}

export async function pushToCloud(payload) {
  const client = getClient();
  const cfg = getCloudConfig();
  if (!client || !cfg.syncCode) return false;

  try {
    lastPushedAt = payload.updatedAt;
    const { error } = await client.from('meu_mercado_sync').upsert(
      {
        sync_code: cfg.syncCode,
        regras: payload.regras,
        estoque: payload.estoque,
        updated_at: payload.updatedAt
      },
      { onConflict: 'sync_code' }
    );
    if (error) {
      console.error('Erro ao enviar para nuvem:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('Sem conexão com a nuvem:', err);
    return false;
  }
}

export async function pullFromCloud() {
  const client = getClient();
  const cfg = getCloudConfig();
  if (!client || !cfg.syncCode) return { status: 'local' };

  try {
    const { data, error } = await client
      .from('meu_mercado_sync')
      .select('regras, estoque, updated_at')
      .eq('sync_code', cfg.syncCode)
      .maybeSingle();

    if (error) {
      console.error('Erro ao buscar da nuvem:', error.message);
      return { status: 'error', message: error.message };
    }

    const local = loadSavedData();

    if (!data) {
      // Primeira vez usando este Código da Casa: sobe os dados locais
      const ok = await pushToCloud(local);
      return { status: ok ? 'synced' : 'error', data: local };
    }

    const remoteTime = new Date(data.updated_at || 0).getTime();
    const localTime = new Date(local.updatedAt || 0).getTime();

    if (remoteTime > localTime) {
      const merged = saveLocalData({
        regras: data.regras,
        estoque: data.estoque,
        updatedAt: data.updated_at
      });
      return { status: 'synced', data: merged, updated: true };
    }

    if (localTime > remoteTime) {
      await pushToCloud(local);
    }

    return { status: 'synced', data: local, updated: false };
  } catch (err) {
    console.warn('Offline ao buscar nuvem:', err);
    return { status: 'offline' };
  }
}

export function subscribeCloudChanges(onRemoteUpdate) {
  disconnectRealtime();
  const client = getClient();
  const cfg = getCloudConfig();
  if (!client || !cfg.syncCode) return;

  realtimeChannel = client
    .channel(`sync-${cfg.syncCode}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'meu_mercado_sync',
        filter: `sync_code=eq.${cfg.syncCode}`
      },
      (payload) => {
        const row = payload.new;
        if (!row || !row.regras || !row.estoque) return;
        if (lastPushedAt && row.updated_at === lastPushedAt) return;

        const saved = saveLocalData({
          regras: row.regras,
          estoque: row.estoque,
          updatedAt: row.updated_at
        });
        onRemoteUpdate(saved);
      }
    )
    .subscribe();
}

export function disconnectRealtime() {
  if (realtimeChannel && supabaseClient) {
    supabaseClient.removeChannel(realtimeChannel);
    realtimeChannel = null;
  }
}
