import './style.css';
import {
  loadSavedData,
  saveData,
  getCloudConfig,
  isCloudConfigured,
  saveCloudConfig,
  clearCloudConfig,
  pullFromCloud,
  subscribeCloudChanges
} from './storage.js';
import { APP_VERSION, checkForUpdates, isAndroidDevice } from './updater.js';
import {
  getGeminiApiKey,
  saveGeminiApiKey,
  fileToBase64,
  analyzeReceiptImage,
  fetchRegionalPrices
} from './ai-scanner.js';

const CATEGORIAS = ['Proteína', 'Carboidrato', 'Mercearia'];

const initial = loadSavedData();
if (typeof initial.regras._orcamentoMensal !== 'number') {
  initial.regras._orcamentoMensal = 600;
}

const appState = {
  activeTab: 'dashboard',
  filterCat: 'todos',
  regras: initial.regras,
  estoque: initial.estoque
};

let deferredInstallPrompt = null;

const formatBRL = (val) =>
  val.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function setSyncStatus(state) {
  const headerText = document.getElementById('sync-status-text');
  const headerDot = document.getElementById('sync-dot-header');
  const deskTitle = document.getElementById('sync-title-desk');
  const deskDesc = document.getElementById('sync-desc-desk');
  const deskDot = document.getElementById('sync-dot-desk');

  const states = {
    local: {
      badge: 'Save Local',
      title: 'Save Local',
      desc: 'Conecte seu Supabase gratuito para sincronizar PC e Celular em tempo real.',
      dotHeader: 'bg-amber-500',
      dotDesk: 'bg-amber-400'
    },
    syncing: {
      badge: 'Sincronizando...',
      title: 'Sincronizando...',
      desc: 'Enviando alterações para a nuvem...',
      dotHeader: 'bg-sky-500',
      dotDesk: 'bg-sky-400'
    },
    synced: {
      badge: 'PC & Celular OK',
      title: 'Nuvem Sincronizada',
      desc: `Conectado ao código "${getCloudConfig().syncCode}". Alterações aparecem na hora.`,
      dotHeader: 'bg-emerald-600',
      dotDesk: 'bg-emerald-400'
    },
    offline: {
      badge: 'Modo Offline',
      title: 'Sem Internet (Local)',
      desc: 'Salvo neste dispositivo. Sincroniza assim que a conexão voltar.',
      dotHeader: 'bg-orange-500',
      dotDesk: 'bg-orange-400'
    }
  };

  const s = states[state] || states.local;
  headerText.textContent = s.badge;
  headerDot.className = `w-2 h-2 rounded-full ${s.dotHeader} sync-dot`;
  deskTitle.textContent = s.title;
  deskDesc.textContent = s.desc;
  deskDot.className = `w-2.5 h-2.5 rounded-full ${s.dotDesk} sync-dot`;
}

function persistState() {
  saveData({ regras: appState.regras, estoque: appState.estoque }, setSyncStatus);
}

async function connectAndSyncCloud(showFeedback = false) {
  if (!isCloudConfigured()) {
    setSyncStatus('local');
    return;
  }

  setSyncStatus('syncing');
  const res = await pullFromCloud();

  if (res.status === 'synced') {
    if (res.updated && res.data) {
      appState.regras = res.data.regras;
      appState.estoque = res.data.estoque;
      renderAll();
    }
    setSyncStatus('synced');
    subscribeCloudChanges((remoteData) => {
      appState.regras = remoteData.regras;
      appState.estoque = remoteData.estoque;
      renderAll();
      setSyncStatus('synced');
      showToast('☁️ Atualizado em tempo real pelo outro dispositivo!');
    });
    if (showFeedback) showToast('☁️ Sincronizado com a nuvem!');
  } else if (res.status === 'offline') {
    setSyncStatus('offline');
    if (showFeedback) showToast('📡 Sem internet — dados salvos localmente.');
  } else {
    setSyncStatus('offline');
    if (showFeedback) showToast(`⚠️ Erro na nuvem: ${res.message || 'verifique URL/Key'}`);
  }
}

function openSyncModal() {
  const cfg = getCloudConfig();
  document.getElementById('sync-input-url').value = cfg.url || '';
  document.getElementById('sync-input-key').value = cfg.anonKey || '';
  document.getElementById('sync-input-code').value = cfg.syncCode || 'minha-casa-01';
  document.getElementById('modal-sync').classList.remove('hidden');
}

function closeSyncModal() {
  document.getElementById('modal-sync').classList.add('hidden');
}

let currentUpdateInfo = null;
let isUpdatingNow = false;

function openUpdateModal(info) {
  currentUpdateInfo = info;
  isUpdatingNow = false;
  document.getElementById('update-modal-title').textContent = `Nova versão v${info.latestVersion}`;
  document.getElementById('update-modal-desc').textContent = `Você está na v${info.currentVersion}. Clique abaixo para atualizar para a v${info.latestVersion} (${info.platformLabel}).`;
  document.getElementById('update-progress-wrap').classList.add('hidden');
  document.getElementById('update-progress-bar').style.width = '0%';
  document.getElementById('update-progress-pct').textContent = '0%';
  document.getElementById('update-progress-label').textContent = 'Baixando atualização...';
  const btn = document.getElementById('btn-download-update');
  btn.disabled = false;
  btn.textContent = 'Atualizar Agora';
  document.getElementById('btn-close-update').classList.remove('hidden');
  document.getElementById('modal-update').classList.remove('hidden');
}

function closeUpdateModal() {
  if (isUpdatingNow) return;
  document.getElementById('modal-update').classList.add('hidden');
}

async function startInAppUpdate() {
  if (!currentUpdateInfo || isUpdatingNow) return;
  isUpdatingNow = true;

  const btn = document.getElementById('btn-download-update');
  const closeBtn = document.getElementById('btn-close-update');
  const progWrap = document.getElementById('update-progress-wrap');
  const progBar = document.getElementById('update-progress-bar');
  const progPct = document.getElementById('update-progress-pct');
  const progLabel = document.getElementById('update-progress-label');

  btn.disabled = true;
  btn.textContent = 'Atualizando...';
  closeBtn.classList.add('hidden');
  progWrap.classList.remove('hidden');

  // Windows (.exe) — download nativo com progresso + substituição e reinício automático
  if (window.electronUpdater) {
    const offProgress = window.electronUpdater.onProgress(({ percent }) => {
      progBar.style.width = `${percent}%`;
      progPct.textContent = `${percent}%`;
      if (percent >= 100) {
        progLabel.textContent = 'Instalando e reiniciando...';
      }
    });

    const result = await window.electronUpdater.downloadAndInstall(currentUpdateInfo.downloadUrl);
    offProgress();

    if (!result.ok) {
      isUpdatingNow = false;
      btn.disabled = false;
      btn.textContent = 'Tentar Novamente';
      closeBtn.classList.remove('hidden');
      progLabel.textContent = `Erro: ${result.error || 'falha no download'}`;
      showToast('⚠️ Erro ao baixar atualização.');
    }
    return;
  }

  // Android (.apk) ou Web — inicia download direto do arquivo sem abrir o site
  progLabel.textContent = 'Iniciando download do APK...';
  progBar.style.width = '100%';
  progPct.textContent = 'OK';
  window.location.href = currentUpdateInfo.downloadUrl;
  setTimeout(() => {
    isUpdatingNow = false;
    btn.disabled = false;
    btn.textContent = 'Baixar Novamente';
    closeBtn.classList.remove('hidden');
    progLabel.textContent = 'Download iniciado! Toque na notificação para instalar.';
  }, 1800);
}

