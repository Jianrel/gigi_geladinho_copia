/* ═══════════════════════════════════════════
   app.js — Gigi Geladinho Gourmet
   Parte 1: Utilitários, navegação, dashboard
═══════════════════════════════════════════ */

// ─── ESTADO GLOBAL ───────────────────────────
const state = {
  sabores: [],
  ingredientes: [],
  receitaAtualIngr: [],
  receitaCustoTotal: 0,
  receitaRendimento: 20,
  paginaAtual: 'dashboard',
  charts: {},
  config: { nomeLoja: '', subtituloLoja: '', waNumero: '' }
};

Chart.register(ChartDataLabels);
Chart.defaults.set('plugins.datalabels', {
  color: '#333',
  font: { weight: 'bold', size: 11 },
  anchor: 'end',
  align: 'top',
  formatter: (value) => value > 0 ? value : ''
});

// ─── UTILITÁRIOS ─────────────────────────────
const $ = id => document.getElementById(id);
const fmt = v => 'R$ ' + Number(v || 0).toFixed(2).replace('.', ',');
const fmtNum = v => Number(v || 0).toLocaleString('pt-BR');
// escapa texto antes de inserir em innerHTML (nomes digitados por clientes no site)
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hoje = () => {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

// Contador de chamadas em andamento — controla a barra de carregamento global.
let chamadasPendentes = 0;
function marcarCarregando(ativo) {
  chamadasPendentes += ativo ? 1 : -1;
  document.body.classList.toggle('loading', chamadasPendentes > 0);
}

async function api(path, opts = {}) {
  const token = localStorage.getItem('gigi_token');
  marcarCarregando(true);
  try {
    const res = await fetch(path, {
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
      },
      ...opts,
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    if (res.status === 401) {
      localStorage.removeItem('gigi_token');
      localStorage.removeItem('gigi_usuario');
      $('login-overlay').style.display = 'flex';
      return null;
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) toast(data?.erro || 'Erro ao comunicar com o servidor', 'error');
    return data;
  } catch (err) {
    toast('Falha de conexão com o servidor', 'error');
    return null;
  } finally {
    marcarCarregando(false);
  }
}

function toast(msg, tipo = 'success') {
  const t = document.createElement('div');
  t.className = `toast ${tipo}`;
  t.textContent = msg;
  $('toast-container').appendChild(t);
  setTimeout(() => t.remove(), 3500);
}

function catLabel(c) {
  return { fruta: '🍉 Fruta', doce_especial: '🍫 Doce Especial', zero_lactose: '🥛 Zero Lactose' }[c] || c;
}

function destroyChart(id) {
  if (state.charts[id]) { state.charts[id].destroy(); delete state.charts[id]; }
}

// ─── NAVEGAÇÃO ───────────────────────────────
function navegar(pagina) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  const pg = $(`page-${pagina}`);
  const nav = $(`nav-${pagina}`);
  if (pg) pg.classList.add('active');
  if (nav) nav.classList.add('active');
  state.paginaAtual = pagina;
  // Fechar sidebar mobile
  document.getElementById('sidebar').classList.remove('open');
  // Carregar dados da página
  const loaders = {
    dashboard: carregarDashboard,
    lancamento: carregarLancamento,
    estoque: carregarEstoque,
    pedidos: carregarPedidos,
    relatorios: carregarRelatorios,
    gastos: carregarGastos,
    sabores: carregarSabores,
    fluxo: carregarFluxo
  };
  if (loaders[pagina]) loaders[pagina]();
}

document.querySelectorAll('.nav-item').forEach(el => {
  el.addEventListener('click', e => {
    e.preventDefault();
    navegar(el.dataset.page);
  });
});

$('sidebar-toggle').addEventListener('click', () => {
  document.getElementById('sidebar').classList.toggle('open');
});

// Atualizar data na sidebar
function atualizarDataSidebar() {
  const d = new Date();
  const opts = { weekday: 'short', day: '2-digit', month: 'short' };
  $('data-atual').textContent = d.toLocaleDateString('pt-BR', opts);
}
atualizarDataSidebar();

// ─── DASHBOARD ───────────────────────────────
function renderizarAlertasEstoque(estoque) {
  const criticos  = estoque.filter(s => parseFloat(s.estoque_atual) === 0);
  const baixos    = estoque.filter(s => parseFloat(s.estoque_atual) > 0 && parseFloat(s.estoque_atual) <= 10);
  const el = $('dash-alertas');
  if (!criticos.length && !baixos.length) { el.innerHTML = ''; return; }

  let html = '<div class="dash-alertas-wrap">';
  if (criticos.length) {
    html += `<div class="dash-alerta dash-alerta-critico">
      <span class="dash-alerta-icon">🚨</span>
      <div>
        <strong>Estoque zerado:</strong>
        ${criticos.map(s => `<span class="alerta-sabor">${s.nome}</span>`).join('')}
      </div>
    </div>`;
  }
  if (baixos.length) {
    html += `<div class="dash-alerta dash-alerta-aviso">
      <span class="dash-alerta-icon">⚠️</span>
      <div>
        <strong>Estoque baixo (≤ 10 unidades):</strong>
        ${baixos.map(s => `<span class="alerta-sabor">${s.nome} <em>(${s.estoque_atual})</em></span>`).join('')}
      </div>
    </div>`;
  }
  html += '</div>';
  el.innerHTML = html;
}

async function carregarDashboard() {
  const dataEl = $('dash-data');
  const isMes = !dataEl.value;
  const dtRef = dataEl.value || 'undefined';

  // Busca o resumo do dia primeiro para obter a data real do último lançamento
  const resumoDia = await api(`/api/stats/resumo-dia?data=${dtRef}`);
  const dataFinal = resumoDia?.data || hoje();
  const refDate = new Date(dataFinal + 'T12:00:00');
  const mes = String(refDate.getMonth() + 1);
  const ano = String(refDate.getFullYear());

  const [evolucao, estoqueAtual, resumoMes] = await Promise.all([
    api('/api/stats/evolucao-mensal'),
    api('/api/stats/estoque-atual'),
    api(`/api/stats/resumo-mes?mes=${mes}&ano=${ano}`)
  ]);
  if (isMes && resumoDia.data) {
    // Manter isMes true mas usar os totais que o servidor calculou
  }

  // Labels dinâmicos
  $('stat-vendidos').nextElementSibling.textContent = isMes ? 'Vendidos no Mês' : 'Vendidos no Dia';
  $('stat-receita').nextElementSibling.textContent = isMes ? 'Receita do Mês' : 'Receita do Dia';
  $('stat-produzidos').nextElementSibling.textContent = isMes ? 'Produzidos no Mês' : 'Produzidos no Dia';
  $('stat-furou').nextElementSibling.textContent = isMes ? 'Perdas no Mês' : 'Perdas no Dia';
  
  // Ocultar card duplicado de receita do mês na visão mensal
  $('stat-receita-mes').parentElement.parentElement.style.display = isMes ? 'none' : 'flex';

  // Valores
  const totaisMes = resumoMes?.totais || {};
  if (isMes) {
    $('stat-vendidos').textContent = fmtNum(totaisMes.vendidos);
    $('stat-receita').textContent = fmt(totaisMes.receita);
    $('stat-produzidos').textContent = fmtNum(totaisMes.produzidos);
    $('stat-furou').textContent = fmtNum(totaisMes.perdas);
  } else {
    $('stat-vendidos').textContent = fmtNum(resumoDia.totalVendidos);
    $('stat-receita').textContent = fmt(resumoDia.receita);
    $('stat-produzidos').textContent = fmtNum(resumoDia.totalProduzidos);
    $('stat-furou').textContent = fmtNum(resumoDia.totalFurou);
  }
  
  const totalEstoqueHoje = (estoqueAtual || []).reduce((a, s) => a + (parseFloat(s.estoque_atual) || 0), 0);
  $('stat-estoque').textContent = fmtNum(totalEstoqueHoje);
  renderizarAlertasEstoque(estoqueAtual || []);
  $('stat-receita-mes').textContent = fmt(resumoDia.receitaMes);

  // Gráfico: vendas por sabor hoje ou no mês
  $('chart-sabores-dia').parentElement.previousElementSibling.textContent = isMes ? 'Top 10 mais vendidas — Mês Atual' : 'Top 10 mais vendidas — Dia Selecionado';
  const lancsGrafico = isMes ? (resumoMes?.porSabor || []) : (resumoDia?.lancamentos || []);
  const dadosGrafico = lancsGrafico.filter(l => (parseFloat(l.vendidos) || 0) > 0).sort((a, b) => (parseFloat(b.vendidos) || 0) - (parseFloat(a.vendidos) || 0)).slice(0, 10);
  
  destroyChart('chart-sabores-dia');
  if (dadosGrafico.length) {
    state.charts['chart-sabores-dia'] = new Chart($('chart-sabores-dia'), {
      type: 'bar',
      data: {
        labels: dadosGrafico.map(l => l.nome || l.sabor_nome),
        datasets: [{
          label: 'Vendidos',
          data: dadosGrafico.map(l => Math.max(0, l.vendidos)),
          backgroundColor: dadosGrafico.map(l =>
            l.categoria === 'fruta' ? '#5BB894' :
            l.categoria === 'doce_especial' ? '#F5C518' : '#2DB8C8'),
          borderRadius: 6
        }]
      },
      options: { responsive: true, maintainAspectRatio: false,
        layout: { padding: { top: 25 } },
        plugins: { legend: { display: false } },
        scales: { y: { beginAtZero: true, ticks: { stepSize: 1 } } }
      }
    });
  }

  // Gráfico: receita diária do mês
  destroyChart('chart-receita-mes');
  if ((resumoMes?.dias || []).length) {
    state.charts['chart-receita-mes'] = new Chart($('chart-receita-mes'), {
      type: 'line',
      data: {
        labels: (resumoMes.dias || []).map(d => d.data.slice(8)),
        datasets: [{
          label: 'Receita (R$)',
          data: (resumoMes.dias || []).map(d => Math.max(0, d.receita)),
          borderColor: '#5BB894', backgroundColor: 'rgba(91,184,148,0.15)',
          fill: true, tension: 0.4, pointRadius: 4, pointHoverRadius: 6
        }]
      },
      options: { responsive: true, maintainAspectRatio: false,
        layout: { padding: { left: 10, right: 25, top: 20 } },
        plugins: { 
          legend: { display: false },
          datalabels: { display: false }
        },
        scales: { y: { beginAtZero: true } }
      }
    });
  }

  // Resumo semanal (só aparece quando custoFornecedor está definido)
  if (state.config.custoFornecedor) {
    await carregarResumoSemanal();
  }
}

let resumoSemanalRef = null;

async function carregarResumoSemanal(dataRef) {
  const el = $('dash-resumo-semanal');
  if (!state.config.custoFornecedor) { el.style.display = 'none'; return; }

  const url = dataRef ? `/api/stats/resumo-semanal?data=${dataRef}` : '/api/stats/resumo-semanal';
  const dados = await api(url);
  if (!dados) return;

  resumoSemanalRef = dados.dataInicio;
  const custo = state.config.custoFornecedor;
  const [ai, mi, di] = dados.dataInicio.split('-');
  const [af, mf, df] = dados.dataFim.split('-');
  const lucroClass = dados.lucro >= 0 ? 'card-green' : 'card-red';
  const lucroIcon = dados.lucro >= 0 ? '📈' : '📉';

  el.style.display = 'block';
  el.innerHTML = `
    <div class="chart-card chart-card-wide" style="margin-top:8px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;flex-wrap:wrap;gap:8px;">
        <h2 style="margin:0;">📦 Resumo da Semana — Fornecedor</h2>
        <div style="display:flex;align-items:center;gap:8px;">
          <button class="btn btn-outline" onclick="navSemana(-1)" style="padding:5px 12px;">◀ Anterior</button>
          <span style="font-weight:700;color:var(--azul);font-size:0.9rem;">${di}/${mi} a ${df}/${mf}</span>
          <button class="btn btn-outline" onclick="navSemana(1)" style="padding:5px 12px;">Próxima ▶</button>
          <button class="btn btn-primary" onclick="navSemana(0)" style="padding:5px 12px;">Atual</button>
        </div>
      </div>
      <div class="cards-grid">
        <div class="card card-blue">
          <div class="card-icon">🍧</div>
          <div class="card-info">
            <div class="card-value">${fmtNum(dados.vendidos)}</div>
            <div class="card-label">Vendidos na Semana</div>
          </div>
        </div>
        <div class="card card-red">
          <div class="card-icon">💸</div>
          <div class="card-info">
            <div class="card-value">${fmt(dados.custoFornecedor)}</div>
            <div class="card-label">Pagar ao Fornecedor</div>
          </div>
        </div>
        <div class="card card-yellow">
          <div class="card-icon">💵</div>
          <div class="card-info">
            <div class="card-value">${fmt(dados.receita)}</div>
            <div class="card-label">Receita Bruta</div>
          </div>
        </div>
        <div class="card ${lucroClass}">
          <div class="card-icon">${lucroIcon}</div>
          <div class="card-info">
            <div class="card-value">${fmt(dados.lucro)}</div>
            <div class="card-label">Lucro da Semana</div>
          </div>
        </div>
      </div>
      ${dados.porDia.length ? `
      <div style="margin-top:12px;">
        <table class="data-table" style="font-size:0.88rem;">
          <thead><tr><th>Dia</th><th>Vendidos</th><th>Receita</th><th>Custo Fornecedor</th><th>Lucro</th></tr></thead>
          <tbody>
            ${dados.porDia.map(d => {
              const v = parseInt(d.vendidos) || 0;
              const r = parseFloat(d.receita) || 0;
              const c = v * custo;
              const l = r - c;
              const [a,m,dd] = d.data.split('-');
              return `<tr><td>${dd}/${m}</td><td>${v}</td><td>${fmt(r)}</td><td class="text-red">${fmt(c)}</td><td class="fw-bold ${l>=0?'text-green':'text-red'}">${fmt(l)}</td></tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>` : ''}
    </div>
  `;
}

function navSemana(dir) {
  if (dir === 0) { resumoSemanalRef = null; carregarResumoSemanal(); return; }
  const ref = new Date(resumoSemanalRef + 'T12:00:00');
  ref.setDate(ref.getDate() + (dir * 7));
  const y = ref.getFullYear();
  const m = String(ref.getMonth()+1).padStart(2,'0');
  const d = String(ref.getDate()).padStart(2,'0');
  carregarResumoSemanal(`${y}-${m}-${d}`);
}

$('dash-data').addEventListener('change', carregarDashboard);
$('btn-dash-mes').addEventListener('click', () => { $('dash-data').value = ''; carregarDashboard(); });

// ─── LANÇAMENTO DIÁRIO ───────────────────────
async function carregarLancamento() {
  if (!state.sabores.length) state.sabores = await api('/api/sabores');
  const dataEl = $('lanc-data');
  if (!dataEl.value) dataEl.value = hoje();
  await renderizarTabelaLancamento(dataEl.value);
}

async function renderizarTabelaLancamento(data) {
  const lancamentos = await api(`/api/lancamentos?data=${data}`);
  const lancMap = {};
  lancamentos.forEach(l => { lancMap[l.sabor_id] = l; });

  const tbody = $('lancamento-tbody');
  tbody.innerHTML = '';

  const cats = ['fruta', 'doce_especial', 'zero_lactose'];
  const catNomes = { fruta: '🍉 Frutas', doce_especial: '🍫 Doces Especiais', zero_lactose: '🥛 Zero Lactose' };

  cats.forEach(cat => {
    const saboresCat = state.sabores.filter(s => s.categoria === cat);
    if (!saboresCat.length) return;

    const sepRow = document.createElement('tr');
    sepRow.innerHTML = `<td colspan="8" style="background:var(--azul-light);font-weight:800;font-size:0.78rem;color:var(--azul);padding:7px 14px;text-transform:uppercase;letter-spacing:.05em">${catNomes[cat]}</td>`;
    tbody.appendChild(sepRow);

    saboresCat.forEach(s => {
      const l = lancMap[s.id] || {};
      const row = document.createElement('tr');
      row.dataset.saborId = s.id;
      row.dataset.preco = s.preco;
      const v = val => (val !== null && val !== undefined) ? val : '';
      row.innerHTML = `
        <td class="col-sabor">${s.nome}</td>
        <td><input type="number" class="f-inicial" min="0" value="${l.estoque_inicial ?? 0}"></td>
        <td><input type="number" class="f-fez" min="0" value="${v(l.fez)}"></td>
        <td><input type="number" class="f-furou" min="0" value="${v(l.furou)}"></td>
        <td><input type="number" class="f-quantidade" min="0" value="${v(l.quantidade)}" title="Qtd. de geladinhos levados no dia"></td>
        <td><input type="number" class="f-voltaram" min="0" value="${v(l.voltaram)}"></td>
        <td class="calc vendidos-cell">0</td>
        <td class="calc final-cell">0</td>
        <td class="calc valor-cell">R$ 0,00</td>
      `;
      tbody.appendChild(row);
      calcularLinha(row);
      row.querySelectorAll('input').forEach(inp => inp.addEventListener('input', () => { calcularLinha(row); atualizarTotais(); }));
    });
  });
  atualizarTotais();
}

function calcularLinha(row) {
  const g = cls => parseInt(row.querySelector(cls)?.value) || 0;
  const ei       = g('.f-inicial');
  const fez      = g('.f-fez');
  const furou    = g('.f-furou');
  const qtd      = g('.f-quantidade');
  
  const voltInput = row.querySelector('.f-voltaram');
  const voltaramStr = voltInput.value.trim();
  const voltaram = parseInt(voltaramStr) || 0;
  const preco = parseFloat(row.dataset.preco) || 0;

  // Só mostra Valor R$ e Vendidos se tiver preenchido a quantidade E o voltaram
  if (qtd > 0 && voltaramStr === '') {
    row.querySelector('.vendidos-cell').textContent = '-';
    row.querySelector('.final-cell').textContent    = '-';
    row.querySelector('.valor-cell').textContent    = '-';
  } else {
    // Vendidos = Qtd.Dia - Voltaram
    const vendidos = Math.max(0, qtd - voltaram);
    // Estoque Final = EI + Fez - Furou - Qtd.Dia + Voltaram
    const estoqueFinal = Math.max(0, ei + fez - furou - qtd + voltaram);

    row.querySelector('.vendidos-cell').textContent = vendidos;
    row.querySelector('.final-cell').textContent    = estoqueFinal;
    row.querySelector('.valor-cell').textContent    = fmt(vendidos * preco);
  }
}

function atualizarTotais() {
  const rows = document.querySelectorAll('#lancamento-tbody tr[data-sabor-id]');
  let ini=0,fez=0,furou=0,qtd=0,volt=0,vend=0,fin=0,val=0;
  rows.forEach(row => {
    const g = cls => parseInt(row.querySelector(cls)?.value) || 0;
    const preco = parseFloat(row.dataset.preco) || 0;
    const vText = row.querySelector('.vendidos-cell')?.textContent;
    const efText = row.querySelector('.final-cell')?.textContent;
    
    const v   = parseInt(vText) || 0;
    const ef  = parseInt(efText) || 0;
    
    ini += g('.f-inicial'); fez += g('.f-fez'); furou += g('.f-furou');
    qtd += g('.f-quantidade'); volt += g('.f-voltaram');
    
    // Apenas soma os vendidos/estoque final/valor se não estiverem '-'
    if (vText !== '-') {
      vend += v; val += v * preco;
    }
    if (efText !== '-') {
      fin += ef;
    }
  });
  $('tot-inicial').textContent  = ini;  $('tot-fez').textContent      = fez;
  $('tot-furou').textContent    = furou; $('tot-quantidade').textContent = qtd;
  $('tot-voltaram').textContent = volt;
  $('tot-vendidos').textContent = vend;  $('tot-final').textContent    = fin;
  $('tot-valor').textContent    = fmt(val);
}

async function salvarLancamento() {
  const data = $('lanc-data').value;
  if (!data) return toast('Selecione uma data!', 'error');
  const rows = document.querySelectorAll('#lancamento-tbody tr[data-sabor-id]');
  const payload = [];
  rows.forEach(row => {
    const g = cls => Math.max(0, parseInt(row.querySelector(cls)?.value) || 0);
    const ei = g('.f-inicial');
    const fez = g('.f-fez');
    const furou = g('.f-furou');
    const qtd = g('.f-quantidade');
    const voltaram = g('.f-voltaram');
    const estoqueFinalCalculado = Math.max(0, ei + fez - furou - qtd + voltaram);

    payload.push({
      data, sabor_id: parseInt(row.dataset.saborId),
      estoque_inicial: ei, fez, furou, quantidade: qtd,
      voltaram: voltaram, estoque_final: estoqueFinalCalculado
    });
  });
  await api('/api/lancamentos', { method: 'POST', body: payload });
  toast('✅ Lançamento salvo com sucesso!');
}

async function abrirHistorico() {
  const datas = await api('/api/lancamentos/datas');
  const lista = $('historico-lista');
  lista.innerHTML = '';
  if (!datas.length) { lista.innerHTML = '<div class="empty-state"><span class="emoji">📭</span><p>Nenhum lançamento ainda.</p></div>'; }
  datas.forEach(d => {
    const item = document.createElement('div');
    item.className = 'historico-item';
    const [ano, mes, dia] = d.split('-');
    item.innerHTML = `<span class="historico-data">📅 ${dia}/${mes}/${ano}</span><span class="historico-info">Ver lançamento →</span>`;
    item.addEventListener('click', () => {
      $('lanc-data').value = d;
      renderizarTabelaLancamento(d);
      $('modal-historico').classList.remove('open');
    });
    lista.appendChild(item);
  });
  $('modal-historico').classList.add('open');
}

$('lanc-data').addEventListener('change', () => renderizarTabelaLancamento($('lanc-data').value));
$('btn-lanc-salvar').addEventListener('click', salvarLancamento);
$('btn-lanc-historico').addEventListener('click', abrirHistorico);
$('modal-hist-close').addEventListener('click', () => $('modal-historico').classList.remove('open'));

// ─── ESTOQUE ─────────────────────────────────
async function carregarEstoque() {
  const estoque = await api('/api/stats/estoque-atual');
  renderizarEstoque(estoque, 'all');

  document.querySelectorAll('.filtro-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.filtro-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      renderizarEstoque(estoque, btn.dataset.cat);
    });
  });
}

function renderizarEstoque(estoque, cat) {
  const grid = $('estoque-grid');
  grid.innerHTML = '';
  const filtrado = cat === 'all' ? estoque : estoque.filter(e => e.categoria === cat);

  filtrado.forEach(e => {
    const nivel = e.estoque_atual === 0 ? 'baixo' : e.estoque_atual <= 5 ? 'medio' : 'alto';
    const card = document.createElement('div');
    card.className = `estoque-card ${nivel}`;
    const dataStr = e.ultima_data ? (() => { const [a,m,d]=e.ultima_data.split('-'); return `${d}/${m}/${a}`; })() : 'Sem dados';
    card.innerHTML = `
      <button class="btn-editar-estoque" title="Ajustar estoque" onclick="abrirAjusteEstoque(${e.id},'${e.nome}',${e.estoque_atual})">✏️</button>
      <div class="estoque-nome">${e.nome}</div>
      <div class="estoque-qty ${nivel}">${e.estoque_atual}</div>
      <div class="estoque-label">em estoque</div>
      <div class="estoque-data">📅 ${dataStr}</div>
    `;
    grid.appendChild(card);
  });
}

$('btn-atualizar-estoque').addEventListener('click', carregarEstoque);

// ─── MODAL AJUSTE DE ESTOQUE ─────────────────
let ajusteSaborId = null;

function abrirAjusteEstoque(id, nome, qtdAtual) {
  ajusteSaborId = id;
  $('ajuste-sabor-info').innerHTML = `🍧 <strong>${nome}</strong><br><span style="font-size:0.85rem;color:var(--azul-mid)">Estoque atual: <strong>${qtdAtual}</strong> unidades</span>`;
  $('ajuste-quantidade').value = qtdAtual;
  $('ajuste-data').value = hoje();
  $('modal-ajuste-estoque').classList.add('open');
  setTimeout(() => $('ajuste-quantidade').select(), 100);
}

async function confirmarAjusteEstoque() {
  const nova_quantidade = parseInt($('ajuste-quantidade').value);
  const data = $('ajuste-data').value;
  if (isNaN(nova_quantidade) || nova_quantidade < 0) return toast('Quantidade inválida!', 'error');
  if (!data) return toast('Selecione a data!', 'error');

  const res = await api('/api/estoque/ajustar', {
    method: 'POST',
    body: { sabor_id: ajusteSaborId, nova_quantidade, data }
  });

  if (res.ok) {
    toast(`✅ Estoque ajustado para ${nova_quantidade} unidades!`);
    $('modal-ajuste-estoque').classList.remove('open');
    carregarEstoque();
  } else {
    toast('Erro ao ajustar estoque.', 'error');
  }
}

$('modal-ajuste-close').addEventListener('click', () => $('modal-ajuste-estoque').classList.remove('open'));
$('btn-confirmar-ajuste').addEventListener('click', confirmarAjusteEstoque);

// Enter no campo de quantidade confirma
$('ajuste-quantidade').addEventListener('keydown', e => { if (e.key === 'Enter') confirmarAjusteEstoque(); });

// ─── RELATÓRIOS ──────────────────────────────
function popularAnosSelect(selId) {
  const sel = $(selId);
  sel.innerHTML = '';
  const anoAtual = new Date().getFullYear();
  for (let a = anoAtual; a >= anoAtual - 3; a--) {
    const opt = document.createElement('option');
    opt.value = a; opt.textContent = a;
    if (a === anoAtual) opt.selected = true;
    sel.appendChild(opt);
  }
}

function inicializarMesAtual(selId) {
  $(selId).value = String(new Date().getMonth() + 1);
}

async function carregarRelatorios() {
  popularAnosSelect('rel-ano');
  inicializarMesAtual('rel-mes');
  await gerarRelatorio();
}

async function gerarRelatorio() {
  const mes = $('rel-mes').value;
  const ano = $('rel-ano').value;
  const [dados, evolucao] = await Promise.all([
    api(`/api/stats/resumo-mes?mes=${mes}&ano=${ano}`),
    api('/api/stats/evolucao-mensal')
  ]);

  // Cards totais
  const totais = dados.totais;
  $('rel-totais').innerHTML = `
    <div class="card card-green"><div class="card-icon">🍧</div><div class="card-info"><div class="card-value">${fmtNum(totais.vendidos)}</div><div class="card-label">Total Vendidos</div></div></div>
    <div class="card card-yellow"><div class="card-icon">💵</div><div class="card-info"><div class="card-value">${fmt(totais.receita)}</div><div class="card-label">Receita Total</div></div></div>
    <div class="card card-blue"><div class="card-icon">🏭</div><div class="card-info"><div class="card-value">${fmtNum(totais.produzidos)}</div><div class="card-label">Produzidos</div></div></div>
    <div class="card card-red"><div class="card-icon">💥</div><div class="card-info"><div class="card-value">${fmtNum(totais.perdas)}</div><div class="card-label">Perdas</div></div></div>
  `;

  // Gráfico dias
  destroyChart('chart-rel-dias');
  if (dados.dias.length) {
    state.charts['chart-rel-dias'] = new Chart($('chart-rel-dias'), {
      type: 'bar',
      data: {
        labels: dados.dias.map(d => d.data.slice(8) + '/' + d.data.slice(5,7)),
        datasets: [{ label: 'Receita R$', data: dados.dias.map(d => Math.max(0,d.receita)), backgroundColor: '#5BB894', borderRadius: 5 }]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        layout: { padding: { top: 32 } },
        plugins: {
          legend: { display: false },
          datalabels: {
            anchor: 'end', align: 'top',
            formatter: (v) => v > 0 ? 'R$' + Number(v).toFixed(0) : ''
          }
        },
        scales: { y: { beginAtZero: true, ticks: { callback: v => 'R$' + v } } }
      }
    });
  }

  // Gráfico categorias
  const catData = { fruta: 0, doce_especial: 0, zero_lactose: 0 };
  (dados.porSabor || []).forEach(s => { catData[s.categoria] = (catData[s.categoria] || 0) + (Number(s.vendidos) || 0); });
  destroyChart('chart-rel-categoria');
  state.charts['chart-rel-categoria'] = new Chart($('chart-rel-categoria'), {
    type: 'doughnut',
    data: {
      labels: ['Frutas', 'Doces Especiais', 'Zero Lactose'],
      datasets: [{ data: [catData.fruta, catData.doce_especial, catData.zero_lactose], backgroundColor: ['#5BB894','#F5C518','#2DB8C8'], borderWidth: 0 }]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { position: 'bottom' },
        datalabels: {
          anchor: 'center', align: 'center',
          color: '#fff', font: { weight: 'bold', size: 13 },
          formatter: (value, ctx) => {
            const total = ctx.dataset.data.reduce((a, b) => a + b, 0);
            if (!total || !value) return '';
            return Math.round(value / total * 100) + '%\n(' + value + ' un.)';
          }
        }
      }
    }
  });

  // Gráfico ranking
  const top15 = (dados.porSabor || []).filter(s => s.vendidos > 0).slice(0, 15);
  destroyChart('chart-rel-ranking');
  if (top15.length) {
    state.charts['chart-rel-ranking'] = new Chart($('chart-rel-ranking'), {
      type: 'bar',
      data: {
        labels: top15.map(s => s.nome),
        datasets: [{ label: 'Vendidos', data: top15.map(s => s.vendidos),
          backgroundColor: top15.map(s => s.categoria==='fruta'?'#5BB894':s.categoria==='doce_especial'?'#F5C518':'#2DB8C8'), borderRadius: 6 }]
      },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, datalabels: { align: 'right', anchor: 'end' } }, scales: { x: { beginAtZero: true } } }
    });
  }

  // Gráfico evolução mensal
  destroyChart('chart-evolucao');
  if (evolucao.length) {
    const meses = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
    state.charts['chart-evolucao'] = new Chart($('chart-evolucao'), {
      type: 'line',
      data: {
        labels: evolucao.map(e => { const [a,m] = e.mes.split('-'); return meses[parseInt(m)-1]+'/'+a.slice(2); }),
        datasets: [
          { label: 'Receita R$', data: evolucao.map(e => Math.max(0, parseFloat(e.receita || 0))), borderColor:'#5BB894', backgroundColor:'rgba(91,184,148,0.1)', fill:true, tension:0.4, yAxisID:'y', pointRadius:5, pointHoverRadius:7 },
          { label: 'Vendidos', data: evolucao.map(e => Math.max(0, Number(e.vendidos) || 0)), borderColor:'#1B3A6B', backgroundColor:'rgba(27,58,107,0.1)', fill:false, tension:0.4, yAxisID:'y1', pointRadius:5, pointHoverRadius:7 }
        ]
      },
      options: {
        responsive:true, maintainAspectRatio:false,
        plugins: {
          datalabels: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => ctx.dataset.yAxisID === 'y'
                ? ' Receita: ' + fmt(ctx.parsed.y)
                : ' Vendidos: ' + ctx.parsed.y
            }
          }
        },
        scales: {
          y: { beginAtZero:true, position:'left', ticks: { callback: v => 'R$' + Number(v).toFixed(0) } },
          y1: { beginAtZero:true, position:'right', grid:{ drawOnChartArea:false }, ticks: { stepSize:1 } }
        }
      }
    });
  }

  // Tabela detalhe
  const tbody = $('rel-tbody');
  tbody.innerHTML = '';
  (dados.porSabor || []).forEach(s => {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${s.nome}</td><td><span class="sabor-categoria cat-${s.categoria}">${catLabel(s.categoria)}</span></td><td class="fw-bold">${fmtNum(s.vendidos)}</td><td class="fw-bold text-green">${fmt(s.receita)}</td>`;
    tbody.appendChild(tr);
  });
}

$('btn-gerar-rel').addEventListener('click', gerarRelatorio);

// ─── GASTOS DE PRODUÇÃO ──────────────────────
async function carregarGastos() {
  popularAnosSelect('gastos-ano');
  inicializarMesAtual('gastos-mes');
  // Popular select de sabores no modal
  const saboresBase = state.sabores.length ? state.sabores : await api('/api/sabores');
  const sabores = [...saboresBase].sort((a, b) => a.nome.toLowerCase() < b.nome.toLowerCase() ? -1 : 1);
  const sel = $('gasto-sabor');
  sel.innerHTML = '<option value="">— Sem sabor específico —</option>';
  sabores.forEach(s => { sel.innerHTML += `<option value="${s.id}">${s.nome}</option>`; });
  $('btn-tab-historico').click();
  await renderizarGastos();
}

async function renderizarGastos() {
  const mes = $('gastos-mes').value;
  const ano = $('gastos-ano').value;
  const gastos = await api(`/api/gastos?mes=${mes}&ano=${ano}`);
  const total = gastos.reduce((a, g) => a + g.valor, 0);
  const receita = gastos.reduce((a, g) => a + (g.geladinhos_produzidos || 0) * (g.sabor_preco || 0), 0);
  const lucro = receita - total;
  const lucroClass = lucro >= 0 ? 'card-green' : 'card-red';
  const lucroIcon = lucro >= 0 ? '📈' : '📉';

  $('gastos-resumo').innerHTML = `
    <div class="card card-red"><div class="card-icon">💸</div><div class="card-info"><div class="card-value">${fmt(total)}</div><div class="card-label">Total de Gastos</div></div></div>
    <div class="card card-blue"><div class="card-icon">📋</div><div class="card-info"><div class="card-value">${gastos.length}</div><div class="card-label">Registros</div></div></div>
    <div class="card ${lucroClass}"><div class="card-icon">${lucroIcon}</div><div class="card-info"><div class="card-value">${fmt(lucro)}</div><div class="card-label">Total de Lucro</div></div></div>
  `;

  const tbody = $('gastos-tbody');
  tbody.innerHTML = '';
  if (!gastos.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="empty-state"><span class="emoji">📭</span><p>Nenhum gasto registrado neste mês.</p></td></tr>';
    return;
  }
  gastos.forEach(g => {
    const [a,m,d] = g.data.split('-');
    const qtd = g.geladinhos_produzidos || 0;
    const bruto = qtd * (g.sabor_preco || 0);
    const lucroLinha = bruto - g.valor;
    const lucroColor = lucroLinha >= 0 ? 'text-green' : 'text-red';
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${d}/${m}/${a}</td>
      <td>${g.sabor_nome || '—'}</td>
      <td>${g.descricao || '—'}</td>
      <td>${qtd}</td>
      <td class="fw-bold text-red">${fmt(g.valor)}</td>
      <td class="fw-bold">${bruto > 0 ? fmt(bruto) : '—'}</td>
      <td class="fw-bold ${lucroColor}">${bruto > 0 ? fmt(lucroLinha) : '—'}</td>
      <td><button class="btn btn-danger" onclick="deletarGasto(${g.id})">🗑</button></td>
    `;
    tbody.appendChild(tr);
  });
}

async function deletarGasto(id) {
  if (!confirm('Excluir este gasto?')) return;
  await api(`/api/gastos/${id}`, { method: 'DELETE' });
  toast('Gasto excluído!', 'info');
  renderizarGastos();
}

async function salvarGasto() {
  const data = $('gasto-data').value;
  const sabor_id = $('gasto-sabor').value || null;
  const descricao = $('gasto-desc').value;
  const valor = parseFloat($('gasto-valor').value);
  const geladinhos_produzidos = parseInt($('gasto-qtd').value) || 0;
  if (!data || !valor) return toast('Preencha data e valor!', 'error');
  await api('/api/gastos', { method: 'POST', body: { data, sabor_id, descricao, valor, geladinhos_produzidos } });
  $('modal-gasto').classList.remove('open');
  toast('✅ Gasto registrado!');
  renderizarGastos();
}

$('btn-novo-gasto').addEventListener('click', () => {
  $('gasto-data').value = hoje();
  $('gasto-valor').value = '';
  $('gasto-desc').value = '';
  $('gasto-qtd').value = 0;
  $('modal-gasto').classList.add('open');
});
$('modal-gasto-close').addEventListener('click', () => $('modal-gasto').classList.remove('open'));
$('btn-salvar-gasto').addEventListener('click', salvarGasto);
$('gastos-mes').addEventListener('change', renderizarGastos);
$('gastos-ano').addEventListener('change', renderizarGastos);

// ─── ABA: INGREDIENTES E RECEITAS ────────────────

// Tabs controle de gastos
['ingredientes', 'receitas', 'historico'].forEach(t => {
  $(`btn-tab-${t}`).addEventListener('click', () => {
    ['ingredientes', 'receitas', 'historico'].forEach(x => {
      $(`gastos-tab-${x}`).style.display = 'none';
      $(`btn-tab-${x}`).classList.replace('btn-primary', 'btn-outline');
    });
    $(`gastos-tab-${t}`).style.display = 'block';
    $(`btn-tab-${t}`).classList.replace('btn-outline', 'btn-primary');
    if (t === 'ingredientes') renderizarIngredientes();
    if (t === 'receitas') carregarSaboresReceita();
  });
});

let editandoIngredienteId = null;

async function renderizarIngredientes() {
  state.ingredientes = await api('/api/ingredientes');
  const tbody = $('ingredientes-tbody');
  tbody.innerHTML = '';
  if (!state.ingredientes.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-state"><span class="emoji">🍎</span><p>Nenhum ingrediente cadastrado.</p></td></tr>';
    return;
  }
  state.ingredientes.forEach(i => {
    const custoUnit = i.preco_unitario / i.volume;
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${i.nome}</td>
      <td class="text-red">${fmt(i.preco_unitario)}</td>
      <td>${i.volume} ${i.unidade}</td>
      <td>${i.unidade}</td>
      <td class="text-blue">R$ ${custoUnit.toFixed(4)} / ${i.unidade}</td>
      <td>
        <button class="btn btn-primary" onclick="editarIngrediente(${i.id})">✏️</button>
        <button class="btn btn-danger" onclick="deletarIngrediente(${i.id})">🗑</button>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function editarIngrediente(id) {
  const i = state.ingredientes.find(x => x.id === id);
  editandoIngredienteId = id;
  $('ingrediente-nome').value = i.nome;
  $('ingrediente-preco').value = i.preco_unitario;
  $('ingrediente-volume').value = i.volume;
  $('ingrediente-unidade').value = i.unidade;
  $('modal-ingrediente').classList.add('open');
}

async function deletarIngrediente(id) {
  if (!confirm('Excluir ingrediente? Ele será removido das receitas.')) return;
  await api(`/api/ingredientes/${id}`, { method: 'DELETE' });
  toast('Ingrediente excluído!', 'info');
  renderizarIngredientes();
  renderizarReceitaAtual();
}

$('btn-novo-ingrediente').addEventListener('click', () => {
  editandoIngredienteId = null;
  $('ingrediente-nome').value = '';
  $('ingrediente-preco').value = '';
  $('ingrediente-volume').value = '';
  $('ingrediente-unidade').value = 'g';
  $('modal-ingrediente').classList.add('open');
});
$('modal-ingrediente-close').addEventListener('click', () => $('modal-ingrediente').classList.remove('open'));

$('btn-salvar-ingrediente').addEventListener('click', async () => {
  const obj = {
    nome: $('ingrediente-nome').value,
    preco_unitario: parseFloat($('ingrediente-preco').value),
    volume: parseFloat($('ingrediente-volume').value),
    unidade: $('ingrediente-unidade').value
  };
  if (!obj.nome || !obj.preco_unitario || !obj.volume) return toast('Preencha os campos', 'error');
  
  if (editandoIngredienteId) {
    await api(`/api/ingredientes/${editandoIngredienteId}`, { method: 'PUT', body: obj });
  } else {
    await api('/api/ingredientes', { method: 'POST', body: obj });
  }
  $('modal-ingrediente').classList.remove('open');
  toast('✅ Ingrediente salvo!');
  renderizarIngredientes();
  if ($('gastos-tab-receitas').style.display !== 'none') renderizarReceitaAtual();
});

// ─── RECEITAS ─────────────────────────────────
async function carregarSaboresReceita() {
  const saboresBase = state.sabores.length ? state.sabores : await api('/api/sabores');
  state.sabores = saboresBase;
  const sabores = [...saboresBase].sort((a, b) => a.nome.toLowerCase() < b.nome.toLowerCase() ? -1 : 1);
  const sel = $('receita-sabor-select');
  sel.innerHTML = '<option value="">— Selecione um Sabor —</option>';
  sabores.forEach(s => { sel.innerHTML += `<option value="${s.id}">${s.nome}</option>`; });
}

$('receita-sabor-select').addEventListener('change', renderizarReceitaAtual);

async function renderizarReceitaAtual() {
  const id = $('receita-sabor-select').value;
  if (!id) {
    $('receita-tbody').innerHTML = '';
    return;
  }
  
  const rec = await api(`/api/receitas/${id}`);
  const rendimento = rec.rendimento || 20;
  $('receita-rendimento').value = rendimento;
  
  const tbody = $('receita-tbody');
  tbody.innerHTML = '';
  if (!rec.ingredientes.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty-state"><span class="emoji">📝</span><p>Nenhum ingrediente na receita.</p></td></tr>';
  }
  
  let custoTotal = 0;
  state.receitaAtualIngr = rec.ingredientes;
  
  rec.ingredientes.forEach((i, idx) => {
    const custo = (i.preco_unitario / i.volume) * i.quantidade;
    custoTotal += custo;
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${i.nome}</td>
      <td>${i.quantidade}</td>
      <td>${i.unidade}</td>
      <td class="text-red">${fmt(custo)}</td>
      <td style="display:flex; gap:0.5rem; justify-content:center;">
        <button class="btn btn-primary btn-sm" onclick="editarIngredienteReceita(${idx})">✏️</button>
        <button class="btn btn-danger btn-sm" onclick="removerIngredienteReceita(${idx})">🗑</button>
      </td>
    `;
    tbody.appendChild(tr);
  });
  
  $('receita-custo-total').textContent = fmt(custoTotal);
  $('receita-custo-unit').textContent = fmt(custoTotal / rendimento);
  
  state.receitaCustoTotal = custoTotal;
  state.receitaRendimento = rendimento;
}

$('btn-salvar-rendimento').addEventListener('click', async () => {
  const id = $('receita-sabor-select').value;
  if(!id) return;
  const rnd = parseInt($('receita-rendimento').value);
  await api(`/api/receitas/${id}`, { method: 'POST', body: { rendimento: rnd, ingredientes: state.receitaAtualIngr } });
  toast('✅ Rendimento salvo!');
  renderizarReceitaAtual();
});

$('btn-add-receita-ingr').addEventListener('click', async () => {
  const id = $('receita-sabor-select').value;
  if(!id) return toast('Selecione um sabor primeiro', 'error');
  state.ingredientes = await api('/api/ingredientes');
  const sel = $('receita-ingrediente-select');
  sel.innerHTML = '';
  state.ingredientes.forEach(i => { sel.innerHTML += `<option value="${i.id}">${i.nome}</option>`; });
  $('receita-ingr-qtd').value = '';
  $('receita-ingr-unidade').textContent = state.ingredientes[0] ? state.ingredientes[0].unidade : '';
  $('modal-receita-ingr').classList.add('open');
});

$('receita-ingrediente-select').addEventListener('change', (e) => {
  const ing = state.ingredientes.find(i => i.id == e.target.value);
  $('receita-ingr-unidade').textContent = ing ? ing.unidade : '';
});

$('modal-receita-ingr-close').addEventListener('click', () => $('modal-receita-ingr').classList.remove('open'));

$('btn-salvar-receita-ingr').addEventListener('click', async () => {
  const id = $('receita-sabor-select').value;
  const ing_id = $('receita-ingrediente-select').value;
  const qtd = parseFloat($('receita-ingr-qtd').value);
  if(!ing_id || !qtd) return toast('Preencha a quantidade', 'error');
  
  const ing = state.receitaAtualIngr.find(i => i.ingrediente_id == ing_id);
  if(ing) ing.quantidade += qtd;
  else state.receitaAtualIngr.push({ ingrediente_id: ing_id, quantidade: qtd });
  
  const rnd = parseInt($('receita-rendimento').value) || 20;
  await api(`/api/receitas/${id}`, { method: 'POST', body: { rendimento: rnd, ingredientes: state.receitaAtualIngr } });
  
  $('modal-receita-ingr').classList.remove('open');
  toast('✅ Ingrediente adicionado!');
  renderizarReceitaAtual();
});

async function editarIngredienteReceita(idx) {
  const item = state.receitaAtualIngr[idx];
  const novaQtd = prompt(`Nova quantidade utilizada de ${item.nome} (${item.unidade}):`, item.quantidade);
  if (novaQtd === null) return;
  const qtd = parseFloat(novaQtd.replace(',', '.'));
  if (isNaN(qtd) || qtd <= 0) return toast('Quantidade inválida!', 'error');
  
  state.receitaAtualIngr[idx].quantidade = qtd;
  const id = $('receita-sabor-select').value;
  const rnd = parseInt($('receita-rendimento').value) || 20;
  
  try {
    await api(`/api/receitas/${id}`, { method: 'POST', body: { rendimento: rnd, ingredientes: state.receitaAtualIngr } });
    toast('✅ Quantidade atualizada!');
    renderizarReceitaAtual();
  } catch (err) {
    toast('Erro ao atualizar', 'error');
  }
}

async function removerIngredienteReceita(idx) {
  if (!confirm('Remover este ingrediente da receita?')) return;
  const id = $('receita-sabor-select').value;
  state.receitaAtualIngr.splice(idx, 1);
  const rnd = parseInt($('receita-rendimento').value) || 20;
  
  try {
    await api(`/api/receitas/${id}`, { method: 'POST', body: { rendimento: rnd, ingredientes: state.receitaAtualIngr } });
    toast('🗑 Ingrediente removido!');
    renderizarReceitaAtual();
  } catch (err) {
    toast('Erro ao remover', 'error');
  }
}

// ─── PRODUÇÃO (Gerar Gasto) ───────────────────
$('btn-gerar-gasto-receita').addEventListener('click', () => {
  const sabor_id = $('receita-sabor-select').value;
  if(!sabor_id) return toast('Selecione um sabor', 'error');
  if(!state.receitaCustoTotal) return toast('A receita não tem custo (adicione ingredientes)', 'warning');
  
  $('producao-custo-receita').textContent = fmt(state.receitaCustoTotal);
  $('producao-rendimento').textContent = state.receitaRendimento;
  $('producao-data').value = hoje();
  $('producao-multiplicador').value = '1';
  atualizarCalculoProducao();
  $('modal-producao').classList.add('open');
});

$('modal-producao-close').addEventListener('click', () => $('modal-producao').classList.remove('open'));

function atualizarCalculoProducao() {
  const mult = parseFloat($('producao-multiplicador').value);
  const qtd = Math.round(state.receitaRendimento * mult);
  const custo = state.receitaCustoTotal * mult;
  
  const sabor_id = $('receita-sabor-select').value;
  const sabor = state.sabores.find(s => s.id == sabor_id);
  const preco = sabor ? sabor.preco : 0;
  
  const bruto = qtd * preco;
  const lucro = bruto - custo;
  
  $('producao-calc-gasto').textContent = fmt(custo);
  $('producao-calc-qtd').textContent = qtd;
  $('producao-calc-bruto').textContent = fmt(bruto);
  $('producao-calc-lucro').textContent = fmt(lucro);
  
  if (lucro < 0) {
    $('producao-calc-lucro').style.color = '#e63946'; // Red if loss
  } else {
    $('producao-calc-lucro').style.color = '#2f855a'; // Green if profit
  }
}

$('producao-multiplicador').addEventListener('change', atualizarCalculoProducao);

$('btn-salvar-producao').addEventListener('click', async () => {
  const mult = parseFloat($('producao-multiplicador').value);
  const sabor_id = $('receita-sabor-select').value;
  const data = $('producao-data').value;
  if(!data) return toast('Selecione a data', 'error');
  
  const valor = state.receitaCustoTotal * mult;
  const qtd = Math.round(state.receitaRendimento * mult);
  const sabor_nome = $('receita-sabor-select').options[$('receita-sabor-select').selectedIndex].text;
  
  await api('/api/producao', {
    method: 'POST',
    body: { data, sabor_id, descricao: `Produção: ${sabor_nome} (${mult}x)`, valor, geladinhos_produzidos: qtd }
  });
  
  $('modal-producao').classList.remove('open');
  toast('✅ Produção registrada! (não entra no Fluxo de Caixa)', 'success');
  
  $('btn-tab-historico').click();
  renderizarGastos();
});

// ─── SABORES ─────────────────────────────────
let editandoSaborId = null;

async function carregarSabores() {
  const sabores = await api('/api/sabores');
  state.sabores = sabores;
  const tbody = $('sabores-tbody');
  tbody.innerHTML = '';
  sabores.forEach(s => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="fw-bold">${s.nome}</td>
      <td><span class="sabor-categoria cat-${s.categoria}">${catLabel(s.categoria)}</span></td>
      <td>${fmt(s.preco)}</td>
      <td><span class="badge ${s.ativo ? 'badge-on' : 'badge-off'}">${s.ativo ? '✅ Ativo' : '❌ Inativo'}</span></td>
      <td>
        <button class="btn btn-edit" onclick="editarSabor(${s.id},'${s.nome.replace(/'/g,"\\'")}','${s.categoria}',${s.preco},${s.ativo})">✏️ Editar</button>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function editarSabor(id, nome, cat, preco, ativo) {
  editandoSaborId = id;
  $('modal-sabor-titulo').textContent = '✏️ Editar Sabor';
  $('sabor-nome').value = nome;
  $('sabor-cat').value = cat;
  $('sabor-preco').value = preco;
  $('sabor-ativo').value = ativo;
  $('modal-sabor').classList.add('open');
}

async function salvarSabor() {
  const nome = $('sabor-nome').value.trim();
  const categoria = $('sabor-cat').value;
  const preco = parseFloat($('sabor-preco').value);
  const ativo = parseInt($('sabor-ativo').value);
  if (!nome || !preco) return toast('Preencha nome e preço!', 'error');

  if (editandoSaborId) {
    await api(`/api/sabores/${editandoSaborId}`, { method: 'PUT', body: { nome, categoria, preco, ativo } });
    toast('✅ Sabor atualizado!');
  } else {
    await api('/api/sabores', { method: 'POST', body: { nome, categoria, preco } });
    toast('✅ Sabor criado!');
  }
  $('modal-sabor').classList.remove('open');
  state.sabores = [];
  carregarSabores();
}

$('btn-novo-sabor').addEventListener('click', () => {
  editandoSaborId = null;
  $('modal-sabor-titulo').textContent = '🍧 Novo Sabor';
  $('sabor-nome').value = '';
  $('sabor-cat').value = 'fruta';
  $('sabor-preco').value = '6.00';
  $('sabor-ativo').value = '1';
  $('modal-sabor').classList.add('open');
});
$('modal-sabor-close').addEventListener('click', () => $('modal-sabor').classList.remove('open'));
$('btn-salvar-sabor').addEventListener('click', salvarSabor);

// Fechar modais clicando fora (exceto o pedido do cliente: um clique sem querer apagava o pedido)
document.querySelectorAll('.modal').forEach(modal => {
  if (modal.id === 'modal-pedido') return;
  modal.addEventListener('click', e => { if (e.target === modal) modal.classList.remove('open'); });
});

// ─── AUTH ─────────────────────────────────────
async function fazerLogin() {
  const nome = $('login-nome').value.trim();
  const senha = $('login-senha').value;
  const erroEl = $('login-erro');
  erroEl.style.display = 'none';
  if (!nome || !senha) {
    erroEl.textContent = 'Preencha usuário e senha.';
    erroEl.style.display = 'block';
    return;
  }
  const btn = $('btn-login');
  btn.textContent = 'Entrando...';
  btn.disabled = true;
  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome, senha })
    });
    const data = await res.json();
    if (!res.ok) {
      erroEl.textContent = data.erro || 'Erro ao entrar.';
      erroEl.style.display = 'block';
      return;
    }
    localStorage.setItem('gigi_token', data.token);
    localStorage.setItem('gigi_usuario', data.nome);
    $('sidebar-username').textContent = data.nome;
    if (data.deve_trocar_senha) {
      $('modal-alterar-senha').classList.add('open');
    } else {
      $('login-overlay').style.display = 'none';
      await iniciarApp();
    }
  } catch {
    erroEl.textContent = 'Erro de conexão. Tente novamente.';
    erroEl.style.display = 'block';
  } finally {
    btn.textContent = 'Entrar';
    btn.disabled = false;
  }
}

async function confirmarNovaSenha() {
  const nova = $('nova-senha').value;
  const confirmar = $('confirmar-senha').value;
  const erroEl = $('senha-erro');
  erroEl.style.display = 'none';
  if (nova.length < 6) {
    erroEl.textContent = 'Senha deve ter no mínimo 6 caracteres.';
    erroEl.style.display = 'block';
    return;
  }
  if (nova !== confirmar) {
    erroEl.textContent = 'As senhas não coincidem.';
    erroEl.style.display = 'block';
    return;
  }
  const btn = $('btn-confirmar-senha');
  btn.textContent = 'Salvando...';
  btn.disabled = true;
  try {
    const res = await api('/api/alterar-senha', { method: 'POST', body: { nova_senha: nova } });
    if (res?.ok) {
      $('modal-alterar-senha').classList.remove('open');
      $('login-overlay').style.display = 'none';
      await iniciarApp();
    }
  } catch {
    erroEl.textContent = 'Erro ao salvar senha.';
    erroEl.style.display = 'block';
  } finally {
    btn.textContent = '💾 Salvar e Entrar';
    btn.disabled = false;
  }
}

async function fazerLogout() {
  const token = localStorage.getItem('gigi_token');
  if (token) {
    fetch('/api/logout', { method: 'POST', headers: { 'Authorization': `Bearer ${token}` } }).catch(() => {});
  }
  localStorage.removeItem('gigi_token');
  localStorage.removeItem('gigi_usuario');
  Object.keys(state.charts).forEach(k => { state.charts[k]?.destroy(); });
  state.charts = {};
  state.sabores = [];
  $('login-nome').value = '';
  $('login-senha').value = '';
  $('login-erro').style.display = 'none';
  $('sidebar-username').textContent = '';
  $('login-overlay').style.display = 'flex';
}