async function handleCheckUpdates(manual = false) {
  if (manual) showToast('🔎 Verificando atualizações...');
  const info = await checkForUpdates();

  if (info.status === 'available') {
    openUpdateModal(info);
  } else if (manual && info.status === 'latest') {
    showToast(`✅ Você já está na versão mais recente (v${APP_VERSION})!`);
  } else if (manual) {
    showToast('📡 Não foi possível verificar atualizações agora.');
  }
}

// =========================================================
// NAVEGAÇÃO ENTRE ABAS
// =========================================================
function switchTab(tabName) {
  appState.activeTab = tabName;
  const views = ['dashboard', 'despensa', 'regras', 'gondola'];
  const titles = {
    dashboard: ['Visão Geral', 'Resumo nutricional e financeiro da casa'],
    despensa: ['Minha Despensa', 'Estoque vivo com rendimento líquido e previsão de fim'],
    regras: ['Regras & Nutrição', 'Configure o consumo da casa e fatores de cocção'],
    gondola: ['Modo Gôndola', 'Compare preço real por quilo pronto direto no mercado']
  };

  views.forEach((v) => {
    const el = document.getElementById(`view-${v}`);
    if (v === tabName) {
      el.classList.remove('hidden');
      el.classList.remove('tab-fade');
      void el.offsetWidth;
      el.classList.add('tab-fade');
    } else {
      el.classList.add('hidden');
    }
  });

  document.getElementById('page-title').textContent = titles[tabName][0];
  document.getElementById('page-subtitle').textContent = titles[tabName][1];

  document.querySelectorAll('.nav-btn-desktop').forEach((btn) => {
    if (btn.dataset.tab === tabName) {
      btn.className = 'nav-btn-desktop w-full btn-spring flex items-center gap-3 px-4 py-3.5 rounded-2xl text-sm font-bold bg-tomate text-creme shadow-btn';
    } else {
      btn.className = 'nav-btn-desktop w-full btn-spring flex items-center gap-3 px-4 py-3.5 rounded-2xl text-sm font-bold text-pessego hover:bg-creme/10 hover:text-creme';
    }
  });

  document.querySelectorAll('.nav-btn-mobile').forEach((btn) => {
    if (btn.dataset.tab === tabName) {
      btn.className = 'nav-btn-mobile btn-spring flex flex-col items-center gap-1 px-3 py-1.5 rounded-xl bg-tomate text-creme';
    } else {
      btn.className = 'nav-btn-mobile btn-spring flex flex-col items-center gap-1 px-3 py-1.5 rounded-xl text-pessego';
    }
  });

  document.getElementById('content-scroll').scrollTop = 0;
}

// =========================================================
// MOTOR DE CÁLCULOS NUTRICIONAIS & FINANCEIROS
// =========================================================
function calculateMetrics() {
  let totalGastoMes = 0;
  let custoDiarioTotal = 0;
  const catStats = {
    'Proteína': { pesoLiquidoTotal: 0, custoDia: 0, gasto: 0 },
    'Carboidrato': { pesoLiquidoTotal: 0, custoDia: 0, gasto: 0 },
    'Mercearia': { pesoLiquidoTotal: 0, custoDia: 0, gasto: 0 }
  };

  const itensCalculados = appState.estoque.map((item) => {
    const regra = appState.regras[item.categoria];
    const pesoLiquidoInicial = item.pesoBrutoInicial * regra.fatorCoccao;
    const pesoLiquidoAtual = item.pesoBrutoAtual * regra.fatorCoccao;
    const diasTotaisCompra = pesoLiquidoInicial / regra.consumoDiario;
    const diasRestantes = pesoLiquidoAtual / regra.consumoDiario;
    const custoPorDiaItem = item.valorPago / (diasTotaisCompra || 1);
    const percentualRestante = Math.max(
      0,
      Math.min(100, (item.pesoBrutoAtual / (item.pesoBrutoInicial || 1)) * 100)
    );

    totalGastoMes += item.valorPago;
    if (catStats[item.categoria]) {
      catStats[item.categoria].pesoLiquidoTotal += pesoLiquidoAtual;
      catStats[item.categoria].gasto += item.valorPago;
    }

    return {
      ...item,
      regra,
      pesoLiquidoAtual,
      diasRestantes,
      custoPorDiaItem,
      percentualRestante
    };
  });

  Object.keys(catStats).forEach((cat) => {
    const itensCat = itensCalculados.filter((i) => i.categoria === cat);
    if (itensCat.length > 0) {
      const mediaCustoDia =
        itensCat.reduce((acc, i) => acc + i.custoPorDiaItem, 0) / itensCat.length;
      catStats[cat].custoDia = mediaCustoDia;
      custoDiarioTotal += mediaCustoDia;
    }
  });

  const diasPorCat = Object.keys(catStats).map(
    (cat) => catStats[cat].pesoLiquidoTotal / appState.regras[cat].consumoDiario
  );
  const autonomiaMedia = Math.round(
    diasPorCat.reduce((a, b) => a + b, 0) / (diasPorCat.length || 1)
  );

  const itemCritico = [...itensCalculados].sort(
    (a, b) => a.diasRestantes - b.diasRestantes
  )[0];

  return {
    itensCalculados,
    totalGastoMes,
    custoDiarioTotal,
    autonomiaMedia,
    catStats,
    itemCritico
  };
}