$('btn-mostrar-login').addEventListener('click', function() {
  const panel = $('login-admin-panel');
  const aberto = panel.classList.toggle('open');
  this.textContent = aberto ? 'Fechar' : 'Login';
  if (aberto) setTimeout(() => $('login-nome').focus(), 80);
});

$('btn-login').addEventListener('click', fazerLogin);
$('login-nome').addEventListener('keydown', e => { if (e.key === 'Enter') $('login-senha').focus(); });
$('login-senha').addEventListener('keydown', e => { if (e.key === 'Enter') fazerLogin(); });
$('btn-confirmar-senha').addEventListener('click', confirmarNovaSenha);
$('confirmar-senha').addEventListener('keydown', e => { if (e.key === 'Enter') confirmarNovaSenha(); });
$('btn-logout').addEventListener('click', fazerLogout);

// ─── CATEGORIAS FLUXO ────────────────────────
// Categorias ficam salvas no servidor, iguais em qualquer aparelho.
let fluxoCategorias = [];

async function carregarCategorias() {
  // migra categorias criadas antes, quando ficavam só no navegador
  let antigas = [];
  try { antigas = JSON.parse(localStorage.getItem('fluxo_categorias') || '[]'); } catch (e) {}
  for (const nome of antigas) await api('/api/fluxo-caixa/categorias', { method: 'POST', body: { nome } });
  if (antigas.length) localStorage.removeItem('fluxo_categorias');

  fluxoCategorias = (await api('/api/fluxo-caixa/categorias')) || fluxoCategorias;
}

async function salvarCategoriaNova(nome) {
  await api('/api/fluxo-caixa/categorias', { method: 'POST', body: { nome } });
  if (!fluxoCategorias.includes(nome)) fluxoCategorias.push(nome);
}

function popularSelectCategorias(selectId, comTodas = false) {
  const sel = $(selectId);
  const atual = sel.value;
  sel.innerHTML = '';
  if (comTodas) sel.innerHTML += '<option value="">Todas</option>';
  else sel.innerHTML += '<option value="">— Selecione —</option>';
  fluxoCategorias.forEach(c => { sel.innerHTML += `<option value="${esc(c)}">${esc(c)}</option>`; });
  if (!comTodas) sel.innerHTML += '<option value="__nova__">+ Nova categoria...</option>';
  if (atual) sel.value = atual;
}

// ─── FLUXO DE CAIXA ──────────────────────────
const CATEGORIA_BADGE = {
  'Vendas':       'badge-vendas',
  'Nubank':       'badge-nubank',
  'Mercado Pago': 'badge-mercadopago',
  'Combustível':  'badge-combustivel',
  'Supermercado': 'badge-supermercado',
  'Energia':      'badge-energia',
  'Água':         'badge-agua',
  'Internet':     'badge-internet',
  'Produção':     'badge-producao',
  'Outros':       'badge-outros',
};
function badgeCategoria(cat) {
  const cls = CATEGORIA_BADGE[cat] || '';
  return `<span class="badge ${cls}">${esc(cat || '—')}</span>`;
}