// =========================================================
// RENDERIZAÇÃO DA INTERFACE
// =========================================================
function renderAll() {
  const data = calculateMetrics();
  const orcamento = Math.max(0, Number(appState.regras._orcamentoMensal ?? 600));
  const saldoRestante = orcamento - data.totalGastoMes;
  const pctUsado = orcamento > 0 ? Math.round((data.totalGastoMes / orcamento) * 100) : 0;
  const pctBar = Math.min(100, Math.max(0, pctUsado));
  const diasExtras =
    data.custoDiarioTotal > 0 && saldoRestante > 0
      ? Math.floor(saldoRestante / data.custoDiarioTotal)
      : 0;

  document.getElementById('badge-estoque-desk').textContent = data.itensCalculados.length;
  document.getElementById('kpi-custo-dia').textContent = formatBRL(data.custoDiarioTotal);
  document.getElementById('kpi-projecao-mes').innerHTML = `Projeção mensal: <strong class="text-creme">${formatBRL(data.custoDiarioTotal * 30)}</strong> (base consumo)`;
  document.getElementById('kpi-autonomia').textContent = `${data.autonomiaMedia} dias`;

  const saldoEl = document.getElementById('kpi-saldo-restante');
  saldoEl.textContent = formatBRL(saldoRestante);
  saldoEl.className =
    saldoRestante < 0
      ? 'text-3xl font-extrabold text-tomate tracking-tight'
      : 'text-3xl font-extrabold text-vinho tracking-tight';

  document.getElementById('kpi-total-gasto').textContent = `Gasto: ${formatBRL(data.totalGastoMes)} de ${formatBRL(orcamento)} (${pctUsado}%)`;

  const barEl = document.getElementById('kpi-teto-bar');
  barEl.style.width = `${pctBar}%`;
  barEl.className =
    pctUsado >= 100
      ? 'bg-tomate h-full rounded-full transition-all duration-500'
      : pctUsado >= 75
        ? 'bg-amber-500 h-full rounded-full transition-all duration-500'
        : 'bg-coral h-full rounded-full transition-all duration-500';

  const recEl = document.getElementById('kpi-budget-rec');
  if (orcamento <= 0) {
    recEl.textContent = '💡 Defina seu orçamento clicando em "✏️ Orçamento" para ver recomendações.';
  } else if (saldoRestante < 0) {
    recEl.textContent = `⚠️ Orçamento excedido em ${formatBRL(Math.abs(saldoRestante))}. Use o Modo Gôndola para buscar cortes mais econômicos.`;
  } else if (pctUsado >= 80) {
    recEl.textContent = `⚡ Atenção: restam ${formatBRL(saldoRestante)} (~${diasExtras} dias extras). Foque apenas em repor itens críticos.`;
  } else if (data.itemCritico && data.itemCritico.diasRestantes <= 4) {
    recEl.textContent = `💡 Saldo cobre ~${diasExtras} dias extras. Boa hora para repor ${data.itemCritico.nome}.`;
  } else {
    recEl.textContent = `✅ Ótimo ritmo! Seu saldo cobre mais ~${diasExtras} dias no padrão atual da casa.`;
  }

  if (data.itemCritico) {
    document.getElementById('alerta-titulo').textContent = `${data.itemCritico.nome} acaba em ${data.itemCritico.diasRestantes.toFixed(1).replace('.', ',')} dias!`;
    document.getElementById('alerta-desc').innerHTML = `Restam <strong>${Math.round(data.itemCritico.pesoLiquidoAtual)}g prontos</strong> (${data.itemCritico.pesoBrutoAtual}g cru × ${data.itemCritico.regra.fatorCoccao} cocção) para consumo de <strong>${data.itemCritico.regra.consumoDiario}g/dia</strong>.`;
  } else {
    document.getElementById('alerta-titulo').textContent = 'Despensa vazia!';
    document.getElementById('alerta-desc').textContent = 'Clique em "Lançar Compra" para começar a controlar seu estoque.';
  }

  const catBarsEl = document.getElementById('category-bars');
  catBarsEl.innerHTML = Object.keys(data.catStats)
    .map((cat) => {
      const info = data.catStats[cat];
      const regra = appState.regras[cat];
      const pct =
        data.custoDiarioTotal > 0
          ? Math.round((info.custoDia / data.custoDiarioTotal) * 100)
          : 0;
      return `
        <div>
          <div class="flex items-center justify-between text-xs font-bold mb-1.5">
            <span class="flex items-center gap-1.5 text-vinho">${regra.emoji} ${cat}</span>
            <span class="text-vinho">${formatBRL(info.custoDia)}/dia <span class="text-vinho/60">(${pct}%)</span></span>
          </div>
          <div class="w-full h-3 bg-pessego/60 rounded-full overflow-hidden">
            <div class="h-full bg-gradient-to-r from-coral to-tomate rounded-full transition-all duration-500" style="width: ${pct}%"></div>
          </div>
        </div>
      `;
    })
    .join('');

  document.getElementById('sim-prot').textContent = `${appState.regras['Proteína'].consumoDiario}g prontos`;
  document.getElementById('sim-carb').textContent = `${appState.regras['Carboidrato'].consumoDiario}g prontos`;
  document.getElementById('sim-outros').textContent = `${appState.regras['Mercearia'].consumoDiario}g / dia`;

  renderDespensa(data.itensCalculados);
  renderRegras();
}