function cardResumo(cor, icone, valor, rotulo) {
  return `<div class="card ${cor}"><div class="card-icon">${icone}</div><div class="card-info"><div class="card-value">${valor}</div><div class="card-label">${rotulo}</div></div></div>`;
}

const FLUXO_POR_PAGINA = 20;
let fluxoPagina = 1;
let fluxoRegistros = [];
let fluxoDados = null;
let fluxoRealizarId = null;

async function carregarFluxo() {
  popularAnosSelect('fluxo-ano');
  inicializarMesAtual('fluxo-mes');
  await carregarCategorias();
  popularSelectCategorias('fluxo-filtro-cat', true);
  await buscarFluxo();
}

async function buscarFluxo() {
  fluxoPagina = 1;
  const ini = $('fluxo-data-ini').value;
  const fim = $('fluxo-data-fim').value;
  let url;
  if (ini && fim) {
    url = `/api/fluxo-caixa?dataInicio=${ini}&dataFim=${fim}`;
  } else {
    url = `/api/fluxo-caixa?mes=${$('fluxo-mes').value}&ano=${$('fluxo-ano').value}`;
  }
  const dados = await api(url);
  if (!dados) return;
  fluxoDados = dados;
  fluxoRegistros = dados.registros;
  renderizarFluxo();
}