function renderDespensa(itens) {
  const listEl = document.getElementById('despensa-list');
  const precisaComprar = itens.filter((i) => i.pesoBrutoAtual <= 0 || i.precisaComprar);

  // Atualiza contador e card de previsão da próxima compra / próximo mês
  const badgeComprar = document.getElementById('badge-comprar-count');
  if (badgeComprar) badgeComprar.textContent = precisaComprar.length;

  const summaryCard = document.getElementById('shopping-summary-card');
  if (precisaComprar.length > 0) {
    summaryCard.classList.remove('hidden');
    const totalEstimado = precisaComprar.reduce((acc, i) => acc + Number(i.valorPago || 0), 0);
    const pesoTotalKg = (
      precisaComprar.reduce((acc, i) => acc + Number(i.pesoBrutoInicial || 0), 0) / 1000
    )
      .toFixed(2)
      .replace('.', ',');
    const orcamento = Math.max(0, Number(appState.regras._orcamentoMensal ?? 600));
    const gastoAtual = itens.reduce((acc, i) => acc + Number(i.valorPago || 0), 0);
    const saldoRestante = orcamento - gastoAtual;

    document.getElementById('shopping-summary-title').textContent = `${precisaComprar.length} ${precisaComprar.length === 1 ? 'item acabou' : 'itens acabaram'} (${pesoTotalKg} kg)`;
    document.getElementById('shopping-summary-total').textContent = formatBRL(totalEstimado);

    const budgetText = document.getElementById('shopping-summary-budget');
    if (saldoRestante >= totalEstimado) {
      budgetText.textContent = `✅ Cabe no seu saldo atual! Ainda sobram ${formatBRL(saldoRestante - totalEstimado)} depois de repor.`;
    } else if (saldoRestante > 0) {
      budgetText.textContent = `📅 Faltam ${formatBRL(totalEstimado - saldoRestante)} no saldo deste mês — já reserve no orçamento do próximo mês.`;
    } else {
      budgetText.textContent = `📅 Reserve ${formatBRL(totalEstimado)} no orçamento do próximo mês para repor estes itens.`;
    }
  } else {
    summaryCard.classList.add('hidden');
  }

  let filtrados = itens;
  if (appState.filterCat === 'comprar') {
    filtrados = precisaComprar;
  } else if (appState.filterCat !== 'todos') {
    filtrados = itens.filter((i) => i.categoria === appState.filterCat);
  }

  if (filtrados.length === 0) {
    listEl.innerHTML = `
      <div class="col-span-full bg-white/75 border border-pessego rounded-3xl p-8 text-center">
        <p class="text-sm font-extrabold text-vinho">${appState.filterCat === 'comprar' ? 'Nenhum item na lista de compras!' : 'Nenhum item nesta categoria.'}</p>
        <p class="text-xs text-vinho/70 mt-1">${appState.filterCat === 'comprar' ? 'Quando algo acabar em casa, clique em "🔴 Acabou" no item.' : 'Use o botão "+ Lançar Compra" para adicionar.'}</p>
      </div>
    `;
    return;
  }

  listEl.innerHTML = filtrados
    .map((item) => {
      const acabou = item.pesoBrutoAtual <= 0 || item.precisaComprar;
      const isLow = item.diasRestantes <= 3;
      const barColor = acabou || isLow ? 'bg-tomate' : 'bg-coral';
      const badgeClass = acabou
        ? 'bg-tomate text-creme'
        : isLow
          ? 'bg-tomate text-creme'
          : 'bg-pessego text-vinho';
      const badgeText = acabou
        ? '🛒 Acabou'
        : `${item.diasRestantes.toFixed(1).replace('.', ',')} dias`;

      return `
        <div class="card-hover ${acabou ? 'bg-tomate/5 border-tomate/45' : 'bg-white/80 border-pessego'} border rounded-3xl p-5 shadow-warm flex flex-col justify-between">
          <div>
            <div class="flex items-start justify-between gap-2 mb-3">
              <div class="flex items-center gap-2.5">
                <span class="w-10 h-10 rounded-2xl bg-pessego/70 flex items-center justify-center text-lg">${item.regra.emoji}</span>
                <div>
                  <h4 class="text-sm sm:text-base font-extrabold text-vinho leading-tight">${item.nome}</h4>
                  <span class="text-[11px] font-bold text-vinho/65">${item.categoria} • Último preço ${formatBRL(item.valorPago)}</span>
                </div>
              </div>
              <span class="text-xs font-extrabold px-2.5 py-1 rounded-xl shrink-0 ${badgeClass}">
                ${badgeText}
              </span>
            </div>

            <div class="mb-3">
              <div class="flex justify-between text-[11px] font-bold text-vinho/80 mb-1">
                <span>${acabou ? `Precisa comprar ${item.pesoBrutoInicial}g` : `Restam ${item.pesoBrutoAtual}g cru (${Math.round(item.pesoLiquidoAtual)}g prontos)`}</span>
                <span>${Math.round(item.percentualRestante)}%</span>
              </div>
              <div class="w-full h-2.5 bg-pessego/60 rounded-full overflow-hidden">
                <div class="h-full ${barColor} rounded-full transition-all duration-500" style="width: ${item.percentualRestante}%"></div>
              </div>
            </div>
          </div>

          <div class="pt-3 border-t border-pessego/70 flex items-center justify-between gap-2 text-xs flex-wrap">
            <span class="font-bold text-vinho/75">Custo: <strong class="text-vinho">${formatBRL(item.custoPorDiaItem)}/dia</strong></span>
            <div class="flex items-center gap-1.5">
              ${
                acabou
                  ? `<button data-repor="${item.id}" class="btn-repor btn-spring px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold transition-colors">✅ Comprei</button>`
                  : `<button data-acabou="${item.id}" class="btn-acabou btn-spring px-3 py-1.5 rounded-xl bg-tomate/15 hover:bg-tomate hover:text-creme text-tomate font-extrabold transition-colors">🔴 Acabou</button>`
              }
              <button data-edit="${item.id}" title="Editar item" class="btn-edit-item btn-spring px-2.5 py-1.5 rounded-xl bg-pessego/80 hover:bg-coral hover:text-creme text-vinho font-extrabold transition-colors">
                ✏️
              </button>
              <button data-remove="${item.id}" title="Remover item" class="btn-remove btn-spring px-2.5 py-1.5 rounded-xl bg-creme hover:bg-tomate hover:text-creme text-vinho/70 font-extrabold transition-colors">
                ✕
              </button>
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('.btn-acabou').forEach((btn) => {
    btn.addEventListener('click', () => marcarAcabou(Number(btn.dataset.acabou)));
  });

  listEl.querySelectorAll('.btn-repor').forEach((btn) => {
    btn.addEventListener('click', () => reporItem(Number(btn.dataset.repor)));
  });

  listEl.querySelectorAll('.btn-edit-item').forEach((btn) => {
    btn.addEventListener('click', () => openEditItemModal(Number(btn.dataset.edit)));
  });

  listEl.querySelectorAll('.btn-remove').forEach((btn) => {
    btn.addEventListener('click', () => removeItem(Number(btn.dataset.remove)));
  });
}

function renderRegras() {
  const container = document.getElementById('rules-container');
  let totalDia = 0;

  container.innerHTML = CATEGORIAS
    .map((cat) => {
      const r = appState.regras[cat];
      totalDia += r.consumoDiario;
      const semanal = ((r.consumoDiario * 7) / 1000).toFixed(2).replace('.', ',');
      const mensal = ((r.consumoDiario * 30) / 1000).toFixed(1).replace('.', ',');

      return `
        <div class="bg-white/80 border border-pessego rounded-3xl p-5 shadow-warm space-y-4">
          <div class="flex items-center gap-2.5">
            <span class="text-2xl">${r.emoji}</span>
            <div>
              <h4 class="text-sm sm:text-base font-extrabold text-vinho">${r.nome}</h4>
              <p class="text-[11px] text-vinho/70 font-medium">${r.dica}</p>
            </div>
          </div>

          <div>
            <div class="flex justify-between text-xs font-extrabold mb-1.5">
              <span class="text-vinho/80">Meta da Casa / Dia:</span>
              <span class="text-tomate text-sm">${r.consumoDiario}g prontos</span>
            </div>
            <input type="range" min="20" max="1200" step="10" value="${r.consumoDiario}" data-rule-cat="${cat}" data-rule-field="consumoDiario" class="rule-input">
            <div class="flex justify-between text-[11px] font-bold text-vinho/65 mt-1">
              <span>Semana: ${semanal} kg</span>
              <span>Mês: ${mensal} kg</span>
            </div>
          </div>

          <div class="pt-3 border-t border-pessego/70 flex items-center justify-between gap-2">
            <span class="text-xs font-bold text-vinho/80">Fator de Cocção:</span>
            <select data-rule-cat="${cat}" data-rule-field="fatorCoccao" class="rule-select px-3 py-1.5 rounded-xl bg-creme border border-pessego text-xs font-extrabold text-vinho focus:outline-none">
              <option value="0.70" ${r.fatorCoccao == 0.70 ? 'selected' : ''}>0.70x (Perde 30% - Carnes)</option>
              <option value="0.75" ${r.fatorCoccao == 0.75 ? 'selected' : ''}>0.75x (Perde 25% - Frango)</option>
              <option value="1.00" ${r.fatorCoccao == 1.00 ? 'selected' : ''}>1.00x (Neutro - Mercearia)</option>
              <option value="2.20" ${r.fatorCoccao == 2.20 ? 'selected' : ''}>2.20x (Rende 2,2x - Feijão)</option>
              <option value="2.50" ${r.fatorCoccao == 2.50 ? 'selected' : ''}>2.50x (Rende 2,5x - Arroz)</option>
            </select>
          </div>
        </div>
      `;
    })
    .join('');

  container.querySelectorAll('.rule-input').forEach((el) => {
    el.addEventListener('input', (e) => {
      updateRegra(e.target.dataset.ruleCat, e.target.dataset.ruleField, e.target.value);
    });
  });

  container.querySelectorAll('.rule-select').forEach((el) => {
    el.addEventListener('change', (e) => {
      updateRegra(e.target.dataset.ruleCat, e.target.dataset.ruleField, e.target.value);
    });
  });

  document.getElementById('rule-sum-day').textContent = `${totalDia}g / dia`;
  document.getElementById('rule-sum-week').textContent = `${((totalDia * 7) / 1000).toFixed(2).replace('.', ',')} kg / sem`;
  document.getElementById('rule-sum-month').textContent = `${((totalDia * 30) / 1000).toFixed(1).replace('.', ',')} kg / mês`;
}

// =========================================================
// AÇÕES INTERATIVAS
// =========================================================
function updateRegra(cat, field, val) {
  appState.regras[cat][field] = parseFloat(val);
  persistState();
  renderAll();
}

function applyPreset(type) {
  if (type === 'casal_fit') {
    appState.regras['Proteína'].consumoDiario = 650;
    appState.regras['Carboidrato'].consumoDiario = 300;
    appState.regras['Mercearia'].consumoDiario = 35;
    showToast('💪 Preset "Casal Foco Proteína" aplicado!');
  } else if (type === 'economico') {
    appState.regras['Proteína'].consumoDiario = 400;
    appState.regras['Carboidrato'].consumoDiario = 450;
    appState.regras['Mercearia'].consumoDiario = 25;
    showToast('⚖️ Preset "Equilibrado" aplicado!');
  } else {
    appState.regras['Proteína'].consumoDiario = 250;
    appState.regras['Carboidrato'].consumoDiario = 200;
    appState.regras['Mercearia'].consumoDiario = 20;
    showToast('🧑 Preset "1 Pessoa" aplicado!');
  }
  persistState();
  renderAll();
}

function filterDespensa(cat) {
  appState.filterCat = cat;
  document.querySelectorAll('.filter-chip').forEach((btn) => {
    if (btn.dataset.filter === cat) {
      btn.className = 'filter-chip btn-spring px-3.5 py-2 rounded-xl text-xs font-extrabold bg-vinho text-creme';
    } else {
      btn.className = 'filter-chip btn-spring px-3.5 py-2 rounded-xl text-xs font-bold bg-pessego/70 text-vinho hover:bg-pessego';
    }
  });
  renderAll();
}

function simularUmDia() {
  appState.estoque.forEach((item) => {
    const regra = appState.regras[item.categoria];
    const brutoConsumido = regra.consumoDiario / regra.fatorCoccao;
    const qtdItensCat = appState.estoque.filter((i) => i.categoria === item.categoria).length;
    item.pesoBrutoAtual = Math.max(0, Math.round(item.pesoBrutoAtual - brutoConsumido / qtdItensCat));
  });
  persistState();
  renderAll();
  showToast('🍽️ +1 dia abatido e salvo!');
}

function marcarAcabou(id) {
  const item = appState.estoque.find((i) => i.id === id);
  if (item) {
    item.pesoBrutoAtual = 0;
    item.precisaComprar = true;
    persistState();
    renderAll();
    showToast(`🛒 "${item.nome}" movido para Precisa Comprar!`);
  }
}

function reporItem(id) {
  const item = appState.estoque.find((i) => i.id === id);
  if (item) {
    item.pesoBrutoAtual = item.pesoBrutoInicial;
    item.precisaComprar = false;
    persistState();
    renderAll();
    showToast(`✅ ${item.nome} reposto para 100%!`);
  }
}

function openEditItemModal(id) {
  const item = appState.estoque.find((i) => i.id === id);
  if (!item) return;
  document.getElementById('edit-item-id').value = item.id;
  document.getElementById('edit-item-nome').value = item.nome;
  document.getElementById('edit-item-cat').value = item.categoria;
  document.getElementById('edit-item-inicial').value = item.pesoBrutoInicial;
  document.getElementById('edit-item-atual').value = item.pesoBrutoAtual;
  document.getElementById('edit-item-preco').value = item.valorPago;
  document.getElementById('modal-edit-item').classList.remove('hidden');
}

function closeEditItemModal() {
  document.getElementById('modal-edit-item').classList.add('hidden');
}

function handleEditItemSubmit(e) {
  e.preventDefault();
  const id = Number(document.getElementById('edit-item-id').value);
  const item = appState.estoque.find((i) => i.id === id);
  if (!item) return;

  item.nome = document.getElementById('edit-item-nome').value.trim() || item.nome;
  item.categoria = document.getElementById('edit-item-cat').value;
  item.pesoBrutoInicial = Math.max(1, parseFloat(document.getElementById('edit-item-inicial').value) || item.pesoBrutoInicial);
  item.pesoBrutoAtual = Math.max(0, parseFloat(document.getElementById('edit-item-atual').value) || 0);
  item.valorPago = Math.max(0, parseFloat(document.getElementById('edit-item-preco').value) || 0);
  item.precisaComprar = item.pesoBrutoAtual <= 0;

  persistState();
  closeEditItemModal();
  renderAll();
  showToast(`✏️ "${item.nome}" atualizado e sincronizado!`);
}

function copyShoppingListToClipboard() {
  const itens = appState.estoque.filter((i) => i.pesoBrutoAtual <= 0 || i.precisaComprar);
  if (!itens.length) return;
  const total = itens.reduce((acc, i) => acc + Number(i.valorPago || 0), 0);
  const texto =
    `🛒 *Lista de Compras — Meu Mercado*\n` +
    itens.map((i) => `• ${i.nome} (${i.pesoBrutoInicial}g) — ~${formatBRL(i.valorPago)}`).join('\n') +
    `\n\n💰 *Total estimado:* ${formatBRL(total)}`;

  navigator.clipboard
    ?.writeText(texto)
    .then(() => showToast('📋 Lista copiada! Cole no WhatsApp.'))
    .catch(() => showToast('⚠️ Não foi possível copiar automaticamente.'));
}

async function handleFetchRegionPrices() {
  if (!appState.estoque.length) {
    showToast('Adicione itens na despensa primeiro para consultar os preços.');
    return;
  }

  const city = document.getElementById('input-region-city').value.trim() || 'Osasco - SP';
  const btn = document.getElementById('btn-fetch-region-prices');
  btn.disabled = true;
  btn.textContent = '⏳ Buscando...';

  try {
    const result = await fetchRegionalPrices({ items: appState.estoque, city });
    const tbody = document.getElementById('region-prices-tbody');
    tbody.innerHTML = result.itens
      .map((row) => {
        const pago = Number(row.vocePagou || 0);
        const media = Number(row.mediaRegiao || 0);
        const diff = media > 0 ? ((pago - media) / media) * 100 : 0;
        let badge = '<span class="px-2 py-0.5 rounded-full bg-pessego text-vinho font-extrabold text-[10px]">Na média</span>';
        if (diff <= -8) {
          badge = '<span class="px-2 py-0.5 rounded-full bg-emerald-600 text-white font-extrabold text-[10px]">🔥 Ótimo preço</span>';
        } else if (diff >= 10) {
          badge = '<span class="px-2 py-0.5 rounded-full bg-tomate text-creme font-extrabold text-[10px]">⚠️ Acima</span>';
        }

        return `
          <tr>
            <td class="py-2.5 pr-3">
              <strong class="text-vinho block">${row.nome}</strong>
              <span class="text-[10px] text-vinho/65">${row.pesoG || ''}g ${row.ondeMaisBarato ? '• ' + row.ondeMaisBarato : ''}</span>
            </td>
            <td class="py-2.5 px-2 font-bold text-vinho">${formatBRL(pago)}</td>
            <td class="py-2.5 px-2 font-extrabold text-vinho">${formatBRL(media)}</td>
            <td class="py-2.5 pl-2 text-right">${badge}</td>
          </tr>
        `;
      })
      .join('');

    document.getElementById('region-prices-empty').classList.add('hidden');
    document.getElementById('region-prices-table-wrap').classList.remove('hidden');
    document.getElementById('region-prices-meta').textContent = `Referência: ${result.city} • Atualizado em ${result.atualizadoEm}`;
    showToast(`📍 Preços de ${result.city} atualizados!`);
  } catch (err) {
    showToast(`⚠️ ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = '🔎 Atualizar';
  }
}

function removeItem(id) {
  const item = appState.estoque.find((i) => i.id === id);
  if (!item) return;
  appState.estoque = appState.estoque.filter((i) => i.id !== id);
  persistState();
  renderAll();
  showToast(`🗑️ ${item.nome} removido da despensa.`);
}

// =========================================================
// MODAL DE NOVA COMPRA
// =========================================================
function openAddModal() {
  document.getElementById('modal-add').classList.remove('hidden');
  updateModalPreview();
  document.getElementById('input-nome').focus();
}

function closeAddModal() {
  document.getElementById('modal-add').classList.add('hidden');
}

function updateModalPreview() {
  const cat = document.getElementById('input-cat').value;
  const qtd = Math.max(1, parseInt(document.getElementById('input-qtd').value, 10) || 1);
  const pesoUnit = parseFloat(document.getElementById('input-peso').value) || 0;
  const pesoTotal = pesoUnit * qtd;
  const preco = parseFloat(document.getElementById('input-preco').value) || 0;
  const regra = appState.regras[cat];

  const liquido = pesoTotal * regra.fatorCoccao;
  const dias = liquido / regra.consumoDiario;
  const custoDia = dias > 0 ? preco / dias : 0;

  document.getElementById('prev-bruto').textContent =
    qtd > 1 ? `${qtd}× ${pesoUnit}g = ${Math.round(pesoTotal)}g` : `${Math.round(pesoTotal)}g`;
  document.getElementById('prev-liquido').textContent = `${Math.round(liquido)}g prontos`;
  document.getElementById('prev-dias').textContent = `+${dias.toFixed(1).replace('.', ',')} dias`;
  document.getElementById('prev-custo-dia').textContent = `${formatBRL(custoDia)} / dia`;
}

function handleAddItem(e) {
  e.preventDefault();
  const nomeBase = document.getElementById('input-nome').value.trim();
  const categoria = document.getElementById('input-cat').value;
  const qtd = Math.max(1, parseInt(document.getElementById('input-qtd').value, 10) || 1);
  const pesoUnit = parseFloat(document.getElementById('input-peso').value);
  const valorPago = parseFloat(document.getElementById('input-preco').value) || 0;

  if (!nomeBase || !pesoUnit || pesoUnit <= 0) return;

  const pesoTotal = Math.round(pesoUnit * qtd);
  const nome = qtd > 1 ? `${nomeBase} (${qtd}× ${pesoUnit}g)` : nomeBase;

  appState.estoque.unshift({
    id: Date.now(),
    nome,
    categoria,
    pesoBrutoInicial: pesoTotal,
    pesoBrutoAtual: pesoTotal,
    valorPago
  });

  persistState();
  document.getElementById('input-nome').value = '';
  document.getElementById('input-qtd').value = '1';
  closeAddModal();
  renderAll();
  switchTab('despensa');
  showToast(`✅ "${nome}" salvo na despensa!`);
}

// =========================================================
// LEITOR DE PRINT COM IA (GEMINI VISION)
// =========================================================
let aiSelectedImage = null;
let aiDetectedItems = [];

function openAiScanModal() {
  const key = getGeminiApiKey();
  document.getElementById('ai-input-key').value = key;
  document.getElementById('ai-key-box').classList.toggle('hidden', Boolean(key));
  document.getElementById('modal-ai-scan').classList.remove('hidden');
}

function closeAiScanModal() {
  document.getElementById('modal-ai-scan').classList.add('hidden');
}

async function handleAiImageFile(file) {
  if (!file || !file.type.startsWith('image/')) {
    showToast('⚠️ Selecione uma imagem válida (PNG/JPG).');
    return;
  }
  aiSelectedImage = await fileToBase64(file);
  const preview = document.getElementById('ai-preview-img');
  preview.src = aiSelectedImage.dataUrl;
  preview.classList.remove('hidden');
  document.getElementById('ai-drop-placeholder').classList.add('hidden');
  showToast('📸 Print carregado! Clique em "Analisar Print com IA".');
}

function renderAiDetectedItems() {
  const wrap = document.getElementById('ai-results-wrap');
  const list = document.getElementById('ai-results-list');
  const count = document.getElementById('ai-results-count');
  const footer = document.getElementById('ai-footer-actions');

  if (!aiDetectedItems.length) {
    wrap.classList.add('hidden');
    footer.classList.add('hidden');
    return;
  }

  wrap.classList.remove('hidden');
  footer.classList.remove('hidden');
  count.textContent = `${aiDetectedItems.length} ${aiDetectedItems.length === 1 ? 'item' : 'itens'}`;

  list.innerHTML = aiDetectedItems
    .map(
      (item, idx) => `
      <div class="bg-white/90 border border-pessego rounded-2xl p-3 space-y-2">
        <div class="flex items-center gap-2">
          <input type="checkbox" checked data-ai-idx="${idx}" class="ai-item-check w-4 h-4 accent-[#D6533C] shrink-0" />
          <input type="text" value="${item.nome.replace(/"/g, '&quot;')}" data-ai-idx="${idx}" data-ai-field="nome" class="ai-item-input flex-1 px-2.5 py-1.5 rounded-xl bg-creme border border-pessego text-xs font-extrabold text-vinho focus:outline-none focus:border-tomate" />
          <select data-ai-idx="${idx}" data-ai-field="categoria" class="ai-item-input px-2 py-1.5 rounded-xl bg-creme border border-pessego text-[11px] font-bold text-vinho focus:outline-none">
            <option value="Proteína" ${item.categoria === 'Proteína' ? 'selected' : ''}>🥩 Proteína</option>
            <option value="Carboidrato" ${item.categoria === 'Carboidrato' ? 'selected' : ''}>🍚 Carb</option>
            <option value="Mercearia" ${item.categoria === 'Mercearia' ? 'selected' : ''}>☕ Mercearia</option>
          </select>
        </div>
        <div class="grid grid-cols-3 gap-2 pl-6">
          <div>
            <label class="block text-[10px] font-bold text-vinho/70">Qtd</label>
            <input type="number" min="1" step="1" value="${item.quantidade}" data-ai-idx="${idx}" data-ai-field="quantidade" class="ai-item-input w-full px-2 py-1 rounded-lg bg-creme border border-pessego text-xs font-extrabold text-vinho" />
          </div>
          <div>
            <label class="block text-[10px] font-bold text-vinho/70">Peso un. (g)</label>
            <input type="number" min="1" step="any" value="${item.pesoUnitarioG}" data-ai-idx="${idx}" data-ai-field="pesoUnitarioG" class="ai-item-input w-full px-2 py-1 rounded-lg bg-creme border border-pessego text-xs font-extrabold text-vinho" />
          </div>
          <div>
            <label class="block text-[10px] font-bold text-vinho/70">Total (R$)</label>
            <input type="number" min="0" step="any" value="${item.valorTotal}" data-ai-idx="${idx}" data-ai-field="valorTotal" class="ai-item-input w-full px-2 py-1 rounded-lg bg-creme border border-pessego text-xs font-extrabold text-vinho" />
          </div>
        </div>
      </div>
    `
    )
    .join('');

  list.querySelectorAll('.ai-item-input').forEach((el) => {
    el.addEventListener('input', (e) => {
      const i = Number(e.target.dataset.aiIdx);
      const field = e.target.dataset.aiField;
      if (field === 'nome' || field === 'categoria') {
        aiDetectedItems[i][field] = e.target.value;
      } else {
        aiDetectedItems[i][field] = parseFloat(e.target.value) || 0;
      }
    });
  });

  updateAiImportButtonLabel();
  list.querySelectorAll('.ai-item-check').forEach((chk) => {
    chk.addEventListener('change', updateAiImportButtonLabel);
  });
}

function updateAiImportButtonLabel() {
  const checked = document.querySelectorAll('.ai-item-check:checked').length;
  const btn = document.getElementById('btn-import-ai-items');
  btn.textContent =
    checked > 0
      ? `Adicionar ${checked} ${checked === 1 ? 'item' : 'itens'} na Despensa`
      : 'Selecione pelo menos 1 item';
  btn.disabled = checked === 0;
}

async function runAiScan() {
  if (!aiSelectedImage) {
    showToast('📸 Escolha ou cole (Ctrl+V) um print primeiro!');
    return;
  }

  const keyInput = document.getElementById('ai-input-key').value.trim();
  if (keyInput) saveGeminiApiKey(keyInput);

  const btn = document.getElementById('btn-run-ai-scan');
  const btnText = document.getElementById('ai-btn-text');
  btn.disabled = true;
  btnText.textContent = '⏳ Analisando print com IA...';

  try {
    aiDetectedItems = await analyzeReceiptImage({
      base64: aiSelectedImage.base64,
      mimeType: aiSelectedImage.mimeType,
      apiKey: keyInput || getGeminiApiKey()
    });
    document.getElementById('ai-key-box').classList.add('hidden');
    renderAiDetectedItems();
    showToast(`✨ ${aiDetectedItems.length} itens identificados! Revise e clique em Adicionar.`);
  } catch (err) {
    document.getElementById('ai-key-box').classList.remove('hidden');
    showToast(`⚠️ ${err.message}`);
  } finally {
    btn.disabled = false;
    btnText.textContent = '✨ Analisar Print com IA';
  }
}

function importAiItemsToDespensa() {
  const checks = document.querySelectorAll('.ai-item-check:checked');
  let added = 0;

  checks.forEach((chk) => {
    const item = aiDetectedItems[Number(chk.dataset.aiIdx)];
    if (!item || !item.nome) return;
    const qtd = Math.max(1, parseInt(item.quantidade, 10) || 1);
    const pesoUnit = Math.max(1, parseFloat(item.pesoUnitarioG) || 500);
    const pesoTotal = Math.round(pesoUnit * qtd);
    const nome = qtd > 1 ? `${item.nome} (${qtd}× ${pesoUnit}g)` : item.nome;

    appState.estoque.unshift({
      id: Date.now() + added,
      nome,
      categoria: item.categoria || 'Mercearia',
      pesoBrutoInicial: pesoTotal,
      pesoBrutoAtual: pesoTotal,
      valorPago: Math.max(0, parseFloat(item.valorTotal) || 0)
    });
    added++;
  });

  if (added === 0) return;

  persistState();
  aiDetectedItems = [];
  aiSelectedImage = null;
  document.getElementById('ai-preview-img').classList.add('hidden');
  document.getElementById('ai-drop-placeholder').classList.remove('hidden');
  document.getElementById('ai-results-wrap').classList.add('hidden');
  document.getElementById('ai-footer-actions').classList.add('hidden');
  document.getElementById('ai-file-input').value = '';

  closeAiScanModal();
  renderAll();
  switchTab('despensa');
  showToast(`✅ ${added} ${added === 1 ? 'item importado' : 'itens importados'} e sincronizados!`);
}

// =========================================================
// CALCULADORA DE GÔNDOLA
// =========================================================
function calcGondola() {
  const nomeA = document.getElementById('gond-a-nome').value || 'Opção A';
  const precoA = parseFloat(document.getElementById('gond-a-preco').value) || 0;
  const pesoA = parseFloat(document.getElementById('gond-a-peso').value) || 1;
  const fatorA = parseFloat(document.getElementById('gond-a-fator').value) || 1;

  const nomeB = document.getElementById('gond-b-nome').value || 'Opção B';
  const precoB = parseFloat(document.getElementById('gond-b-preco').value) || 0;
  const pesoB = parseFloat(document.getElementById('gond-b-peso').value) || 1;
  const fatorB = parseFloat(document.getElementById('gond-b-fator').value) || 1;

  const liqA = pesoA * fatorA;
  const liqB = pesoB * fatorB;

  const custoKgA = liqA > 0 ? precoA / (liqA / 1000) : 0;
  const custoKgB = liqB > 0 ? precoB / (liqB / 1000) : 0;

  document.getElementById('gond-a-liq').textContent = `${Math.round(liqA)}g prontos`;
  document.getElementById('gond-a-kg').textContent = `${formatBRL(custoKgA)}/kg`;

  document.getElementById('gond-b-liq').textContent = `${Math.round(liqB)}g prontos`;
  document.getElementById('gond-b-kg').textContent = `${formatBRL(custoKgB)}/kg`;

  const cardA = document.getElementById('card-op-a');
  const cardB = document.getElementById('card-op-b');
  const winA = document.getElementById('badge-win-a');
  const winB = document.getElementById('badge-win-b');

  if (custoKgA < custoKgB && custoKgA > 0) {
    cardA.classList.add('border-emerald-600');
    cardA.classList.remove('border-pessego');
    cardB.classList.remove('border-emerald-600');
    cardB.classList.add('border-pessego');
    winA.classList.remove('hidden');
    winB.classList.add('hidden');
    const econ = Math.round(((custoKgB - custoKgA) / custoKgB) * 100);
    document.getElementById('veredito-titulo').textContent = `${nomeA} compensa ${econ}% a mais!`;
    document.getElementById('veredito-desc').textContent = `O quilo pronto no prato sai por ${formatBRL(custoKgA)} contra ${formatBRL(custoKgB)} da outra opção.`;
  } else if (custoKgB < custoKgA && custoKgB > 0) {
    cardB.classList.add('border-emerald-600');
    cardB.classList.remove('border-pessego');
    cardA.classList.remove('border-emerald-600');
    cardA.classList.add('border-pessego');
    winB.classList.remove('hidden');
    winA.classList.add('hidden');
    const econ = Math.round(((custoKgA - custoKgB) / custoKgA) * 100);
    document.getElementById('veredito-titulo').textContent = `${nomeB} compensa ${econ}% a mais!`;
    document.getElementById('veredito-desc').textContent = `O quilo pronto no prato sai por ${formatBRL(custoKgB)} contra ${formatBRL(custoKgA)} da outra opção.`;
  }
}

// =========================================================
// TOAST & PWA INSTALL
// =========================================================
function showToast(msg) {
  const box = document.getElementById('toast-box');
  const toast = document.createElement('div');
  toast.className = 'bg-vinho text-creme border border-coral/40 text-xs font-extrabold px-4 py-3 rounded-2xl shadow-warm-lg tab-fade';
  toast.textContent = msg;
  box.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(8px)';
    toast.style.transition = 'all 0.25s ease';
    setTimeout(() => toast.remove(), 250);
  }, 2600);
}