function renderizarFluxo() {
  const d = fluxoDados;
  const catFiltro = $('fluxo-filtro-cat').value;
  const registros = catFiltro
    ? fluxoRegistros.filter(r => (r.categoria || '') === catFiltro)
    : fluxoRegistros;
  // entradas e saídas do período contam só o que já foi pago/recebido
  const realizados = registros.filter(r => r.status === 'realizado');
  const totalEntradas = realizados.filter(r => r.tipo === 'entrada').reduce((a, r) => a + r.valor, 0);
  const totalSaidas   = realizados.filter(r => r.tipo === 'saida').reduce((a, r) => a + r.valor, 0);
  const fmtSaldo = v => v === null ? '—' : fmt(v);
  const corSaldo = v => v === null || v >= 0 ? 'card-green' : 'card-red';

  $('fluxo-aviso').style.display = d.saldoInicial ? 'none' : 'block';
  $('fluxo-aviso').innerHTML = '⚠️ O saldo inicial ainda não foi informado. Clique em <strong>⚙️ Saldo inicial</strong> e diga quanto havia em caixa para os saldos ficarem corretos.';

  $('fluxo-resumo').innerHTML =
    cardResumo('card-blue', '🏁', fmtSaldo(d.saldoAnterior), 'Saldo no início do período') +
    cardResumo('card-green', '💰', fmt(totalEntradas), catFiltro ? `Entradas (${esc(catFiltro)})` : 'Entradas') +
    cardResumo('card-red', '💸', fmt(totalSaidas), catFiltro ? `Saídas (${esc(catFiltro)})` : 'Saídas') +
    cardResumo(corSaldo(d.saldoFinal), d.saldoFinal === null || d.saldoFinal >= 0 ? '📈' : '📉', fmtSaldo(d.saldoFinal), 'Saldo no fim do período');

  $('fluxo-resumo-previsto').innerHTML =
    cardResumo(corSaldo(d.saldoAtual), '🏦', fmt(d.saldoAtual), 'Saldo atual em caixa') +
    cardResumo('card-yellow', '📥', fmt(d.aReceber), 'A receber (previsto)') +
    cardResumo('card-purple', '📤', fmt(d.aPagar), 'A pagar (previsto)') +
    cardResumo(corSaldo(d.saldoPrevisto), '🔮', fmt(d.saldoPrevisto), 'Saldo previsto');

  const tbody = $('fluxo-tbody');
  tbody.innerHTML = '';
  if (!registros.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-state"><span class="emoji">📭</span><p>Nenhum registro neste período.</p></td></tr>';
    $('fluxo-paginacao').innerHTML = '';
    return;
  }

  const totalPags = Math.ceil(registros.length / FLUXO_POR_PAGINA);
  if (fluxoPagina > totalPags) fluxoPagina = totalPags;
  const inicio = (fluxoPagina - 1) * FLUXO_POR_PAGINA;
  const pagina = registros.slice(inicio, inicio + FLUXO_POR_PAGINA);

  pagina.forEach(r => {
    const [a, m, dia] = r.data.split('-');
    const isEntrada = r.tipo === 'entrada';
    const previsto = r.status === 'previsto';
    const saldoColor = r.saldo >= 0 ? 'text-green' : 'text-red';
    let acoes = '<span style="color:var(--text-muted);font-size:0.8rem">auto</span>';
    if (r.origem === 'avulso') {
      acoes = (previsto
        ? `<button class="btn btn-success" onclick="abrirRealizar(${r.id})">✔ ${isEntrada ? 'Recebido' : 'Pago'}</button> `
        : '') + `<button class="btn btn-danger" onclick="deletarAvulso(${r.id})">🗑</button>`;
    } else if (r.origem === 'gasto') {
      acoes = `<button class="btn btn-danger" title="Tirar do Fluxo de Caixa" onclick="removerGastoDoFluxo(${r.id})">🗑</button>`;
    }
    const tr = document.createElement('tr');
    if (previsto) tr.className = 'fluxo-previsto';
    tr.innerHTML = `
      <td>${dia}/${m}/${a}</td>
      <td>${esc(r.descricao)}</td>
      <td>${badgeCategoria(r.categoria)}</td>
      <td><span class="fluxo-tipo ${isEntrada ? 'tipo-entrada' : 'tipo-saida'}">${isEntrada ? 'Entrada' : 'Saída'}</span>${previsto ? ' <span class="fluxo-tipo tipo-previsto">Previsto</span>' : ''}</td>
      <td class="fw-bold ${isEntrada ? 'text-green' : 'text-red'}">${isEntrada ? '+' : '-'} ${fmt(r.valor)}</td>
      <td class="fw-bold ${r.saldo === null ? '' : saldoColor}">${r.saldo === null ? '—' : fmt(r.saldo)}</td>
      <td style="white-space:nowrap;">${acoes}</td>
    `;
    tbody.appendChild(tr);
  });

  // Paginação
  const pag = $('fluxo-paginacao');
  if (totalPags <= 1) { pag.innerHTML = ''; return; }
  pag.innerHTML = `
    <button class="pag-btn" onclick="mudarPagFluxo(${fluxoPagina - 1})" ${fluxoPagina === 1 ? 'disabled' : ''}>‹ Anterior</button>
    <span class="pag-info">Página ${fluxoPagina} de ${totalPags} &nbsp;(${registros.length} registros)</span>
    <button class="pag-btn" onclick="mudarPagFluxo(${fluxoPagina + 1})" ${fluxoPagina === totalPags ? 'disabled' : ''}>Próxima ›</button>
  `;
}

function mudarPagFluxo(pag) {
  fluxoPagina = pag;
  renderizarFluxo();
  $('fluxo-tabela').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function deletarAvulso(id) {
  if (!confirm('Excluir este lançamento?')) return;
  await api(`/api/fluxo-caixa/avulso/${id}`, { method: 'DELETE' });
  toast('Lançamento excluído!', 'info');
  await buscarFluxo();
}

async function removerGastoDoFluxo(id) {
  if (!confirm('Tirar este lançamento de produção do Fluxo de Caixa? Ele continua no histórico da tela Gastos e o estoque não muda.')) return;
  const r = await api(`/api/fluxo-caixa/gasto/${id}/remover`, { method: 'PUT' });
  if (!r) return;
  toast('Lançamento retirado do Fluxo de Caixa!', 'info');
  await buscarFluxo();
}

async function salvarAvulso() {
  const data      = $('avulso-data').value;
  const tipo      = $('avulso-tipo').value;
  const status    = $('avulso-status').value;
  const categoria = $('avulso-categoria').value.trim();
  const descricao = $('avulso-descricao').value.trim();
  const valor     = parseFloat($('avulso-valor').value);
  if (!data || !descricao || !valor) return toast('Preencha data, descrição e valor!', 'error');
  if (categoria === '__nova__') return toast('Confirme o nome da nova categoria!', 'error');
  const r = await api('/api/fluxo-caixa/avulso', { method: 'POST', body: { data, tipo, status, categoria, descricao, valor } });
  if (!r) return;
  $('modal-avulso').classList.remove('open');
  toast('✅ Lançamento salvo!');
  await buscarFluxo();
}

function abrirRealizar(id) {
  const r = fluxoRegistros.find(x => x.origem === 'avulso' && x.id === id);
  if (!r) return;
  fluxoRealizarId = id;
  const isEntrada = r.tipo === 'entrada';
  $('realizar-titulo').textContent = isEntrada ? '✔ Marcar como recebido' : '✔ Marcar como pago';
  $('realizar-descricao').textContent = `${r.descricao} — previsto: ${fmt(r.valor)}`;
  $('realizar-data').value = hoje();
  $('realizar-valor').value = r.valor;
  $('modal-realizar').classList.add('open');
}

async function confirmarRealizar() {
  const data  = $('realizar-data').value;
  const valor = parseFloat($('realizar-valor').value);
  if (!data || !valor) return toast('Preencha a data e o valor!', 'error');
  const r = await api(`/api/fluxo-caixa/avulso/${fluxoRealizarId}/realizar`, { method: 'PUT', body: { data, valor } });
  if (!r) return;
  $('modal-realizar').classList.remove('open');
  toast('✅ Lançamento confirmado!');
  await buscarFluxo();
}

async function abrirSaldoInicial() {
  const s = await api('/api/fluxo-caixa/saldo-inicial');
  $('saldo-inicial-data').value = s ? s.data : hoje();
  $('saldo-inicial-valor').value = s ? s.valor : '';
  $('modal-saldo-inicial').classList.add('open');
}

async function salvarSaldoInicial() {
  const data  = $('saldo-inicial-data').value;
  const valor = $('saldo-inicial-valor').value;
  if (!data || valor === '') return toast('Preencha a data e o valor!', 'error');
  const r = await api('/api/fluxo-caixa/saldo-inicial', { method: 'PUT', body: { data, valor: parseFloat(valor) } });
  if (!r) return;
  $('modal-saldo-inicial').classList.remove('open');
  toast('✅ Saldo inicial salvo!');
  await buscarFluxo();
}

$('btn-novo-avulso').addEventListener('click', () => {
  $('avulso-data').value = hoje();
  $('avulso-tipo').value = 'entrada';
  $('avulso-status').value = 'realizado';
  $('avulso-descricao').value = '';
  $('avulso-valor').value = '';
  $('avulso-nova-cat-wrap').style.display = 'none';
  popularSelectCategorias('avulso-categoria');
  $('modal-avulso').classList.add('open');
});

$('avulso-categoria').addEventListener('change', () => {
  const wrap = $('avulso-nova-cat-wrap');
  if ($('avulso-categoria').value === '__nova__') {
    wrap.style.display = 'block';
    $('avulso-nova-cat-input').focus();
  } else {
    wrap.style.display = 'none';
  }
});

$('btn-confirmar-nova-cat').addEventListener('click', async () => {
  const nome = $('avulso-nova-cat-input').value.trim();
  if (!nome) return toast('Digite o nome da categoria!', 'error');
  await salvarCategoriaNova(nome);
  popularSelectCategorias('avulso-categoria');
  popularSelectCategorias('fluxo-filtro-cat', true);
  $('avulso-categoria').value = nome;
  $('avulso-nova-cat-wrap').style.display = 'none';
  $('avulso-nova-cat-input').value = '';
  toast(`Categoria "${nome}" criada!`);
});
$('modal-avulso-close').addEventListener('click', () => $('modal-avulso').classList.remove('open'));
$('btn-salvar-avulso').addEventListener('click', salvarAvulso);
$('btn-saldo-inicial').addEventListener('click', abrirSaldoInicial);
$('modal-saldo-inicial-close').addEventListener('click', () => $('modal-saldo-inicial').classList.remove('open'));
$('btn-salvar-saldo-inicial').addEventListener('click', salvarSaldoInicial);
$('modal-realizar-close').addEventListener('click', () => $('modal-realizar').classList.remove('open'));
$('btn-confirmar-realizar').addEventListener('click', confirmarRealizar);
$('fluxo-mes').addEventListener('change', buscarFluxo);
$('fluxo-ano').addEventListener('change', buscarFluxo);
$('btn-fluxo-buscar').addEventListener('click', buscarFluxo);
$('btn-fluxo-limpar').addEventListener('click', () => {
  $('fluxo-data-ini').value = '';
  $('fluxo-data-fim').value = '';
  buscarFluxo();
});
$('fluxo-filtro-cat').addEventListener('change', () => { fluxoPagina = 1; renderizarFluxo(); });

// ─── PEDIDO CLIENTE ───────────────────────────
let pedidoCarrinho = {};
let _pedidoSaboresPublicos = [];
let _pedidoRetorno = null;

function mascaraTelefone(e) {
  let v = e.target.value.replace(/\D/g, '').slice(0, 11);
  if (v.length > 7) v = `(${v.slice(0,2)}) ${v.slice(2,7)}-${v.slice(7)}`;
  else if (v.length > 2) v = `(${v.slice(0,2)}) ${v.slice(2)}`;
  else if (v.length > 0) v = `(${v}`;
  e.target.value = v;
}
$('pedido-telefone').addEventListener('input', mascaraTelefone);

function pedidoMostrarStep(step) {
  ['0', '1-retorno', '1-novo', '2', '3'].forEach(s => {
    const el = $(`pedido-step-${s}`);
    if (el) el.style.display = s === String(step) ? '' : 'none';
  });
}

async function abrirModalPedido() {
  pedidoCarrinho = {};
  _pedidoRetorno = null;
  $('pedido-nome').value = '';
  $('pedido-telefone').value = '';
  $('step0-erro').style.display = 'none';
  pedidoMostrarStep('0');
  $('modal-pedido').classList.add('open');
  try {
    const sabores = await fetch('/api/sabores-publico').then(r => r.json());
    _pedidoSaboresPublicos = [...sabores].sort((a, b) => a.nome.toLowerCase() < b.nome.toLowerCase() ? -1 : 1);
  } catch { _pedidoSaboresPublicos = []; }
}

async function verificarTelefone() {
  const tel = $('pedido-telefone').value.trim();
  const erroEl = $('step0-erro');
  if (tel.replace(/\D/g, '').length < 10) {
    erroEl.textContent = 'Telefone inválido! Use o formato (XX) XXXXX-XXXX';
    erroEl.style.display = '';
    $('pedido-telefone').focus();
    return;
  }
  erroEl.style.display = 'none';
  const btn = $('btn-verificar-telefone');
  btn.disabled = true;
  btn.textContent = 'Verificando...';
  try {
    const data = await fetch(`/api/cliente-historico?telefone=${encodeURIComponent(tel)}`).then(r => r.json());
    if (data.encontrado) {
      _pedidoRetorno = data;
      $('retorno-saudacao').textContent = `Olá, ${data.nome}!`;
      $('retorno-itens-texto').textContent = data.ultimoPedido.itens.map(i => `${i.qtd}x ${i.sabor}`).join(', ');
      pedidoMostrarStep('1-retorno');
    } else {
      _pedidoRetorno = null;
      $('pedido-nome').value = '';
      await pedidoRenderizarSabores();
      pedidoMostrarStep('1-novo');
    }
  } catch {
    _pedidoRetorno = null;
    await pedidoRenderizarSabores();
    pedidoMostrarStep('1-novo');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Continuar →';
  }
}

async function pedidoRenderizarSabores() {
  const lista = $('pedido-sabores-lista');
  if (!lista) return;
  if (!_pedidoSaboresPublicos.length) {
    lista.innerHTML = '<div style="text-align:center;padding:1rem;color:var(--text-muted)">Carregando sabores...</div>';
    try {
      const sabores = await fetch('/api/sabores-publico').then(r => r.json());
      _pedidoSaboresPublicos = [...sabores].sort((a, b) => a.nome.toLowerCase() < b.nome.toLowerCase() ? -1 : 1);
    } catch {
      lista.innerHTML = '<div style="text-align:center;padding:1rem;color:var(--coral)">Erro ao carregar sabores. Tente novamente.</div>';
      return;
    }
  }
  lista.innerHTML = '';
  _pedidoSaboresPublicos.forEach(s => {
    if (!pedidoCarrinho[s.id]) pedidoCarrinho[s.id] = { nome: s.nome, preco: s.preco, qtd: 0 };
    const div = document.createElement('div');
    div.className = 'sabor-item';
    div.innerHTML = `
      <div class="sabor-item-info">
        <span class="sabor-item-nome">${s.nome}</span>
        <span class="sabor-item-preco">${fmt(s.preco)} cada</span>
      </div>
      <div class="sabor-item-ctrl">
        <button onclick="pedidoAjustar(${s.id}, -1)">−</button>
        <span class="qtd-display" id="pedido-qtd-${s.id}">0</span>
        <button onclick="pedidoAjustar(${s.id}, +1)">+</button>
      </div>
    `;
    lista.appendChild(div);
  });
}

function pedidoAjustar(id, delta) {
  const item = pedidoCarrinho[id];
  item.qtd = Math.max(0, item.qtd + delta);
  $(`pedido-qtd-${id}`).textContent = item.qtd;
  atualizarResumoPedido();
}

function atualizarResumoPedido() {
  const itens = Object.values(pedidoCarrinho).filter(i => i.qtd > 0);
  const total = itens.reduce((a, i) => a + i.qtd * i.preco, 0);
  const carrinho = $('pedido-carrinho');
  if (!itens.length) { carrinho.style.display = 'none'; return; }
  carrinho.style.display = 'block';
  $('pedido-resumo-itens').innerHTML = itens.map(i =>
    `<div style="display:flex;justify-content:space-between;padding:0.2rem 0;">
      <span>${i.nome} × ${i.qtd}</span>
      <span>${fmt(i.qtd * i.preco)}</span>
    </div>`
  ).join('');
  $('pedido-total').textContent = fmt(total);
}

function repetirPedido() {
  const { nome, ultimoPedido } = _pedidoRetorno;
  pedidoCarrinho = {};
  ultimoPedido.itens.forEach(item => {
    const s = _pedidoSaboresPublicos.find(s => s.nome === item.sabor);
    if (s) pedidoCarrinho[s.id] = { nome: s.nome, preco: s.preco, qtd: item.qtd };
  });
  const itens = Object.values(pedidoCarrinho).filter(i => i.qtd > 0);
  if (!itens.length) {
    toast('Nenhum sabor do pedido anterior está disponível no momento.', 'error');
    fazerNovoPedido();
    return;
  }
  $('pedido-nome').value = nome;
  const total = itens.reduce((a, i) => a + i.qtd * i.preco, 0);
  $('revisao-cliente').innerHTML = `<strong>${nome}</strong> &nbsp;|&nbsp; ${$('pedido-telefone').value}`;
  $('revisao-itens').innerHTML = itens.map(i =>
    `<div style="display:flex;justify-content:space-between;padding:0.25rem 0;border-bottom:1px solid var(--border);">
      <span>${i.nome} (${i.qtd}x)</span>
      <span>${fmt(i.qtd * i.preco)}</span>
    </div>`
  ).join('');
  $('revisao-total').textContent = fmt(total);
  pedidoMostrarStep('2');
}

async function fazerNovoPedido() {
  pedidoCarrinho = {};
  $('pedido-nome').value = _pedidoRetorno ? _pedidoRetorno.nome : '';
  $('pedido-carrinho').style.display = 'none';
  await pedidoRenderizarSabores();
  pedidoMostrarStep('1-novo');
}

function abrirRevisao() {
  const nome = $('pedido-nome').value.trim();
  const telefone = $('pedido-telefone').value.trim();
  if (!nome) {
    $('pedido-nome').focus();
    $('pedido-nome').style.borderColor = 'var(--coral)';
    toast('Por favor, informe seu nome!', 'error');
    return;
  }
  $('pedido-nome').style.borderColor = '';
  const itens = Object.values(pedidoCarrinho).filter(i => i.qtd > 0);
  if (!itens.length) { toast('Adicione ao menos um sabor!', 'error'); return; }
  const total = itens.reduce((a, i) => a + i.qtd * i.preco, 0);
  $('revisao-cliente').innerHTML = `<strong>${nome}</strong> &nbsp;|&nbsp; ${telefone}`;
  $('revisao-itens').innerHTML = itens.map(i =>
    `<div style="display:flex;justify-content:space-between;padding:0.25rem 0;border-bottom:1px solid var(--border);">
      <span>${i.nome} (${i.qtd}x)</span>
      <span>${fmt(i.qtd * i.preco)}</span>
    </div>`
  ).join('');
  $('revisao-total').textContent = fmt(total);
  pedidoMostrarStep('2');
}

async function confirmarPedido() {
  const btn = $('btn-confirmar-pedido');
  btn.disabled = true;
  btn.textContent = 'Enviando...';
  try {
    const nome = $('pedido-nome').value.trim();
    const telefone = $('pedido-telefone').value.trim();
    const itens = Object.values(pedidoCarrinho).filter(i => i.qtd > 0).map(i => ({ sabor: i.nome, qtd: i.qtd }));
    const res = await fetch('/api/pedido-webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome, telefone, itens })
    });
    pedidoMostrarStep('3');
    if (res.ok) {
      $('pedido-resultado-ok').style.display = '';
      $('pedido-resultado-erro').style.display = 'none';
    } else {
      throw new Error('Falha');
    }
  } catch {
    pedidoMostrarStep('3');
    $('pedido-resultado-ok').style.display = 'none';
    $('pedido-resultado-erro').style.display = '';
    const nome = $('pedido-nome').value.trim();
    const telefone = $('pedido-telefone').value.trim();
    const itens = Object.values(pedidoCarrinho).filter(i => i.qtd > 0);
    const linhas = itens.map(i => `- ${i.nome} (${i.qtd}x)`).join('\n');
    const msg = `Ola! Gostaria de fazer um pedido.\n\nNome: ${nome}\nTelefone: ${telefone}\n\n${linhas}`;
    $('btn-whatsapp-fallback').onclick = () => window.open(`https://wa.me/${state.config.waNumero}?text=${encodeURIComponent(msg)}`, '_blank');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Confirmar e Enviar Pedido';
  }
}