async function promptInstallPWA() {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  const { outcome } = await deferredInstallPrompt.userChoice;
  if (outcome === 'accepted') {
    showToast('🎉 Meu Mercado instalado com sucesso!');
  }
  deferredInstallPrompt = null;
  document.getElementById('btn-install-desktop').classList.add('hidden');
  document.getElementById('btn-install-mobile').classList.add('hidden');
}

// =========================================================
// INICIALIZAÇÃO & EVENT LISTENERS
// =========================================================
function init() {
  if (isAndroidDevice()) {
    document.body.classList.add('is-android');
  }

  // Navegação
  document.querySelectorAll('.nav-btn-desktop, .nav-btn-mobile').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Editar orçamento inline
  document.getElementById('btn-edit-budget').addEventListener('click', () => {
    const form = document.getElementById('form-edit-budget');
    const input = document.getElementById('input-budget-val');
    form.classList.toggle('hidden');
    if (!form.classList.contains('hidden')) {
      input.value = Number(appState.regras._orcamentoMensal ?? 600);
      input.focus();
      input.select();
    }
  });

  document.getElementById('form-edit-budget').addEventListener('submit', (e) => {
    e.preventDefault();
    const val = parseFloat(document.getElementById('input-budget-val').value);
    if (isNaN(val) || val < 0) return;
    appState.regras._orcamentoMensal = Number(val.toFixed(2));
    document.getElementById('form-edit-budget').classList.add('hidden');
    persistState();
    renderAll();
    showToast(`💰 Orçamento atualizado para ${formatBRL(appState.regras._orcamentoMensal)}!`);
  });

  // Editar item da despensa, copiar lista e preços regionais
  document.getElementById('btn-close-edit-item').addEventListener('click', closeEditItemModal);
  document.getElementById('modal-edit-item').addEventListener('click', (e) => {
    if (e.target.id === 'modal-edit-item') closeEditItemModal();
  });
  document.getElementById('form-edit-item').addEventListener('submit', handleEditItemSubmit);
  document.getElementById('btn-copy-shopping').addEventListener('click', copyShoppingListToClipboard);
  document.getElementById('btn-fetch-region-prices').addEventListener('click', handleFetchRegionPrices);

  // Botões principais
  document.getElementById('btn-open-add').addEventListener('click', openAddModal);
  document.getElementById('btn-close-add').addEventListener('click', closeAddModal);
  document.getElementById('btn-open-ai-scan').addEventListener('click', openAiScanModal);
  document.getElementById('btn-close-ai-scan').addEventListener('click', closeAiScanModal);
  document.getElementById('modal-ai-scan').addEventListener('click', (e) => {
    if (e.target.id === 'modal-ai-scan') closeAiScanModal();
  });
  document.getElementById('ai-file-input').addEventListener('change', (e) => {
    if (e.target.files && e.target.files[0]) handleAiImageFile(e.target.files[0]);
  });
  document.getElementById('btn-run-ai-scan').addEventListener('click', runAiScan);
  document.getElementById('btn-import-ai-items').addEventListener('click', importAiItemsToDespensa);

  // Suporte a Ctrl+V para colar print direto no modal de IA
  window.addEventListener('paste', (e) => {
    if (document.getElementById('modal-ai-scan').classList.contains('hidden')) return;
    const items = e.clipboardData?.items || [];
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) handleAiImageFile(file);
        break;
      }
    }
  });
  document.getElementById('btn-go-despensa').addEventListener('click', () => switchTab('despensa'));
  document.getElementById('btn-simular-dia').addEventListener('click', simularUmDia);

  // Sync check & modal
  document.getElementById('btn-sync-desk').addEventListener('click', async () => {
    const icon = document.getElementById('sync-icon-desk');
    icon.classList.add('animate-spin');
    if (isCloudConfigured()) {
      await connectAndSyncCloud(true);
    } else {
      openSyncModal();
    }
    setTimeout(() => icon.classList.remove('animate-spin'), 500);
  });

  document.getElementById('btn-config-sync-desk').addEventListener('click', openSyncModal);
  document.getElementById('btn-open-sync').addEventListener('click', openSyncModal);
  document.getElementById('btn-close-sync').addEventListener('click', closeSyncModal);
  document.getElementById('modal-sync').addEventListener('click', (e) => {
    if (e.target.id === 'modal-sync') closeSyncModal();
  });

  document.getElementById('form-sync-config').addEventListener('submit', async (e) => {
    e.preventDefault();
    saveCloudConfig({
      url: document.getElementById('sync-input-url').value,
      anonKey: document.getElementById('sync-input-key').value,
      syncCode: document.getElementById('sync-input-code').value
    });
    closeSyncModal();
    await connectAndSyncCloud(true);
  });

  document.getElementById('btn-disconnect-sync').addEventListener('click', () => {
    clearCloudConfig();
    setSyncStatus('local');
    closeSyncModal();
    showToast('💾 Desconectado da nuvem (modo local).');
  });

  // Atualizações do app
  const verText = `v${APP_VERSION} • Buscar atualizações`;
  document.getElementById('app-version-label').textContent = verText;
  document.getElementById('app-version-label-modal').textContent = verText;
  document.getElementById('btn-check-update-desk').addEventListener('click', () => handleCheckUpdates(true));
  document.getElementById('btn-check-update-modal').addEventListener('click', () => {
    closeSyncModal();
    handleCheckUpdates(true);
  });
  document.getElementById('btn-download-update').addEventListener('click', startInAppUpdate);
  document.getElementById('btn-close-update').addEventListener('click', closeUpdateModal);
  document.getElementById('modal-update').addEventListener('click', (e) => {
    if (e.target.id === 'modal-update') closeUpdateModal();
  });

  window.addEventListener('online', () => {
    if (isCloudConfigured()) connectAndSyncCloud(false);
  });
  window.addEventListener('offline', () => {
    if (isCloudConfigured()) setSyncStatus('offline');
  });

  // Filtros despensa
  document.querySelectorAll('.filter-chip').forEach((btn) => {
    btn.addEventListener('click', () => filterDespensa(btn.dataset.filter));
  });

  // Presets de regras
  document.querySelectorAll('.btn-preset').forEach((btn) => {
    btn.addEventListener('click', () => applyPreset(btn.dataset.preset));
  });

  // Modal form
  document.getElementById('form-add-item').addEventListener('submit', handleAddItem);
  ['input-cat', 'input-qtd', 'input-peso', 'input-preco'].forEach((id) => {
    document.getElementById(id).addEventListener('input', updateModalPreview);
    document.getElementById(id).addEventListener('change', updateModalPreview);
  });

  // Fecha modal ao clicar fora
  document.getElementById('modal-add').addEventListener('click', (e) => {
    if (e.target.id === 'modal-add') closeAddModal();
  });

  // Gôndola
  document.querySelectorAll('.gond-input').forEach((el) => {
    el.addEventListener('input', calcGondola);
    el.addEventListener('change', calcGondola);
  });

  // PWA Install prompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    document.getElementById('btn-install-desktop').classList.remove('hidden');
    document.getElementById('btn-install-mobile').classList.remove('hidden');
  });

  document.getElementById('btn-install-desktop').addEventListener('click', promptInstallPWA);
  document.getElementById('btn-install-mobile').addEventListener('click', promptInstallPWA);

  // Registra Service Worker para funcionamento offline
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch((err) => {
        console.warn('Service Worker não registrado:', err);
      });
    });
  }

  renderAll();
  calcGondola();
  connectAndSyncCloud(false);
  handleCheckUpdates(false);
}

init();