$('btn-politica-privacidade').addEventListener('click', e => { e.preventDefault(); $('modal-politica').classList.add('open'); });
$('btn-politica-login').addEventListener('click', e => { e.preventDefault(); $('modal-politica').classList.add('open'); });
$('modal-politica-close').addEventListener('click', () => $('modal-politica').classList.remove('open'));

$('btn-abrir-pedido').addEventListener('click', abrirModalPedido);
$('modal-pedido-close').addEventListener('click', () => {
  const concluido = $('pedido-step-3') && $('pedido-step-3').style.display !== 'none';
  const temItens = Object.values(pedidoCarrinho).some(i => i.qtd > 0);
  if (!concluido && temItens && !confirm('Sair do pedido? Os sabores escolhidos serão perdidos.')) return;
  $('modal-pedido').classList.remove('open');
});
$('btn-verificar-telefone').addEventListener('click', verificarTelefone);
$('pedido-telefone').addEventListener('keydown', e => { if (e.key === 'Enter') verificarTelefone(); });
$('btn-revisar-pedido').addEventListener('click', abrirRevisao);
$('btn-voltar-pedido').addEventListener('click', () => pedidoMostrarStep('1-novo'));
$('btn-confirmar-pedido').addEventListener('click', confirmarPedido);
$('btn-fechar-pedido-ok').addEventListener('click', () => $('modal-pedido').classList.remove('open'));

// ─── PEDIDOS ──────────────────────────────────
const STATUS_LABEL = {
  novo: 'Novo',
  em_producao: 'Em separação',
  entregue: 'Entregue',
  cancelado: 'Cancelado'
};
const STATUS_PROXIMO = { novo: 'em_producao', em_producao: 'entregue' };

async function carregarPedidos() {
  await renderizarPedidos();
}

async function renderizarPedidos() {
  const status = $('pedidos-filtro-status').value;
  const pedidos = await api(`/api/pedidos${status ? `?status=${status}` : ''}`);
  const tbody = $('pedidos-tbody');
  tbody.innerHTML = '';
  if (!pedidos || !pedidos.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-state"><span class="emoji">📭</span><p>Nenhum pedido encontrado.</p></td></tr>';
    return;
  }
  pedidos.forEach(p => {
    const dataHora = new Date(p.criado_em).toLocaleString('pt-BR');
    const itensTexto = p.itens.map(i => `${i.sabor} (${i.qtd}x)`).join(', ');
    const proximo = STATUS_PROXIMO[p.status];
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${dataHora}</td>
      <td>${esc(p.cliente_nome)}</td>
      <td>${p.telefone}</td>
      <td>${itensTexto}</td>
      <td><span class="badge badge-${p.status}">${STATUS_LABEL[p.status] || p.status}</span></td>
      <td>
        ${proximo ? `<button class="btn btn-primary btn-sm" onclick="avancarStatusPedido(${p.id}, '${proximo}')">➜ ${STATUS_LABEL[proximo]}</button>` : ''}
        ${p.status !== 'cancelado' && p.status !== 'entregue' ? `<button class="btn btn-danger btn-sm" onclick="atualizarStatusPedido(${p.id}, 'cancelado')">✖ Cancelar</button>` : ''}
      </td>
    `;
    tbody.appendChild(tr);
  });
}

async function avancarStatusPedido(id, novoStatus) {
  await atualizarStatusPedido(id, novoStatus);
}

async function atualizarStatusPedido(id, novoStatus) {
  await api(`/api/pedidos/${id}`, { method: 'PUT', body: { status: novoStatus } });
  toast(`Pedido atualizado para "${STATUS_LABEL[novoStatus]}"`, 'success');
  await renderizarPedidos();
}

$('pedidos-filtro-status').addEventListener('change', renderizarPedidos);

// ─── INICIALIZAÇÃO ────────────────────────────
async function carregarConfig() {
  try {
    state.config = await fetch('/api/config').then(r => r.json());
  } catch { /* usa defaults */ }
  const nome = state.config.nomeLoja || 'Geladinho';
  const sub = state.config.subtituloLoja || 'Geladinhos Gourmet';
  document.title = `${nome} Gourmet — Gestão de Estoque`;
  const el = id => { const e = $(id); if (e) e.textContent = nome; };
  el('sidebar-brand');
  el('login-titulo');
  const subEl = $('login-sub');
  if (subEl) subEl.textContent = sub;
  const polEl = $('politica-nome-loja');
  if (polEl) polEl.textContent = `${nome} Gourmet`;
}

async function iniciarApp() {
  state.sabores = await api('/api/sabores');
  carregarDashboard();
}

(async function init() {
  await carregarConfig();
  const token = localStorage.getItem('gigi_token');
  if (!token) { $('login-overlay').style.display = 'flex'; return; }
  const res = await fetch('/api/sabores', { headers: { 'Authorization': `Bearer ${token}` } });
  if (res.status === 401) {
    localStorage.removeItem('gigi_token');
    localStorage.removeItem('gigi_usuario');
    $('login-overlay').style.display = 'flex';
    return;
  }
  state.sabores = await res.json();
  $('sidebar-username').textContent = localStorage.getItem('gigi_usuario') || '';
  $('login-overlay').style.display = 'none';
  carregarDashboard();
})();
