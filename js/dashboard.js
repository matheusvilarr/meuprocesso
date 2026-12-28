// Caches globais — declarados aqui para evitar TDZ em chamadas síncronas de inicialização

// Tabela usada por _corrigirMojibake (ver adiante): texto do CNJ que chegou
// (ou foi salvo antes de 30/09/2026) como UTF-8 lido em windows-1252 —
// "PRESIDÊNCIA" virava "PRESIDÃŠNCIA".
const _WIN1252_ALTOS = {
  '€':0x80,'‚':0x82,'ƒ':0x83,'„':0x84,'…':0x85,'†':0x86,'‡':0x87,'ˆ':0x88,'‰':0x89,
  'Š':0x8A,'‹':0x8B,'Œ':0x8C,'Ž':0x8E,'‘':0x91,'’':0x92,'“':0x93,'”':0x94,'•':0x95,
  '–':0x96,'—':0x97,'˜':0x98,'™':0x99,'š':0x9A,'›':0x9B,'œ':0x9C,'ž':0x9E,'Ÿ':0x9F,
};

let _clientesDB   = [];
let _clienteAtual = null; // cliente aberto no modal de perfil/edição
let _honorariosDB = [];
// false = tabela honorario_pagamentos ainda não existe (migration não rodada):
// a tela segue funcionando só com o que está no próprio honorário.
let _honPagamentosOk = true;
let _honCacheParcelas = {};   // _honParcelasAte: cobranças por data-limite, zerado a cada carga
// Tarefas com prazo, de QUALQUER quadro/pasta — _tarefasDB só tem as do
// quadro aberto no Kanban, mas sino/calendário/prazos do processo/dashboard
// precisam enxergar tudo, não só a pasta ativa.
let _tarefasPrazoDB = [];
let _tarefasConcluidasCal = []; // só pro calendário — ver comentário em carregarTarefasPrazo()

// Navigation
const pages = {
  'dashboard': 'Dashboard',
  'processos': 'Meus Processos',
  'processo-detalhe': 'Detalhe do Processo',
  'calendario': 'Calendário',
  'tarefas': 'Tarefas',
  'clientes': 'Clientes',
  'honorarios': 'Honorários',
  'colaboradores': 'Colaboradores',
  'assinatura': 'Minha Assinatura',
  'configuracoes': 'Configurações',
  'arquivados': 'Arquivados & Encerrados',
  'ajuda': 'Ajuda',
  'tjdft': 'TJDFT',
  'conecta': 'Conecta Jurídico',
};

function toggleSidebar() {
  const sb  = document.querySelector('.sidebar');
  const ov  = document.getElementById('sidebar-overlay');
  const open = sb.classList.toggle('open');
  ov.classList.toggle('show', open);
  document.body.style.overflow = open ? 'hidden' : '';
}

function closeSidebar() {
  document.querySelector('.sidebar').classList.remove('open');
  document.getElementById('sidebar-overlay').classList.remove('show');
  document.body.style.overflow = '';
}

// A barra lateral fica sempre inteira no computador. De out a 05/11/2026 ela
// começava recolhida (só ícones) e abria/fechava clicando no espaço vazio — o
// Matheus achou com cara de amador e pediu de volta o tamanho normal.
// No celular continua sendo a gaveta do botão de menu (toggleSidebar).

// Pilha de navegação do SPA — fonte da verdade pro botão voltar, em vez de
// inspecionar o DOM (que pode não refletir a página certa se algo atrasar).
// 'dashboard' (home) é a base: dela não dá pra voltar mais (nunca desloga).
let _navStack           = ['dashboard'];
let _navegandoPorHistorico = false; // true durante popstate, pra não empilhar de novo

function showPage(id) {
  // Sem OAB a pessoa não fica presa no perfil (até 16/10/2026 ficava — afastava
  // quem só queria conhecer). Hoje só a busca/cadastro de processo pede OAB +
  // telefone (_exigirCadastroCompleto); as páginas todas ficam livres.
  // Assinatura vencida/cancelada/bloqueada: só "Minha Assinatura" (ver auth-guard).
  if (window._acessoRestrito && id !== 'assinatura') {
    showToast('Sua assinatura está inativa — escolha um plano para voltar a usar o sistema.', 'warning');
    return;
  }
  closeSidebar();
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  const page = document.getElementById('page-' + id);
  if (page) page.classList.add('active');
  document.getElementById('topbar-title').textContent = pages[id] || id;
  document.querySelectorAll('.nav-item').forEach(n => {
    if (n.getAttribute('onclick') && n.getAttribute('onclick').includes("'" + id + "'")) {
      n.classList.add('active');
    }
  });
  if (id === 'calendario') {
    fullCalDate = new Date(miniCalDate.getFullYear(), miniCalDate.getMonth(), 1);
    carregarEventos();
  }
  if (id === 'processos' && !window._filtroSemanaNavegando) {
    window._filtroSemana = false;
    filtrarProcessos();
  }
  window._filtroSemanaNavegando = false;
  if (id === 'tarefas')       { carregarQuadros(); carregarTarefas(); const b = document.getElementById('badge-tarefas'); if(b){b.style.display='none';} }
  if (id === 'conecta') conectaAbrir();
  if (id === 'arquivados') {
    carregarArquivados();
    const ba = document.getElementById('badge-arquivados'); if (ba) ba.style.display = 'none';
  }
  if (id === 'configuracoes') carregarConfiguracoes();
  if (id === 'colaboradores') {
    carregarParceiros();
    localStorage.setItem('parceiros_badge_last_seen', new Date().toISOString());
    const bp = document.getElementById('badge-parceiros'); if (bp) bp.style.display = 'none';
  }
  if (id === 'processos') {
    localStorage.setItem('processos_badge_last_seen', new Date().toISOString());
    const bpr = document.getElementById('badge-processos'); if (bpr) bpr.style.display = 'none';
  }
  if (id === 'tjdft') { verificarBackendPython(); inicializarDatesDJe(); }
  if (id === 'clientes')      carregarClientes();
  // Esse badge não é "novidade não vista" — é a contagem ao vivo de honorários
  // vencidos (_atualizarBadgeHon, chamada dentro de carregarHonorarios). Não
  // dá pra esconder ao clicar: carregarHonorarios() recalcula e já reescreve
  // ele de volta; só some de verdade quando o vencido for pago/resolvido.
  if (id === 'honorarios') { carregarHonorarios(); _aplicarVisHonorarios(); }
  if (id === 'assinatura')   carregarAssinatura();
  if (id === 'dashboard')    renderCompromissosDia();

  if (!_navegandoPorHistorico && _navStack[_navStack.length - 1] !== id) {
    _navStack.push(id);
    history.pushState(null, '', '/dashboard');
  }
}

function showProcessDetail() {
  showPage('processo-detalhe');
  document.getElementById('topbar-title').textContent = 'Detalhe do Processo';
}

// Tabs
function switchTab(id, btn) {
  const card = btn.closest('.card');
  card.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
  card.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  document.getElementById('tab-' + id).classList.add('active');
  btn.classList.add('active');
  if (id === 'comentarios' && _processoAtual) {
    popularComentarios(_processoAtual);
    _zerarBadgeTab('comentarios', _processoAtual.id);
  }
  if (id === 'documentos' && _processoAtual) {
    popularDocumentos(_processoAtual);
    _zerarBadgeTab('documentos', _processoAtual.id);
  }
}

function _zerarBadgeTab(tipo, processoId) {
  const badge = document.getElementById('tab-badge-' + tipo);
  if (badge) badge.style.display = 'none';
  if (processoId) localStorage.setItem(`lastSeen_${tipo}_${processoId}`, Date.now());
}

function _atualizarBadgesDetalhe(proc) {
  if (!proc) return;
  const comentarios = (proc.historico || []).filter(h => h.tipo === 'comentario');
  const documentos  = (proc.historico || []).filter(h => h.tipo === 'documento');
  const lastComment = parseInt(localStorage.getItem(`lastSeen_comentarios_${proc.id}`) || '0');
  const lastDoc     = parseInt(localStorage.getItem(`lastSeen_documentos_${proc.id}`)  || '0');
  const novosComent = comentarios.filter(h => new Date(h.created_at).getTime() > lastComment).length;
  const novosDocs   = documentos.filter(h => new Date(h.created_at).getTime() > lastDoc).length;
  const bc = document.getElementById('tab-badge-comentarios');
  const bd = document.getElementById('tab-badge-documentos');
  if (bc) { bc.textContent = novosComent; bc.style.display = novosComent ? 'inline' : 'none'; }
  if (bd) { bd.textContent = novosDocs;   bd.style.display = novosDocs   ? 'inline' : 'none'; }
}

// Modal
function openModal(id) {
  // Busca e cadastro de processo só com OAB + telefone — todo botão de
  // "Buscar"/"Novo processo" (painel, Meus Processos, busca automática pela
  // OAB, link ?abrir=busca-oab dos e-mails) passa por aqui.
  if ((id === 'modal-busca-tribunal' || id === 'modal-novo-processo') && !_exigirCadastroCompleto()) return;
  document.getElementById(id).classList.add('open');
  if (id === 'modal-lembrete') {
    const hoje = new Date().toISOString().slice(0, 10);
    const evData = document.getElementById('ev-data');
    if (evData && !evData.value) evData.value = hoje;
    // Reseta estado de lock (só abrirModalPrazoProcesso o ativa)
    _resetarLockProcessoModal();
    // Reseta modo edição — abrirEdicaoEvento() liga de novo logo em seguida
    _eventoEditando = null;
    document.querySelector('#modal-lembrete .modal-title').textContent = 'Novo Prazo / Lembrete';
    const btnSalvar = document.getElementById('btn-salvar-evento');
    if (btnSalvar) btnSalvar.innerHTML = '<i class="ti ti-check"></i> Salvar Prazo';
  }
  if (id === 'modal-lembrete-recorrente') {
    const hoje = new Date().toISOString().slice(0, 10);
    const evrData = document.getElementById('evr-data');
    if (evrData && !evrData.value) evrData.value = hoje;
  }
  if (id === 'modal-tarefa') {
    preencherProcessosModal('tar-processo');
  }
  if (id === 'modal-novo-honorario') {
    const d = document.getElementById('hon-entrada-data');
    if (d && !d.value) d.value = HonCalc.hojeISO();
  }
  if (id === 'modal-busca-tribunal') {
    _loteResultados = [];
    const inputEl = document.getElementById('busca-input');
    if (inputEl) { inputEl.value = ''; inputEl.style.height = '62px'; }
    limparResultadoBusca();
  }
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove('open');
  el.style.zIndex = ''; // limpa z-index elevado (ex: aberto sobre o calendário)
}

function closeModalOutside(e, id) {
  if (e.target.id === id) closeModal(id);
}

// Esc fecha qualquer popup/modal/painel flutuante aberto no site, do mais
// "por cima" pra o mais "por baixo" — só o primeiro que estiver aberto fecha,
// pra não fechar tudo de uma vez se tiver mais de um empilhado.
document.addEventListener('keydown', function (e) {
  if (e.key !== 'Escape') return;

  const notif = document.getElementById('notif-panel');
  if (notif && notif.style.display !== 'none') { toggleNotifPanel(); return; }

  const vincular = document.getElementById('modal-vincular-tarefa');
  if (vincular && vincular.style.display !== 'none') { fecharVincularTarefa(); return; }

  const dia = document.getElementById('dia-popover');
  if (dia && dia.style.display !== 'none') { fecharDiaPopover(); return; }

  const abertos = [...document.querySelectorAll('.modal.open')];
  if (abertos.length) {
    const topo = abertos.sort((a, b) =>
      (parseInt(getComputedStyle(b).zIndex) || 0) - (parseInt(getComputedStyle(a).zIndex) || 0))[0];
    closeModal(topo.id);
  }
});

// ── RECÊNCIA E ORDENAÇÃO ────────────────────────────────────────────────────
// Ordena pelo dia em que a última novidade CHEGOU (ver _ultimaChegada) — um
// andamento de duas semanas atrás que o CNJ só publicou hoje sobe pro topo.
// Empate no dia: o andamento mais recente primeiro.
function _ultimaAtividade(proc) {
  const chegada = _ultimaChegada(proc);
  if (!chegada) return proc.created_at || '2000-01-01';
  return `${chegada}|${proc.movimentos_recentes?.[0]?.data || ''}`;
}

function _ultimaAtividadeDias(proc) {
  const d = _ultimaChegada(proc);
  return d ? _diasCalendario(d + 'T12:00:00') : 9999;
}

// Horário do último movimento pra exibir junto de "Nova movimentação".
// Publicações de DJEN não têm hora real (vêm com T00:00:00) — nesse caso
// mostra só a data, pra não sugerir uma precisão que não existe.
function formatarHorarioMov(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const temHora = /T(?!00:00:00)/.test(iso);
  const data = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  if (!temHora) return ` · ${data}`;
  const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return ` · ${data} ${hora}`;
}

function _recenciaInfo(proc) {
  const d = proc.movimentos_recentes?.[0]?.data;
  if (!d) return null;
  const dias = Math.floor((Date.now() - new Date(d)) / 86400000);
  if (dias <= 1)  return { cls: 'rec-verde',   label: dias === 0 ? 'Hoje' : 'Ontem' };
  if (dias <= 5)  return { cls: 'rec-azul',    label: `há ${dias}d` };
  if (dias <= 7)  return { cls: 'rec-ambar',   label: `há ${dias}d` };
  if (dias <= 15) return { cls: 'rec-laranja', label: `há ${dias}d` };
  const meses = Math.floor(dias / 30);
  return { cls: 'rec-cinza', label: meses >= 1 ? `há ${meses} ${meses === 1 ? 'mês' : 'meses'}` : `há ${dias}d` };
}

function _sortRecente(a, b) {
  return _ultimaAtividade(b).localeCompare(_ultimaAtividade(a));
}

// Filtro rápido "esta semana" ativado pelo card do dashboard
window._filtroSemana = false;

function verAtualizacoesSemana() {
  window._filtroSemana = true;
  window._filtroSemanaNavegando = true;
  showPage('processos');
  filtrarProcessos();
}

function limparFiltroSemana() {
  window._filtroSemana = false;
  const chip = document.getElementById('chip-semana');
  if (chip) chip.style.display = 'none';
  filtrarProcessos();
}

async function favoritar(event, id) {
  event.stopPropagation();
  const proc = (window._processosDB || []).find(p => p.id === id);
  if (!proc || proc._isShared) return;
  const novoValor = !proc.favorito;
  const { error } = await _supabase.from('processos').update({ favorito: novoValor }).eq('id', id);
  if (error) { showToast('Erro ao salvar favorito: ' + error.message, 'error'); return; }
  proc.favorito = novoValor;
  filtrarProcessos();
}

// Modal de confirmação customizado
let _confirmarResolve = null;

function _confirmar(msg, titulo = 'Confirmar', { textoOk = 'Confirmar', perigo = false, icone = '⚠️' } = {}) {
  return new Promise(resolve => {
    _confirmarResolve = resolve;
    document.getElementById('confirmar-msg').textContent       = msg;
    document.getElementById('confirmar-titulo').textContent    = titulo;
    document.getElementById('confirmar-icon').textContent      = icone;
    const btnOk = document.getElementById('confirmar-btn-ok');
    btnOk.textContent        = textoOk;
    btnOk.style.background   = perigo ? '#dc2626' : '';
    btnOk.style.borderColor  = perigo ? '#dc2626' : '';
    document.getElementById('modal-confirmar').style.display   = 'flex';
  });
}

function _confirmarResolver() {
  document.getElementById('modal-confirmar').style.display = 'none';
  if (_confirmarResolve) { _confirmarResolve(true); _confirmarResolve = null; }
}

function _confirmarRejeitar() {
  document.getElementById('modal-confirmar').style.display = 'none';
  if (_confirmarResolve) { _confirmarResolve(false); _confirmarResolve = null; }
}

// Tempo relativo para datas
function _tempoRelativo(iso) {
  if (!iso) return null;
  const diff = Math.floor((Date.now() - new Date(iso)) / 1000);
  if (diff < 60)    return 'agora mesmo';
  if (diff < 3600)  return `há ${Math.floor(diff / 60)} min`;
  if (diff < 86400) return `há ${Math.floor(diff / 3600)}h`;
  return `há ${Math.floor(diff / 86400)} dia${Math.floor(diff / 86400) > 1 ? 's' : ''}`;
}

// Toast
let toastTimer;
function showToast(msg, tipo) {
  const t = document.getElementById('toast');
  document.getElementById('toast-msg').textContent = msg;
  t.style.background = tipo === 'success' ? '#16a34a' : tipo === 'error' ? '#dc2626' : tipo === 'warning' ? '#d97706' : '';
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.classList.remove('show'); t.style.background = ''; }, 3500);
}

// Mini Calendar
let miniCalDate = new Date();
let _eventosDB  = [];

function buildMiniCal() {
  const grid = document.getElementById('mini-cal-grid');
  const monthNames = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
  document.getElementById('mini-cal-month').textContent = monthNames[miniCalDate.getMonth()] + ' ' + miniCalDate.getFullYear();

  const days = ['D','S','T','Q','Q','S','S'];
  let html = days.map(d => `<div class="cal-day-header">${d}</div>`).join('');

  const first = new Date(miniCalDate.getFullYear(), miniCalDate.getMonth(), 1);
  const last  = new Date(miniCalDate.getFullYear(), miniCalDate.getMonth() + 1, 0);
  const today = new Date();

  const eventoDias = new Set(
    _eventosDB
      .filter(e => {
        const d = new Date(e.data + 'T12:00:00');
        return d.getFullYear() === miniCalDate.getFullYear() && d.getMonth() === miniCalDate.getMonth();
      })
      .map(e => new Date(e.data + 'T12:00:00').getDate())
  );

  const tarefaDias = new Set(
    (_tarefasPrazoDB || [])
      .filter(t => {
        const d = new Date(t.prazo + 'T12:00:00');
        return d.getFullYear() === miniCalDate.getFullYear() && d.getMonth() === miniCalDate.getMonth();
      })
      .map(t => new Date(t.prazo + 'T12:00:00').getDate())
  );

  // Cobranças de honorário em aberto neste mês (mensalidade aparece todo mês)
  const honorDias = {};
  const mesMiniK = `${miniCalDate.getFullYear()}-${String(miniCalDate.getMonth() + 1).padStart(2, '0')}`;
  _honParcelasAte(HonCalc.fimDoMes(mesMiniK + '-01')).forEach(({ p }) => {
    if (p.falta <= 0 || !p.venc.startsWith(mesMiniK)) return;
    const dia = Number(p.venc.slice(8, 10));
    if (honorDias[dia] !== 'vencido') honorDias[dia] = p.situacao === 'vencida' ? 'vencido' : 'pendente';
  });

  for (let i = 0; i < first.getDay(); i++) {
    const d = new Date(first);
    d.setDate(d.getDate() - (first.getDay() - i));
    html += `<div class="cal-day other-month">${d.getDate()}</div>`;
  }

  const ano = miniCalDate.getFullYear();
  const mes = miniCalDate.getMonth();
  for (let d = 1; d <= last.getDate(); d++) {
    const isToday  = ano === today.getFullYear() && mes === today.getMonth() && d === today.getDate();
    const hasEvent  = eventoDias.has(d);
    const hasTarefa = tarefaDias.has(d);
    const honStatus = honorDias[d];
    const moneyBadge = honStatus ? `<span class="cal-day-money${honStatus==='vencido'?' vencido':''}">$</span>` : '';
    html += `<div class="cal-day ${isToday ? 'today' : ''} ${hasEvent ? 'has-event' : ''} ${hasTarefa ? 'has-tarefa' : ''}" onclick="abrirDiaPopover(${ano},${mes},${d},this)">${d}${moneyBadge}</div>`;
  }

  grid.innerHTML = html;
}

function changeCalMonth(dir) {
  miniCalDate.setMonth(miniCalDate.getMonth() + dir);
  buildMiniCal();
  fecharDiaPopover(); // fecha popover ao trocar de mês
}

let _diaSelecionado  = null;
let _eventoEditando  = null; // id do evento em edição no modal-lembrete; null = criando novo

function _eventoPorId(id) { return (_eventosDB || []).find(e => e.id === id); }

// Cobranças de honorário em aberto (a vencer ou vencidas) no dia — os 3
// calendários (mini, expandido e a página Calendário) usam esta mesma regra.
// Devolve { h, p }: h = honorário, p = a cobrança daquele dia (valor que falta,
// situação). Num mensal, cada mês tem a sua.
function _honorariosDoDia(iso) {
  return _honParcelasAte(HonCalc.fimDoMes(iso)).filter(({ p }) => p.venc === iso && p.falta > 0);
}
const _fmtBRL = v => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function abrirDiaPopover(ano, mes, dia, celEl) {
  const pop    = document.getElementById('dia-popover');
  const titulo = document.getElementById('dia-popover-titulo');
  const lista  = document.getElementById('dia-popover-lista');
  if (!pop) return;

  document.querySelectorAll('.cal-day.selecionado').forEach(el => el.classList.remove('selecionado'));
  if (celEl) celEl.classList.add('selecionado');

  _diaSelecionado = { ano, mes, dia };

  const isoDate  = `${ano}-${String(mes + 1).padStart(2,'0')}-${String(dia).padStart(2,'0')}`;
  const dtObj    = new Date(isoDate + 'T12:00:00');
  const nomes    = ['Domingo','Segunda','Terça','Quarta','Quinta','Sexta','Sábado'];
  const meses    = ['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'];
  titulo.textContent = `${nomes[dtObj.getDay()]}, ${dia} de ${meses[mes]}`;

  const tipoLabel = { prazo_processual:'Prazo', audiencia:'Audiência', lembrete:'Lembrete', reuniao:'Reunião' };
  const corTipo   = { prazo_processual:'#ef4444', audiencia:'#3b82f6', lembrete:'#f59e0b', reuniao:'#8b5cf6' };
  const eventos   = (_eventosDB || []).filter(e => e.data === isoDate);
  const tarefas   = [...(_tarefasPrazoDB || []), ...(_tarefasConcluidasCal || [])].filter(t => t.prazo === isoDate);

  const htmlEventos = eventos.map(e => {
    const sh = e.processo_id ? window._sharedSet?.[e.processo_id] : null;
    const tituloEstilo = e.concluido ? 'text-decoration:line-through;opacity:.55' : '';
    return `
    <div data-evento-linha style="display:flex;align-items:flex-start;gap:9px;padding:8px 10px;border-radius:8px;background:var(--gray-50)">
      <button type="button" class="prazo-check ${e.concluido ? 'feito' : ''}" title="${e.concluido ? 'Desmarcar' : 'Marcar como concluído'}"
        onclick="event.stopPropagation();_prazoCheck(this,'evento','${e.id}')" style="margin-top:4px"><i class="ti ti-check"></i></button>
      <div style="width:3px;min-height:34px;border-radius:4px;background:${corTipo[e.tipo] || '#94a3b8'};flex-shrink:0;margin-top:2px"></div>
      <div style="flex:1;min-width:0">
        <div data-evento-titulo style="font-size:12.5px;font-weight:600;color:var(--gray-900);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;${tituloEstilo}">${_esc(e.titulo)}</div>
        <div style="font-size:11px;color:var(--gray-400);margin-top:1px">${tipoLabel[e.tipo] || e.tipo}${e.hora ? ' · ' + e.hora : ''}</div>
        ${sh ? `<div style="font-size:10px;color:#7c3aed;margin-top:2px"><i class="ti ti-handshake" style="font-size:10px"></i> ${_esc(sh.owner_nome)}</div>` : ''}
      </div>
      <div style="display:flex;gap:1px;flex-shrink:0">
        <button onclick="abrirEdicaoEvento(_eventoPorId('${e.id}'))" title="Editar"
          style="background:none;border:none;cursor:pointer;color:var(--gray-400);padding:4px;border-radius:5px"
          onmouseover="this.style.background='var(--gray-200)'" onmouseout="this.style.background='none'"><i class="ti ti-pencil" style="font-size:13px"></i></button>
        <button onclick="excluirEvento('${e.id}')" title="Excluir"
          style="background:none;border:none;cursor:pointer;color:var(--gray-400);padding:4px;border-radius:5px"
          onmouseover="this.style.background='#fee2e2';this.style.color='var(--red)'" onmouseout="this.style.background='none';this.style.color='var(--gray-400)'"><i class="ti ti-trash" style="font-size:13px"></i></button>
      </div>
    </div>`;
  }).join('');

  const htmlTarefas = tarefas.map(t => {
    const concluida = t.coluna === 'concluida';
    const st = _prazoStatus(t.prazo, t.coluna);
    const cor = concluida ? '#1a7a4a' : (st?.nivel === 'fatal' ? '#be123c' : '#dc2626');
    const tituloEstilo = concluida ? 'text-decoration:line-through;opacity:.6' : '';
    return `
    <div data-evento-linha onclick="abrirTarefaPorId('${t.id}','${t.quadro_id || ''}')" style="display:flex;align-items:flex-start;gap:9px;padding:8px 10px;border-radius:8px;background:var(--gray-50);cursor:pointer">
      <button type="button" class="prazo-check ${concluida ? 'feito' : ''}" title="${concluida ? 'Desmarcar' : 'Concluir tarefa'}" onclick="event.stopPropagation();_prazoCheck(this,'tarefa','${t.id}',true)" style="margin-top:4px"><i class="ti ti-check"></i></button>
      <div style="width:3px;min-height:34px;border-radius:4px;background:${cor};flex-shrink:0;margin-top:2px"></div>
      <div style="flex:1;min-width:0">
        <div data-evento-titulo style="font-size:12.5px;font-weight:600;color:var(--gray-900);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;${tituloEstilo}">${_esc(t.titulo)}</div>
        <div style="font-size:11px;color:${concluida ? '#1a7a4a' : 'var(--gray-400)'};margin-top:1px">${concluida ? '✓ Concluída' : 'Tarefa'}</div>
      </div>
    </div>`;
  }).join('');

  // Honorário marcava o dia com "$" mas não aparecia aqui — clicar no dia
  // mostrava "Nenhum compromisso". Agora lista e abre o honorário.
  const honorarios = _honorariosDoDia(isoDate);
  const htmlHonorarios = honorarios.map(({ h, p }) => {
    const vencido = p.situacao === 'vencida';
    const qual = p.rotulo && p.rotulo !== 'À vista' ? ` (${_esc(p.rotulo)})` : '';
    return `
    <div onclick="fecharDiaPopover();abrirEditarHonorario('${h.id}')" style="display:flex;align-items:flex-start;gap:9px;padding:8px 10px;border-radius:8px;background:var(--gray-50);cursor:pointer">
      <span class="prazo-slot" title="Honorário — abra para registrar o pagamento" style="margin-top:4px"><i class="ti ti-currency-dollar"></i></span>
      <div style="width:3px;min-height:34px;border-radius:4px;background:${vencido ? 'var(--red)' : 'var(--green)'};flex-shrink:0;margin-top:2px"></div>
      <div style="flex:1;min-width:0">
        <div style="font-size:12.5px;font-weight:600;color:var(--gray-900);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${_esc(h.cliente_nome || h.descricao || 'Honorário')} — ${_fmtBRL(p.falta)}${p.pago > 0 ? ' (restante)' : ''}</div>
        <div style="font-size:11px;color:${vencido ? 'var(--red)' : 'var(--green)'};margin-top:1px">${vencido ? 'Honorário vencido' : 'Honorário a vencer'}${qual}${h.cliente_nome && h.descricao ? ' · ' + _esc(h.descricao) : ''}</div>
      </div>
    </div>`;
  }).join('');

  lista.innerHTML = (eventos.length || tarefas.length || honorarios.length)
    ? htmlEventos + htmlTarefas + htmlHonorarios
    : `<div style="text-align:center;padding:16px 0;color:var(--gray-300)">
         <i class="ti ti-calendar-off" style="font-size:24px;display:block;margin-bottom:6px"></i>
         <div style="font-size:12px">Nenhum compromisso</div>
       </div>`;

  // Posiciona o popover perto da célula clicada. getBoundingClientRect() dá
  // pixels reais de tela, mas o popover é filho do <body> com zoom (ver
  // dashboard.css) — o left/top que a gente escreve nele é lido ANTES do
  // zoom e escalado de novo ao renderizar, então precisa dividir pelo fator
  // de zoom na hora de escrever, senão a posição amplifica (zoom em cima
  // de zoom) e o popover aparece longe da célula clicada.
  const zoomAtual = parseFloat(getComputedStyle(document.body).zoom) || 1;
  pop.style.display = 'block';
  const rect    = celEl.getBoundingClientRect();
  const popW    = 280 * zoomAtual;
  const popH    = pop.offsetHeight;
  let left      = rect.right + 8;
  // #dia-popover é position:fixed — relativo à JANELA, não ao documento.
  // Não soma window.scrollY aqui (isso seria certo só pra position:absolute);
  // quanto mais rolada a página ao clicar, mais essa soma jogava o popover
  // pra fora da tela, embaixo.
  let top       = rect.top;

  // Se sair pela direita, abre para a esquerda
  if (left + popW > window.innerWidth - 16) left = rect.left - popW - 8;
  // Se sair por baixo, sobe
  if (top + popH > window.innerHeight - 16) top = Math.max(8, rect.bottom - popH);

  pop.style.left = (left / zoomAtual) + 'px';
  pop.style.top  = (top / zoomAtual) + 'px';

  // Fecha ao clicar fora (Esc é tratado pelo listener global de keydown)
  setTimeout(() => document.addEventListener('click', _fecharDiaFora, { once: true }), 50);
}

function _fecharDiaFora(e) {
  // Clique em outro dia: abrirDiaPopover já vai abrir o novo — não fechar aqui
  if (e.target.closest('.cal-day')) return;
  const pop = document.getElementById('dia-popover');
  if (pop && !pop.contains(e.target)) {
    fecharDiaPopover();
  } else if (pop && pop.style.display !== 'none') {
    setTimeout(() => document.addEventListener('click', _fecharDiaFora, { once: true }), 50);
  }
}

function fecharDiaPopover() {
  const pop = document.getElementById('dia-popover');
  if (pop) pop.style.display = 'none';
  document.querySelectorAll('.cal-day.selecionado').forEach(el => el.classList.remove('selecionado'));
}

function abrirNovoEventoDia() {
  fecharDiaPopover();
  if (!_diaSelecionado) return;
  const { ano, mes, dia } = _diaSelecionado;
  const isoDate = `${ano}-${String(mes + 1).padStart(2,'0')}-${String(dia).padStart(2,'0')}`;
  openModal('modal-lembrete');
  const evData = document.getElementById('ev-data');
  if (evData) evData.value = isoDate;
}

function abrirEdicaoEvento(ev) {
  if (!ev) return;
  fecharDiaPopover();
  openModal('modal-lembrete'); // abre em modo "novo" — sobrescrevemos os campos abaixo
  _eventoEditando = ev.id;
  document.getElementById('ev-tipo').value      = ev.tipo || 'lembrete';
  document.getElementById('ev-titulo').value    = ev.titulo || '';
  document.getElementById('ev-data').value      = ev.data || '';
  document.getElementById('ev-urgencia').value  = ev.urgencia || 'baixa';
  document.getElementById('ev-notificar').value = String(ev.notificar_antes ?? 1);
  const procVinculado = ev.processo_id ? (window._processosDB || []).find(p => p.id === ev.processo_id) : null;
  document.getElementById('ev-processo-id').value = ev.processo_id || '';
  if (procVinculado) {
    _mostrarChipProcesso(procVinculado.apelido || procVinculado.nome || procVinculado.numero);
  } else {
    document.getElementById('ev-processo-chip').style.display = 'none';
    document.getElementById('ev-processo-texto').style.display = 'block';
    document.getElementById('ev-processo-texto').value = '';
  }
  document.getElementById('ev-parte').value = ev.nome_parte || '';
  document.querySelector('#modal-lembrete .modal-title').textContent = 'Editar Prazo / Lembrete';
  const btn = document.getElementById('btn-salvar-evento');
  if (btn) btn.innerHTML = '<i class="ti ti-check"></i> Salvar Alterações';
}

// ── CALENDÁRIO EXPANDIDO ────────────────────────────────────────────────────
let _calExpDate    = new Date();
let _calExpView    = 'mes';
let _calExpEventos = [];
let _calExpDiaSel  = null;

const _calCorTipo = {
  prazo_processual: { bg:'#fee2e2', txt:'#b91c1c', border:'#ef4444' },
  audiencia:        { bg:'#dbeafe', txt:'#1d4ed8', border:'#3b82f6' },
  lembrete:         { bg:'#fef9c3', txt:'#a16207', border:'#f59e0b' },
  reuniao:          { bg:'#f3e8ff', txt:'#7c3aed', border:'#8b5cf6' },
};
const _calLabel   = { prazo_processual:'Prazo', audiencia:'Audiência', lembrete:'Lembrete', reuniao:'Reunião' };
const _calMeses   = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
const _calMesesAb = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];

async function abrirCalExp() {
  _calExpDate = new Date(miniCalDate.getFullYear(), miniCalDate.getMonth(), 1);
  _calExpView = 'mes';
  openModal('modal-cal-exp');
  await _calExpCarregar();
  _calExpRender();
}

async function _calExpCarregar() {
  if (!window._user) return;
  const [ini, fim] = _calExpPeriodo();
  const { data } = await _supabase.from('eventos').select('*')
    .gte('data', ini).lte('data', fim).order('data', { ascending: true });
  if (data) _calExpEventos = data;
}

function _calExpPeriodo() {
  const a = _calExpDate.getFullYear(), m = _calExpDate.getMonth();
  if (_calExpView === 'ano') return [`${a}-01-01`, `${a}-12-31`];
  if (_calExpView === 'semana') {
    const ini = new Date(_calExpDate); ini.setDate(ini.getDate() - ini.getDay());
    const fim = new Date(ini); fim.setDate(ini.getDate() + 6);
    return [ini.toISOString().slice(0,10), fim.toISOString().slice(0,10)];
  }
  return [new Date(a,m,1).toISOString().slice(0,10), new Date(a,m+1,0).toISOString().slice(0,10)];
}

function _calExpRender() {
  const a = _calExpDate.getFullYear(), m = _calExpDate.getMonth();
  const titulo = document.getElementById('cal-exp-titulo');
  if (_calExpView === 'mes')    { if (titulo) titulo.textContent = _calMeses[m] + ' ' + a; _buildCalExpMes(); }
  if (_calExpView === 'semana') { _buildCalExpSemana(); }
  if (_calExpView === 'ano')    { if (titulo) titulo.textContent = String(a); _buildCalExpAno(); }
  ['mes','semana','ano'].forEach(v => {
    document.getElementById('cal-exp-btn-'+v)?.classList.toggle('active', v === _calExpView);
  });
}

async function calExpNav(dir) {
  if (_calExpView === 'mes')    _calExpDate.setMonth(_calExpDate.getMonth() + dir);
  if (_calExpView === 'semana') _calExpDate.setDate(_calExpDate.getDate() + dir * 7);
  if (_calExpView === 'ano')    _calExpDate.setFullYear(_calExpDate.getFullYear() + dir);
  await _calExpCarregar();
  _calExpRender();
}

async function setCalExpView(v) {
  _calExpView = v;
  await _calExpCarregar();
  _calExpRender();
}

async function calExpHoje() {
  _calExpDate = new Date();
  await _calExpCarregar();
  _calExpRender();
}

function calExpToggleAno() {
  // Se já está em ano, volta pra mês. Caso contrário abre o seletor de ano.
  if (_calExpView === 'ano') { setCalExpView('mes'); return; }
  const picker = document.getElementById('cal-ano-picker');
  if (!picker) return;
  if (picker.style.display !== 'none') { picker.style.display = 'none'; return; }
  _calAnoPickerBase = _calExpDate.getFullYear() - 5;
  _renderAnoPicker();
  picker.style.display = 'block';
  setTimeout(() => document.addEventListener('click', _fecharAnoPickerFora, { once: true }), 50);
}

let _calAnoPickerBase = new Date().getFullYear() - 5;

function _renderAnoPicker() {
  const grid  = document.getElementById('cal-ano-picker-grid');
  const range = document.getElementById('cal-ano-picker-range');
  if (!grid) return;
  const atual = _calExpDate.getFullYear();
  range.textContent = `${_calAnoPickerBase} – ${_calAnoPickerBase + 11}`;
  grid.innerHTML = Array.from({ length: 12 }, (_, i) => {
    const a = _calAnoPickerBase + i;
    const isAtual = a === atual;
    return `<button onclick="calAnoPickerSelect(${a})"
      style="padding:7px 4px;border:none;border-radius:8px;font-size:13px;font-weight:${isAtual?'700':'500'};
      cursor:pointer;transition:all .12s;
      background:${isAtual?'var(--navy)':'none'};
      color:${isAtual?'var(--white)':'var(--gray-700)'}"
      onmouseover="if(!${isAtual})this.style.background='var(--gray-100)'"
      onmouseout="if(!${isAtual})this.style.background='none'">${a}</button>`;
  }).join('');
}

function calAnoPickerNav(delta) {
  _calAnoPickerBase += delta;
  _renderAnoPicker();
}

async function calAnoPickerSelect(ano) {
  document.getElementById('cal-ano-picker').style.display = 'none';
  _calExpDate.setFullYear(ano);
  if (_calExpView === 'ano') { await _calExpCarregar(); _calExpRender(); return; }
  await _calExpCarregar();
  _calExpRender();
}

function _fecharAnoPickerFora(e) {
  const picker = document.getElementById('cal-ano-picker');
  if (picker && !picker.contains(e.target) && e.target.id !== 'cal-exp-titulo') {
    picker.style.display = 'none';
  } else if (picker && picker.style.display !== 'none') {
    setTimeout(() => document.addEventListener('click', _fecharAnoPickerFora, { once: true }), 50);
  }
}

function calExpNovoEvento() {
  const lemEl = document.getElementById('modal-lembrete');
  if (lemEl) lemEl.style.zIndex = '400';
  openModal('modal-lembrete');
  if (_calExpDiaSel) {
    const el = document.getElementById('ev-data');
    if (el) el.value = _calExpDiaSel;
  }
}

function _calExpEvHtml(ev, compact) {
  const c = _calCorTipo[ev.tipo] || { bg:'#f3f4f6', txt:'#6b7280', border:'#9ca3af' };
  const risco = ev.concluido ? 'text-decoration:line-through;opacity:.55;' : '';
  if (compact) {
    return `<span class="cal-exp-ev" style="${risco}background:${c.bg};color:${c.txt};border-left-color:${c.border}"
      onclick="event.stopPropagation()" title="${_esc(ev.titulo)}${ev.concluido ? ' (concluído)' : ''}">${_esc(ev.titulo)}</span>`;
  }
  return `<div class="cal-exp-sev" style="background:${c.bg};border-left-color:${c.border}">
    <div class="cal-exp-sev-titulo" style="${risco}color:${c.txt}">${_esc(ev.titulo)}</div>
    ${ev.hora ? `<div class="cal-exp-sev-hora">${ev.hora}</div>` : ''}
    <div class="cal-exp-sev-hora">${_calLabel[ev.tipo] || ev.tipo}</div>
  </div>`;
}

function _buildCalExpMes() {
  const body = document.getElementById('cal-exp-body');
  const a = _calExpDate.getFullYear(), m = _calExpDate.getMonth();
  const today = new Date();
  const first = new Date(a, m, 1), last = new Date(a, m+1, 0);
  const dias = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];

  let html = `<div class="cal-exp-mes-grid">`;
  html += dias.map(d => `<div class="cal-exp-dh">${d}</div>`).join('');

  // Dias do mês anterior
  for (let i = 0; i < first.getDay(); i++) {
    const d = new Date(first); d.setDate(d.getDate() - (first.getDay() - i));
    html += `<div class="cal-exp-day other-month"><div class="cal-exp-day-num"><span>${d.getDate()}</span></div></div>`;
  }

  // Dias do mês atual
  for (let d = 1; d <= last.getDate(); d++) {
    const iso = `${a}-${String(m+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    const isToday = a===today.getFullYear() && m===today.getMonth() && d===today.getDate();
    const evs = _calExpEventos.filter(e => e.data === iso);
    const visiveis = evs.slice(0, 3), extra = evs.length - 3;
    const hons = _honorariosDoDia(iso);
    const honHtml = hons.map(({ h, p }) => { const v = p.situacao === 'vencida'; return `<div class="cal-exp-ev" style="background:${v?'var(--red-light)':'var(--green-light)'};color:${v?'var(--red)':'var(--green)'};border-left:3px solid ${v?'var(--red)':'var(--green)'}" onclick="event.stopPropagation();abrirEditarHonorario('${h.id}')">
      <i class="ti ti-cash" style="font-size:10px"></i> ${_esc(h.descricao.substring(0,22))}
    </div>`; }).join('');
    html += `<div class="cal-exp-day${isToday?' today':''}" onclick="calExpClickDia('${iso}')">
      <div class="cal-exp-day-num">
        <span>${d}</span>
        <button class="cal-exp-add-btn" onclick="event.stopPropagation();calExpNoDia('${iso}')">+</button>
      </div>
      ${visiveis.map(e => _calExpEvHtml(e, true)).join('')}
      ${honHtml}
      ${extra > 0 ? `<div class="cal-exp-more" onclick="event.stopPropagation();calExpClickDia('${iso}')">+${extra} mais</div>` : ''}
    </div>`;
  }
  html += `</div>`;
  body.innerHTML = html;
}

function _buildCalExpSemana() {
  const body = document.getElementById('cal-exp-body');
  const today = new Date();
  const dom = new Date(_calExpDate); dom.setDate(_calExpDate.getDate() - _calExpDate.getDay());
  const titulo = document.getElementById('cal-exp-titulo');
  const fmt = d => d.toLocaleDateString('pt-BR', { day:'2-digit', month:'short' });
  const fim = new Date(dom); fim.setDate(dom.getDate() + 6);
  if (titulo) titulo.textContent = fmt(dom) + ' – ' + fmt(fim);

  let html = `<div class="cal-exp-semana-grid">`;
  const dnames = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
  for (let i = 0; i < 7; i++) {
    const d = new Date(dom); d.setDate(dom.getDate() + i);
    const iso = d.toISOString().slice(0,10);
    const isToday = d.toDateString() === today.toDateString();
    const evs = _calExpEventos.filter(e => e.data === iso);
    html += `<div class="cal-exp-scol${isToday?' today':''}">
      <div class="cal-exp-scol-header">
        <div class="s-dname">${dnames[d.getDay()]}</div>
        <div class="s-dnum${isToday?' today':''}">${d.getDate()}</div>
      </div>
      <div class="cal-exp-scol-eventos" onclick="calExpNoDia('${iso}')">
        ${evs.length ? evs.map(e => _calExpEvHtml(e, false)).join('') : ''}
      </div>
    </div>`;
  }
  html += `</div>`;
  body.innerHTML = html;
}

function _buildCalExpAno() {
  const body = document.getElementById('cal-exp-body');
  const a = _calExpDate.getFullYear(), today = new Date();
  let html = `<div class="cal-exp-ano-grid">`;
  for (let m = 0; m < 12; m++) {
    const first = new Date(a, m, 1), last = new Date(a, m+1, 0);
    let mini = `<div class="cal-exp-ano-mini">`;
    mini += ['D','S','T','Q','Q','S','S'].map(d => `<div class="cal-exp-ano-dh">${d}</div>`).join('');
    for (let i = 0; i < first.getDay(); i++) mini += `<div class="cal-exp-ano-d other-m"></div>`;
    for (let d = 1; d <= last.getDate(); d++) {
      const iso = `${a}-${String(m+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
      const isToday = a===today.getFullYear() && m===today.getMonth() && d===today.getDate();
      const hasEv   = _calExpEventos.some(e => e.data === iso);
      mini += `<div class="cal-exp-ano-d${isToday?' today':''}${hasEv?' has-ev':''}">${d}</div>`;
    }
    mini += `</div>`;
    html += `<div class="cal-exp-ano-mes" onclick="calExpClickMes(${m})">
      <div class="cal-exp-ano-mes-titulo">${_calMesesAb[m]}</div>
      ${mini}
    </div>`;
  }
  html += `</div>`;
  body.innerHTML = html;
}

async function calExpClickMes(m) {
  _calExpDate.setMonth(m);
  await setCalExpView('mes');
}

function calExpClickDia(iso) {
  _calExpDiaSel = iso;
  // Mostra popover ou destaca o dia — por ora só define seleção
}

function calExpNoDia(iso) {
  _calExpDiaSel = iso;
  // Mantém o calendário aberto por baixo — eleva o lembrete acima dele
  const lemEl = document.getElementById('modal-lembrete');
  if (lemEl) lemEl.style.zIndex = '400';
  openModal('modal-lembrete');
  const el = document.getElementById('ev-data');
  if (el) el.value = iso;
}

// Full Calendar
let fullCalDate = new Date();

const _tipoEvtCls = {
  prazo_processual: 'event-prazo',
  audiencia:        'event-audiencia',
  lembrete:         'event-lembrete',
  reuniao:          'event-reuniao',
};

function buildFullCal() {
  const monthNames = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
  document.getElementById('full-cal-month').textContent = monthNames[fullCalDate.getMonth()] + ' ' + fullCalDate.getFullYear();

  const grid = document.getElementById('full-cal-grid');
  const dayNames = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
  let html = dayNames.map(d => `<div class="fcal-header">${d}</div>`).join('');

  const first = new Date(fullCalDate.getFullYear(), fullCalDate.getMonth(), 1);
  const last  = new Date(fullCalDate.getFullYear(), fullCalDate.getMonth() + 1, 0);
  const today = new Date();

  const eventosPorDia = {};
  for (const e of _eventosDB) {
    const d = new Date(e.data + 'T12:00:00');
    if (d.getFullYear() === fullCalDate.getFullYear() && d.getMonth() === fullCalDate.getMonth()) {
      const day = d.getDate();
      if (!eventosPorDia[day]) eventosPorDia[day] = [];
      eventosPorDia[day].push(e);
    }
  }

  const tarefasPorDia = {};
  for (const t of [...(_tarefasPrazoDB || []), ...(_tarefasConcluidasCal || [])]) {
    const d = new Date(t.prazo + 'T12:00:00');
    if (d.getFullYear() === fullCalDate.getFullYear() && d.getMonth() === fullCalDate.getMonth()) {
      const day = d.getDate();
      if (!tarefasPorDia[day]) tarefasPorDia[day] = [];
      tarefasPorDia[day].push(t);
    }
  }

  for (let i = 0; i < first.getDay(); i++) {
    const d = new Date(first);
    d.setDate(d.getDate() - (first.getDay() - i));
    html += `<div class="fcal-day other-month"><div class="fcal-day-num">${d.getDate()}</div></div>`;
  }

  // Teto de pílulas por dia — sem isso um dia com muitos compromissos
  // (comum pra quem tem centenas de processos) esticava a linha inteira da
  // semana e empurrava as outras pra baixo, dando a impressão de que o dia
  // "sumiu". Acima do teto, mostra "+N mais" e o resto fica no popover do dia.
  const LIMITE_DIA = 3;

  for (let d = 1; d <= last.getDate(); d++) {
    const isToday = fullCalDate.getFullYear() === today.getFullYear() &&
                    fullCalDate.getMonth() === today.getMonth() && d === today.getDate();
    const events      = eventosPorDia[d] || [];
    const tarefasDia  = tarefasPorDia[d] || [];
    const isoDia      = `${fullCalDate.getFullYear()}-${String(fullCalDate.getMonth() + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const honsDia     = _honorariosDoDia(isoDia);
    const total       = events.length + tarefasDia.length + honsDia.length;

    const itensHtml = [
      ...events.map(e => `<div class="fcal-event ${_tipoEvtCls[e.tipo] || 'event-lembrete'}">${e.concluido ? '<i class="ti ti-circle-check" style="font-size:9px;margin-right:2px"></i>' : ''}<span style="${e.concluido ? 'text-decoration:line-through;opacity:.6' : ''}">${_esc(e.titulo)}</span></div>`),
      ...tarefasDia.map(t => {
        const concluida = t.coluna === 'concluida';
        const st = _prazoStatus(t.prazo, t.coluna);
        const nivelCls = concluida ? 'concluida' : (st?.nivel || 'baixo');
        const icone = concluida ? 'ti-circle-check' : 'ti-checklist';
        const tituloEstilo = concluida ? 'text-decoration:line-through' : '';
        return `<div class="fcal-event event-tarefa event-tarefa-${nivelCls}"><i class="ti ${icone}" style="font-size:9px;margin-right:2px"></i><span style="${tituloEstilo}">${_esc(t.titulo)}</span></div>`;
      }),
      ...honsDia.map(({ h, p }) => `<div class="fcal-event event-honorario${p.situacao === 'vencida' ? ' vencido' : ''}"><span class="fcal-money">$</span><span>${_esc(h.cliente_nome || h.descricao || 'Honorário')} · ${_fmtBRL(p.falta)}</span></div>`),
    ].slice(0, LIMITE_DIA).join('');
    const maisHtml = total > LIMITE_DIA ? `<div class="fcal-event fcal-mais">+${total - LIMITE_DIA} mais</div>` : '';

    html += `<div class="fcal-day ${isToday ? 'today' : ''}" onclick="abrirDiaPopover(${fullCalDate.getFullYear()},${fullCalDate.getMonth()},${d},this)"><div class="fcal-day-num">${d}</div>${itensHtml}${maisHtml}</div>`;
  }

  grid.innerHTML = html;
  renderizarEsteMes();
}

function changeFCalMonth(dir) {
  fullCalDate.setMonth(fullCalDate.getMonth() + dir);
  carregarEventos();
}

// Init
buildMiniCal();

// ── BUSCA UNIFICADA ────────────────────────────────────────────────────

let _tipoBusca = 'numero';
let _abaAtiva  = 'numero'; // 'numero' | 'advogado'

function selecionarAbaBusca(aba, btn) {
  _abaAtiva = aba;
  document.querySelectorAll('.busca-tab').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');

  document.getElementById('busca-aba-numero').style.display   = aba === 'numero'   ? '' : 'none';
  document.getElementById('busca-aba-advogado').style.display = aba === 'advogado' ? '' : 'none';

  if (aba === 'advogado') {
    const hoje = new Date().toISOString().slice(0, 10);
    const ini  = document.getElementById('modal-dje-inicio');
    const fim  = document.getElementById('modal-dje-fim');
    if (ini && !ini.value) ini.value = new Date(new Date().getFullYear() + '-01-01').toISOString().slice(0, 10);
    if (fim && !fim.value) fim.value = hoje;
    document.getElementById('modal-dje-query')?.focus();
  }
}

// Área do direito é PALPITE: DataJud e DJEN não informam. O advogado corrige em
// "Editar dados" e nenhuma sincronização regrava. Sinais, do mais confiável pro
// menos: ramo da Justiça (dígito J do número CNJ), classe, órgão julgador — só
// quando especializado ("Vara Cível e Criminal", "Juizado Especial Cível e
// Criminal" e "Vara da Fazenda Pública" não dizem a área) — e assuntos.
// Palavra inteira e sem acento: "Penalidades" e "Cláusula Penal" não são crime,
// "Reclamação" do STF/STJ não é trabalhista. Classe cível nunca vira Criminal.
// Mesma regra em lib/sync-comum.js (detectarArea) — mudar nas duas.
function _detectarArea({ tribunal, classe, orgao, assuntos, numero } = {}) {
  const sem = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
  const t = sem(tribunal).replace(/[^A-Z0-9]/g, '');
  const c = sem(classe), o = sem(orgao);
  const a = sem([assuntos].flat(Infinity).map(x => (typeof x === 'string' ? x : x?.nome)).filter(Boolean).join(' | '));
  const dig = String(numero || '').replace(/\D/g, '');
  const j = dig.length === 20 ? dig[13] : '';

  // Justiça do Trabalho (J=5) e Militar (J=7 federal, J=9 estadual — só julga crime).
  // Lista fechada dos TJM: "TJM" como prefixo pegaria TJMG, TJMS, TJMT e TJMA.
  if (j === '5' || /^(TRT\d*|TST)$/.test(t)) return 'Trabalhista';
  if (j === '7' || j === '9' || /^(STM|TJMSP|TJMMG|TJMRS)$/.test(t)) return 'Criminal';

  const classeCivel = /\bCIVE(L|IS)\b/.test(c);
  if (/ACIDENT/.test(c) && /TRABALH/.test(c)) return 'Previdenciário';   // acidentária na Justiça comum = INSS
  if (/TRABALH/.test(c)) return 'Trabalhista';
  if (!classeCivel && /CRIMIN|\bCRIMES?\b|\bPENA(L|IS)?\b|INQUERITO|FLAGRANTE|TERMO CIRCUNSTANCIADO|SENTIDO ESTRITO|\bJURI\b|\bPRISAO\b|HABEAS CORPUS|MEDIDAS PROTETIVAS/.test(c)) return 'Criminal';
  if (/FAMILIA|DIVORCI|ALIMENTOS|\bGUARDA\b|ADOCAO|UNIAO ESTAVEL|PATERNIDADE|CURATELA|INTERDICAO|VISITAS/.test(c)) return 'Família';
  if (/FISCAL|TRIBUT/.test(c)) return 'Tributário';
  if (/PREVIDENCI|APOSENTAD|\bINSS\b/.test(c)) return 'Previdenciário';

  // Órgão julgador só conta quando aponta UMA área (vara mista não diz nada)
  const doOrgao = new Set();
  if (/\bCIVE(L|IS)\b/.test(o)) doOrgao.add('Cível');
  if (/CRIMIN|\bJURI\b|EXECUC(AO|OES) PENA|VIOLENCIA DOMESTICA|ENTORPECENTES|TOXICOS|AUDITORIA MILITAR/.test(o)
      || (t === 'STJ' && /\b(QUINTA|SEXTA) TURMA\b|TERCEIRA SECAO/.test(o))) doOrgao.add('Criminal');
  if (/FAMILIA|SUCESSOES/.test(o) && !/VIOLENCIA DOMESTICA/.test(o)) doOrgao.add('Família');
  if (/EXECUC(AO|OES) FISCA/.test(o) && !/FAZENDA/.test(o)) doOrgao.add('Tributário');
  if (/PREVIDENCI|ACIDENTES? D[OE] TRABALHO/.test(o)) doOrgao.add('Previdenciário');
  const orgaoUnico = doOrgao.size === 1 ? [...doOrgao][0] : null;
  if (orgaoUnico && orgaoUnico !== 'Cível' && !(orgaoUnico === 'Criminal' && classeCivel)) return orgaoUnico;

  const porAssunto = [
    ['Família',        /ALIMENTOS|DIVORCI|\bGUARDA\b(?! MUNICIPAL)|UNIAO ESTAVEL|PATERNIDADE|ADOCAO|PARTILHA|REGIME DE BENS|VISITAS|PODER FAMILIAR|INVENTARIO|SUCESSOES/],
    ['Previdenciário', /PREVIDENCI(?!A (PRIVADA|COMPLEMENTAR))|APOSENTADORIA|AUXILIO[- ](DOENCA|ACIDENTE|POR INCAPACIDADE|RECLUSAO)|BENEFICIO ASSISTENCIAL|\bLOAS\b|\bBPC\b|PENSAO POR MORTE|SALARIO[- ]MATERNIDADE|\bINSS\b/],
    ['Tributário',     /TRIBUT|IMPOSTO|\b(ICMS|IPTU|IPVA|ISSQN|ISS|ITBI|ITCMD|IRPF|IRPJ|COFINS)\b|DIVIDA ATIVA/],
    ['Criminal',       /\bCRIMES?\b|TRAFICO DE DROGAS|\bROUBO|\bFURTO|HOMICIDIO|ESTELIONATO|LESAO CORPORAL|RECEPTACAO|ESTUPRO|VIOLENCIA DOMESTICA|MARIA DA PENHA|CONTRAVENC|ORGANIZACAO CRIMINOSA|LAVAGEM DE DINHEIRO/],
  ];
  for (const [area, re] of porAssunto) {
    if (area === 'Criminal' && (classeCivel || doOrgao.has('Cível'))) continue;
    if (re.test(a)) return area;
  }
  return 'Cível';
}

async function buscarAdvogadoDJEN() {
  const rawQuery   = document.getElementById('modal-dje-query')?.value.trim();
  const ufSelecionada = document.getElementById('modal-dje-uf')?.value || '';
  const dataInicio = document.getElementById('modal-dje-inicio')?.value || new Date(new Date().getFullYear() + '-01-01').toISOString().slice(0, 10);
  const dataFim    = document.getElementById('modal-dje-fim')?.value    || new Date().toISOString().slice(0, 10);

  if (!rawQuery) {
    const oabPerfil = window._user?.user_metadata?.oab || '';
    if (!oabPerfil) {
      showToast('Cadastre sua OAB nas configurações para buscar no DJEN.', 'warning');
      closeModal('modal-busca-tribunal');
      showPage('configuracoes');
      setTimeout(() => document.getElementById('oab-add-uf')?.focus(), 400);
      return;
    }
    showToast('Informe OAB ou nome do advogado.');
    return;
  }

  const titulo    = document.getElementById('modal-djen-titulo');
  const lista     = document.getElementById('modal-djen-resultados');
  titulo.textContent = 'Buscando…';
  lista.innerHTML    = '<div style="text-align:center;padding:20px;color:var(--gray-400)"><i class="ti ti-loader-2" style="animation:spin .8s linear infinite;font-size:22px"></i></div>';

  // Cada entrada pode ser "DF 59360" ou só "59360" (usa UF do dropdown)
  const entradas = rawQuery.split(',').map(s => s.trim()).filter(Boolean);
  const oabsParsadas = entradas.map(e => {
    let n = _normalizarOAB(e);
    // Se não tem UF no texto mas há UF selecionada, tenta compor com a UF
    if (!n && ufSelecionada && /^\d{3,6}$/.test(e.trim())) n = `${ufSelecionada}${e.trim()}`;
    return n ? _parsearOAB(n) : null;
  }).filter(Boolean);
  const isOAB = oabsParsadas.length > 0;
  const label = isOAB ? oabsParsadas.map(o => `${o.uf} ${o.num}`).join(', ') : rawQuery;

  try {
    const PAGE_SIZE = 100;
    const base = { dataDisponibilizacaoInicio: dataInicio, dataDisponibilizacaoFim: dataFim, pagina: 1, itensPorPagina: PAGE_SIZE };

    // O DJEN limita 20 requisições/minuto por IP (mesmo limite documentado em
    // lib/djen-cadernos.js pro cron). Antes disparava todas as páginas em
    // paralelo via Promise.all — uma OAB grande (ex: 1500+ publicações, 10
    // páginas) já usava boa parte da cota sozinha, e uma segunda busca logo
    // em seguida estourava o limite. A resposta negada virava silenciosamente
    // "zero resultados" (sem erro nenhum), e a tela ficava em branco sem
    // explicação. Agora: espaça os pedidos (~3,5s, fica em ~17/min de folga)
    // e avisa claramente quando alguma página falha, em vez de esconder.
    let houveFalha = false;
    const _fetchDJEN = async (params) => {
      _marcarUsoDjen();
      const r = await fetch(`${DJEN_API}?${new URLSearchParams(params)}`);
      if (!r.ok) { houveFalha = true; return { items: [], count: 0 }; }
      return r.json();
    };
    const _fetchDJENEspacado = async (params, indice) => {
      if (indice > 0) await new Promise(res => setTimeout(res, 3500));
      return _fetchDJEN(params);
    };

    const paramsIniciais = isOAB
      ? oabsParsadas.map(oab => ({ ...base, numeroOab: oab.num, ufOab: oab.uf }))
      : [{ ...base, nomeAdvogado: rawQuery, ...(ufSelecionada ? { ufOab: ufSelecionada } : {}) }];

    const resultados = [];
    for (let i = 0; i < paramsIniciais.length; i++) {
      if (i > 0) titulo.textContent = `Buscando… (${i} de ${paramsIniciais.length})`;
      resultados.push(await _fetchDJENEspacado(paramsIniciais[i], i));
    }
    const vistos = new Set();
    let items = resultados.flatMap(r => r.items || []).filter(item => { if (vistos.has(item.id)) return false; vistos.add(item.id); return true; });
    const total = resultados.reduce((s, r) => s + (r.count || 0), 0);

    // Paginação: busca as páginas restantes se houver mais resultados, uma de cada vez
    if (total > items.length) {
      const numPaginas = Math.min(Math.ceil(total / PAGE_SIZE), 10); // máx 10 páginas (1000 resultados)
      const paramsExtras = [];
      for (let pg = 2; pg <= numPaginas; pg++) {
        if (isOAB) {
          oabsParsadas.forEach(oab => paramsExtras.push({ ...base, pagina: pg, numeroOab: oab.num, ufOab: oab.uf }));
        } else {
          paramsExtras.push({ ...base, pagina: pg, nomeAdvogado: rawQuery, ...(ufSelecionada ? { ufOab: ufSelecionada } : {}) });
        }
      }
      for (let i = 0; i < paramsExtras.length; i++) {
        titulo.textContent = `Carregando mais resultados (${items.length} de ${total})…`;
        const r = await _fetchDJENEspacado(paramsExtras[i], i + 1); // +1: já esperou antes da 1ª extra também
        const novos = (r.items || []).filter(item => { if (vistos.has(item.id)) return false; vistos.add(item.id); return true; });
        items = [...items, ...novos];
      }
    }

    if (houveFalha) {
      showToast('O DJEN recusou parte das páginas (limite de requisições por minuto) — os resultados abaixo podem estar incompletos. Espere 1 minuto e busque de novo pra conferir.', 'warning');
    }

    items.sort((a, b) => (b.data_disponibilizacao || '').localeCompare(a.data_disponibilizacao || ''));

    if (!items.length) {
      titulo.textContent = `Nenhuma publicação encontrada para "${label}" no período`;
      lista.innerHTML = `<div style="text-align:center;padding:24px;color:var(--gray-400);font-size:13px">
        <i class="ti ti-mood-empty" style="font-size:28px;display:block;margin-bottom:8px;opacity:.4"></i>
        Tente ampliar o período ou verificar o formato da OAB.
      </div>`;
      return;
    }

    titulo.textContent = `${items.length} publicação(ões)${total > items.length ? ` de ${total}` : ''}`;

    const stripHtml2 = h => h.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '').replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const fmt2 = iso => iso ? new Date(iso + 'T12:00:00').toLocaleDateString('pt-BR') : '';
    const PADRAO_PROC = /\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}/g;

    window._djeResultados = items.map(item => {
      const textoLimpo   = stripHtml2(item.texto || '');
      const processoMask = item.numeroprocessocommascara || '';
      const numerosExtras = [...new Set((textoLimpo.match(PADRAO_PROC) || []))];
      const processos    = processoMask ? [processoMask, ...numerosExtras.filter(n => n !== processoMask)] : numerosExtras;
      const tipoDecisao  = _extrairTipoDecisao(textoLimpo);
      // Extrai partes via destinatarios (polo A = ativo/cliente, P/R = passivo/contrário)
      const parteAtiva   = item.destinatarios?.find(d => ['A','AT','ATIVO'].includes((d.polo||'').toUpperCase()));
      const partePassiva = item.destinatarios?.find(d => ['P','R','PA','RE','PASSIVO'].includes((d.polo||'').toUpperCase()));
      const partes       = { cliente: parteAtiva?.nome || null, contrario: partePassiva?.nome || null };
      const matches      = processos.map(_acharPorNumero).filter(Boolean);
      return { ...item, textoLimpo, processos, tipoDecisao, partes, matches };
    });

    window._djeResultados = _deduplicarDJe(window._djeResultados);

    // Salva automaticamente as publicações de processos já cadastrados — o usuário
    // roda essa busca manualmente como substituto do cron, então o resultado já
    // precisa cair na timeline e acender a notificação sem precisar clicar em nada.
    let qtdAutoSalvas = 0;
    for (const doc of window._djeResultados) {
      if (!doc.matches.length) continue;
      const resultado = await _salvarMovimentoDJe(doc, doc.matches[0]);
      doc._autoSave = resultado.status;
      if (resultado.status === 'salvo') qtdAutoSalvas++;
    }
    if (qtdAutoSalvas > 0) {
      await carregarProcessos();
      showToast(`✓ ${qtdAutoSalvas} processo(s) atualizado(s) automaticamente com publicações do DJEN.`, 'success');
    }

    // semCadastro é 1 linha por PUBLICAÇÃO — um processo pode ter várias
    // (despacho, decisão, intimação...). O rótulo mostra processo distinto,
    // senão "347 processos não cadastrados" exagerava pra um advogado com
    // poucos processos mas muita publicação em cada um.
    const semCadastro = window._djeResultados.filter(d => !d.matches.length && d.processos[0]);
    const distintosSemCadastro = new Set(semCadastro.map(d => _digitos(d.processos[0]))).size;
    let html = distintosSemCadastro > 1 ? `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:4px 2px 10px">
        <span style="font-size:12px;color:var(--gray-500)">${distintosSemCadastro} processo(s) não cadastrado(s)${semCadastro.length !== distintosSemCadastro ? ` (${semCadastro.length} publicações)` : ''}</span>
        <button class="btn-primary btn-destaque-pulse" style="font-size:11px;padding:5px 14px" onclick="importarTodosDJe()">
          <i class="ti ti-download"></i> Importar todos
        </button>
      </div>` : '';

    html += window._djeResultados.map((doc, i) => {
      const numPrincipal = _esc(doc.processos[0] || '');
      const dataFmt      = fmt2(doc.data_disponibilizacao);
      const orgao        = _esc((doc.nomeOrgao || '').slice(0, 60));
      const link         = _hrefExterno(doc.link);
      const temMatch     = doc.matches.length > 0;
      const semNumero    = !numPrincipal;
      const badgePubs    = (doc._pubCount || 1) > 1
        ? `<span style="font-size:10px;font-weight:600;padding:1px 7px;border-radius:8px;background:#fef3c7;color:#92400e;white-space:nowrap">${doc._pubCount} publicações</span>`
        : '';

      const badgeTipo = `<span style="font-size:10px;font-weight:700;padding:1px 7px;border-radius:8px;background:${temMatch ? '#dcfce7;color:#166534' : '#e8edf5;color:var(--gray-800)'};white-space:nowrap">${temMatch ? '✓ No sistema' : _esc(doc.tipoComunicacao || 'PUBLICAÇÃO')}</span>`;
      const badgeDecisao = doc.tipoDecisao ? `<span style="font-size:10px;padding:1px 6px;border-radius:8px;background:#f3f4f6;color:var(--gray-500)">${_esc(doc.tipoDecisao)}</span>` : '';

      // Card compacto para processos já no sistema
      if (temMatch) {
        return `<div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:8px 12px;display:flex;align-items:center;gap:10px">
          <div style="flex:1;min-width:0">
            <div style="display:flex;align-items:center;gap:6px;margin-bottom:2px">${badgeTipo}${badgeDecisao}${badgePubs}
              <span style="font-size:10px;color:var(--gray-400);margin-left:auto;white-space:nowrap">${dataFmt} · ${_esc(doc.siglaTribunal || '')}</span>
            </div>
            <div style="font-size:12px;font-weight:600;color:var(--navy);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${numPrincipal || 'sem número'}${doc.processos.length > 1 ? ` <span style="color:var(--gray-400);font-weight:400">+${doc.processos.length-1}</span>` : ''}</div>
            ${orgao ? `<div style="font-size:10px;color:var(--gray-500);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${orgao}</div>` : ''}
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
            ${doc._autoSave === 'salvo'
              ? `<span style="font-size:11px;font-weight:600;color:var(--green);white-space:nowrap"><i class="ti ti-check"></i> Salvo automaticamente</span>`
              : doc._autoSave === 'erro'
                ? `<button class="btn-primary" style="font-size:11px;padding:4px 10px;white-space:nowrap" onclick="salvarAtualizacaoDJe(${i},'${doc.matches[0].id}',this)"><i class="ti ti-refresh"></i> Tentar de novo</button>`
                : `<span style="font-size:11px;color:var(--gray-400);white-space:nowrap"><i class="ti ti-check"></i> Já atualizado</span>`}
            <button class="btn-secondary" style="font-size:11px;padding:4px 8px" onclick="abrirProcesso('${doc.matches[0].id}')"><i class="ti ti-arrow-right"></i></button>
            ${link ? `<a href="${link}" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;font-size:11px;color:var(--gray-400);padding:4px 6px;text-decoration:none" title="DJEN"><i class="ti ti-external-link"></i></a>` : ''}
          </div>
        </div>`;
      }

      // Card expandido para processos novos (não cadastrados)
      const segredo = doc.partes?.cliente?.length <= 2;
      const clienteHtml = segredo
        ? `<div style="background:#fffbeb;border:1px solid #fcd34d;border-radius:6px;padding:6px 10px;margin:6px 0">
             <div style="font-size:10px;font-weight:700;color:#92400e;margin-bottom:4px"><i class="ti ti-lock" style="font-size:10px"></i> Segredo de Justiça</div>
             <input id="dje-cliente-manual-${i}" type="text" class="form-input" placeholder="Nome do cliente" style="font-size:11px;padding:5px 9px">
           </div>`
        : (doc.partes?.cliente ? `<div style="font-size:11px;color:var(--gray-700);margin:3px 0"><b>Cliente:</b> ${_esc(doc.partes.cliente)}${doc.partes.contrario ? ` · <b>vs</b> ${_esc(doc.partes.contrario)}` : ''}</div>` : '');
      const preview = semNumero ? '' : _escTextoHtml(doc.textoLimpo.slice(0, 110) + (doc.textoLimpo.length > 110 ? '…' : ''));

      return `<div style="background:var(--gray-50);border:1px solid var(--gray-200);border-radius:8px;padding:10px 12px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;gap:8px">
          <div style="display:flex;align-items:center;gap:5px">${badgeTipo}${badgeDecisao}${badgePubs}</div>
          <span style="font-size:10px;color:var(--gray-400);white-space:nowrap">${dataFmt} · ${_esc(doc.siglaTribunal || '')}</span>
        </div>
        <div style="font-size:12px;font-weight:600;color:var(--navy)">${numPrincipal || '<span style="color:var(--gray-400);font-style:italic">Sem número</span>'}${doc.processos.length > 1 ? ` <span style="color:var(--gray-400);font-weight:400;font-size:11px">+${doc.processos.length-1}</span>` : ''}</div>
        ${orgao ? `<div style="font-size:10px;color:var(--gray-500);margin-top:1px">${orgao}</div>` : ''}
        ${clienteHtml}
        ${preview ? `<div style="font-size:11px;color:var(--gray-500);margin-top:5px;line-height:1.5;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical">${preview}</div>` : ''}
        <div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">
          ${numPrincipal ? `<button class="btn-secondary" style="font-size:11px;padding:4px 10px" onclick="importarProcessoDJe(${i})"><i class="ti ti-plus"></i> Importar</button>` : ''}
          ${link ? `<a href="${link}" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;gap:3px;font-size:11px;color:var(--gray-400);padding:4px 6px;text-decoration:none"><i class="ti ti-external-link" style="font-size:11px"></i> DJEN</a>` : ''}
        </div>
      </div>`;
    }).join('');

    lista.innerHTML = html;

  } catch(e) {
    titulo.textContent = '';
    lista.innerHTML = `<div style="color:var(--red);font-size:13px;padding:10px">❌ ${_esc(e.message || 'Erro ao acessar o DJEN.')}</div>`;
  }
}

const BUSCA_CONFIG = {
  numero:   { label: 'Número do processo (CNJ)', placeholder: '0000000-00.0000.0.00.0000\nPara vários, cole um por linha', hint: 'O tribunal é detectado automaticamente. Para vários, cole um número por linha.', tribunal: false, uf: false },
  oab:      { label: 'Número da OAB',            placeholder: 'Ex: 12345',       hint: 'Mais preciso que busca por nome — evita homônimos. Informe só o número e selecione UF e tribunal.', tribunal: true, uf: true  },
  advogado: { label: 'Nome do advogado',          placeholder: 'Ex: João Silva',  hint: 'Resultados ordenados por mais recente. Use todas as palavras do nome. Para busca exata sem homônimos, prefira a aba OAB.', tribunal: true, uf: false },
  cliente:  { label: 'Nome do cliente / parte',   placeholder: 'Ex: Empresa XYZ Ltda', hint: 'Resultados ordenados por mais recente. Use nome completo para evitar resultados genéricos.', tribunal: true, uf: false },
  cpf:      { label: 'CPF ou CNPJ',              placeholder: 'Somente números', hint: 'Selecione o tribunal para buscar.',                       tribunal: true,  uf: false },
};

function selecionarTipoBusca(tipo, btn) {
  _tipoBusca = tipo;
  document.querySelectorAll('.busca-tab').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');

  const cfg       = BUSCA_CONFIG[tipo];
  const inputArea = document.getElementById('busca-input-area');
  const inputEl   = document.getElementById('busca-input');

  document.getElementById('busca-label').textContent            = cfg.label;
  if (inputEl) {
    inputEl.placeholder  = cfg.placeholder;
    inputEl.value        = '';
    inputEl.style.height = '62px';
    inputEl.style.fontFamily = tipo === 'numero' ? 'monospace' : 'inherit';
  }
  document.getElementById('busca-hint').textContent             = cfg.hint;
  document.getElementById('busca-tribunal-wrap').style.display  = cfg.tribunal ? 'block' : 'none';
  document.getElementById('busca-oab-uf-wrap').style.display    = cfg.uf       ? 'block' : 'none';
  const sugestao = document.getElementById('busca-oab-sugestao');
  if (sugestao) sugestao.style.display = 'none';
  inputArea.style.display = 'block';
  limparResultadoBusca();
}

// Detecta se o texto digitado no campo de nome parece ser um número de OAB
function _verificarSugestaoOAB() {
  const sugestao = document.getElementById('busca-oab-sugestao');
  if (!sugestao) return;
  if (_tipoBusca !== 'advogado') { sugestao.style.display = 'none'; return; }
  const val = (document.getElementById('busca-input')?.value || '').trim();
  // Considera OAB: só números (ex: 59360) ou UF+número (ex: DF59360, SP 12345)
  const pareceOAB = /^\d{3,6}$/.test(val) || /^[A-Za-z]{2}[/ ]?\d{3,6}$/.test(val);
  sugestao.style.display = pareceOAB ? 'flex' : 'none';
}

// Clique no link "use a aba OAB": migra o valor digitado para o campo OAB
function _usarOABDetectada() {
  const val = (document.getElementById('busca-input')?.value || '').trim();
  // Extrai só os dígitos do número OAB
  const somenteDigitos = val.replace(/\D/g, '');
  // Extrai UF se presente (ex: "DF59360" → UF=DF)
  const ufMatch = val.toUpperCase().match(/^([A-Z]{2})[/ ]?\d/);
  const uf = ufMatch ? ufMatch[1] : '';

  // Clica na tab OAB
  const tabOAB = [...document.querySelectorAll('.busca-tab')].find(b => b.getAttribute('onclick')?.includes("'oab'"));
  if (tabOAB) selecionarTipoBusca('oab', tabOAB);

  // Preenche o campo com o número e seleciona a UF detectada
  const input = document.getElementById('busca-input');
  if (input) input.value = somenteDigitos;

  const ufSel = document.getElementById('busca-oab-uf-select');
  if (uf && ufSel) {
    const opt = [...ufSel.options].find(o => o.value === uf);
    if (opt) ufSel.value = uf;
  }
}

async function buscarProcesso() {
  if (!_exigirCadastroCompleto()) return;
  const rawInput = document.getElementById('busca-input').value.trim();
  const btn      = document.getElementById('busca-btn');
  const tribunal = document.getElementById('busca-tribunal-select').value;
  const uf       = document.getElementById('busca-oab-uf-select').value;

  limparResultadoBusca();

  if (!rawInput) { mostrarErroBusca('Preencha o campo de busca.'); return; }

  // Detecta múltiplos números CNJ (apenas na aba número)
  if (_tipoBusca === 'numero') {
    const linhas = rawInput.split(/[\n\r,;]+/).map(l => l.trim()).filter(Boolean);
    const numerosValidos = linhas.map(l => l.replace(/\D/g, '')).filter(n => n.length === 20);
    // "AREsp 3254978" etc. não tem como ser buscado direto no DataJud (ele só
    // aceita o número único) — em vez de descartar a linha, entra na fila que
    // o worker local resolve via scraping do site do STJ (ver
    // scripts/fila_stj/worker.py) e devolve como processo importado sozinho.
    const linhasSigla = linhas.filter(l => _normalizarNumeroSuperior(l));
    let idsCriadosSTJ = [];
    if (linhasSigla.length) idsCriadosSTJ = await _enfileirarSTJ(linhasSigla);

    if (numerosValidos.length > 1 || (numerosValidos.length >= 1 && linhasSigla.length)) {
      await _buscarLoteInterno(numerosValidos, btn, linhasSigla);
      return;
    }
    if (!numerosValidos.length && linhasSigla.length) {
      // O card já existe (_enfileirarSTJ acabou de criar) — só leva pra lista
      // "Meus Processos" pra confirmar que apareceu. Não abre o detalhe
      // sozinho: o advogado edita o processo quando e como quiser, igual
      // qualquer outro processo cadastrado manualmente.
      closeModal('modal-busca-tribunal');
      showToast(
        idsCriadosSTJ.length === 1
          ? 'Processo criado — acompanhando a resolução automática do número.'
          : `${linhasSigla.length} processo(s) criado(s) — acompanhando a resolução automática.`,
        'success'
      );
      showPage('processos');
      return;
    }
  }

  // Busca individual via DataJud CNJ
  let url;
  if (_tipoBusca === 'numero') {
    url = `/api/buscar-processo?tipo=numero&numero=${encodeURIComponent(rawInput)}`;
  } else {
    if (!tribunal) { mostrarErroBusca('Selecione o tribunal.'); return; }
    if (_tipoBusca === 'oab' && !uf) { mostrarErroBusca('Selecione a UF da OAB.'); return; }
    url = `/api/buscar-processo?tipo=${_tipoBusca}&q=${encodeURIComponent(rawInput)}&tribunal=${tribunal}`;
    if (_tipoBusca === 'oab') url += `&uf=${encodeURIComponent(uf)}`;
  }

  btn.innerHTML = '<i class="ti ti-loader-2" style="animation:spin .8s linear infinite"></i>';
  btn.disabled  = true;

  try {
    const res  = await _apiFetch(url);
    const data = await res.json();
    if (!res.ok) { mostrarErroBusca(data.erro || 'Nenhum resultado.'); return; }
    exibirResultados(data.resultados || []);
  } catch {
    mostrarErroBusca('Não foi possível concluir a busca. O sistema do CNJ costuma ficar lento em horário comercial — tente de novo em alguns minutos.');
  } finally {
    btn.innerHTML = '<i class="ti ti-search"></i> Buscar';
    btn.disabled  = false;
  }
}

// Grava números no formato STJ/STF (ex: "AREsp 3254978") na fila de resolução
// E já cria o card do processo na hora — não espera a sincronização pra
// aparecer. O advogado edita cliente/apelido/etc normalmente enquanto espera;
// quando a fila resolver, o número CNJ substitui o número provisório sem
// apagar nada que foi editado (mesma lógica de _importarComMerge).
async function _enfileirarSTJ(linhasSigla) {
  const vistos = new Set();
  const termos = linhasSigla
    .map(l => ({ entrada: l, ...(_normalizarNumeroSuperior(l) || {}) }))
    .filter(t => t.termo && !vistos.has(t.termo) && vistos.add(t.termo));

  const rows = termos.map(t => ({
    user_id:           window._escritorioId,
    entrada_original:  t.entrada,
    termo_busca:        t.termo,
    tribunal:           t.tribunal,
    status:             'pendente',
  }));
  try {
    // ignoreDuplicates: se já estava na fila (em qualquer status), não mexe —
    // evita reiniciar uma consulta que já deu erro ou já foi resolvida.
    await _supabase.from('fila_consulta_stj')
      .upsert(rows, { onConflict: 'user_id,termo_busca', ignoreDuplicates: true });
  } catch (_) {}

  const processoIds = [];
  let criados = 0;
  for (const t of termos) {
    try {
      // Já está no painel — como cartão provisório ou já convertido pro CNJ.
      // Antes só comparava o texto exato, e colar de novo um número já
      // convertido criava um cartão duplicado sem tribunal (caso do Pedro).
      const existente = await _acharProcessoPorSTJ(t.termo);
      if (existente) { processoIds.push(existente.id); continue; }
      const { data: novo, error } = await _supabase.from('processos').upsert({
        user_id:                  window._escritorioId,
        numero:                   t.termo,
        nome:                     t.termo,
        cliente:                  '',
        area:                     'Cível',
        tribunal:                 '',
        numero_registro_superior: t.termo,
      }, { onConflict: 'user_id,numero' }).select('id').single();
      if (!error && novo) { processoIds.push(novo.id); criados++; }
    } catch (_) {}
  }
  if (criados) await carregarProcessos();
  return processoIds;
}

async function _buscarPJeTJDFT(numero, btn) {
  btn.innerHTML = '<i class="ti ti-loader-2" style="animation:spin .8s linear infinite"></i> PJe...';
  btn.disabled  = true;

  try {
    const res = await fetch('http://localhost:8000/pje', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ numero_processo: numero }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      mostrarErroBusca(err.detail || 'Processo não encontrado no PJe TJDFT.');
      return;
    }

    const d = await res.json();

    // Transforma partes: "NOME - OAB ... - CPF ... (TIPO)" → { nome, tipo }
    const partes = (d.partes || []).map(p => {
      const m = p.participante.match(/^(.+?)\s*-\s*(?:OAB\s+\S+\s*-\s*)?CPF:[^(]+\(([^)]+)\)$/);
      return m ? { nome: m[1].trim(), tipo: m[2].trim() } : { nome: p.participante, tipo: '' };
    });

    // Transforma movimentações: "DD/MM/YYYY HH:MM:SS" → ISO
    const movimentos = (d.movimentacoes || []).map(m => {
      const [datePart, timePart] = m.data.split(' ');
      const [dd, mm, yyyy] = datePart.split('/');
      return { data: `${yyyy}-${mm}-${dd}T${timePart}`, nome: m.andamento };
    });

    exibirResultados([{
      numero:          d.numero,
      classe:          _pjeExtrairClasse(d.movimentacoes),
      tribunal:        'TJDFT',
      orgaoJulgador:   _pjeExtrairMagistrado(d.movimentacoes),
      dataAjuizamento: null,
      partes,
      movimentos,
      _fonte:          'pje_tjdft',
    }]);

  } catch (err) {
    const msg = err.message?.includes('Failed to fetch')
      ? 'Servidor Python não encontrado. No terminal: cd scripts && python api.py'
      : `Erro: ${err.message}`;
    mostrarErroBusca(msg);
  } finally {
    btn.innerHTML = '<i class="ti ti-search"></i> Buscar';
    btn.disabled  = false;
  }
}

function _pjeExtrairClasse(movs) {
  for (const m of (movs || [])) {
    const match = m.andamento.match(/para\s+([A-ZÁÀÃÂÉÊÍÓÔÕÚÜ\s]+?)\s*\(\d+\)/);
    if (match) return match[1].trim();
  }
  return '';
}

function _pjeExtrairMagistrado(movs) {
  for (const m of (movs || [])) {
    const match = m.andamento.match(/Magistrado\(a\)\s+(.+)/);
    if (match) return match[1].trim();
  }
  return '';
}

async function _buscarLoteInterno(numerosValidos, btn, linhasSigla = []) {
  // Siglas do STJ já enfileiradas (ver _enfileirarSTJ) entram na mesma lista
  // visual, só que com status próprio — não passam pela busca no DataJud.
  _loteResultados = linhasSigla.map(l => ({ numero: l, status: 'na_fila_stj', data: null, selecionado: false }));

  const progressEl    = document.getElementById('lote-progress');
  const progressBar   = document.getElementById('lote-progress-bar');
  const progressText  = document.getElementById('lote-progress-text');
  const progressCount = document.getElementById('lote-progress-count');
  const resultadosEl  = document.getElementById('lote-resultados');
  const importarWrap  = document.getElementById('lote-importar-wrap');

  progressEl.style.display   = 'block';
  resultadosEl.style.display = 'flex';
  resultadosEl.innerHTML     = '';
  importarWrap.style.display = 'none';
  if (btn) { btn.innerHTML = '<i class="ti ti-loader-2" style="animation:spin .8s linear infinite"></i>'; btn.disabled = true; }

  const total = numerosValidos.length;

  for (let i = 0; i < total; i++) {
    const numFormatado = formatarNumero(numerosValidos[i]);
    progressText.textContent  = `Buscando: ${numFormatado}`;
    progressCount.textContent = `${i + 1}/${total}`;
    progressBar.style.width   = `${(i / total) * 100}%`;

    const item = { numero: numFormatado, status: 'buscando', data: null, selecionado: true };
    _loteResultados.push(item);
    renderizarLoteResultados();

    try {
      const res  = await _apiFetch(`/api/buscar-processo?tipo=numero&numero=${encodeURIComponent(numFormatado)}`);
      const json = await res.json();
      if (res.ok && json.resultados?.length) {
        item.status = 'encontrado';
        item.data   = json.resultados[0];
      } else {
        item.status = 'nao_encontrado';
      }
    } catch {
      item.status = 'erro';
    }

    renderizarLoteResultados();
    resultadosEl.scrollTop = resultadosEl.scrollHeight;
  }

  progressBar.style.width   = '100%';
  progressText.textContent  = 'Busca concluída!';
  progressCount.textContent = `${total}/${total}`;
  if (btn) { btn.innerHTML = '<i class="ti ti-search"></i> Buscar'; btn.disabled = false; }

  const encontrados    = _loteResultados.filter(r => r.status === 'encontrado').length;
  const naoEncontrados = _loteResultados.filter(r => r.status === 'nao_encontrado').length;

  if (encontrados > 0) {
    importarWrap.style.display = 'block';
    atualizarLoteLabel();
  } else {
    mostrarErroBusca(
      naoEncontrados === total
        ? `Nenhum dos ${total} processos foi localizado no DataJud. Os números podem ainda não estar disponíveis online.`
        : 'Nenhum processo encontrado.'
    );
  }
}

function exibirResultados(lista) {
  if (!lista.length) { mostrarErroBusca('Nenhum processo encontrado.'); return; }

  // Reordena pelo movimento mais recente — garante 2025/2026 antes de 2023/2024
  if (_tipoBusca !== 'numero') {
    lista = [...lista].sort((a, b) => {
      const dA = a.movimentos?.[0]?.data ? new Date(a.movimentos[0].data) : new Date(0);
      const dB = b.movimentos?.[0]?.data ? new Date(b.movimentos[0].data) : new Date(0);
      return dB - dA;
    });
  }

  window._buscaResultados = lista;

  // Com múltiplos resultados: reutiliza o sistema de lote com checkboxes
  if (lista.length > 1) {
    _loteResultados = lista.map(d => {
      const jaExiste = !!_acharPorNumero(d.numero);
      return {
        numero:     _numeroCNJ(d.numero) || '—',
        status:     'encontrado',
        data:       d,
        selecionado: true,
        jaExiste,
      };
    });

    const resultadosEl = document.getElementById('lote-resultados');
    const importarWrap = document.getElementById('lote-importar-wrap');
    resultadosEl.style.display = 'flex';
    importarWrap.style.display = 'block';
    renderizarLoteResultados();
    atualizarLoteLabel();

    // Label informando ordenação para buscas por nome/OAB
    if (_tipoBusca !== 'numero') {
      const tipoLabel = { oab: 'OAB', advogado: 'Nome do advogado', cliente: 'Nome do cliente', cpf: 'CPF/CNPJ' };
      const loteLabel = document.getElementById('lote-importar-label');
      if (loteLabel) {
        loteLabel.insertAdjacentHTML('afterend',
          `<span id="lote-ordem-label" style="font-size:11px;color:var(--gray-400);display:flex;align-items:center;gap:4px;margin-top:2px">
            <i class="ti ti-sort-descending-2" style="font-size:12px"></i> Mais recentes primeiro · ${lista.length} resultado(s) — ${tipoLabel[_tipoBusca] || ''}
          </span>`
        );
      }
    }

    document.getElementById('busca-resultados-wrap').style.display = 'none';
    return;
  }

  // Resultado único: card expandido com botão de importar
  const wrap = document.getElementById('busca-resultados-wrap');
  wrap.style.display = 'flex';
  const fmt = iso => iso ? new Date(iso).toLocaleDateString('pt-BR') : '—';
  const d = lista[0];
  const jaExiste = !!_acharPorNumero(d.numero);
  const btnLabel = jaExiste
    ? '<i class="ti ti-refresh"></i> Atualizar e mesclar'
    : '<i class="ti ti-cloud-download"></i> Importar e monitorar';

  wrap.innerHTML = `
    <div class="busca-result-card">
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;margin-bottom:8px">
        <div>
          <div style="font-size:13px;font-weight:600;color:var(--navy)">${_esc(d.numero || '—')}</div>
          <div style="font-size:12px;color:var(--gray-500);margin-top:2px">${_esc(d.classe || '')}</div>
        </div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px">
          <span style="font-size:10px;font-weight:600;padding:2px 8px;border-radius:10px;background:#e8edf5;color:var(--gray-800);white-space:nowrap">${_esc(d.tribunal || '')}</span>
          ${jaExiste ? `<span style="font-size:10px;font-weight:600;padding:2px 8px;border-radius:10px;background:#dcfce7;color:#15803d">Já cadastrado</span>` : ''}
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:12px;margin-bottom:10px">
        <div><span style="color:var(--gray-400)">Órgão: </span><span style="font-weight:500">${_esc(d.orgaoJulgador || '—')}</span></div>
        <div><span style="color:var(--gray-400)">Ajuizado: </span><span style="font-weight:500">${fmt(d.dataAjuizamento)}</span></div>
      </div>
      ${d.partes && d.partes.length ? `
        <div style="font-size:12px;color:var(--gray-600);margin-bottom:10px">
          ${d.partes.slice(0,3).map(p => `<span style="margin-right:8px">· ${p.tipo ? '<em style=color:var(--gray-400)>'+_esc(p.tipo)+'</em> ' : ''}${_esc(p.nome)}</span>`).join('')}
        </div>` : ''}
      ${d.movimentos && d.movimentos.length ? `
        <div style="border-top:1px solid var(--gray-200);padding-top:8px;margin-bottom:10px">
          ${d.movimentos.slice(0,3).map(m => `
            <div style="display:flex;gap:6px;font-size:11px;margin-bottom:3px">
              <span style="color:var(--gray-400);white-space:nowrap;flex-shrink:0">${fmt(m.data)}</span>
              <span style="color:var(--gray-700)">${_esc(m.nome)}</span>
            </div>`).join('')}
        </div>` : ''}
      <button class="btn-primary" style="width:100%;justify-content:center;font-size:12px;padding:8px;gap:6px"
        onclick="adicionarProcesso(0)">
        ${btnLabel}
      </button>
    </div>`;
}

async function adicionarProcesso(i) {
  const d = (window._buscaResultados || [])[i];
  if (!d) return;

  // Verifica se processo já existe para mesclar diretamente
  if (d.numero) {
    const jaExiste = !!_acharPorNumero(d.numero);
    if (jaExiste) {
      const result = await _importarComMerge(d);
      if (result.status === 'mesclado') {
        closeModal('modal-busca-tribunal');
        showToast('Processo atualizado e mesclado com seus dados existentes.');
        carregarProcessos();
      } else {
        showToast('Erro ao mesclar processo.');
      }
      return;
    }
  }

  // Processo novo: abre formulário para o advogado preencher os detalhes
  closeModal('modal-busca-tribunal');
  openModal('modal-novo-processo');

  setTimeout(() => {
    document.getElementById('np-numero').value           = d.numero          || '';
    document.getElementById('np-nome').value             = d.classe          || '';
    document.getElementById('np-tribunal').value         = d.tribunal || _extrairTribunalDeIndex(d._datajudIndex) || '';
    document.getElementById('np-datajud-index').value    = d._datajudIndex   || '';
    document.getElementById('np-classe').value           = d.classe          || '';
    document.getElementById('np-orgao-julgador').value   = d.orgaoJulgador   || '';
    document.getElementById('np-data-ajuizamento').value = d.dataAjuizamento || '';
    window._importMovimentos = d.movimentos || [];

    const clientePart = (d.partes || []).find(p => /autor|requerente|reclamante/i.test(p.tipo));
    if (clientePart) document.getElementById('np-cliente').value = clientePart.nome || '';
  }, 100);
}

// ── SUPABASE: SALVAR PROCESSO ─────────────────────────────────────────────

async function salvarProcesso() {
  if (!_exigirCadastroCompleto()) return;
  const btn = document.getElementById('btn-criar-processo');

  // Número sempre no formato do CNJ, independente de como foi digitado/colado
  const numero  = _numeroCNJ(document.getElementById('np-numero').value);
  const nome    = document.getElementById('np-nome').value.trim();
  const cliente = document.getElementById('np-cliente').value.trim();

  if (!nome) { showToast('Preencha o nome / assunto do processo.'); return; }

  // Número sem os 20 dígitos do CNJ nunca vai entrar na verificação
  // automática (precisa do índice do tribunal pra consultar o DataJud) —
  // deixa cadastrar, mas só depois de confirmar que sabe disso.
  // Número do STJ: sem alerta — a fila converte sozinha. Só barra duplicata,
  // inclusive de processo que já foi convertido pro CNJ.
  const termoSTJ = numero ? (_normalizarNumeroSuperior(numero)?.termo || null) : null;
  if (termoSTJ) {
    const ja = await _acharProcessoPorSTJ(termoSTJ);
    if (ja) {
      showToast(`Este processo já está no seu painel${ja.numero !== termoSTJ ? ` (${ja.numero})` : ''}.`);
      return;
    }
  } else if (numero && !_validarNumeroProcessoCNJ(numero)) {
    const ehSigla = _SIGLAS_TRIBUNAL_SUPERIOR.test(numero);
    const msg = (ehSigla
      ? 'Esse é o formato tradicional do STF/STJ (sigla + número), não o número CNJ completo (20 dígitos).'
      : 'Esse número não parece seguir o padrão CNJ (20 dígitos: NNNNNNN-DD.AAAA.J.TR.OOOO).')
      + ' Sem ele, este processo não entra na verificação automática de movimentações — você pode completar o número depois, em "Editar dados".';
    const confirmou = await _confirmar(msg, 'Número incompleto', { textoOk: 'Cadastrar assim mesmo', icone: '⚠️' });
    if (!confirmou) return;
  }

  // Verifica duplicata comparando só os dígitos — antes, o mesmo processo
  // digitado com e sem pontuação passava como se fosse outro.
  if (numero) {
    const soDigitos = n => String(n || '').replace(/\D/g, '');
    const jaExiste = (window._processosDB || []).some(p => soDigitos(p.numero) === soDigitos(numero));
    if (!jaExiste) {
      const { count } = await _supabase
        .from('processos').select('id', { count: 'exact', head: true })
        .eq('user_id', window._escritorioId).eq('numero', numero);
      if (count > 0) { showToast('Este processo já está cadastrado.'); return; }
    } else {
      showToast('Este processo já está cadastrado.');
      return;
    }
  }

  btn.disabled    = true;
  btn.textContent = 'Salvando...';

  const payload = {
    user_id:         window._escritorioId,
    numero,
    nome,
    cliente,
    area:            document.getElementById('np-area').value,
    tribunal:        document.getElementById('np-tribunal').value.trim(),
    parte_contraria: document.getElementById('np-parte-contraria').value.trim(),
    datajud_index:       document.getElementById('np-datajud-index').value || _indiceDoNumero(numero),
    classe:              _tituloProcesso(document.getElementById('np-classe').value) || null,
    orgao_julgador:      document.getElementById('np-orgao-julgador').value || null,
    data_ajuizamento:    document.getElementById('np-data-ajuizamento').value || null,
    valor_causa:         _parseValorMoeda(document.getElementById('np-valor').value),
    movimentos_recentes: window._importMovimentos?.length ? window._importMovimentos : null,
    movimentos_hash:     window._importMovimentos?.length
      ? window._importMovimentos.map(m => m.data + m.nome).join('|') : null,
    ultima_verificacao:  window._importMovimentos?.length ? new Date().toISOString() : null,
    // Formato STJ (ex: "AREsp 3254978") fica pesquisável mesmo depois que a
    // fila trocar "numero" pelo número CNJ — ver filtrarProcessos/topbarSearch.
    numero_registro_superior: _normalizarNumeroSuperior(numero)?.termo || null,
    // Marca de cadastro à mão: a área (e o resto) foi o advogado que escolheu,
    // e a sincronização nunca corrige (areaParaCorrigir em lib/sync-comum.js).
    historico: [{
      id: crypto.randomUUID(), tipo: 'criado_manual', descricao: 'Cadastrou o processo manualmente',
      autor_id: window._user?.id, autor_nome: window._user?.user_metadata?.nome || window._user?.email || 'Usuário',
      created_at: new Date().toISOString(),
    }],
  };

  const { error } = await _supabase.from('processos').insert(payload);

  btn.disabled = false;
  btn.innerHTML = '<i class="ti ti-check"></i> Criar Processo';

  if (error) {
    showToast('Erro ao salvar: ' + error.message);
    return;
  }
  window.mpTrack?.('process_added', { method: 'manual', total_processos: (window._processosDB?.length || 0) + 1 });

  // Cadastro manual com número no formato STJ (ex: "AREsp 3254978") também
  // entra na fila de resolução — não só a busca. O processo já foi salvo do
  // jeito que o advogado digitou; quando a fila resolver, o número CNJ
  // substitui este, preservando tudo que foi editado (_enfileirarSTJ só cria
  // um card novo se ainda não existir um com esse número — aqui já existe).
  if (numero && !_validarNumeroProcessoCNJ(numero) && _normalizarNumeroSuperior(numero)) {
    await _enfileirarSTJ([numero]);
  }

  closeModal('modal-novo-processo');
  showToast('Processo salvo com sucesso!');
  carregarProcessos();
}

// ── SUPABASE: CARREGAR PROCESSOS ─────────────────────────────────────────

// O Supabase devolve no máximo 1.000 linhas por consulta: um escritório com mais
// processos que isso via só parte deles, sem aviso. montar(de, ate) = a consulta
// com .range(de, ate) — precisa de ordem estável (id no desempate).
async function _lerTodas(montar) {
  const todas = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await montar(de, de + 999);
    if (error) return { data: null, error };
    todas.push(...(data || []));
    if (!data || data.length < 1000) return { data: todas, error: null };
  }
}

async function carregarProcessos() {
  if (!window._user) return;

  const uid = window._user.id;

  // Badges da sidebar não são mais "total" — zeram ao visitar a página e só
  // voltam a contar coisa posterior a essa visita (ver showPage()).
  const lastSeenParceiros = localStorage.getItem('parceiros_badge_last_seen') || '1970-01-01';

  // Carrega processos + compartilhamentos em paralelo
  const [processosRes, countArqRes, sharedWithMeRes, mySharesRes, pendentesRes] = await Promise.all([
    _lerTodas((de, ate) => _supabase.from('processos').select('*').neq('status', 'Arquivado')
      .order('created_at', { ascending: false }).order('id').range(de, ate)),
    _supabase.from('processos').select('id', { count: 'exact', head: true }).eq('status', 'Arquivado'),
    _supabase.from('processo_compartilhamentos').select('processo_id,owner_nome,nivel_acesso').eq('shared_with_id', uid).eq('status', 'aceito'),
    _supabase.from('processo_compartilhamentos').select('processo_id,shared_with_nome,nivel_acesso').eq('owner_id', uid).eq('status', 'aceito'),
    _supabase.from('processo_compartilhamentos').select('id', { count: 'exact', head: true }).eq('shared_with_id', uid).eq('status', 'pendente').gt('created_at', lastSeenParceiros),
  ]);

  const data = processosRes.data;
  if (processosRes.error || !data) return;

  // Mapas de compartilhamento para renderização dos cards
  window._sharedSet   = {};  // processo_id → { nivel_acesso, owner_nome } — compartilhados comigo
  window._mySharesMap = {};  // processo_id → [{ nome, nivel }] — que eu compartilhei

  for (const s of (sharedWithMeRes.data || [])) {
    window._sharedSet[s.processo_id] = { nivel_acesso: s.nivel_acesso, owner_nome: s.owner_nome };
  }
  for (const s of (mySharesRes.data || [])) {
    if (!window._mySharesMap[s.processo_id]) window._mySharesMap[s.processo_id] = [];
    window._mySharesMap[s.processo_id].push({ nome: s.shared_with_nome, nivel: s.nivel_acesso });
  }

  // Reordena pela última novidade que chegou (mais ativo primeiro)
  data.sort(_sortRecente);

  // "meus" segue sendo o total (usado no card do Dashboard e em outros
  // lugares) — só o badge da sidebar virou "novidade desde a última visita".
  const meus = data.filter(p => !window._sharedSet[p.id]);
  const lastSeenProcessos = localStorage.getItem('processos_badge_last_seen') || '1970-01-01';
  const novosDesdeVisita = meus.filter(p =>
    _temNovidade(p) && (p.ultima_verificacao || p.created_at || '') > lastSeenProcessos
  );
  const badge = document.getElementById('badge-processos');
  if (badge) {
    badge.textContent   = novosDesdeVisita.length;
    badge.style.display = novosDesdeVisita.length ? 'inline-flex' : 'none';
  }

  // Badge de arquivados
  const countArq = countArqRes.count || 0;
  const badgeArq = document.getElementById('badge-arquivados');
  if (badgeArq) {
    badgeArq.textContent   = countArq;
    badgeArq.style.display = countArq ? 'inline-flex' : 'none';
  }

  // Badge de pendentes recebidos
  const countPend = pendentesRes.count || 0;
  const badgeParc = document.getElementById('badge-parceiros');
  if (badgeParc) {
    badgeParc.textContent   = countPend || 0;
    badgeParc.style.display = countPend ? 'inline-flex' : 'none';
  }

  window._processosDB = data;
  renderizarListaProcessos(data);
  atualizarDashboard(meus, countArq);
  atualizarBell();
  atualizarBadgeTarefas();
  _carregarAvisoSistema();
  _avisoCnjInstavel(meus);

  // Carrega clientes e honorários em background para ficarem disponíveis no detalhe do processo
  carregarClientes();
  carregarHonorarios();

  // Enriquece em background processos com número CNJ mas sem datajud_index
  _enriquecerPendentes(meus);
}

// ── AVISOS NO TOPO (do admin e do CNJ) ──
// "Entendi" esconde a faixa por 24h. Sem localStorage (aba anônima com
// bloqueio), a faixa só não fica escondida.
function _avisoOculto(chave) {
  try { return Number(localStorage.getItem('aviso-oculto:' + chave) || 0) > Date.now(); } catch { return false; }
}
function _ocultarAviso(chave, seletor) {
  try { localStorage.setItem('aviso-oculto:' + chave, String(Date.now() + 24 * 3600 * 1000)); } catch {}
  document.querySelectorAll(seletor).forEach(el => { el.hidden = true; });
}

// Aviso escrito pelo admin no painel (tabela avisos_sistema) — quem fala com o
// cliente numa pane é uma pessoa, não uma regra automática. Tem prioridade:
// com ele ativo, o aviso automático do CNJ não aparece. Até a migration
// migration_aviso_sistema.sql ser rodada a tabela não existe, a consulta dá
// erro e simplesmente não há aviso.
let _avisoSistemaBuscadoEm = 0;
async function _carregarAvisoSistema() {
  if (Date.now() - _avisoSistemaBuscadoEm < 10 * 60 * 1000) return;   // no máximo 1 consulta a cada 10 min
  _avisoSistemaBuscadoEm = Date.now();
  const { data: aviso, error } = await _supabase.from('avisos_sistema')
    .select('id, titulo, mensagem, nivel').eq('ativo', true)
    .order('criado_em', { ascending: false }).limit(1).maybeSingle();
  window._avisoSistemaAtivo = !error && !!aviso;
  const mostrar = window._avisoSistemaAtivo && !_avisoOculto('sistema:' + aviso.id);
  const icone = { info: 'ti-info-circle', critico: 'ti-alert-octagon' }[aviso?.nivel] || 'ti-alert-triangle';
  document.querySelectorAll('.aviso-sistema').forEach(el => {
    el.className = 'aviso-sistema' + (aviso?.nivel ? ' nivel-' + aviso.nivel : '');
    el.innerHTML = mostrar
      ? `<i class="ti ${icone}"></i><div><strong>${_esc(aviso.titulo)}</strong> ${_esc(aviso.mensagem).replace(/\n/g, '<br>')}</div>
         <button class="aviso-fechar" onclick="_ocultarAviso('sistema:${_jsArg(aviso.id)}', '.aviso-sistema')">Entendi</button>`
      : '';
    el.hidden = !mostrar;
  });
  if (window._avisoSistemaAtivo) document.querySelectorAll('.aviso-cnj').forEach(el => { el.hidden = true; });
}

// Quando o DataJud do CNJ cai, os processos param de mudar e o advogado não tem
// como saber se o problema é o sistema ou o tribunal (pane de nov/2026). Só
// aparece quando NENHUMA consulta deu certo há mais de 2 dias — pane de verdade.
// A 1ª versão contava processo por processo: com o rodízio da fila, dizia
// "3 de 5 sem atualização" com o DataJud respondendo, e parecia defeito nosso.
function _avisoCnjInstavel(meus) {
  const avisos = document.querySelectorAll('.aviso-cnj');
  if (!avisos.length) return;
  const limite = Date.now() - 48 * 3600 * 1000;
  const monitorados = (meus || []).filter(p =>
    p.datajud_index && p.numero && new Date(p.created_at).getTime() < limite);
  const ultima = monitorados.map(p => p.ultima_verificacao).filter(Boolean).sort().pop();
  const mostrar = monitorados.length > 0 && (!ultima || new Date(ultima).getTime() < limite)
    && !window._avisoSistemaAtivo && !_avisoOculto('cnj');
  avisos.forEach(el => {
    el.innerHTML = mostrar
      ? `<i class="ti ti-cloud-off"></i><div><strong>Andamentos do CNJ com atraso.</strong>
         O DataJud, sistema do CNJ que fornece os andamentos processuais, está instável. Seus processos
         continuam sendo verificados automaticamente e serão atualizados assim que o serviço normalizar.</div>
         <button class="aviso-fechar" onclick="_ocultarAviso('cnj', '.aviso-cnj')">Entendi</button>`
      : '';
    el.hidden = !mostrar;
  });
}

// Roda _enriquecerComDatajud para processos que têm número mas nunca cruzaram com DataJud
// Processa em lotes de 3 para não sobrecarregar a API
const _ENR_COOLDOWN_KEY = 'enriquecimento_ultimo';
const _ENR_COOLDOWN_MS  = 60 * 60 * 1000; // 1h

async function _enriquecerPendentes(lista) {
  const ultimo = parseInt(localStorage.getItem(_ENR_COOLDOWN_KEY) || '0', 10);
  if (Date.now() - ultimo < _ENR_COOLDOWN_MS) return;

  const pendentes = (lista || []).filter(p =>
    p.numero && !p.datajud_index && p.numero.match(/\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}/)
  );
  if (!pendentes.length) return;

  localStorage.setItem(_ENR_COOLDOWN_KEY, String(Date.now()));

  // Favoritos primeiro
  pendentes.sort((a, b) => (b.favorito ? 1 : 0) - (a.favorito ? 1 : 0));

  for (let i = 0; i < pendentes.length; i += 3) {
    const lote = pendentes.slice(i, i + 3);
    await Promise.all(lote.map(p => _enriquecerComDatajud(p.numero)));
    if (i + 3 < pendentes.length) await new Promise(r => setTimeout(r, 1500));
  }
}

function atualizarDashboard(processos, totalArquivados) {
  const sharedCount = Object.keys(window._sharedSet || {}).length;
  const ativos      = processos.length + sharedCount;
  const comSync     = processos.filter(p => p.datajud_index).length;
  const essaSemana  = (window._processosDB || []).filter(p => _ultimaAtividadeDias(p) <= 7).length;

  // Saudação com nome real
  const nome = window._user?.user_metadata?.full_name || window._user?.email?.split('@')[0] || '';
  const hora = new Date().getHours();
  const saud = hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite';
  const greet = document.getElementById('dash-greeting');
  if (greet) greet.textContent = nome ? `${saud}, ${nome}!` : `${saud}!`;

  const hoje = new Date().toLocaleDateString('pt-BR', { weekday:'long', day:'numeric', month:'long', year:'numeric' });
  const sub = document.getElementById('dash-sub');
  if (sub) sub.textContent = hoje.charAt(0).toUpperCase() + hoje.slice(1);

  // Stat cards
  const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };

  set('stat-processos-ativos', ativos);
  const subProcessos = sharedCount > 0
    ? `${processos.length} próprio${processos.length !== 1 ? 's' : ''} + ${sharedCount} compartilhado${sharedCount !== 1 ? 's' : ''}`
    : comSync > 0 ? `${comSync} sincronizado(s) com CNJ` : 'Nenhum sincronizado';
  set('stat-processos-sub', subProcessos);

  set('stat-notificacoes', essaSemana || '0');
  const elNotiSub = document.getElementById('stat-notificacoes-sub');
  if (elNotiSub) {
    elNotiSub.textContent = essaSemana > 0 ? `${essaSemana} processo(s) com atividade` : 'Nenhuma atualização';
    elNotiSub.className   = `stat-change ${essaSemana > 0 ? 'up' : ''}`;
  }

  set('stat-arquivados', totalArquivados);

  atualizarPrazosDash();
  _renderAtividadeRecente();
}

// ── ATIVIDADE RECENTE (dashboard) ────────────────────────────────────────
// Substitui os antigos cards "Processos Recentes" + "Últimas Atualizações"
// (ficavam redundantes e viravam uma lista fixa de 5 itens, sem jeito de
// navegar). Agora é uma timeline só, paginada (bolinhas) e agrupada por
// quando aconteceu. Por ora só olha pra trás (movimentos, notas, honorários
// pagos/vencidos) — tarefas e eventos são compromissos futuros, não
// "atividade recente", então ficam de fora por enquanto.
window._atvFiltro      = 'tudo';
window._atvPagina      = 0;
window._atvBuscaTermo  = '';
const ATV_POR_PAGINA = 6;

// Datas "YYYY-MM-DD" puras (sem hora) vêm de colunas tipo `date` do Postgres
// (data_pagamento, data_vencimento) — new Date() direto nelas interpreta como
// UTC meia-noite, que no horário de Brasília (UTC-3) já é o dia anterior às
// 21h. Isso bagunça tanto o agrupamento (Hoje/Ontem) quanto o horário exibido.
function _atvParseData(str) {
  if (!str) return new Date(NaN);
  if (typeof str === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const [y, m, d] = str.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  return new Date(str);
}

// Teto de itens: isso é um resumo do dashboard, não o histórico completo (que
// já existe na timeline de cada processo) — sem teto, uma conta bem ativa
// gera dezenas de páginas e a fileira de bolinhas de navegação vira poluição
// visual em vez de ajudar.
const ATV_MAX_ITENS = 30;

function _coletarAtividadeRecente() {
  const itens = [];
  const agora = new Date();

  for (const p of (window._processosDB || [])) {
    // Só o que importa: novidade importante não lida; senão, os 2 últimos
    // andamentos que não são rotina de cartório. Repetidos contam uma vez.
    const { importantes } = _novidades(p);
    const ctx = p.movimentos_recentes || [];
    const novo = importantes.length > 0;
    const movs = novo ? _agruparRepetidos(importantes) : _agruparRepetidos(ctx.filter(m => !_movRotina(m, ctx)));
    for (const m of movs.slice(0, 2)) {
      if (!m.data || _atvParseData(m.data) > agora) continue;
      // Chegou depois da data do andamento (atraso do CNJ): entra no dia em que chegou
      const dia = String(m.data).slice(0, 10), chegou = _chegadaMov(m);
      const atrasado = chegou > dia;
      itens.push({
        tipo: 'processo', icone: novo ? 'ti-sparkles' : 'ti-gavel',
        cor: novo ? 'gold' : 'navy',
        titulo: _nomeProc(p),
        sub: m.nome + (m._vezes > 1 ? ` (×${m._vezes})` : '') + (atrasado ? ` · andamento de ${new Date(dia + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}` : ''),
        data: atrasado ? chegou : m.data, processoId: p.id, numero: p.numero,
        tribunal: p.tribunal, cliente: p.cliente,
      });
    }
    for (const n of (p.notas_manuais || []).slice(-2)) {
      if (!n.created_at) continue;
      itens.push({ tipo: 'processo', icone: 'ti-note', cor: 'purple', titulo: _nomeProc(p), sub: n.texto, data: n.created_at, processoId: p.id, numero: p.numero, tribunal: p.tribunal, cliente: p.cliente });
    }
  }

  if (window._atvFiltro !== 'processos') {
    for (const h of (_honorariosDB || [])) {
      const c = h._calc;
      if (!c) continue;
      for (const p of c.pagamentos.slice(-3)) {
        if (!p.data_pagamento) continue;
        itens.push({ tipo: 'honorario', icone: 'ti-cash', cor: 'green', titulo: h.cliente_nome || h.descricao, sub: `Honorário recebido · ${_fmtBRL(p.valor)} · ${h.descricao}`, data: p.data_pagamento });
      }
      const atrasada = h.status !== 'cancelado' && c.vencidas[0];
      if (atrasada) {
        itens.push({ tipo: 'honorario', icone: 'ti-cash-banknote', cor: 'red', titulo: h.cliente_nome || h.descricao, sub: `Honorário venceu · ${_fmtBRL(c.emAtraso)} em atraso · ${h.descricao}`, data: atrasada.venc });
      }
    }

    // Tarefas e eventos são compromissos, não "aconteceu" — por isso só entram
    // numa janela próxima (passado recente + 7 dias à frente), não a conta
    // inteira, senão uma tarefa pra daqui 2 meses dominava o topo da lista
    // (que é ordenada por data) e empurrava atividade de verdade pra fora.
    const limiteFuturo = new Date(agora); limiteFuturo.setDate(limiteFuturo.getDate() + 7);

    for (const t of (_tarefasPrazoDB || [])) {
      if (!t.prazo || t.coluna === 'concluida') continue;
      const d = _atvParseData(t.prazo);
      if (d > limiteFuturo) continue;
      itens.push({ tipo: 'tarefa', icone: 'ti-checklist', cor: d < agora ? 'red' : 'blue', titulo: t.titulo, sub: d < agora ? 'Tarefa com prazo vencido' : 'Tarefa', data: t.prazo, cliente: t.cliente_manual });
    }

    const corEvento = { audiencia: 'red', reuniao: 'green', lembrete: 'gold' };
    for (const e of (_eventosDB || [])) {
      if (!e.data) continue;
      const d = _atvParseData(e.data);
      if (d > limiteFuturo || d < new Date(agora.getFullYear(), agora.getMonth(), agora.getDate() - 7)) continue;
      itens.push({ tipo: 'evento', icone: 'ti-calendar-event', cor: corEvento[e.tipo] || 'navy', titulo: e.titulo, sub: d < agora ? 'Evento' : 'Evento agendado', data: e.data, cliente: e.nome_parte });
    }
  }

  itens.sort((a, b) => _atvParseData(b.data) - _atvParseData(a.data));
  return itens.slice(0, ATV_MAX_ITENS);
}

function _atvBucket(iso) {
  const d = _atvParseData(iso); d.setHours(0, 0, 0, 0);
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const dias = Math.round((hoje - d) / 86400000); // positivo = passado, negativo = futuro
  if (dias === 0) return 'Hoje';
  if (dias === 1) return 'Ontem';
  if (dias === -1) return 'Amanhã';
  if (dias > 1 && dias <= 3) return 'Há 3 dias';
  if (dias < -1) return 'Esta semana';
  if (dias <= 7) return 'Semana passada';
  if (d.getMonth() === hoje.getMonth() && d.getFullYear() === hoje.getFullYear()) return 'Este mês';
  return 'Mais de um mês';
}

function _atvFmtHora(iso) {
  const d = _atvParseData(iso);
  const temHora = !(d.getHours() === 0 && d.getMinutes() === 0);
  const diffH = (Date.now() - d) / 3600000;
  if (temHora && diffH >= 0 && diffH < 24) return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
}

function _renderAtividadeRecente() {
  const wrap = document.getElementById('atv-lista');
  const dots = document.getElementById('atv-dots');
  if (!wrap) return;

  if (window._atvBuscaTermo) { _renderAtvBusca(); return; }

  const itens = _coletarAtividadeRecente();
  if (!itens.length) {
    wrap.innerHTML = `<div class="atv-empty"><i class="ti ti-activity"></i><div style="font-size:13px;font-weight:600;color:var(--navy)">Nenhuma atividade ainda</div><div style="font-size:12px;margin-top:4px">Movimentos, notas e honorários aparecem aqui conforme acontecem.</div></div>`;
    if (dots) dots.innerHTML = '';
    return;
  }

  const totalPaginas = Math.ceil(itens.length / ATV_POR_PAGINA);
  if (window._atvPagina >= totalPaginas) window._atvPagina = totalPaginas - 1;
  if (window._atvPagina < 0) window._atvPagina = 0;

  const inicio = window._atvPagina * ATV_POR_PAGINA;
  const pagina = itens.slice(inicio, inicio + ATV_POR_PAGINA);

  let html = '';
  let bucketAnterior = null;
  for (const it of pagina) {
    const bucket = _atvBucket(it.data);
    if (bucket !== bucketAnterior) { html += `<div class="atv-grupo-titulo${bucket === 'Hoje' ? ' atv-grupo-hoje' : ''}">${bucket}</div>`; bucketAnterior = bucket; }
    html += _renderAtvItem(it);
  }
  wrap.innerHTML = html;

  if (dots) {
    dots.innerHTML = totalPaginas > 1
      ? Array.from({ length: totalPaginas }, (_, i) => `<button class="atv-dot${i === window._atvPagina ? ' active' : ''}" onclick="_atvIrPagina(${i})" title="Página ${i + 1}"></button>`).join('')
      : '';
  }
}

function _renderAtvItem(it) {
  const proc = it.processoId ? (window._processosDB || []).find(p => p.id === it.processoId) : null;
  const estrela = proc
    ? `<i class="ti ${proc.importante ? 'ti-star-filled atv-star marcado' : 'ti-star atv-star'}" title="${proc.importante ? 'Remover destaque' : 'Marcar como importante'}" onclick="event.stopPropagation();_toggleImportante('${proc.id}', this)"></i>`
    : '';
  const editar = it.processoId
    ? `<i class="ti ti-pencil atv-edit" title="Editar processo" onclick="event.stopPropagation();_editarProcessoRapido('${it.processoId}')"></i>`
    : '';
  const paginaPorTipo = { honorario: 'honorarios', tarefa: 'tarefas', evento: 'calendario' };
  const onclick = it.processoId ? `abrirProcesso('${it.processoId}')` : (paginaPorTipo[it.tipo] ? `showPage('${paginaPorTipo[it.tipo]}')` : '');
  const numBadge = it.numero ? `<span class="atv-num">${_esc(it.numero)}</span>` : '';
  const meta = [it.tribunal, it.cliente].filter(Boolean).map(_esc).join(' · ');
  return `
    <div class="atv-item" onclick="${onclick}">
      <div class="atv-icon ${it.cor}"><i class="ti ${it.icone}"></i></div>
      <div class="atv-body">
        <div class="atv-titulo">${numBadge}${proc?.importante ? '<i class="ti ti-star-filled"></i>' : ''}<span class="atv-titulo-txt">${_esc(it.titulo)}</span></div>
        <div class="atv-sub">${_esc(it.sub)}</div>
        ${meta ? `<div class="atv-meta">${meta}</div>` : ''}
      </div>
      <div class="atv-right">
        <span class="atv-time">${_atvFmtHora(it.data)}</span>
        ${estrela}${editar}
      </div>
    </div>`;
}

function _atvIrPagina(i) { window._atvPagina = i; _renderAtividadeRecente(); }

function _atvSetFiltro(f) {
  window._atvFiltro = f;
  window._atvPagina = 0;
  document.getElementById('atv-filtro-tudo')?.classList.toggle('active', f === 'tudo');
  document.getElementById('atv-filtro-processos')?.classList.toggle('active', f === 'processos');
  _renderAtividadeRecente();
}

function _atvBuscar(termo) {
  window._atvBuscaTermo = (termo || '').trim();
  window._atvPagina = 0;
  _renderAtividadeRecente();
}

function _renderAtvBusca() {
  const wrap = document.getElementById('atv-lista');
  const dots = document.getElementById('atv-dots');
  if (dots) dots.innerHTML = '';
  const t = window._atvBuscaTermo.toLowerCase();
  const resultados = (window._processosDB || []).filter(p =>
    (_nomeProc(p) || '').toLowerCase().includes(t) ||
    (p.numero || '').toLowerCase().includes(t) ||
    (p.cliente || '').toLowerCase().includes(t)
  ).slice(0, 20);

  if (!resultados.length) {
    wrap.innerHTML = `<div class="atv-empty"><i class="ti ti-search"></i><div style="font-size:13px;font-weight:600;color:var(--navy)">Nada encontrado</div></div>`;
    return;
  }
  wrap.innerHTML = resultados.map(p => { const meta = [p.tribunal, p.cliente].filter(Boolean).map(_esc).join(' · '); return `
    <div class="atv-item" onclick="abrirProcesso('${p.id}')">
      <div class="atv-icon navy"><i class="ti ti-briefcase"></i></div>
      <div class="atv-body">
        <div class="atv-titulo">${p.importante ? '<i class="ti ti-star-filled"></i>' : ''}<span class="atv-titulo-txt">${_esc(_nomeProc(p))}</span></div>
        <div class="atv-sub">${_esc(p.numero) || 'Sem número'}</div>
        ${meta ? `<div class="atv-meta">${meta}</div>` : ''}
      </div>
      <div class="atv-right">
        <i class="ti ${p.importante ? 'ti-star-filled atv-star marcado' : 'ti-star atv-star'}" title="${p.importante ? 'Remover destaque' : 'Marcar como importante'}" onclick="event.stopPropagation();_toggleImportante('${p.id}', this)"></i>
        <i class="ti ti-pencil atv-edit" title="Editar processo" onclick="event.stopPropagation();_editarProcessoRapido('${p.id}')"></i>
      </div>
    </div>`; }).join('');
}

async function _toggleImportante(id, el) {
  const proc = (window._processosDB || []).find(p => p.id === id);
  if (!proc) return;
  const novo = !proc.importante;
  proc.importante = novo;
  if (el) { el.classList.toggle('ti-star-filled', novo); el.classList.toggle('ti-star', !novo); el.classList.toggle('marcado', novo); }

  const { error } = await _supabase.from('processos').update({ importante: novo }).eq('id', id);
  if (error) {
    proc.importante = !novo;
    showToast('Erro ao marcar: ' + error.message, 'error');
    if (el) { el.classList.toggle('ti-star-filled', !novo); el.classList.toggle('ti-star', novo); el.classList.toggle('marcado', !novo); }
    return;
  }
  if (window._atvBuscaTermo) _renderAtvBusca(); else _renderAtividadeRecente();
}

// Abre o modal de edição sem sair do dashboard — abrirEditarProcesso() só
// depende de _processoAtual, não da página "Detalhe" estar visível.
function _editarProcessoRapido(id) {
  const proc = (window._processosDB || []).find(p => p.id === id);
  if (!proc) return;
  _processoAtual = { ...proc };
  abrirEditarProcesso();
}

// ── TAREFAS VENCIDAS (dashboard) ─────────────────────────────────────────────
// Tarefa com prazo vencido sumia do "Prazos Próximos" (só mostra de hoje pra
// frente) e só lembrava por e-mail, todo dia. Desde 05/11/2026 o e-mail não
// manda mais vencida (ver rodarPrazoFatal) e ela fica aqui, no topo do painel,
// até ser concluída ou ganhar prazo novo.
function renderTarefasVencidas() {
  const card = document.getElementById('card-tarefas-vencidas');
  const lista = document.getElementById('tv-lista');
  if (!card || !lista) return;
  const hoje = new Date().toLocaleDateString('sv');
  const vencidas = (_tarefasPrazoDB || []).filter(t => t.prazo && t.prazo < hoje && t.coluna !== 'concluida')
    .sort((a, b) => a.prazo.localeCompare(b.prazo));
  card.hidden = !vencidas.length;
  if (!vencidas.length) { lista.innerHTML = ''; return; }
  document.getElementById('tv-titulo').textContent =
    vencidas.length === 1 ? '1 tarefa vencida' : `${vencidas.length} tarefas vencidas`;
  const procs = new Map((window._processosDB || []).map(p => [p.id, p]));
  const MAX = 5;
  lista.innerHTML = vencidas.slice(0, MAX).map(t => {
    const dias = _diasCalendario(t.prazo + 'T12:00:00');
    const proc = t.processo_id ? procs.get(t.processo_id) : null;
    const ref = proc ? _nomeProc(proc) : (t.cliente_manual || t.numero_processo_manual || '');
    return `<div class="prazo-item tv-item" onclick="abrirTarefaPorId('${t.id}','${t.quadro_id || ''}')">
      <button type="button" class="prazo-check" title="Marcar como concluída" onclick="event.stopPropagation();_prazoCheck(this,'tarefa','${t.id}')"><i class="ti ti-check"></i></button>
      <div class="prazo-info">
        <div class="prazo-name">${_esc(t.titulo)}</div>
        <div class="prazo-type">${ref ? _esc(ref) + ' · ' : ''}prazo era ${new Date(t.prazo + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}</div>
      </div>
      <span class="tv-atraso">venceu ${dias === 1 ? 'ontem' : `há ${dias} dias`}</span>
    </div>`;
  }).join('') + (vencidas.length > MAX
    ? `<button type="button" class="tv-mais" onclick="showPage('tarefas')">Ver as outras ${vencidas.length - MAX} no quadro de tarefas</button>` : '');
}

function atualizarPrazosDash() {
  renderTarefasVencidas();
  const hoje  = new Date(); hoje.setHours(0, 0, 0, 0);
  const em7   = new Date(hoje); em7.setDate(em7.getDate() + 7);

  const eventosSemana = (_eventosDB || [])
    .filter(e => { const d = new Date(e.data + 'T12:00:00'); return d >= hoje && d <= em7; })
    .map(e => ({ tipoItem: 'evento', data: e.data, ordem: e.data, raw: e }));

  const hojeIso = HonCalc.hojeISO(hoje), em7Iso = HonCalc.hojeISO(em7);
  const honorariosSemana = _honParcelasAte(em7Iso)
    .filter(({ p }) => p.falta > 0 && p.venc >= hojeIso && p.venc <= em7Iso)
    .map(x => ({ tipoItem: 'honorario', data: x.p.venc, ordem: x.p.venc, raw: x }));

  const tarefasSemana = (_tarefasPrazoDB || [])
    .filter(t => { const d = new Date(t.prazo + 'T12:00:00'); return d >= hoje && d <= em7; })
    .map(t => ({ tipoItem: 'tarefa', data: t.prazo, ordem: t.prazo, raw: t }));

  const todos = [...eventosSemana, ...honorariosSemana, ...tarefasSemana].sort((a, b) => a.ordem.localeCompare(b.ordem));

  const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  // Concluído continua na lista (riscado), mas não conta como pendente
  const eventosPendentes = eventosSemana.filter(e => !e.raw.concluido);
  const pendentes = eventosPendentes.length + honorariosSemana.length + tarefasSemana.length;
  set('stat-prazos', String(pendentes));
  if (!pendentes) {
    set('stat-prazos-sub', 'Nenhum nesta semana');
  } else {
    const partes = [];
    if (eventosPendentes.length) partes.push(`${eventosPendentes.length} compromisso${eventosPendentes.length > 1 ? 's' : ''}`);
    if (honorariosSemana.length) partes.push(`${honorariosSemana.length} honorário${honorariosSemana.length > 1 ? 's' : ''}`);
    if (tarefasSemana.length) partes.push(`${tarefasSemana.length} tarefa${tarefasSemana.length > 1 ? 's' : ''}`);
    set('stat-prazos-sub', partes.join(' · '));
  }

  const wrap = document.getElementById('dash-prazos-recentes');
  if (!wrap) return;

  if (!todos.length) {
    wrap.innerHTML = `
      <div style="text-align:center;padding:28px 20px;color:var(--gray-400)">
        <i class="ti ti-calendar-off" style="font-size:28px;display:block;margin-bottom:8px;opacity:0.35"></i>
        <div style="font-size:13px;font-weight:500">Nenhum prazo nos próximos 7 dias</div>
        <div style="font-size:12px;margin-top:4px;opacity:.75">Clique em "Programar Lembrete" para adicionar.</div>
      </div>`;
    return;
  }

  const urgCls    = { alta: 'urgency-alta', media: 'urgency-media', baixa: 'urgency-baixa' };
  const tipoLabel = { prazo_processual:'Prazo Processual', audiencia:'Audiência', lembrete:'Lembrete', reuniao:'Reunião' };

  wrap.innerHTML = todos.slice(0, 6).map(item => {
    const dt   = new Date(item.data + 'T12:00:00');
    // Meio-dia menos meia-noite com ceil dava 1 pra hoje ("Amanhã" num prazo de hoje)
    const dias = Math.round((new Date(item.data + 'T00:00:00') - hoje) / 86400000);
    const dia  = dt.toLocaleDateString('pt-BR', { day:'2-digit' });
    const mes  = dt.toLocaleDateString('pt-BR', { month:'short' }).replace('.','');
    const badgeCls = dias <= 1 ? 'dias-urgente' : dias <= 3 ? 'dias-aviso' : 'dias-ok';
    const diasTxt  = dias <= 0 ? 'Hoje' : dias === 1 ? 'Amanhã' : dias + 'd';

    if (item.tipoItem === 'honorario') {
      const { h, p } = item.raw;
      const valorFmt = _fmtBRL(p.falta);
      const urgencia = p.situacao === 'vencida' ? 'urgency-alta' : 'urgency-media';
      const qual = p.rotulo && p.rotulo !== 'À vista' ? ` · ${_esc(p.rotulo)}` : '';
      return `
        <div class="prazo-item" onclick="showPage('honorarios')">
          <span class="prazo-slot" title="Honorário — abra para registrar o pagamento"><i class="ti ti-currency-dollar"></i></span>
          <div class="prazo-date"><div class="prazo-day">${dia}</div><div class="prazo-month">${mes}</div></div>
          <div class="prazo-urgency ${urgencia}"></div>
          <div class="prazo-info">
            <div class="prazo-name">${_esc(h.cliente_nome || h.descricao)} — ${valorFmt}</div>
            <div class="prazo-type">${p.situacao === 'vencida' ? 'Honorário vencido' : 'Honorário a vencer'}${qual}</div>
          </div>
          <span class="dias-badge ${badgeCls}">${diasTxt}</span>
        </div>`;
    }

    if (item.tipoItem === 'tarefa') {
      const t = item.raw;
      return `
        <div class="prazo-item" onclick="abrirTarefaPorId('${t.id}','${t.quadro_id || ''}')">
          <button type="button" class="prazo-check" title="Concluir tarefa" onclick="event.stopPropagation();_prazoCheck(this,'tarefa','${t.id}')"><i class="ti ti-check"></i></button>
          <div class="prazo-date"><div class="prazo-day">${dia}</div><div class="prazo-month">${mes}</div></div>
          <div class="prazo-urgency ${badgeCls === 'dias-urgente' ? 'urgency-alta' : badgeCls === 'dias-aviso' ? 'urgency-media' : 'urgency-baixa'}"></div>
          <div class="prazo-info">
            <div class="prazo-name"><i class="ti ti-checklist" style="font-size:11px;color:var(--gray-400);margin-right:3px"></i>${_esc(t.titulo)}</div>
            <div class="prazo-type">Tarefa</div>
          </div>
          <span class="dias-badge ${badgeCls}">${diasTxt}</span>
        </div>`;
    }

    const e = item.raw;
    const tituloEstilo = e.concluido ? 'text-decoration:line-through;opacity:.55' : '';
    return `
      <div class="prazo-item" onclick="irParaCalendarioMes(${dt.getFullYear()},${dt.getMonth()})">
        <button type="button" class="prazo-check ${e.concluido ? 'feito' : ''}" title="${e.concluido ? 'Desmarcar' : 'Marcar como concluído'}"
          onclick="event.stopPropagation();_prazoCheck(this,'evento','${e.id}')"><i class="ti ti-check"></i></button>
        <div class="prazo-date"><div class="prazo-day">${dia}</div><div class="prazo-month">${mes}</div></div>
        <div class="prazo-urgency ${urgCls[e.urgencia] || 'urgency-baixa'}"></div>
        <div class="prazo-info">
          <div class="prazo-name" style="${tituloEstilo}"><i class="ti ti-calendar-event" style="font-size:11px;color:var(--gray-400);margin-right:3px"></i>${_esc(e.titulo)}</div>
          <div class="prazo-type">${tipoLabel[e.tipo] || 'Lembrete'}</div>
        </div>
        <span class="dias-badge ${badgeCls}">${diasTxt}</span>
      </div>`;
  }).join('');
}

// ficaNaLista: no calendário a tarefa concluída continua no dia, riscada; no
// card "Prazos Próximos" ela sai (o card só mostra o que está pendente).
function _prazoCheck(btn, tipo, id, ficaNaLista = false) {
  const feito = !btn.classList.contains('feito');
  btn.classList.toggle('feito', feito);
  btn.title = feito ? 'Desmarcar' : 'Marcar como concluído';
  if (tipo === 'evento') return toggleEventoConcluido(id, feito, btn);
  if (feito) showToast('Tarefa concluída.', 'success');
  if (ficaNaLista) {
    const titulo = btn.closest('[data-evento-linha]')?.querySelector('[data-evento-titulo]');
    if (titulo) { titulo.style.textDecoration = feito ? 'line-through' : 'none'; titulo.style.opacity = feito ? '.6' : '1'; }
    return _definirConcluido('tarefa', id, feito);
  }
  btn.closest('.prazo-item, .comprdia-item')?.classList.toggle('saindo', feito);
  setTimeout(() => _definirConcluido('tarefa', id, feito), feito ? 450 : 0);
}

function renderizarListaProcessos(lista) {
  const grid  = document.getElementById('lista-processos-db');
  const empty = document.getElementById('processos-empty');
  if (!grid) return;

  grid.querySelectorAll('.process-card[data-db], .section-sep[data-dyn], .tb-wrap[data-dyn]').forEach(el => el.remove());

  const visao = _visaoProcessos();
  window._listaFiltrada = lista;   // "Exportar" usa isto na visão de cartões
  grid.classList.toggle('modo-tabela', visao === 'tabela');
  document.querySelectorAll('.visao-toggle button').forEach(b => b.classList.toggle('ativo', b.dataset.visao === visao));

  const sub = document.getElementById('processos-sub-header');
  if (sub) sub.textContent = lista.length ? `${lista.length} processo(s) ativo(s)` : 'Nenhum processo cadastrado';

  // Separar favoritos × outros e ordenar por recência
  const favs   = lista.filter(p => p.favorito && !p._isShared).sort(_sortRecente);
  const outros = lista.filter(p => !p.favorito || p._isShared).sort(_sortRecente);

  if (!lista.length) {
    if (empty) empty.style.display = 'block';
    return;
  }
  if (empty) empty.style.display = 'none';

  if (visao === 'tabela') {
    _renderTabela(grid, empty, lista);
    return;
  }

  const fmtHora = iso => {
    if (!iso) return 'nunca verificado';
    const h = Math.floor((Date.now() - new Date(iso)) / 3600000);
    if (h < 1)  return 'há menos de 1h';
    if (h < 24) return `há ${h}h`;
    return `há ${Math.floor(h/24)}d`;
  };

  const statusCls = s => (s || 'Ativo').toLowerCase().replace(/\s/g, '-');
  const areaMap   = { 'Cível':'civil','Trabalhista':'trabalhista','Criminal':'criminal','Tributário':'tributario','Família':'familia','Previdenciário':'previdenciario' };

  const criarCard = p => {
    const temSync    = _temDatajud(p.datajud_index);
    const novImp     = _novidades(p).importantes;
    const temNotif   = novImp.length > 0;
    const isShared   = !!window._sharedSet?.[p.id];
    const sharedInfo = isShared ? window._sharedSet[p.id] : null;
    const myShares   = window._mySharesMap?.[p.id] || [];
    const rec        = _recenciaInfo(p);

    const card = document.createElement('div');
    card.className = `process-card${temNotif ? ' pc-notif' : ''}${isShared ? ' pc-compartilhado' : ''}${p.favorito && !isShared ? ' pc-favorito' : ''}`;
    card.setAttribute('data-db', p.id);
    card.onclick = () => abrirProcesso(p.id);

    const diasSemVerif = p.ultima_verificacao
      ? (Date.now() - new Date(p.ultima_verificacao)) / 86400000 : 999;
    // Sem datajud_index o processo nunca vai ser verificado (número
    // incompleto, tipo "AREsp 3254978" — ver _checarNumeroProcessoManual) —
    // isso precisa de um ícone claramente diferente, não só uma cor mais
    // fraca do mesmo ícone de "sincronizado", que passava despercebido.
    const syncIcone = temSync ? 'ti-cloud-check' : 'ti-cloud-off';
    const syncDot = !temSync ? '#d1d5db' : (diasSemVerif <= 7 ? '#22c55e' : '#f59e0b');
    const syncTip = !temSync
      ? 'Número incompleto — este processo não é verificado automaticamente'
      : (diasSemVerif <= 7 ? 'Atualizado via CNJ DataJud' : 'CNJ — verificação desatualizada');

    const avatarHtml = myShares.length ? (() => {
      const visiveis = myShares.slice(0, 3);
      const extra    = myShares.length - visiveis.length;
      const dots     = visiveis.map(s => {
        const iniciais = s.nome.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
        const nv       = s.nivel === 'total' ? 'nivel-total' : s.nivel === 'comentario' ? 'nivel-comentario' : 'nivel-leitura';
        const label    = s.nivel === 'total' ? 'Acesso total' : s.nivel === 'comentario' ? 'Comentários' : 'Leitura';
        return `<div class="pc-avatar-dot ${nv}" title="${_esc(s.nome)} — ${label}">${iniciais}</div>`;
      }).join('');
      const extraHtml = extra ? `<div class="pc-avatar-dot" style="background:#9ca3af" title="+ ${extra} pessoa(s)">+${extra}</div>` : '';
      return `<div class="pc-avatars">${dots}${extraHtml}</div>`;
    })() : '';

    card.innerHTML = `
      <div class="pc-top">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          <span class="pc-num">${_esc(p.numero) || '—'}</span>
          ${rec ?`<span class="recencia-badge ${rec.cls}">${rec.label}</span>` : ''}
        </div>
        <div style="display:flex;align-items:center;gap:5px">
          ${isShared ? `<span class="pc-share-badge"><i class="ti ti-share" style="font-size:9px"></i> ${_esc(sharedInfo.owner_nome.split(' ')[0])}</span>` : ''}
          <i class="ti ${syncIcone}" title="${syncTip}" style="font-size:12px;color:${syncDot};flex-shrink:0"></i>
          <span class="pc-status status-${statusCls(p.status)}">${p.status || 'Ativo'}</span>
          ${!isShared ? `
            <button class="pc-fav-btn${p.favorito ? ' ativo' : ''}" onclick="favoritar(event,'${p.id}')" title="${p.favorito ? 'Remover dos favoritos' : 'Favoritar'}">
              <i class="ti ${p.favorito ? 'ti-star-filled' : 'ti-star'}"></i>
            </button>
            <button class="btn-arquivar-card" title="Arquivar processo"
              onclick="pedirArquivar(event,'${p.id}')">
              <i class="ti ti-archive"></i>
            </button>` : ''}
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:4px;min-width:0" class="pc-title-row">
        <div class="pc-title" style="flex:1;min-width:0" id="pc-title-${p.id}">${
          _digitos(_nomeProc(p)) && _digitos(_nomeProc(p)) === _digitos(p.numero)
            ? '<span style="color:var(--gray-400);font-style:italic">Aguardando dados do tribunal…</span>'
            : _esc(_nomeProc(p))
        }</div>
        ${!isShared ? `<button onclick="editarApelidoCard(event,'${p.id}')" title="Editar apelido"
          style="background:none;border:none;padding:2px 4px;cursor:pointer;color:var(--gray-400);font-size:12px;flex-shrink:0;opacity:0;transition:opacity .15s"
          class="btn-edit-apelido-card">
          <i class="ti ti-pencil"></i>
        </button>` : ''}
      </div>
      ${p.apelido ? `<div style="font-size:11px;color:var(--gray-400);margin-top:-2px;margin-bottom:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${_esc(p.nome)}</div>` : ''}
      <div class="pc-client">
        <i class="ti ti-user" style="font-size:12px"></i>
        ${_esc(p.cliente) || 'Cliente não informado'}
        ${p.classe ? `<span style="margin-left:6px;color:var(--gray-400)">· ${_esc(p.classe)}</span>` : ''}
      </div>
      <div class="pc-meta" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
        <span class="badge badge-${areaMap[p.area] || 'civil'}">${_esc(p.area || 'Cível')}</span>
        ${temSync && !isShared ? `
          <button class="btn-atualizar-mini"
            onclick="verificarProcessoAgora(event,'${p.id}','${_jsArg(p.datajud_index)}','${_jsArg(p.numero)}')">
            <i class="ti ti-refresh"></i> Atualizar
          </button>` : ''}
        ${!isShared ? `<button class="pc-share-btn" onclick="abrirModalCompartilhar(event,'${p.id}')" title="Compartilhar processo">
          <i class="ti ti-user-plus" style="font-size:11px"></i> Compartilhar
        </button>` : `<span class="share-nivel-badge ${sharedInfo.nivel_acesso}">${sharedInfo.nivel_acesso === 'total' ? 'Acesso total' : sharedInfo.nivel_acesso === 'comentario' ? 'Comentários' : 'Leitura'}</span>`}
        ${avatarHtml}
      </div>
      ${(() => {
        const ultimoMov = p.movimentos_recentes?.[0];
        if (temNotif) {
          const mais = novImp.length - 1;
          return `<div class="pc-prazo" style="color:#1d4ed8;border-top-color:#dbeafe">
            <i class="ti ti-bell-ringing"></i>
            <span style="font-weight:600">${_esc(novImp[0].nome)}</span>${mais > 0 ? `<span class="nov-mais">+${mais}</span>` : ''}
          </div>`;
        }
        if (ultimoMov) {
          const nomeResumido = ultimoMov.nome.length > 55 ? ultimoMov.nome.slice(0, 55) + '…' : ultimoMov.nome;
          const dataFormatada = ultimoMov.data ? new Date(ultimoMov.data).toLocaleDateString('pt-BR', { day:'2-digit', month:'short' }) : '';
          return `<div class="pc-prazo" title="${_esc(ultimoMov.nome)}">
            <i class="ti ti-clock" style="font-size:13px"></i>
            <span>${dataFormatada ? dataFormatada + ' · ' : ''}${_esc(nomeResumido)}</span>
          </div>`;
        }
        return `<div class="pc-prazo"><i class="ti ti-pencil" style="font-size:13px"></i> Sem movimentações</div>`;
      })()}`;

    return card;
  };

  // Injetar separadores e cards por seção
  const mkSep = (icon, texto, extraCls = '') => {
    const sep = document.createElement('div');
    sep.className = `section-sep${extraCls ? ' ' + extraCls : ''}`;
    sep.setAttribute('data-dyn', '1');
    sep.innerHTML = `<i class="ti ${icon}"></i> ${texto}`;
    return sep;
  };

  if (favs.length) {
    grid.insertBefore(mkSep('ti-star-filled', 'Favoritos', 'fav-sep'), empty);
    favs.forEach(p => grid.insertBefore(criarCard(p), empty));
  }
  if (favs.length && outros.length) {
    grid.insertBefore(mkSep('ti-list', 'Todos os processos'), empty);
  }
  outros.forEach(p => grid.insertBefore(criarCard(p), empty));
}

// ── TABELA (visão padrão de Meus Processos) ─────────────────────────────────
// Uma linha por processo, ordenável pelo cabeçalho (padrão: movimentação mais
// recente primeiro), seleção em lote (arquivar/exportar) e ações no "⋯".
// A visão de cartões continua disponível no botão ao lado dos filtros.

// Escolha do usuário entre Tabela e Cartões. Fica na conta (user_metadata),
// então vale em qualquer computador/celular; o localStorage é só um atalho
// pra não piscar a visão errada antes do login carregar.
function _visaoProcessos() {
  const daConta = window._user?.user_metadata?.visao_processos;
  if (daConta === 'cards' || daConta === 'tabela') return daConta;
  try { return localStorage.getItem('mp_visao_processos') === 'cards' ? 'cards' : 'tabela'; }
  catch { return 'tabela'; }
}

function trocarVisaoProcessos(v) {
  if (v !== 'cards' && v !== 'tabela') return;
  if (_visaoProcessos() === v) return;
  try { localStorage.setItem('mp_visao_processos', v); } catch {}
  if (window._user) {
    window._user.user_metadata = { ...window._user.user_metadata, visao_processos: v };
    _supabase.auth.updateUser({ data: { visao_processos: v } }).then(() => {}, () => {});   // não trava a troca
  }
  filtrarProcessos();
}

let _tbOrdem = { col: 'data', dir: 'desc' };
const _tbSel = new Set();
let _tbLista = [];

function _siglaTribunal(p) {
  return p.datajud_index ? p.datajud_index.replace('api_publica_', '').toUpperCase() : null;
}

// Dias de calendário (local) até hoje — não "24h atrás": publicação do DJEN
// vem com T00:00 e cairia no dia errado.
function _diasCalendario(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d)) return null;
  const a = new Date(); a.setHours(0, 0, 0, 0);
  d.setHours(0, 0, 0, 0);
  return Math.round((a - d) / 86400000);
}

// Link pro processo no site do tribunal. Testado em 15/10/2026 com processos
// reais: STJ, TJSP (1º e 2º grau), TJAL 1º grau e TRTs abrem o processo direto.
// PJe (TJDFT, TRF1, TJMG), Projudi (TJGO), TJRJ e 2º grau do TJAL não aceitam
// link direto — abre a consulta pública e o número vai copiado pra colar.
function _linkTribunal(p) {
  const n = p?.numero || '';
  const m = /^(\d{7})-(\d{2})\.(\d{4})\.\d\.\d{2}\.(\d{4})$/.exec(n);
  if (!m) return null;
  const [, seq, dv, ano, origem] = m;
  const g2  = origem === '0000';
  const idx = (p.datajud_index || '').replace('api_publica_', '');
  const sigla = idx.toUpperCase();
  const esaj = host => g2
    ? `https://${host}/cposg/search.do?conversationId=&paginaConsulta=0&cbPesquisa=NUMPROC&numeroDigitoAnoUnificado=${seq}-${dv}.${ano}&foroNumeroUnificado=${origem}&dePesquisaNuUnificado=${n}&dePesquisaNuUnificado=UNIFICADO&dePesquisa=&tipoNuProcesso=UNIFICADO`
    : `https://${host}/cpopg/search.do?conversationId=&cbPesquisa=NUMPROC&numeroDigitoAnoUnificado=${seq}-${dv}.${ano}&foroNumeroUnificado=${origem}&dadosConsulta.valorConsultaNuUnificado=${n}&dadosConsulta.valorConsultaNuUnificado=UNIFICADO&dadosConsulta.valorConsulta=&dadosConsulta.tipoNuProcesso=UNIFICADO`;
  const direto   = url => ({ url, direto: true, sigla });
  const consulta = url => ({ url, direto: false, sigla });

  if (idx === 'stj')  return direto(_urlConsultaSTJ(n));
  if (idx === 'tjsp') return direto(esaj('esaj.tjsp.jus.br'));
  if (idx === 'tjal') return g2 ? consulta('https://www2.tjal.jus.br/cposg5/open.do') : direto(esaj('www2.tjal.jus.br'));
  if (/^trt\d+$/.test(idx)) return direto(`https://pje.${idx}.jus.br/consultaprocessual/detalhe-processo/${n}`);
  if (idx === 'tjdft') return consulta(`https://${g2 ? 'pje2i' : 'pje'}-consultapublica.tjdft.jus.br/consultapublica/ConsultaPublica/listView.seam`);
  if (idx === 'trf1')  return consulta(`https://pje${g2 ? '2g' : '1g'}-consultapublica.trf1.jus.br/consultapublica/ConsultaPublica/listView.seam`);
  if (idx === 'tjgo')  return consulta('https://projudi.tjgo.jus.br/BuscaProcesso');
  if (idx === 'tjmg')  return consulta('https://pje-consulta-publica.tjmg.jus.br/');
  if (idx === 'tjrj')  return consulta('https://www3.tjrj.jus.br/consultaprocessual/');
  return null;
}

// Número do STJ guardado pela fila de conversão (ex: "AREsp 3254978") — o
// processo é acompanhado pelo CNJ de origem, mas o advogado consulta no STJ.
function _linkSTJRegistro(p) {
  const r = p?.numero_registro_superior;
  if (!r || !/^a?resp\s/i.test(r)) return null;
  return _urlConsultaSTJ(r);
}

// Consulta processual do STJ (a antiga, processo.stj.jus.br, foi desativada em
// 12/2026). Link direto: ?nu= número único (20 dígitos) ou ?cn= "AREsp 3254978";
// qualquer outro valor em ?cn= dá "valor inválido" — aí abre a página de busca.
function _urlConsultaSTJ(numero) {
  const base = 'https://consulta-processo.web.stj.jus.br/';
  const d = String(numero ?? '').replace(/\D/g, '');
  if (d.length === 20) return `${base}resultados?nu=${d}`;
  const termo = _normalizarNumeroSTJ(numero);
  return termo ? `${base}resultados?cn=${encodeURIComponent(termo)}` : base;
}

function _abrirNoTribunal(evt, id) {
  evt.stopPropagation();
  const p = (window._processosDB || []).find(x => x.id === id);
  const l = _linkTribunal(p);
  if (!l) return;
  if (!l.direto) {
    navigator.clipboard?.writeText(p.numero).catch(() => {});
    showToast(`Número copiado — cole (Ctrl+V) na busca do ${l.sigla}.`);
  }
  if (evt.currentTarget?.tagName !== 'A') window.open(l.url, '_blank', 'noopener');
}

// Status com significado (o "Ativo" de antes era igual pra todo mundo)
function _statusTabela(p) {
  if (_temNovidade(p))                                       return { k: 'novo',   txt: 'Novo',          ordem: 0 };
  if (!p.datajud_index)                                      return { k: 'semtrib', txt: 'Sem tribunal', ordem: 1 };
  const d = _ultimaAtividadeDias(p);
  if (d > 30)                                                return { k: 'parado', txt: d >= 9999 ? 'Sem movimentação' : 'Parado', ordem: 2 };
  return                                                            { k: 'emdia',  txt: 'Em dia',        ordem: 3 };
}

function _tbOrdenar(col) {
  _tbOrdem = _tbOrdem.col === col
    ? { col, dir: _tbOrdem.dir === 'asc' ? 'desc' : 'asc' }
    : { col, dir: col === 'data' ? 'desc' : 'asc' };   // prazo começa pelo mais próximo
  filtrarProcessos();
}

function _tbTitulo(p) { return p.apelido || p.cliente || _nomeProc(p) || p.numero || '—'; }

function _tbComparar(a, b) {
  // Favorito fica sempre no topo, qualquer que seja a ordenação escolhida
  const fav = p => (p.favorito && !window._sharedSet?.[p.id]) ? 1 : 0;
  if (fav(a) !== fav(b)) return fav(b) - fav(a);

  const { col, dir } = _tbOrdem;
  const s = dir === 'asc' ? 1 : -1;
  let r = 0;
  if (col === 'data')     r = _ultimaAtividade(a).localeCompare(_ultimaAtividade(b));
  if (col === 'cliente')  r = _tbTitulo(a).localeCompare(_tbTitulo(b), 'pt-BR', { sensitivity: 'base' });
  if (col === 'tribunal') r = (_siglaTribunal(a) || '~').localeCompare(_siglaTribunal(b) || '~');
  if (col === 'status')   r = _statusTabela(a).ordem - _statusTabela(b).ordem;
  if (col === 'prazo') {
    const pa = _tbPrazos.get(a.id)?.data, pb = _tbPrazos.get(b.id)?.data;
    if (!pa || !pb) return (pa ? -1 : 0) + (pb ? 1 : 0) || _ultimaAtividade(b).localeCompare(_ultimaAtividade(a));   // sem prazo sempre no fim
    r = pa.localeCompare(pb);
  }
  return r * s || _ultimaAtividade(b).localeCompare(_ultimaAtividade(a));
}

// Próximo prazo de cada processo = eventos (agenda, de hoje em diante) +
// tarefas com prazo ainda abertas (inclusive vencidas) ligados a ele — o mesmo
// que a aba "Prazos do Processo" mostra. Calculado 1x por render, em memória.
let _tbPrazos = new Map();
function _tbCalcularPrazos() {
  const hoje = new Date().toLocaleDateString('sv');   // AAAA-MM-DD no fuso local
  const m = new Map();
  const add = (pid, item) => { if (!pid) return; const a = m.get(pid); if (!a || item.data < a.data) m.set(pid, item); };
  for (const e of _eventosDB || []) if (e.processo_id && !e.concluido && e.data >= hoje) add(e.processo_id, { data: e.data, titulo: e.titulo });
  for (const t of _tarefasPrazoDB || []) if (t.processo_id && t.prazo) add(t.processo_id, { data: t.prazo, titulo: t.titulo });
  _tbPrazos = m;
}
function _tbDiasPrazo(p) {
  const pz = _tbPrazos.get(p.id);
  return pz ? -_diasCalendario(pz.data + 'T12:00:00') : null;   // positivo = futuro
}

let _tbFiltro = 'todos';
const _TB_FILTROS = [
  { k: 'todos',   txt: 'Todos',            teste: () => true },
  // Hoje/semana pelo dia em que a novidade CHEGOU (ver _ultimaChegada), não pela
  // data do andamento — com o atraso do CNJ, o que chegou hoje ficava de fora.
  { k: 'hoje',    txt: 'Atualizados hoje', teste: p => _ultimaAtividadeDias(p) === 0 },
  { k: 'semana',  txt: 'Atualizados na semana', teste: p => _ultimaAtividadeDias(p) <= 6 },
  { k: 'prazo',   txt: 'Prazos em 7 dias', teste: p => { const d = _tbDiasPrazo(p); return d !== null && d <= 7; } },
  { k: 'novo',    txt: 'Com novidade não lida', teste: p => _statusTabela(p).k === 'novo' },
  { k: 'semtrib', txt: 'Sem tribunal',     teste: p => _statusTabela(p).k === 'semtrib' },
];

function _tbFiltrar(k) { _tbFiltro = _tbFiltro === k ? 'todos' : k; filtrarProcessos(); }

// Prazos (eventos/tarefas) chegam depois dos processos — redesenha a tabela
// pra coluna "Próximo prazo" e o resumo não ficarem vazios na 1ª carga.
function _tbRedesenharSeVisivel() {
  if (_visaoProcessos() === 'tabela' && document.getElementById('page-processos')?.classList.contains('active')) filtrarProcessos();
}

// "Espiar": linhas expandidas sem sair da lista
const _tbAbertos = new Set();
function _tbEspiar(evt, id) {
  evt.stopPropagation();
  if (_tbAbertos.has(id)) _tbAbertos.delete(id); else _tbAbertos.add(id);
  const tr = document.querySelector(`.tb tr[data-db="${id}"]`);
  if (!tr) return;
  tr.classList.toggle('tb-aberto', _tbAbertos.has(id));
  const prox = tr.nextElementSibling;
  if (prox?.classList.contains('tb-espiar')) prox.remove();
  if (_tbAbertos.has(id)) tr.insertAdjacentHTML('afterend', _tbEspiarHtml((window._processosDB || []).find(p => p.id === id)));
}

function _tbEspiarHtml(p) {
  if (!p) return '';
  const fmt = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' }); };
  // Mesma leitura do histórico do processo: novidade importante com NOVO,
  // rotina em cinza, repetidos juntos. Espiar não marca como lido.
  const ctx = [...(p.movimentos_recentes || []), ...(p.novos_movimentos || [])];
  const novos = new Set(p.notificacao_pendente ? (p.novos_movimentos || []).map(_chaveMov) : []);
  const movs = _agruparRepetidos(p.movimentos_recentes || []).slice(0, 5).map(m => {
    const mm = (m.nome || '').match(/^DJEN\s*[—-]\s*(.*)$/);
    const rotina = _movRotina(m, ctx), novo = novos.has(_chaveMov(m)) && !rotina;
    return `<li class="${rotina ? 'tb-esp-rotina' : ''}${novo ? ' tb-esp-novo' : ''}"><span class="tb-esp-dt">${fmt(m.data)}</span><span class="tb-esp-tx">${mm ? '<span class="tb-fonte">DJEN</span>' + _esc(mm[1]) : _esc(m.nome)}${m._vezes > 1 ? ` <span class="nov-vezes">×${m._vezes}</span>` : ''}${novo ? ' <span class="cnj-tl-novo-badge">NOVO</span>' : ''}${_hrefExterno(m._url) ? `<a class="tb-esp-link" href="${_hrefExterno(m._url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="Ler a publicação no DJEN"><i class="ti ti-external-link"></i></a>` : ''}</span></li>`;
  }).join('');
  const hoje = new Date().toLocaleDateString('sv');
  const prazos = [
    ...(_eventosDB || []).filter(e => e.processo_id === p.id && !e.concluido && e.data >= hoje).map(e => ({ data: e.data, titulo: e.titulo })),
    ...(_tarefasPrazoDB || []).filter(t => t.processo_id === p.id && t.prazo).map(t => ({ data: t.prazo, titulo: t.titulo })),
  ].sort((a, b) => a.data.localeCompare(b.data)).slice(0, 3);
  const info = [
    p.parte_contraria ? `<span><small>Parte contrária</small>${_esc(p.parte_contraria)}</span>` : '',
    p.classe ? `<span><small>Classe</small>${_esc(p.classe)}</span>` : '',
    p.orgao_julgador ? `<span><small>Órgão</small>${_esc(p.orgao_julgador)}</span>` : '',
    p.numero_registro_superior ? `<span><small>Nº no tribunal superior</small>${_esc(p.numero_registro_superior)}</span>` : '',
  ].join('');
  const lt = _linkTribunal(p);
  return `<tr class="tb-espiar"><td></td><td></td><td colspan="7">
    <div class="tb-esp">
      ${info ? `<div class="tb-esp-info">${info}</div>` : ''}
      <div class="tb-esp-cols">
        <div><h4>Últimas movimentações</h4>${movs ? `<ul>${movs}</ul>` : '<p class="tb-vazio">Nenhuma movimentação ainda.</p>'}</div>
        <div><h4>Prazos</h4>${prazos.length ? `<ul>${prazos.map(z => `<li><span class="tb-esp-dt">${fmt(z.data + 'T12:00:00')}</span><span class="tb-esp-tx">${_esc(z.titulo)}</span></li>`).join('')}</ul>` : '<p class="tb-vazio">Nenhum prazo cadastrado.</p>'}</div>
      </div>
      <div class="tb-esp-acoes">
        <button class="tb-lote-btn" onclick="abrirProcesso('${p.id}')">Abrir processo</button>
        ${p.notificacao_pendente ? `<button class="tb-lote-btn" onclick="_marcarLidosUI(['${p.id}'])"><i class="ti ti-checks"></i> Marcar como lido</button>` : ''}
        ${lt ? `<button class="tb-lote-btn" onclick="_abrirNoTribunal(event,'${p.id}')"><i class="ti ti-external-link"></i> Abrir no ${_esc(lt.sigla)}</button>` : ''}
      </div>
    </div></td></tr>`;
}

function _renderTabela(grid, empty, lista) {
  _tbCalcularPrazos();
  const cont = Object.fromEntries(_TB_FILTROS.map(f => [f.k, lista.filter(f.teste).length]));
  if (_tbFiltro !== 'todos' && !cont[_tbFiltro]) _tbFiltro = 'todos';
  const filtro = _TB_FILTROS.find(f => f.k === _tbFiltro);
  const venceHoje = lista.some(p => { const d = _tbDiasPrazo(p); return d !== null && d <= 0; });

  // Resumo do dia: cada número é também um filtro (clicar de novo desfaz)
  const tile = (k, rotulo, extraCls = '', alerta = '') => {
    const n = cont[k];
    if (k === 'semtrib' && !n) return '';
    return `<button class="tb-res${_tbFiltro === k ? ' on' : ''}${n ? '' : ' zero'}${extraCls}" onclick="_tbFiltrar('${k}')" ${n ? '' : 'disabled'}>
      <b>${n}</b><span>${rotulo}</span>${alerta ? `<em>${alerta}</em>` : ""}</button>`;
  };
  const resumo = `<div class="tb-resumo">
    ${tile('hoje', 'atualizados hoje', ' tb-res-hoje')}
    ${tile('semana', 'atualizados na semana')}
    ${tile('prazo', 'prazos nos próximos 7 dias', venceHoje ? ' tb-res-alerta' : '', venceHoje ? 'tem prazo vencendo ou vencido' : '')}
    ${tile('novo', 'com novidade não lida')}
    ${tile('semtrib', 'sem tribunal identificado', ' tb-res-aviso')}
  </div>`;

  _tbLista = lista.filter(filtro.teste).sort(_tbComparar);
  const ids = new Set(_tbLista.map(p => p.id));
  for (const id of [..._tbSel]) if (!ids.has(id)) _tbSel.delete(id);   // some do filtro = sai da seleção

  const seta = col => _tbOrdem.col !== col ? '<i class="ti ti-arrows-sort tb-seta"></i>'
    : `<i class="ti ti-arrow-${_tbOrdem.dir === 'asc' ? 'up' : 'down'} tb-seta on"></i>`;
  const th = (col, txt, cls = '') => `<th class="tb-ord ${cls}" onclick="_tbOrdenar('${col}')">${txt}${seta(col)}</th>`;

  const wrap = document.createElement('div');
  wrap.className = 'tb-wrap';
  wrap.setAttribute('data-dyn', '1');
  wrap.innerHTML = `
    ${resumo}
    ${_tbFiltro !== 'todos' ? `<div class="tb-filtro-ativo">Mostrando <b>${_tbLista.length}</b> · ${filtro.txt.toLowerCase()} <button onclick="_tbFiltrar('todos')">ver todos os ${lista.length}</button>${_tbFiltro === 'novo' ? `<button class="tb-lidos-btn" onclick="_tbMarcarTodosLidos()"><i class="ti ti-checks"></i> Marcar todos como lidos</button>` : ''}</div>` : ''}
    <div class="tb-lote" id="tb-lote"></div>
    <div class="tb-caixa">
      <table class="tb">
        <thead><tr>
          <th class="tb-chk"><input type="checkbox" id="tb-todos" onclick="_tbSelecionarTodos(this.checked)" aria-label="Selecionar todos"></th>
          <th class="tb-col-esp" aria-label="Espiar"></th>
          ${th('cliente', 'Cliente')}
          <th class="tb-col-mov">Última movimentação</th>
          ${th('data', 'Data', 'tb-col-data')}
          ${th('prazo', 'Próximo prazo', 'tb-col-prazo')}
          ${th('tribunal', 'Tribunal', 'tb-col-trib')}
          ${th('status', 'Status', 'tb-col-status')}
          <th class="tb-col-menu"></th>
        </tr></thead>
        <tbody>${(() => {
          const ehFav = p => p.favorito && !window._sharedSet?.[p.id];
          const ultimoFav = _tbLista.findLastIndex(ehFav);
          return _tbLista.map((p, i) => _tbLinha(p, i === ultimoFav && i < _tbLista.length - 1)
            + (_tbAbertos.has(p.id) ? _tbEspiarHtml(p) : '')).join('');
        })()}</tbody>
      </table>
    </div>`;
  grid.insertBefore(wrap, empty);
  _tbAtualizarLote();
}

function _tbLinha(p, fimFavoritos) {
  const isShared = !!window._sharedSet?.[p.id];
  const st       = _statusTabela(p);
  // Novo: a primeira novidade IMPORTANTE (rotina não aparece aqui), com "+N"
  // quando tem mais. Repetidas no mesmo dia contam uma vez.
  const impGrup  = st.k === 'novo' ? _agruparRepetidos(_novidades(p).importantes) : [];
  const ctx      = p.movimentos_recentes || [];
  const mov      = st.k === 'novo' ? impGrup[0] : (ctx.find(x => !_movRotina(x, ctx)) || ctx[0]);
  let texto = mov?.nome || '', fonte = '';
  const m = texto.match(/^DJEN\s*[—-]\s*(.*)$/);
  if (m) { fonte = 'DJEN'; texto = m[1]; }
  const extraMov = (mov?._vezes > 1 ? ` <span class="nov-vezes">×${mov._vezes}</span>` : '')
    + (impGrup.length > 1 ? ` <span class="nov-mais" title="${impGrup.length} novidades não lidas">+${impGrup.length - 1}</span>` : '');
  const d = mov?.data ? new Date(mov.data) : null;
  const ddmm = d && !isNaN(d)
    ? d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', ...(d.getFullYear() !== new Date().getFullYear() ? { year: '2-digit' } : {}) })
    : null;
  const dias = _diasCalendario(mov?.data);
  const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  // O CNJ publica com atraso: andamento de dias atrás que chegou agora ganha
  // um "chegou hoje" embaixo da data, senão parecia coisa velha.
  const chegou = mov ? _chegadaMov(mov) : '';
  const diasChegou = chegou ? _diasCalendario(chegou + 'T12:00:00') : null;
  const chegouTxt = chegou && chegou > String(mov.data || '').slice(0, 10) && diasChegou !== null && diasChegou <= 6
    ? `<small class="tb-chegou">chegou ${diasChegou === 0 ? 'hoje' : diasChegou === 1 ? 'ontem' : 'há ' + diasChegou + 'd'}</small>` : '';
  const dataTxt = (!ddmm ? '<span class="tb-vazio">—</span>'
    : dias === 0 ? '<span class="tb-dt-hoje">Hoje</span>'
    : dias === 1 ? `<span class="tb-dt-semana">Ontem</span><small>${ddmm}</small>`
    : dias !== null && dias <= 6 ? `<span class="tb-dt-semana">${SEMANA[d.getDay()]}</span><small>${ddmm}</small>`
    : ddmm) + chegouTxt;
  const sigla = _siglaTribunal(p);
  const link  = _linkTribunal(p);
  const aguardando = !p.apelido && !p.cliente && _digitos(_nomeProc(p)) && _digitos(_nomeProc(p)) === _digitos(p.numero);
  const sel = _tbSel.has(p.id);

  const pz = _tbPrazos.get(p.id);
  const dp = _tbDiasPrazo(p);
  const prazoTxt = !pz ? '<span class="tb-vazio">—</span>'
    : dp < 0   ? `<span class="tb-pz tb-pz-vencido">venceu há ${-dp}d</span>`
    : dp === 0 ? '<span class="tb-pz tb-pz-hoje">vence hoje</span>'
    : dp === 1 ? '<span class="tb-pz tb-pz-perto">amanhã</span>'
    : dp <= 7  ? `<span class="tb-pz tb-pz-perto">em ${dp} dias</span>`
    : `<span class="tb-pz">${new Date(pz.data + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}</span>`;
  const aberto = _tbAbertos.has(p.id);

  return `<tr data-db="${p.id}" class="${st.k === 'novo' ? 'tb-novo' : ''}${sel ? ' tb-sel' : ''}${fimFavoritos ? ' tb-fim-fav' : ''}${aberto ? ' tb-aberto' : ''}" onclick="abrirProcesso('${p.id}')">
    <td class="tb-chk" onclick="event.stopPropagation()"><input type="checkbox" ${sel ? 'checked' : ''} ${isShared ? 'disabled title="Compartilhado com você — ações em lote só nos seus processos"' : ''} onclick="_tbSelecionar('${p.id}', this.checked)" aria-label="Selecionar"></td>
    <td class="tb-col-esp" onclick="_tbEspiar(event,'${p.id}')" title="${aberto ? 'Fechar' : 'Espiar sem abrir o processo'}"><span class="tb-espiar-btn"><i class="ti ti-chevron-right"></i></span></td>
    <td class="tb-cli">
      <div class="tb-nome"><span class="pc-title" id="pc-title-${p.id}">${aguardando ? '<em class="tb-aguardando">Aguardando dados do tribunal…</em>' : _esc(_tbTitulo(p))}</span>${p.favorito && !isShared ? '<i class="ti ti-star-filled tb-fav" title="Favorito"></i>' : ''}</div>
      <div class="tb-num">${_esc(p.numero) || '—'}${isShared ? ` · <span class="tb-shared">de ${_esc(window._sharedSet[p.id].owner_nome.split(' ')[0])}</span>` : ''}</div>
    </td>
    <td class="tb-mov" title="${_esc(mov?.nome || '')}">${mov ? `<div class="tb-mov-in"><span class="tb-mov-tx">${fonte ? `<span class="tb-fonte">${fonte}</span>` : ''}${_esc(texto)}</span>${extraMov}</div>` : '<span class="tb-vazio">—</span>'}</td>
    <td class="tb-col-data">${dataTxt}</td>
    <td class="tb-col-prazo" title="${pz ? _esc(pz.titulo) : ''}">${prazoTxt}</td>
    <td class="tb-col-trib">${!sigla ? '<span class="tb-vazio">—</span>'
      : link ? `<a class="tb-trib-link" href="${_esc(link.url)}" target="_blank" rel="noopener" onclick="_abrirNoTribunal(event,'${p.id}')"
          title="${link.direto ? `Abrir o processo no site do ${_esc(sigla)}` : `Abrir a consulta do ${_esc(sigla)} — o número vai copiado, é só colar`}">${_esc(sigla)}<i class="ti ti-arrow-up-right"></i></a>`
      : _esc(sigla)}</td>
    <td class="tb-col-status"><span class="tb-st tb-st-${st.k}">${st.txt}</span>${sigla
      ? `<span class="tb-trib-inline">${link ? `<a class="tb-trib-link" href="${_esc(link.url)}" target="_blank" rel="noopener" onclick="_abrirNoTribunal(event,'${p.id}')">${_esc(sigla)}<i class="ti ti-arrow-up-right"></i></a>` : _esc(sigla)}</span>` : ''}</td>
    <td class="tb-col-menu" onclick="event.stopPropagation()">${isShared ? '' : `<button class="tb-menu-btn" title="Mais ações" onclick="_tbAbrirMenu(event,'${p.id}')"><i class="ti ti-dots-vertical"></i></button>`}</td>
  </tr>`;
}

function _tbSelecionar(id, marcado) {
  if (marcado) _tbSel.add(id); else _tbSel.delete(id);
  document.querySelector(`.tb tr[data-db="${id}"]`)?.classList.toggle('tb-sel', marcado);
  _tbAtualizarLote();
}

function _tbSelecionarTodos(marcado) {
  for (const p of _tbLista) {
    if (window._sharedSet?.[p.id]) continue;
    if (marcado) _tbSel.add(p.id); else _tbSel.delete(p.id);
  }
  document.querySelectorAll('.tb tbody tr').forEach(tr => {
    const cb = tr.querySelector('input[type=checkbox]');
    if (cb && !cb.disabled) { cb.checked = marcado; tr.classList.toggle('tb-sel', marcado); }
  });
  _tbAtualizarLote();
}

function _tbAtualizarLote() {
  const n = _tbSel.size, total = _tbLista.filter(p => !window._sharedSet?.[p.id]).length;
  const todos = document.getElementById('tb-todos');
  if (todos) { todos.checked = n > 0 && n === total; todos.indeterminate = n > 0 && n < total; }
  const lote = document.getElementById('tb-lote');
  if (!lote) return;
  lote.classList.toggle('on', n > 0);
  const naoLidos = [..._tbSel].filter(id => (window._processosDB || []).find(p => p.id === id)?.notificacao_pendente).length;
  lote.innerHTML = n ? `
    <span><b>${n}</b> selecionado${n > 1 ? 's' : ''}</span>
    ${naoLidos ? `<button class="tb-lote-btn" onclick="_marcarLidosUI([..._tbSel])"><i class="ti ti-checks"></i> Marcar como lido</button>` : ''}
    <button class="tb-lote-btn" onclick="_tbExportar(true)"><i class="ti ti-download"></i> Exportar</button>
    <button class="tb-lote-btn" onclick="_tbArquivarSelecionados()"><i class="ti ti-archive"></i> Arquivar</button>
    <button class="tb-lote-btn tb-lote-limpar" onclick="_tbSelecionarTodos(false)">Limpar seleção</button>` : '';
}

async function _tbArquivarSelecionados() {
  const ids = [..._tbSel].filter(id => !window._sharedSet?.[id]);
  if (!ids.length) return;
  const ok = await _confirmar(
    `${ids.length} processo${ids.length > 1 ? 's vão' : ' vai'} para "Arquivados & Encerrados". Dá para restaurar depois.`,
    'Arquivar processos', { textoOk: 'Arquivar', icone: '🗂️' });
  if (!ok) return;
  const { error } = await _supabase.from('processos')
    .update({ status: 'Arquivado', notificacao_pendente: false, email_pendente: false })
    .in('id', ids);
  if (error) { showToast('Erro ao arquivar: ' + error.message); return; }
  _tbSel.clear();
  showToast(`${ids.length} processo(s) arquivado(s). Acesse Arquivados & Encerrados para restaurar.`);
  carregarProcessos();
}

// "Marcar todos como lidos": leva junto os que só têm rotina pendente (não
// aparecem como "Novo", mas continuavam marcados no banco).
async function _tbMarcarTodosLidos() {
  const lista = window._processosDB || [];
  const visiveis = lista.filter(_temNovidade).length;
  const ids = lista.filter(p => p.notificacao_pendente).map(p => p.id);
  if (!ids.length) { showToast('Já está tudo lido.'); return; }
  const ok = await _confirmar(
    `${visiveis || ids.length} processo${(visiveis || ids.length) > 1 ? 's deixam' : ' deixa'} de aparecer como "Novo". O histórico de cada um continua igual.`,
    'Marcar todos como lidos', { textoOk: 'Marcar como lidos', icone: '✓' });
  if (!ok) return;
  const erro = await _marcarLidos(ids);
  if (erro) { showToast('Não deu pra marcar como lido: ' + erro.message, 'error'); return; }
  _tbFiltro = 'todos';
  showToast('Tudo marcado como lido.', 'success');
  atualizarBell();
  carregarProcessos();
}

// Planilha pro Excel em português: ";" como separador e BOM pra acentuação.
function _tbExportar(soSelecionados) {
  const lista = soSelecionados ? _tbLista.filter(p => _tbSel.has(p.id))
    : _visaoProcessos() === 'tabela' ? _tbLista : [...(window._listaFiltrada || [])].sort(_sortRecente);
  if (!lista.length) { showToast('Nada para exportar.'); return; }
  const cel = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const linhas = [['Cliente', 'Apelido', 'Número', 'Classe', 'Tribunal', 'Status', 'Última movimentação', 'Data'].map(cel).join(';')];
  for (const p of lista) {
    const mov = p.movimentos_recentes?.[0];
    linhas.push([
      p.cliente, p.apelido, p.numero, p.classe || p.nome, _siglaTribunal(p) || '', _statusTabela(p).txt,
      mov?.nome || '', mov?.data ? new Date(mov.data).toLocaleDateString('pt-BR') : '',
    ].map(cel).join(';'));
  }
  const blob = new Blob(['﻿' + linhas.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `processos-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// Menu "⋯" — um só, reaproveitado, posicionado junto do botão clicado
function _tbAbrirMenu(evt, id) {
  evt.stopPropagation();
  const p = (window._processosDB || []).find(x => x.id === id);
  if (!p) return;
  let menu = document.getElementById('tb-menu');
  if (!menu) {
    menu = document.createElement('div');
    menu.id = 'tb-menu';
    menu.className = 'tb-menu';
    document.body.appendChild(menu);
    document.addEventListener('click', () => menu.classList.remove('on'));
    window.addEventListener('scroll', () => menu.classList.remove('on'), true);
  }
  const item = (icone, txt, acao, perigo) => `<button class="${perigo ? 'perigo' : ''}" onclick="${acao}"><i class="ti ${icone}"></i>${txt}</button>`;
  const lt = _linkTribunal(p), ls = _linkSTJRegistro(p);
  menu.innerHTML = [
    lt ? item('ti-external-link', `Abrir no site do ${lt.sigla}`, `_abrirNoTribunal(event,'${id}')`) : '',
    ls ? `<button onclick="window.open('${ls}','_blank','noopener')"><i class="ti ti-external-link"></i>Abrir no STJ (${_esc(p.numero_registro_superior)})</button>` : '',
    lt || ls ? '<hr>' : '',
    _temDatajud(p.datajud_index) ? item('ti-refresh', 'Atualizar agora', `verificarProcessoAgora(event,'${id}','${_jsArg(p.datajud_index)}','${_jsArg(p.numero)}')`) : '',
    item('ti-pencil', 'Editar apelido', `editarApelidoCard(event,'${id}')`),
    item('ti-user-plus', 'Compartilhar', `abrirModalCompartilhar(event,'${id}')`),
    item(p.favorito ? 'ti-star-off' : 'ti-star', p.favorito ? 'Remover dos favoritos' : 'Favoritar', `favoritar(event,'${id}')`),
    '<hr>',
    item('ti-archive', 'Arquivar', `pedirArquivar(event,'${id}')`, true),
  ].join('');
  const r = evt.currentTarget.getBoundingClientRect();
  const z = parseFloat(getComputedStyle(document.body).zoom) || 1;   // body tem zoom: 112%
  menu.style.top  = `${(r.bottom + 4) / z}px`;
  menu.style.left = `${(r.right - 220) / z}px`;
  menu.classList.add('on');
}

function filtrarProcessos() {
  const q      = (document.getElementById('filter-texto')?.value   || '').toLowerCase().trim();
  const area   = (document.getElementById('filter-area')?.value    || '');
  const status = (document.getElementById('filter-status')?.value  || '');

  let lista = window._processosDB || [];

  if (q) {
    lista = lista.filter(p =>
      (p.numero  || '').toLowerCase().includes(q) ||
      (p.numero_registro_superior || '').toLowerCase().includes(q) ||
      (p.historico_numeros || []).some(h => (h.numero || '').toLowerCase().includes(q)) ||
      (p.nome    || '').toLowerCase().includes(q) ||
      (p.apelido || '').toLowerCase().includes(q) ||
      (p.cliente || '').toLowerCase().includes(q) ||
      (p.classe  || '').toLowerCase().includes(q)
    );
  }
  if (area)   lista = lista.filter(p => (p.area   || 'Cível') === area);
  if (status) lista = lista.filter(p => (p.status || 'Ativo') === status);
  if (window._filtroSemana) {
    lista = lista.filter(p => _ultimaAtividadeDias(p) <= 7);
    const chip = document.getElementById('chip-semana');
    if (chip) chip.style.display = 'inline-flex';
  } else {
    const chip = document.getElementById('chip-semana');
    if (chip) chip.style.display = 'none';
  }

  renderizarListaProcessos(lista);
}

let _topbarSearchTimer;
function topbarSearch(q) {
  const drop = document.getElementById('topbar-search-drop');
  if (!drop) return;
  if (!(q || '').trim()) { drop.style.display = 'none'; return; }
  clearTimeout(_topbarSearchTimer);
  _topbarSearchTimer = setTimeout(() => _topbarSearchRun(q), 150);
}
function _topbarSearchRun(q) {
  const drop = document.getElementById('topbar-search-drop');
  if (!drop) return;
  const term = (q || '').toLowerCase().trim();
  if (!term) { drop.style.display = 'none'; return; }

  const resultados = (window._processosDB || []).filter(p =>
    (p.numero  || '').toLowerCase().includes(term) ||
    (p.numero_registro_superior || '').toLowerCase().includes(term) ||
    (p.historico_numeros || []).some(h => (h.numero || '').toLowerCase().includes(term)) ||
    (p.nome    || '').toLowerCase().includes(term) ||
    (p.apelido || '').toLowerCase().includes(term) ||
    (p.cliente || '').toLowerCase().includes(term)
  ).slice(0, 6);

  if (!resultados.length) {
    drop.innerHTML = `<div style="padding:12px 16px;font-size:13px;color:var(--gray-400)">Nenhum resultado encontrado</div>`;
    drop.style.display = 'block';
    return;
  }

  drop.innerHTML = resultados.map(p => `
    <div onmousedown="topbarSearchSelect('${p.id}')"
      style="padding:10px 16px;cursor:pointer;border-bottom:1px solid var(--gray-100);display:flex;flex-direction:column;gap:2px"
      onmouseover="this.style.background='var(--gray-50)'" onmouseout="this.style.background=''">
      <div style="font-size:13px;font-weight:600;color:var(--navy);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${_esc(_nomeProc(p))}</div>
      <div style="font-size:11px;color:var(--gray-400)">${_esc(p.numero) || '—'}${p.cliente ? ' · ' + _esc(p.cliente) : ''}</div>
    </div>
  `).join('');
  drop.style.display = 'block';
}

function topbarSearchSelect(id) {
  const drop  = document.getElementById('topbar-search-drop');
  const input = document.getElementById('topbar-search-input');
  if (drop)  drop.style.display = 'none';
  if (input) input.value = '';
  abrirProcesso(id);
}

function filtrarTarefas(q) {
  const term = (q || '').toLowerCase().trim();
  const procMap = {};
  for (const p of (window._processosDB || [])) procMap[p.id] = _nomeProc(p);

  const lista = term
    ? (_tarefasDB || []).filter(t =>
        (t.titulo || '').toLowerCase().includes(term) ||
        (t.processo_id && (procMap[t.processo_id] || '').toLowerCase().includes(term))
      )
    : (_tarefasDB || []);

  renderizarKanban(lista, procMap);
}

function filtrarCalendario(q) {
  const wrap = document.getElementById('cal-este-mes');
  if (!wrap) return;
  const term = (q || '').toLowerCase().trim();

  const doMes = _eventosDB.filter(e => {
    const d = new Date(e.data + 'T12:00:00');
    if (d.getFullYear() !== fullCalDate.getFullYear() || d.getMonth() !== fullCalDate.getMonth()) return false;
    if (!term) return true;
    return (e.titulo || '').toLowerCase().includes(term) || (e.tipo || '').toLowerCase().includes(term);
  });

  if (!doMes.length) {
    const msg = term ? 'Nenhum evento encontrado' : 'Nenhum evento este mês';
    wrap.innerHTML = `<div style="text-align:center;padding:24px 16px;color:var(--gray-400);font-size:12px">
      <i class="ti ti-calendar-off" style="font-size:22px;display:block;margin-bottom:6px;opacity:0.35"></i>
      ${msg}
    </div>`;
    return;
  }

  const tipoLabel = { prazo_processual: 'Prazo Fatal', audiencia: 'Audiência', lembrete: 'Lembrete', reuniao: 'Reunião' };
  const urgCls    = { alta: 'urgency-alta', media: 'urgency-media', baixa: 'urgency-baixa' };

  wrap.innerHTML = doMes.map(e => {
    const dt  = new Date(e.data + 'T12:00:00');
    const dia = dt.toLocaleDateString('pt-BR', { day: '2-digit' });
    const mes = dt.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
    const cls = _tipoEvtCls[e.tipo] || 'event-lembrete';
    const sh  = e.processo_id ? window._sharedSet?.[e.processo_id] : null;
    const shLine = sh ? `<div style="font-size:10px;color:#7c3aed;margin-top:2px"><i class="ti ti-handshake" style="font-size:10px"></i> ${_esc(sh.owner_nome)}</div>` : '';
    return `
      <div class="prazo-item">
        <div class="prazo-date"><div class="prazo-day">${dia}</div><div class="prazo-month">${mes}</div></div>
        <div class="prazo-urgency ${urgCls[e.urgencia] || 'urgency-baixa'}"></div>
        <div class="prazo-info">
          <div class="prazo-name">${_esc(e.titulo)}</div>
          <div class="prazo-type"><span class="badge ${cls}">${tipoLabel[e.tipo] || 'Lembrete'}</span></div>
          ${shLine}
        </div>
        <button onclick="excluirEvento('${e.id}')" title="Excluir"
          style="background:none;border:none;color:var(--gray-400);cursor:pointer;font-size:14px;padding:4px;line-height:1">
          <i class="ti ti-trash"></i>
        </button>
      </div>`;
  }).join('');
}

async function verificarProcessoAgora(evt, id, datajudIndex, numero) {
  evt.stopPropagation();
  if (datajudIndex && datajudIndex !== 'null' && !_temDatajud(datajudIndex)) { showToast('Os andamentos do STF são atualizados automaticamente pelo portal do tribunal — não precisa sincronizar.'); return; }
  const btn = evt.currentTarget;
  btn.innerHTML = '<i class="ti ti-loader-2" style="animation:spin .8s linear infinite"></i>';
  btn.disabled  = true;

  try {
    const params = new URLSearchParams({ tipo: 'numero', numero });
    if (datajudIndex && datajudIndex !== 'null') params.set('tribunal', datajudIndex);
    const res  = await _apiFetch(`/api/buscar-processo?${params}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.erro || 'erro api');
    if (!data.resultados?.length) throw new Error('não encontrado');

    const d = data.resultados[0];

    const proc = await _processoFresco(id);
    if (!proc) throw new Error('não encontrado');

    const { upd, novos } = _atualizacaoDatajud(proc, d);
    const { error: upErr } = await _supabase.from('processos').update(upd).eq('id', id);
    if (upErr) throw upErr;

    showToast(novos.length ? `${novos.length} nova(s) movimentação(ões)!` : 'Nenhuma novidade.');
    carregarProcessos();
  } catch (err) {
    const msg = (err.message || '').includes('não encontrado')
      ? 'Processo não encontrado no DataJud.'
      : 'Erro ao consultar o DataJud. Tente novamente.';
    showToast(msg);
  } finally {
    btn.innerHTML = '<i class="ti ti-refresh"></i> Atualizar agora';
    btn.disabled  = false;
  }
}

// ── DETALHE DO PROCESSO ───────────────────────────────────────────────────

let _processoAtual = null;

async function abrirProcesso(id) {
  let proc = (window._processosDB || []).find(p => p.id === id);

  // Processo pode ser arquivado — busca direto do banco se não estiver em memória
  if (!proc) {
    const { data } = await _supabase.from('processos').select('*').eq('id', id).single();
    if (!data) return;
    proc = data;
  }

  // O cache pode ser de quando a página abriu: relê o histórico e as novidades
  // pra marcar como lido exatamente o que vai aparecer na tela.
  if (proc.notificacao_pendente) {
    const fresco = await _processoFresco(id);
    if (fresco) Object.assign(proc, fresco);
  }

  // Enriquece processo com metadados de compartilhamento (se for shared)
  _processoAtual              = { ...proc };
  _processoAtual._isShared    = !!window._sharedSet?.[id];
  _processoAtual._sharedNivel = window._sharedSet?.[id]?.nivel_acesso || null;
  _processoAtual._sharedOwner = window._sharedSet?.[id]?.owner_nome   || null;

  showPage('processo-detalhe');
  // Desenha COM as novidades (selo NOVO) e só depois marca como lido. Até
  // 05/11/2026 a marcação apagava a lista antes de desenhar e o NOVO nunca aparecia.
  popularDetalhe(_processoAtual);
  carregarPrazosProcesso(proc.id);

  if (proc.notificacao_pendente) {
    const erro = await _marcarLidos([id]);
    if (erro) showToast('Não deu pra marcar como lido: ' + erro.message, 'error');
    atualizarBell();
    carregarProcessos();
  }
}

function popularDetalhe(proc) {
  document.getElementById('topbar-title').textContent = _nomeProc(proc) || 'Processo';

  // Tags (área + status)
  const areaMap = { 'Cível':'civil','Trabalhista':'trabalhista','Criminal':'criminal','Tributário':'tributario','Família':'familia','Previdenciário':'previdenciario' };
  const statusCls = s => (s || 'Ativo').toLowerCase().replace(/\s/g, '-');
  const isArquivado = proc.status === 'Arquivado';
  document.getElementById('detalhe-tags').innerHTML = `
    <span class="badge badge-${areaMap[proc.area] || 'civil'}" style="cursor:pointer" title="Área errada? Clique para trocar" onclick="abrirEditarProcesso()">${_esc(proc.area || 'Cível')}</span>
    <span class="pc-status status-${statusCls(proc.status)}" style="font-size:11px;padding:3px 10px;border-radius:10px;font-weight:600">${proc.status || 'Ativo'}</span>
    ${isArquivado ? `
    <button class="btn-atualizar-mini" style="border-color:var(--green);color:var(--green)"
      onclick="restaurarProcesso(event,'${proc.id}','${_jsArg(proc.nome)}')">
      <i class="ti ti-rotate-clockwise"></i> Restaurar processo
    </button>` : ''}`;

  // Badge e botão de sync
  const syncBadge = document.getElementById('detalhe-sync-badge');
  const syncBtn   = document.getElementById('detalhe-btn-sync');
  if (proc.datajud_index && !_temDatajud(proc.datajud_index)) {
    // STF: fora do DataJud — os andamentos vêm do worker pelo portal do tribunal.
    syncBadge.style.display = 'inline-flex';
    syncBadge.className     = 'pc-sync-badge';
    syncBadge.innerHTML     = '<i class="ti ti-building-bank"></i> Andamentos pelo portal do STF';
    syncBtn.style.display   = 'none';
  } else if (proc.datajud_index) {
    const fmtH = iso => iso ? `· verificado ${_tempoRelativo(iso) || fmtHora(iso)}` : '';
    syncBadge.style.display = 'inline-flex';
    syncBadge.className     = 'pc-sync-badge';
    syncBadge.innerHTML     = `<i class="ti ti-cloud-check"></i> CNJ DataJud ${fmtH(proc.ultima_verificacao)}`;
    syncBtn.style.display   = 'inline-flex';
  } else {
    syncBadge.style.display = 'none';
    syncBtn.style.display   = 'none';
  }

  // Título imutável (vindo do tribunal)
  const nomeEl = document.getElementById('detalhe-nome-proc');
  if (nomeEl) nomeEl.textContent = proc.nome || proc.numero || '—';

  // Apelido (campo separado e editável)
  const display = document.getElementById('detalhe-apelido-display');
  if (proc.apelido) {
    display.textContent   = proc.apelido;
    display.style.color   = 'var(--navy)';
    display.style.opacity = '1';
  } else {
    display.textContent   = 'Adicionar apelido...';
    display.style.color   = 'var(--gray-400)';
    display.style.opacity = '0.8';
  }

  // Número e órgão (+ número de registro no STJ, quando veio da fila de conversão)
  const numeroOrgaoEl = document.getElementById('detalhe-numero-orgao');
  numeroOrgaoEl.textContent =
    [proc.numero, proc.numero_registro_superior ? `STJ: ${proc.numero_registro_superior}` : null, proc.orgao_julgador, proc.tribunal]
      .filter(Boolean).join(' · ');
  // Histórico de todos os números que essa causa já teve (1ª instância, STJ,
  // STF...) — nunca apagado, só cresce. Por enquanto só no hover pra não
  // precisar de um bloco novo no layout.
  const historico = proc.historico_numeros || [];
  numeroOrgaoEl.title = historico.length
    ? 'Histórico de números:\n' + historico.map(h => `${h.etiqueta}: ${h.numero}`).join('\n')
    : '';

  // Grid de campos
  const fmt = iso => iso ? new Date(iso).toLocaleDateString('pt-BR') : '—';
  const clienteVinculado = proc.cliente_id
    ? (_clientesDB || []).find(c => c.id === proc.cliente_id)
    : null;
  const clienteNome = clienteVinculado?.nome || proc.cliente || '—';
  const clienteLink = clienteVinculado
    ? `<span style="font-size:11px;color:var(--blue);cursor:pointer;margin-left:6px" onclick="showPage('clientes')">
         <i class="ti ti-arrow-right"></i>ver ficha
       </span>`
    : '';

  // Mostra o que falta receber (mensalidade: até o fim do mês), não a soma dos
  // valores cadastrados — um mensal somava só uma parcela e um quitado contava cheio.
  const honsProc = (_honorariosDB || []).filter(h => h.processo_id === proc.id && h.status !== 'cancelado');
  const honTotal = honsProc.reduce((s, h) => s + Math.round((h._calc?.aReceber || 0) * 100), 0) / 100;
  const honVenc  = honsProc.filter(h => _statusGrupo(h) === 'vencido').length;
  const honHtml  = honsProc.length
    ? `<span style="color:var(--navy);font-weight:600">R$ ${_fmtValor(honTotal)}</span><span style="font-size:11px;color:var(--gray-400);margin-left:4px">a receber</span>
       ${honVenc ? `<span style="color:var(--red);font-size:11px;margin-left:6px">(${honVenc} com atraso)</span>` : ''}
       <span style="font-size:11px;color:var(--blue);cursor:pointer;margin-left:6px" onclick="showPage('honorarios')">
         <i class="ti ti-arrow-right"></i>ver honorários
       </span>`
    : `<span style="color:var(--gray-400)">—</span>
       <span style="font-size:11px;color:var(--blue);cursor:pointer;margin-left:6px" onclick="openModal('modal-novo-honorario');setTimeout(()=>{const s=document.getElementById('hon-processo');if(s)s.value='${proc.id}'},100)">
         <i class="ti ti-plus"></i> adicionar
       </span>`;

  document.getElementById('detalhe-grid').innerHTML = `
    <div class="detail-field"><label>Cliente</label><p>${_esc(clienteNome)}${clienteLink}</p></div>
    <div class="detail-field"><label>Classe</label><p>${_esc(proc.classe) || '—'}</p></div>
    <div class="detail-field"><label>Tribunal</label><p>${_esc(proc.tribunal) || '—'}</p></div>
    <div class="detail-field"><label>Distribuído em</label><p>${fmt(proc.data_ajuizamento)}</p></div>
    <div class="detail-field" style="grid-column:1/-1"><label>Honorários vinculados</label><p>${honHtml}</p></div>`;

  // Timeline
  renderizarTimelineCNJ(proc);
  _atualizarBadgesDetalhe(proc);
  _renderizarResponsaveis(proc.id);
}

function fmtHora(iso) {
  if (!iso) return 'nunca';
  const h = Math.floor((Date.now() - new Date(iso)) / 3600000);
  if (h < 1)  return 'há menos de 1h';
  if (h < 24) return `há ${h}h`;
  return `há ${Math.floor(h / 24)}d`;
}

function _urlTribunalPublico(idx) {
  if (!idx) return null;
  const c = idx.replace('api_publica_', '');
  const especiais = {
    stf:  'https://portal.stf.jus.br/processos/',
    stj:  'https://consulta-processo.web.stj.jus.br/',
    tst:  'https://www.tst.jus.br/consulta-unificada',
    tjsp: 'https://esaj.tjsp.jus.br/cpopg/open.do',
    tjsc: 'https://esaj.tjsc.jus.br/cpopg/open.do',
    tjce: 'https://esaj.tjce.jus.br/cpopg/open.do',
    tjba: 'https://pje.tjba.jus.br/pje/ConsultaPublica/listView.seam',
    tjpe: 'https://pje.tjpe.jus.br/1grau/ConsultaPublica/listView.seam',
    tjrj: 'https://www3.tjrj.jus.br/consultaprocessual/pages/consulta/defConsulta.seam',
    tjmg: 'https://www4.tjmg.jus.br/juridico/sf/proc_complemento2.jsp',
    tjrs: 'https://www.tjrs.jus.br/novo/busca/?categoria=processo',
    tjpr: 'https://projudi.tjpr.jus.br/projudi/',
    tjgo: 'https://projudi.tjgo.jus.br/BuscaProcesso',
    trf1: 'https://processual.trf1.jus.br/consultaProcessual/',
    trf2: 'https://consultaprocessual.trf2.jus.br/consultaprocessual/servlet/ServletTRF2',
    trf3: 'https://web.trf3.jus.br/consulta/processual/Consulta/PesquisarProcesso',
    trf4: 'https://eproc.trf4.jus.br/eproc2trf4/controlador.php?acao=processo_consulta_publica',
    trf5: 'https://pje.trf5.jus.br/pje/ConsultaPublica/listView.seam',
    trf6: 'https://pje.trf6.jus.br/pje/ConsultaPublica/listView.seam',
  };
  if (especiais[c]) return especiais[c];
  // TRTs → PJe padrão
  if (c.startsWith('trt')) return `https://pje.${c}.jus.br/consultaprocessual/pages/consulta/ConsultaProcessual.seam`;
  // TJs estaduais → PJe padrão
  if (c.startsWith('tj'))  return `https://pje.${c}.jus.br/consultapublica/ConsultaPublica/listView.seam`;
  return null;
}

function renderizarTimelineCNJ(proc) {
  const wrap = document.getElementById('timeline-cnj-wrap');
  if (!wrap) return;

  const linkTribunal = _urlTribunalPublico(proc.datajud_index);
  const ctxRotina = [...(proc.movimentos_recentes || []), ...(proc.novos_movimentos || [])];
  const movsCNJ   = (proc.movimentos_recentes || []).map(m => ({ ...m, _tipo: 'cnj', _rotina: _movRotina(m, ctxRotina) }));
  const notas     = (proc.notas_manuais || []).map(n => ({ nome: n.texto, data: n.created_at, _tipo: 'nota', _id: n.id }));
  // Lido = nada é "Novo", mesmo que novos_movimentos antigos tenham ficado gravados (113 processos em 12/2026)
  const novosSet  = new Set(proc.notificacao_pendente ? (proc.novos_movimentos || []).map(_chaveMov) : []);

  // LOG (historico) removido da timeline principal — contabilizado nos badges das abas
  // Repetidos (mesmo dia e nome, ex: a mesma intimação para 4 partes) viram uma linha "×4".
  const todos = _agruparRepetidos([...movsCNJ, ...notas].sort((a, b) => new Date(b.data) - new Date(a.data)));
  const hojeStr = new Date().toLocaleDateString('sv');
  const fmtCurta = dia => new Date(dia + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

  const fmt = iso => {
    if (!iso) return '—';
    try { return new Date(iso).toLocaleDateString('pt-BR', { day:'2-digit', month:'short', year:'numeric' }); }
    catch { return iso; }
  };

  if (!todos.length) {
    wrap.innerHTML = `
      <div style="text-align:center;padding:40px 0;color:var(--gray-400)">
        <i class="ti ti-timeline" style="font-size:32px;display:block;margin-bottom:12px"></i>
        <div style="font-weight:500;margin-bottom:8px">Nenhuma movimentação ainda</div>
        <div style="font-size:13px;margin-bottom:16px">
          ${proc.datajud_index
            ? 'Sincronize com o CNJ DataJud ou adicione uma anotação acima.'
            : 'Adicione anotações acima para registrar o histórico deste processo.'}
        </div>
        ${proc.datajud_index
          ? `<button class="btn-primary" onclick="sincronizarDetalhe()">
               <i class="ti ti-cloud-download"></i> Carregar movimentações
             </button>`
          : ''}
      </div>`;
    return;
  }

  const totalCNJ   = movsCNJ.length;
  const totalNotas = notas.length;

  wrap.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;flex-wrap:wrap;gap:6px">
      <div style="font-size:13px;font-weight:600;color:var(--navy)">
        ${totalCNJ     ? `<span style="color:var(--navy)">${totalCNJ} movimentação(ões)</span>` : ''}
        ${totalCNJ && totalNotas ? ' · ' : ''}
        ${totalNotas   ? `<span style="color:var(--amber)">${totalNotas} anotação(ões)</span>` : ''}
      </div>
      ${proc.datajud_index
        ? `<button class="btn-secondary" style="font-size:11px;padding:4px 10px" onclick="sincronizarDetalhe()">
             <i class="ti ti-refresh"></i> Atualizar CNJ
           </button>`
        : (proc.numero
            ? `<button class="btn-secondary" style="font-size:11px;padding:4px 10px" onclick="_enriquecerComDatajud('${_jsArg(proc.numero)}')">
                 <i class="ti ti-cloud-download"></i> Buscar no CNJ
               </button>`
            : '')}
    </div>
    <div class="cnj-timeline">
      ${todos.map(m => {
        const recente     = m._tipo === 'cnj' && novosSet.has(_chaveMov(m));
        const isNovo      = recente && !m._rotina;
        const isNota      = m._tipo === 'nota';
        const isHistorico = m._tipo === 'historico';
        const isRotina    = m._tipo === 'cnj' && m._rotina;
        const chegou      = m._tipo === 'cnj' ? _chegadaMov(m) : '';
        const chegouTxt   = chegou && chegou !== String(m.data || '').slice(0, 10)
          ? `<span class="cnj-tl-chegou" title="O tribunal registrou em ${fmt(m.data)}, mas o CNJ só publicou depois">chegou ${chegou === hojeStr ? 'hoje' : 'em ' + fmtCurta(chegou)}</span>` : '';
        return `
        <div class="cnj-tl-item ${isNovo ? 'cnj-tl-item--novo' : ''} ${isHistorico ? 'cnj-tl-item--historico' : ''} ${isRotina ? 'cnj-tl-item--rotina' : ''}">
          <div class="cnj-tl-dot ${isNovo ? 'cnj-tl-dot--novo' : isNota ? 'cnj-tl-dot--nota' : isHistorico ? 'cnj-tl-dot--historico' : ''}"></div>
          <div class="cnj-tl-body">
            <div class="cnj-tl-data">
              ${fmt(m.data)}${chegouTxt}
              ${isNota
                ? `<span style="margin-left:6px;background:var(--amber-light);color:var(--amber);font-size:10px;font-weight:700;padding:1px 6px;border-radius:4px">NOTA</span>`
                : isHistorico
                  ? `<span style="margin-left:6px;background:var(--gray-100);color:var(--gray-400);font-size:10px;font-weight:600;padding:1px 6px;border-radius:4px">LOG</span>`
                  : m._fonte === 'djen'
                    ? '<span style="margin-left:6px;background:#fef3c7;color:#92400e;font-size:10px;font-weight:600;padding:1px 6px;border-radius:4px">DJEN</span>'
                    : m._fonte === 'pje'
                    ? '<span style="margin-left:6px;background:#ede9fe;color:#5b21b6;font-size:10px;font-weight:600;padding:1px 6px;border-radius:4px" title="Direto do site do tribunal (PJe)">PJe</span>'
                    : '<span style="margin-left:6px;background:#e8f0fe;color:#053958;font-size:10px;font-weight:600;padding:1px 6px;border-radius:4px">CNJ</span>'
              }
              ${_hrefExterno(m._url)
                ? `<a href="${_hrefExterno(m._url)}" target="_blank" rel="noopener" title="Ver publicação" style="margin-left:6px;color:var(--gray-400);font-size:11px;text-decoration:none;vertical-align:middle"><i class="ti ti-external-link"></i></a>`
                : (!isNota && !isHistorico && linkTribunal)
                  ? `<a href="${linkTribunal}" target="_blank" rel="noopener" title="Ver no tribunal" style="margin-left:6px;color:var(--gray-400);font-size:11px;text-decoration:none;vertical-align:middle;opacity:.7;transition:opacity .15s" onmouseover="this.style.opacity=1" onmouseout="this.style.opacity=.7"><i class="ti ti-external-link"></i></a>`
                  : ''}
            </div>
            <div class="cnj-tl-nome">
              ${isNota      ? `<i class="ti ti-pencil" style="font-size:11px;color:var(--amber);margin-right:4px"></i>` : ''}
              ${isHistorico ? `<i class="ti ti-history" style="font-size:11px;color:var(--gray-400);margin-right:4px"></i>` : ''}
              ${_esc(m.nome)}${m._vezes > 1 ? ` <span class="cnj-tl-vezes" title="${m._vezes} registros iguais no mesmo dia">×${m._vezes}</span>` : ''}
              ${isHistorico && m._autor ? `<span style="color:var(--gray-300);font-size:11px;font-style:normal;margin-left:4px">— ${_esc(m._autor)}</span>` : ''}
              ${isNovo ? '<span class="cnj-tl-novo-badge">NOVO</span>' : recente ? '<span class="cnj-tl-rotina-badge" title="Andamento de rotina do cartório — não pede nada de você">novo · rotina</span>' : ''}
            </div>
            ${isNota ? `
              <button onclick="excluirNota('${m._id}')"
                style="margin-top:4px;background:none;border:none;color:var(--gray-400);font-size:11px;cursor:pointer;padding:0">
                <i class="ti ti-trash"></i> remover
              </button>` : ''}
          </div>
        </div>`;
      }).join('')}
    </div>`;
}

async function adicionarNota() {
  const input = document.getElementById('nota-input');
  const texto = input?.value.trim();
  if (!texto || !_processoAtual) return;

  const nota = {
    id:         crypto.randomUUID(),
    texto,
    created_at: new Date().toISOString(),
  };

  // Acréscimo feito no banco, sobre o valor que está lá agora. Gravar a lista
  // inteira a partir da cópia da tela apagava o que o colaborador tivesse
  // escrito enquanto este processo estava aberto.
  const { lista: notas, error } = await _jsonbAnexar('anexar_nota_processo',
    { p_processo: _processoAtual.id, p_nota: nota }, 'notas_manuais', nota);

  if (error) { showToast('Erro ao salvar anotação.'); return; }

  _processoAtual.notas_manuais = notas;
  input.value = '';
  await logHistorico('nota_add', 'Adicionou uma anotação à timeline');
  renderizarTimelineCNJ(_processoAtual);
  showToast('Anotação registrada na timeline.');
}

async function excluirNota(notaId) {
  if (!_processoAtual) return;
  const { lista: notas, error } = await _jsonbRemover('remover_nota_processo',
    { p_processo: _processoAtual.id, p_nota_id: notaId }, 'notas_manuais', notaId);

  if (error) { showToast('Erro ao remover anotação.'); return; }

  _processoAtual.notas_manuais = notas;
  await logHistorico('nota_remove', 'Removeu uma anotação da timeline');
  renderizarTimelineCNJ(_processoAtual);
  showToast('Anotação removida.');
}

// ── HISTÓRICO ──────────────────────────────────────────────────────────────
async function logHistorico(tipo, descricao) {
  if (!_processoAtual) return;
  const entrada = {
    id: crypto.randomUUID(),
    tipo,
    descricao,
    autor_id:   window._user?.id,
    autor_nome: window._user?.user_metadata?.nome || window._user?.email || 'Usuário',
    created_at: new Date().toISOString(),
  };
  const historico = [...(_processoAtual.historico || []), entrada];
  _processoAtual.historico = historico;
  await _supabase.from('processos').update({ historico }).eq('id', _processoAtual.id);
  renderizarTimelineCNJ(_processoAtual);
}

// ── COMENTÁRIOS ────────────────────────────────────────────────────────────
function popularComentarios(proc) {
  const lista  = document.getElementById('coment-lista');
  if (!lista) return;
  lista.innerHTML = renderComentarios(proc.comentarios || []);

  // Bloqueia entrada de comentários para nível "leitura"
  const podeEscrever = !proc._isShared || proc._sharedNivel !== 'leitura';
  const area         = document.getElementById('coment-input');
  const sendBtn      = document.getElementById('coment-send-btn');
  if (area)    area.disabled    = !podeEscrever;
  if (sendBtn) sendBtn.disabled = !podeEscrever;
  if (area && !podeEscrever) area.placeholder = 'Você tem acesso de somente leitura neste processo.';
}

function renderComentarios(comentarios) {
  if (!comentarios.length) {
    return '<p style="color:var(--gray-400);font-size:13px;text-align:center;padding:24px 0">Nenhum comentário ainda.</p>';
  }
  const tops = comentarios.filter(c => !c.reply_to_id);
  return tops.map(c => {
    const replies = comentarios.filter(r => r.reply_to_id === c.id);
    return `
      <div class="coment-item" id="coment-${c.id}">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;flex-wrap:wrap">
          <span class="coment-autor">${_esc(c.autor_nome)}</span>
          <span class="coment-data">${_fmtDataComent(c.created_at)}</span>
          <button class="coment-action-btn" onclick="responderComentario('${c.id}','${_esc(c.autor_nome).replace(/'/g,"\\'")}')">
            <i class="ti ti-corner-down-right"></i> Responder
          </button>
          ${c.autor_id === window._user?.id ? `<button class="coment-action-btn danger" onclick="excluirComentario('${c.id}')"><i class="ti ti-trash"></i></button>` : ''}
        </div>
        <div class="coment-texto">${_fmtTextoComent(c.texto)}</div>
        ${replies.map(r => `
          <div class="coment-reply-item" id="coment-${r.id}">
            <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;flex-wrap:wrap">
              <span class="coment-autor">${_esc(r.autor_nome)}</span>
              <span class="coment-data">${_fmtDataComent(r.created_at)}</span>
              ${r.autor_id === window._user?.id ? `<button class="coment-action-btn danger" onclick="excluirComentario('${r.id}')"><i class="ti ti-trash"></i></button>` : ''}
            </div>
            <div class="coment-texto">${_fmtTextoComent(r.texto)}</div>
          </div>
        `).join('')}
      </div>`;
  }).join('');
}

async function adicionarComentario() {
  if (!_processoAtual) return;
  const area    = document.getElementById('coment-input');
  const sendBtn = document.getElementById('coment-send-btn');
  const texto   = area?.value.trim();
  if (!texto) return;

  if (sendBtn) { sendBtn.disabled = true; sendBtn.innerHTML = '<i class="ti ti-loader-2" style="animation:spin .6s linear infinite"></i>'; }

  const entry = {
    id:          crypto.randomUUID(),
    autor_id:    window._user?.id,
    autor_nome:  window._user?.user_metadata?.nome || window._user?.email || 'Usuário',
    texto,
    reply_to_id: window._replyToId || null,
    created_at:  new Date().toISOString(),
  };
  const { lista: comentarios, error } = await _jsonbAnexar('anexar_comentario_processo',
    { p_processo: _processoAtual.id, p_comentario: entry }, 'comentarios', entry);
  if (!error) _processoAtual.comentarios = comentarios;

  if (sendBtn) { sendBtn.disabled = false; sendBtn.innerHTML = '<i class="ti ti-send"></i>'; }

  if (error) { showToast('Erro ao salvar comentário.', 'error'); return; }

  area.value = '';
  cancelarReply();
  popularComentarios(_processoAtual);
  showToast('Comentário publicado!', 'success');
  await logHistorico('coment_add', 'Adicionou um comentário');
}

async function excluirComentario(id) {
  if (!_processoAtual) return;
  const todos = _processoAtual.comentarios || [];
  const alvo  = todos.find(c => c.id === id);
  if (!alvo || alvo.autor_id !== window._user?.id) return;

  // Antes chamava 'excluir_comentario', que nunca existiu no banco — por isso
  // excluir comentário sempre dava erro. Agora usa a função certa, que remove
  // o comentário e as respostas dele numa só operação.
  const { lista, error } = await _jsonbRpc('remover_comentario_processo',
    { p_processo: _processoAtual.id, p_comentario_id: id }, 'comentarios',
    () => todos.filter(c => c.id !== id && c.reply_to_id !== id));
  if (error) { showToast('Erro ao excluir comentário.', 'error'); return; }

  _processoAtual.comentarios = lista;
  popularComentarios(_processoAtual);
  await logHistorico('coment_remove', 'Removeu um comentário');
}

function responderComentario(id, nomeAutor) {
  window._replyToId   = id;
  window._replyToNome = nomeAutor;
  const banner = document.getElementById('coment-reply-banner');
  const label  = document.getElementById('coment-reply-label');
  if (banner) banner.style.display = 'flex';
  if (label)  label.textContent    = `Respondendo @${nomeAutor}`;
  document.getElementById('coment-input')?.focus();
}

function cancelarReply() {
  window._replyToId   = null;
  window._replyToNome = null;
  const banner = document.getElementById('coment-reply-banner');
  if (banner) banner.style.display = 'none';
}

function comentTecla(event) {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    adicionarComentario();
  }
}

// Desfaz a conversão só quando o resultado é UTF-8 válido, então "SÃO PAULO" e
// "JOÃO" passam intactos. Mesma lógica do servidor (lib/sync-comum.js).
function _corrigirMojibake(texto) {
  const s = String(texto ?? '');
  if (!/[ÃÂ]./.test(s)) return s;
  const bytes = [];
  for (const c of s) {
    const cp = _WIN1252_ALTOS[c] ?? c.codePointAt(0);
    if (cp > 0xFF) return s;
    bytes.push(cp);
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes)); }
  catch { return s; }
}

function _esc(s) {
  return _corrigirMojibake(s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
}

// Texto que veio de HTML externo (DJEN): os tags já foram tirados, mas sobram
// entidades (&nbsp;, &ccedil;) que o _esc sozinho mostraria cruas.
function _escTextoHtml(s) {
  return _esc(_stripHtml(s));
}

// Só deixa passar link http(s) — o link da publicação vem da API do DJEN.
function _hrefExterno(url) {
  return /^https?:\/\//i.test(String(url || '').trim()) ? _esc(String(url).trim()) : '';
}

// Para valores dentro de string JS entre aspas simples num atributo onclick="..."
function _jsArg(s) {
  return _esc(String(s ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
}

// ── PADRÃO DE CADASTRO ──
// Mesmas regras do servidor (lib/sync-comum.js). Todo processo entra no
// sistema com o número no formato do CNJ e o título na mesma caixa, venha
// da busca por número, do DJEN ou do cadastro manual. Sem isso, o mesmo
// processo podia ser cadastrado duas vezes e o número sem pontuação ficava
// fora da fila de sincronização.
const _PREPOSICOES = new Set([
  'de','da','do','das','dos','e','ou','a','o','as','os','em','por','para','com','sem',
  'ao','aos','à','às','no','na','nos','nas','num','numa','contra','sob','sobre','entre',
  'perante','até','após','desde','durante','mediante','conforme','segundo','pelo','pela',
]);

// Índice do DataJud a partir do número — mesma regra do servidor
// (lib/sync-comum.js → datajudIndexFromNumero). Um processo salvo sem índice
// fica fora da fila de sincronização e nunca atualiza.
const _UF_TRE = ['','ac','al','ap','am','ba','ce','df','es','go','ma','mt','ms','mg','pa','pb','pr','pe','pi','rj','rn','rs','ro','rr','sc','se','sp','to'];
const _UF_TJ  = ['','ac','al','ap','am','ba','ce','dft','es','go','ma','mt','ms','mg','pa','pb','pr','pe','pi','rj','rn','rs','ro','rr','sc','se','sp','to'];

function _indiceDoNumero(numero) {
  const d = String(numero || '').replace(/\D/g, '');
  if (d.length !== 20) return null;
  const seg = d[13], tr = parseInt(d.slice(14, 16), 10);
  if (seg === '1') return 'api_publica_stf';
  if (seg === '3') return 'api_publica_stj';
  if (seg === '7') return 'api_publica_stm';
  if (seg === '4' && tr >= 1 && tr <= 6)  return `api_publica_trf${tr}`;
  if (seg === '5' && tr === 0)            return 'api_publica_tst';
  if (seg === '5' && tr >= 1 && tr <= 24) return `api_publica_trt${tr}`;
  if (seg === '6' && tr === 0)            return 'api_publica_tse';
  if (seg === '6') return _UF_TRE[tr] ? `api_publica_tre-${_UF_TRE[tr]}` : null;
  if (seg === '8') return _UF_TJ[tr] ? (_UF_TJ[tr] === 'dft' ? 'api_publica_tjdft' : `api_publica_tj${_UF_TJ[tr]}`) : null;
  if (seg === '9') return { 13: 'api_publica_tjmmg', 21: 'api_publica_tjmrs', 26: 'api_publica_tjmsp' }[tr] || null;
  return null;
}

// Mesma regra do servidor (lib/sync-comum.js → temDatajud): o STF não está na
// API pública do DataJud — o índice é só etiqueta do tribunal, nunca consultado.
function _temDatajud(index) {
  return /^api_publica_[a-z0-9-]+$/.test(String(index || '')) && index !== 'api_publica_stf';
}

// Acréscimo/remoção em lista jsonb (anotações, comentários) feito pelo banco,
// para duas pessoas editando o mesmo processo não apagarem o texto uma da
// outra. Se a função ainda não existir no banco (migration não rodada), cai no
// jeito antigo em vez de deixar o advogado sem salvar nada.
async function _jsonbRpc(fn, args, coluna, aplicarLocal, tabela = 'processos', idArg = 'p_processo') {
  const esperado = aplicarLocal();
  const { data, error } = await _supabase.rpc(fn, args);

  if (!error) {
    const lista = data || [];
    // Rede de segurança: se a função do banco devolver MENOS itens do que
    // deveria, algo está errado nela e o texto de alguém acabou de sumir.
    // Em vez de aceitar a perda, regrava o resultado correto.
    if (lista.length < esperado.length) {
      await _supabase.from(tabela).update({ [coluna]: esperado }).eq('id', args[idArg]);
      return { lista: esperado, error: null };
    }
    return { lista, error: null };
  }

  const faltaFuncao = /(could not find|does not exist|schema cache|404)/i.test(error.message || '');
  if (!faltaFuncao) return { lista: null, error };

  const { error: err2 } = await _supabase.from(tabela)
    .update({ [coluna]: esperado }).eq('id', args[idArg]);
  return { lista: esperado, error: err2 || null };
}

function _jsonbAnexar(fn, args, coluna, item) {
  return _jsonbRpc(fn, args, coluna,
    () => [...(_processoAtual?.[coluna] || []), item]);
}

function _jsonbRemover(fn, args, coluna, id) {
  return _jsonbRpc(fn, args, coluna,
    () => (_processoAtual?.[coluna] || []).filter(x => x.id !== id));
}

// Mesmo mecanismo, pros comentários do cliente (ver migration_clientes_perfil.sql).
function _jsonbAnexarCliente(fn, args, coluna, item) {
  return _jsonbRpc(fn, args, coluna,
    () => [...(_clienteAtual?.[coluna] || []), item], 'clientes', 'p_cliente');
}

function _jsonbRemoverCliente(fn, args, coluna, id) {
  return _jsonbRpc(fn, args, coluna,
    () => (_clienteAtual?.[coluna] || []).filter(x => x.id !== id), 'clientes', 'p_cliente');
}

// Chamada à nossa API já com o login do advogado. A busca no DataJud passou
// a exigir sessão — sem isso qualquer um usava o site como atalho pro CNJ e
// gastava a cota da Vercel.
async function _apiFetch(url, opcoes = {}) {
  const { data: { session } } = await _supabase.auth.getSession();
  return fetch(url, {
    ...opcoes,
    headers: { ...(opcoes.headers || {}), 'Authorization': `Bearer ${session?.access_token || ''}` },
  });
}

// Comparação de número sempre pelos dígitos: o mesmo processo pode estar
// gravado com e sem pontuação, e a comparação por texto dava "não encontrado",
// o que gerava cadastro duplicado.
function _digitos(n) { return String(n || '').replace(/\D/g, ''); }

function _acharPorNumero(num) {
  const d = _digitos(num);
  return d ? (window._processosDB || []).find(p => _digitos(p.numero) === d) : undefined;
}

// Formato canônico do CNJ: NNNNNNN-DD.AAAA.J.TR.OOOO
function _numeroCNJ(numero) {
  const s = String(numero ?? '').trim();
  const d = s.replace(/\D/g, '');
  if (d.length !== 20) return s;
  return `${d.slice(0,7)}-${d.slice(7,9)}.${d.slice(9,13)}.${d.slice(13,14)}.${d.slice(14,16)}.${d.slice(16)}`;
}

// Junta as partes com " · " e padroniza a caixa
function _tituloProcesso(...partes) {
  const texto = partes.filter(Boolean).join(' · ').replace(/\s+/g, ' ').trim();
  if (!texto) return '';
  return _corrigirMojibake(texto).toLowerCase().replace(/[^\s·]+/g, (p, pos) =>
    (pos === 0 || !_PREPOSICOES.has(p)) ? p.charAt(0).toUpperCase() + p.slice(1) : p);
}

// Converte MAIÚSCULAS para Title Case respeitando preposições em português
function _titleCase(str) {
  return _tituloProcesso(str);
}

// Caixa padronizada só para texto que veio do tribunal em CAIXA ALTA
// ("PROCEDIMENTO COMUM CíVEL · ACÓRDÃO"). Texto que o advogado escreveu fica
// intacto, inclusive siglas como "Processo INSS" — por isso a checagem de
// proporção de maiúsculas em vez de padronizar tudo.
function _caixaPadrao(texto) {
  const s = _corrigirMojibake(texto);
  const letras = s.replace(/[^A-Za-zÀ-ÿ]/g, '');
  if (letras.length < 8) return s;
  const maiusculas = (s.match(/[A-ZÀ-Þ]/g) || []).length;
  return maiusculas / letras.length >= 0.6 ? _tituloProcesso(s) : s;
}

// Nome do processo como deve aparecer na tela: o apelido do advogado tem
// prioridade e nunca é alterado; o título do tribunal é padronizado.
function _nomeProc(p) {
  return p?.apelido ? String(p.apelido) : _caixaPadrao(p?.nome);
}

// Label padrão para seletores de processo: "Nome do Cliente · número"
function _labelProcesso(p) {
  const nome = _titleCase(p.cliente || p.apelido || p.nome || '');
  return nome + (p.numero ? ' · ' + p.numero : '');
}

function _fmtDataComent(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleDateString('pt-BR', { day:'2-digit', month:'2-digit', year:'numeric' }) + ' ' +
         d.toLocaleTimeString('pt-BR', { hour:'2-digit', minute:'2-digit' });
}

function _fmtTextoComent(texto) {
  return _esc(texto).replace(/@(\w+)/g, '<span class="coment-mention">@$1</span>');
}

// ── DOCUMENTOS ─────────────────────────────────────────────────────────────
let _docList = [];

async function popularDocumentos(proc) {
  const lista = document.getElementById('doc-lista');
  if (!lista) return;

  // Esconde área de upload para quem não tem nível 'total'
  const podeUpload = !proc._isShared || proc._sharedNivel === 'total';
  const uploadArea = document.querySelector('.doc-upload-area');
  if (uploadArea) uploadArea.style.display = podeUpload ? 'block' : 'none';

  lista.innerHTML = '<p style="color:var(--gray-400);font-size:13px;text-align:center;padding:16px">Carregando...</p>';

  const { data: docs, error } = await _supabase
    .from('documentos')
    .select('*')
    .eq('processo_id', proc.id)
    .order('created_at', { ascending: false });

  if (error) { lista.innerHTML = '<p style="color:var(--red);font-size:13px;padding:12px">Erro ao carregar documentos.</p>'; return; }

  _docList = docs || [];

  if (!_docList.length) {
    lista.innerHTML = '<p style="color:var(--gray-400);font-size:13px;text-align:center;padding:24px 0">Nenhum documento ainda.</p>';
    return;
  }

  lista.innerHTML = _docList.map((d, i) => `
    <div class="doc-item">
      <i class="ti ${_docIcone(d.tipo_mime)}" style="font-size:20px;color:var(--navy);flex-shrink:0"></i>
      <div style="flex:1;min-width:0">
        <div style="font-size:13px;font-weight:600;color:var(--gray-800);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${_esc(d.nome)}</div>
        <div style="font-size:11px;color:var(--gray-400)">${_fmtTamanho(d.tamanho)} · ${_esc(d.uploader_nome)} · ${_fmtDataComent(d.created_at)}</div>
      </div>
      <button class="doc-btn" onclick="baixarDocumento(${i})" title="Baixar"><i class="ti ti-download"></i></button>
      <button class="doc-btn danger" onclick="excluirDocumento(${i})" title="Excluir"><i class="ti ti-trash"></i></button>
    </div>
  `).join('');
}

async function uploadDocumento(file) {
  if (!_processoAtual || !file) return;
  if (file.size > 2 * 1024 * 1024) { showToast('Arquivo muito grande. Limite: 2 MB.'); return; }

  // O documento pertence ao escritório DONO do processo, não a quem enviou.
  // Antes, um parceiro que subia arquivo num processo compartilhado gravava
  // com o id do próprio escritório, e o dono nunca via o arquivo.
  const donoDoProcesso = _processoAtual.user_id || window._escritorioId;

  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const path     = `${donoDoProcesso}/${_processoAtual.id}/${Date.now()}_${safeName}`;

  const { error: upErr } = await _supabase.storage.from('documentos').upload(path, file, { contentType: file.type });
  if (upErr) { showToast('Erro no upload: ' + upErr.message); return; }

  const { error: insErr } = await _supabase.from('documentos').insert({
    processo_id:   _processoAtual.id,
    escritorio_id: donoDoProcesso,
    nome:          file.name,
    storage_path:  path,
    tamanho:       file.size,
    tipo_mime:     file.type || '',
    uploader_id:   window._user.id,
    uploader_nome: window._user?.user_metadata?.nome || window._user?.email || 'Usuário',
  });

  if (insErr) {
    await _supabase.storage.from('documentos').remove([path]);
    showToast('Erro ao registrar documento: ' + insErr.message);
    return;
  }

  const input = document.getElementById('doc-file-input');
  if (input) input.value = '';

  showToast('Documento enviado com sucesso.');
  await logHistorico('doc_add', `Adicionou o documento "${file.name}"`);
  popularDocumentos(_processoAtual);
}

async function baixarDocumento(idx) {
  const doc = _docList[idx];
  if (!doc) return;
  const { data, error } = await _supabase.storage.from('documentos').createSignedUrl(doc.storage_path, 60);
  if (error) { showToast('Erro ao gerar link de download.'); return; }
  window.open(data.signedUrl, '_blank');
}

async function excluirDocumento(idx) {
  const doc = _docList[idx];
  if (!doc) return;
  if (!await _confirmar(`Excluir o documento "${doc.nome}"? Esta ação não pode ser desfeita.`, 'Excluir documento', { textoOk: 'Excluir', perigo: true, icone: '🗑️' })) return;

  await _supabase.storage.from('documentos').remove([doc.storage_path]);
  const { error } = await _supabase.from('documentos').delete().eq('id', doc.id);
  if (error) { showToast('Erro ao excluir documento.'); return; }

  showToast('Documento excluído.');
  await logHistorico('doc_remove', `Removeu o documento "${doc.nome}"`);
  popularDocumentos(_processoAtual);
}

function _docIcone(mime) {
  if (!mime) return 'ti-file';
  if (mime.includes('pdf'))                                    return 'ti-file-type-pdf';
  if (mime.includes('image'))                                  return 'ti-photo';
  if (mime.includes('word') || mime.includes('document'))      return 'ti-file-type-doc';
  if (mime.includes('sheet') || mime.includes('excel'))        return 'ti-file-type-xls';
  if (mime.includes('zip')  || mime.includes('compressed'))    return 'ti-file-zip';
  return 'ti-file';
}

function _fmtTamanho(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1024)        return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

async function sincronizarDetalhe() {
  if (!_processoAtual?.datajud_index || !_processoAtual?.numero) return;
  if (!_temDatajud(_processoAtual.datajud_index)) { showToast('Os andamentos do STF são atualizados automaticamente pelo portal do tribunal — não precisa sincronizar.'); return; }

  const btn = document.getElementById('detalhe-btn-sync');
  if (btn) { btn.innerHTML = '<i class="ti ti-loader-2" style="animation:spin .8s linear infinite"></i> Sincronizando...'; btn.disabled = true; }

  try {
    const res  = await _apiFetch(`/api/buscar-processo?tipo=numero&numero=${encodeURIComponent(_processoAtual.numero)}`);
    const data = await res.json().catch(() => ({}));
    // A mensagem do servidor já diz se é o CNJ sobrecarregado, lento ou se o
    // processo não existe naquele tribunal — antes tudo virava "Erro ao sincronizar".
    if (!res.ok || !data.resultados?.length) throw new Error(data.erro || '');

    const d = data.resultados[0];

    // Quem está com o processo aberto já está vendo as novidades — grava o
    // histórico sem acender notificação (abrirProcesso já marcou como lido) e
    // destaca o que chegou agora só na tela.
    const atual = _processoAtual;
    const r = await _gravarComNovidades(atual.id, fresco => {
      const m = _atualizacaoDatajud({ ...atual, ...fresco, notificacao_pendente: false }, d);
      delete m.upd.notificacao_pendente;
      delete m.upd.email_pendente;
      delete m.upd.novos_movimentos;
      return m;
    });
    if (r.erro || !r.gravado) throw r.erro || new Error();
    const { upd, novos } = r;
    Object.assign(_processoAtual, upd, novos.length ? { novos_movimentos: novos } : {});

    // popularDetalhe (não só a timeline) — pra quando o processo veio sem
    // nome/classe/tribunal (descoberto pelo DJEN), o título deixar de mostrar
    // o número cru na mesma hora, sem precisar sair e abrir de novo.
    popularDetalhe(_processoAtual);
    document.getElementById('detalhe-sync-badge').innerHTML =
      `<i class="ti ti-cloud-check"></i> CNJ DataJud · verificado agora`;

    showToast(novos.length ? `${novos.length} nova(s) movimentação(ões)!` : 'Timeline atualizada. Sem novidades.');
    carregarProcessos();
  } catch (e) {
    showToast(e?.message || 'Erro ao sincronizar. Tente novamente.', 'warning');
  } finally {
    if (btn) { btn.innerHTML = '<i class="ti ti-refresh"></i> Sincronizar'; btn.disabled = false; }
  }
}

// ── APELIDO ───────────────────────────────────────────────────────────────

function editarApelido() {
  const display = document.getElementById('detalhe-apelido-display');
  const input   = document.getElementById('detalhe-apelido-input');
  input.value   = _processoAtual?.apelido || '';
  display.style.display = 'none';
  input.style.display   = 'block';
  input.focus();
  if (input.value) input.select();
}

async function salvarApelido() {
  const input   = document.getElementById('detalhe-apelido-input');
  const display = document.getElementById('detalhe-apelido-display');
  const novo    = input.value.trim();

  input.style.display   = 'none';
  display.style.display = 'block';

  if (!_processoAtual) return;

  // Não salva se não mudou nada
  const apelidoAtual = _processoAtual.apelido || '';
  if (novo === apelidoAtual) return;

  const apelidoSalvar = novo || null;
  if (novo) {
    display.textContent   = novo;
    display.style.color   = 'var(--navy)';
    display.style.opacity = '1';
  } else {
    display.textContent   = 'Adicionar apelido...';
    display.style.color   = 'var(--gray-400)';
    display.style.opacity = '0.8';
  }
  _processoAtual.apelido = apelidoSalvar;
  document.getElementById('topbar-title').textContent = novo || _processoAtual.nome;

  const { error } = await _supabase
    .from('processos')
    .update({ apelido: apelidoSalvar })
    .eq('id', _processoAtual.id);

  if (error) {
    console.error('Erro ao salvar apelido:', error);
    showToast('Erro: ' + (error.message || 'coluna apelido não encontrada — rode migration_tarefas_v2.sql'));
    return;
  }
  carregarProcessos();
  showToast(novo ? 'Apelido salvo.' : 'Apelido removido.');
  await logHistorico('apelido_change', novo ? `Alterou o apelido para "${novo}"` : 'Removeu o apelido do processo');
}

// Campos que o DataJud às vezes não retorna (comum em segredo de justiça) —
// o advogado completa manualmente aqui. Não deixa editar "numero" por
// padrão de propósito: é a chave usada pra casar o processo na
// sincronização/merge, editar à toa quebraria isso. A EXCEÇÃO é um processo
// com número incompleto (tipo "AREsp 3254978") — esse nunca funcionou como
// chave de sincronização mesmo, então não tem o que quebrar, e é o único
// jeito de completar o número depois de cadastrado.
function abrirEditarProcesso() {
  if (!_processoAtual) return;
  const selArea = document.getElementById('ep-area');
  const area    = _processoAtual.area || 'Cível';
  // Área fora da lista vira opção — senão o select fica vazio e salvar apagaria a área
  if (![...selArea.options].some(o => o.value === area)) selArea.add(new Option(area, area));
  selArea.value = area;
  document.getElementById('ep-classe').value           = _processoAtual.classe || '';
  document.getElementById('ep-tribunal').value         = _processoAtual.tribunal || '';
  document.getElementById('ep-orgao-julgador').value   = _processoAtual.orgao_julgador || '';
  document.getElementById('ep-vara').value             = _processoAtual.vara || '';
  document.getElementById('ep-data-ajuizamento').value = _processoAtual.data_ajuizamento || '';
  document.getElementById('ep-valor').value            = _processoAtual.valor_causa ? _fmtValor(_processoAtual.valor_causa) : '';
  document.getElementById('ep-parte-contraria').value  = _processoAtual.parte_contraria || '';

  const numeroWrap = document.getElementById('ep-numero-wrap');
  const numeroInvalido = _processoAtual.numero && !_validarNumeroProcessoCNJ(_processoAtual.numero);
  if (numeroWrap) numeroWrap.style.display = numeroInvalido ? 'block' : 'none';
  document.getElementById('ep-numero').value = numeroInvalido ? _processoAtual.numero : '';
  if (numeroInvalido) {
    _checarNumeroProcessoManual('ep-numero', 'ep-numero-alerta', 'processo');
  } else {
    document.getElementById('ep-numero-alerta').style.display = 'none';
  }

  openModal('modal-editar-processo');
}

async function salvarEdicaoProcesso() {
  if (!_processoAtual) return;
  const btn = document.getElementById('btn-salvar-edicao-processo');

  const payload = {
    area:             document.getElementById('ep-area').value,
    classe:           document.getElementById('ep-classe').value.trim() || null,
    tribunal:         document.getElementById('ep-tribunal').value.trim() || null,
    orgao_julgador:   document.getElementById('ep-orgao-julgador').value.trim() || null,
    vara:             document.getElementById('ep-vara').value.trim() || null,
    data_ajuizamento: document.getElementById('ep-data-ajuizamento').value || null,
    valor_causa:      _parseValorMoeda(document.getElementById('ep-valor').value),
    parte_contraria:  document.getElementById('ep-parte-contraria').value.trim() || null,
  };

  // Número só é editável aqui quando já estava incompleto (ver
  // abrirEditarProcesso) — nunca mexe no número de um processo que já
  // funciona como chave de sincronização.
  const numeroWrap = document.getElementById('ep-numero-wrap');
  if (numeroWrap && numeroWrap.style.display !== 'none') {
    const novoNumero = _numeroCNJ(document.getElementById('ep-numero').value);
    if (novoNumero && novoNumero !== _processoAtual.numero) {
      if (!_validarNumeroProcessoCNJ(novoNumero)) {
        const ehSigla = _SIGLAS_TRIBUNAL_SUPERIOR.test(novoNumero);
        const msg = (ehSigla
          ? 'Esse ainda é o formato tradicional do STF/STJ (sigla + número), não o número CNJ completo.'
          : 'Esse número ainda não tem os 20 dígitos do padrão CNJ.')
          + ' Sem ele, o processo continua fora da verificação automática. Pode salvar assim mesmo.';
        const confirmou = await _confirmar(msg, 'Número ainda incompleto', { textoOk: 'Salvar assim mesmo', icone: '⚠️' });
        if (!confirmou) return;
      } else {
        // virou um número CNJ válido — confere duplicata antes de gravar
        const { count } = await _supabase.from('processos').select('id', { count: 'exact', head: true })
          .eq('user_id', window._escritorioId).eq('numero', novoNumero);
        if (count > 0) { showToast('Já existe um processo cadastrado com esse número.'); return; }
        payload.ultima_verificacao = null; // entra na fila de sincronização assim que possível
        payload.sync_falhas        = 0;
        payload.sync_ultimo_erro   = null;
      }
      payload.numero       = novoNumero;
      payload.datajud_index = _indiceDoNumero(novoNumero);
    }
  }

  btn.disabled = true;
  btn.textContent = 'Salvando...';
  const { error } = await _supabase.from('processos').update(payload).eq('id', _processoAtual.id);
  btn.disabled = false;
  btn.innerHTML = '<i class="ti ti-check"></i> Salvar';

  if (error) {
    showToast('Erro ao salvar: ' + error.message);
    return;
  }

  Object.assign(_processoAtual, payload);
  closeModal('modal-editar-processo');
  showToast('Dados do processo atualizados.');
  await logHistorico('dados_editados', 'Completou/corrigiu dados do processo manualmente');
  popularDetalhe(_processoAtual);
  carregarProcessos();
}

function editarApelidoCard(event, processoId) {
  event.stopPropagation();
  const proc = (window._processosDB || []).find(p => p.id === processoId);
  if (!proc) return;

  const titleEl = document.getElementById('pc-title-' + processoId);
  if (!titleEl) return;

  const apelidoAnterior = proc.apelido || '';

  const input = document.createElement('input');
  input.type        = 'text';
  input.value       = apelidoAnterior;
  input.placeholder = 'Adicionar apelido...';
  input.style.cssText = 'font-size:14px;font-weight:500;padding:2px 6px;height:26px;width:100%;border:1px solid var(--navy);border-radius:4px;outline:none;color:var(--gray-800);font-family:inherit';

  titleEl.replaceWith(input);
  input.focus();
  if (input.value) input.select();

  const concluir = async () => {
    const novo = input.value.trim();

    // Restaura display
    const novoEl = document.createElement('div');
    novoEl.className = 'pc-title';
    novoEl.id        = 'pc-title-' + processoId;
    novoEl.style.cssText = 'flex:1;min-width:0';
    novoEl.textContent = novo || proc.nome;
    input.replaceWith(novoEl);

    if (novo === apelidoAnterior) return;

    const { error } = await _supabase
      .from('processos')
      .update({ apelido: novo || null })
      .eq('id', processoId);

    if (error) {
      console.error('Erro ao salvar apelido:', error);
      showToast('Erro: ' + (error.message || 'verifique o console'));
      return;
    }
    proc.apelido = novo || null;
    showToast(novo ? 'Apelido salvo.' : 'Apelido removido.');
    carregarProcessos();
  };

  input.addEventListener('blur', concluir);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter')  { e.preventDefault(); input.blur(); }
    if (e.key === 'Escape') { input.value = apelidoAnterior; input.blur(); }
  });
}

// ── NOTIFICAÇÕES ──────────────────────────────────────────────────────────

const _notifPrefs = {
  get processos()  { return localStorage.getItem('notif_processos')  !== 'false'; },
  get calendario() { return localStorage.getItem('notif_calendario') !== 'false'; },
  get tarefas()    { return localStorage.getItem('notif_tarefas')    !== 'false'; },
  set processos(v)  { localStorage.setItem('notif_processos',  String(v)); },
  set calendario(v) { localStorage.setItem('notif_calendario', String(v)); },
  set tarefas(v)    { localStorage.setItem('notif_tarefas',    String(v)); },
};

function atualizarBell() {
  const bell    = document.getElementById('notif-bell');
  const badge   = document.getElementById('notif-badge');
  const hoje    = new Date();
  const em7     = new Date(); em7.setDate(hoje.getDate() + 7);

  let total = 0;
  if (_notifPrefs.processos)
    total += (window._processosDB || []).filter(_temNovidade).length;
  if (_notifPrefs.calendario)
    total += (_eventosDB || []).filter(e => { const d = new Date(e.data + 'T12:00:00'); return !e.concluido && d >= hoje && d <= em7; }).length;
  if (_notifPrefs.tarefas)
    total += _tarefasParaSino().length;

  // Ponto azul no sino do topbar
  const topbarBadge = document.getElementById('topbar-notif-badge');
  if (topbarBadge) topbarBadge.style.display = total > 0 ? 'block' : 'none';
}

async function atualizarBadgeTarefas() {
  const badge = document.getElementById('badge-tarefas');
  if (!badge || !window._user) return;

  const meuNome  = window._user?.user_metadata?.full_name || window._user?.email?.split('@')[0] || '';
  const lastSeen = localStorage.getItem('kanban_last_seen') || '0';

  // Atividade de parceiros nas tarefas desde a última visita
  const atividadeNova = (_tarefasDB || []).filter(t =>
    t.updated_by_nome && t.updated_by_nome !== meuNome &&
    t.updated_at && t.updated_at > lastSeen
  ).length;

  // Convites pendentes de quadros
  const { data: convites } = await _supabase
    .from('quadro_compartilhamentos')
    .select('id')
    .eq('membro_id', window._user.id)
    .eq('status', 'pendente');

  const total = atividadeNova + (convites?.length || 0);
  badge.textContent = total;
  badge.style.display = total > 0 ? 'inline-flex' : 'none';
}

let _notifPanelAberto = false;

function toggleNotifPanel() {
  const panel = document.getElementById('notif-panel');
  if (!panel) return;
  _notifPanelAberto = !_notifPanelAberto;
  if (_notifPanelAberto) {
    _renderNotifPanel();
    panel.style.display = 'flex';
    const tb = document.getElementById('topbar-notif-badge'); if (tb) tb.style.display = 'none';
    setTimeout(() => document.addEventListener('click', _fecharNotifFora, { once: true }), 50);
  } else {
    panel.style.display = 'none';
  }
}

function _fecharNotifFora(e) {
  const panel    = document.getElementById('notif-panel');
  const bellBtn  = document.querySelector('.icon-btn [id="topbar-bell"]')?.closest('.icon-btn');
  if (panel && !panel.contains(e.target) && (!bellBtn || !bellBtn.contains(e.target))) {
    panel.style.display = 'none';
    _notifPanelAberto = false;
  } else if (panel && panel.style.display !== 'none') {
    setTimeout(() => document.addEventListener('click', _fecharNotifFora, { once: true }), 50);
  }
}

function _toggleNotifPref(cat) {
  _notifPrefs[cat] = !_notifPrefs[cat];
  _renderNotifPanel();
  atualizarBell();
}

function _notifToggleBtn(cat) {
  const on = _notifPrefs[cat];
  return `<div onclick="event.stopPropagation();_toggleNotifPref('${cat}')" title="${on ? 'Desativar' : 'Ativar'}"
    style="cursor:pointer;width:22px;height:13px;background:${on ? '#1d4ed8' : '#bfdbfe'};border-radius:7px;position:relative;flex-shrink:0;transition:background .2s">
    <div style="position:absolute;top:2px;left:${on ? '11px' : '2px'};width:9px;height:9px;background:#fff;border-radius:50%;transition:left .2s;box-shadow:0 1px 2px rgba(0,0,0,.2)"></div>
  </div>`;
}

function _renderNotifPanel() {
  const body = document.getElementById('notif-panel-body');
  if (!body) return;

  const hoje    = new Date();
  const em7     = new Date(); em7.setDate(hoje.getDate() + 7);
  const fmt     = iso => new Date(iso + 'T12:00:00').toLocaleDateString('pt-BR', { day:'2-digit', month:'short' });

  const tipoEvento = { prazo_processual:'Prazo', audiencia:'Audiência', lembrete:'Lembrete', reuniao:'Reunião' };

  const secoes = [
    {
      cat: 'processos', icon: 'ti-briefcase', label: 'Processos',
      cor: '#3b82f6',
      items: (window._processosDB || []).filter(_temNovidade),
      acao: `<button onclick="event.stopPropagation();toggleNotifPanel();_tbMarcarTodosLidos()" style="border:none;background:none;color:#1d4ed8;font-size:11px;font-weight:500;font-family:inherit;cursor:pointer;padding:0;margin-left:auto;margin-right:8px">Marcar todos como lidos</button>`,
      html: p => {
        const imp = _novidades(p).importantes;
        const txt = String(imp[0]?.nome || 'Nova movimentação').replace(/^DJEN\s*[—-]\s*/, 'DJEN · ');
        return `<div onclick="abrirProcesso('${p.id}');toggleNotifPanel()" style="padding:6px 16px 6px 36px;cursor:pointer;display:flex;align-items:center;gap:8px;border-radius:6px;margin:0 8px 2px;transition:background .12s" onmouseover="this.style.background='var(--gray-50)'" onmouseout="this.style.background='transparent'">
        <i class="ti ti-point-filled" style="font-size:8px;color:#3b82f6;flex-shrink:0"></i>
        <div style="min-width:0">
          <div style="font-size:12.5px;color:var(--gray-900);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${_esc(_nomeProc(p))}</div>
          <div style="font-size:11px;color:var(--gray-400);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${_esc(txt)}${imp.length > 1 ? ` · +${imp.length - 1}` : ''}</div>
        </div>
      </div>`;
      },
    },
    {
      cat: 'calendario', icon: 'ti-calendar', label: 'Calendário',
      cor: 'var(--blue)',
      items: (_eventosDB || []).filter(e => { const d = new Date(e.data + 'T12:00:00'); return d >= hoje && d <= em7; }),
      html: e => `<div onclick="showPage('calendario');toggleNotifPanel()" style="padding:6px 16px 6px 36px;cursor:pointer;display:flex;align-items:center;gap:8px;border-radius:6px;margin:0 8px 2px;transition:background .12s" onmouseover="this.style.background='var(--gray-50)'" onmouseout="this.style.background='transparent'">
        <i class="ti ti-point-filled" style="font-size:8px;color:var(--blue);flex-shrink:0"></i>
        <div style="min-width:0;flex:1">
          <div style="font-size:12.5px;color:var(--gray-900);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${_esc(e.titulo)}</div>
          <div style="font-size:11px;color:var(--gray-400)">${tipoEvento[e.tipo] || _esc(e.tipo)} · ${fmt(e.data)}</div>
        </div>
      </div>`,
    },
    {
      cat: 'tarefas', icon: 'ti-checklist', label: 'Tarefas',
      cor: 'var(--red)',
      items: _tarefasParaSino().sort((a, b) => (a.prazo || '9999').localeCompare(b.prazo || '9999')),
      html: t => {
        const st    = _prazoStatus(t.prazo, t.coluna);
        const label = st ? st.label : 'Urgente';
        const cor   = st?.nivel === 'fatal' ? '#be123c' : 'var(--red)';
        return `<div onclick="abrirTarefaPorId('${t.id}','${t.quadro_id || ''}');toggleNotifPanel()" style="padding:6px 16px 6px 36px;cursor:pointer;display:flex;align-items:center;gap:8px;border-radius:6px;margin:0 8px 2px;transition:background .12s" onmouseover="this.style.background='var(--gray-50)'" onmouseout="this.style.background='transparent'">
        <i class="ti ti-point-filled" style="font-size:8px;color:${cor};flex-shrink:0"></i>
        <div style="min-width:0;flex:1">
          <div style="font-size:12.5px;color:var(--gray-900);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${_esc(t.titulo)}</div>
          <div style="font-size:11px;color:${cor}">${label}</div>
        </div>
      </div>`;
      },
    },
  ];

  const todasOff = secoes.every(s => !_notifPrefs[s.cat]);
  const temItem  = secoes.some(s => _notifPrefs[s.cat] && s.items.length);

  let html = secoes.map(s => {
    const on    = _notifPrefs[s.cat];
    const count = on ? s.items.length : 0;
    const itens = on && s.items.length
      ? s.items.slice(0, 5).map(s.html).join('') +
        (s.items.length > 5 ? `<div style="font-size:11px;color:var(--gray-400);padding:2px 16px 10px 36px">+ ${s.items.length - 5} mais</div>` : '')
      : (on ? `<div style="font-size:12px;color:var(--gray-300);padding:2px 16px 10px 36px">Nenhuma no momento</div>` : '');
    return `<div style="padding:11px 16px ${on && s.items.length ? '6px' : '11px'};border-bottom:1px solid var(--gray-100)">
      <div style="display:flex;align-items:center;justify-content:space-between;${on ? 'margin-bottom:6px' : ''}">
        <div style="display:flex;align-items:center;gap:7px">
          <i class="ti ${s.icon}" style="font-size:14px;color:var(--navy)"></i>
          <span style="font-size:13px;font-weight:600;color:var(--gray-900)">${s.label}</span>
          ${on && count ? `<span style="font-size:10px;font-weight:700;background:#dbeafe;color:#1d4ed8;padding:0 6px;border-radius:10px;line-height:17px">${count}</span>` : ''}
        </div>
        ${on && count && s.acao ? s.acao : ''}
        ${_notifToggleBtn(s.cat)}
      </div>
      ${itens}
    </div>`;
  }).join('');

  if (todasOff) {
    html += `<div style="padding:24px 20px;text-align:center;color:var(--gray-400);font-size:13px">
      <i class="ti ti-bell-slash" style="font-size:28px;display:block;margin-bottom:8px;opacity:.4"></i>
      Todas as notificações estão desativadas.
    </div>`;
  } else if (!temItem) {
    html += `<div style="padding:20px;text-align:center;color:var(--gray-400);font-size:13px">
      <i class="ti ti-circle-check" style="font-size:28px;display:block;margin-bottom:8px;color:#22c55e;opacity:.7"></i>
      Tudo em dia!
    </div>`;
  }

  body.innerHTML = html;
}

// ── LOGOUT ────────────────────────────────────────────────────────────────

async function fazerLogout() {
  await _supabase.auth.signOut();
  window.location.href = '/login';
}

// ── SYNC AUTOMÁTICO ───────────────────────────────────────────────────────

// 30 min (era 10): o cron do servidor já sincroniza tudo várias vezes ao dia;
// o navegador só complementa, e cada consulta gasta cota do plano gratuito.
const SYNC_INTERVALO_MS    = 30 * 60 * 1000;
const SYNC_PULAR_RECENTE_MS = 6 * 3600 * 1000; // verificado há menos que isso: pula
let _syncTimer = null;

function _ehMovDJEN(m) {
  return m?._fonte === 'djen' || (m?.nome || '').startsWith('DJEN');
}

// Andamento trazido da consulta pública do PJe (scripts/worker-pje) e o "mesmo
// horário" entre fontes — mesma regra de lib/sync-comum.js (ehMovPJe, minutosEquivalentes).
function _ehMovPJe(m) { return m?._fonte === 'pje'; }
function _minutosEquivalentes(m) {
  const base = _chaveMov(m).split('|')[0];
  if (base.length < 16) return [base];
  const t = Date.parse(base + ':00Z');
  if (isNaN(t)) return [base];
  const fmt = ms => new Date(ms).toISOString().slice(0, 16);
  return [base, fmt(t + 3 * 3600000), fmt(t - 3 * 3600000)];
}

// Mesma regra do servidor (api/cron/sincronizar.js → mesmoMovDJEN)
function _mesmoMovDJEN(a, b) {
  if (a?._url && b?._url) return a._url === b._url;
  const dia  = m => String(m?.data || '').slice(0, 10);
  const tipo = m => String(m?.nome || '').split(' · ')[0].trim();
  return dia(a) === dia(b) && tipo(a) === tipo(b);
}

// Mesma regra do servidor (api/cron/sincronizar.js → chaveMov). Só texto,
// sem new Date(), pra não depender do fuso do navegador.
function _chaveMov(m) {
  let s = String(m?.data || '');
  if (/^\d{14}$/.test(s)) s = `${s.slice(0,4)}-${s.slice(4,6)}-${s.slice(6,8)}T${s.slice(8,10)}:${s.slice(10,12)}:${s.slice(12,14)}`;
  else if (/^\d{8}$/.test(s)) s = `${s.slice(0,4)}-${s.slice(4,6)}-${s.slice(6,8)}`;
  const dia = s.replace(/\.\d+/, '').replace(/(Z|[+-]\d{2}:?\d{2})$/, '').slice(0, 16);
  return `${dia}|${(m?.nome || '').trim()}`;
}

// Mesma regra do servidor (lib/sync-comum.js → manterMaisNovosQueResposta):
// cópia ANTIGA vinda do DataJud em pane não apaga andamento salvo mais novo.
function _manterMaisNovosQueResposta(salvosDatajud, resposta) {
  const quando = m => _chaveMov(m).split('|')[0];
  const topo = (resposta || []).map(quando).sort().pop() || '';
  if (!topo) return resposta || [];
  const maisNovos = (salvosDatajud || []).filter(m => quando(m) > topo);
  return maisNovos.length ? [...maisNovos, ...resposta] : resposta;
}

// Mesma regra do servidor (lib/sync-comum.js → tirarDiasDoEsaj) — mudar nas
// duas. TJSP/TJAL: no período que o e-SAJ já cobriu, fica o e-SAJ e o DataJud
// daqueles dias não entra (decisão de 08/12/2026). e-SAJ = fonte direta sem hora
// (as fases do STJ de quem subiu também são 'pje', mas têm hora).
function _tirarDiasDoEsaj(numero, salvos, resposta) {
  const digitos = String(numero || '').replace(/\D/g, '');
  if (digitos.length !== 20 || !['826', '802'].includes(digitos.slice(13, 16)) || !resposta?.length) return resposta || [];
  const dia  = m => _chaveMov(m).slice(0, 10);
  const doEsaj = m => _ehMovPJe(m) && /T00:00(:00(\.0+)?)?Z?$/.test(String(m.data || ''));
  const esaj = (salvos || []).filter(doEsaj).map(dia).filter(Boolean).sort();
  if (!esaj.length) return resposta;
  const inicio = esaj[0];
  const datajudSalvo = (salvos || []).filter(m => !_ehMovPJe(m) && !_ehMovDJEN(m)).map(dia).filter(Boolean).sort();
  const antes  = datajudSalvo.filter(d => d < inicio).pop() || '';
  const depois = datajudSalvo.find(d => d > inicio);
  const fim    = (depois ? esaj.filter(d => d < depois) : esaj).pop();
  const coberto = d => (antes ? d > antes : d >= inicio) && d <= fim;
  return resposta.filter(m => !coberto(dia(m)));
}

// Mesma regra do servidor (pendentesNoHistorico): novidade não lida que saiu
// do histórico não é levada adiante.
function _pendentesNoHistorico(proc, movimentos) {
  if (!proc?.notificacao_pendente) return [];
  const ficam = new Set((movimentos || []).map(_chaveMov));
  return (proc.novos_movimentos || []).filter(m => ficam.has(_chaveMov(m)));
}

// Mesma regra do servidor (lib/sync-comum.js → mesclarHistorico) — mudar nas
// duas. Soma ao histórico salvo sem apagar DJEN nem PJe/e-SAJ; o DataJud que
// chegou substitui o salvo, e chegou vazio = fica o salvo. Ordem por data, 100.
function _mesclarHistorico(salvos, recebidos, numero = null) {
  salvos = salvos || []; recebidos = recebidos || [];
  const doDatajud    = m => !_ehMovDJEN(m) && !_ehMovPJe(m);
  const datajudSalvo = salvos.filter(doDatajud);
  const datajudNovo  = _tirarDiasDoEsaj(numero, salvos, recebidos.filter(doDatajud));
  const chegada      = new Map(datajudSalvo.filter(m => m._detectadoEm).map(m => [_chaveMov(m), m._detectadoEm]));
  const datajud      = datajudNovo.length
    ? _manterMaisNovosQueResposta(datajudSalvo, datajudNovo.map(m => !m._detectadoEm && chegada.has(_chaveMov(m)) ? { ...m, _detectadoEm: chegada.get(_chaveMov(m)) } : m))
    : datajudSalvo;

  const djen = salvos.filter(_ehMovDJEN);
  for (const m of recebidos.filter(_ehMovDJEN)) if (!djen.some(s => _mesmoMovDJEN(s, m))) djen.push(m);

  const pjeSalvos = salvos.filter(_ehMovPJe);
  const chavesPje = new Set(pjeSalvos.map(_chaveMov));
  const pje = [...pjeSalvos, ...recebidos.filter(m => _ehMovPJe(m) && !chavesPje.has(_chaveMov(m)))];
  const minutosDatajud = new Set(datajud.flatMap(_minutosEquivalentes));

  const ordem = m => _chaveMov(m).split('|')[0];
  return [...datajud, ...djen, ...pje.filter(m => !_minutosEquivalentes(m).some(k => minutosDatajud.has(k)))]
    .sort((a, b) => ordem(b) > ordem(a) ? 1 : ordem(b) < ordem(a) ? -1 : 0)
    .slice(0, 100);
}

// Publicação do DJEN salva pela tela (mesma ideia de _djenAtualizarProcesso no
// servidor): entra na posição da data dela, não no topo — senão uma antiga virava
// a "última movimentação"; mais antiga que as 100 guardadas não grava (cairia
// fora na hora); "Novo"/e-mail só se for de até 7 dias (fuso de Brasília) — a
// antiga entra no histórico em silêncio.
function _montarPublicacaoDJEN(fresco, novoMov, agora = Date.now()) {
  const salvos = fresco.movimentos_recentes || [];
  if (salvos.some(m => _ehMovDJEN(m) && _mesmoMovDJEN(m, novoMov))) return { upd: null, duplicado: true };
  const movimentos = _mesclarHistorico(salvos, [novoMov]);
  if (!movimentos.includes(novoMov)) return { upd: null, foraDoLimite: true };
  const dia    = String(novoMov.data || '').slice(0, 10);
  const limite = new Date(agora - 3 * 3600000 - 7 * 86400000).toISOString().slice(0, 10);
  if (!(dia >= limite)) return { upd: { movimentos_recentes: movimentos }, avisou: false };
  const pendentes = _pendentesNoHistorico(fresco, movimentos);
  return { upd: {
    movimentos_recentes:  movimentos,
    notificacao_pendente: true,
    email_pendente:       true,
    novos_movimentos:     [novoMov, ...pendentes],
  }, avisou: true };
}

// ── NOVIDADES: IMPORTANTE × ROTINA ───────────────────────────────────────────
// Mesma lista do servidor (lib/sync-comum.js → movRotina) — mudar nos dois.
// Rotina de cartório (petição juntada, remessa, conclusão...) fica no histórico
// em cinza e não acende "Novo". Lista fechada: nome desconhecido é importante.
const _ROTINA_RE = [
  /^peticao\b/, /^protocolo de peticao/, /^juntada de (peticao|documento)/, /^documento$/,
  /^remessa\b/, /^remetidos? os autos/, /^recebimento\b/, /^recebidos? os autos/,
  /^conclusao\b/, /^conclusos?\b/, /^expedicao de documento/, /^expedida\/certificada/,
  /^processo devolvido/, /^distribui(do|da|cao)\b/,
];
const _semAcento = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const _diaMs = m => Date.parse(String(m?.data || '').slice(0, 10));

function _movRotina(m, contexto = []) {
  if (!m || _ehMovDJEN(m)) return false;
  const n = _semAcento(m.nome);
  // Publicação vinda do PJe repete o aviso do DJEN — rotina sempre (lib/sync-comum.js)
  if (_ehMovPJe(m) && /^(publicad[oa]\b.*\bem \d|disponibilizad[oa] no dj|expedicao de publicacao)/.test(n)) return true;
  // Rotina de cartório com os nomes do e-SAJ (TJSP) — mesma lista de ROTINA_ESAJ_RE (lib/sync-comum.js)
  if (_ehMovPJe(m) && /^(ato publicado\b|disponibilizacao no diario da justica eletronico|certidao de publicacao expedida|remetido ao dje\b|documento juntado|expedido termo( — termo de juntada\b.*)?$|expedido certidao$|certidao de remessa da intimacao|certidao de cartorio expedida|suspensao do prazo|prazo\b|mensagem eletronica.*juntada|certidao de nao (consulta|leitura)|(pedido de|contrarrazoes|emenda|embargos de declaracao|manifestacao|impugnacao|replica)[^—]*juntad[oa]s?\b)/.test(n)) return true;
  // Rotina com os nomes das fases do STJ — mesma lista de ROTINA_STJ_RE (lib/sync-comum.js)
  if (_ehMovPJe(m) && /^(disponibilizada intimacao eletronica\b|protocolizada peticao\b|tipo de peticao alterado|ato ordinatorio praticado - (documento|acordao) encaminhad[oa] a publicacao)|\bintimad[oa] eletronicamente da\(o\)/.test(n)) return true;
  if (_ROTINA_RE.some(r => r.test(n))) return true;
  // "Publicação" do DataJud repete a intimação que o DJEN já trouxe com o texto
  if (/^(publicacao|disponibilizacao no diario)/.test(n)) {
    const d = _diaMs(m);
    return contexto.some(o => _ehMovDJEN(o) && Math.abs(_diaMs(o) - d) <= 3 * 86400000);
  }
  return false;
}

// Novidades ainda não lidas de um processo, separadas. "Novo" só acende com
// importante — processo com só rotina pendente (comum nos dados de antes de
// 05/11/2026) aparece como lido.
function _novidades(p) {
  if (!p?.notificacao_pendente) return { importantes: [], rotina: [], todas: [] };
  const todas = p.novos_movimentos || [];
  const ctx = [...todas, ...(p.movimentos_recentes || [])];
  const importantes = todas.filter(m => !_movRotina(m, ctx));
  return { importantes, rotina: todas.filter(m => _movRotina(m, ctx)), todas };
}
function _temNovidade(p) { return _novidades(p).importantes.length > 0; }

// Dia em que o andamento CHEGOU aqui (AAAA-MM-DD). O CNJ publica com ~10 dias de
// atraso (mediana medida na conta do Lucas em 05/11/2026): andamento de 08/10
// que só apareceu em 23/10 "chegou" em 23/10. DJEN e andamentos antigos não
// têm _detectadoEm — aí vale a própria data.
function _chegadaMov(m) {
  const d = String(m?.data || '').slice(0, 10);
  if (!m?._detectadoEm || m._detectadoEm <= d) return d;
  // Gravações antigas usavam o dia em UTC (à noite já era "amanhã"): nunca no futuro.
  const hoje = new Date().toLocaleDateString('sv');
  return m._detectadoEm > hoje ? hoje : m._detectadoEm;
}
// Última vez que chegou alguma coisa nesse processo — é o que ordena a lista e
// conta como "atualizado hoje/na semana".
function _ultimaChegada(p) {
  let max = '';
  for (const m of p?.movimentos_recentes || []) { const c = _chegadaMov(m); if (c > max) max = c; }
  for (const m of p?.novos_movimentos || []) { const c = _chegadaMov(m); if (c > max) max = c; }
  return max;
}

// Junta andamentos repetidos (mesmo dia, mesmo nome) num só, com a contagem.
function _agruparRepetidos(lista) {
  const out = [];
  for (const m of lista) {
    const ult = out[out.length - 1];
    if (ult && String(ult.data || '').slice(0, 10) === String(m.data || '').slice(0, 10) && (ult.nome || '').trim() === (m.nome || '').trim() && ult._tipo === m._tipo) {
      ult._vezes = (ult._vezes || 1) + 1;
      continue;
    }
    out.push({ ...m });
  }
  return out;
}

// Grava uma novidade sem desfazer um "lido" — mesma ideia de gravarComNovidades
// no servidor: relê, monta e só grava se o lido/não lido não mudou desde a
// leitura (se mudou, relê e monta de novo). montar(fresco) → { upd, ... } | null.
async function _gravarComNovidades(id, montar) {
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    const fresco = await _processoFresco(id);
    if (!fresco) return { erro: { message: 'Processo não encontrado.' } };
    const r = montar(fresco);
    if (!r?.upd) return { ...r, gravado: false };
    let q = _supabase.from('processos').update(r.upd).eq('id', id);
    q = fresco.notificacao_pendente == null ? q.is('notificacao_pendente', null) : q.eq('notificacao_pendente', fresco.notificacao_pendente);
    const { data, error } = await q.select('id');
    if (error) return { ...r, erro: error };
    if (data?.length) return { ...r, gravado: true };
  }
  return { erro: { message: 'O processo mudou enquanto salvava. Tente de novo.' } };
}

// Marca como lido (some o "Novo", o sino e o e-mail pendente). Processo
// compartilhado com você só pode mexer nos campos de novidade (trigger
// proteger_processo) — email_pendente fica de fora, senão o banco recusava e o
// "lido" nunca ficava gravado.
async function _marcarLidos(ids) {
  const meus = ids.filter(id => !window._sharedSet?.[id]);
  const comp = ids.filter(id => window._sharedSet?.[id]);
  const lotes = [];
  for (let i = 0; i < meus.length; i += 100) lotes.push({ ids: meus.slice(i, i + 100), upd: { notificacao_pendente: false, email_pendente: false, novos_movimentos: null } });
  for (let i = 0; i < comp.length; i += 100) lotes.push({ ids: comp.slice(i, i + 100), upd: { notificacao_pendente: false, novos_movimentos: null } });
  for (const l of lotes) {
    const { error } = await _supabase.from('processos').update(l.upd).in('id', l.ids);
    if (error) return error;
  }
  const set = new Set(ids);
  for (const p of window._processosDB || []) if (set.has(p.id)) { p.notificacao_pendente = false; p.novos_movimentos = null; }
  return null;
}

async function _marcarLidosUI(ids, { confirmar = false } = {}) {
  const alvo = ids.filter(id => (window._processosDB || []).find(p => p.id === id)?.notificacao_pendente);
  if (!alvo.length) { showToast('Nada para marcar — já está tudo lido.'); return; }
  if (confirmar) {
    const ok = await _confirmar(
      `${alvo.length} processo${alvo.length > 1 ? 's deixam' : ' deixa'} de aparecer como "Novo". O histórico de cada um continua igual.`,
      'Marcar como lido', { textoOk: 'Marcar como lido', icone: '✓' });
    if (!ok) return;
  }
  const erro = await _marcarLidos(alvo);
  if (erro) { showToast('Não deu pra marcar como lido: ' + erro.message, 'error'); return; }
  _tbSel.clear();
  showToast(`${alvo.length} processo${alvo.length > 1 ? 's marcados' : ' marcado'} como lido.`, 'success');
  carregarProcessos();
}

// Monta o update de um processo com os movimentos vindos do DataJud, sem
// perder nada: publicações DJEN já salvas continuam na timeline e uma
// notificação pendente nunca é apagada aqui (só abrir o processo ou o e-mail
// limpam). Mesmos critérios de "novo" do cron do servidor.
// Relê do banco os campos que _atualizacaoDatajud usa — o cache da página pode
// estar desatualizado (ex: o cron do DJEN gravou uma publicação depois que a
// página abriu) e gravar em cima dele apagaria essa publicação.
async function _processoFresco(id) {
  const { data } = await _supabase.from('processos')
    .select('id, numero, created_at, movimentos_recentes, notificacao_pendente, novos_movimentos')
    .eq('id', id).single();
  return data;
}

// `resultado` aceita dois formatos, por compatibilidade com quem já chamava
// isso antes: um array de movimentos (jeito antigo) ou o objeto inteiro que
// /api/buscar-processo devolve (com .movimentos, .classe, .tribunal, etc).
// Só no segundo formato dá pra completar nome/classe/tribunal do processo
// descoberto pelo DJEN — e é exatamente isso que faltava: o botão
// "Sincronizar" e a sincronização em segundo plano paravam só na timeline,
// nunca preenchiam esses campos, então um processo descoberto ficava com o
// número no lugar do nome PARA SEMPRE, mesmo clicando repetidas vezes.
function _atualizacaoDatajud(proc, resultado) {
  let movs = Array.isArray(resultado) ? resultado : (resultado?.movimentos || []);
  const salvos      = proc.movimentos_recentes || [];
  const anteriores  = salvos.filter(m => !_ehMovDJEN(m) && !_ehMovPJe(m));
  const pjeSalvos   = salvos.filter(_ehMovPJe);
  const minutosPje  = new Set(pjeSalvos.flatMap(_minutosEquivalentes));
  const diaFonteDireta = pjeSalvos.map(m => String(m.data || '').slice(0, 10)).sort().pop() || '';
  // Mesma trava do servidor (lib/sync-comum.js → montarNovidadesDatajud):
  // resposta sem movimentos não pode apagar o histórico já salvo.
  if (!movs.length && anteriores.length) movs = anteriores;
  const movsDaResposta = movs;   // o hash é só do que o DataJud mandou
  movs = _tirarDiasDoEsaj(proc.numero, salvos, movs);
  if (!movs.length && anteriores.length) movs = anteriores;
  movs = _manterMaisNovosQueResposta(anteriores, movs);
  const conhecidas  = new Set(anteriores.map(_chaveMov));
  const chegada     = new Map(anteriores.filter(m => m._detectadoEm).map(m => [_chaveMov(m), m._detectadoEm]));
  const importadoEm = (proc.created_at || '').slice(0, 10);
  const limite30d   = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const hoje        = new Date().toLocaleDateString('sv');
  // Primeira sincronização (nenhum andamento do DataJud salvo): só o mais recente
  // pode contar como novidade — mesma regra do servidor (montarNovidadesDatajud).
  // Até 15/12/2026 o navegador não avisava nada nesse caso e o servidor avisava.
  const novos = (anteriores.length ? movs.filter(m => !conhecidas.has(_chaveMov(m))) : movs.slice(0, 1))
    .filter(m => {
      const dia = String(m.data || '').slice(0, 10);
      return dia && dia >= limite30d && (!importadoEm || dia >= importadoEm)
        && !_minutosEquivalentes(m).some(k => minutosPje.has(k))    // já chegou pelo PJe
        && (!diaFonteDireta || dia > diaFonteDireta);               // mesma regra do servidor (STF só tem data)
    }).map(m => ({ ...m, _detectadoEm: hoje }));
  for (const m of novos) chegada.set(_chaveMov(m), hoje);

  const minutosDatajud = new Set(movs.flatMap(_minutosEquivalentes));
  const final = [...movs.map(m => chegada.has(_chaveMov(m)) ? { ...m, _detectadoEm: chegada.get(_chaveMov(m)) } : m), ...salvos.filter(_ehMovDJEN),
                 ...pjeSalvos.filter(m => !_minutosEquivalentes(m).some(k => minutosDatajud.has(k)))]
    .sort((a, b) => (b.data || '') > (a.data || '') ? 1 : -1)
    .slice(0, 100);

  const agora = new Date().toISOString();
  const upd = {
    movimentos_recentes:   final,
    movimentos_hash:       movsDaResposta.slice(0, 6).map(m => m.data + m.nome).join('|'),
    ultima_verificacao:    agora,
    sync_ultima_tentativa: agora,
    sync_falhas:           0,
    sync_ultimo_erro:      null,
  };
  // Mesma regra do servidor (montarNovidadesDatajud): só importante acende o
  // "Novo" e o e-mail; rotina entra em silêncio ou se junta ao que já estava pendente.
  const importantes = novos.filter(m => !_movRotina(m, final));
  if (importantes.length || (proc.notificacao_pendente && novos.length)) {
    const pendentes = _pendentesNoHistorico(proc, final);
    const chaves    = new Set(novos.map(_chaveMov));
    upd.novos_movimentos = [...novos, ...pendentes.filter(m => !chaves.has(_chaveMov(m)))];
    if (importantes.length) { upd.notificacao_pendente = true; upd.email_pendente = true; }
  }

  // Espelha o mesmo "if" do cron no servidor (api/cron/sincronizar.js). Só
  // mexe no nome/classe/tribunal quando o processo ainda está com o número no
  // lugar do nome — nunca sobrescreve apelido nem dado que o advogado editou.
  if (!Array.isArray(resultado) && proc.nome && proc.nome === proc.numero) {
    if (resultado.classe) {
      const classe = _tituloProcesso(resultado.classe);
      upd.nome = classe;
      upd.classe = classe;
    }
    if (resultado.orgaoJulgador) upd.orgao_julgador = _corrigirMojibake(resultado.orgaoJulgador);
    if (resultado.tribunal)      upd.tribunal       = _corrigirMojibake(resultado.tribunal);
  }

  return { upd, novos, importantes };
}

let _sincronizandoTodos = 0; // início da passada em andamento (0 = nenhuma)

async function sincronizarTodos() {
  // Com o DataJud lento (~60s por resposta), uma passada por 150 processos leva
  // horas — sem a trava, o intervalo de 30 min empilhava passadas na mesma aba.
  // A trava expira em 3h: se alguma chamada nunca voltar (aba suspensa, rede
  // que trava sem erro), o sync desta aba não fica parado para sempre.
  if (_sincronizandoTodos && Date.now() - _sincronizandoTodos < 3 * 3600 * 1000) return;
  const minhaPassada = _sincronizandoTodos = Date.now();
  try {
    await _sincronizarTodos();
  } finally {
    if (_sincronizandoTodos === minhaPassada) _sincronizandoTodos = 0;
  }
}

async function _sincronizarTodos() {
  // A data de verificação em cache é de quando a página abriu: numa aba aberta
  // há horas, o cron já verificou boa parte dos processos e a aba consultaria
  // tudo de novo no DataJud. Relê só essa coluna antes de cada passada.
  const { data: verif } = await _lerTodas((de, ate) => _supabase.from('processos')
    .select('id, ultima_verificacao').eq('user_id', window._escritorioId).order('id').range(de, ate));
  if (verif?.length) {
    const porId = new Map(verif.map(v => [v.id, v.ultima_verificacao]));
    for (const p of window._processosDB || []) if (porId.has(p.id)) p.ultima_verificacao = porId.get(p.id);
  }

  const agora = Date.now();
  const procs = (window._processosDB || []).filter(p =>
    _temDatajud(p.datajud_index) && p.numero && !window._sharedSet?.[p.id] &&
    !(p.ultima_verificacao && agora - new Date(p.ultima_verificacao).getTime() < SYNC_PULAR_RECENTE_MS)
  );
  if (!procs.length) return;
  // Ordem aleatória: com a parada por falhas seguidas, os mesmos processos no
  // começo da lista barrariam todos os outros em toda passada.
  for (let i = procs.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [procs[i], procs[j]] = [procs[j], procs[i]];
  }

  let atualizados = 0;
  let falhasSeguidas = 0;

  for (const p of procs) {
    try {
      const res  = await _apiFetch(`/api/buscar-processo?tipo=numero&numero=${encodeURIComponent(p.numero)}`,
        { signal: AbortSignal.timeout(70000) });
      // 404 é resposta (só não achou o processo). Qualquer outro erro conta
      // como falha — antes só 502/504 contavam, e um 500 ou 429 da Vercel
      // zerava o contador e a passada seguia consultando processo por processo.
      // 401 = sessão expirou: não adianta continuar.
      if (res.status === 401) break;
      if (!res.ok && res.status !== 404) {
        if (++falhasSeguidas >= 3) break;
        continue;
      }
      falhasSeguidas = 0;
      const data = await res.json();
      if (!res.ok || !data.resultados?.length) continue;

      const d    = data.resultados[0];
      const hash = (d.movimentos || []).slice(0, 6).map(m => m.data + m.nome).join('|');
      // Mesmo sem movimentação nova, um processo descoberto pelo DJEN (nome
      // ainda = número) precisa passar adiante — é a única forma de ele um
      // dia ganhar nome/classe/tribunal, já que isso só acontece dentro de
      // _atualizacaoDatajud(). Sem este "e", ele ficava preso pra sempre.
      if (hash === p.movimentos_hash && p.nome !== p.numero) {
        // Sem novidade também é consulta que deu certo (igual ao "sem-mudanca"
        // do cron): sai da fila do servidor e desta aba pelas próximas 6h.
        const verificado = new Date().toISOString();
        p.ultima_verificacao = verificado;
        await _supabase.from('processos').update({
          ultima_verificacao: verificado, sync_ultima_tentativa: verificado, sync_falhas: 0, sync_ultimo_erro: null,
        }).eq('id', p.id);
        continue;
      }

      // { ...p, ...fresco }: o fresco só traz os campos de novidade; nome e
      // número vêm do cache (sem eles o processo descoberto nunca ganhava nome).
      const r = await _gravarComNovidades(p.id, fresco => _atualizacaoDatajud({ ...p, ...fresco }, d));
      if (r.gravado) p.ultima_verificacao = new Date().toISOString();
      if (r.gravado && r.importantes?.length) atualizados++;
    } catch (_) {
      // Timeout da chamada (70s) ou rede caiu: também é falha seguida.
      if (++falhasSeguidas >= 3) break;
    }
  }

  if (atualizados > 0) {
    await carregarProcessos();
    showToast(`${atualizados} processo(s) com nova movimentação!`);
  }
}

function iniciarSyncAutomatico() {
  if (_syncTimer) clearInterval(_syncTimer);
  _syncTimer = setInterval(() => sincronizarTodos(), SYNC_INTERVALO_MS);
}

// ── INIT: carrega dados ao abrir dashboard ────────────────────────────────

// Parâmetros com que a página foi aberta (?abrir=busca-oab, ?completar=1 — botões
// dos e-mails), lidos ANTES do replaceState abaixo limpar a barra. Até 23/11/2026
// eram lidos depois, já sem eles: o botão do e-mail "Encontramos X processos"
// só abria o painel, sem a busca.
const _paramsEntrada = new URLSearchParams(window.location.search);

window.addEventListener('DOMContentLoaded', () => {
  // Marca a entrada atual como a base (home) sem empilhar uma nova —
  // showPage() empilha a partir daqui a cada navegação real.
  history.replaceState(null, '', '/dashboard');
  window.addEventListener('popstate', () => {
    if (_navStack.length <= 1) {
      // Já está na home — não deixa sair do dashboard (nunca desloga)
      history.pushState(null, '', '/dashboard');
      return;
    }
    _navStack.pop();
    const alvo = _navStack[_navStack.length - 1];
    _navegandoPorHistorico = true;
    showPage(alvo);
    _navegandoPorHistorico = false;
  });

  function _iniciarCarregamento() {
    if (!window._user) return;
    // Acesso restrito: abre direto em "Minha Assinatura" e não carrega
    // processos, tarefas, sync etc. — só o necessário pra escolher o plano.
    if (window._acessoRestrito) {
      document.body.classList.add('acesso-restrito');
      showPage('assinatura');
      _liberarTela();
      return;
    }
    _liberarTela();
    _mostrarCompletarCadastroNaChegada();
    _dispararBoasVindas();
    carregarProcessos().then(() => {
      iniciarSyncAutomatico();
      sincronizarTodos();
      _tentarOnboardingOAB();
      _tentarAbrirBuscaOABPorLink();
      _scanHistoricoDjen();
    });
    carregarTarefas().then(() => carregarEventosDashboard());
    carregarDescobertos();
    carregarAvisosFilaSTJ();
    _avisarPedidosOab();
    aplicarAvatarSidebar();
  }

  // authReady pode ter disparado antes do DOMContentLoaded em cache rápido
  if (window._user !== undefined) {
    _iniciarCarregamento();
  } else {
    document.addEventListener('authReady', _iniciarCarregamento, { once: true });
  }
});

// Tira o "carregando" do <head> (dashboard.html) — só depois que o
// auth-guard decidiu e a página certa já está na tela.
function _liberarTela() {
  document.documentElement.classList.remove('auth-pendente');
}

function _abrirBuscaOABAutomatica(oabs) {
  _marcarUsoDjen();
  openModal('modal-busca-tribunal');
  selecionarAbaBusca('advogado', document.getElementById('tab-btn-advogado'));
  const q  = document.getElementById('modal-dje-query');
  const uf = document.getElementById('modal-dje-uf');
  if (q)  q.value  = oabs[0].num;
  if (uf) uf.value = oabs[0].uf;
  buscarAdvogadoDJEN();
}

// Primeiro acesso com OAB já preenchida (ex: veio no cadastro) e nenhum
// processo ainda: abre direto a busca por OAB já rodando sozinha, em vez de
// deixar o advogado descobrir por conta própria que o recurso existe. Uma
// vez só por conta (localStorage) — não repete em todo login. Também dispara
// (sem bloquear a UI) o e-mail de boas-vindas + "achamos X processos" no
// servidor — mesmo gatilho cobre quem entrou por Google ou por e-mail/senha.
function _tentarOnboardingOAB() {
  if (window._isColaborador || window._cadastroIncompleto) return;
  if ((window._processosDB || []).length > 0) return;

  const chave = `onboarding_oab_${window._user.id}`;
  if (localStorage.getItem(chave)) return;

  const oabs = window._oabsValidas(window._user.user_metadata?.oab);
  if (!oabs.length) return;

  localStorage.setItem(chave, '1');
  _dispararEmailOnboarding();
  _abrirBuscaOABAutomatica(oabs);
}

// ── COMPLETE SEU CADASTRO (OAB + TELEFONE) ──────────────────────────────────
// Busca e cadastro de processos só com OAB + telefone; agenda, tarefas,
// clientes e honorários ficam livres (regra em _pendenciasCadastro, auth-guard.js).
// Histórico: até 05/11/2026 faixa com "Lembrar depois"; de 05/11 a 23/11 tela
// que cobria o painel inteiro — quem só queria conhecer ia embora (Claudson,
// Google via ChatGPT). Agora a janela abre sozinha só no 1º acesso, fecha no
// "Agora não", fica a faixa no topo, e ela volta quando a pessoa tenta buscar
// ou cadastrar processo (_exigirCadastroCompleto). Colaborador nunca vê.
const _UFS = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SE','SP','TO'];

function _atualizarPendenciasCadastro() {
  const p = window._pendenciasCadastro(window._user);
  window._oabPendente        = p.oab;
  window._telefonePendente   = p.telefone;
  window._cadastroIncompleto = p.oab || p.telefone;
  _renderAvisoCadastro();
}

function _oQueFaltaCadastro() {
  return [window._oabPendente && 'sua OAB', window._telefonePendente && 'um telefone'].filter(Boolean).join(' e ');
}

// Porta única de busca/cadastro de processo (openModal e funções de importar).
function _exigirCadastroCompleto() {
  if (!window._cadastroIncompleto) return true;
  _abrirCompletarCadastro(true);
  return false;
}

function _renderAvisoCadastro() {
  document.querySelectorAll('.aviso-cadastro').forEach(el => {
    el.hidden = !window._cadastroIncompleto;
    el.innerHTML = window._cadastroIncompleto
      ? `<i class="ti ti-id-badge-2"></i>
         <div><b>Falta completar seu cadastro.</b> Para buscar e acompanhar seus processos, informe ${_oQueFaltaCadastro()}. Agenda, tarefas, clientes e honorários já estão liberados.</div>
         <button class="aviso-cadastro-btn" onclick="_abrirCompletarCadastro(false)">Completar agora</button>`
      : '';
  });
}

// porBusca: veio de um botão de buscar/cadastrar processo (o texto explica a trava).
function _abrirCompletarCadastro(porBusca) {
  const tela = document.getElementById('tela-oab');
  if (!tela || !window._cadastroIncompleto) return;
  const sel = document.getElementById('tela-oab-uf');
  if (sel && sel.options.length <= 1) sel.insertAdjacentHTML('beforeend', _UFS.map(u => `<option>${u}</option>`).join(''));
  document.getElementById('tela-oab-campos-oab').hidden = !window._oabPendente;
  const tel = document.getElementById('tela-oab-tel');
  tel.hidden = !window._telefonePendente;
  // Quem se cadastrou por e-mail já respondeu no formulário; Google/LinkedIn só aqui.
  const como = document.getElementById('tela-oab-como');
  if (como) como.hidden = !!window._user?.user_metadata?.como_conheceu;
  document.getElementById('tela-oab-erro').textContent = '';

  const texto = document.getElementById('tela-oab-texto');
  const metaOab = (window._user?.user_metadata?.oab || '').trim();
  if (window._oabPendente && metaOab) {
    // OAB antiga gravada só com o número ("59360"): falta só o estado.
    texto.innerHTML = `Sua OAB <b>"${_esc(metaOab)}"</b> está sem o estado — sem ele não encontramos suas intimações no Diário Eletrônico.`;
    const num = document.getElementById('tela-oab-num');
    if (num && !num.value && /^\d+$/.test(metaOab)) num.value = metaOab;
  } else {
    texto.textContent = `Para buscar e acompanhar seus processos, falta ${_oQueFaltaCadastro()}.`
      + (window._oabPendente ? ' Com a OAB encontramos suas intimações e processos no Diário Eletrônico, todos os dias.' : '')
      + (porBusca ? '' : ' Agenda, tarefas, clientes e honorários já estão liberados.');
  }
  tela.hidden = false;
  document.body.classList.add('oab-pendente');
  _gaTelaOAB(porBusca ? 'oab_tela_vista_busca' : 'oab_tela_vista');
  setTimeout(() => (window._oabPendente ? sel : tel)?.focus(), 50);
}

function _fecharCompletarCadastro() {
  const tela = document.getElementById('tela-oab');
  if (tela) tela.hidden = true;
  document.body.classList.remove('oab-pendente');
  if (window._cadastroIncompleto) _gaTelaOAB('oab_tela_depois');
}

// Na chegada: abre sozinha 1 vez por conta (no 1º acesso); depois fica só a
// faixa. ?completar=1 (botão dos e-mails de boas-vindas e lembrete) abre sempre.
function _mostrarCompletarCadastroNaChegada() {
  _renderAvisoCadastro();
  const pediu = _paramsEntrada.get('completar') === '1';
  _paramsEntrada.delete('completar');
  if (!window._cadastroIncompleto) return;
  const chave = `completar_cadastro_visto_${window._user.id}`;
  let visto = false;
  try { visto = !!localStorage.getItem(chave); localStorage.setItem(chave, '1'); } catch (_) {}
  if (pediu || !visto) _abrirCompletarCadastro(false);
}

// Boas-vindas no 1º acesso de conta nova SEM OAB (Google/LinkedIn) — até
// 23/11/2026 o e-mail só saía junto com a busca pela OAB, e quem entrava pelo
// Google nunca recebia (o Matheus acompanha os cadastros pela Resend). Com OAB,
// quem dispara é _tentarOnboardingOAB (uma chamada só, sem e-mail em dobro).
// O servidor é idempotente; a trava local só evita a chamada em todo F5.
function _dispararBoasVindas() {
  const u = window._user;
  if (!u || window._isColaborador || window._oabsValidas(u.user_metadata?.oab).length) return;
  if (u.user_metadata?.boas_vindas_enviada || u.user_metadata?.onboarding_email_enviado) return;
  if (Date.now() - Date.parse(u.created_at) > 7 * 86400000) return;
  const chave = `boas_vindas_${u.id}`;
  try { if (localStorage.getItem(chave)) return; localStorage.setItem(chave, '1'); } catch (_) {}
  _dispararEmailOnboarding();
}

// Mede o funil da tela no GA (vista → salva | sair). Até 23/11/2026 não havia
// evento nenhum: quem entrava pelo Google e parava aqui (caso do Claudson, vindo
// do ChatGPT) só aparecia como "sem OAB" no admin, sem dar pra saber quantos.
function _gaTelaOAB(evento) {
  try { if (typeof gtag === 'function') gtag('event', evento, { provedor: (window._user?.app_metadata?.provider || '') }); } catch (_) {}
}

async function _salvarTelaOAB() {
  const err = document.getElementById('tela-oab-erro');
  const btn = document.getElementById('tela-oab-btn');
  err.textContent = '';
  const pedeOab = !document.getElementById('tela-oab-campos-oab').hidden;
  const telEl   = document.getElementById('tela-oab-tel');
  const pedeTel = !telEl.hidden;
  const uf  = document.getElementById('tela-oab-uf').value;
  const num = document.getElementById('tela-oab-num').value.replace(/\D/g, '').replace(/^0+/, '');
  const tel = telEl.value.replace(/\D/g, '');
  if (pedeOab && !uf)            { err.textContent = 'Selecione o estado da sua OAB.'; return; }
  if (pedeOab && num.length < 3) { err.textContent = 'Digite o número da OAB (só os números).'; return; }
  if (pedeTel && tel.length < 10) { err.textContent = 'Digite um telefone válido com DDD.'; return; }
  const comoEl = document.getElementById('tela-oab-como');
  const como   = comoEl && !comoEl.hidden ? comoEl.value : '';
  if (comoEl && !comoEl.hidden && !como) { err.textContent = 'Conta pra gente como conheceu o Meu Processo.'; return; }

  btn.disabled = true; btn.textContent = 'Salvando…';
  try {
    if (pedeOab) {
      // Mesma trava anti-abuso do cadastro por e-mail (mesma OAB criando várias
      // contas pra ganhar vários testes).
      const r = await fetch('/api/verificar-oab?oab=' + encodeURIComponent(uf + num));
      const { existe } = await r.json().catch(() => ({}));
      const situacao = existe ? await _situacaoOab(uf, num) : 'livre';
      if (situacao !== 'livre') {
        _gaTelaOAB('oab_tela_duplicada');
        _mostrarOabEmUso(err, uf, num, situacao);
        return;
      }
    }
    const dados = {};
    if (pedeOab) dados.oab = `${uf} ${num}`;
    if (pedeTel) dados.telefone = tel;
    if (como)    dados.como_conheceu = como;
    const { error } = await _supabase.auth.updateUser({ data: dados });
    if (error) {
      err.textContent = _erroOabDuplicada(error)
        ? 'Essa OAB já tem uma conta no Meu Processo. Se for sua, entre por ela — ou fale com o suporte.'
        : 'Não deu pra salvar: ' + error.message;
      return;
    }
    if (como && typeof gtag === 'function') gtag('set', 'user_properties', { acquisition_self_reported: como });
    _gaTelaOAB('oab_tela_salva');

    window._user.user_metadata = { ...window._user.user_metadata, ...dados };
    _atualizarPendenciasCadastro();
    _fecharCompletarCadastro();
    showToast(window._cadastroIncompleto ? 'Dados salvos.' : 'Cadastro completo! A busca de processos está liberada.', 'success');
    if (document.getElementById('page-configuracoes')?.classList.contains('active')) carregarConfiguracoes();
    _tentarOnboardingOAB();
    _scanHistoricoDjen();
  } catch {
    err.textContent = 'Não deu pra salvar agora. Confira sua internet e tente de novo.';
  } finally {
    btn.disabled = false; btn.textContent = 'Salvar e liberar a busca';
  }
}

async function _dispararEmailOnboarding() {
  try {
    const { data: { session } } = await _supabase.auth.getSession();
    if (!session) return;
    await fetch('/api/cron/sincronizar?tipo=onboarding', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${session.access_token}` },
    });
  } catch (_) {}
}

// Clique no botão do e-mail de "achamos X processos" (?abrir=busca-oab) —
// roda a mesma busca automática, mas sem as travas do onboarding silencioso
// (o clique já é uma ação explícita, não precisa checar "já visto"/0 processos).
function _tentarAbrirBuscaOABPorLink() {
  if (_paramsEntrada.get('abrir') !== 'busca-oab') return;
  _paramsEntrada.delete('abrir');
  const oabs = window._oabsValidas(window._user?.user_metadata?.oab);
  if (!oabs.length) return;
  _abrirBuscaOABAutomatica(oabs);
}

function mostrarErroBusca(msg) {
  const el = document.getElementById('busca-erro');
  el.textContent   = msg;
  el.style.display = 'block';
}

function limparResultadoBusca() {
  document.getElementById('busca-erro').style.display            = 'none';
  document.getElementById('busca-resultados-wrap').style.display = 'none';
  const loteProgress  = document.getElementById('lote-progress');
  const loteResultados = document.getElementById('lote-resultados');
  const loteImportar  = document.getElementById('lote-importar-wrap');
  const loteBar       = document.getElementById('lote-progress-bar');
  if (loteProgress)   loteProgress.style.display   = 'none';
  if (loteResultados) { loteResultados.style.display = 'none'; loteResultados.innerHTML = ''; }
  if (loteImportar)   loteImportar.style.display    = 'none';
  if (loteBar)        loteBar.style.width            = '0%';
  _loteResultados = [];
  window._buscaResultados = [];
}

function formatarNumero(num) {
  if (!num) return '';
  const s = String(num).replace(/\D/g, '');
  if (s.length !== 20) return num;
  return `${s.slice(0,7)}-${s.slice(7,9)}.${s.slice(9,13)}.${s.slice(13,14)}.${s.slice(14,16)}.${s.slice(16)}`;
}

// ── ARQUIVAR / RESTAURAR ──────────────────────────────────────────────────

let _arquivarId   = null;
let _arquivarNome = null;

function pedirArquivar(evt, id) {
  evt.stopPropagation();
  const proc = (window._processosDB || []).find(p => p.id === id);
  const nome = proc?.nome || '';
  _arquivarId   = id;
  _arquivarNome = nome;
  const el = document.getElementById('arquivar-nome-processo');
  if (el) el.innerHTML = `<i class="ti ti-folder" style="color:var(--gray-400)"></i> <strong>${_esc(nome)}</strong>`;
  openModal('modal-arquivar');
}

async function confirmarArquivar() {
  if (!_arquivarId) return;
  const btn = document.getElementById('btn-confirmar-arquivar');
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="ti ti-loader-2" style="animation:spin .8s linear infinite"></i> Arquivando…'; }

  const { error } = await _supabase
    .from('processos')
    .update({ status: 'Arquivado', notificacao_pendente: false, email_pendente: false })
    .eq('id', _arquivarId);

  closeModal('modal-arquivar');
  if (btn) { btn.disabled = false; btn.innerHTML = '<i class="ti ti-archive"></i> Arquivar mesmo assim'; }

  if (error) { showToast('Erro ao arquivar processo.'); return; }

  showToast(`"${_arquivarNome}" foi arquivado. Acesse Arquivados & Encerrados para restaurar.`);
  _arquivarId = null; _arquivarNome = null;
  carregarProcessos();
}

async function carregarArquivados() {
  const grid  = document.getElementById('lista-arquivados-db');
  const empty = document.getElementById('arquivados-empty');
  if (!grid) return;

  grid.querySelectorAll('.process-card[data-db]').forEach(el => el.remove());

  const { data, error } = await _supabase
    .from('processos')
    .select('*')
    .eq('status', 'Arquivado')
    .order('updated_at', { ascending: false });

  if (error || !data || !data.length) {
    if (empty) empty.style.display = 'block';
    return;
  }
  if (empty) empty.style.display = 'none';

  const statusCls = s => (s || 'Ativo').toLowerCase().replace(/\s/g, '-');
  const areaMap   = { 'Cível':'civil','Trabalhista':'trabalhista','Criminal':'criminal','Tributário':'tributario','Família':'familia','Previdenciário':'previdenciario' };

  data.forEach(p => {
    const temSync = _temDatajud(p.datajud_index);

    const card = document.createElement('div');
    card.className = 'process-card';
    card.setAttribute('data-db', p.id);
    card.style.opacity = '0.8';
    card.onclick = () => abrirProcesso(p.id);

    card.innerHTML = `
      <div class="pc-top">
        <span class="pc-num">${_esc(p.numero) || '—'}</span>
        <div style="display:flex;align-items:center;gap:5px">
          ${temSync ? `<span class="pc-sync-badge"><i class="ti ti-cloud-check"></i> CNJ DataJud</span>` : ''}
          <span class="pc-status" style="background:var(--gray-200);color:var(--gray-600)">Arquivado</span>
        </div>
      </div>
      <div class="pc-title">${_esc(_nomeProc(p))}</div>
      ${p.apelido ? `<div style="font-size:11px;color:var(--gray-400);margin-top:-2px;margin-bottom:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${_esc(p.nome)}</div>` : ''}
      <div class="pc-client">
        <i class="ti ti-user" style="font-size:12px"></i>
        ${_esc(p.cliente) || 'Cliente não informado'}
        ${p.classe ? `<span style="margin-left:6px;color:var(--gray-400)">· ${_esc(p.classe)}</span>` : ''}
      </div>
      <div class="pc-meta">
        <span class="badge badge-${areaMap[p.area] || 'civil'}">${_esc(p.area || 'Cível')}</span>
        <div style="display:flex;gap:4px;margin-left:auto">
          ${temSync ? `
            <button class="btn-atualizar-mini"
              onclick="verificarProcessoAgora(event,'${p.id}','${_jsArg(p.datajud_index)}','${_jsArg(p.numero)}')">
              <i class="ti ti-refresh"></i> Atualizar
            </button>` : ''}
          <button class="btn-atualizar-mini" style="border-color:var(--green);color:var(--green)"
            onclick="restaurarProcesso(event,'${p.id}','${_jsArg(p.nome)}')">
            <i class="ti ti-rotate-clockwise"></i> Restaurar
          </button>
        </div>
      </div>
      <div class="pc-prazo" style="color:var(--gray-400)">
        ${temSync
          ? `<i class="ti ti-pause-circle" style="font-size:13px"></i> Sincronização automática pausada`
          : `<i class="ti ti-pencil" style="font-size:13px"></i> Processo manual · clique para editar`
        }
      </div>`;

    grid.appendChild(card);
  });
}

// ── COLABORADORES ─────────────────────────────────────────────────────────

function _avatarCor(str) {
  const paleta = ['#053958','#1565c0','#1a7a4a','#9c2b6a','#c0390f','#b07a00','#374151','#0d7377','#7c3aed'];
  let h = 0;
  for (let i = 0; i < (str || '').length; i++) h = ((h << 5) - h + (str || '').charCodeAt(i)) | 0;
  return paleta[Math.abs(h) % paleta.length];
}

function _avatarIniciais(nome, email) {
  if (nome) {
    const p = nome.trim().split(/\s+/).filter(Boolean);
    if (p.length >= 2) return (p[0][0] + p[p.length - 1][0]).toUpperCase();
    if (p.length === 1 && p[0].length >= 2) return p[0].slice(0, 2).toUpperCase();
    if (p.length === 1) return p[0][0].toUpperCase();
  }
  if (email) {
    const pref = email.split('@')[0];
    return pref.length >= 2 ? pref.slice(0, 2).toUpperCase() : pref[0].toUpperCase();
  }
  return '??';
}

function _membroCardHTML(iniciais, cor, nomeDisplay, emailDisplay, cargoLabel, escopoLabel, dataLabel, btnRemover) {
  return `
  <div style="display:flex;align-items:center;gap:14px;padding:14px 20px;border-bottom:1px solid var(--gray-100)">
    <div style="width:40px;height:40px;border-radius:50%;background:${cor};display:flex;align-items:center;justify-content:center;color:#fff;font-size:13px;font-weight:700;flex-shrink:0;letter-spacing:.5px;user-select:none">
      ${iniciais}
    </div>
    <div style="flex:1;min-width:0">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:1px">
        <div style="font-size:14px;font-weight:600;color:var(--gray-900);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:200px">${nomeDisplay}</div>
        <span style="font-size:11px;background:var(--gray-100);color:var(--gray-500);padding:1px 7px;border-radius:10px;white-space:nowrap">${cargoLabel}</span>
      </div>
      ${emailDisplay ? `<div style="font-size:12px;color:var(--gray-400);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${emailDisplay}</div>` : ''}
      <div style="font-size:11px;color:var(--gray-300);margin-top:1px">${escopoLabel}${dataLabel ? ' · ' + dataLabel : ''}</div>
    </div>
    ${btnRemover}
  </div>`;
}

async function carregarColaboradores() {
  const lista    = document.getElementById('colab-lista');
  const convites = document.getElementById('colab-convites');
  const cardConv = document.getElementById('card-convites-pendentes');
  const btnConv  = document.getElementById('btn-convidar-colab');
  const aviso    = document.getElementById('colab-aviso-readonly');

  // Colaboradores não gerenciam a equipe
  if (window._isColaborador) {
    if (btnConv) btnConv.style.display = 'none';
    if (aviso)  { aviso.style.display = 'flex'; }
  }

  // Carrega membros ativos do escritório
  const { data: membros, error } = await _supabase
    .from('colaboradores')
    .select('*')
    .eq('escritorio_id', window._escritorioId)
    .eq('status', 'ativo')
    .order('created_at', { ascending: true });

  if (!lista) return;

  const cnt = document.getElementById('colab-count');
  const total = membros?.length || 0;
  if (cnt) cnt.textContent = `(${total}/3)`;

  // Card do titular (sempre no topo)
  let titularHTML = '';
  if (!window._isColaborador) {
    const meta   = window._user?.user_metadata || {};
    const nomeT  = meta.full_name || meta.nome || window._user?.email?.split('@')[0] || 'Titular';
    const emailT = window._user?.email || '';
    const corT   = meta.avatar_color || '#053958';
    const iniT   = _avatarIniciais(nomeT, emailT);
    titularHTML  = _membroCardHTML(iniT, corT, nomeT, emailT, 'Titular', 'Escritório completo', '', '');
  }

  if (!membros || !membros.length) {
    lista.innerHTML = titularHTML + `<div style="padding:20px 20px 24px;text-align:center;color:var(--gray-400);font-size:13px">
      Nenhum colaborador ainda. Gere um link de convite para adicionar alguém.
    </div>`;
  } else {
    const membrosHTML = membros.map(m => {
      const proc = m.processo_id
        ? (window._processosDB || []).find(p => p.id === m.processo_id)
        : null;
      const escopoLabel = proc
        ? `Processo: ${(_nomeProc(proc) || proc.numero || '').slice(0, 38)}`
        : 'Escritório completo';
      const dataLabel = m.created_at ? `Desde ${new Date(m.created_at).toLocaleDateString('pt-BR')}` : '';
      const nomeM  = m.nome  || m.email?.split('@')[0] || m.cargo || 'Colaborador';
      const emailM = m.email || '';
      const iniM   = _avatarIniciais(nomeM, emailM);
      const corM   = _avatarCor(nomeM || emailM || m.id);
      const btnR   = !window._isColaborador
        ? `<button onclick="removerColaborador('${m.id}')" title="Remover colaborador"
            style="background:none;border:none;cursor:pointer;color:var(--gray-300);padding:6px;border-radius:6px;font-size:17px;transition:color .15s;flex-shrink:0"
            onmouseover="this.style.color='var(--red)'" onmouseout="this.style.color='var(--gray-300)'">
            <i class="ti ti-user-minus"></i>
          </button>`
        : '';
      return _membroCardHTML(iniM, corM, nomeM, emailM, m.cargo || 'Colaborador', escopoLabel, dataLabel, btnR);
    }).join('');
    lista.innerHTML = titularHTML + membrosHTML;
  }

  // Convites pendentes (só para titular)
  if (window._isColaborador) return;

  const { data: pendentes } = await _supabase
    .from('convites')
    .select('id, email, cargo, expires_at')
    .eq('escritorio_id', window._escritorioId)
    .eq('status', 'pendente')
    .order('created_at', { ascending: false });

  if (pendentes?.length) {
    if (cardConv) cardConv.style.display = 'block';
    convites.innerHTML = pendentes.map(c => `
      <div style="display:flex;align-items:center;gap:12px;padding:12px 20px;border-bottom:1px solid var(--gray-100)">
        <i class="ti ti-mail" style="color:var(--gold);font-size:20px;flex-shrink:0"></i>
        <div style="flex:1;min-width:0">
          <div style="font-size:14px;font-weight:600;color:var(--gray-900)">${c.email}</div>
          <div style="font-size:12px;color:var(--gray-400)">${c.cargo || ''} · Expira em ${new Date(c.expires_at).toLocaleDateString('pt-BR')}</div>
        </div>
        <button onclick="cancelarConvite('${c.id}')" title="Cancelar convite"
          style="background:none;border:none;cursor:pointer;color:var(--gray-400);padding:4px;font-size:16px"
          onmouseover="this.style.color='var(--red)'" onmouseout="this.style.color='var(--gray-400)'">
          <i class="ti ti-x"></i>
        </button>
      </div>`).join('');
  }
}

function abrirModalConvite(processoId) {
  if (window._isColaborador) return;
  document.getElementById('conv-link-wrap').style.display    = 'none';
  document.getElementById('conv-erro').style.display         = 'none';
  document.getElementById('conv-email').value                = '';
  document.getElementById('conv-cargo').value                = 'Advogado Associado';
  document.getElementById('conv-nivel').value                = 'total';
  document.getElementById('conv-escopo').value               = processoId ? 'processo' : 'escritorio';
  document.getElementById('conv-processo-wrap').style.display = processoId ? 'block' : 'none';

  // Preenche select de processos
  const sel = document.getElementById('conv-processo');
  sel.innerHTML = '<option value="">Selecione o processo...</option>';
  (window._processosDB || []).forEach(p => {
    const opt = document.createElement('option');
    opt.value       = p.id;
    opt.textContent = _labelProcesso(p).slice(0, 80);
    if (p.id === processoId) opt.selected = true;
    sel.appendChild(opt);
  });

  const btn = document.getElementById('btn-gerar-convite');
  if (btn) { btn.disabled = false; btn.innerHTML = '<i class="ti ti-send"></i> Gerar link'; }
  openModal('modal-convidar-colab');
}

function toggleConvProcesso() {
  const escopo = document.getElementById('conv-escopo').value;
  document.getElementById('conv-processo-wrap').style.display = escopo === 'processo' ? 'block' : 'none';
}

async function gerarConvite() {
  const email      = document.getElementById('conv-email').value.trim();
  const cargo      = document.getElementById('conv-cargo').value.trim() || 'Advogado Associado';
  const nivel      = document.getElementById('conv-nivel').value;
  const escopo     = document.getElementById('conv-escopo')?.value || 'escritorio';
  const processoId = escopo === 'processo' ? (document.getElementById('conv-processo')?.value || null) : null;
  const erroEl     = document.getElementById('conv-erro');
  const btn        = document.getElementById('btn-gerar-convite');

  erroEl.style.display = 'none';
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    erroEl.textContent = 'Digite um e-mail válido.';
    erroEl.style.display = 'block';
    return;
  }
  if (escopo === 'processo' && !processoId) {
    erroEl.textContent = 'Selecione um processo.';
    erroEl.style.display = 'block';
    return;
  }

  btn.disabled    = true;
  btn.innerHTML   = '<i class="ti ti-loader-2" style="animation:spin .8s linear infinite"></i> Gerando...';

  const { data: { session } } = await _supabase.auth.getSession();
  if (!session) { showToast('Sessão expirada.'); return; }

  try {
    const res  = await fetch('/api/colaboradores?acao=convidar', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
      body:    JSON.stringify({ email, cargo, nivel_acesso: nivel, processo_id: processoId }),
    });
    const data = await res.json();
    if (!res.ok) {
      erroEl.textContent   = data.erro || 'Erro ao gerar convite.';
      erroEl.style.display = 'block';
      btn.disabled    = false;
      btn.innerHTML   = '<i class="ti ti-send"></i> Gerar link';
      return;
    }
    document.getElementById('conv-link-input').value = data.link;
    document.getElementById('conv-link-wrap').style.display = 'block';
    btn.innerHTML = '<i class="ti ti-check"></i> Link gerado!';
  } catch {
    erroEl.textContent   = 'Falha na conexão. Tente novamente.';
    erroEl.style.display = 'block';
    btn.disabled    = false;
    btn.innerHTML   = '<i class="ti ti-send"></i> Gerar link';
  }
}

function copiarLinkConvite() {
  const input = document.getElementById('conv-link-input');
  if (!input?.value) return;
  navigator.clipboard.writeText(input.value).then(() => showToast('Link copiado!'));
}

async function removerColaborador(id) {
  if (!await _confirmar('O colaborador perderá o acesso ao escritório imediatamente.', 'Remover colaborador?', { textoOk: 'Remover', perigo: true, icone: '👤' })) return;
  const { error } = await _supabase
    .from('colaboradores')
    .update({ status: 'removido' })
    .eq('id', id)
    .eq('escritorio_id', window._escritorioId);
  if (error) { showToast('Erro ao remover colaborador.'); return; }
  showToast('Colaborador removido.');
  carregarColaboradores();
}

async function cancelarConvite(id) {
  if (!await _confirmar('O link de convite ficará inativo e o destinatário não conseguirá mais aceitar.', 'Cancelar convite?', { textoOk: 'Cancelar convite', perigo: true, icone: '✉️' })) return;
  const { error } = await _supabase
    .from('convites')
    .update({ status: 'expirado' })
    .eq('id', id)
    .eq('escritorio_id', window._escritorioId);
  if (error) { showToast('Erro ao cancelar convite.'); return; }
  showToast('Convite cancelado.');
  carregarColaboradores();
}

// ── PARCEIROS & COMPARTILHAMENTO ──────────────────────────────────────────

let _shareProcessoId   = null;  // id do processo que está sendo compartilhado
let _shareUsuarioFound = null;  // usuário encontrado pelo e-mail

async function carregarParceiros() {
  const uid = window._user?.id;
  if (!uid) return;

  const [sharedWithMeRes, mySharesRes, pendentesRes, myPendentesRes] = await Promise.all([
    _supabase.from('processo_compartilhamentos')
      .select('id,processo_id,owner_nome,nivel_acesso,created_at')
      .eq('shared_with_id', uid).eq('status', 'aceito').order('created_at', { ascending: false }),
    _supabase.from('processo_compartilhamentos')
      .select('id,processo_id,shared_with_nome,shared_with_email,nivel_acesso,created_at')
      .eq('owner_id', uid).eq('status', 'aceito').order('created_at', { ascending: false }),
    _supabase.rpc('buscar_convites_pendentes'),
    _supabase.from('processo_compartilhamentos')
      .select('id,processo_id,shared_with_nome,shared_with_email,nivel_acesso,created_at')
      .eq('owner_id', uid).eq('status', 'pendente').order('created_at', { ascending: false }),
  ]);

  // Pendentes recebidos — usa RPC para ter nome/número do processo
  const pendentes = pendentesRes.data || [];
  const cardPend  = document.getElementById('card-shares-pendentes');
  const listaPend = document.getElementById('lista-shares-pendentes');
  const badgePend = document.getElementById('badge-shares-pendentes');

  if (cardPend) cardPend.style.display = pendentes.length ? 'block' : 'none';
  if (badgePend) badgePend.textContent = pendentes.length;

  const fmtDia = iso => iso ? new Date(iso).toLocaleDateString('pt-BR', { day:'2-digit', month:'short', year:'numeric' }) : '';

  if (listaPend) {
    listaPend.innerHTML = pendentes.length ? pendentes.map(s => {
      const iniciais = (s.owner_nome || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
      return `
        <div style="padding:16px 20px;border-bottom:1px solid var(--gray-100);display:flex;gap:14px;align-items:flex-start">
          <div class="pc-avatar-dot nivel-${s.nivel_acesso}" style="width:40px;height:40px;font-size:14px;flex-shrink:0;margin-top:2px">${iniciais}</div>
          <div style="flex:1;min-width:0">
            <div style="font-size:13px;font-weight:700;color:var(--gray-800);margin-bottom:2px">${_esc(s.processo_nome)}</div>
            ${s.processo_numero ? `<div style="font-size:11px;color:var(--gray-400);margin-bottom:6px;font-family:monospace">${_esc(s.processo_numero)}</div>` : ''}
            <div style="display:flex;flex-wrap:wrap;gap:8px;font-size:12px;color:var(--gray-500);margin-bottom:8px">
              ${s.cliente_nome ? `<span><i class="ti ti-user" style="font-size:11px"></i> ${_esc(s.cliente_nome)}</span>` : ''}
              <span><i class="ti ti-send" style="font-size:11px"></i> ${_esc(s.owner_nome)}</span>
              <span><i class="ti ti-calendar" style="font-size:11px"></i> ${fmtDia(s.created_at)}</span>
              <span class="share-nivel-badge ${s.nivel_acesso}">${_nivelLabel(s.nivel_acesso)}</span>
            </div>
            <div style="display:flex;gap:8px">
              <button class="btn-secondary" style="font-size:12px;padding:5px 14px;color:var(--red);border-color:var(--red)" onclick="recusarCompartilhamento('${s.id}')">Recusar</button>
              <button class="btn-primary" style="font-size:12px;padding:5px 14px" onclick="aceitarCompartilhamento('${s.id}')">Aceitar convite</button>
            </div>
          </div>
        </div>`;
    }).join('') : '';
  }

  // Compartilhados comigo (aceitos)
  const comigo     = sharedWithMeRes.data || [];
  const listaComigo = document.getElementById('lista-shares-comigo');
  if (listaComigo) {
    listaComigo.innerHTML = comigo.length ? comigo.map(s => {
      const proc = (window._processosDB || []).find(p => p.id === s.processo_id);
      const nomeProcesso = proc ? _nomeProc(proc) : `Processo ${s.processo_id.slice(0, 8)}…`;
      return `
        <div class="share-item">
          <div class="pc-avatar-dot nivel-${s.nivel_acesso}" style="width:36px;height:36px;font-size:13px;flex-shrink:0">
            ${s.owner_nome.split(' ').map(w=>w[0]).join('').slice(0,2).toUpperCase()}
          </div>
          <div class="share-item-info">
            <div class="share-item-titulo" style="cursor:pointer" onclick="abrirProcesso('${s.processo_id}')">${_esc(nomeProcesso)}</div>
            <div class="share-item-meta">Compartilhado por <b>${_esc(s.owner_nome)}</b> · <span class="share-nivel-badge ${s.nivel_acesso}">${_nivelLabel(s.nivel_acesso)}</span></div>
          </div>
          <button class="btn-secondary" style="font-size:12px;padding:6px 12px;color:var(--red);border-color:var(--red)" onclick="sairCompartilhamento('${s.id}')">Sair</button>
        </div>`;
    }).join('') : '<div style="padding:24px;text-align:center;color:var(--gray-400);font-size:13px">Nenhum processo compartilhado com você ainda.</div>';
  }

  // Processos que compartilhei (aceitos + pendentes enviados)
  const meus         = mySharesRes.data    || [];
  const meusPend     = myPendentesRes.data || [];
  const listaMeus    = document.getElementById('lista-shares-meus');
  if (listaMeus) {
    const totalMeus = meus.length + meusPend.length;
    if (!totalMeus) {
      listaMeus.innerHTML = '<div style="padding:24px;text-align:center;color:var(--gray-400);font-size:13px">Você ainda não compartilhou nenhum processo.</div>';
    } else {
      const renderItem = (s, pendente) => {
        const proc        = (window._processosDB || []).find(p => p.id === s.processo_id);
        const nomeProcesso = proc ? _nomeProc(proc) : `Processo ${s.processo_id.slice(0, 8)}…`;
        const iniciais    = s.shared_with_nome.split(' ').map(w=>w[0]).join('').slice(0,2).toUpperCase();
        const clickProc   = proc ? `style="cursor:pointer;color:var(--navy)" onclick="showPage('processos');abrirProcesso('${proc.id}')"` : '';
        return `
          <div class="share-item" style="${pendente ? 'opacity:.75' : ''}">
            <div class="pc-avatar-dot nivel-${s.nivel_acesso}" style="width:36px;height:36px;font-size:13px;flex-shrink:0">${iniciais}</div>
            <div class="share-item-info">
              <div class="share-item-titulo" ${clickProc}>${_esc(nomeProcesso)}</div>
              <div class="share-item-meta">
                <b>${_esc(s.shared_with_nome)}</b> · ${_esc(s.shared_with_email)} ·
                ${pendente
                  ? '<span style="color:#d97706;font-weight:600">Aguardando aceitação</span>'
                  : `<span class="share-nivel-badge ${s.nivel_acesso}">${_nivelLabel(s.nivel_acesso)}</span>`}
              </div>
            </div>
            ${pendente ? '' : `
            <select class="form-input" style="width:auto;font-size:12px;padding:5px 8px" onchange="alterarNivelShare('${s.id}',this.value)">
              <option value="leitura"    ${s.nivel_acesso==='leitura'    ?'selected':''}>Leitura</option>
              <option value="comentario" ${s.nivel_acesso==='comentario' ?'selected':''}>Comentários</option>
              <option value="total"      ${s.nivel_acesso==='total'      ?'selected':''}>Total</option>
            </select>`}
            <button class="btn-secondary" style="font-size:12px;padding:6px 12px;color:var(--red);border-color:var(--red)" onclick="revogarCompartilhamento('${s.id}')">
              ${pendente ? 'Cancelar' : 'Revogar'}
            </button>
          </div>`;
      };
      listaMeus.innerHTML =
        meusPend.map(s => renderItem(s, true)).join('') +
        meus.map(s => renderItem(s, false)).join('');
    }
  }
}

// ── Responsáveis no detalhe do processo ──

async function _renderizarResponsaveis(processoId) {
  const lista = document.getElementById('responsaveis-lista');
  if (!lista || !processoId) return;

  const { data } = await _supabase
    .from('processo_compartilhamentos')
    .select('id,shared_with_nome,shared_with_email,nivel_acesso,status,owner_id,created_at,updated_at')
    .eq('processo_id', processoId)
    .order('created_at', { ascending: true });

  const shares = data || [];
  if (!shares.length) {
    lista.innerHTML = `<div style="padding:16px;text-align:center;color:var(--gray-400);font-size:12px">Nenhum parceiro vinculado.</div>`;
    return;
  }

  const fmtData = iso => iso ? new Date(iso).toLocaleDateString('pt-BR', { day:'2-digit', month:'short' }) : '';

  lista.innerHTML = shares.map(s => {
    const iniciais = (s.shared_with_nome || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
    const isOwner  = s.owner_id === window._user?.id;
    const ativo    = s.status === 'aceito';
    const labels   = { pendente: 'Aguardando aceite', aceito: _nivelLabel(s.nivel_acesso), recusado: 'Recusou o convite', saiu: `Saiu em ${fmtData(s.updated_at)}` };
    const labelColor = { pendente: '#d97706', aceito: 'var(--gray-400)', recusado: 'var(--red)', saiu: 'var(--gray-400)' };
    const opacity    = !ativo ? 'opacity:.55;' : '';
    return `
      <div style="display:flex;align-items:center;gap:10px;padding:8px 16px;${opacity}">
        <div class="pc-avatar-dot nivel-${ativo ? s.nivel_acesso : 'inativo'}" style="width:30px;height:30px;font-size:11px;flex-shrink:0">${iniciais}</div>
        <div style="flex:1;min-width:0">
          <div style="font-size:13px;font-weight:600;color:var(--gray-700);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${_esc(s.shared_with_nome)}</div>
          <div style="font-size:11px;color:${labelColor[s.status]}">${labels[s.status] || s.status}</div>
        </div>
        ${isOwner && ativo ? `<button onclick="revogarCompartilhamento('${s.id}')" title="Revogar acesso"
          style="background:none;border:none;color:var(--gray-300);cursor:pointer;padding:4px;line-height:1;font-size:14px">
          <i class="ti ti-x"></i></button>` : ''}
        ${isOwner && s.status === 'saiu' ? `<button onclick="convidarNovamente('${s.id}')" title="Re-convidar"
          style="background:none;border:none;color:var(--navy);cursor:pointer;padding:4px;line-height:1;font-size:12px">
          <i class="ti ti-refresh"></i></button>` : ''}
      </div>`;
  }).join('');
}

function abrirModalCompartilharDetalhe() {
  if (!_processoAtual) return;
  abrirModalCompartilhar({ stopPropagation: () => {} }, _processoAtual.id);
}

// ── Modal de compartilhar processo ──

function _resetModalShare() {
  const emailEl = document.getElementById('share-email');
  const erro    = document.getElementById('share-erro');
  if (emailEl) emailEl.value        = '';
  if (erro)    erro.style.display   = 'none';
}

function abrirModalCompartilhar(event, processoId) {
  event.stopPropagation();
  _shareProcessoId = processoId;
  _resetModalShare();

  const proc       = (window._processosDB || []).find(p => p.id === processoId);
  const nome       = proc ? _nomeProc(proc) : '';
  const info       = document.getElementById('share-processo-info');
  const selectWrap = document.getElementById('share-processo-select-wrap');
  if (info)        { info.style.display = 'block'; info.innerHTML = `<i class="ti ti-briefcase" style="margin-right:6px;color:var(--navy)"></i><b>${_esc(nome)}</b>`; }
  if (selectWrap)  selectWrap.style.display = 'none';

  openModal('modal-compartilhar');
  setTimeout(() => document.getElementById('share-email')?.focus(), 150);
}

function abrirModalCompartilharSemProcesso() {
  _shareProcessoId = null;
  _resetModalShare();

  const info       = document.getElementById('share-processo-info');
  const selectWrap = document.getElementById('share-processo-select-wrap');
  const sel        = document.getElementById('share-processo-select');
  if (info)       info.style.display       = 'none';
  if (selectWrap) selectWrap.style.display = 'block';
  if (sel) {
    const lista = (window._processosDB || []).filter(p => !p.arquivado)
      .sort((a, b) => (a.apelido || a.nome).localeCompare(b.apelido || b.nome));
    sel.innerHTML = '<option value="">— Selecione um processo —</option>' +
      lista.map(p => `<option value="${p.id}">${_esc(_labelProcesso(p))}</option>`).join('');
    sel.onchange = () => { _shareProcessoId = sel.value || null; };
  }

  openModal('modal-compartilhar');
  setTimeout(() => document.getElementById('share-email')?.focus(), 150);
}

async function convidarParceiro() {
  if (!_shareProcessoId) {
    _shareProcessoId = document.getElementById('share-processo-select')?.value || null;
  }
  const email = document.getElementById('share-email')?.value.trim();
  const erro  = document.getElementById('share-erro');
  const btn   = document.getElementById('btn-confirmar-share');

  if (erro) { erro.style.display = 'none'; erro.textContent = ''; }

  if (!_shareProcessoId) {
    if (erro) { erro.textContent = 'Selecione um processo.'; erro.style.display = 'block'; }
    return;
  }
  if (!email || !email.includes('@')) {
    if (erro) { erro.textContent = 'Digite um e-mail válido.'; erro.style.display = 'block'; }
    return;
  }

  if (btn) btn.disabled = true;

  const { data: usuario, error: rpcError } = await _supabase.rpc('buscar_usuario_por_email', { email_input: email });

  if (btn) btn.disabled = false;

  if (rpcError) {
    if (erro) { erro.textContent = 'Erro: ' + rpcError.message; erro.style.display = 'block'; }
    return;
  }
  if (!usuario) {
    if (erro) { erro.textContent = 'Nenhum advogado com este e-mail encontrado. Peça para criar conta no Meu Processo.'; erro.style.display = 'block'; }
    return;
  }

  const nivel   = document.getElementById('share-nivel')?.value || 'leitura';
  const ownNome = window._user?.user_metadata?.nome || window._user?.email || 'Advogado';

  const { error } = await _supabase.from('processo_compartilhamentos').upsert({
    processo_id:       _shareProcessoId,
    owner_id:          window._user.id,
    owner_nome:        ownNome,
    shared_with_id:    usuario.id,
    shared_with_email: usuario.email,
    shared_with_nome:  usuario.nome,
    nivel_acesso:      nivel,
    status:            'pendente',
    updated_at:        new Date().toISOString(),
  }, { onConflict: 'processo_id,shared_with_id' });

  if (error) {
    if (erro) { erro.textContent = 'Erro ao convidar: ' + error.message; erro.style.display = 'block'; }
    return;
  }

  closeModal('modal-compartilhar');
  showToast(`Convite enviado para ${usuario.nome}!`, 'success');
  _shareProcessoId = null;
  carregarProcessos();
  carregarParceiros();
  if (_processoAtual) _renderizarResponsaveis(_processoAtual.id);
}

async function aceitarCompartilhamento(shareId) {
  const { error } = await _supabase
    .from('processo_compartilhamentos')
    .update({ status: 'aceito' })
    .eq('id', shareId);
  if (error) { showToast('Erro ao aceitar compartilhamento.'); return; }
  showToast('Compartilhamento aceito!');
  carregarProcessos();
  carregarParceiros();
}

async function recusarCompartilhamento(shareId) {
  if (!await _confirmar('Você não terá acesso a este processo.', 'Recusar convite?', { textoOk: 'Recusar', perigo: true, icone: '🚫' })) return;
  const { error } = await _supabase
    .from('processo_compartilhamentos')
    .update({ status: 'recusado' })
    .eq('id', shareId);
  if (error) { showToast('Erro ao recusar.'); return; }
  showToast('Compartilhamento recusado.');
  carregarProcessos();
  carregarParceiros();
}

async function sairCompartilhamento(shareId) {
  if (!await _confirmar('Você perderá o acesso a este processo e seus dados vinculados.', 'Sair do compartilhamento?', { textoOk: 'Sair', perigo: true, icone: '👋' })) return;
  const { error } = await _supabase
    .from('processo_compartilhamentos')
    .update({ status: 'saiu', updated_at: new Date().toISOString() })
    .eq('id', shareId);
  if (error) { showToast('Erro ao sair do compartilhamento.'); return; }
  showToast('Você saiu do compartilhamento.');
  carregarProcessos();
  carregarParceiros();
}

async function revogarCompartilhamento(shareId) {
  if (!await _confirmar('O advogado perderá o acesso ao processo imediatamente.', 'Revogar acesso?', { textoOk: 'Revogar', perigo: true, icone: '🔒' })) return;
  const { error } = await _supabase
    .from('processo_compartilhamentos')
    .update({ status: 'saiu', updated_at: new Date().toISOString() })
    .eq('id', shareId);
  if (error) { showToast('Erro ao revogar acesso.'); return; }
  showToast('Acesso revogado.');
  carregarProcessos();
  carregarParceiros();
  if (_processoAtual) _renderizarResponsaveis(_processoAtual.id);
}

async function convidarNovamente(shareId) {
  const { error } = await _supabase
    .from('processo_compartilhamentos')
    .update({ status: 'pendente', updated_at: new Date().toISOString() })
    .eq('id', shareId);
  if (error) { showToast('Erro ao re-convidar.'); return; }
  showToast('Convite re-enviado!', 'success');
  if (_processoAtual) _renderizarResponsaveis(_processoAtual.id);
  carregarParceiros();
}

async function alterarNivelShare(shareId, novoNivel) {
  const { error } = await _supabase
    .from('processo_compartilhamentos')
    .update({ nivel_acesso: novoNivel })
    .eq('id', shareId);
  if (error) { showToast('Erro ao alterar nível.'); return; }
  showToast('Nível de acesso atualizado.');
  carregarProcessos();
}

function _nivelLabel(nivel) {
  if (nivel === 'total')      return 'Acesso total';
  if (nivel === 'comentario') return 'Comentários';
  return 'Leitura';
}

// ── CONFIGURAÇÕES / PERFIL ────────────────────────────────────────────────

const AVATAR_CORES = ['#053958','#1565c0','#1a7a4a','#9c2b6a','#c0390f','#b07a00','#374151'];
let _avatarCorAtual = '#053958';

function aplicarAvatarSidebar() {
  const avatar = document.getElementById('sidebar-user-avatar');
  if (!avatar || !window._user) return;
  const meta    = window._user.user_metadata || {};
  const nome    = meta.full_name || meta.nome || window._user.email?.split('@')[0] || '';
  const fotoUrl = meta.avatar_url;

  // Atualiza nome no sidebar sempre
  const nameEl = document.getElementById('sidebar-user-name');
  if (nameEl) nameEl.textContent = nome || window._user.email || '';

  if (fotoUrl) {
    avatar.innerHTML        = `<img src="${fotoUrl}" style="width:100%;height:100%;object-fit:cover;border-radius:50%">`;
    avatar.style.background = 'transparent';
    avatar.style.overflow   = 'hidden';
  } else {
    avatar.innerHTML = '';
    const cor      = meta.avatar_color || '#053958';
    const iniciais = nome.trim().split(' ').filter(Boolean).slice(0,2).map(p => p[0].toUpperCase()).join('')
                     || (window._user.email || '?')[0].toUpperCase();
    avatar.textContent      = iniciais;
    avatar.style.background = cor;
    avatar.style.overflow   = '';
  }
}

// ── OAB CHIPS ─────────────────────────────────────────────────────────────────

function _oabRenderChips() {
  const hiddenEl = document.getElementById('config-oab');
  const chipsEl  = document.getElementById('oab-chips');
  if (!chipsEl || !hiddenEl) return;
  const oabs = (hiddenEl.value || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!oabs.length) {
    chipsEl.innerHTML = '<span style="font-size:12px;color:var(--gray-400);font-style:italic;line-height:28px">Nenhuma OAB cadastrada</span>';
    return;
  }
  chipsEl.innerHTML = oabs.map((oab, i) => `
    <span style="display:inline-flex;align-items:center;gap:5px;background:#eff6ff;border:1.5px solid #bfdbfe;border-radius:7px;padding:5px 11px;font-size:13px;font-weight:700;font-family:monospace;color:#1e3a5f;letter-spacing:.04em">
      ${oab}
      <button type="button" onclick="_oabRemoverChip(${i})" title="Remover" style="background:none;border:none;cursor:pointer;padding:0 0 0 3px;font-size:15px;line-height:1;color:#93c5fd;transition:color .15s" onmouseover="this.style.color='#dc2626'" onmouseout="this.style.color='#93c5fd'">×</button>
    </span>
  `).join('');
}

function _oabAdicionarChip() {
  const uf  = (document.getElementById('oab-add-uf')?.value  || '').trim().toUpperCase();
  const num = (document.getElementById('oab-add-num')?.value || '').trim();
  if (!uf)  { showToast('Selecione a UF da OAB.', 'warning');    return; }
  if (!num) { showToast('Informe o número da OAB.', 'warning');   return; }
  const nova     = `${uf} ${num}`;
  const hiddenEl = document.getElementById('config-oab');
  const atual    = (hiddenEl.value || '').split(',').map(s => s.trim()).filter(Boolean);
  if (atual.some(o => o.toUpperCase() === nova)) { showToast('Esta OAB já está cadastrada.', 'warning'); return; }
  atual.push(nova);
  hiddenEl.value = atual.join(', ');
  _oabRenderChips();
  document.getElementById('oab-add-uf').value  = '';
  document.getElementById('oab-add-num').value = '';
  document.getElementById('oab-add-uf').focus();
  const alertaOAB = document.getElementById('config-oab-alerta');
  if (alertaOAB) alertaOAB.style.display = 'none';
}

function _oabRemoverChip(idx) {
  const hiddenEl = document.getElementById('config-oab');
  const atual    = (hiddenEl.value || '').split(',').map(s => s.trim()).filter(Boolean);
  atual.splice(idx, 1);
  hiddenEl.value = atual.join(', ');
  _oabRenderChips();
  const alertaOAB = document.getElementById('config-oab-alerta');
  if (alertaOAB) alertaOAB.style.display = atual.length ? 'none' : 'flex';
}

async function carregarAssinatura() {
  const wrap = document.getElementById('assinatura-conteudo');
  if (!wrap) return;

  wrap.innerHTML = `<div style="text-align:center;padding:30px;color:var(--gray-400)"><i class="ti ti-loader-2" style="animation:spin .8s linear infinite;font-size:20px"></i></div>`;

  // auth-guard.js já carregou uma vez em window._assinatura no boot — reusa
  // se tiver, senão busca de novo (ex: depois de admin editar).
  const { data: assinatura } = await _supabase
    .from('assinaturas')
    .select('plano, status, data_inicio, data_expiracao, valor_pago, forma_pagamento')
    .eq('escritorio_id', window._escritorioId)
    .maybeSingle();
  window._assinatura = assinatura;

  if (!assinatura) {
    wrap.innerHTML = `<div class="fin-empty">Nenhuma assinatura encontrada. Entre em contato pelo suporte.</div>`;
    return;
  }

  const planoLabel = { trial: 'Teste grátis', mensal: 'Mensal', semestral: 'Semestral', anual: 'Anual', legado: 'Plano legado' };
  const dias    = Math.ceil((new Date(assinatura.data_expiracao) - new Date()) / 86400000);
  const vencida = assinatura.status !== 'ativo' || dias < 0;
  const nivel   = vencida ? 'fatal' : dias <= 5 ? 'urgente' : dias <= 10 ? 'medio' : 'baixo';
  const diasTxt = assinatura.status === 'bloqueado' ? 'Acesso pausado'
    : assinatura.status === 'cancelado' ? 'Cancelada'
    : vencida ? 'Vencida' : dias === 0 ? 'Vence hoje' : `Vence em ${dias} dia${dias > 1 ? 's' : ''}`;
  const fmtData = iso => iso ? new Date(iso).toLocaleDateString('pt-BR') : '—';

  const notaColaborador = window._isColaborador
    ? `<div style="margin-top:16px;font-size:12px;color:var(--gray-400)"><i class="ti ti-info-circle"></i> Esta é a assinatura do escritório — só o titular pode alterá-la.</div>`
    : '';

  // Pedido de licença em aberto: o advogado precisa ver que já pediu, senão
  // pede de novo achando que não foi.
  const [{ data: pedido }, { count: nProcessos }] = await Promise.all([
    _supabase.from('solicitacoes_licenca')
      .select('plano, valor, status, criado_em')
      .eq('escritorio_id', window._escritorioId)
      .eq('status', 'pendente')
      .maybeSingle(),
    window._acessoRestrito
      ? _supabase.from('processos').select('id', { count: 'exact', head: true })
          .eq('user_id', window._escritorioId).neq('status', 'Arquivado')
      : Promise.resolve({ count: 0 }),
  ]);
  window._pedidoLicenca = pedido || null;

  // Acesso restrito: diz por que o resto do sistema está travado e lembra o
  // que está guardado esperando (antes isso ficava na tela /assinatura-vencida).
  const bloqueada = assinatura.status === 'bloqueado';
  const avisoRestrito = window._acessoRestrito ? `
    <div class="restrito-aviso">
      <i class="ti ti-lock"></i>
      <div><strong>${bloqueada ? 'Seu acesso está pausado.' : assinatura.status === 'cancelado' ? 'Sua assinatura foi cancelada.' : 'Sua licença venceu.'}</strong>
      ${nProcessos ? `Seus <strong>${nProcessos} processo${nProcessos > 1 ? 's' : ''}</strong>, prazos e documentos continuam guardados — ` : 'Seus dados continuam guardados — '}escolha um plano abaixo para voltar a usar o sistema.</div>
    </div>` : '';

  wrap.innerHTML = `
    ${avisoRestrito}
    <div style="display:flex;flex-direction:column;gap:20px;max-width:720px">

      <div style="background:#fff;border:1px solid var(--gray-200);border-radius:14px;padding:28px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:18px">
          <div style="font-size:18px;font-weight:700;color:var(--navy)">${planoLabel[assinatura.plano] || assinatura.plano}</div>
          <span class="tc-prazo-badge tc-prazo-${nivel}"><i class="ti ti-calendar-due"></i> ${diasTxt}</span>
        </div>
        <div style="font-size:13px;color:var(--gray-500);line-height:1.8">
          <div>Início: <strong style="color:var(--gray-700)">${fmtData(assinatura.data_inicio)}</strong></div>
          <div>Validade até: <strong style="color:var(--gray-700)">${fmtData(assinatura.data_expiracao)}</strong></div>
          ${assinatura.valor_pago ? `<div>Valor pago: <strong style="color:var(--gray-700)">R$ ${Number(assinatura.valor_pago).toFixed(2).replace('.', ',')}</strong></div>` : ''}
          ${assinatura.forma_pagamento ? `<div>Forma de pagamento: <strong style="color:var(--gray-700)">${assinatura.forma_pagamento === 'pix' ? 'Pix' : 'Cartão'}</strong></div>` : ''}
        </div>
        ${notaColaborador}
      </div>

      ${window._isColaborador ? '' : (pedido ? _blocoPedidoEnviado(pedido) : _blocoEscolherPlano(assinatura, vencida))}
    </div>`;
}

const PLANOS_LICENCA = [
  { id: 'mensal',    nome: 'Mensal',    valor: 34.9, preco: 'R$ 34,90', periodo: '1 mês',    porMes: 'R$ 34,90/mês', economia: null },
  { id: 'semestral', nome: 'Semestral', valor: 180,  preco: 'R$ 180',   periodo: '6 meses',  porMes: 'R$ 30/mês',    de: 'R$ 209,40', economia: 'Economize R$ 29' },
  { id: 'anual',     nome: 'Anual',     valor: 300,  preco: 'R$ 300',   periodo: '12 meses', porMes: 'R$ 25/mês',    de: 'R$ 418,80', economia: 'Mais de 3 meses grátis' },
];

function _blocoPedidoEnviado(p) {
  const plano = PLANOS_LICENCA.find(x => x.id === p.plano);
  const quando = new Date(p.criado_em).toLocaleDateString('pt-BR');
  return `
    <div style="background:#f0fdf4;border:1.5px solid #86efac;border-radius:14px;padding:24px 26px">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">
        <i class="ti ti-circle-check" style="color:#16a34a;font-size:22px"></i>
        <div style="font-size:16px;font-weight:700;color:#166534">Pedido enviado</div>
      </div>
      <div style="font-size:13.5px;color:#15803d;line-height:1.75">
        Você pediu o plano <strong>${plano?.nome || p.plano}</strong>
        (R$ ${Number(p.valor).toFixed(2).replace('.', ',')}) em ${quando}.<br>
        Vamos entrar em contato pelo seu e-mail ou telefone com os dados para pagamento.
        Assim que confirmarmos, sua licença é liberada aqui mesmo.
      </div>
      <div style="margin-top:16px;font-size:12.5px;color:#166534">
        Qualquer dúvida: <a href="mailto:contato@meuprocesso.app.br" style="color:#15803d;font-weight:600">contato@meuprocesso.app.br</a>
      </div>
    </div>`;
}

function _blocoEscolherPlano(assinatura, vencida) {
  const titulo = assinatura.status === 'bloqueado'
    ? 'Escolha um plano para reativar seu acesso'
    : vencida
    ? 'Sua licença venceu — escolha um plano para continuar'
    : assinatura.plano === 'trial'
      ? 'Gostou? Escolha seu plano'
      : 'Renovar ou trocar de plano';
  const sub = vencida
    ? 'Seus processos, prazos e documentos estão todos guardados — voltam exatamente como estavam.'
    : 'Você escolhe o plano aqui e a gente combina o pagamento por Pix. Nada é cobrado automaticamente.';

  const cards = PLANOS_LICENCA.map(p => `
    <div style="flex:1;min-width:170px;background:#fff;border:${p.id === 'anual' ? '2px solid var(--navy)' : '1.5px solid var(--gray-200)'};border-radius:12px;padding:20px 18px;text-align:center;position:relative">
      ${p.id === 'anual' ? `<div style="position:absolute;top:-11px;left:50%;transform:translateX(-50%);background:var(--navy);color:#fff;font-size:10px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;padding:4px 12px;border-radius:100px;white-space:nowrap">Melhor preço</div>` : ''}
      <div style="font-size:11.5px;font-weight:700;color:var(--gray-400);letter-spacing:.09em;text-transform:uppercase;margin-bottom:12px">${p.nome}</div>
      <div style="min-height:17px;margin-bottom:4px;font-size:11.5px;color:var(--gray-400)">${p.de ? `<s>${p.de}</s> no mensal` : ''}</div>
      <div style="font-size:30px;font-weight:800;color:var(--navy);line-height:1;letter-spacing:-.03em">${p.preco}</div>
      <div style="font-size:12px;color:var(--gray-400);margin-top:4px">por ${p.periodo}</div>
      <div style="font-size:12.5px;color:var(--navy);font-weight:600;margin-top:8px">${p.porMes}</div>
      <div style="min-height:24px;margin-top:8px">${p.economia ? `<span style="display:inline-block;background:#f0fdf4;color:#15803d;font-size:11.5px;font-weight:700;padding:4px 10px;border-radius:6px">${p.economia}</span>` : ''}</div>
      <button class="${p.id === 'anual' ? 'btn-primary' : 'btn-secondary'}" style="width:100%;margin-top:14px;justify-content:center" onclick="solicitarLicenca('${p.id}')">Quero este</button>
    </div>`).join('');

  return `
    <div style="background:#fff;border:1px solid var(--gray-200);border-radius:14px;padding:28px">
      <div style="font-size:16px;font-weight:700;color:var(--navy);margin-bottom:5px">${titulo}</div>
      <div style="font-size:13px;color:var(--gray-500);line-height:1.6;margin-bottom:24px">${sub}</div>
      <div style="display:flex;gap:14px;flex-wrap:wrap">${cards}</div>
      <div style="margin-top:20px;font-size:12px;color:var(--gray-400);line-height:1.6">
        <i class="ti ti-info-circle"></i> Todos os planos têm os mesmos recursos — muda só por quanto tempo você paga de uma vez.
        Sem fidelidade e sem cobrança automática.
      </div>
    </div>`;
}

async function solicitarLicenca(planoId) {
  const plano = PLANOS_LICENCA.find(p => p.id === planoId);
  if (!plano) return;

  const telefone = window._user?.user_metadata?.telefone || '';
  const ok = await _confirmar(
    `${plano.preco} por ${plano.periodo}. Vamos entrar em contato com os dados para pagamento por Pix — nada é cobrado agora.`,
    `Pedir o plano ${plano.nome}?`,
    { textoOk: 'Enviar pedido', icone: '📄' },
  );
  if (!ok) return;

  const { error } = await _supabase.from('solicitacoes_licenca').insert({
    escritorio_id: window._escritorioId,
    plano: plano.id,
    valor: plano.valor,
    telefone: telefone || null,
  });

  if (error) {
    // O índice único deixa só um pedido pendente por escritório.
    const jaTem = (error.message || '').includes('solicitacoes_licenca_um_pendente');
    showToast(jaTem
      ? 'Você já tem um pedido em andamento. Vamos te contatar em breve.'
      : 'Não conseguimos registrar o pedido: ' + error.message, 'warning');
    if (jaTem) carregarAssinatura();
    return;
  }

  // Aviso para o escritório não perder a venda. Se o e-mail falhar, o pedido
  // já está salvo e aparece no painel — então não desfaz nada.
  try {
    const { data: { session } } = await _supabase.auth.getSession();
    await fetch('/api/email-transacional', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token || ''}` },
      body: JSON.stringify({ tipo: 'licenca-solicitada', plano: plano.id }),
    });
  } catch (_) {}

  showToast('Pedido enviado! Vamos entrar em contato.', 'success');
  carregarAssinatura();
}

function carregarConfiguracoes() {
  const meta  = window._user?.user_metadata || {};
  const nome  = meta.full_name || meta.nome || '';
  const email = window._user?.email || '';
  const cor   = meta.avatar_color || '#053958';

  _avatarCorAtual = cor;

  const nomeEl  = document.getElementById('config-nome');
  const emailEl = document.getElementById('config-email');
  if (nomeEl)  nomeEl.value  = nome;
  if (emailEl) emailEl.value = email;
  const emailsEl = document.getElementById('config-emails');
  if (emailsEl) emailsEl.checked = !meta.emails_desativados;

  atualizarAvatarPreview(nome, cor);

  const escEl = document.getElementById('config-escritorio');
  const oabEl = document.getElementById('config-oab');
  const telEl = document.getElementById('config-telefone');
  if (escEl) escEl.value = meta.escritorio || '';
  if (oabEl) oabEl.value = meta.oab        || '';
  if (telEl) telEl.value = meta.telefone   || '';

  _oabRenderChips();
  _carregarAutorizacoesOab();

  // Boas-vindas: só enquanto o trial está travado na OAB. Depois de liberado
  // some, para não virar enfeite permanente na tela de configurações.
  const boas = document.getElementById('config-trial-boasvindas');
  if (boas) {
    const a = window._assinatura;
    const emTrial = a?.plano === 'trial' && a?.status === 'ativo';
    boas.style.display = (window._cadastroIncompleto && emTrial) ? 'block' : 'none';
    if (window._cadastroIncompleto && emTrial) {
      const dias = Math.max(Math.ceil((new Date(a.data_expiracao) - new Date()) / 86400000), 0);
      const el = document.getElementById('trial-dias');
      if (el) el.textContent = dias;
    }
  }

  // O alerta fica mais forte quando a OAB está bloqueando o sistema — e vale
  // também para OAB cadastrada sem UF ("59360"), que o DJEN não consegue usar.
  const alertaOAB = document.getElementById('config-oab-alerta');
  if (alertaOAB) {
    const valida = (window._oabsValidas?.(meta.oab) || []).length > 0;
    alertaOAB.style.display = valida ? 'none' : 'flex';
    if (!valida) {
      const temAlgo = (meta.oab || '').trim();
      alertaOAB.querySelector('div > div:first-child').textContent =
        temAlgo ? 'OAB cadastrada sem o estado' : 'Cadastre sua OAB para começar';
      alertaOAB.querySelector('div > div:last-child').textContent = temAlgo
        ? `"${temAlgo}" não tem o estado, e sem ele o DJEN não consegue localizar suas publicações. Selecione a UF e informe o número de novo abaixo.`
        : 'É por ela que encontramos suas intimações no Diário Eletrônico. Selecione o estado, informe o número e clique em Adicionar.';
    }
  }

  const picker = document.getElementById('config-color-picker');
  if (picker) {
    picker.innerHTML = AVATAR_CORES.map(c => `
      <div onclick="selecionarCorAvatar('${c}')" data-cor="${c}" style="
        width:28px;height:28px;border-radius:50%;background:${c};cursor:pointer;
        border:3px solid ${c === cor ? '#fff' : 'transparent'};
        box-shadow:${c === cor ? '0 0 0 2px ' + c : 'none'};
        transition:all .15s;flex-shrink:0"></div>`
    ).join('');
  }

  atualizarFotoLabel();

  const s1 = document.getElementById('config-senha-nova');
  const s2 = document.getElementById('config-senha-confirma');
  const se = document.getElementById('config-senha-erro');
  if (s1) s1.value = '';
  if (s2) s2.value = '';
  if (se) se.style.display = 'none';
}

function selecionarCorAvatar(cor) {
  _avatarCorAtual = cor;
  document.querySelectorAll('#config-color-picker [data-cor]').forEach(el => {
    const c = el.dataset.cor;
    el.style.border     = `3px solid ${c === cor ? '#fff' : 'transparent'}`;
    el.style.boxShadow  = c === cor ? `0 0 0 2px ${c}` : 'none';
  });
  const nome = document.getElementById('config-nome')?.value || '';
  atualizarAvatarPreview(nome, cor);
}

function atualizarAvatarPreview(nome, cor) {
  const el = document.getElementById('config-avatar');
  if (!el) return;
  const fotoUrl = window._user?.user_metadata?.avatar_url;
  if (fotoUrl) {
    el.innerHTML        = `<img src="${fotoUrl}" style="width:100%;height:100%;object-fit:cover;border-radius:50%">`;
    el.style.background = 'transparent';
  } else {
    el.innerHTML = '';
    const iniciais = nome.trim().split(' ').filter(Boolean).slice(0,2).map(p => p[0].toUpperCase()).join('')
                     || (window._user?.email || '?')[0].toUpperCase();
    el.textContent      = iniciais;
    el.style.background = cor;
  }
}

async function uploadFotoPerfil(input) {
  const file = input.files?.[0];
  input.value = '';   // escolher a mesma foto de novo dispara o onchange
  if (!file) return;

  // O que sobe é o recorte (até 512×512 em JPEG), então a original pode ser maior que os 3 MB de antes.
  if (file.size > 15 * 1024 * 1024) {
    showToast('Foto muito grande. Máximo 15 MB.');
    return;
  }

  const recorte = await _recortarFoto(file);
  if (!recorte) return;

  showToast('Enviando foto...');

  const base64 = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload  = () => resolve(reader.result.split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(recorte);
  });

  const { data: { session } } = await _supabase.auth.getSession();
  if (!session) { showToast('Sessão expirada. Faça login novamente.'); return; }

  const res = await fetch('/api/upload-avatar', {
    method: 'POST',
    headers: {
      'Content-Type':  'application/json',
      'Authorization': `Bearer ${session.access_token}`,
    },
    body: JSON.stringify({ base64, contentType: 'image/jpeg', ext: 'jpg' }),
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok) { showToast('Erro: ' + (data.erro || 'falha no upload')); return; }

  const { error: metaErr } = await _supabase.auth.updateUser({ data: { avatar_url: data.url } });
  if (metaErr) { showToast('Erro ao salvar foto: ' + metaErr.message); return; }

  if (window._user) {
    window._user.user_metadata = { ...window._user.user_metadata, avatar_url: data.url };
  }

  atualizarAvatarPreview(document.getElementById('config-nome')?.value || '', _avatarCorAtual);
  aplicarAvatarSidebar();
  atualizarFotoLabel();
  showToast('Foto atualizada!');
}

// ── RECORTE DA FOTO ── (#modal-recorte-foto): arrastar escolhe a parte, controle/roda/pinça aproxima.
// Devolve um Blob JPEG quadrado (até 512 px, sem ampliar foto pequena) ou null se cancelar.
const _rec = { img: null, url: null, S: 0, base: 1, zoom: 1, x: 0, y: 0, resolver: null, toques: new Map(), pinca: null };
const _REC_ZOOM_MAX = 4;

function _recortarFoto(file) {
  _recorteIniciar();
  return new Promise(resolve => {
    const img = document.getElementById('recorte-img');
    const url = URL.createObjectURL(file);
    img.onload = () => {
      document.getElementById('modal-recorte-foto').style.display = 'flex';
      const S = document.getElementById('recorte-palco').clientWidth;
      const base = Math.max(S / img.naturalWidth, S / img.naturalHeight);
      Object.assign(_rec, { img, url, S, base, zoom: 1, resolver: resolve,
        x: (S - img.naturalWidth * base) / 2, y: (S - img.naturalHeight * base) / 2 });
      document.getElementById('recorte-zoom').value = 1;
      _recorteDesenhar();
      document.addEventListener('keydown', _recorteTecla);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      showToast('Não deu para abrir essa imagem. Use uma foto JPG, PNG ou WebP.');
      resolve(null);
    };
    img.src = url;
  });
}

function _recorteDesenhar() {
  const { img, S } = _rec, s = _rec.base * _rec.zoom;
  const w = img.naturalWidth * s, h = img.naturalHeight * s;
  // A foto sempre cobre o quadro inteiro: sem faixa vazia no recorte.
  _rec.x = Math.min(0, Math.max(S - w, _rec.x));
  _rec.y = Math.min(0, Math.max(S - h, _rec.y));
  Object.assign(img.style, { width: w + 'px', height: h + 'px', left: _rec.x + 'px', top: _rec.y + 'px' });
}

// Aproxima mantendo parado o ponto (px, py) do quadro — o centro, ou onde está o mouse/os dedos.
function _recorteZoom(z, px = _rec.S / 2, py = _rec.S / 2) {
  z = Math.min(_REC_ZOOM_MAX, Math.max(1, z));
  const k = z / _rec.zoom;
  _rec.x = px - (px - _rec.x) * k;
  _rec.y = py - (py - _rec.y) * k;
  _rec.zoom = z;
  document.getElementById('recorte-zoom').value = z;
  _recorteDesenhar();
}

function _recorteIniciar() {
  const palco = document.getElementById('recorte-palco');
  if (!palco || palco._pronto) return;
  palco._pronto = true;
  const ponto = e => { const r = palco.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const dist = () => { const [a, b] = [..._rec.toques.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  const meio = () => { const [a, b] = [..._rec.toques.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };

  palco.addEventListener('pointerdown', e => {
    try { palco.setPointerCapture(e.pointerId); } catch (_) { /* ponteiro já solto */ }
    _rec.toques.set(e.pointerId, ponto(e));
    _rec.pinca = _rec.toques.size === 2 ? { d: dist(), zoom: _rec.zoom } : null;
    palco.classList.add('arrastando');
  });
  palco.addEventListener('pointermove', e => {
    const antes = _rec.toques.get(e.pointerId);
    if (!antes) return;
    const agora = ponto(e);
    _rec.toques.set(e.pointerId, agora);
    if (_rec.pinca && _rec.toques.size === 2) {
      const m = meio();
      _recorteZoom(_rec.pinca.zoom * dist() / _rec.pinca.d, m.x, m.y);
    } else if (_rec.toques.size === 1) {
      _rec.x += agora.x - antes.x;
      _rec.y += agora.y - antes.y;
      _recorteDesenhar();
    }
  });
  const soltar = e => {
    _rec.toques.delete(e.pointerId);
    _rec.pinca = null;
    if (!_rec.toques.size) palco.classList.remove('arrastando');
  };
  palco.addEventListener('pointerup', soltar);
  palco.addEventListener('pointercancel', soltar);
  palco.addEventListener('wheel', e => {
    e.preventDefault();
    const p = ponto(e);
    _recorteZoom(_rec.zoom * Math.exp(-e.deltaY * 0.0015), p.x, p.y);
  }, { passive: false });
}

function _recorteTecla(e) {
  if (e.key === 'Escape') { e.preventDefault(); _recorteFechar(false); }
  else if (e.key === 'Enter') { e.preventDefault(); _recorteFechar(true); }
}

function _recorteFechar(usar) {
  const resolver = _rec.resolver;
  if (!resolver) return;
  _rec.resolver = null;
  _rec.toques.clear();
  document.removeEventListener('keydown', _recorteTecla);
  document.getElementById('modal-recorte-foto').style.display = 'none';
  const fim = blob => { URL.revokeObjectURL(_rec.url); resolver(blob); };
  if (!usar) return fim(null);

  const s = _rec.base * _rec.zoom, lado = _rec.S / s;   // lado do recorte em pixels da foto original
  const T = Math.max(1, Math.round(Math.min(512, lado)));
  const cv = document.createElement('canvas');
  cv.width = cv.height = T;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff';   // PNG com fundo transparente vira JPEG com fundo branco, não preto
  ctx.fillRect(0, 0, T, T);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(_rec.img, -_rec.x / s, -_rec.y / s, lado, lado, 0, 0, T, T);
  cv.toBlob(b => {
    if (!b) showToast('Não deu para preparar a foto. Tente outra imagem.');
    fim(b);
  }, 'image/jpeg', 0.9);
}

async function removerFotoPerfil() {
  const { error } = await _supabase.auth.updateUser({ data: { avatar_url: null } });
  if (error) { showToast('Erro ao remover foto.'); return; }
  if (window._user) {
    window._user.user_metadata = { ...window._user.user_metadata, avatar_url: null };
  }
  atualizarAvatarPreview(document.getElementById('config-nome')?.value || '', _avatarCorAtual);
  aplicarAvatarSidebar();
  atualizarFotoLabel();
  showToast('Foto removida.');
}

function atualizarFotoLabel() {
  const label = document.getElementById('config-foto-label');
  if (!label) return;
  const temFoto = !!window._user?.user_metadata?.avatar_url;
  label.innerHTML = temFoto
    ? `<span style="font-size:12px;color:var(--gray-400)">
         <span onclick="document.getElementById('config-foto-input').click()" style="color:var(--navy);font-weight:600;cursor:pointer">Trocar foto</span>
         &nbsp;·&nbsp;
         <span onclick="removerFotoPerfil()" style="color:var(--red);cursor:pointer">Remover</span>
       </span>`
    : `<span style="font-size:12px;color:var(--gray-400)">Clique na foto para enviar · JPG, PNG até 3 MB</span>`;
}

// Mesmo campo que o link "descadastrar" dos e-mails grava (lib/sync-comum.js, definirDescadastro)
async function salvarAvisosEmail(el) {
  const receber = el.checked;
  el.disabled = true;
  const { error } = await _supabase.auth.updateUser({ data: { emails_desativados: !receber } });
  el.disabled = false;
  if (error) { el.checked = !receber; showToast('Não deu para salvar: ' + error.message, 'error'); return; }
  if (window._user) window._user.user_metadata = { ...window._user.user_metadata, emails_desativados: !receber };
  showToast(receber ? 'Você volta a receber os e-mails automáticos.' : 'E-mails automáticos desligados.');
}

async function salvarPerfil() {
  const nome = document.getElementById('config-nome')?.value.trim() || '';
  if (!nome) { showToast('Preencha o nome.'); return; }

  const { error } = await _supabase.auth.updateUser({
    data: { full_name: nome, nome, avatar_color: _avatarCorAtual }
  });

  if (error) { showToast('Erro ao salvar: ' + error.message); return; }

  if (window._user) {
    window._user.user_metadata = {
      ...window._user.user_metadata,
      full_name: nome, nome, avatar_color: _avatarCorAtual
    };
  }

  const nameEl = document.getElementById('sidebar-user-name');
  if (nameEl) nameEl.textContent = nome;

  aplicarAvatarSidebar();

  const hora = new Date().getHours();
  const saud = hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite';
  const greet = document.getElementById('dash-greeting');
  if (greet) greet.textContent = `${saud}, ${nome}!`;

  showToast('Perfil salvo com sucesso!');
}

// A trigger barrar_oab_duplicada (migration_oab_unica.sql) recusa OAB de outra conta; o Auth
// devolve isso como erro de banco genérico. É a única trava do banco na gravação do perfil.
function _erroOabDuplicada(error) {
  return /OAB já tem uma conta|database error/i.test(error?.message || '');
}

async function salvarEscritorio() {
  const escritorio = document.getElementById('config-escritorio')?.value.trim() || '';
  const oabBruta   = document.getElementById('config-oab')?.value.trim()        || '';
  const telefone   = document.getElementById('config-telefone')?.value.trim()   || '';

  // Formato único "UF NUM", igual ao do número do processo: antes cada
  // cadastro gravava de um jeito ("DF111111", "df 59360", "59360") e o DJEN
  // só consegue usar o que tem estado e número.
  const validas = window._oabsValidas?.(oabBruta) || [];
  if (oabBruta && !validas.length) {
    showToast('OAB sem o estado. Selecione a UF e clique em Adicionar.', 'warning');
    return;
  }
  let oab = validas.map(o => `${o.uf} ${o.num}`).join(', ');

  // Mesma checagem do cadastro, só para a OAB que entrou agora (a que já estava
  // no perfil não se confere de novo). O banco também barra — isto só dá a
  // mensagem clara antes.
  const atuais = new Set((window._oabsValidas?.(window._user?.user_metadata?.oab) || []).map(o => o.uf + o.num));
  const esperando = [];   // pedida ao dono: fica fora do perfil até ele aprovar (o resto salva)
  for (const o of validas.filter(o => !atuais.has(o.uf + o.num))) {
    const r = await fetch('/api/verificar-oab?oab=' + encodeURIComponent(o.uf + o.num)).catch(() => null);
    const { existe } = r ? await r.json().catch(() => ({})) : {};
    if (!existe) continue;
    const situacao = await _situacaoOab(o.uf, o.num);
    if (situacao === 'livre') continue;
    if (situacao !== 'pendente') {
      const pedir = await _confirmar(
        `A OAB ${o.uf} ${o.num} já tem uma conta no Meu Processo. Se a OAB é sua, entre pela conta que já existe ou fale com o suporte. Se não, você pode pedir ao dono autorização para usá-la nesta conta: ele recebe um e-mail e decide.`,
        'OAB já cadastrada', { textoOk: 'Pedir autorização', icone: '🔑' });
      if (!pedir) return;
      const r = await _pedirAutorizacaoOab(o.uf, o.num);
      if (r.situacao === 'livre') continue;
      if (r.status !== 'pendente') return;   // o erro já apareceu no aviso
    }
    esperando.push(o);
  }
  if (esperando.length) {
    oab = validas.filter(o => !esperando.includes(o)).map(o => `${o.uf} ${o.num}`).join(', ');
  }

  const { error } = await _supabase.auth.updateUser({
    data: { escritorio, oab, telefone }
  });

  if (error) { showToast(_erroOabDuplicada(error) ? 'Essa OAB já tem uma conta no Meu Processo. Se for sua, fale com o suporte.' : 'Erro ao salvar: ' + error.message); return; }

  if (window._user) {
    window._user.user_metadata = {
      ...window._user.user_metadata,
      escritorio, oab, telefone
    };
  }

  // OAB e telefone também se completam aqui — mesma regra do "Complete seu
  // cadastro" (_pendenciasCadastro), pra liberar a busca na hora.
  const estavaBloqueado = window._cadastroIncompleto;
  _atualizarPendenciasCadastro();

  const oabEl = document.getElementById('config-oab');
  if (oabEl) oabEl.value = oab;
  _oabRenderChips();
  carregarConfiguracoes();

  if (estavaBloqueado && !window._cadastroIncompleto) {
    _fecharCompletarCadastro();
    showToast('Cadastro completo! A busca de processos está liberada.', 'success');
    // Quem entra pelo Google nunca tem OAB no primeiro acesso — e
    // _tentarOnboardingOAB() só roda no carregamento inicial da página, quando
    // ainda estava pendente. Sem chamar aqui, quem completa pelo perfil nunca
    // recebe a busca automática nem o e-mail "achamos X processos".
    _tentarOnboardingOAB();
    _scanHistoricoDjen();
    setTimeout(() => showPage('dashboard'), 900);
    return;
  }
  if (esperando.length) {
    showToast(`Dados salvos. A OAB ${esperando.map(o => `${o.uf} ${o.num}`).join(', ')} entra no seu perfil quando o dono aprovar.`, 'success');
    return;
  }
  showToast('Dados do escritório salvos!');
}

// ── AUTORIZAÇÃO DE USO DA OAB ──
// OAB que já está em outra conta: o dono pode autorizar esta conta a usá-la
// (lib/oab-autorizacao.js, migration_oab_autorizacao.sql). A regra fica no banco.
async function _apiOabAutorizacao(acao, body = {}) {
  try {
    const { data: { session } } = await _supabase.auth.getSession();
    if (!session) return { erro: 'Entre na sua conta de novo.' };
    const r = await fetch('/api/verificar-oab?acao=' + acao, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify(body),
    });
    return await r.json().catch(() => ({ erro: 'Resposta inesperada do servidor.' }));
  } catch (_) {
    return { erro: 'Sem conexão. Tente de novo.' };
  }
}

// 'livre' = pode gravar (autorizada, ou o dono pondo a própria de volta) | 'pendente' | 'em_uso'
async function _situacaoOab(uf, num) {
  const r = await _apiOabAutorizacao('situacao', { oab: uf + num });
  if (r.situacao === 'livre') return 'livre';
  return r.pedido === 'pendente' ? 'pendente' : 'em_uso';
}

async function _pedirAutorizacaoOab(uf, num) {
  const r = await _apiOabAutorizacao('pedir', { oab: uf + num });
  if (r.situacao === 'livre') {
    showToast('Essa OAB está livre: é só salvar.', 'success');
  } else if (r.status === 'pendente') {
    showToast(r.jaPedido ? 'Você já pediu: estamos esperando o dono da OAB responder.'
      : 'Pedido enviado. Quando o dono aprovar, a OAB entra no seu perfil e avisamos por e-mail.', 'success');
  } else {
    showToast(r.erro || 'Não deu para enviar o pedido agora.', 'warning');
  }
  _carregarAutorizacoesOab();
  return r;
}

// Na tela "Complete seu cadastro" (por cima de tudo, até do _confirmar) o convite vai na própria mensagem.
function _mostrarOabEmUso(el, uf, num, situacao) {
  const oab = `${_esc(uf)} ${_esc(num)}`;
  el.innerHTML = situacao === 'pendente'
    ? `Você já pediu ao dono da OAB ${oab} para usá-la. Assim que ele aprovar, ela entra no seu perfil e avisamos por e-mail.`
    : `Essa OAB já tem uma conta no Meu Processo. Se for sua, entre por ela. Se não, ` +
      `<button type="button" class="link-btn" style="background:none;border:0;padding:0;color:inherit;font:inherit;font-weight:600;text-decoration:underline;cursor:pointer" ` +
      `onclick="_pedirAutorizacaoOab('${_jsArg(uf)}','${_jsArg(num)}').then(r => { if (r.status === 'pendente') _mostrarOabEmUso(this.parentElement, '${_jsArg(uf)}', '${_jsArg(num)}', 'pendente'); })">peça autorização ao dono</button>.`;
}

async function _carregarAutorizacoesOab() {
  const card  = document.getElementById('card-oab-autorizacoes');
  const lista = document.getElementById('oab-autorizacoes-lista');
  if (!card || !lista || !window._user) return;
  // Pergunta barata direto ao banco antes de chamar o servidor: quase ninguém tem pedido.
  const { data: algum, error } = await _supabase.from('oab_autorizacoes').select('id').limit(1);
  if (error || !algum?.length) { card.style.display = 'none'; return; }
  const r = await _apiOabAutorizacao('listar');
  const recebidos = r.recebidos || [], enviados = r.enviados || [];
  if (!recebidos.length && !enviados.length) { card.style.display = 'none'; return; }
  card.style.display = '';

  const quando = iso => _tempoRelativo(iso) || '';
  const linha = (texto, botoes = '') => `
    <div style="display:flex;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid var(--gray-100)">
      <div style="flex:1;font-size:13px;color:var(--gray-700);line-height:1.5">${texto}</div>
      <div style="display:flex;gap:6px;flex-shrink:0">${botoes}</div>
    </div>`;
  const botao = (rotulo, acao, perigo) =>
    `<button type="button" class="${perigo ? 'btn-secondary' : 'btn-primary'}" style="padding:6px 12px;font-size:12px${perigo ? ';color:#b91c1c' : ''}" onclick="${acao}">${rotulo}</button>`;

  const htmlRecebidos = recebidos.map(p => {
    const quem = `<b>${_esc(p.nome)}</b>${p.email ? ` (${_esc(p.email)})` : ''}`;
    return p.status === 'pendente'
      ? linha(`${quem} pediu para usar a sua OAB <b>${_esc(p.oab)}</b> · ${_esc(quando(p.pedido_em))}`,
          botao('Aprovar', `_responderAutorizacaoOab('${_jsArg(p.id)}','aprovar','${_jsArg(p.nome)}')`) +
          botao('Recusar', `_responderAutorizacaoOab('${_jsArg(p.id)}','recusar','${_jsArg(p.nome)}')`, true))
      : linha(`${quem} usa a sua OAB <b>${_esc(p.oab)}</b> com a sua autorização`,
          botao('Retirar', `_responderAutorizacaoOab('${_jsArg(p.id)}','retirar','${_jsArg(p.nome)}')`, true));
  }).join('');

  const htmlEnviados = enviados.map(p => {
    const oab = `<b>${_esc(p.oab)}</b>`;
    if (p.status === 'pendente') return linha(`Você pediu para usar a OAB ${oab} · esperando o dono responder`,
      botao('Cancelar pedido', `_cancelarPedidoOab('${_jsArg(p.id)}')`, true));
    if (p.status === 'aprovada') return linha(`Você usa a OAB ${oab} com autorização de <b>${_esc(p.dono || 'dono da OAB')}</b>`);
    if (p.status === 'recusada') return linha(`O dono da OAB ${oab} recusou o seu pedido`);
    return linha(`O dono da OAB ${oab} retirou a autorização`);
  }).join('');

  lista.innerHTML =
    (htmlRecebidos ? `<div style="font-size:12px;font-weight:600;color:var(--gray-500);text-transform:uppercase;letter-spacing:.04em">Quem usa a sua OAB</div>${htmlRecebidos}` : '') +
    (htmlEnviados ? `<div style="font-size:12px;font-weight:600;color:var(--gray-500);text-transform:uppercase;letter-spacing:.04em;margin-top:${htmlRecebidos ? 18 : 0}px">OAB de outro advogado</div>${htmlEnviados}` : '');
}

async function _responderAutorizacaoOab(id, decisao, nome) {
  if (decisao !== 'aprovar') {
    const ok = await _confirmar(decisao === 'retirar'
      ? `${nome} deixa de usar a sua OAB: ela sai do perfil dessa conta, que para de receber as publicações e sugestões dela.`
      : `O pedido de ${nome} será recusado.`,
      decisao === 'retirar' ? 'Retirar a autorização?' : 'Recusar o pedido?',
      { textoOk: decisao === 'retirar' ? 'Retirar' : 'Recusar', perigo: true });
    if (!ok) return;
  }
  const r = await _apiOabAutorizacao('responder', { id, decisao });
  if (r.ok) {
    showToast(decisao === 'aprovar' ? `Autorizado. A OAB já está no perfil de ${nome}.`
      : decisao === 'retirar' ? 'Autorização retirada.' : 'Pedido recusado.', 'success');
  } else {
    showToast(r.erro || 'Não deu para concluir agora.', 'warning');
  }
  _carregarAutorizacoesOab();
}

async function _cancelarPedidoOab(id) {
  const r = await _apiOabAutorizacao('cancelar', { id });
  showToast(r.ok ? 'Pedido cancelado.' : (r.erro || 'Não deu para cancelar agora.'), r.ok ? 'success' : 'warning');
  _carregarAutorizacoesOab();
}

// Na chegada: avisa o dono de pedido esperando resposta; o botão do e-mail (?abrir=oab-autorizacoes) abre direto.
async function _avisarPedidosOab() {
  if (!window._user || window._isColaborador) return;
  const abrir = _paramsEntrada.get('abrir') === 'oab-autorizacoes';
  if (abrir) _paramsEntrada.delete('abrir');
  const { data, error } = await _supabase.from('oab_autorizacoes').select('id')
    .eq('dono_id', window._user.id).eq('status', 'pendente');
  if (abrir) {
    showPage('configuracoes');
    setTimeout(() => document.getElementById('card-oab-autorizacoes')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 600);
    return;
  }
  if (!error && data?.length) {
    showToast(data.length === 1 ? 'Um advogado pediu para usar a sua OAB. Veja em Configurações.'
      : `${data.length} pedidos para usar a sua OAB. Veja em Configurações.`, 'warning');
  }
}

// Mesmos 4 critérios do cadastro (js/login.js) — tamanho, maiúscula, número
// e símbolo — pra não deixar a troca de senha mais fraca que a criação.
function _forcaSenha(pw) {
  return [pw.length >= 8, /[A-Z]/.test(pw), /[0-9]/.test(pw), /[^A-Za-z0-9]/.test(pw)]
    .filter(Boolean).length; // 0–4
}

function _avaliarForcaSenha(pw) {
  const fill  = document.getElementById('configPwStrengthFill');
  const label = document.getElementById('configPwStrengthLabel');
  if (!fill || !label) return;
  const cores  = ['#ef4444', '#f97316', '#eab308', '#22c55e'];
  const labels = ['Senha muito fraca', 'Senha fraca', 'Senha razoável', 'Senha forte'];

  if (!pw) { fill.style.width = '0%'; label.textContent = ''; return; }

  const score = _forcaSenha(pw);
  fill.style.width      = (score * 25) + '%';
  fill.style.background = cores[score - 1] || '#ef4444';
  label.textContent     = labels[score - 1] || 'Senha muito fraca';
  label.style.color     = cores[score - 1] || '#ef4444';
}

async function alterarSenha() {
  const nova     = document.getElementById('config-senha-nova')?.value    || '';
  const confirma = document.getElementById('config-senha-confirma')?.value || '';
  const erroEl   = document.getElementById('config-senha-erro');

  erroEl.style.display = 'none';

  if (_forcaSenha(nova) < 3) {
    erroEl.textContent   = 'Senha fraca. Use 8+ caracteres, maiúscula, número e símbolo.';
    erroEl.style.display = 'block';
    return;
  }
  if (nova !== confirma) {
    erroEl.textContent   = 'As senhas não conferem.';
    erroEl.style.display = 'block';
    return;
  }

  const { error } = await _supabase.auth.updateUser({ password: nova });

  if (error) {
    erroEl.textContent   = 'Erro: ' + error.message;
    erroEl.style.display = 'block';
    return;
  }

  document.getElementById('config-senha-nova').value     = '';
  document.getElementById('config-senha-confirma').value = '';
  _avaliarForcaSenha('');
  showToast('Senha alterada com sucesso!');
}

async function restaurarProcesso(evt, id, nome) {
  evt.stopPropagation();
  const { error } = await _supabase
    .from('processos')
    .update({ status: 'Ativo' })
    .eq('id', id);

  if (error) { showToast('Erro ao restaurar processo.'); return; }
  showToast(`"${nome}" restaurado! Disponível novamente em Meus Processos.`);
  carregarArquivados();
  carregarProcessos();
}

// ── CALENDÁRIO: EVENTOS DO BANCO ──────────────────────────────────────────

// Cada carga cobre só um período (dashboard: -7/+90 dias; Calendário: o mês
// aberto). Substituir a lista inteira fazia o Calendário esconder do dashboard
// e do sino os compromissos fora do mês que estava na tela — aqui só o
// período recarregado é trocado, o resto do cache fica.
function _mesclarEventos(novos, inicio, fim) {
  const fora = (_eventosDB || []).filter(e => e.data < inicio || e.data > fim);
  return [...fora, ...novos].sort((a, b) => String(a.data).localeCompare(String(b.data)));
}

async function carregarEventosDashboard() {
  if (!window._user) return;
  // Busca desde 7 dias atrás (não só "hoje em diante") — a Atividade Recente
  // do dashboard também mostra eventos passados próximos, e sem isso o cache
  // ficava sem nada antes de hoje até o usuário abrir o Calendário.
  const ha7 = new Date(); ha7.setDate(ha7.getDate() - 7);
  const em90 = new Date(); em90.setDate(em90.getDate() + 90);
  const { data } = await _supabase
    .from('eventos')
    .select('*')
    .gte('data', ha7.toISOString().slice(0, 10))
    .lte('data', em90.toISOString().slice(0, 10))
    .order('data', { ascending: true });
  if (data) _eventosDB = _mesclarEventos(data, ha7.toISOString().slice(0, 10), em90.toISOString().slice(0, 10));
  _tbRedesenharSeVisivel();
  atualizarPrazosDash();
  buildMiniCal();
  atualizarBell();
  _renderAtividadeRecente();
  renderCompromissosDia();

  _atualizarBadgeEventos();
}

async function carregarEventos() {
  if (!window._user) return;

  // Renderiza imediatamente com o cache (calendário aparece sem delay)
  buildFullCal();
  buildMiniCal();

  const agora  = new Date();
  const inicio = new Date(fullCalDate.getFullYear(), fullCalDate.getMonth(), 1).toISOString().slice(0, 10);
  const fim    = new Date(fullCalDate.getFullYear(), fullCalDate.getMonth() + 1, 0).toISOString().slice(0, 10);

  const { data, error } = await _supabase
    .from('eventos')
    .select('*')
    .gte('data', inicio)
    .lte('data', fim)
    .order('data', { ascending: true });

  if (!error && data) {
    _eventosDB = _mesclarEventos(data, inicio, fim);
  }

  buildFullCal();
  buildMiniCal();

  // Badge: eventos nos próximos 7 dias
  const em7 = new Date(agora); em7.setDate(em7.getDate() + 7);
  const proximos = (_eventosDB).filter(e => {
    const d = new Date(e.data + 'T12:00:00');
    return d >= agora && d <= em7;
  });
  const badgeEv = document.getElementById('badge-eventos');
  if (badgeEv) {
    badgeEv.textContent   = proximos.length;
    badgeEv.style.display = proximos.length ? 'inline-flex' : 'none';
  }

  // Atualiza prazos no dashboard
  atualizarPrazosDash();
}

function renderizarEsteMes() {
  const input = document.getElementById('cal-search-input');
  if (input) input.value = '';
  filtrarCalendario('');
}

async function excluirEvento(id) {
  if (!await _confirmar('O evento será removido do calendário permanentemente.', 'Excluir evento?', { textoOk: 'Excluir', perigo: true, icone: '📅' })) return;
  const { error } = await _supabase.from('eventos').delete().eq('id', id);
  if (error) { showToast('Erro ao excluir evento.'); return; }
  showToast('Evento excluído.');
  fecharDiaPopover(); // evita lista do popover ficar com o item já apagado
  carregarEventos();
}

// Marca/desmarca concluído sem abrir o modal grande de editar evento — pedido
// explícito: "antes de abrir o evento inteiro". O evento nunca some da tela,
// só muda o visual (risco no título); funciona tanto no popover do dia
// quanto na lista "Próximos Prazos" do dashboard.
async function toggleEventoConcluido(id, concluido, checkboxEl) {
  // Atualiza a própria linha na hora (popover do dia não é redesenhado)
  const linha = checkboxEl?.closest('.prazo-item, [data-evento-linha]');
  const titulo = linha?.querySelector('.prazo-name, [data-evento-titulo]');
  if (titulo) titulo.style.textDecoration = concluido ? 'line-through' : 'none';
  if (titulo) titulo.style.opacity = concluido ? '.55' : '1';
  return _definirConcluido('evento', id, concluido);
}

// ── CONCLUIR (único caminho) ─────────────────────────────────────────────────
// Compromisso ou tarefa concluído em qualquer lugar (card Compromissos, Prazos
// Próximos, popover do dia) passa por aqui: muda a memória na hora, redesenha
// TODAS as telas que mostram o item e grava; se o banco recusar, desfaz tudo.
// Antes cada tela gravava por conta própria e só avisava algumas das outras.
const _colunaAntesDeConcluir = {};

async function _definirConcluido(tipo, id, concluido) {
  if (tipo === 'evento') {
    const copias = [_eventoPorId(id), (_calExpEventos || []).find(e => e.id === id)].filter(Boolean);
    if (!copias.length) return;
    const ant = { concluido: !!copias[0].concluido, concluido_em: copias[0].concluido_em || null };
    const novo = { concluido, concluido_em: concluido ? new Date().toISOString() : null };
    copias.forEach(e => Object.assign(e, novo));
    _syncConcluido();
    const { error } = await _supabase.from('eventos').update(novo).eq('id', id);
    if (error) { copias.forEach(e => Object.assign(e, ant)); _syncConcluido(); showToast('Erro ao atualizar: ' + error.message, 'error'); }
    return;
  }

  const t = [..._tarefasPrazoDB, ..._tarefasConcluidasCal, ...(_tarefasDB || [])].find(x => x.id === id);
  if (!t) return;
  const colAnt  = t.coluna;
  const colNova = concluido ? 'concluida' : (_colunaAntesDeConcluir[id] || 'a_fazer');
  if (concluido && colAnt !== 'concluida') _colunaAntesDeConcluir[id] = colAnt;
  const aplicar = col => {
    const item = { ...t, coluna: col };
    _tarefasPrazoDB       = _tarefasPrazoDB.filter(x => x.id !== id);
    _tarefasConcluidasCal = _tarefasConcluidasCal.filter(x => x.id !== id);
    if (item.prazo) (col === 'concluida' ? _tarefasConcluidasCal : _tarefasPrazoDB).push(item);
    const k = (_tarefasDB || []).find(x => x.id === id);
    if (k) k.coluna = col;
  };
  aplicar(colNova);
  _syncConcluido();
  const meuNome = window._user?.user_metadata?.full_name || window._user?.email?.split('@')[0] || '';
  const { error } = await _supabase.from('tarefas')
    .update({ coluna: colNova, updated_at: new Date().toISOString(), updated_by_nome: meuNome }).eq('id', id);
  if (error) { aplicar(colAnt); _syncConcluido(); showToast('Erro ao atualizar: ' + error.message, 'error'); }
}

function _syncConcluido() {
  const ativa = p => document.getElementById('page-' + p)?.classList.contains('active');
  renderCompromissosDia();
  atualizarPrazosDash();
  buildMiniCal();
  if (ativa('calendario')) buildFullCal();
  if (document.getElementById('modal-cal-exp')?.classList.contains('open')) _calExpRender();
  if (ativa('tarefas')) renderizarKanban(_tarefasDB, _procMapG, localStorage.getItem('kanban_last_seen') || '0',
    window._user?.user_metadata?.full_name || window._user?.email?.split('@')[0] || '');
  if (ativa('detalhe') && _processoAtual?.id) carregarPrazosProcesso(_processoAtual.id);
  _tbRedesenharSeVisivel();
  _renderAtividadeRecente();
  atualizarBell();
  _atualizarBadgeEventos();
}

function _atualizarBadgeEventos() {
  const badgeEv = document.getElementById('badge-eventos');
  if (!badgeEv) return;
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const em7 = new Date(); em7.setDate(em7.getDate() + 7);
  const n = (_eventosDB || []).filter(e => !e.concluido && new Date(e.data + 'T12:00:00') <= em7).length;
  badgeEv.textContent   = n;
  badgeEv.style.display = n ? 'inline-flex' : 'none';
}

function renderCompromissosDia() {
  const card  = document.getElementById('card-compromissos-dia');
  const lista = document.getElementById('comprdia-lista');
  if (!card || !lista) return;

  const hoje   = new Date(); hoje.setHours(0, 0, 0, 0);
  const amanha = new Date(hoje); amanha.setDate(amanha.getDate() + 1);

  const hojeStr = hoje.toISOString().slice(0, 10);
  // Pendentes até hoje + concluídos hoje (ficam riscados no card o dia todo).
  // Antes entrava todo concluído dos últimos 7 dias, riscado, sem sair nunca.
  const concluidoHoje = e => e.data === hojeStr || (e.concluido_em && new Date(e.concluido_em) >= hoje);
  const eventosHoje = (_eventosDB || []).filter(e => new Date(e.data + 'T12:00:00') < amanha && (!e.concluido || concluidoHoje(e)));
  const tarefasHoje = [
    ...(_tarefasPrazoDB || []).filter(t => t.prazo && new Date(t.prazo + 'T12:00:00') < amanha),
    ...(_tarefasConcluidasCal || []).filter(t => t.prazo === hojeStr),
  ];

  const total = eventosHoje.length + tarefasHoje.length;
  card.style.display = total ? 'block' : 'none';
  const badge = document.getElementById('comprdia-badge');
  if (badge) { badge.textContent = total + (total === 1 ? ' item' : ' itens'); badge.style.display = total ? '' : 'none'; }
  if (!total) { lista.innerHTML = ''; return; }

  const tipoColor = { audiencia: '#7c3aed', prazo_processual: '#dc2626', reuniao: '#0891b2', lembrete: '#059669' };
  const tipoLabel = { prazo_processual: 'Prazo', audiencia: 'Audiência', lembrete: 'Lembrete', reuniao: 'Reunião' };

  const itens = [
    ...eventosHoje.map(e => ({ tipo: 'evento', data: e.data, raw: e })),
    ...tarefasHoje.map(t => ({ tipo: 'tarefa', data: t.prazo, raw: t })),
  ].sort((a, b) => a.data.localeCompare(b.data));

  lista.innerHTML = itens.map(item => {
    const isEvento = item.tipo === 'evento';
    const r   = item.raw;
    const d   = new Date(item.data + 'T12:00:00');
    const isVenc = d < hoje;
    const cor = isEvento ? (tipoColor[r.tipo] || '#6b7280') : (r.prioridade === 'urgente' ? '#dc2626' : '#0891b2');
    const titulo = _esc(isEvento ? (r.titulo || r.descricao || '—') : r.titulo);
    const hora   = isEvento && r.hora ? r.hora.slice(0, 5) : null;
    const elId   = `comprdia-${isEvento ? 'ev' : 'ta'}-${r.id}`;
    const acao   = `'${item.tipo}','${r.id}'`;
    const concluido = isEvento ? !!r.concluido : r.coluna === 'concluida';
    const tag    = isVenc
      ? '<span class="comprdia-tag comprdia-tag-venc">Vencido</span>'
      : hora ? `<span class="comprdia-tag comprdia-tag-hora">${hora}</span>` : '';
    return `<div class="comprdia-item${concluido ? ' done' : ''}" id="${elId}" title="${_esc(tipoLabel[r.tipo] || (isEvento ? 'Evento' : 'Tarefa'))}">
      <button type="button" class="prazo-check pequeno ${concluido ? 'feito' : ''}" title="${concluido ? 'Desmarcar' : 'Marcar como concluído'}"
        onclick="event.stopPropagation();_prazoCheck(this,${acao},true)"><i class="ti ti-check"></i></button>
      <div class="comprdia-dot" style="background:${cor}"></div>
      <div class="comprdia-titulo">${titulo}</div>
      ${tag}
      <div class="comprdia-acoes">
        <button class="comprdia-btn amanha"    onclick="event.stopPropagation();_comprdiaAmanha(${acao})"    title="Lembrar amanhã"><i class="ti ti-clock-plus"></i></button>
        <button class="comprdia-btn reagendar" onclick="event.stopPropagation();_comprdiaReagendar(${acao})" title="Reagendar"><i class="ti ti-calendar-event"></i></button>
      </div>
    </div>`;
  }).join('');
}

function _comprdiaSairAnimado(tipo, id, cb) {
  const el = document.getElementById(`comprdia-${tipo === 'evento' ? 'ev' : 'ta'}-${id}`);
  if (el) { el.style.transition = 'opacity .22s,transform .22s'; el.style.opacity = '0'; el.style.transform = 'translateX(14px)'; setTimeout(cb, 230); }
  else cb();
}

async function _comprdiaConcluir(tipo, id) {
  return _definirConcluido(tipo, id, true);
}

// Sincroniza tudo após qualquer mudança de data num compromisso
function _syncAposReagendar() {
  renderCompromissosDia();
  buildMiniCal();
  atualizarPrazosDash();
  if (document.getElementById('page-calendario')?.classList.contains('active')) buildFullCal();
}

async function _comprdiaAmanha(tipo, id) {
  const amanhaStr = (() => { const d = new Date(); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10); })();
  if (tipo === 'evento') {
    const ev = (_eventosDB || []).find(e => e.id === id);
    if (!ev) return;
    const ant = ev.data;
    ev.data = amanhaStr;
    _comprdiaSairAnimado(tipo, id, _syncAposReagendar);
    const { error } = await _supabase.from('eventos').update({ data: amanhaStr }).eq('id', id);
    if (error) { showToast('Erro: ' + error.message, 'error'); ev.data = ant; _syncAposReagendar(); return; }
    showToast('Movido para amanhã.', 'success');
  } else {
    const t = (_tarefasPrazoDB || []).find(x => x.id === id);
    if (!t) return;
    const ant = t.prazo;
    t.prazo = amanhaStr;
    _comprdiaSairAnimado(tipo, id, _syncAposReagendar);
    const { error } = await _supabase.from('tarefas').update({ prazo: amanhaStr }).eq('id', id);
    if (error) { showToast('Erro: ' + error.message, 'error'); t.prazo = ant; _syncAposReagendar(); return; }
    showToast('Movido para amanhã.', 'success');
  }
}

async function _comprdiaReagendar(tipo, id) {
  const elId = `comprdia-${tipo === 'evento' ? 'ev' : 'ta'}-${id}`;
  const el   = document.getElementById(elId);
  if (!el) return;
  document.querySelectorAll('.comprdia-picker').forEach(p => p.remove());
  const dataAtual = tipo === 'evento'
    ? (_eventosDB||[]).find(e=>e.id===id)?.data
    : (_tarefasPrazoDB||[]).find(t=>t.id===id)?.prazo;
  const picker = document.createElement('div');
  picker.className = 'comprdia-picker';
  picker.style.cssText = 'position:absolute;z-index:999;background:var(--white);border:1px solid var(--gray-200);border-radius:8px;box-shadow:var(--shadow-md);padding:10px 12px;display:flex;align-items:center;gap:8px;font-size:12px;right:0;top:32px;';
  picker.innerHTML = `<span style="color:var(--gray-600)">Nova data:</span><input type="date" value="${dataAtual||''}" style="border:1px solid var(--gray-200);border-radius:5px;padding:3px 7px;font-size:12px;font-family:inherit;outline:none" onkeydown="if(event.key==='Escape')this.closest('.comprdia-picker').remove()"><button style="background:var(--navy);color:#fff;border:none;border-radius:5px;padding:4px 10px;font-size:12px;cursor:pointer" onclick="_comprdiaConfirmarReagendamento('${tipo}','${id}',this.previousElementSibling.value,this.closest('.comprdia-picker'))">OK</button>`;
  el.style.position = 'relative';
  el.appendChild(picker);
  picker.querySelector('input').focus();
  setTimeout(() => document.addEventListener('click', function h(e){ if(!picker.contains(e.target)&&!el.contains(e.target)){picker.remove();document.removeEventListener('click',h);} }), 50);
}

async function _comprdiaConfirmarReagendamento(tipo, id, novaData, pickerEl) {
  if (!novaData) return;
  pickerEl?.remove();
  if (tipo === 'evento') {
    const ev = (_eventosDB||[]).find(e=>e.id===id);
    if (!ev) return;
    const ant = ev.data;
    ev.data = novaData;
    _comprdiaSairAnimado(tipo, id, _syncAposReagendar);
    const { error } = await _supabase.from('eventos').update({ data: novaData }).eq('id', id);
    if (error) { showToast('Erro: '+error.message,'error'); ev.data=ant; _syncAposReagendar(); return; }
    showToast('Reagendado!', 'success');
  } else {
    const t = (_tarefasPrazoDB||[]).find(x=>x.id===id);
    if (!t) return;
    const ant = t.prazo;
    t.prazo = novaData;
    _comprdiaSairAnimado(tipo, id, _syncAposReagendar);
    const { error } = await _supabase.from('tarefas').update({ prazo: novaData }).eq('id', id);
    if (error) { showToast('Erro: '+error.message,'error'); t.prazo=ant; _syncAposReagendar(); return; }
    showToast('Reagendado!', 'success');
  }
}

async function salvarEvento() {
  const titulo   = document.getElementById('ev-titulo')?.value.trim()   || '';
  const tipo     = document.getElementById('ev-tipo')?.value            || 'lembrete';
  const data     = document.getElementById('ev-data')?.value            || '';
  const proc     = document.getElementById('ev-processo-id')?.value     || '';
  const parte    = document.getElementById('ev-parte')?.value.trim()    || '';
  const urgencia = document.getElementById('ev-urgencia')?.value        || 'baixa';
  const notif    = parseInt(document.getElementById('ev-notificar')?.value || '1', 10);

  if (!titulo) { showToast('Preencha a descrição do evento.'); return; }
  if (!data)   { showToast('Selecione uma data.'); return; }

  // Mesma checagem da tarefa: nome em "Nome da parte" sem bater com cliente
  // cadastrado pergunta antes de seguir (ver _garantirClienteCadastrado).
  const parteFinal = await _garantirClienteCadastrado(parte, salvarEvento);
  if (parte && parteFinal === null) return;

  const btn = document.getElementById('btn-salvar-evento');
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="ti ti-loader-2" style="animation:spin .8s linear infinite"></i> Salvando...'; }

  try {
    // Editando: grava direto no Supabase (sem passar pela função serverless,
    // que só existe pra disparar o fluxo de criação) — igual excluirEvento().
    if (_eventoEditando) {
      const { error } = await _supabase.from('eventos').update({
        titulo, tipo, data, processo_id: proc || null, nome_parte: parteFinal || null, urgencia, notificar_antes: notif,
      }).eq('id', _eventoEditando);
      if (error) { showToast('Erro: ' + error.message); return; }
      _eventoEditando = null;
      closeModal('modal-lembrete');
      showToast('Prazo atualizado.');
      carregarEventos();
      return;
    }

    const { data: { session } } = await _supabase.auth.getSession();
    if (!session) { showToast('Sessão expirada. Recarregue a página.'); return; }

    const res = await fetch('/api/salvar-evento', {
      method:  'POST',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({
        titulo, tipo, data,
        processo_id:     proc       || null,
        nome_parte:      parteFinal || null,
        urgencia,
        notificar_antes: notif,
        escritorio_id:   window._isColaborador ? window._escritorioId : undefined,
      }),
    });

    let json = {};
    try { json = await res.json(); } catch (_) {}
    if (!res.ok) { showToast('Erro: ' + (json.erro || `status ${res.status}`)); return; }

    closeModal('modal-lembrete');
    document.getElementById('ev-titulo').value = '';
    showToast('Prazo registrado! Você receberá um e-mail de confirmação.');
    carregarEventos();
  } catch (err) {
    showToast('Erro: ' + (err?.message || 'falha ao salvar'));
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="ti ti-check"></i> Salvar Prazo'; }
  }
}

function _proximaDataPeriodicidade(d, periodicidade) {
  const dt = new Date(d + 'T12:00:00');
  switch (periodicidade) {
    case 'semanal':    dt.setDate(dt.getDate() + 7); break;
    case 'quinzenal':  dt.setDate(dt.getDate() + 15); break;
    case 'mensal':     dt.setMonth(dt.getMonth() + 1); break;
    case 'bimestral':  dt.setMonth(dt.getMonth() + 2); break;
    case 'trimestral': dt.setMonth(dt.getMonth() + 3); break;
    case 'anual':      dt.setFullYear(dt.getFullYear() + 1); break;
  }
  return dt.toISOString().slice(0, 10);
}

async function salvarLembreteRecorrente() {
  const titulo        = document.getElementById('evr-titulo')?.value.trim() || '';
  const tipo           = document.getElementById('evr-tipo')?.value          || 'lembrete';
  const dataInicial    = document.getElementById('evr-data')?.value          || '';
  const periodicidade  = document.getElementById('evr-periodicidade')?.value || 'mensal';
  const repeticoes     = parseInt(document.getElementById('evr-repeticoes')?.value || '6', 10);
  const urgencia       = document.getElementById('evr-urgencia')?.value      || 'baixa';
  const notif          = parseInt(document.getElementById('evr-notificar')?.value || '1', 10);

  if (!titulo)     { showToast('Preencha a descrição do lembrete.'); return; }
  if (!dataInicial) { showToast('Selecione a primeira data.'); return; }
  if (!repeticoes || repeticoes < 2) { showToast('Informe ao menos 2 repetições.'); return; }

  const datas = [dataInicial];
  for (let i = 1; i < repeticoes; i++) datas.push(_proximaDataPeriodicidade(datas[i - 1], periodicidade));

  const btn = document.getElementById('btn-salvar-evento-recorrente');
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="ti ti-loader-2" style="animation:spin .8s linear infinite"></i> Criando...'; }

  try {
    const { data: { session } } = await _supabase.auth.getSession();
    if (!session) { showToast('Sessão expirada. Recarregue a página.'); return; }

    const res = await fetch('/api/salvar-evento', {
      method:  'POST',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({
        eventos: datas.map(data => ({
          titulo, tipo, data,
          urgencia,
          notificar_antes: notif,
        })),
        escritorio_id: window._isColaborador ? window._escritorioId : undefined,
      }),
    });

    let json = {};
    try { json = await res.json(); } catch (_) {}
    if (!res.ok) { showToast('Erro: ' + (json.erro || `status ${res.status}`)); return; }

    closeModal('modal-lembrete-recorrente');
    document.getElementById('evr-titulo').value = '';
    showToast(`${datas.length} lembretes criados!`);
    carregarEventos();
    carregarEventosDashboard();
  } catch (err) {
    showToast('Erro: ' + (err?.message || 'falha ao salvar'));
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="ti ti-check"></i> Criar Recorrência'; }
  }
}

async function carregarPrazosProcesso(processoId) {
  const wrap = document.getElementById('detalhe-prazos-lista');
  if (!wrap) return;

  wrap.innerHTML = `<div style="text-align:center;padding:20px;color:var(--gray-400);font-size:12px">
    <i class="ti ti-loader-2" style="animation:spin .8s linear infinite;display:block;margin-bottom:6px"></i>Carregando...
  </div>`;

  const { data, error } = await _supabase
    .from('eventos')
    .select('*')
    .eq('processo_id', processoId)
    .order('data', { ascending: true });

  const tarefasProc = (_tarefasPrazoDB || []).filter(t => t.processo_id === processoId);

  const lista = [
    ...(error || !data ? [] : data.map(e => ({ tipoItem: 'evento', data: e.data, raw: e }))),
    ...tarefasProc.map(t => ({ tipoItem: 'tarefa', data: t.prazo, raw: t })),
  ].sort((a, b) => a.data.localeCompare(b.data));

  if (!lista.length) {
    wrap.innerHTML = `<div style="text-align:center;padding:24px 16px;color:var(--gray-400)">
      <i class="ti ti-calendar-off" style="font-size:24px;display:block;margin-bottom:8px;opacity:0.3"></i>
      <div style="font-size:12px;opacity:.7">Nenhum prazo vinculado.<br>Use o botão + para adicionar.</div>
    </div>`;
    return;
  }

  const urgCls    = { alta:'urgency-alta', media:'urgency-media', baixa:'urgency-baixa' };
  const tipoLabel = { prazo_processual:'Prazo Processual', audiencia:'Audiência', lembrete:'Lembrete', reuniao:'Reunião' };
  const nivelUrg  = { fatal:'urgency-alta', urgente:'urgency-alta', medio:'urgency-media', baixo:'urgency-baixa' };
  const hoje      = new Date(); hoje.setHours(0, 0, 0, 0);

  wrap.innerHTML = lista.map(item => {
    const dt   = new Date(item.data + 'T12:00:00');
    const dias = Math.round((new Date(item.data + 'T00:00:00') - hoje) / 86400000);
    const dia  = dt.toLocaleDateString('pt-BR', { day:'2-digit' });
    const mes  = dt.toLocaleDateString('pt-BR', { month:'short' }).replace('.','');
    const badgeCls = dias < 0 ? 'dias-urgente' : dias <= 3 ? 'dias-urgente' : dias <= 7 ? 'dias-aviso' : 'dias-ok';
    const label    = dias < 0 ? `${Math.abs(dias)}d atrás` : dias === 0 ? 'Hoje' : `${dias}d`;

    if (item.tipoItem === 'tarefa') {
      const t  = item.raw;
      const st = _prazoStatus(t.prazo, t.coluna);
      return `
        <div class="prazo-item" onclick="abrirTarefaPorId('${t.id}','${t.quadro_id || ''}')">
          <div class="prazo-date"><div class="prazo-day">${dia}</div><div class="prazo-month">${mes}</div></div>
          <div class="prazo-urgency ${nivelUrg[st?.nivel] || 'urgency-baixa'}"></div>
          <div class="prazo-info">
            <div class="prazo-name"><i class="ti ti-checklist" style="font-size:11px;color:var(--gray-400);margin-right:3px"></i>${_esc(t.titulo)}</div>
            <div class="prazo-type">Tarefa</div>
          </div>
          <span class="dias-badge ${badgeCls}">${label}</span>
        </div>`;
    }

    const e = item.raw;
    return `
      <div class="prazo-item" onclick="irParaCalendarioMes(${dt.getFullYear()},${dt.getMonth()})">
        <div class="prazo-date"><div class="prazo-day">${dia}</div><div class="prazo-month">${mes}</div></div>
        <div class="prazo-urgency ${urgCls[e.urgencia] || 'urgency-baixa'}"></div>
        <div class="prazo-info">
          <div class="prazo-name">${_esc(e.titulo)}</div>
          <div class="prazo-type">${tipoLabel[e.tipo] || 'Lembrete'}</div>
        </div>
        <span class="dias-badge ${badgeCls}">${label}</span>
      </div>`;
  }).join('');
}

function _resetarLockProcessoModal() {
  document.getElementById('ev-processo-locked').style.display     = 'none';
  document.getElementById('ev-processo-toggle-wrap').style.display = 'none';
  document.getElementById('ev-processo-texto').style.display      = 'block';
  document.getElementById('ev-processo-span-opcional').style.display = 'inline';
  document.getElementById('ev-processo-texto').value = '';
  document.getElementById('ev-processo-id').value    = '';
  document.getElementById('ev-processo-chip').style.display = 'none';
  const parte = document.getElementById('ev-parte');
  if (parte) parte.value = '';
  const tog = document.getElementById('ev-processo-toggle');
  if (tog) tog.checked = false;
}

function abrirModalPrazoProcesso() {
  openModal('modal-lembrete');
  if (!_processoAtual) return;

  // Trava o campo no processo atual
  const txt    = document.getElementById('ev-processo-texto');
  const idEl   = document.getElementById('ev-processo-id');
  const locked = document.getElementById('ev-processo-locked');
  const nome   = document.getElementById('ev-processo-locked-nome');
  const toggle = document.getElementById('ev-processo-toggle-wrap');
  const opc    = document.getElementById('ev-processo-span-opcional');

  if (idEl)   idEl.value = _processoAtual.id;
  if (txt)    { txt.value = (_processoAtual.apelido || _processoAtual.nome); txt.style.display = 'none'; }
  if (locked) locked.style.display = 'flex';
  if (nome)   nome.textContent = (_processoAtual.apelido || _processoAtual.nome) +
                                  (_processoAtual.numero ? '  ·  ' + _processoAtual.numero : '');
  if (toggle) toggle.style.display = 'flex';
  if (opc)    opc.style.display = 'none';
}

function toggleProcessoOutro(checked) {
  const txt    = document.getElementById('ev-processo-texto');
  const idEl   = document.getElementById('ev-processo-id');
  const locked = document.getElementById('ev-processo-locked');
  const chip   = document.getElementById('ev-processo-chip');
  if (checked) {
    if (locked) locked.style.display = 'none';
    if (chip)   chip.style.display = 'none';
    if (txt)    { txt.style.display = 'block'; txt.value = ''; txt.focus(); }
    if (idEl)   idEl.value = '';
  } else {
    if (locked) locked.style.display = 'flex';
    if (chip)   chip.style.display = 'none';
    if (txt)    txt.style.display = 'none';
    if (idEl && _processoAtual) idEl.value = _processoAtual.id;
  }
}

// ── COMBO DE TEXTO COM SUGESTÃO (processo / nome da parte) ─────────────────
// Nunca obriga escolher: a sugestão só preenche o campo quando clicada
// (onmousedown+preventDefault pra não perder o foco antes do clique
// registrar); digitar livre e salvar sem clicar em nada também é válido.
let _procSugestoesAtual  = [];
let _parteSugestoesAtual = [];

function _comboFiltrarProcessos(valor) {
  const idEl = document.getElementById('ev-processo-id');
  if (idEl) idEl.value = ''; // editar o texto invalida a seleção anterior
  const q = (valor || '').toLowerCase().trim();
  const lista = document.getElementById('ev-processo-sugestoes');
  if (!lista) return;
  if (!q) { lista.style.display = 'none'; return; }
  const procs = window._processosDB || [];
  _procSugestoesAtual = procs.filter(p => {
    const alvo = `${p.numero || ''} ${p.apelido || ''} ${p.nome || ''} ${p.cliente || ''}`.toLowerCase();
    return alvo.includes(q);
  }).slice(0, 8);
  if (!_procSugestoesAtual.length) { lista.style.display = 'none'; return; }
  lista.innerHTML = _procSugestoesAtual.map((p, i) => `
    <div class="autocomplete-item" onmousedown="event.preventDefault();_comboEscolherProcesso(${i})">
      <div style="font-weight:600;font-size:12.5px;color:var(--navy)">${_esc(p.apelido || p.nome || p.numero)}</div>
      <div style="font-size:11px;color:var(--gray-400)">${_esc(p.numero)}${p.cliente ? ' · ' + _esc(p.cliente) : ''}</div>
    </div>`).join('');
  lista.style.display = 'block';
}
function _comboEscolherProcesso(i) {
  const p = _procSugestoesAtual[i];
  if (!p) return;
  document.getElementById('ev-processo-id').value = p.id;
  _mostrarChipProcesso(p.apelido || p.nome || p.numero);
  document.getElementById('ev-processo-sugestoes').style.display = 'none';
}

// Processo escolhido vira uma pílula removível (tipo destinatário de
// e-mail), em vez de ficar como texto solto que dá pra confundir com texto
// livre. O "x" volta pro campo de texto vazio, pronto pra buscar de novo.
function _mostrarChipProcesso(nome) {
  const txt  = document.getElementById('ev-processo-texto');
  const chip = document.getElementById('ev-processo-chip');
  txt.style.display = 'none';
  txt.value = '';
  document.getElementById('ev-processo-chip-texto').textContent = nome;
  chip.style.display = 'flex';
}

function _removerProcessoChip() {
  document.getElementById('ev-processo-id').value = '';
  document.getElementById('ev-processo-chip').style.display = 'none';
  const txt = document.getElementById('ev-processo-texto');
  txt.style.display = 'block';
  txt.value = '';
  txt.focus();
}

function _comboFiltrarPartes(valor) {
  const q = (valor || '').toLowerCase().trim();
  const lista = document.getElementById('ev-parte-sugestoes');
  if (!lista) return;
  if (!q) { lista.style.display = 'none'; return; }
  const nomes = new Set();
  (window._processosDB || []).forEach(p => {
    if (p.cliente)         nomes.add(p.cliente);
    if (p.parte_contraria) nomes.add(p.parte_contraria);
  });
  _parteSugestoesAtual = [...nomes].filter(n => n.toLowerCase().includes(q)).slice(0, 8);
  if (!_parteSugestoesAtual.length) { lista.style.display = 'none'; return; }
  lista.innerHTML = _parteSugestoesAtual.map((n, i) =>
    `<div class="autocomplete-item" onmousedown="event.preventDefault();_comboEscolherParte(${i})">${_esc(n)}</div>`).join('');
  lista.style.display = 'block';
}
function _comboEscolherParte(i) {
  const n = _parteSugestoesAtual[i];
  if (n == null) return;
  document.getElementById('ev-parte').value = n;
  document.getElementById('ev-parte-sugestoes').style.display = 'none';
}

function _comboFechar(listaId) {
  setTimeout(() => { const l = document.getElementById(listaId); if (l) l.style.display = 'none'; }, 150);
}

// ── SUGESTÃO DE TEXTO LIVRE EM TAREFAS (processo e cliente) ─────────────────
// Diferente do combo do evento, aqui não tem campo de id escondido — é só
// texto com sugestão, porque numero_processo_manual/cliente_manual sempre
// foram texto livre nessas telas. Reaproveitado nos dois lugares que têm
// esses campos: o modal de Nova Tarefa (tar-*) e o painel de detalhe (tp-*).
let _sugestaoProcTexto    = [];
let _sugestaoClienteTexto = [];

function _sugerirProcessoTexto(valor, inputId, listaId) {
  const q = (valor || '').toLowerCase().trim();
  const lista = document.getElementById(listaId);
  if (!lista) return;
  if (!q) { lista.style.display = 'none'; return; }
  _sugestaoProcTexto = (window._processosDB || []).filter(p => {
    const alvo = `${p.numero || ''} ${p.apelido || ''} ${p.nome || ''} ${p.cliente || ''}`.toLowerCase();
    return alvo.includes(q);
  }).slice(0, 8);
  if (!_sugestaoProcTexto.length) { lista.style.display = 'none'; return; }
  lista.innerHTML = _sugestaoProcTexto.map((p, i) => `
    <div class="autocomplete-item" onmousedown="event.preventDefault();_escolherProcessoTexto(${i},'${inputId}','${listaId}')">
      <div style="font-weight:600;font-size:12.5px;color:var(--navy)">${_esc(p.apelido || p.nome || p.numero)}</div>
      <div style="font-size:11px;color:var(--gray-400)">${_esc(p.numero)}${p.cliente ? ' · ' + _esc(p.cliente) : ''}</div>
    </div>`).join('');
  lista.style.display = 'block';
}
function _escolherProcessoTexto(i, inputId, listaId) {
  const p = _sugestaoProcTexto[i];
  if (!p) return;
  document.getElementById(inputId).value = p.numero || p.apelido || p.nome || '';
  document.getElementById(listaId).style.display = 'none';
}

function _sugerirClienteTexto(valor, inputId, listaId) {
  const q = (valor || '').toLowerCase().trim();
  const lista = document.getElementById(listaId);
  if (!lista) return;
  if (!q) { lista.style.display = 'none'; return; }
  _sugestaoClienteTexto = (_clientesDB || []).filter(c => (c.nome || '').toLowerCase().includes(q)).slice(0, 8);
  if (!_sugestaoClienteTexto.length) { lista.style.display = 'none'; return; }
  lista.innerHTML = _sugestaoClienteTexto.map((c, i) =>
    `<div class="autocomplete-item" onmousedown="event.preventDefault();_escolherClienteTexto(${i},'${inputId}','${listaId}')">${_esc(c.nome)}</div>`).join('');
  lista.style.display = 'block';
}
function _escolherClienteTexto(i, inputId, listaId) {
  const c = _sugestaoClienteTexto[i];
  if (!c) return;
  document.getElementById(inputId).value = c.nome || '';
  document.getElementById(listaId).style.display = 'none';
}

// ── CADASTRO RÁPIDO DE CLIENTE (a partir de um campo "Cliente" qualquer) ───
// _pendenciaAposCliente roda depois que o cliente é criado em modal-novo-
// cliente — recebe o registro criado {id, nome}. Serve tanto pro botão "+"
// (só preenche o campo de volta) quanto pro fluxo de "cliente não
// encontrado" (reexecuta o salvamento da tarefa, que na 2a vez já acha o
// cliente recém-criado e segue em frente).
let _pendenciaAposCliente = null;

function abrirCadastroRapidoCliente(campoTextoId) {
  const nomeAtual = document.getElementById(campoTextoId)?.value.trim() || '';
  document.getElementById('cli-nome').value = nomeAtual;
  _pendenciaAposCliente = (cli) => {
    const el = document.getElementById(campoTextoId);
    if (el) el.value = cli?.nome || nomeAtual;
  };
  const modal = document.getElementById('modal-novo-cliente');
  modal.style.zIndex = '400'; // fica por cima do modal/painel que chamou
  openModal('modal-novo-cliente');
}

// Mesma ideia, mas pro campo "Cliente" dos honorários, que é um <select> de
// cliente_id (não texto livre) — depois de criado, carregarClientes() já
// repopulou o select, só falta selecionar o id novo.
function _cadastroRapidoClienteParaSelect(selectId) {
  document.getElementById('cli-nome').value = '';
  _pendenciaAposCliente = (cli) => {
    const sel = document.getElementById(selectId);
    if (sel && cli?.id) sel.value = cli.id;
  };
  const modal = document.getElementById('modal-novo-cliente');
  modal.style.zIndex = '400';
  openModal('modal-novo-cliente');
}

// ── CONFIRMAÇÃO "CLIENTE NÃO CADASTRADO" ────────────────────────────────────
let _clienteNaoEncontradoResolve = null;

function _perguntarClienteNaoEncontrado(nome) {
  return new Promise(resolve => {
    _clienteNaoEncontradoResolve = resolve;
    document.getElementById('cnf-cliente-msg').textContent = `Não encontramos "${nome}" nos seus clientes cadastrados.`;
    document.getElementById('modal-cliente-nao-encontrado').style.display = 'flex';
  });
}
function _clienteNaoEncontradoResolver(acao) {
  document.getElementById('modal-cliente-nao-encontrado').style.display = 'none';
  if (_clienteNaoEncontradoResolve) { _clienteNaoEncontradoResolve(acao); _clienteNaoEncontradoResolve = null; }
}

// Confere o nome digitado em "Cliente" contra _clientesDB antes de salvar a
// tarefa. Devolve o nome final (string) se pode seguir salvando, ou null se
// deve PARAR (ou o usuário cancelou, ou abriu o cadastro completo — nesse
// caso `aoRetomar` é chamado sozinho assim que o cliente for criado).
async function _garantirClienteCadastrado(nomeDigitado, aoRetomar) {
  const nome = (nomeDigitado || '').trim();
  if (!nome) return '';
  const existe = (_clientesDB || []).some(c => (c.nome || '').trim().toLowerCase() === nome.toLowerCase());
  if (existe) return nome;

  const acao = await _perguntarClienteNaoEncontrado(nome);
  if (acao === 'cancelar') return null;

  if (acao === 'completar') {
    document.getElementById('cli-nome').value = nome;
    _pendenciaAposCliente = () => aoRetomar?.();
    const modal = document.getElementById('modal-novo-cliente');
    modal.style.zIndex = '400';
    openModal('modal-novo-cliente');
    return null;
  }

  // 'rapido' — cria só com o nome que já temos
  const uid = window._escritorioId || window._user?.id;
  const { error } = await _supabase.from('clientes').insert({ user_id: uid, nome });
  if (error) { showToast('Erro ao criar cliente: ' + error.message); return null; }
  await carregarClientes();
  return nome;
}

function irParaCalendarioMes(ano, mes) {
  miniCalDate = new Date(ano, mes, 1);
  fullCalDate = new Date(ano, mes, 1);
  showPage('calendario');
}

function abrirModalTipo(tipo) {
  openModal('modal-lembrete');
  const sel = document.getElementById('ev-tipo');
  if (sel) sel.value = tipo;
}

function preencherProcessosModal(selectId) {
  const sel = document.getElementById(selectId);
  if (!sel) return;
  const procs  = window._processosDB || [];
  const shared = window._sharedSet   || {};

  const meus = procs.filter(p => !shared[p.id]);
  const comp  = procs.filter(p =>  shared[p.id]);

  const toOption = p => `<option value="${p.id}">${_esc(_labelProcesso(p))}</option>`;

  const meusFav   = meus.filter(p =>  p.favorito);
  const meusNorm  = meus.filter(p => !p.favorito);

  let html = `<option value="">— Nenhum processo —</option>`;
  if (meusFav.length)  html += `<optgroup label="⭐ Favoritos">${meusFav.map(toOption).join('')}</optgroup>`;
  if (meusNorm.length) html += `<optgroup label="Meus processos">${meusNorm.map(toOption).join('')}</optgroup>`;
  if (comp.length)     html += `<optgroup label="🤝 Compartilhados comigo">${comp.map(toOption).join('')}</optgroup>`;

  sel.innerHTML = html;
}

function atualizarHintCompartilhamento() {
  const sel   = document.getElementById('tar-processo');
  const hint  = document.getElementById('tar-processo-hint');
  if (!sel || !hint) return;
  const isShared = sel.value && window._sharedSet?.[sel.value];
  hint.style.display = isShared ? 'flex' : 'none';
}

let _vincularTaskId = null;

function abrirVincularTarefa(taskId) {
  _vincularTaskId = taskId;
  document.getElementById('vincular-busca').value = '';
  filtrarVincularTarefa();
  document.getElementById('modal-vincular-tarefa').style.display = 'flex';
  setTimeout(() => document.getElementById('vincular-busca').focus(), 80);
}

function fecharVincularTarefa() {
  document.getElementById('modal-vincular-tarefa').style.display = 'none';
  _vincularTaskId = null;
}

function filtrarVincularTarefa() {
  const q     = (document.getElementById('vincular-busca')?.value || '').toLowerCase();
  const procs = (window._processosDB || []);
  const shared = window._sharedSet || {};

  const filtrados = q
    ? procs.filter(p => (p.apelido || p.nome || '').toLowerCase().includes(q) || (p.numero || '').includes(q))
    : procs;

  const lista = document.getElementById('vincular-lista');
  if (!lista) return;

  if (!filtrados.length) {
    lista.innerHTML = `<div style="text-align:center;padding:16px;color:var(--gray-400);font-size:12px">Nenhum processo encontrado</div>`;
    return;
  }

  lista.innerHTML = filtrados.slice(0, 20).map(p => {
    const isShared = shared[p.id];
    const label    = _nomeProc(p);
    const num      = p.numero ? `<span style="color:var(--gray-400);font-size:10px">${p.numero}</span>` : '';
    const tag      = isShared ? `<span style="font-size:10px;color:#7c3aed;margin-left:4px"><i class="ti ti-handshake"></i> compartilhado</span>` : '';
    return `<button onclick="vincularTarefaProcesso('${p.id}');fecharVincularTarefa()"
      style="text-align:left;background:none;border:1px solid var(--gray-200);border-radius:8px;padding:8px 12px;cursor:pointer;width:100%;transition:background .1s"
      onmouseover="this.style.background='var(--gray-50)'" onmouseout="this.style.background='none'">
      <div style="font-size:13px;font-weight:500;color:var(--navy)">${_esc(label)}${tag}</div>
      ${num}
    </button>`;
  }).join('');
}

async function vincularTarefaProcesso(processoId, taskIdParam) {
  const taskId = taskIdParam || _vincularTaskId;
  if (!taskId) return;
  const t = _tarefasDB.find(x => x.id === taskId);
  const meuNome = window._user?.user_metadata?.full_name || window._user?.email?.split('@')[0] || '';

  const campos = { processo_id: processoId || null, updated_at: new Date().toISOString(), updated_by_nome: meuNome };

  // Já tinha nº de processo/cliente preenchido manualmente? Pergunta antes
  // de limpar — não some com o que o advogado digitou sem avisar.
  if (processoId && t && (t.numero_processo_manual || t.cliente_manual)) {
    const limpar = await _confirmar(
      'Essa tarefa já tinha número de processo e/ou cliente preenchidos manualmente. Quer limpar esses campos agora que ela foi vinculada a um processo cadastrado?',
      'Limpar dados manuais?',
      { textoOk: 'Limpar', icone: '🧹' }
    );
    if (limpar) {
      campos.numero_processo_manual = null;
      campos.cliente_manual         = null;
    }
  }

  const { error } = await _supabase.from('tarefas').update(campos).eq('id', taskId);
  if (error) { showToast('Erro ao vincular processo.', 'error'); return; }
  showToast(processoId ? 'Tarefa vinculada ao processo!' : 'Vínculo removido.', 'success');
  carregarTarefas();
}

// ── KANBAN: TAREFAS DO BANCO ──────────────────────────────────────────────

let _tarefasDB   = [];
let _quadroAtivo = null;   // null = Principal
let _quadrosDB   = [];
let _detalheId   = null;   // tarefa aberta no painel
let _procMapG    = {};     // procMap global para o painel
let _isDragging  = false;  // bloqueia click durante drag

async function carregarTarefasPrazo() {
  if (!window._user) return;
  const COLS = 'id, titulo, prazo, coluna, prioridade, processo_id, quadro_id, numero_processo_manual, cliente_manual';
  // Duas listas separadas de propósito: _tarefasPrazoDB continua só com
  // pendentes (é o que alimenta contador de prazo da semana, sino de
  // urgente/fatal e a aba de prazos do processo — mexer nela espalharia o
  // efeito pra essas telas). _tarefasConcluidasCal é só pro calendário saber
  // marcar o dia como "concluída" em vez de simplesmente sumir (antes, ao
  // concluir a tarefa ela desaparecia do calendário — igual a ter apagado).
  const [{ data: pendentes }, { data: concluidas }] = await Promise.all([
    _supabase.from('tarefas').select(COLS).not('prazo', 'is', null).neq('coluna', 'concluida'),
    _supabase.from('tarefas').select(COLS).not('prazo', 'is', null).eq('coluna', 'concluida'),
  ]);
  _tarefasPrazoDB       = pendentes  || [];
  _tarefasConcluidasCal = concluidas || [];
  _tbRedesenharSeVisivel();
  _renderAtividadeRecente();
  renderCompromissosDia();
  // Tarefa arrastada pra "Concluída" no kanban também sai do Prazos Próximos
  atualizarPrazosDash();
}

async function carregarTarefas() {
  if (!window._user) return;

  let q = _supabase.from('tarefas').select('*').order('created_at', { ascending: true });
  q = _quadroAtivo ? q.eq('quadro_id', _quadroAtivo) : q.is('quadro_id', null);

  const { data, error } = await q;
  if (!error && data) _tarefasDB = data;
  await carregarTarefasPrazo();
  atualizarBell();

  const total = _tarefasDB.length;
  const sub   = document.getElementById('tarefas-sub');
  if (sub) sub.textContent = total ? `${total} tarefa(s)` : 'Nenhuma tarefa ainda';

  const procMap = {};
  for (const p of (window._processosDB || [])) procMap[p.id] = _titleCase(p.cliente || p.apelido || p.nome || '');
  _procMapG = procMap;

  const lastSeen = localStorage.getItem('kanban_last_seen') || '0';
  const meuNome  = window._user?.user_metadata?.full_name || window._user?.email?.split('@')[0] || '';

  renderizarKanban(_tarefasDB, procMap, lastSeen, meuNome);
  atualizarBadgeTarefas();
  localStorage.setItem('kanban_last_seen', new Date().toISOString());
}

function renderizarKanban(tarefas, procMap, lastSeen, meuNome) {
  const colunas = ['a_fazer','em_andamento','revisao','concluida'];
  lastSeen  = lastSeen  || '0';
  meuNome   = meuNome   || '';

  for (const col of colunas) {
    const el    = document.getElementById('col-' + col);
    const badge = document.getElementById('col-count-' + col);
    const dot   = document.getElementById('col-dot-' + col);
    if (!el) continue;

    const itens = tarefas.filter(t => t.coluna === col);
    if (badge) badge.textContent = itens.length;

    // Dot laranja se alguma tarefa de parceiro foi atualizada desde a última visita
    const temNovo = itens.some(t =>
      t.updated_at && t.updated_at > lastSeen &&
      t.updated_by_nome && t.updated_by_nome !== meuNome
    );
    if (dot) dot.style.display = temNovo ? 'inline-block' : 'none';

    if (!itens.length) {
      el.innerHTML = `<div style="text-align:center;padding:24px 12px;color:var(--gray-400);font-size:12px;opacity:0.7">
        <i class="ti ti-inbox" style="display:block;font-size:20px;margin-bottom:6px"></i>
        Nenhuma tarefa
      </div>`;
      continue;
    }

    el.innerHTML = itens.map(t => criarCardTarefa(t, procMap || {}, lastSeen, meuNome)).join('');
  }
}

// Nível de urgência a partir do prazo fatal — dirige a cor do card inteiro:
// 15+ dias = baixo · até 10 = médio · até 5 = urgente · até 3 = fatal (mais chamativo)
// Tarefa concluída não precisa mais de alarme, mesmo com prazo vencido.
function _prazoStatus(prazo, coluna) {
  if (!prazo || coluna === 'concluida') return null;
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const data = new Date(prazo + 'T00:00:00');
  const dias = Math.round((data - hoje) / 86400000);

  let nivel;
  if (dias <= 3)       nivel = 'fatal';
  else if (dias <= 5)  nivel = 'urgente';
  else if (dias <= 10) nivel = 'medio';
  else                 nivel = 'baixo';

  let label;
  if (dias < 0)        label = 'Vencido em ' + data.toLocaleDateString('pt-BR');
  else if (dias === 0) label = 'Vence hoje';
  else                 label = `Vence em ${dias} dia${dias > 1 ? 's' : ''}`;

  return { nivel, dias, label };
}

// Tarefas que merecem aparecer no sino: prioridade "urgente" manual (de
// qualquer quadro, via _tarefasDB — só tem o quadro aberto) OU prazo em
// nível fatal/urgente (via _tarefasPrazoDB — essa sim é cross-quadro).
// Combina as duas fontes sem duplicar (Map por id).
function _tarefasParaSino() {
  const map = new Map();
  for (const t of (_tarefasDB || [])) {
    if (t.coluna !== 'concluida' && t.prioridade === 'urgente') map.set(t.id, t);
  }
  for (const t of (_tarefasPrazoDB || [])) {
    const st = _prazoStatus(t.prazo, t.coluna);
    if (st && (st.nivel === 'fatal' || st.nivel === 'urgente')) map.set(t.id, t);
  }
  return [...map.values()];
}

// DOMParser em vez de innerHTML num div: o documento gerado é inerte, então
// <img onerror> etc. não executa (a descrição pode vir de parceiro de pasta).
function _stripHtml(html) {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return (doc.body.textContent || '').trim();
}

// A descrição da tarefa é HTML do editor (negrito, listas...). Mantém só as
// tags de formatação, sem nenhum atributo — remove scripts, handlers, links.
const _TAGS_DESCRICAO = new Set(['B','STRONG','I','EM','U','UL','OL','LI','BR','DIV','P','SPAN']);
function _sanitizarDescricao(html) {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const limpar = node => {
    for (const filho of [...node.childNodes]) {
      if (filho.nodeType === Node.TEXT_NODE) continue;
      if (filho.nodeType !== Node.ELEMENT_NODE || !_TAGS_DESCRICAO.has(filho.tagName)) {
        if (filho.nodeType === Node.ELEMENT_NODE && !['SCRIPT','STYLE','IFRAME','OBJECT','EMBED','TEMPLATE'].includes(filho.tagName)) {
          filho.replaceWith(...filho.childNodes);
          limpar(node);
          return;
        }
        filho.remove();
        continue;
      }
      for (const attr of [...filho.attributes]) filho.removeAttribute(attr.name);
      limpar(filho);
    }
  };
  limpar(doc.body);
  return doc.body.innerHTML;
}

// Padrão CNJ: NNNNNNN-DD.AAAA.J.TR.OOOO — 20 dígitos no total.
// Não bloqueia (o advogado pode manter um número fora do padrão), só avisa.
function _validarNumeroProcessoCNJ(numero) {
  if (!numero || !numero.trim()) return true;
  return numero.replace(/\D/g, '').length === 20;
}

// "AREsp 3254978", "RE 567890", "HC 112233" etc. não são erro de digitação —
// é o formato tradicional (sigla + número) que STF/STJ usam antes/além do
// número único do CNJ. Reconhece o padrão pra avisar sem soar como se o
// advogado tivesse digitado errado.
const _SIGLAS_TRIBUNAL_SUPERIOR = /^(adi|adpf|adc|re|resp|aresp|hc|hd|mi|ms|ap|rcl|sl|si|ext|inq)\.?\s*\d/i;
// Só resp/aresp são exclusivos do STJ (RE/ADI/etc podem ser STF) — o link de
// busca abaixo só aparece pra esses, pra não mandar pro tribunal errado.
const _SIGLA_STJ = { test: v => !!_normalizarNumeroSTJ(v) };

// Mesma regra de lib/sync-comum.js (normalizarNumeroSTJ) e do worker.py:
// "REsp nº 2280984 / AL", "AgInt no AREsp 3.080.419/AL", "AREsp 2722519 - AL"
// → "REsp 2280984" / "AREsp 3080419" / "AREsp 2722519". Null se não for STJ.
function _normalizarNumeroSTJ(texto) {
  const s = String(texto ?? '');
  if (s.replace(/\D/g, '').length === 20) return null;
  const m = s.match(/\b(a?resp)\b\.?\s*(?:n[º°o]?\.?\s*)?(\d[\d.]*)/i);
  if (!m) return null;
  const num = m[2].replace(/\D/g, '');
  if (num.length < 5 || num.length > 8) return null;
  return `${m[1].toLowerCase() === 'aresp' ? 'AREsp' : 'REsp'} ${num}`;
}

// STJ ou STF → { tribunal, termo }. Mesma regra de lib/sync-comum.js
// (normalizarNumeroSuperior): classes do STF só as que não existem no STJ.
function _normalizarNumeroSuperior(texto) {
  const stj = _normalizarNumeroSTJ(texto);
  if (stj) return { tribunal: 'stj', termo: stj };
  const s = String(texto ?? '');
  if (s.replace(/\D/g, '').length === 20) return null;
  const m = s.match(/\b(ARE|RE|AI|Rcl|ADI|ADPF|ADC|ADO|MI)\b\.?\s*(?:n[º°o]?\.?\s*)?(\d[\d.]*)/i);
  if (!m) return null;
  const num = m[2].replace(/\D/g, '');
  if (num.length < 3 || num.length > 8) return null;
  const classe = ['ARE', 'RE', 'AI', 'Rcl', 'ADI', 'ADPF', 'ADC', 'ADO', 'MI'].find(c => c.toLowerCase() === m[1].toLowerCase());
  return { tribunal: 'stf', termo: `${classe} ${num}` };
}

// Processo do escritório que já corresponde a esse número do STJ — ainda
// como cartão provisório ou já convertido pro CNJ (numero_registro_superior).
async function _acharProcessoPorSTJ(termo) {
  const { data } = await _supabase.from('processos')
    .select('id, numero, numero_registro_superior, status')
    .eq('user_id', window._escritorioId)
    .or('numero_registro_superior.not.is.null,datajud_index.is.null');
  const achados = (data || []).filter(p =>
    _normalizarNumeroSuperior(p.numero)?.termo === termo || _normalizarNumeroSuperior(p.numero_registro_superior)?.termo === termo);
  return achados.find(p => p.status !== 'Arquivado') || achados[0] || null;
}

// Abre a consulta do STJ já preenchida pra o advogado copiar o "NÚMERO ÚNICO"
// e colar de volta (a conversão automática é a fila STJ, que roda fora da tela).
function _linkConsultaSTJ(numero) {
  return _urlConsultaSTJ(String(numero || '').trim().replace(/\s+/g, ' '));
}

function _checarNumeroProcessoManual(inputId, alertaId, contexto) {
  const input  = document.getElementById(inputId);
  const alerta = document.getElementById(alertaId);
  if (!input || !alerta) return;
  const valor  = input.value.trim();
  const valido = _validarNumeroProcessoCNJ(valor);
  alerta.style.display = valido ? 'none' : 'flex';
  if (valido) return;

  const consequencia = contexto === 'processo'
    ? 'esse processo não entra na verificação automática de movimentações.'
    : 'sem problema deixar assim, é só uma referência — não afeta a sincronização de nenhum processo.';
  const superior = contexto === 'processo' && _normalizarNumeroSuperior(valor);
  if (superior) {
    alerta.innerHTML = `<i class="ti ti-circle-check"></i> Número do ${superior.tribunal.toUpperCase()} reconhecido — a gente converte pro número único (CNJ) automaticamente e começa a acompanhar. Você não precisa fazer nada.`;
    return;
  }
  const texto = _SIGLAS_TRIBUNAL_SUPERIOR.test(valor)
    ? `Esse é o formato tradicional do STF/STJ (sigla + número) — sem o número CNJ completo (20 dígitos), ${consequencia}`
    : `Esse número não parece seguir o padrão CNJ (20 dígitos: NNNNNNN-DD.AAAA.J.TR.OOOO) — ${consequencia}`;
  const link = _SIGLA_STJ.test(valor)
    ? ` <a href="${_linkConsultaSTJ(valor)}" target="_blank" rel="noopener" style="text-decoration:underline;white-space:nowrap;font-weight:600">Buscar no STJ ↗</a>`
    : '';
  alerta.innerHTML = '<i class="ti ti-alert-triangle"></i> ' + texto + link;
}

function criarCardTarefa(t, procMap, lastSeen, meuNome) {
  const priLbl = { urgente: 'Urgente', media: 'Média', baixa: 'Baixa' };
  const lbl    = priLbl[t.prioridade] || 'Baixa';

  const procNome   = t.processo_id && procMap[t.processo_id] ? procMap[t.processo_id] : '';
  const procManual = !procNome && (t.numero_processo_manual || t.cliente_manual)
    ? [t.numero_processo_manual, t.cliente_manual].filter(Boolean).join(' — ')
    : '';

  // Com prazo definido, a cor do card é ditada pela proximidade do prazo
  // (mais urgente = mais chamativo); sem prazo, cai pra prioridade manual.
  const prazoInfo = _prazoStatus(t.prazo, t.coluna);
  const corClasse  = prazoInfo ? `tc-prazo-${prazoInfo.nivel}` : `tc-pri-${t.prioridade || 'baixa'}`;
  const prazoBadge = prazoInfo
    ? `<span class="tc-prazo-badge tc-prazo-${prazoInfo.nivel}"><i class="ti ti-calendar-due"></i> ${_esc(prazoInfo.label)}</span>`
    : '';

  const checklist  = Array.isArray(t.checklist) ? t.checklist : [];
  const checkDone  = checklist.filter(x => x.done).length;
  const checkTotal = checklist.length;
  const checkProg  = checkTotal > 0
    ? `<span class="tc-counter ${checkDone === checkTotal ? 'tc-counter-done' : ''}">
        <i class="ti ti-checkbox"></i> ${checkDone}/${checkTotal}
       </span>`
    : '';

  const descTexto = _stripHtml(t.descricao);
  const descPrev   = descTexto ? `<div class="tc-desc-preview">${_esc(descTexto)}</div>` : '';
  const counters  = [checkProg].filter(Boolean).join('');

  const atividadeNova = t.updated_by_nome && t.updated_by_nome !== (meuNome || '') &&
                        t.updated_at && t.updated_at > (lastSeen || '0');

  const foiEditada  = t.updated_at && t.created_at &&
    Math.abs(new Date(t.updated_at) - new Date(t.created_at)) > 60000;
  const editadaHint = foiEditada ? `<i class="ti ti-pencil"></i> editado ${_tempoRelativo(t.updated_at)}` : '';

  return `
    <div class="task-card ${corClasse}"
      onpointerdown="kanbanPointerDown(event,'${t.id}')"
      onclick="if(!_isDragging)abrirDetalhe('${t.id}')">

      ${atividadeNova ? '<div class="tc-dot-novo"></div>' : ''}

      <div class="tc-hover-actions">
        <button class="tc-action-btn" onclick="event.stopPropagation();abrirDetalhe('${t.id}')" title="Editar"><i class="ti ti-pencil"></i></button>
        ${!t.processo_id ? `<button class="tc-action-btn" onclick="event.stopPropagation();abrirVincularTarefa('${t.id}')" title="Vincular processo"><i class="ti ti-link"></i></button>` : ''}
        <button class="tc-action-btn tc-action-del" onclick="event.stopPropagation();excluirTarefa('${t.id}')" title="Excluir"><i class="ti ti-trash"></i></button>
      </div>

      <div class="tc-title">${_esc(t.titulo)}</div>
      ${descPrev}

      ${procNome   ? `<div class="tc-proc-tag"><i class="ti ti-briefcase"></i> ${_esc(procNome)}</div>` : ''}
      ${procManual ? `<div class="tc-proc-tag tc-proc-tag-manual"><i class="ti ti-edit"></i> ${_esc(procManual)}</div>` : ''}
      ${prazoBadge ? `<div class="tc-prazo-row">${prazoBadge}</div>` : ''}

      <div class="tc-footer">
        <span class="tc-pri-badge tc-pri-${t.prioridade || 'baixa'}">${lbl}</span>
        ${counters ? `<div class="tc-counters">${counters}</div>` : ''}
      </div>
      ${editadaHint ? `<div class="tc-editada">${editadaHint}</div>` : ''}
    </div>`;
}

// ── DRAG-AND-DROP DO KANBAN (Pointer Events) ──────────────────────────────
// Trocado de HTML5 drag nativo pra Pointer Events: nativo tinha área de
// drop pequena/instável (cards por cima da coluna) e não funciona em touch.
// Com Pointer Events a gente controla o hit-test (elementFromPoint) e o
// feedback visual por conta própria — solta em qualquer lugar da coluna,
// em mouse, trackpad ou touch.
let _dragState = null;

function kanbanPointerDown(e, taskId) {
  if (e.button !== undefined && e.button !== 0) return; // só clique esquerdo
  if (e.target.closest('.tc-hover-actions')) return;     // não intercepta os botões do card

  const card = e.currentTarget;
  const rect = card.getBoundingClientRect();
  _dragState = {
    taskId, card,
    startX: e.clientX, startY: e.clientY,
    offsetX: e.clientX - rect.left, offsetY: e.clientY - rect.top,
    width: rect.width,
    dragging: false,
    ghost: null,
  };
  document.addEventListener('pointermove', _kanbanPointerMove);
  document.addEventListener('pointerup', _kanbanPointerUp);
  document.addEventListener('pointercancel', _kanbanPointerUp);
}

function _kanbanPointerMove(e) {
  const d = _dragState;
  if (!d) return;

  if (!d.dragging) {
    if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 6) return; // limiar anti-clique
    d.dragging  = true;
    _isDragging = true;
    document.body.classList.add('kanban-dragging');
    d.card.style.opacity = '0.35';

    d.ghost = d.card.cloneNode(true);
    d.ghost.classList.add('tc-ghost');
    d.ghost.style.width = d.width + 'px';
    d.ghost.removeAttribute('onpointerdown');
    d.ghost.removeAttribute('onclick');
    document.body.appendChild(d.ghost);
  }

  d.ghost.style.left = (e.clientX - d.offsetX) + 'px';
  d.ghost.style.top  = (e.clientY - d.offsetY) + 'px';

  const alvo = document.elementFromPoint(e.clientX, e.clientY)?.closest('.task-col-body');
  document.querySelectorAll('.task-col-body.drag-over').forEach(el => { if (el !== alvo) el.classList.remove('drag-over'); });
  if (alvo) alvo.classList.add('drag-over');
}

async function _kanbanPointerUp(e) {
  const d = _dragState;
  document.removeEventListener('pointermove', _kanbanPointerMove);
  document.removeEventListener('pointerup', _kanbanPointerUp);
  document.removeEventListener('pointercancel', _kanbanPointerUp);
  _dragState = null;
  if (!d) return;

  if (!d.dragging) return; // foi só um clique — deixa o onclick do card cuidar

  const alvo = document.elementFromPoint(e.clientX, e.clientY)?.closest('.task-col-body');
  document.querySelectorAll('.task-col-body.drag-over').forEach(el => el.classList.remove('drag-over'));
  d.ghost?.remove();
  d.card.style.opacity = '';
  document.body.classList.remove('kanban-dragging');
  setTimeout(() => { _isDragging = false; }, 0); // depois do click sintético do mouseup

  if (!alvo) return;
  const coluna = alvo.id.replace('col-', '');

  const meuNome = window._user?.user_metadata?.full_name || window._user?.email?.split('@')[0] || '';
  const { error } = await _supabase
    .from('tarefas')
    .update({ coluna, updated_at: new Date().toISOString(), updated_by_nome: meuNome })
    .eq('id', d.taskId);

  if (error) { showToast('Erro ao mover tarefa.'); return; }
  carregarTarefas();
}

async function salvarTarefa() {
  const titulo         = document.getElementById('tar-titulo')?.value.trim()          || '';
  const processo       = document.getElementById('tar-processo')?.value               || '';
  const processoManual = document.getElementById('tar-processo-manual')?.value.trim() || '';
  const clienteManual  = document.getElementById('tar-cliente-manual')?.value.trim()  || '';
  const prazo          = document.getElementById('tar-prazo')?.value                  || '';
  _checarNumeroProcessoManual('tar-processo-manual', 'tar-processo-manual-alerta');
  const coluna     = document.getElementById('tar-coluna')?.value          || 'a_fazer';
  const prioridade = document.getElementById('tar-prioridade')?.value      || 'baixa';

  if (!titulo) { showToast('Preencha a descrição da tarefa.'); return; }

  // Nome digitado em Cliente sem bater com ninguém cadastrado? Pergunta antes
  // de criar a tarefa (ver _garantirClienteCadastrado) — se voltar null é pra
  // parar aqui (cancelou, ou foi completar o cadastro e salvarTarefa() será
  // chamada de novo sozinha assim que o cliente for criado).
  const clienteFinal = await _garantirClienteCadastrado(clienteManual, salvarTarefa);
  if (clienteManual && clienteFinal === null) return;

  const btn = document.getElementById('btn-salvar-tarefa');
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="ti ti-loader-2" style="animation:spin .8s linear infinite"></i> Salvando...'; }

  const meuNome = window._user?.user_metadata?.full_name || window._user?.email?.split('@')[0] || '';
  const { error } = await _supabase.from('tarefas').insert({
    user_id:                 window._escritorioId,
    titulo,
    processo_id:             processo || null,
    numero_processo_manual:  processoManual || null,
    cliente_manual:          clienteFinal || null,
    prazo:                   prazo || null,
    coluna,
    prioridade,
    updated_by_nome:  meuNome,
    updated_at:       new Date().toISOString(),
    quadro_id:        _quadroAtivo || null,
  });

  if (btn) { btn.disabled = false; btn.innerHTML = '<i class="ti ti-check"></i> Criar Tarefa'; }

  if (error) {
    showToast('Erro ao salvar tarefa: ' + error.message);
    console.error('Erro tarefa:', error);
    return;
  }

  closeModal('modal-tarefa');
  document.getElementById('tar-titulo').value = '';
  document.getElementById('tar-processo-manual').value = '';
  document.getElementById('tar-cliente-manual').value = '';
  document.getElementById('tar-prazo').value = '';
  showToast('Tarefa criada!');
  carregarTarefas();
}

async function excluirTarefa(id) {
  if (!await _confirmar('A tarefa será excluída permanentemente do quadro.', 'Excluir tarefa?', { textoOk: 'Excluir', perigo: true, icone: '✅' })) return;
  const { data, error } = await _supabase.from('tarefas').delete().eq('id', id).select('id');
  if (error) { showToast('Erro ao excluir tarefa.'); return; }
  if (!data?.length) { showToast('Você não tem permissão para excluir esta tarefa.'); return; }
  showToast('Tarefa excluída.');
  carregarTarefas();
}

// ── QUADROS (PASTAS DE TAREFAS) ─────────────────────────────────────────

async function carregarQuadros() {
  if (!window._user) return;

  const [{ data: proprios }, { data: compartilhados }] = await Promise.all([
    _supabase.from('quadros').select('*')
      .eq('escritorio_id', window._escritorioId)
      .order('created_at', { ascending: true }),
    _supabase.from('quadro_compartilhamentos').select('*, quadros(*)')
      .eq('membro_id', window._user.id).eq('status', 'aceito'),
  ]);

  _quadrosDB = [
    ...(proprios || []),
    ...(compartilhados || []).map(c => ({
      ...c.quadros,
      _compartilhado: true,
      _dono_nome: c.dono_nome,
    })),
  ];

  _renderTabsQuadros();
  _verificarConvitesQuadro();
  atualizarBadgeTarefas();
}

function _renderTabsQuadros() {
  const bar = document.getElementById('quadros-bar');
  if (!bar) return;

  const tabs = [{ id: null, nome: 'Principal' }, ..._quadrosDB].map(q => {
    const ativo = q.id === _quadroAtivo;
    const compartilhadoIcon = q._compartilhado
      ? `<i class="ti ti-users" style="font-size:10px;opacity:.7" title="Compartilhado por ${_esc(q._dono_nome || '')}"></i>`
      : '';
    const del = q.id && !q._compartilhado
      ? `<span class="qb-del" onclick="event.stopPropagation();excluirQuadro('${q.id}')" title="Excluir pasta">×</span>`
      : q.id && q._compartilhado
        ? `<span class="qb-del" onclick="event.stopPropagation();sairQuadroCompartilhado('${q.id}')" title="Sair da pasta">×</span>`
        : '';
    return `<button class="qb-tab${ativo ? ' qb-tab-ativo' : ''}" onclick="trocarQuadro(${q.id ? `'${q.id}'` : 'null'})">${compartilhadoIcon}${_esc(q.nome)}${del}</button>`;
  });

  const shareDisabled = !_quadroAtivo;
  bar.innerHTML = `
    <div class="qb-tabs">${tabs.join('')}</div>
    <div class="qb-actions">
      <button class="qb-btn-nova-tarefa" onclick="abrirNovaTarefaColuna('a_fazer')">
        <i class="ti ti-plus"></i> Nova Tarefa
      </button>
      <button class="qb-btn-add" onclick="openModal('modal-novo-quadro')">
        <i class="ti ti-folder-plus"></i> Nova pasta
      </button>
      <button class="qb-btn-share" onclick="abrirCompartilharQuadro()" ${shareDisabled ? 'disabled title="Selecione uma pasta para compartilhar"' : ''}>
        <i class="ti ti-user-plus"></i> Compartilhar
      </button>
    </div>`;
}

async function excluirQuadro(id) {
  if (!await _confirmar('Todas as tarefas desta pasta serão movidas para Principal.', 'Excluir pasta?', { textoOk: 'Excluir', perigo: true })) return;
  await _supabase.from('tarefas').update({ quadro_id: null }).eq('quadro_id', id);
  await _supabase.from('quadros').delete().eq('id', id);
  _quadrosDB = _quadrosDB.filter(q => q.id !== id);
  if (_quadroAtivo === id) _quadroAtivo = null;
  _renderTabsQuadros();
  carregarTarefas();
  showToast('Pasta excluída.');
}

async function abrirCompartilharQuadro() {
  if (!_quadroAtivo) {
    showToast('Selecione uma pasta antes de compartilhar.');
    return;
  }

  const q = _quadrosDB.find(x => x.id === _quadroAtivo);
  if (!q || q._compartilhado) {
    showToast('Só o dono da pasta pode compartilhá-la.');
    return;
  }

  document.getElementById('share-quadro-nome').textContent = q.nome;
  document.getElementById('share-user-result').innerHTML = '';
  document.getElementById('share-email-input').value = '';
  document.getElementById('share-quadro-membros').innerHTML = '<div style="color:var(--gray-400);font-size:12px">Carregando…</div>';

  openModal('modal-compartilhar-quadro');

  // Carrega quem já tem acesso
  const { data: ja } = await _supabase
    .from('quadro_compartilhamentos')
    .select('*')
    .eq('quadro_id', _quadroAtivo);

  const lista = ja?.length
    ? ja.map(c => `
        <div class="share-member">
          <i class="ti ti-user-circle" style="font-size:18px;color:var(--blue)"></i>
          <span style="flex:1">${_esc(c.membro_nome || '—')}</span>
          <span class="share-badge share-badge-${c.status}">${c.status === 'aceito' ? 'Ativo' : c.status === 'pendente' ? 'Aguardando' : 'Recusado'}</span>
          <button onclick="revogarAcessoQuadro('${c.id}')" title="Remover" style="background:none;border:none;cursor:pointer;color:var(--gray-300);font-size:14px;padding:0 2px;transition:color .15s" onmouseover="this.style.color='#dc2626'" onmouseout="this.style.color='var(--gray-300)'"><i class="ti ti-x"></i></button>
        </div>`)
        .join('')
    : `<div style="color:var(--gray-400);font-size:13px;text-align:center;padding:8px 0">Ninguém ainda</div>`;

  document.getElementById('share-quadro-membros').innerHTML = lista;
}

async function buscarUsuarioParaCompartilhar() {
  const email = document.getElementById('share-email-input')?.value.trim();
  const result = document.getElementById('share-user-result');
  if (!email || !result) return;

  result.innerHTML = `<div style="color:var(--gray-400);font-size:13px"><i class="ti ti-loader-2" style="animation:spin .8s linear infinite"></i> Buscando…</div>`;

  const { data, error } = await _supabase.rpc('buscar_usuario_quadro_por_email', { p_email: email });

  if (error) {
    result.innerHTML = `<div style="color:#dc2626;font-size:13px"><i class="ti ti-alert-circle"></i> Erro na busca: ${_esc(error.message)}.</div>`;
    return;
  }
  if (!data?.length) {
    result.innerHTML = `<div style="color:#dc2626;font-size:13px"><i class="ti ti-alert-circle"></i> Nenhum usuário encontrado com esse e-mail. O advogado precisa criar uma conta primeiro.</div>`;
    return;
  }

  const u = data[0];
  if (u.id === window._user?.id) {
    result.innerHTML = `<div style="color:#d97706;font-size:13px"><i class="ti ti-alert-triangle"></i> Você não pode convidar a si mesmo.</div>`;
    return;
  }
  result.innerHTML = `
    <div class="share-member" style="background:#f0fdf4;border:1px solid #bbf7d0">
      <i class="ti ti-user-check" style="font-size:18px;color:#16a34a"></i>
      <div style="flex:1">
        <div style="font-size:13px;font-weight:600;color:var(--navy)">${_esc(u.nome)}</div>
        <div style="font-size:11px;color:var(--gray-400)">${_esc(u.email)}</div>
      </div>
      <button class="btn-primary" style="padding:5px 14px;font-size:12px"
        onclick="enviarConviteQuadro('${u.id}','${_esc(u.nome)}')">
        <i class="ti ti-send"></i> Convidar
      </button>
    </div>`;
}

async function enviarConviteQuadro(membroId, membroNome) {
  if (!_quadroAtivo) return;
  const meuNome = window._user?.user_metadata?.full_name || window._user?.email?.split('@')[0] || 'Advogado';

  const { error } = await _supabase.from('quadro_compartilhamentos').insert({
    quadro_id:   _quadroAtivo,
    dono_id:     window._user.id,
    dono_nome:   meuNome,
    membro_id:   membroId,
    membro_nome: membroNome,
    status:      'pendente',
  });

  if (error) {
    if (error.code === '23505') showToast('Este advogado já foi convidado.');
    else showToast('Erro ao enviar convite: ' + error.message);
    return;
  }

  showToast('Convite enviado! O advogado verá ao abrir Tarefas.');
  document.getElementById('share-user-result').innerHTML =
    `<div style="color:#16a34a;font-size:13px"><i class="ti ti-check"></i> Convite enviado para ${_esc(membroNome)}.</div>`;
  abrirCompartilharQuadro(); // recarrega a lista
}

async function revogarAcessoQuadro(compartilhamentoId) {
  await _supabase.from('quadro_compartilhamentos').delete().eq('id', compartilhamentoId);
  showToast('Acesso removido.');
  abrirCompartilharQuadro();
  carregarQuadros();
}

async function sairQuadroCompartilhado(quadroId) {
  if (!await _confirmar('Você sairá desta pasta e não poderá mais ver as tarefas.', 'Sair da pasta?', { textoOk: 'Sair', perigo: true })) return;
  await _supabase.from('quadro_compartilhamentos')
    .delete()
    .eq('quadro_id', quadroId)
    .eq('membro_id', window._user.id);
  if (_quadroAtivo === quadroId) _quadroAtivo = null;
  showToast('Você saiu da pasta.');
  carregarQuadros();
  carregarTarefas();
}

async function _verificarConvitesQuadro() {
  const { data } = await _supabase
    .from('quadro_compartilhamentos')
    .select('*, quadros(nome)')
    .eq('membro_id', window._user.id)
    .eq('status', 'pendente');

  const banner = document.getElementById('quadro-convites-banner');
  if (!banner) return;
  if (!data?.length) { banner.style.display = 'none'; return; }

  banner.style.display = 'block';
  banner.innerHTML = data.map(c => `
    <div class="qc-invite">
      <div class="qc-invite-info">
        <i class="ti ti-folder-share" style="font-size:16px;color:var(--blue)"></i>
        <div>
          <strong>${_esc(c.dono_nome)}</strong> convidou você para a pasta
          <strong>"${_esc(c.quadros?.nome || 'sem nome')}"</strong>
        </div>
      </div>
      <div class="qc-invite-actions">
        <button class="qc-btn-aceitar" onclick="responderConviteQuadro('${c.id}','aceito')">Aceitar</button>
        <button class="qc-btn-recusar" onclick="responderConviteQuadro('${c.id}','recusado')">Recusar</button>
      </div>
    </div>`).join('');
}

async function responderConviteQuadro(id, status) {
  await _supabase.from('quadro_compartilhamentos').update({ status }).eq('id', id);
  showToast(status === 'aceito' ? 'Pasta aceita! Já aparece nas suas abas.' : 'Convite recusado.');
  carregarQuadros();
  if (status === 'aceito') carregarTarefas();
}

function abrirNovaTarefaColuna(coluna) {
  openModal('modal-tarefa');
  const sel = document.getElementById('tar-coluna');
  if (sel) sel.value = coluna || 'a_fazer';
}

function trocarQuadro(id) {
  _quadroAtivo = id || null;
  _renderTabsQuadros();
  carregarTarefas();
}

async function criarQuadro() {
  const nome = document.getElementById('quadro-nome-input')?.value.trim();
  if (!nome) { showToast('Digite um nome para a pasta.'); return; }

  const { data, error } = await _supabase.from('quadros').insert({
    escritorio_id: window._escritorioId,
    nome,
  }).select().single();

  if (error) { showToast('Erro ao criar pasta: ' + error.message); return; }

  closeModal('modal-novo-quadro');
  document.getElementById('quadro-nome-input').value = '';
  _quadrosDB.push(data);
  _quadroAtivo = data.id;
  _renderTabsQuadros();
  carregarTarefas();
  showToast('Pasta criada!');
}

// ── PAINEL DETALHE TAREFA ────────────────────────────────────────────────

let _checklistAtual = [];

function _uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
}

function execFormatCmd(cmd) {
  document.execCommand(cmd, false, null);
}

// Barra flutuante de formatação — aparece ao selecionar texto no editor
document.addEventListener('selectionchange', function () {
  const toolbar = document.getElementById('tp-float-toolbar');
  if (!toolbar) return;

  const sel    = window.getSelection();
  const editor = document.getElementById('tp-descricao');

  if (!sel || sel.isCollapsed || !sel.toString().trim() || !editor) {
    toolbar.style.display = 'none';
    return;
  }

  const range = sel.getRangeAt(0);
  if (!editor.contains(range.commonAncestorContainer)) {
    toolbar.style.display = 'none';
    return;
  }

  const rect = range.getBoundingClientRect();
  toolbar.style.display = 'flex';
  // Posiciona acima da seleção, centralizado
  const tw = toolbar.offsetWidth || 220;
  let left = rect.left + rect.width / 2 - tw / 2;
  left = Math.max(8, Math.min(left, window.innerWidth - tw - 8));
  toolbar.style.left = left + 'px';
  toolbar.style.top  = (rect.top + window.scrollY - 48) + 'px';
});

function focarAddItem() {
  document.getElementById('tp-add-item-row').style.display = 'block';
  document.getElementById('tp-new-item').focus();
}

function cancelarAddItem() {
  const row = document.getElementById('tp-add-item-row');
  if (row) row.style.display = 'none';
  const input = document.getElementById('tp-new-item');
  if (input) input.value = '';
}

// Abre uma tarefa específica vinda de fora do Kanban (sino, calendário, aba
// Prazos do processo, dashboard) — troca de quadro se a tarefa não estiver
// no quadro atualmente aberto, porque abrirDetalhe só acha em _tarefasDB
// (que é escopado ao _quadroAtivo).
async function abrirTarefaPorId(taskId, quadroId) {
  showPage('tarefas');
  const alvo = quadroId || null;
  if (_quadroAtivo !== alvo) {
    _quadroAtivo = alvo;
    _renderTabsQuadros();
    await carregarTarefas();
  }
  abrirDetalhe(taskId);
}

function abrirDetalhe(id) {
  const t = _tarefasDB.find(x => x.id === id);
  if (!t) return;
  _detalheId = id;
  _checklistAtual = Array.isArray(t.checklist) ? JSON.parse(JSON.stringify(t.checklist)) : [];

  // Título editável
  const tituloEl = document.getElementById('tp-titulo');
  if (tituloEl) { tituloEl.value = t.titulo; tituloEl.style.height = 'auto'; }

  // Meta chips
  const priLbl  = { urgente: '🔴 Urgente', media: '🟡 Média', baixa: '⚪ Baixa' };
  const colLbl  = { a_fazer: 'A fazer', em_andamento: 'Em andamento', revisao: 'Revisão', concluida: 'Concluída' };
  const partes  = [];
  if (t.prioridade) partes.push(priLbl[t.prioridade] || t.prioridade);
  if (t.coluna)     partes.push(colLbl[t.coluna] || t.coluna);
  document.getElementById('tp-meta').innerHTML = partes.map(p => `<span class="tp-meta-chip">${p}</span>`).join('');

  // Processo
  const procDiv = document.getElementById('tp-proc');
  if (t.processo_id && _procMapG[t.processo_id]) {
    document.getElementById('tp-proc-label').textContent = _procMapG[t.processo_id];
    procDiv.style.display = 'flex';
  } else {
    procDiv.style.display = 'none';
  }

  // Prazo fatal + processo/cliente manual
  const prazoEl = document.getElementById('tp-prazo');
  if (prazoEl) prazoEl.value = t.prazo || '';
  const procManualEl = document.getElementById('tp-processo-manual');
  if (procManualEl) procManualEl.value = t.numero_processo_manual || '';
  const clienteManualEl = document.getElementById('tp-cliente-manual');
  if (clienteManualEl) clienteManualEl.value = t.cliente_manual || '';
  _atualizarPrazoAlerta(t.prazo, t.coluna);
  _atualizarDatasPainel(t);

  // Descrição (contenteditable)
  const descEl = document.getElementById('tp-descricao');
  if (descEl) descEl.innerHTML = _sanitizarDescricao(t.descricao);

  // Checklist
  _renderChecklist();
  cancelarAddItem();

  // Comentários
  carregarComentarios(id);

  // Scroll topo
  const body = document.getElementById('mtd-body');
  if (body) body.scrollTop = 0;

  openModal('modal-tarefa-detalhe');

  // Auto-resize título após modal ficar visível (display:none bloqueia scrollHeight)
  requestAnimationFrame(() => {
    const tEl = document.getElementById('tp-titulo');
    if (tEl) { tEl.style.height = 'auto'; tEl.style.height = tEl.scrollHeight + 'px'; }
  });
}

// Título, descrição, prazo e processo/cliente manual só gravam quando o
// usuário clica em Salvar — checklist e comentários continuam instantâneos
// (são ações de lista, não campos de texto que se editam e confirmam).
// Lê os campos editáveis por Salvar (título/descrição/prazo/processo-cliente
// manual) direto do DOM do painel — usado tanto pra salvar quanto pra
// detectar alterações não salvas ao fechar.
function _lerCamposTarefaDetalhe() {
  const descEl = document.getElementById('tp-descricao');
  const vazia  = descEl && !descEl.textContent.trim();
  return {
    titulo:    document.getElementById('tp-titulo')?.value.trim() || '',
    descricao: descEl ? (vazia ? '' : descEl.innerHTML.trim()) : '',
    prazo:     document.getElementById('tp-prazo')?.value || null,
    numero_processo_manual: document.getElementById('tp-processo-manual')?.value.trim() || null,
    cliente_manual:         document.getElementById('tp-cliente-manual')?.value.trim()  || null,
  };
}

function _temAlteracoesTarefaDetalhe() {
  const t = _tarefasDB.find(x => x.id === _detalheId);
  if (!t) return false;
  const atual = _lerCamposTarefaDetalhe();
  const salvo = { ...t, descricao: _sanitizarDescricao(t.descricao).trim() };
  return Object.keys(atual).some(k => atual[k] !== (salvo[k] ?? (k === 'titulo' || k === 'descricao' ? '' : null)));
}

async function salvarTarefaDetalhe() {
  const id = _detalheId;
  if (!id) return;

  const { titulo, descricao, prazo, numero_processo_manual: numeroProcManual, cliente_manual: clienteManual } = _lerCamposTarefaDetalhe();
  if (!titulo) { showToast('O título não pode ficar vazio.'); return; }
  _checarNumeroProcessoManual('tp-processo-manual', 'tp-processo-manual-alerta');

  const clienteFinal = await _garantirClienteCadastrado(clienteManual, salvarTarefaDetalhe);
  if (clienteManual && clienteFinal === null) return;

  const btn = document.getElementById('btn-salvar-tarefa-detalhe');
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="ti ti-loader-2" style="animation:spin .8s linear infinite"></i> Salvando...'; }

  const meuNome = window._user?.user_metadata?.full_name || window._user?.email?.split('@')[0] || '';
  const agora   = new Date().toISOString();
  const campos  = {
    titulo, descricao, prazo,
    numero_processo_manual: numeroProcManual,
    cliente_manual:         clienteFinal,
    updated_at:      agora,
    updated_by_nome: meuNome,
  };
  const { error } = await _supabase.from('tarefas').update(campos).eq('id', id);

  if (btn) { btn.disabled = false; btn.innerHTML = '<i class="ti ti-check"></i> Salvar'; }
  if (error) { console.error('salvarTarefaDetalhe:', error); showToast('Erro ao salvar.'); return; }

  const t = _tarefasDB.find(x => x.id === id);
  if (t) {
    Object.assign(t, campos);
    renderizarKanban(_tarefasDB, _procMapG, localStorage.getItem('kanban_last_seen') || '0', '');
    _atualizarPrazoAlerta(prazo, t.coluna);
    _atualizarDatasPainel(t);
  }
  showToast('Tarefa salva!');
}

function _fmtDataHora(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return d.toLocaleDateString('pt-BR') + ' às ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

// Mostra quando a tarefa foi criada e, se já foi editada depois (diferença
// maior que 1 min pra não repetir a mesma hora da criação), por quem e quando.
function _atualizarDatasPainel(t) {
  const el = document.getElementById('tp-datas');
  if (!el) return;
  const partes = [];
  if (t.created_at) partes.push(`Criada em ${_fmtDataHora(t.created_at)}`);
  const editada = t.updated_at && t.created_at &&
    Math.abs(new Date(t.updated_at) - new Date(t.created_at)) > 60000;
  if (editada) {
    partes.push(`Editada ${_tempoRelativo(t.updated_at)}${t.updated_by_nome ? ' por ' + t.updated_by_nome : ''} — ${_fmtDataHora(t.updated_at)}`);
  }
  el.innerHTML = partes.map(p => `<div>${_esc(p)}</div>`).join('');
}

function _atualizarPrazoAlerta(prazo, coluna) {
  const el = document.getElementById('tp-prazo-alerta');
  if (!el) return;
  const info = _prazoStatus(prazo, coluna);
  if (!info || (info.nivel !== 'urgente' && info.nivel !== 'fatal')) { el.style.display = 'none'; return; }
  el.textContent   = info.label;
  el.className     = 'tp-prazo-alerta ' + info.nivel;
  el.style.display = 'inline-block';
}

function _renderChecklist() {
  const container = document.getElementById('tp-checklist-items');
  const prog      = document.getElementById('tp-checklist-prog');
  const bar       = document.getElementById('tp-check-bar');
  const barWrap   = document.getElementById('tp-check-progress-wrap');
  if (!container) return;

  const done  = _checklistAtual.filter(x => x.done).length;
  const total = _checklistAtual.length;
  const pct   = total > 0 ? Math.round((done / total) * 100) : 0;

  if (prog) prog.textContent = total > 0 ? `${done}/${total}` : '';
  if (bar)  bar.style.width  = pct + '%';
  if (barWrap) barWrap.style.display = total > 0 ? 'block' : 'none';

  if (!total) { container.innerHTML = ''; return; }

  container.innerHTML = _checklistAtual.map(item => `
    <div class="tp-check-item ${item.done ? 'done' : ''}">
      <input type="checkbox" class="tp-check-box" ${item.done ? 'checked' : ''}
        onchange="toggleItemChecklist('${item.id}')">
      <span class="tp-check-text">${_esc(item.texto)}</span>
      <button class="tp-check-del" onclick="removerItemChecklist('${item.id}')">
        <i class="ti ti-trash" style="font-size:12px"></i>
      </button>
    </div>`).join('');
}

async function _salvarChecklist() {
  if (!_detalheId) return;
  const meuNome = window._user?.user_metadata?.full_name || window._user?.email?.split('@')[0] || '';
  const agora   = new Date().toISOString();
  const { error } = await _supabase.from('tarefas')
    .update({ checklist: _checklistAtual, updated_at: agora, updated_by_nome: meuNome }).eq('id', _detalheId);
  if (!error) {
    const t = _tarefasDB.find(x => x.id === _detalheId);
    if (t) {
      t.checklist        = JSON.parse(JSON.stringify(_checklistAtual));
      t.updated_at        = agora;
      t.updated_by_nome   = meuNome;
      _atualizarDatasPainel(t);
    }
    renderizarKanban(_tarefasDB, _procMapG, localStorage.getItem('kanban_last_seen') || '0', '');
  }
}

async function adicionarItemChecklist() {
  const input = document.getElementById('tp-new-item');
  const texto = input?.value.trim();
  if (!texto || !_detalheId) return;
  _checklistAtual.push({ id: _uid(), texto, done: false });
  if (input) input.value = '';
  _renderChecklist();
  await _salvarChecklist();
  // Mantém o campo aberto para adicionar mais itens
  document.getElementById('tp-new-item')?.focus();
}

async function toggleItemChecklist(itemId) {
  const item = _checklistAtual.find(x => x.id === itemId);
  if (!item) return;
  item.done = !item.done;
  _renderChecklist();
  await _salvarChecklist();
}

async function removerItemChecklist(itemId) {
  _checklistAtual = _checklistAtual.filter(x => x.id !== itemId);
  _renderChecklist();
  await _salvarChecklist();
}

async function fecharDetalhe() {
  if (_detalheId && _temAlteracoesTarefaDetalhe()) {
    const ok = await _confirmar(
      'Você tem alterações não salvas nesta tarefa. Fechar mesmo assim?',
      'Descartar alterações?',
      { textoOk: 'Descartar', perigo: true, icone: '⚠️' }
    );
    if (!ok) return;
  }
  _detalheId = null;
  closeModal('modal-tarefa-detalhe');
}

async function tdVerProcesso() {
  const t = _tarefasDB.find(x => x.id === _detalheId);
  if (!t?.processo_id) return;
  await fecharDetalhe();
  if (_detalheId) return; // usuário cancelou o fechamento (alterações não salvas)
  const proc = (window._processosDB || []).find(p => p.id === t.processo_id);
  if (proc) popularDetalhe(proc);
}

async function tdDesvincularProcesso() {
  if (!_detalheId) return;
  const ok = await _confirmar(
    'A tarefa vai deixar de aparecer nos prazos e no calendário deste processo. Continuar?',
    'Remover vínculo?',
    { textoOk: 'Remover', perigo: true, icone: '⚠️' }
  );
  if (!ok) return;
  await vincularTarefaProcesso(null, _detalheId);
  const procDiv = document.getElementById('tp-proc');
  if (procDiv) procDiv.style.display = 'none';
}

async function carregarComentarios(tarefaId) {
  const { data } = await _supabase
    .from('tarefa_comentarios')
    .select('*')
    .eq('tarefa_id', tarefaId)
    .order('created_at', { ascending: true });

  const lista = document.getElementById('tp-comments');
  if (!lista) return;

  if (!data || !data.length) {
    lista.innerHTML = `<div class="tp-comments-empty">Nenhum comentário ainda. Seja o primeiro!</div>`;
    return;
  }

  const meuId = window._user?.id;
  lista.innerHTML = data.map(c => {
    const meu = c.user_id === meuId;
    const dt  = new Date(c.created_at).toLocaleString('pt-BR', { day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' });
    return `<div class="tp-comment${meu ? ' tp-comment-mine' : ''}">
      <div class="tp-comment-author">${_esc(c.autor_nome || 'Usuário')} <span class="tp-comment-time">${dt}</span></div>
      <div class="tp-comment-text">${_esc(c.texto).replace(/\n/g, '<br>')}</div>
    </div>`;
  }).join('');

  lista.scrollTop = lista.scrollHeight;
}

async function enviarComentario() {
  if (!_detalheId) return;
  const input = document.getElementById('tp-comment-input');
  const texto = input?.value.trim();
  if (!texto) return;

  const meuNome = window._user?.user_metadata?.full_name || window._user?.email?.split('@')[0] || 'Usuário';
  const { error } = await _supabase.from('tarefa_comentarios').insert({
    tarefa_id:  _detalheId,
    user_id:    window._user.id,
    autor_nome: meuNome,
    texto,
  });

  if (error) { showToast('Erro ao enviar comentário.'); return; }
  if (input) input.value = '';
  carregarComentarios(_detalheId);
}

// ── IMPORTAÇÃO COM MERGE INTELIGENTE ─────────────────────────────────────

// Deriva o nome do tribunal a partir do índice de busca do DataJud (ex:
// "api_publica_tjdft" -> "TJDFT") quando a resposta não trouxe o campo
// "tribunal" — pra sempre tentar preencher esse dado, mesmo que faltando.
function _extrairTribunalDeIndex(datajudIndex) {
  if (!datajudIndex) return null;
  const m = datajudIndex.match(/api_publica_(.+)$/);
  return m ? m[1].toUpperCase().replace(/-/g, '') : null;
}

async function _importarComMerge(d) {
  const movs   = d.movimentos || [];
  const numero = _numeroCNJ(d.numero);   // padrão único de cadastro

  // Verifica se processo já existe
  const { data: existente } = await _supabase
    .from('processos')
    .select('id,apelido,cliente,notas_manuais,movimentos_recentes,movimentos_hash,tribunal')
    .eq('user_id', window._escritorioId)
    .eq('numero', numero)
    .maybeSingle();

  if (existente) {
    // Mescla: atualiza dados do tribunal, preserva dados do advogado. O
    // histórico é somado (_mesclarHistorico), nunca trocado: antes a lista que
    // chegou substituía a salva e sumiam as publicações do DJEN e os andamentos
    // do PJe/e-SAJ. O hash representa só o DataJud — sem DataJud novo, fica o salvo.
    const movsDatajud = movs.filter(m => !_ehMovDJEN(m) && !_ehMovPJe(m));
    const updates = {
      ...(movsDatajud.length ? { movimentos_hash: movsDatajud.slice(0, 6).map(m => m.data + m.nome).join('|') } : {}),
      ultima_verificacao:   new Date().toISOString(),
      notificacao_pendente: false, // merge manual nunca gera notificação
      email_pendente:       false,
      novos_movimentos:     null,
    };
    const tribunalDerivado = d.tribunal || _extrairTribunalDeIndex(d._datajudIndex);
    // Só sobrescreve um tribunal já preenchido manualmente se o novo veio
    // direto da resposta do DataJud (não o fallback derivado do índice).
    if (tribunalDerivado && (d.tribunal || !existente.tribunal)) updates.tribunal = tribunalDerivado;
    if (d.orgaoJulgador)   updates.orgao_julgador  = d.orgaoJulgador;
    if (d.classe)          updates.classe           = _tituloProcesso(d.classe);
    if (d.dataAjuizamento) updates.data_ajuizamento = d.dataAjuizamento;
    if (d._datajudIndex)   updates.datajud_index   = d._datajudIndex;
    if (d.grau)            updates.grau            = d.grau;
    if (d.nivelSigilo != null) updates.nivel_sigilo = d.nivelSigilo;

    // Relê o histórico na hora de gravar: o robô pode ter salvo uma publicação
    // entre a leitura acima e aqui.
    const r = await _gravarComNovidades(existente.id, fresco => ({
      upd: { ...updates, movimentos_recentes: _mesclarHistorico(fresco.movimentos_recentes, movs, numero) },
    }));
    if (r.erro || !r.gravado) return { status: 'erro', error: r.erro || { message: 'Não gravou.' } };
    return { status: 'mesclado' };
  }

  // Processo novo
  const clientePart = (d.partes || []).find(p => /autor|requerente|reclamante/i.test(p.tipo));
  // upsert (não insert) — evita duplicar se duas chamadas concorrentes (ex: duplo clique
  // no "Importar selecionados") passarem pela checagem acima ao mesmo tempo
  const { error } = await _supabase.from('processos').upsert({
    user_id:             window._escritorioId,
    numero,
    nome:                _tituloProcesso(d.classe) || numero || '',
    cliente:             clientePart?.nome    || '',
    area:                _detectarArea({ tribunal: d.tribunal || _extrairTribunalDeIndex(d._datajudIndex), classe: d.classe,
                                         orgao: d.orgaoJulgador, assuntos: d.assuntos, numero }),
    tribunal:            d.tribunal || _extrairTribunalDeIndex(d._datajudIndex) || '',
    parte_contraria:     '',
    // Sem índice o processo fica fora da fila — deriva do número como o servidor faz
    datajud_index:       d._datajudIndex      || _indiceDoNumero(numero),
    classe:              _tituloProcesso(d.classe) || null,
    orgao_julgador:      d.orgaoJulgador      || null,
    data_ajuizamento:    d.dataAjuizamento    || null,
    grau:                d.grau               || null,
    nivel_sigilo:        d.nivelSigilo ?? null,
    movimentos_recentes:  movs.length ? movs  : null,
    movimentos_hash:      movs.length ? movs.slice(0, 6).map(m => m.data + m.nome).join('|') : null,
    notificacao_pendente: false, // importação nunca gera notificação
    ultima_verificacao:  movs.length ? new Date().toISOString() : null,
  }, { onConflict: 'user_id,numero' });
  if (error) return { status: 'erro', error };
  window.mpTrack?.('process_added', { method: 'tribunal', total_processos: (window._processosDB?.length || 0) + 1 });
  return { status: 'importado' };
}

// ── IMPORTAÇÃO EM LOTE ────────────────────────────────────────────────────

let _loteResultados = [];

function renderizarLoteResultados() {
  const wrap = document.getElementById('lote-resultados');
  if (!wrap) return;

  const icons = {
    buscando:       `<i class="ti ti-loader-2" style="animation:spin .8s linear infinite;color:var(--gray-400);font-size:15px"></i>`,
    encontrado:     `<i class="ti ti-circle-check" style="color:var(--green);font-size:15px"></i>`,
    nao_encontrado: `<i class="ti ti-circle-x" style="color:var(--red);font-size:15px"></i>`,
    erro:           `<i class="ti ti-alert-triangle" style="color:var(--amber);font-size:15px"></i>`,
    na_fila_stj:    `<i class="ti ti-clock" style="color:var(--gray-400);font-size:15px"></i>`,
  };
  const bgs = {
    buscando:       'var(--gray-50)',
    encontrado:     'var(--green-light)',
    nao_encontrado: 'var(--red-light)',
    erro:           'var(--amber-light)',
    na_fila_stj:    'var(--gray-50)',
  };

  wrap.innerHTML = _loteResultados.map((r, i) => {
    const isFound = r.status === 'encontrado';
    const jaExiste = !!r.jaExiste;
    const sublabel = {
      buscando:       'Buscando...',
      encontrado:     (jaExiste ? '↻ Já cadastrado · ' : '') + (r.data?.classe || r.data?.tribunal || 'Encontrado'),
      nao_encontrado: 'Não localizado',
      erro:           'Erro de conexão',
      na_fila_stj:    'Na fila do STJ — você será avisado quando for resolvido',
    }[r.status] || r.status;

    const bg = r.status === 'encontrado'
      ? (jaExiste ? '#f0fdf4' : 'var(--green-light)')
      : (bgs[r.status] || 'var(--gray-50)');

    return `
      <div style="display:flex;align-items:center;gap:10px;padding:8px 12px;border-radius:8px;border:1px solid var(--gray-200);background:${bg}">
        ${isFound
          ? `<input type="checkbox" ${r.selecionado ? 'checked' : ''}
               onchange="_loteResultados[${i}].selecionado=this.checked;atualizarLoteLabel()"
               style="width:14px;height:14px;cursor:pointer;flex-shrink:0;accent-color:var(--navy)">`
          : `<div style="width:14px;flex-shrink:0"></div>`}
        <div style="flex:1;min-width:0;overflow:hidden">
          <div style="font-size:12px;font-weight:600;font-family:monospace;color:var(--navy);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${r.numero}</div>
          <div style="font-size:11px;color:var(--gray-600);margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${sublabel}</div>
        </div>
        <div style="flex-shrink:0">${icons[r.status] || ''}</div>
      </div>`;
  }).join('');
}

function atualizarLoteLabel() {
  const encontrados    = _loteResultados.filter(r => r.status === 'encontrado').length;
  const selecionados   = _loteResultados.filter(r => r.selecionado && r.status === 'encontrado').length;
  const naoEncontrados = _loteResultados.filter(r => r.status === 'nao_encontrado').length;
  const label = document.getElementById('lote-importar-label');
  if (!label) return;
  const jaExistentes = _loteResultados.filter(r => r.status === 'encontrado' && r.jaExiste && r.selecionado).length;
  label.textContent = `${selecionados} de ${encontrados} selecionado(s)`;
  if (jaExistentes)   label.textContent += ` (${jaExistentes} serão mesclados)`;
  if (naoEncontrados) label.textContent += ` · ${naoEncontrados} não localizado(s)`;
}

function loteToggleTodos() {
  const encontrados = _loteResultados.filter(r => r.status === 'encontrado');
  const algumDesmarcado = encontrados.some(r => !r.selecionado);
  encontrados.forEach(r => { r.selecionado = algumDesmarcado; });
  renderizarLoteResultados();
  atualizarLoteLabel();
}

async function importarLoteSelecionados() {
  if (!_exigirCadastroCompleto()) return;
  const selecionados = _loteResultados.filter(r => r.selecionado && r.status === 'encontrado' && r.data);
  if (!selecionados.length) { showToast('Selecione pelo menos um processo.'); return; }

  const btn = document.querySelector('#lote-importar-wrap .btn-primary');
  if (btn) { btn.disabled = true; btn.innerHTML = `<i class="ti ti-loader-2" style="animation:spin .8s linear infinite"></i> Processando ${selecionados.length}...`; }

  let importados = 0;
  let mesclados  = 0;
  let erros      = 0;

  for (const r of selecionados) {
    const result = await _importarComMerge(r.data);
    if (result.status === 'importado')     importados++;
    else if (result.status === 'mesclado') mesclados++;
    else { erros++; console.error('Erro ao importar', r.numero, result.error); }
  }

  if (btn) { btn.disabled = false; btn.innerHTML = '<i class="ti ti-cloud-download"></i> Importar selecionados'; }

  closeModal('modal-busca-tribunal');

  const partes = [];
  if (importados) partes.push(`${importados} importado(s)`);
  if (mesclados)  partes.push(`${mesclados} atualizado(s) e mesclado(s)`);
  if (erros)      partes.push(`${erros} com falha`);
  showToast(partes.length ? partes.join(' · ') + '.' : 'Nenhum processo importado.');
  carregarProcessos();
}

// ── PROCESSOS DESCOBERTOS (OAB) ──────────────────────────────────────────────
// Processos que o cron diário encontrou na OAB do advogado e que ainda não
// foram cadastrados. Ele decide importar (via _importarComMerge) ou ignorar;
// uma vez decidido, o backend nunca mais retorna aquele item.

let _descobertosCache = [];


async function carregarDescobertos() {
  try {
    const { data: { session } } = await _supabase.auth.getSession();
    if (!session) return;
    const r = await fetch('/api/processos-descobertos', {
      headers: { 'Authorization': `Bearer ${session.access_token}` },
    });
    if (!r.ok) return;
    const { descobertos } = await r.json();
    _descobertosCache = descobertos || [];
    _atualizarBannerDescobertos();
  } catch (_) {}
}

// Achados em publicação antiga (scan de 1 ano) não são "novos" — contados à parte.
function _atualizarBannerDescobertos() {
  const banner = document.getElementById('descobertos-banner');
  if (!banner) return;
  const hist  = _descobertosCache.filter(d => d.dados?._historico).length;
  const novos = _descobertosCache.length - hist;
  if (!_descobertosCache.length) { banner.style.display = 'none'; return; }
  document.getElementById('descobertos-banner-texto').textContent = novos
    ? `Intimação recente em ${novos} processo(s) fora do seu painel` + (hist ? ` · ${hist} com publicação no último ano` : '')
    : `${hist} processo(s) com sua OAB no DJEN no último ano ainda não cadastrados`;
  banner.style.display = 'flex';
}

// ── SCAN DE 1 ANO NO DJEN ────────────────────────────────────────────────────
// Uma vez por OAB, no navegador: o limite de 20 consultas/min do DJEN é por IP,
// então cada advogado usa a própria cota em vez de travar o scan diário do
// servidor. Cada página vai pra ?tipo=historico_oab, que grava em silêncio.
// O progresso fica no user_metadata (historico_djen): fechou a aba no meio,
// continua da mesma página na próxima abertura.
let _scanHistoricoRodando = false;

// A busca por OAB/nome que o advogado faz na tela usa a mesma cota do DJEN
// (mesmo IP). Enquanto ela roda, o scan de 1 ano espera — a busca pedida
// por ele tem prioridade e não pode falhar por causa do scan.
let _djenUsoManual = 0;
function _marcarUsoDjen() { _djenUsoManual = Date.now(); }

async function _scanHistoricoDjen() {
  if (_scanHistoricoRodando || window._isColaborador || window._acessoRestrito || window._cadastroIncompleto) return;
  const meta   = window._user?.user_metadata || {};
  const estado = { ...(meta.historico_djen || {}) };
  const faltam = window._oabsValidas(meta.oab).map(o => `${o.uf}${o.num}`).filter(c => !estado[c]?.concluido);
  if (!faltam.length) return;
  // Duas abas abertas não fazem o mesmo scan em dobro
  try { if (Date.now() - (+localStorage.getItem('scanHistoricoDjen') || 0) < 120000) return; } catch (_) {}
  const travar = () => { try { localStorage.setItem('scanHistoricoDjen', String(Date.now())); } catch (_) {} };
  _scanHistoricoRodando = true;
  travar();

  const espera = ms => new Promise(r => setTimeout(r, ms));
  const salvar = async () => {
    const { data } = await _supabase.auth.updateUser({ data: { historico_djen: estado } });
    if (data?.user) window._user = data.user;
  };
  const dia = deltaDias => new Date(Date.now() - 3 * 3600e3 + deltaDias * 86400e3).toISOString().slice(0, 10);
  let novas = 0;
  // Falha deixa rastro no user_metadata (consultável / futuro painel admin) e
  // conta tentativas — antes o scan só parava, sem dizer por quê, pra sempre.
  const falhou = async (chave, motivo) => {
    const e = estado[chave];
    e.falhas = (e.falhas || 0) + 1;
    e.ultimo_erro = String(motivo).slice(0, 150);
    e.ultimo_erro_em = new Date().toISOString();
    await salvar().catch(() => {});
  };

  try {
    for (const chave of faltam) {
      const e = estado[chave] = estado[chave] || { ini: dia(-365), fim: dia(0), pagina: 1 };
      while (true) {
        while (Date.now() - _djenUsoManual < 60000) { travar(); await espera(5000); }
        let json = null;
        for (const pausa of [0, 15000, 30000]) {
          if (pausa) await espera(pausa);
          try {
            const r = await fetch(`${DJEN_API}?` + new URLSearchParams({
              numeroOab: chave.slice(2), ufOab: chave.slice(0, 2),
              dataDisponibilizacaoInicio: e.ini, dataDisponibilizacaoFim: e.fim,
              pagina: e.pagina, itensPorPagina: 100,
            }));
            if (r.ok) { json = await r.json(); break; }
            if (r.status !== 429 && r.status < 500) break;
          } catch (_) {}
        }
        if (!json) { await falhou(chave, 'DJEN fora do ar ou no limite de consultas'); return; }   // continua na próxima abertura

        const paginas = Math.max(1, Math.ceil((json.count || 0) / 100));
        _progressoHistorico(`Buscando suas publicações do último ano no DJEN… ${Math.min(e.pagina, paginas)}/${paginas}`);
        const itens = json.items || [];
        if (itens.length) {
          const { data: { session } } = await _supabase.auth.getSession();
          const r = await fetch('/api/cron/sincronizar?tipo=historico_oab', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
            body: JSON.stringify({ oab: chave, itens: itens.map(it => ({ ...it, texto: String(it.texto || '').slice(0, 5000), destinatarioadvogados: undefined })) }),
          });
          if (!r.ok) { await falhou(chave, `Servidor respondeu ${r.status} na página ${e.pagina}`); return; }
          novas += (await r.json()).sugestoesNovas || 0;
        }
        travar();
        if (itens.length < 100 || e.pagina >= paginas) break;
        e.pagina++;
        await salvar();
        await espera(6000);   // ~10/min: metade da cota, sobra pra uma busca dele
      }
      e.concluido = new Date().toISOString();
      delete e.ultimo_erro; delete e.ultimo_erro_em;
      await salvar();
    }
  } catch (err) {
    const aberta = faltam.find(c => !estado[c]?.concluido);
    if (aberta) await falhou(aberta, err?.message || err);
  } finally {
    _scanHistoricoRodando = false;
    _progressoHistorico(null);
    if (novas) {
      await carregarDescobertos();
      showToast(`${novas} processo(s) com sua OAB no último ano. Veja no aviso em Meus Processos.`, 'success');
    }
  }
}

function _progressoHistorico(texto) {
  let el = document.getElementById('progresso-historico-djen');
  if (!texto) { el?.remove(); return; }
  if (!el) {
    el = document.createElement('div');
    el.id = 'progresso-historico-djen';
    el.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:900;max-width:calc(100vw - 32px);display:flex;align-items:center;gap:8px;padding:8px 12px;background:var(--white,#fff);border:1px solid var(--gray-200);border-radius:var(--radius);box-shadow:0 4px 14px rgba(0,0,0,.08);font-size:12px;color:var(--gray-600)';
    document.body.appendChild(el);
  }
  el.innerHTML = `<i class="ti ti-loader-2" style="animation:spin 1s linear infinite"></i><span></span>`;
  el.lastChild.textContent = texto;
}

// ── AVISOS DA FILA STJ ───────────────────────────────────────────────────────
// Processo importado/mesclado automaticamente a partir de um número do STJ
// resolvido pelo worker local (fila_consulta_stj -> api/cron/sincronizar.js
// ?tipo=fila_stj). Diferente dos "descobertos", não pede decisão — só avisa.
async function carregarAvisosFilaSTJ() {
  try {
    const { data, error } = await _supabase
      .from('processos')
      .select('id, nome, apelido, numero, numero_registro_superior')
      .eq('user_id', window._escritorioId)
      .eq('aviso_stj_pendente', true);
    if (error || !data?.length) return;

    for (const p of data) {
      showToast(
        `${p.numero_registro_superior || 'Número do STJ'} → ${p.numero} importado no processo "${p.apelido || p.nome}".`,
        'success'
      );
    }
    await _supabase.from('processos').update({ aviso_stj_pendente: false }).in('id', data.map(p => p.id));
  } catch (_) {}
}

function abrirModalDescobertos() {
  renderizarDescobertos();
  openModal('modal-descobertos');
}

function renderizarDescobertos() {
  const lista = document.getElementById('descobertos-lista');
  if (!lista) return;

  if (!_descobertosCache.length) {
    lista.innerHTML = '<div style="text-align:center;padding:24px;color:var(--gray-400);font-size:13px">Nenhum processo novo pendente.</div>';
    return;
  }

  const fmtDia = iso => iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('pt-BR') : '—';

  // Só o que é fato: a data da última publicação no DJEN. Nada de "parece
  // encerrado" — o processo pode ter andado sem publicar nada.
  const dataPub = d => String(d.dados?._intimacao?.data || d.encontrado_em || '').slice(0, 10);
  const meses   = d => (Date.now() - new Date(dataPub(d) + 'T12:00:00').getTime()) / (30 * 86400e3);
  const hist    = _descobertosCache.filter(d => d.dados?._historico).sort((a, b) => dataPub(b).localeCompare(dataPub(a)));
  _gruposDescobertos = {
    novos: _descobertosCache.filter(d => !d.dados?._historico),
    ate3:  hist.filter(d => meses(d) < 3),
    ate6:  hist.filter(d => meses(d) >= 3 && meses(d) < 6),
    mais6: hist.filter(d => meses(d) >= 6),
  };
  const titulos = {
    novos: 'Intimação recente',
    ate3:  'Última publicação nos últimos 3 meses',
    ate6:  'Última publicação entre 3 e 6 meses atrás',
    mais6: 'Última publicação há mais de 6 meses',
  };
  const grupoAberto = g => g === 'novos' || _gruposAbertos.has(g) || (g === 'ate3' && !_gruposDescobertos.novos.length && !_gruposAbertos.has('-ate3'));

  lista.innerHTML = Object.entries(_gruposDescobertos).filter(([, itens]) => itens.length).map(([g, itens]) => `
    <details ${grupoAberto(g) ? 'open' : ''} ontoggle="_lembrarGrupoDescobertos('${g}', this.open)" style="border-bottom:1px solid var(--gray-200);padding-bottom:8px">
      <summary style="display:flex;align-items:center;justify-content:space-between;gap:10px;cursor:pointer;padding:6px 2px;font-size:12.5px;font-weight:700;color:var(--navy)">
        <span>${titulos[g]} <span style="color:var(--gray-400);font-weight:600">(${itens.length})</span></span>
        ${itens.length > 1 ? `<button class="btn-secondary" style="font-size:11px;padding:4px 10px;white-space:nowrap" onclick="event.preventDefault();importarTodosDescobertos('${g}')">Acompanhar todos</button>` : ''}
      </summary>
      <div style="display:flex;flex-direction:column;gap:8px;margin-top:6px">${itens.map(_itemDescobertoHtml).join('')}</div>
    </details>`).join('');
}

let _gruposDescobertos = {};
const _gruposAbertos = new Set();
function _lembrarGrupoDescobertos(g, aberto) {
  if (g === 'ate3') aberto ? _gruposAbertos.delete('-ate3') : _gruposAbertos.add('-ate3');
  aberto ? _gruposAbertos.add(g) : _gruposAbertos.delete(g);
}

function _itemDescobertoHtml(item) {
  const fmtDia = iso => iso ? new Date(String(iso).slice(0, 10) + 'T12:00:00').toLocaleDateString('pt-BR') : '—';
    const d  = item.dados || {};
    // O que convence o advogado é a intimação, não a classe processual
    const it = d._intimacao || {};
    const cliente   = (d.partes || []).find(p => /autor|requerente|reclamante|exequente/i.test(p.tipo || ''))?.nome;
    const tribunal  = d.tribunal || item.tribunal || '';
    // Linha de identificação: cliente + classe + tribunal — sem isso só dava
    // pra ver o número do processo, e o advogado não tinha como saber de
    // quem era o caso antes de decidir "Acompanhar" ou "Não é meu".
    const idPartes = [d.classe, tribunal].filter(Boolean).join(' · ');
    const identificacao = (cliente || idPartes)
      ? `<div style="font-size:12px;color:var(--gray-700);margin-top:3px;line-height:1.4">
           ${cliente ? `<b>${_esc(cliente)}</b>` : ''}${cliente && idPartes ? ' · ' : ''}${_esc(idPartes)}
         </div>`
      : '';
    const tipoPub = it.nome ? _esc(String(it.nome).replace(/^DJEN — /, '')) : '';
    const detalhe = d._historico && it.data
      ? `<div style="font-size:11.5px;color:var(--gray-500);margin-top:2px;line-height:1.45">Última publicação no DJEN em ${fmtDia(it.data)}${tipoPub ? ' · ' + tipoPub : ''}</div>`
      : it.nome
      ? `<div style="font-size:11.5px;color:var(--gray-500);margin-top:2px;line-height:1.45">${tipoPub} · ${fmtDia(it.data)}</div>`
      : `<div style="font-size:11px;color:var(--gray-400);margin-top:2px">encontrado em ${fmtDia(item.encontrado_em)}</div>`;
    return `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px 12px;background:var(--gray-50);border-radius:var(--radius)" id="descoberto-${item.id}">
      <div style="min-width:0">
        <div style="font-size:13px;font-weight:700;color:var(--navy);font-family:monospace">${_esc(d.numero || item.numero)}</div>
        ${identificacao}
        ${detalhe}
      </div>
      <div style="display:flex;gap:6px;flex-shrink:0">
        <button class="btn-secondary" style="font-size:11px;padding:5px 10px" onclick="ignorarDescoberto('${item.id}')">Não é meu</button>
        <button class="btn-primary" style="font-size:11px;padding:5px 10px" onclick="importarDescoberto('${item.id}')">Acompanhar</button>
      </div>
    </div>`;
}

// O Lucas tem 439 processos — se aparecerem 15 sugestões, decidir uma a uma
// não escala.
async function importarTodosDescobertos(grupo) {
  if (!_exigirCadastroCompleto()) return;
  const todos = [...(_gruposDescobertos[grupo] || [])];
  if (!todos.length) return;
  const ok = await _confirmar(
    `Os ${todos.length} processos passam a ser acompanhados e entram na sua lista.`,
    `Acompanhar ${todos.length} processos?`,
    { textoOk: 'Acompanhar todos', icone: '📥' },
  );
  if (!ok) return;

  let importados = 0, erros = 0;
  // Centenas de itens levam minutos: mostra o andamento e avisa antes de fechar a aba
  const avisoSair = e => { e.preventDefault(); e.returnValue = ''; };
  window.addEventListener('beforeunload', avisoSair);
  try {
    for (const [i, item] of todos.entries()) {
      _progressoHistorico(`Importando processos… ${i + 1}/${todos.length}`);
      const r = await _importarComMerge(item.dados);
      if (r.status === 'erro') { erros++; continue; }
      // Sem redesenhar a lista a cada item — com centenas (scan de 1 ano) travava
      await decidirDescoberto(item.id, 'marcar-importado', { semRedesenhar: true });
      importados++;
    }
  } finally {
    window.removeEventListener('beforeunload', avisoSair);
    _progressoHistorico(null);
  }
  await carregarDescobertos();
  renderizarDescobertos();
  carregarProcessos();
  showToast(erros
    ? `${importados} importado(s), ${erros} falharam.`
    : `${importados} processo(s) agora em acompanhamento.`, erros ? 'warning' : 'success');
}

async function decidirDescoberto(id, acao, { semRedesenhar = false } = {}) {
  const { data: { session } } = await _supabase.auth.getSession();
  await fetch('/api/processos-descobertos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
    body: JSON.stringify({ id, acao }),
  });
  _descobertosCache = _descobertosCache.filter(d => d.id !== id);
  if (semRedesenhar) return;
  renderizarDescobertos();
  _atualizarBannerDescobertos();
}

async function ignorarDescoberto(id) {
  await decidirDescoberto(id, 'ignorar');
  showToast('Processo ignorado.');
}

async function importarDescoberto(id) {
  if (!_exigirCadastroCompleto()) return;
  const item = _descobertosCache.find(d => d.id === id);
  if (!item) return;
  const result = await _importarComMerge(item.dados);
  if (result.status === 'erro') {
    showToast('Erro ao importar processo.');
    return;
  }
  await decidirDescoberto(id, 'marcar-importado');
  showToast(result.status === 'mesclado' ? 'Processo mesclado com um já existente.' : 'Processo importado.');
  carregarProcessos();
}

// ─── TJDFT ────────────────────────────────────────────────────────────────────

const PYTHON_API = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
  ? 'http://localhost:8000'
  : 'https://meuprocesso-api.up.railway.app';

// Usa a API do DJEN (comunicaapi.pje.jus.br) — dados atuais, CORS aberto, sem autenticação.
// Substitui o buscador pesquisadje.tjdft.jus.br que congelou em out/2024.
const DJEN_API = 'https://comunicaapi.pje.jus.br/api/v1/comunicacao';
const DJE_DATA_INICIO_PADRAO = new Date(new Date().getFullYear() + '-01-01').toISOString().slice(0, 10);

function inicializarDatesDJe() {
  const ini   = document.getElementById('dje-data-inicio');
  const fim   = document.getElementById('dje-data-fim');
  const aviso = document.getElementById('dje-aviso-periodo');
  if (ini && !ini.value) ini.value = DJE_DATA_INICIO_PADRAO;
  if (fim && !fim.value) fim.value = new Date().toISOString().slice(0, 10);
  if (aviso) aviso.innerHTML = '';
}

async function verificarBackendPython() {
  const badge = document.getElementById('tjdft-status-badge');
  if (!badge) return;
  try {
    const res = await fetch(`${PYTHON_API}/health`, { signal: AbortSignal.timeout(2000) });
    if (res.ok) {
      badge.innerHTML = `<span style="width:7px;height:7px;border-radius:50%;background:var(--green);flex-shrink:0"></span> Servidor Python conectado`;
      badge.style.background = '#f0fdf4';
      badge.style.color = 'var(--green)';
      return;
    }
  } catch (_) {}
  badge.innerHTML = `<span style="width:7px;height:7px;border-radius:50%;background:var(--gray-400);flex-shrink:0"></span> Servidor Python desconectado`;
  badge.style.background = 'var(--gray-100)';
  badge.style.color = 'var(--gray-500)';
}

// Normaliza OAB para o formato "DF59360" usado no DJe
// Aceita: "DF59360", "DF 59360", "OAB/DF 59360", "OAB DF 59360", "59360/DF", "59360 DF"
function _normalizarOAB(input) {
  const s = input.trim().toUpperCase().replace(/\./g, '');
  let m;
  m = s.match(/^OAB[/ ]?([A-Z]{2})[/ ]?(\d{3,6})$/);
  if (m) return `${m[1]}${m[2]}`;
  m = s.match(/^([A-Z]{2})[/ ]?(\d{3,6})$/);
  if (m) return `${m[1]}${m[2]}`;
  m = s.match(/^(\d{3,6})[/ ]([A-Z]{2})$/);
  if (m) return `${m[2]}${m[1]}`;
  return null;
}

function _tipoQueryDJe(q) {
  if (_normalizarOAB(q)) return 'oab';
  return 'nome';
}

// Extrai tipo de decisão do texto do DJe
// Agrupa publicações DJe pelo número CNJ principal — evita cards duplicados
function _deduplicarDJe(resultados) {
  const seen = new Map(); // numero → índice em deduped
  const deduped = [];
  for (const doc of resultados) {
    const num = doc.processos?.[0];
    if (!num) { deduped.push({ ...doc, _pubCount: 1 }); continue; }
    if (!seen.has(num)) {
      seen.set(num, deduped.length);
      deduped.push({ ...doc, _pubCount: 1 });
    } else {
      const idx = seen.get(num);
      deduped[idx]._pubCount = (deduped[idx]._pubCount || 1) + 1;
      // Mantém a publicação mais recente como entrada principal
      if ((doc.data_disponibilizacao || '') > (deduped[idx].data_disponibilizacao || '')) {
        const count = deduped[idx]._pubCount;
        deduped[idx] = { ...doc, _pubCount: count };
      }
    }
  }
  return deduped;
}

function _extrairTipoDecisao(txt) {
  const tipos = ['ACÓRDÃO', 'SENTENÇA', 'DECISÃO INTERLOCUTÓRIA', 'DESPACHO', 'CERTIDÃO', 'PORTARIA', 'RESOLUÇÃO', 'ATO'];
  for (const t of tipos) {
    if (txt.toUpperCase().includes(t)) return t;
  }
  return '';
}

// Extrai número e UF da OAB de uma string normalizada ("DF59360" → {num:"59360", uf:"DF"})
function _parsearOAB(normalizado) {
  const m = normalizado.match(/^([A-Z]{2})(\d+)$/);
  return m ? { uf: m[1], num: m[2] } : null;
}

async function rodarMonitorDJe() {
  const rawQuery   = document.getElementById('dje-query')?.value.trim();
  const dataInicio = document.getElementById('dje-data-inicio')?.value || DJE_DATA_INICIO_PADRAO;
  const dataFim    = document.getElementById('dje-data-fim')?.value    || new Date().toISOString().slice(0, 10);

  if (!rawQuery) {
    const oabPerfil = window._user?.user_metadata?.oab || '';
    if (!oabPerfil) {
      showToast('Cadastre sua OAB nas configurações para buscar no DJEN.', 'warning');
      showPage('configuracoes');
      setTimeout(() => document.getElementById('oab-add-uf')?.focus(), 400);
      return;
    }
    showToast('Informe OAB ou nome do advogado.');
    return;
  }

  const wrap  = document.getElementById('dje-resultado');
  const title = document.getElementById('dje-resultado-titulo');
  const lista = document.getElementById('dje-resultado-lista');

  lista.innerHTML    = '';
  wrap.style.display = 'block';

  // Suporta múltiplas OABs separadas por vírgula: "DF59360, SP12345"
  const entradas = rawQuery.split(',').map(s => s.trim()).filter(Boolean);
  const oabsParsadas = entradas
    .map(e => { const n = _normalizarOAB(e); return n ? _parsearOAB(n) : null; })
    .filter(Boolean);
  const isOAB = oabsParsadas.length > 0;
  const label = isOAB ? oabsParsadas.map(o => `${o.uf}${o.num}`).join(', ') : rawQuery;

  title.textContent = `Buscando "${label}" no DJEN nacional…`;

  try {
    const baseParams = {
      dataDisponibilizacaoInicio: dataInicio,
      dataDisponibilizacaoFim:    dataFim,
      pagina:        1,
      itensPorPagina: 100,   // "tamanhoPagina" (nome antigo) era ignorado pela API — vinham 100
    };

    // Faz uma requisição por OAB em paralelo; sem OAB faz uma só requisição por nome
    _marcarUsoDjen();
    const requisicoes = isOAB
      ? oabsParsadas.map(oab => {
          const p = new URLSearchParams({ ...baseParams, numeroOab: oab.num, ufOab: oab.uf });
          return fetch(`${DJEN_API}?${p}`).then(r => r.ok ? r.json() : { items: [], count: 0 });
        })
      : [fetch(`${DJEN_API}?${new URLSearchParams(baseParams)}`).then(r => r.ok ? r.json() : { items: [], count: 0 })];

    const resultados = await Promise.all(requisicoes);

    // Mescla, deduplica por id e ordena por data mais recente
    const vistos = new Set();
    let items = resultados.flatMap(r => r.items || []).filter(item => {
      if (vistos.has(item.id)) return false;
      vistos.add(item.id);
      return true;
    }).sort((a, b) => (b.data_disponibilizacao || '').localeCompare(a.data_disponibilizacao || ''));

    const total = resultados.reduce((s, r) => s + (r.count || 0), 0);

    // Para busca por nome: filtra client-side nos destinatários
    if (!isOAB && rawQuery.length >= 3) {
      const palavras = rawQuery.toLowerCase().split(/\s+/).filter(p => p.length > 2);
      items = items.filter(item => {
        const advs = (item.destinatarioadvogados || []).map(d => (d.advogado?.nome || '').toLowerCase());
        const textoLower = (item.texto || '').toLowerCase();
        return advs.some(n => palavras.every(p => n.includes(p)))
          || palavras.every(p => textoLower.includes(p));
      });
    }

    title.textContent = items.length
      ? `${total} publicação(ões) no período — exibindo ${items.length}`
      : `Nenhuma publicação encontrada para "${label}" no período`;

    if (!items.length) {
      lista.innerHTML = `<div style="text-align:center;padding:20px;color:var(--gray-400);font-size:13px">
        <i class="ti ti-mood-empty" style="font-size:28px;display:block;margin-bottom:8px;opacity:.4"></i>
        Nenhuma publicação no período selecionado.<br>
        <span style="font-size:12px">Tente ampliar o intervalo de datas.</span>
      </div>`;
      return;
    }

    const PADRAO_PROC = /\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}/g;
    const fmt = iso => iso ? new Date(iso + 'T12:00:00').toLocaleDateString('pt-BR') : '';
    const stripHtml = h => h
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ').trim();

    // Extrai nomes de partes do texto da publicação
    const extrairPartes = txt => {
      const polos = { cliente: null, contrario: null };
      const reqs = txt.match(/(?:REQUERENTE|AUTOR[AE]?|EXEQUENTE|IMPETRANTE|RECORRENTE)\s*[:\-]\s*([A-ZÁÉÍÓÚÂÊÎÔÛÃÕÇ][A-ZÁÉÍÓÚÂÊÎÔÛÃÕÇa-záéíóúâêîôûãõç\s]{3,50}?)(?=\s{2,}|ADVOGADO|OAB|\n|CPF|REQUERIDO|RÉU)/i);
      const reus  = txt.match(/(?:REQUERIDO[A]?|RÉU|RÉUS|EXECUTADO[A]?|IMPETRADO|RECORRIDO)\s*[:\-]\s*([A-ZÁÉÍÓÚÂÊÎÔÛÃÕÇ][A-ZÁÉÍÓÚÂÊÎÔÛÃÕÇa-záéíóúâêîôûãõç\s]{3,50}?)(?=\s{2,}|ADVOGADO|OAB|\n|CPF|REQUERENTE|AUTOR)/i);
      if (reqs) polos.cliente   = reqs[1].trim();
      if (reus) polos.contrario = reus[1].trim();
      return polos;
    };

    window._djeResultados = items.map(item => {
      const textoLimpo = stripHtml(item.texto || '');
      const processoMask = item.numeroprocessocommascara || '';
      // Extrai todos os números CNJ do texto também
      const numerosExtras = [...new Set((textoLimpo.match(PADRAO_PROC) || []))];
      const processos = processoMask
        ? [processoMask, ...numerosExtras.filter(n => n !== processoMask)]
        : numerosExtras;
      const tipoDecisao = _extrairTipoDecisao(textoLimpo);
      const partes      = extrairPartes(textoLimpo);
      const matches = processos
        .map(_acharPorNumero)
        .filter(Boolean);
      return { ...item, textoLimpo, processos, tipoDecisao, partes, matches };
    });

    window._djeResultados = _deduplicarDJe(window._djeResultados);

    // Salva automaticamente nos processos já cadastrados (ver _salvarMovimentoDJe)
    let qtdAutoSalvas = 0;
    for (const doc of window._djeResultados) {
      if (!doc.matches.length) continue;
      const resultado = await _salvarMovimentoDJe(doc, doc.matches[0]);
      doc._autoSave = resultado.status;
      if (resultado.status === 'salvo') qtdAutoSalvas++;
    }
    if (qtdAutoSalvas > 0) {
      await carregarProcessos();
      showToast(`✓ ${qtdAutoSalvas} processo(s) atualizado(s) automaticamente com publicações do DJEN.`, 'success');
    }

    // Botão "Importar todos" no topo dos resultados — mesmo cuidado de
    // js/dashboard.js:~1110: semCadastro é publicação, não processo distinto.
    const semCadastro = window._djeResultados.filter(d => !d.matches.length && d.processos[0]);
    const distintosSemCadastro = new Set(semCadastro.map(d => _digitos(d.processos[0]))).size;
    lista.innerHTML = distintosSemCadastro > 1 ? `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 2px 10px">
        <span style="font-size:12px;color:var(--gray-500)">${distintosSemCadastro} processo(s) não cadastrado(s)${semCadastro.length !== distintosSemCadastro ? ` (${semCadastro.length} publicações)` : ''}</span>
        <button class="btn-primary btn-destaque-pulse" style="font-size:11px;padding:5px 14px" onclick="importarTodosDJe()">
          <i class="ti ti-download"></i> Importar todos
        </button>
      </div>` : '';

    lista.innerHTML += window._djeResultados.map((doc, i) => {
      const preview = _escTextoHtml(doc.textoLimpo.slice(0, 220) + (doc.textoLimpo.length > 220 ? '…' : ''));
      const temMatch = doc.matches.length > 0;
      const numPrincipal = _esc(doc.processos[0] || '');
      const dataFmt = fmt(doc.data_disponibilizacao);
      const orgao = _esc(doc.nomeOrgao || '');
      const link = _hrefExterno(doc.link);

      if (temMatch) {
        const proc = doc.matches[0];
        return `
          <div style="background:#f0fdf4;border:1.5px solid #86efac;border-radius:var(--radius);padding:12px 14px">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px">
              <div style="display:flex;align-items:center;gap:6px">
                <span style="font-size:10px;font-weight:700;padding:2px 8px;border-radius:10px;background:#dcfce7;color:#166534;letter-spacing:.03em">
                  <i class="ti ti-bell-ringing" style="font-size:10px"></i> ATUALIZAÇÃO
                </span>
                ${doc.tipoDecisao ? `<span style="font-size:10px;font-weight:600;padding:1px 7px;border-radius:10px;background:#e8edf5;color:var(--gray-800)">${_esc(doc.tipoDecisao)}</span>` : ''}
              </div>
              <span style="font-size:10px;color:var(--gray-400);white-space:nowrap">${dataFmt}</span>
            </div>
            <div style="font-size:13px;font-weight:600;color:var(--navy);margin-bottom:2px">${_esc(_nomeProc(proc))}</div>
            <div style="font-size:11px;color:var(--gray-500);margin-bottom:4px">${numPrincipal} · ${orgao}</div>
            <div style="font-size:11px;color:var(--gray-700);line-height:1.6;max-height:60px;overflow:hidden;margin-bottom:10px">${preview}</div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              ${doc._autoSave === 'salvo'
                ? `<span style="font-size:11px;font-weight:600;color:var(--green)"><i class="ti ti-check"></i> Salvo automaticamente</span>`
                : doc._autoSave === 'erro'
                  ? `<button class="btn-primary" style="font-size:11px;padding:6px 12px;gap:5px" onclick="salvarAtualizacaoDJe(${i},'${proc.id}',this)"><i class="ti ti-refresh"></i> Tentar de novo</button>`
                  : `<span style="font-size:11px;color:var(--gray-400)"><i class="ti ti-check"></i> Já atualizado</span>`}
              <button class="btn-secondary" style="font-size:11px;padding:6px 12px;gap:5px"
                onclick="abrirProcesso('${proc.id}')">
                <i class="ti ti-arrow-right"></i> Ver processo
              </button>
              ${link ? `<a href="${link}" target="_blank" rel="noopener"
                style="display:inline-flex;align-items:center;gap:4px;font-size:11px;color:var(--gray-500);padding:6px 8px;text-decoration:none">
                <i class="ti ti-external-link" style="font-size:11px"></i> DJEN</a>` : ''}
            </div>
          </div>`;
      }

      return `
        <div style="background:var(--gray-50);border:1px solid var(--gray-200);border-radius:var(--radius);padding:12px 14px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:8px">
            <div style="display:flex;align-items:center;gap:6px">
              <span style="font-size:10px;font-weight:700;padding:2px 8px;border-radius:10px;background:#e8edf5;color:var(--gray-800);letter-spacing:.03em">
                ${_esc(doc.tipoComunicacao || 'PUBLICAÇÃO')}
              </span>
              ${doc.tipoDecisao ? `<span style="font-size:10px;font-weight:600;padding:1px 7px;border-radius:10px;background:#f3f4f6;color:var(--gray-600)">${_esc(doc.tipoDecisao)}</span>` : ''}
            </div>
            <span style="font-size:10px;color:var(--gray-400);white-space:nowrap">${dataFmt}</span>
          </div>
          <div style="font-size:12px;font-weight:600;color:var(--navy);margin-bottom:2px">
            ${numPrincipal || 'Processo não identificado'}
            ${doc.processos.length > 1 ? `<span style="color:var(--gray-400);font-weight:400"> +${doc.processos.length-1}</span>` : ''}
          </div>
          <div style="font-size:11px;color:var(--gray-500);margin-bottom:4px">${orgao}</div>
          ${doc.partes?.cliente ? `<div style="font-size:11px;color:var(--gray-600);margin-bottom:4px">
            <span style="color:var(--gray-400)">Cliente: </span>${_esc(doc.partes.cliente)}
            ${doc.partes.contrario ? ` · <span style="color:var(--gray-400)">vs </span>${_esc(doc.partes.contrario)}` : ''}
          </div>` : ''}
          <div style="font-size:11px;color:var(--gray-600);line-height:1.6;max-height:60px;overflow:hidden;margin-bottom:10px">${preview}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${numPrincipal ? `
              <button class="btn-secondary" style="font-size:11px;padding:6px 12px;gap:5px"
                onclick="importarProcessoDJe(${i})">
                <i class="ti ti-plus"></i> Importar processo
              </button>` : ''}
            ${link ? `<a href="${link}" target="_blank" rel="noopener"
              style="display:inline-flex;align-items:center;gap:4px;font-size:11px;color:var(--navy);font-weight:600;padding:6px 8px;text-decoration:none">
              <i class="ti ti-external-link" style="font-size:11px"></i> Abrir no DJEN
            </a>` : ''}
          </div>
        </div>`;
    }).join('');

  } catch (e) {
    title.textContent = '';
    lista.innerHTML = `<div style="color:var(--red);font-size:13px;padding:10px">
      ❌ ${_esc(e.message || 'Erro ao acessar o DJEN.')}
    </div>`;
  }
}

// Persiste uma publicação do DJEN num processo já cadastrado. Usada tanto pelo
// clique manual em "Salvar" quanto pelo salvamento automático da busca por OAB
// (o usuário roda a busca manualmente como substituto do cron e espera que o
// resultado já caia direto no processo, sem precisar clicar em cada card).
async function _salvarMovimentoDJe(doc, proc) {
  const dataDisp  = doc.data_disponibilizacao || '';
  const descricao = `DJEN — ${doc.tipoComunicacao || 'Publicação'}${doc.tipoDecisao ? ' · ' + doc.tipoDecisao : ''}`;

  const novoMov = {
    data:   dataDisp ? dataDisp + 'T00:00:00' : new Date().toISOString(),
    nome:   descricao,
    _fonte: 'djen',
    _url:   doc.link || null,
  };

  let duplicado = false, foraDoLimite = false;
  const r = await _gravarComNovidades(proc.id, fresco => {
    const m = _montarPublicacaoDJEN(fresco, novoMov);
    duplicado = m.duplicado; foraDoLimite = m.foraDoLimite;
    return m;
  });
  if (duplicado)    return { status: 'duplicado' };
  if (foraDoLimite) return { status: 'antigo' };
  if (r.erro || !r.gravado) return { status: 'erro', error: r.erro || { message: 'Não gravou.' } };

  Object.assign(proc, r.upd);
  return { status: 'salvo' };
}

async function salvarAtualizacaoDJe(docIndex, processoId, btn) {
  const doc  = (window._djeResultados || [])[docIndex];
  const proc = (window._processosDB  || []).find(p => p.id === processoId);
  if (!doc || !proc) return;

  btn.disabled   = true;
  btn.innerHTML  = '<i class="ti ti-loader-2" style="animation:spin .8s linear infinite"></i> Salvando…';

  const resultado = await _salvarMovimentoDJe(doc, proc);

  if (resultado.status === 'duplicado' || resultado.status === 'antigo') {
    showToast(resultado.status === 'antigo'
      ? 'Publicação mais antiga que as 100 movimentações guardadas deste processo — não entra no histórico.'
      : 'Esta publicação já foi salva neste processo.');
    btn.disabled  = false;
    btn.innerHTML = '<i class="ti ti-check"></i> Salvar como atualização';
    return;
  }

  if (resultado.status === 'erro') {
    showToast('Erro ao salvar: ' + resultado.error.message);
    btn.disabled  = false;
    btn.innerHTML = '<i class="ti ti-check"></i> Salvar como atualização';
    return;
  }

  btn.innerHTML = '<i class="ti ti-check"></i> Salvo!';
  btn.style.background = 'var(--green)';

  carregarProcessos();
  showToast(`Atualização salva em "${_nomeProc(proc)}"`);
}

async function importarProcessoDJe(docIndex) {
  if (!_exigirCadastroCompleto()) return;
  const doc = (window._djeResultados || [])[docIndex];
  if (!doc || !doc.processos[0]) return;

  const btn = document.querySelector(`button[onclick="importarProcessoDJe(${docIndex})"]`);
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="ti ti-loader-2" style="animation:spin .8s linear infinite"></i> Importando…'; }

  const mov = `DJEN — ${doc.tipoComunicacao || 'Publicação'}${doc.tipoDecisao ? ' · ' + doc.tipoDecisao : ''}`;
  // Usa o nome digitado pelo advogado para processos em segredo de justiça
  const clienteManual = document.getElementById(`dje-cliente-manual-${docIndex}`)?.value.trim() || null;
  const clienteFinal  = clienteManual || (doc.partes?.cliente?.length > 2 ? doc.partes.cliente : null);
  const userId = window._escritorioId || window._user?.id;
  const numero = _numeroCNJ(doc.processos[0]);
  const novoMov = { data: (doc.data_disponibilizacao || '') + 'T00:00:00', nome: mov, _fonte: 'djen', _url: doc.link || null };

  // Checa direto no banco (não no cache local) se o processo já existe, para não duplicar
  // nem descartar a publicação encontrada caso já esteja cadastrado
  const { data: existente } = await _supabase
    .from('processos')
    .select('id,movimentos_recentes,notificacao_pendente,novos_movimentos')
    .eq('user_id', userId)
    .eq('numero', numero)
    .maybeSingle();

  if (existente) {
    let jaSalvo = false, antiga = false;
    // movimentos_hash e ultima_verificacao ficam como estão: representam só o DataJud
    const r = await _gravarComNovidades(existente.id, fresco => {
      const m = _montarPublicacaoDJEN(fresco, novoMov);
      jaSalvo = !!m.duplicado; antiga = !!m.foraDoLimite;
      return m;
    });
    if (jaSalvo || antiga) {
      if (btn) btn.innerHTML = '<i class="ti ti-check"></i> Já cadastrado';
      showToast(antiga
        ? `Processo ${numero} já cadastrado — esta publicação é mais antiga que as 100 movimentações guardadas.`
        : `Processo ${numero} já cadastrado e com esta publicação na timeline.`);
      return;
    }
    const error = r.erro || (r.gravado ? null : { message: 'Não gravou.' });
    if (error) {
      showToast('Erro ao atualizar: ' + error.message);
      if (btn) { btn.disabled = false; btn.innerHTML = '<i class="ti ti-plus"></i> Importar processo'; }
      return;
    }
    if (btn) btn.innerHTML = '<i class="ti ti-check"></i> Atualizado';
    showToast(`✓ Processo ${numero} já cadastrado — publicação mesclada na timeline.`, 'success');
    await carregarProcessos();
    return;
  }

  const { error } = await _supabase.from('processos').upsert({
    user_id:         userId,
    numero,
    nome:            _tituloProcesso(doc.nomeClasse, doc.tipoDecisao) || _tituloProcesso(doc.tipoComunicacao) || 'Publicação DJEN',
    tribunal:        doc.siglaTribunal    || '',
    datajud_index:   _indiceDoNumero(numero),
    cliente:         clienteFinal,
    parte_contraria: doc.partes?.contrario?.length > 2 ? doc.partes.contrario : null,
    area:            _detectarArea({ tribunal: doc.siglaTribunal, classe: doc.nomeClasse, orgao: doc.nomeOrgao, numero }),
    classe:          _tituloProcesso(doc.nomeClasse) || null,
    orgao_julgador:  doc.nomeOrgao   || null,
    movimentos_recentes: [novoMov],
    movimentos_hash:     null, // só o DataJud preenche o hash
    ultima_verificacao:  new Date().toISOString(),
  }, { onConflict: 'user_id,numero' });

  if (error) {
    showToast('Erro ao importar: ' + error.message);
    if (btn) { btn.disabled = false; btn.innerHTML = '<i class="ti ti-plus"></i> Importar processo'; }
    return;
  }

  if (btn) btn.innerHTML = '<i class="ti ti-check"></i> Importado';
  showToast(`✓ Processo ${numero} importado! Carregando timeline do CNJ…`, 'success');
  await carregarProcessos();

  // Enriquece com movimentos completos do DataJud em background
  _enriquecerComDatajud(numero);
}

// Busca movimentos completos no DataJud e atualiza o processo recém-importado
async function _enriquecerComDatajud(numero) {
  try {
    const r = await _apiFetch(`/api/buscar-processo?tipo=numero&numero=${encodeURIComponent(numero)}`);
    if (!r.ok) return;
    const d = await r.json();
    const p = d.resultados?.[0];
    if (!p?.movimentos?.length) return;

    const userId = window._escritorioId || window._user?.id;
    // Relê do banco: o processo pode ter acabado de ser importado e ainda não
    // estar no cache; precisa dos movimentos salvos pra não apagar os do DJEN.
    const { data: atual } = await _supabase.from('processos')
      .select('id').eq('numero', numero).eq('user_id', userId).maybeSingle();
    if (!atual) return;

    await _gravarComNovidades(atual.id, fresco => {
      const m = _atualizacaoDatajud(fresco, p.movimentos);
      // Aproveita dados extras do DataJud se não vieram do DJEN
      if (p.tribunal)       m.upd.tribunal       = p.tribunal;
      if (p.orgaoJulgador)  m.upd.orgao_julgador = p.orgaoJulgador;
      if (p.classe)         m.upd.classe         = p.classe;
      // datajud_index é essencial para o cron de monitoramento detectar este processo
      if (p._datajudIndex)  m.upd.datajud_index  = p._datajudIndex;
      return m;
    });
    await carregarProcessos();

    // Se o detalhe deste processo estiver aberto, re-renderiza a timeline
    if (_processoAtual?.numero === numero) {
      const proc = _acharPorNumero(numero);
      if (proc) {
        _processoAtual = proc;
        popularDetalhe(proc);
      }
    }

    showToast(`Timeline completa: ${p.movimentos.length} movimentos carregados`, 'success');
  } catch (_) { /* silently fail — timeline básica do DJEN já foi salva */ }
}

// Processa um array em pedaços, N de cada vez (aguarda o pedaço inteiro antes
// do próximo) — evita disparar centenas de chamadas simultâneas no browser.
async function _emLotes(itens, tamanho, tarefa) {
  for (let i = 0; i < itens.length; i += tamanho) {
    await Promise.all(itens.slice(i, i + tamanho).map(tarefa));
  }
}

async function importarTodosDJe() {
  if (!_exigirCadastroCompleto()) return;
  const dbNums = new Set((window._processosDB || []).map(p => _digitos(p.numero)).filter(Boolean));
  // _djeResultados é 1 linha por PUBLICAÇÃO — um processo ativo pode ter várias
  // (despacho, decisão, intimação...). Sem isso, "importar todos" contava
  // publicação como se fosse processo, e o número batido no final nunca
  // conferia com o que o advogado via na lista.
  const publicacoesPendentes = (window._djeResultados || []).filter(d =>
    d.processos[0] && !d.matches?.length && !dbNums.has(_digitos(d.processos[0]))
  );
  if (!publicacoesPendentes.length) { showToast('Nenhum processo novo para importar.'); return; }

  // Dedup por número — a lista já vem ordenada por data desc (ver
  // buscarAdvogadoDJEN), então a primeira ocorrência de cada número já é a
  // publicação mais recente dele, a certa pra virar o movimento inicial.
  const porProcesso = new Map();
  for (const d of publicacoesPendentes) {
    const num = _digitos(d.processos[0]);
    if (!porProcesso.has(num)) porProcesso.set(num, d);
  }
  const pendentes = [...porProcesso.values()];

  showToast(`Importando ${pendentes.length} processo(s) distinto(s) (${publicacoesPendentes.length} publicação(ões))...`);
  let ok = 0, erros = 0;

  const linhaParaInserir = (doc) => {
    const numero = _numeroCNJ(doc.processos[0]);
    return {
      user_id:         window._escritorioId || window._user?.id,
      numero,
      nome:            _tituloProcesso(doc.nomeClasse, doc.tipoDecisao) || _tituloProcesso(doc.tipoComunicacao) || 'Publicação DJEN',
      tribunal:        doc.siglaTribunal || '',
      datajud_index:   _indiceDoNumero(numero),
      cliente:         doc.partes?.cliente   || null,
      parte_contraria: doc.partes?.contrario || null,
      area:            _detectarArea({ tribunal: doc.siglaTribunal, classe: doc.nomeClasse, orgao: doc.nomeOrgao, numero }),
      classe:          _tituloProcesso(doc.nomeClasse) || null,
      orgao_julgador:  doc.nomeOrgao   || null,
      movimentos_recentes: [{
        data: (doc.data_disponibilizacao || '') + 'T00:00:00',
        nome: `DJEN — ${doc.tipoComunicacao || 'Publicação'}${doc.tipoDecisao ? ' · ' + doc.tipoDecisao : ''}`,
        _fonte: 'djen',
        _url:   doc.link || null,
      }],
    };
  };

  // Insere em lote (1 chamada pra até 50 processos, em vez de 1 chamada por
  // processo) — bem mais rápido pra OABs grandes. Um INSERT com várias linhas
  // é tudo ou nada: se o lote falhar (ex: 1 linha com problema), cai pra
  // inserir uma por uma só DAQUELE lote, pra não perder os outros 49 bons.
  const TAMANHO_LOTE = 50;
  for (let i = 0; i < pendentes.length; i += TAMANHO_LOTE) {
    const lote = pendentes.slice(i, i + TAMANHO_LOTE);
    const linhas = lote.map(linhaParaInserir);
    const { error } = await _supabase.from('processos').insert(linhas);
    if (!error) {
      ok += lote.length;
      for (const doc of lote) {
        const numero = _numeroCNJ(doc.processos[0]);
        dbNums.add(_digitos(numero));
        doc.matches = [{ numero }];
      }
      continue;
    }
    // Lote falhou — tenta um por um só pra isolar qual linha deu problema
    for (const doc of lote) {
      const numero = _numeroCNJ(doc.processos[0]);
      if (dbNums.has(_digitos(numero))) continue;
      try {
        const { error: errItem } = await _supabase.from('processos').insert(linhaParaInserir(doc));
        if (errItem) { erros++; }
        else {
          ok++;
          dbNums.add(_digitos(numero));
          doc.matches = [{ numero }];
        }
      } catch (_) { erros++; }
    }
  }

  await carregarProcessos();
  // Atualiza matches em _djeResultados com base no DB já atualizado
  const novosNums = new Set((window._processosDB || []).map(p => _digitos(p.numero)));
  (window._djeResultados || []).forEach(d => {
    if (!d.matches?.length && d.processos[0] && novosNums.has(_digitos(d.processos[0]))) {
      d.matches = [{ numero: d.processos[0] }];
    }
  });

  showToast(
    ok > 0
      ? `✓ ${ok} processo(s) importado(s)${erros ? ` · ${erros} com falha` : ''}.`
      : `Falha ao importar os ${erros} processo(s).`,
    ok > 0 ? 'success' : 'error',
  );

  // Enriquece com timeline do DataJud em segundo plano — 5 de cada vez, não
  // todos de uma vez. Sem isso, uma OAB grande disparava centenas de
  // requisições simultâneas (cada uma chamando carregarProcessos() de novo)
  // e travava a aba; o cron de sincronização pega quem ficar de fora de
  // qualquer forma, então não precisa pressa aqui.
  _emLotes(pendentes.filter(d => d.processos[0]), 5, d => _enriquecerComDatajud(d.processos[0]));
}

async function rodarScraperPJe() {
  const numero = document.getElementById('pje-numero')?.value.trim();
  if (!numero) { showToast('Informe o número do processo.'); return; }

  const wrap  = document.getElementById('pje-resultado');
  const title = document.getElementById('pje-resultado-titulo');
  const tbody = document.getElementById('pje-tabela-body');

  title.textContent = 'Buscando andamentos…';
  tbody.innerHTML   = '';
  wrap.style.display = 'block';

  try {
    const res  = await fetch(`${PYTHON_API}/pje`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ numero_processo: numero }),
      signal:  AbortSignal.timeout(60000),
    });
    const data = await res.json();

    if (!res.ok) throw new Error(data.detail || 'Erro no servidor');

    const movs = data.movimentacoes || [];
    const partes = data.partes || [];
    title.textContent = `${movs.length} andamento(s) · ${partes.length} parte(s)`;

    if (!movs.length) {
      tbody.innerHTML = `<tr><td colspan="2" style="text-align:center;padding:16px;color:var(--gray-400);font-size:12px">Nenhum andamento encontrado.</td></tr>`;
      return;
    }

    tbody.innerHTML = movs.map(h => `
      <tr style="border-bottom:1px solid var(--gray-100)">
        <td style="padding:7px 10px;color:var(--gray-500);white-space:nowrap;font-size:11px">${h.data}</td>
        <td style="padding:7px 10px;color:var(--navy);font-size:12px">${h.andamento}</td>
      </tr>`).join('');

  } catch (e) {
    title.textContent = '';
    tbody.innerHTML = `<tr><td colspan="2" style="color:var(--red);font-size:12px;padding:10px">
      ❌ ${e.message.includes('fetch') ? 'Servidor Python não está rodando em localhost:8000' : e.message}
    </td></tr>`;
  }
}

// ── MÁSCARAS DE INPUT ─────────────────────────────────────────────────────────

function maskCpfCnpj(el) {
  const pos = el.selectionStart;
  const prev = el.value.length;
  let v = el.value.replace(/\D/g, '').substring(0, 14);
  if (v.length <= 11) {
    // CPF: 000.000.000-00
    v = v.replace(/(\d{3})(\d)/, '$1.$2');
    v = v.replace(/(\d{3})(\d)/, '$1.$2');
    v = v.replace(/(\d{3})(\d{1,2})$/, '$1-$2');
  } else {
    // CNPJ: 00.000.000/0000-00
    v = v.replace(/(\d{2})(\d)/, '$1.$2');
    v = v.replace(/(\d{3})(\d)/, '$1.$2');
    v = v.replace(/(\d{3})(\d)/, '$1/$2');
    v = v.replace(/(\d{4})(\d{1,2})$/, '$1-$2');
  }
  el.value = v;
  const diff = el.value.length - prev;
  el.setSelectionRange(pos + diff, pos + diff);
}

function maskTelefone(el) {
  const pos = el.selectionStart;
  const prev = el.value.length;
  let v = el.value.replace(/\D/g, '').substring(0, 11);
  if (v.length <= 10) {
    // Fixo: (00) 0000-0000
    v = v.replace(/(\d{2})(\d)/, '($1) $2');
    v = v.replace(/(\d{4})(\d{1,4})$/, '$1-$2');
  } else {
    // Celular: (00) 9 0000-0000
    v = v.replace(/(\d{2})(\d)/, '($1) $2');
    v = v.replace(/(\d{1})(\d{4})(\d{1,4})$/, '$1 $2-$3');
  }
  el.value = v;
  const diff = el.value.length - prev;
  el.setSelectionRange(pos + diff, pos + diff);
}

// ── CLIENTES ──────────────────────────────────────────────────────────────────

async function carregarClientes() {
  const uid = window._escritorioId || window._user?.id;
  if (!uid) return;
  const { data } = await _supabase
    .from('clientes')
    .select('*')
    .order('nome');
  _clientesDB = data || [];
  _renderClientes(_clientesDB);
  _popularSelectsClientes();
}

function _fmtDataCurta(iso) {
  return iso ? new Date(iso).toLocaleDateString('pt-BR') : '—';
}
// updated_at tem default now() desde a migration — todo cliente "nasce" com
// updated_at == created_at. Só mostra "editado" se passou de fato por uma
// atualizarCliente() depois da criação (diferença maior que alguns segundos,
// pra não pegar flutuação de precisão do timestamp).
function _foiEditadoDepoisDeCriado(cli) {
  if (!cli.created_at || !cli.updated_at) return false;
  return new Date(cli.updated_at) - new Date(cli.created_at) > 5000;
}

function _renderClientes(lista) {
  const grid  = document.getElementById('clientes-grid');
  const empty = document.getElementById('clientes-empty');
  if (!grid) return;
  grid.querySelectorAll('.cliente-card').forEach(c => c.remove());

  const sub = document.getElementById('clientes-sub');
  if (sub) sub.textContent = `${lista.length} cliente${lista.length !== 1 ? 's' : ''} cadastrado${lista.length !== 1 ? 's' : ''}`;

  if (!lista.length) { if (empty) empty.style.display = 'flex'; return; }
  if (empty) empty.style.display = 'none';

  lista.forEach(cli => {
    const iniciais = cli.nome.split(' ').slice(0,2).map(w => w[0]).join('').toUpperCase();
    const honorsCli = _honorariosDB.filter(h => h.cliente_id === cli.id);
    const procsCli  = [...new Set(honorsCli.map(h => h.processo_id).filter(Boolean))];
    const vencidos  = honorsCli.filter(h => _statusGrupo(h) === 'vencido').length;

    const card = document.createElement('div');
    card.className = 'cliente-card';
    card.dataset.id = cli.id;
    card.innerHTML = `
      <div class="cliente-card-header">
        <div class="cliente-avatar">${_esc(iniciais)}</div>
        <div style="min-width:0">
          <div class="cliente-nome">${_esc(cli.nome)}</div>
          <div class="cliente-doc">${_esc(cli.cpf_cnpj) || '—'}</div>
        </div>
      </div>
      <div class="cliente-card-info">
        ${cli.email    ? `<div class="cliente-info-row"><i class="ti ti-mail"></i>${_esc(cli.email)}</div>` : ''}
        ${cli.telefone ? `<div class="cliente-info-row"><i class="ti ti-phone"></i>${_esc(cli.telefone)}</div>` : ''}
        <div class="cliente-info-row" style="color:var(--gray-300);font-size:10.5px">
          <i class="ti ti-calendar-plus"></i>desde ${_fmtDataCurta(cli.created_at)}${
            cli.updated_at && _foiEditadoDepoisDeCriado(cli)
              ? ` · editado ${_tempoRelativo(cli.updated_at)}`
              : ''}
        </div>
      </div>
      <div class="cliente-card-footer">
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          ${procsCli.length   ? `<span class="cliente-pill processos"><i class="ti ti-briefcase"></i>${procsCli.length} processo${procsCli.length>1?'s':''}</span>` : ''}
          ${honorsCli.length  ? `<span class="cliente-pill honorarios"><i class="ti ti-cash"></i>${honorsCli.length} honorário${honorsCli.length>1?'s':''}</span>` : ''}
          ${vencidos          ? `<span class="cliente-pill vencidos"><i class="ti ti-alert-circle"></i>${vencidos} vencido${vencidos>1?'s':''}</span>` : ''}
        </div>
        <div style="display:flex;gap:6px">
          <button class="cliente-edit-btn" title="Novo honorário pra este cliente" onclick="event.stopPropagation();_novoHonorarioRapido('${cli.id}')">
            <i class="ti ti-plus"></i>
          </button>
          <button class="cliente-edit-btn" title="Editar cliente" onclick="event.stopPropagation();abrirEditarCliente('${cli.id}')">
            <i class="ti ti-pencil"></i>
          </button>
        </div>
      </div>`;
    card.addEventListener('click', () => abrirDetalheCliente(cli.id));
    grid.insertBefore(card, empty);
  });
}

function filtrarClientes(q) {
  const t = (q || '').toLowerCase();
  const filtrado = t
    ? _clientesDB.filter(c =>
        c.nome.toLowerCase().includes(t) ||
        (c.cpf_cnpj || '').toLowerCase().includes(t) ||
        (c.email    || '').toLowerCase().includes(t))
    : _clientesDB;
  _renderClientes(filtrado);
}

async function salvarCliente() {
  const nome = document.getElementById('cli-nome').value.trim();
  if (!nome) { showToast('Informe o nome do cliente.', 'error'); return; }
  const btn = document.getElementById('cli-save-btn');
  btn.disabled = true;
  const uid = window._escritorioId || window._user?.id;
  const { data, error } = await _supabase.from('clientes').insert({
    user_id:   uid,
    nome,
    cpf_cnpj:  document.getElementById('cli-cpf').value.trim()     || null,
    email:     document.getElementById('cli-email').value.trim()    || null,
    telefone:  document.getElementById('cli-telefone').value.trim() || null,
    endereco:  document.getElementById('cli-endereco').value.trim() || null,
    observacoes: document.getElementById('cli-obs').value.trim()    || null,
  }).select().single();
  btn.disabled = false;
  if (error) { showToast('Erro ao salvar: ' + error.message, 'error'); return; }
  showToast('Cliente salvo com sucesso!', 'success');
  closeModal('modal-novo-cliente');
  document.getElementById('modal-novo-cliente').style.zIndex = '';
  ['cli-nome','cli-cpf','cli-email','cli-telefone','cli-endereco','cli-obs'].forEach(id => {
    const el = document.getElementById(id); if (el) el.value = '';
  });
  await carregarClientes();
  // Se foi aberto a partir de um campo "Cliente" (botão + ou fluxo de
  // "cliente não encontrado"), retoma o que estava pendente — preencher o
  // campo de volta, ou re-executar o salvamento da tarefa que estava parado.
  if (_pendenciaAposCliente) { const fn = _pendenciaAposCliente; _pendenciaAposCliente = null; fn(data); }
}

function abrirEditarCliente(id) {
  const cli = _clientesDB.find(c => c.id === id);
  if (!cli) return;
  _clienteAtual = cli;
  document.getElementById('cli-edit-id').value       = cli.id;
  document.getElementById('cli-edit-nome').value     = cli.nome || '';
  document.getElementById('cli-edit-email').value    = cli.email || '';
  document.getElementById('cli-edit-endereco').value = cli.endereco || '';
  document.getElementById('cli-edit-obs').value      = cli.observacoes || '';
  // Popula e formata CPF/CNPJ e telefone
  const cpfEl = document.getElementById('cli-edit-cpf');
  cpfEl.value = cli.cpf_cnpj || '';
  if (cpfEl.value) maskCpfCnpj(cpfEl);
  const telEl = document.getElementById('cli-edit-telefone');
  telEl.value = cli.telefone || '';
  if (telEl.value) maskTelefone(telEl);

  const datasEl = document.getElementById('cli-edit-datas');
  if (datasEl) {
    const criado = cli.created_at ? new Date(cli.created_at).toLocaleDateString('pt-BR') : '—';
    const atualizado = cli.updated_at ? _tempoRelativo(cli.updated_at) : null;
    datasEl.textContent = `Cliente desde ${criado}` + (atualizado ? ` · atualizado ${atualizado}` : '');
  }

  openModal('modal-editar-cliente');
  _carregarERenderizarVinculosCliente(cli.nome);
  popularComentariosCliente(cli);
}

// Atalho que antes era a ação principal de clicar no card — agora é só um
// link dentro do perfil do cliente (ver pedido do Matheus: ir direto pra
// honorários ao clicar não fazia sentido como comportamento padrão).
function abrirHonorariosDoCliente() {
  const id = document.getElementById('cli-edit-id').value;
  if (!id) return;
  closeModal('modal-editar-cliente');
  showPage('honorarios');
  const sel = document.getElementById('hon-filtro-status');
  if (sel) sel.value = '';
  window._honFiltroCliente = id;
  filtrarHonorarios();
}

// Botão "+" direto no card do cliente — pra registrar o honorário no mesmo
// instante em que o cliente paga, sem precisar ir até a página Honorários
// e procurar o nome dele no select.
function _novoHonorarioRapido(clienteId) {
  openModal('modal-novo-honorario');
  setTimeout(() => {
    const sel = document.getElementById('hon-cliente');
    if (sel) sel.value = clienteId;
  }, 100);
}

// ── COMENTÁRIOS DO CLIENTE ──────────────────────────────────────────────────
function popularComentariosCliente(cli) {
  const lista = document.getElementById('cli-comentarios-lista');
  if (!lista) return;
  const comentarios = [...(cli.comentarios || [])].sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));
  if (!comentarios.length) {
    lista.innerHTML = '<div style="color:var(--gray-300);font-size:12.5px">Nenhum comentário ainda.</div>';
    return;
  }
  lista.innerHTML = comentarios.map(c => `
    <div style="background:var(--gray-50);border-radius:8px;padding:8px 10px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <span style="font-size:12px;font-weight:700;color:var(--navy)">${_esc(c.autor_nome || 'Usuário')}</span>
        <span style="font-size:10.5px;color:var(--gray-400)">${_tempoRelativo(c.created_at) || ''}</span>
      </div>
      <div style="font-size:12.5px;color:var(--gray-600);margin-top:2px;white-space:pre-wrap">${_esc(c.texto)}</div>
      ${c.autor_id === window._user?.id
        ? `<div style="text-align:right;margin-top:2px"><span onclick="excluirComentarioCliente('${c.id}')" style="font-size:11px;color:var(--gray-400);cursor:pointer">excluir</span></div>`
        : ''}
    </div>`).join('');
  lista.scrollTop = lista.scrollHeight;
}

async function adicionarComentarioCliente() {
  if (!_clienteAtual) return;
  const area = document.getElementById('cli-comentario-input');
  const btn  = document.getElementById('cli-comentario-btn');
  const texto = area?.value.trim();
  if (!texto) return;

  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="ti ti-loader-2" style="animation:spin .6s linear infinite"></i>'; }

  const entry = {
    id:         crypto.randomUUID(),
    autor_id:   window._user?.id,
    autor_nome: window._user?.user_metadata?.nome || window._user?.email || 'Usuário',
    texto,
    created_at: new Date().toISOString(),
  };
  const { lista: comentarios, error } = await _jsonbAnexarCliente('anexar_comentario_cliente',
    { p_cliente: _clienteAtual.id, p_comentario: entry }, 'comentarios', entry);

  if (btn) { btn.disabled = false; btn.innerHTML = '<i class="ti ti-send"></i>'; }
  if (error) { showToast('Erro ao salvar comentário.', 'error'); return; }

  _clienteAtual.comentarios = comentarios;
  const cliDB = _clientesDB.find(c => c.id === _clienteAtual.id);
  if (cliDB) cliDB.comentarios = comentarios;
  area.value = '';
  popularComentariosCliente(_clienteAtual);
}

async function excluirComentarioCliente(id) {
  if (!_clienteAtual) return;
  const todos = _clienteAtual.comentarios || [];
  const alvo  = todos.find(c => c.id === id);
  if (!alvo || alvo.autor_id !== window._user?.id) return;

  const { lista, error } = await _jsonbRemoverCliente('remover_comentario_cliente',
    { p_cliente: _clienteAtual.id, p_comentario_id: id }, 'comentarios', id);
  if (error) { showToast('Erro ao excluir comentário.', 'error'); return; }

  _clienteAtual.comentarios = lista;
  const cliDB = _clientesDB.find(c => c.id === _clienteAtual.id);
  if (cliDB) cliDB.comentarios = lista;
  popularComentariosCliente(_clienteAtual);
}

// ── VÍNCULOS DO CLIENTE (processos, tarefas, eventos) ──────────────────────
// Não existe cliente_id nessas três tabelas (cliente sempre foi texto
// livre) — o cruzamento é por nome exato (sem diferenciar maiúsculas). Não é
// perfeito (um nome digitado diferente não aparece), mas já resolve "onde
// que eu vi esse cliente" sem precisar de uma migração maior agora.
async function _carregarVinculosCliente(nome) {
  const n = (nome || '').trim();
  const vazio = { processos: [], tarefas: [], eventos: [] };
  if (!n) return vazio;
  const uid = window._escritorioId || window._user?.id;

  const [resProc, resTar, resEv] = await Promise.allSettled([
    _supabase.from('processos').select('id,nome,apelido,numero').eq('user_id', uid).ilike('cliente', n).limit(20),
    _supabase.from('tarefas').select('id,titulo,coluna,quadro_id').eq('user_id', uid).ilike('cliente_manual', n).limit(20),
    // nome_parte só existe depois da migration_eventos_nome_parte.sql — se a
    // coluna ainda não existir, o erro é engolido e essa lista fica vazia.
    _supabase.from('eventos').select('id,titulo,data,tipo').eq('user_id', uid).ilike('nome_parte', n).limit(20),
  ]);

  return {
    processos: resProc.status === 'fulfilled' ? (resProc.value.data || []) : [],
    tarefas:   resTar.status  === 'fulfilled' ? (resTar.value.data  || []) : [],
    eventos:   resEv.status   === 'fulfilled' ? (resEv.value.data   || []) : [],
  };
}

async function _carregarERenderizarVinculosCliente(nome) {
  const el = document.getElementById('cli-vinculos-lista');
  if (el) el.innerHTML = '<div style="color:var(--gray-300)">Carregando…</div>';
  const v = await _carregarVinculosCliente(nome);
  if (!el) return;

  const total = v.processos.length + v.tarefas.length + v.eventos.length;
  if (!total) {
    el.innerHTML = '<div style="color:var(--gray-300)">Nada encontrado com esse nome ainda.</div>';
    return;
  }

  const linhaProc = p => `
    <div style="display:flex;align-items:center;gap:6px">
      <i class="ti ti-briefcase" style="font-size:13px;color:var(--gray-400);flex-shrink:0"></i>
      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${_esc(p.apelido || p.nome || p.numero)}</span>
    </div>`;
  const linhaTar = t => `
    <div style="display:flex;align-items:center;gap:6px;cursor:pointer" onclick="closeModal('modal-editar-cliente');abrirTarefaPorId('${t.id}','${t.quadro_id || ''}')">
      <i class="ti ti-checklist" style="font-size:13px;color:var(--gray-400);flex-shrink:0"></i>
      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${_esc(t.titulo)}</span>
    </div>`;
  const linhaEv = e => `
    <div style="display:flex;align-items:center;gap:6px">
      <i class="ti ti-calendar" style="font-size:13px;color:var(--gray-400);flex-shrink:0"></i>
      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${_esc(e.titulo)}</span>
    </div>`;

  el.innerHTML = [...v.processos.map(linhaProc), ...v.tarefas.map(linhaTar), ...v.eventos.map(linhaEv)].join('');
}

async function atualizarCliente() {
  const id   = document.getElementById('cli-edit-id').value;
  const nome = document.getElementById('cli-edit-nome').value.trim();
  if (!nome) { showToast('Informe o nome.', 'error'); return; }
  const { error } = await _supabase.from('clientes').update({
    nome,
    cpf_cnpj:    document.getElementById('cli-edit-cpf').value.trim()      || null,
    email:       document.getElementById('cli-edit-email').value.trim()     || null,
    telefone:    document.getElementById('cli-edit-telefone').value.trim()  || null,
    endereco:    document.getElementById('cli-edit-endereco').value.trim()  || null,
    observacoes: document.getElementById('cli-edit-obs').value.trim()       || null,
    updated_at:  new Date().toISOString(),
  }).eq('id', id);
  if (error) { showToast('Erro: ' + error.message, 'error'); return; }
  showToast('Cliente atualizado!', 'success');
  closeModal('modal-editar-cliente');
  await carregarClientes();
}

async function excluirCliente(id) {
  if (!confirm('Excluir este cliente? Os honorários vinculados perderão a referência.')) return;
  await _supabase.from('clientes').delete().eq('id', id);
  showToast('Cliente removido.', 'success');
  closeModal('modal-editar-cliente');
  await carregarClientes();
}

// Clicar no card abre o perfil do cliente (antes ia direto pra honorários
// filtrado — o atalho continua existindo, só que como link dentro do
// perfil: abrirHonorariosDoCliente()).
function abrirDetalheCliente(id) {
  abrirEditarCliente(id);
}

// ── HONORÁRIOS ────────────────────────────────────────────────────────────────

const _HON_VIS_KEY = 'hon_valores_ocultos';

function _aplicarVisHonorarios() {
  const oculto = localStorage.getItem(_HON_VIS_KEY) === '1';
  const page   = document.getElementById('page-honorarios');
  const icon   = document.getElementById('hon-vis-icon');
  const label  = document.getElementById('hon-vis-label');
  if (!page) return;
  if (oculto) {
    page.classList.add('hon-oculto');
    if (icon)  { icon.className  = 'ti ti-eye-off'; }
    if (label) { label.textContent = 'Mostrar'; }
  } else {
    page.classList.remove('hon-oculto');
    if (icon)  { icon.className  = 'ti ti-eye'; }
    if (label) { label.textContent = 'Ocultar'; }
  }
}

function toggleHonVisibilidade() {
  const oculto = localStorage.getItem(_HON_VIS_KEY) === '1';
  localStorage.setItem(_HON_VIS_KEY, oculto ? '0' : '1');
  _aplicarVisHonorarios();
}

async function carregarHonorarios() {
  const uid = window._escritorioId || window._user?.id;
  if (!uid) return;
  const [{ data }, pags] = await Promise.all([
    _supabase.from('honorarios').select('*, clientes(nome)').order('data_vencimento', { ascending: true }),
    _supabase.from('honorario_pagamentos').select('id, honorario_id, valor, data_pagamento, observacao, created_at')
      .order('data_pagamento', { ascending: true }),
  ]);
  _honPagamentosOk = !pags.error;
  const porHonorario = {};
  for (const p of (pags.data || [])) (porHonorario[p.honorario_id] ||= []).push(p);
  _honorariosDB = (data || []).map(h => {
    const item = { ...h, cliente_nome: h.clientes?.nome || null, _pags: porHonorario[h.id] || [] };
    item._calc = HonCalc.calcular(item, item._pags);
    return item;
  });
  _honCacheParcelas = {};
  _renderHonorarios(_honorariosDB);
  _atualizarKpisHon();
  _atualizarBadgeHon();
  _popularSelectsClientes();
  _popularSelectsProcessos();
  atualizarPrazosDash();
  _renderAtividadeRecente();
  // Honorários chegam em paralelo com os eventos: sem redesenhar aqui, o "$"
  // do calendário só aparecia quando os honorários ganhavam a corrida.
  buildMiniCal();
  if (document.getElementById('page-calendario')?.classList.contains('active')) buildFullCal();
}

// Pago / vencido / em dia sai da conta (HonCalc), nunca do campo status: até
// 11/2026 a tela trocava o status pra 'vencido' só na memória e, se o advogado
// abrisse e salvasse, gravava 'vencido' no banco — o e-mail diário procura
// 'pendente' e o lembrete parava de sair.
function _statusGrupo(h) {
  return h._calc?.grupo || 'pendente';
}

// Cobranças (de todos os honorários) até a data `ate` — o calendário navega
// meses à frente e a mensalidade precisa aparecer lá também.
function _honParcelasAte(ate) {
  if (_honCacheParcelas[ate]) return _honCacheParcelas[ate];
  const lista = [];
  for (const h of (_honorariosDB || [])) {
    if (h.status === 'cancelado') continue;
    const calc = ate <= HonCalc.fimDoMes(HonCalc.hojeISO(), 1) ? h._calc : HonCalc.calcular(h, h._pags, { ate });
    for (const p of (calc?.parcelas || [])) if (p.venc && p.venc <= ate) lista.push({ h, p });
  }
  return (_honCacheParcelas[ate] = lista);
}

const _honBRL = v => 'R$ ' + _fmtValor(v);
function _honMesAno(iso) {
  if (!iso) return '';
  const [a, m] = iso.split('-');
  return `${HonCalc.MESES[Number(m) - 1]}/${a}`;
}

function _renderHonorarios(lista) {
  const container = document.getElementById('honorarios-lista');
  const empty     = document.getElementById('honorarios-empty');
  if (!container) return;
  container.querySelectorAll('.hon-grupo,.hon-card').forEach(el => el.remove());

  if (!lista.length) { if (empty) empty.style.display = 'flex'; return; }
  if (empty) empty.style.display = 'none';

  const grupos = { vencido:[], semana:[], pendente:[], pago:[], cancelado:[] };
  lista.forEach(h => grupos[_statusGrupo(h)].push(h));

  const labels = {
    vencido:   { icon:'ti-alert-circle', label:'Vencidos' },
    semana:    { icon:'ti-clock',        label:'Vencem esta semana' },
    pendente:  { icon:'ti-coin',         label:'Pendentes' },
    pago:      { icon:'ti-circle-check', label:'Pagos' },
    cancelado: { icon:'ti-ban',          label:'Cancelados' },
  };

  ['vencido','semana','pendente','pago','cancelado'].forEach(g => {
    if (!grupos[g].length) return;
    const titulo = document.createElement('div');
    titulo.className = `hon-grupo-titulo ${g} hon-grupo`;
    titulo.innerHTML = `<i class="ti ${labels[g].icon}"></i>${labels[g].label} (${grupos[g].length})`;
    container.insertBefore(titulo, empty);

    grupos[g].forEach(h => {
      const card = _buildHonCard(h, g);
      container.insertBefore(card, empty);
    });
  });
}

function _buildHonCard(h, grupo) {
  const card = document.createElement('div');
  card.className = `hon-card ${grupo}`;
  card.dataset.id = h.id;

  const tipoIcone = { fixo:'ti-file-dollar', exito:'ti-trophy', hora:'ti-clock-hour-4', recorrente:'ti-refresh' };
  const tipoLabel = { fixo:'Fixo', exito:'Êxito', hora:'Hora', recorrente:'Recorrente' };

  const c = h._calc;
  // Data que importa: a da cobrança em aberto mais antiga (num mensal, a
  // data_vencimento é só a 1ª cobrança e fica pra trás em um mês).
  const vencRef  = c?.vencidas[0]?.venc || c?.proxima?.venc || h.data_vencimento;
  const vencStr  = vencRef ? _fmtData(vencRef) : '—';
  const procLabel = h.processo_id
    ? (window._processosDB||[]).find(p => p.id === h.processo_id)?.apelido
      || (window._processosDB||[]).find(p => p.id === h.processo_id)?.nome
      || 'Processo vinculado'
    : null;

  const pagar = (grupo === 'vencido' || grupo === 'semana' || grupo === 'pendente')
    ? `<button class="hon-pagar-btn" onclick="event.stopPropagation();abrirPagamentoHon('${h.id}')">
        <i class="ti ti-cash"></i> Registrar pagamento
       </button>`
    : '';

  // Badge de status só para pago/cancelado — pendentes já estão identificados pelo grupo
  const statusBadge = (grupo === 'pago' || grupo === 'cancelado')
    ? `<span class="hon-status-badge ${grupo}">${grupo === 'pago' ? 'Quitado' : 'Cancelado'}</span>`
    : '';

  let valorHtml = _honBRL(h.valor);
  if (c?.forma === 'recorrente') valorHtml += `<span class="hon-valor-sufixo">${HonCalc.sufixoPeriodo(c.periodicidade)}</span>`;
  const sub = c?.forma === 'parcelado' ? `${c.n}× de ${_honBRL(c.valorParcela)}`
    : c?.forma === 'recorrente' && c.n ? `${c.n} cobranças` : '';

  card.innerHTML = `
    <div class="hon-card-icon"><i class="ti ${c?.forma === 'recorrente' ? 'ti-refresh' : (tipoIcone[h.tipo] || 'ti-cash')}"></i></div>
    <div class="hon-card-body">
      <div class="hon-card-desc">${_esc(h.descricao)}</div>
      <div class="hon-card-meta">
        ${h.cliente_nome ? `<span class="hon-meta-item"><i class="ti ti-user"></i>${_esc(h.cliente_nome)}</span>` : ''}
        ${procLabel      ? `<span class="hon-meta-item"><i class="ti ti-briefcase"></i>${_esc(procLabel)}</span>` : ''}
        <span class="hon-meta-item"><i class="ti ti-calendar"></i>${vencStr}</span>
        <span class="hon-tipo-badge">${tipoLabel[h.tipo] || h.tipo}</span>
      </div>
    </div>
    <div class="hon-card-right">
      <div class="hon-valor">${valorHtml}</div>
      ${sub ? `<div class="hon-card-sub">${sub}</div>` : ''}
      ${_honSituacaoHtml(h)}
      ${statusBadge}
      ${pagar}
    </div>`;
  card.addEventListener('click', () => abrirEditarHonorario(h.id));
  return card;
}

// Uma linha dizendo onde o cliente está: atraso, quanto falta do mês, até
// quando está pago.
function _honSituacaoHtml(h) {
  const c = h._calc;
  if (!c || c.grupo === 'cancelado') return '';
  const linha = (cls, txt) => `<div class="hon-sit ${cls}">${txt}</div>`;
  const credito = c.credito > 0 ? linha('ok', `Crédito de ${_honBRL(c.credito)}`) : '';
  if (c.grupo === 'pago') return linha('ok', c.ultimoPagamento ? `Pago em ${_fmtData(c.ultimoPagamento)}` : 'Quitado') + credito;
  if (c.vencidas.length) {
    const qtd = c.vencidas.length > 1 ? ` · ${c.vencidas.length} cobranças` : '';
    return linha('atraso', `${_honBRL(c.emAtraso)} em atraso${qtd}`);
  }
  if (c.proxima && c.proxima.pago > 0) {
    const de = c.forma === 'avista' ? '' : ` de ${c.forma === 'parcelado' ? 'parcela ' + c.proxima.n : c.proxima.rotulo}`;
    return linha('parcial', `Falta ${_honBRL(c.proxima.falta)}${de}`);
  }
  if (c.forma === 'recorrente' && c.pagoAte) return linha('ok', `Pago até ${c.pagoAte.rotulo}`);
  if (c.forma === 'parcelado' && c.totalPago > 0) return linha('ok', `Pago ${_honBRL(c.totalPago)} de ${_honBRL(c.totalContrato)}`);
  return '';
}

function _fmtValor(v) {
  return Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits:2, maximumFractionDigits:2 });
}

function _parseValorMoeda(str) {
  if (!str) return null;
  const limpo = String(str).replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(,|$))/g, '').replace(',', '.');
  const n = parseFloat(limpo);
  return isNaN(n) ? null : n;
}

function _fmtData(d) {
  if (!d) return '—';
  const [y,m,day] = d.split('-');
  return `${day}/${m}/${y}`;
}

function _atualizarKpisHon() {
  const agora = new Date(); agora.setHours(0,0,0,0);
  const mesAtual = agora.getMonth(); const anoAtual = agora.getFullYear();
  let mesAnt = mesAtual - 1, anoAnt = anoAtual;
  if (mesAnt < 0) { mesAnt = 11; anoAnt--; }

  // Somas em centavos — somar reais em ponto flutuante erra o centavo.
  const cent = v => Math.round(Number(v || 0) * 100);
  const chaveMes  = (a, m) => `${a}-${String(m + 1).padStart(2, '0')}`;
  const mesAtualK = chaveMes(anoAtual, mesAtual), mesAntK = chaveMes(anoAnt, mesAnt);
  let receber = 0, mesPago = 0, vencidos = 0, faturado = 0, mesPagoAnterior = 0;
  _honorariosDB.forEach(h => {
    const c = h._calc;
    if (!c) return;
    // Recebido = dinheiro que entrou no mês (pela data do pagamento), inclusive
    // entrada e adiantamento — mesmo que o honorário tenha sido cancelado depois.
    for (const p of c.pagamentos) {
      const k = String(p.data_pagamento || '').slice(0, 7);
      if (k === mesAtualK) mesPago += cent(p.valor);
      if (k === mesAntK)   mesPagoAnterior += cent(p.valor);
    }
    if (h.status === 'cancelado') return;
    receber  += cent(c.aReceber);
    vencidos += cent(c.emAtraso);
    for (const p of c.parcelas) if (String(p.venc || '').slice(0, 7) === mesAtualK) faturado += cent(p.valor);
  });
  [receber, mesPago, vencidos, faturado, mesPagoAnterior] = [receber, mesPago, vencidos, faturado, mesPagoAnterior].map(v => v / 100);

  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = 'R$ ' + _fmtValor(v); };
  set('hon-val-receber',  receber);
  set('hon-val-mes',      mesPago);
  set('hon-val-venc',     vencidos);
  set('hon-val-faturado', faturado);

  _renderComparativoHon(mesPago, mesPagoAnterior);
  _renderGraficoHon();
  _aplicarHonDashConfig();
}

function _renderComparativoHon(atual, anterior) {
  const card  = document.querySelector('.hon-kpi-card[data-widget="comparativo"]');
  const valEl = document.getElementById('hon-val-comparativo');
  const setaEl = document.getElementById('hon-comp-seta');
  if (!card || !valEl) return;
  card.classList.remove('hon-comparativo-up', 'hon-comparativo-down');

  if (anterior === 0 && atual === 0) { valEl.textContent = '—'; return; }
  if (anterior === 0) {
    card.classList.add('hon-comparativo-up');
    if (setaEl) setaEl.className = 'ti ti-arrow-up-right';
    valEl.textContent = 'Novo · R$ ' + _fmtValor(atual);
    return;
  }
  const variacao = ((atual - anterior) / anterior) * 100;
  const subiu = variacao >= 0;
  card.classList.add(subiu ? 'hon-comparativo-up' : 'hon-comparativo-down');
  if (setaEl) setaEl.className = subiu ? 'ti ti-arrow-up-right' : 'ti ti-arrow-down-right';
  valEl.textContent = (subiu ? '+' : '') + variacao.toFixed(0) + '%';
}

function _fmtValorCompacto(v) {
  if (v >= 10000) return Math.round(v / 1000) + 'k';
  if (v >= 1000)  return (v / 1000).toFixed(1).replace('.', ',') + 'k';
  return String(Math.round(v));
}

function _renderGraficoHon() {
  const container = document.getElementById('hon-chart-bars');
  if (!container) return;
  const agora = new Date();
  const meses = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(agora.getFullYear(), agora.getMonth() - i, 1);
    meses.push({ mes: d.getMonth(), ano: d.getFullYear(), valor: 0 });
  }
  _honorariosDB.forEach(h => {
    for (const p of (h._calc?.pagamentos || [])) {
      if (!p.data_pagamento) continue;
      const [a, m] = p.data_pagamento.split('-').map(Number);
      const item = meses.find(x => x.mes === m - 1 && x.ano === a);
      if (item) item.valor += Number(p.valor);
    }
  });
  const max = Math.max(...meses.map(m => m.valor), 1);
  const nomes = ['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'];
  container.innerHTML = meses.map((m, i) => `
    <div class="hon-chart-col${i === meses.length - 1 ? ' atual' : ''}">
      <div class="hon-chart-bar-val">${_fmtValorCompacto(m.valor)}</div>
      <div class="hon-chart-bar" style="height:${Math.max(3, Math.round(m.valor / max * 100))}%" title="R$ ${_fmtValor(m.valor)}"></div>
      <div class="hon-chart-bar-label">${nomes[m.mes]}</div>
    </div>
  `).join('');
}

const HON_WIDGETS_DEFAULT = [
  { id: 'receber',     label: 'A Receber' },
  { id: 'mes',         label: 'Recebido este mês' },
  { id: 'venc',        label: 'Vencidos' },
  { id: 'faturado',    label: 'Faturado no mês' },
  { id: 'comparativo', label: 'Vs. mês anterior' },
  { id: 'grafico',     label: 'Gráfico — últimos 6 meses' },
];

function _honDashConfig() {
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem('hon_dashboard_widgets') || '[]'); } catch (e) { saved = []; }
  const validIds = HON_WIDGETS_DEFAULT.map(w => w.id);
  const config = saved.filter(w => validIds.includes(w.id));
  const presentes = config.map(w => w.id);
  HON_WIDGETS_DEFAULT.forEach(w => { if (!presentes.includes(w.id)) config.push({ id: w.id, visible: true }); });
  return config;
}

function _aplicarHonDashConfig() {
  const row = document.getElementById('hon-kpi-row');
  if (!row) return;
  _honDashConfig().forEach(w => {
    const card = row.querySelector(`[data-widget="${w.id}"]`);
    if (!card) return;
    card.style.display = w.visible ? '' : 'none';
    row.appendChild(card);
  });
}

function abrirPersonalizarHon() {
  const list = document.getElementById('hon-wlist');
  if (!list) return;
  list.innerHTML = _honDashConfig().map(w => {
    const meta = HON_WIDGETS_DEFAULT.find(x => x.id === w.id);
    return `
      <div class="hon-wlist-item" draggable="true" data-id="${w.id}"
        ondragstart="_honWDragStart(event)" ondragover="_honWDragOver(event)"
        ondrop="_honWDrop(event)" ondragend="_honWDragEnd(event)">
        <i class="ti ti-grip-vertical hon-wlist-drag"></i>
        <label class="hon-wlist-check">
          <input type="checkbox" ${w.visible ? 'checked' : ''}>
          <span>${meta ? meta.label : w.id}</span>
        </label>
      </div>`;
  }).join('');
  openModal('modal-personalizar-hon');
}

let _honWDragEl = null;
function _honWDragStart(ev) {
  _honWDragEl = ev.currentTarget;
  ev.currentTarget.classList.add('dragging');
  ev.dataTransfer.effectAllowed = 'move';
}
function _honWDragOver(ev) {
  ev.preventDefault();
  if (ev.currentTarget !== _honWDragEl) ev.currentTarget.classList.add('drag-over');
}
function _honWDrop(ev) {
  ev.preventDefault();
  const target = ev.currentTarget;
  target.classList.remove('drag-over');
  if (!_honWDragEl || target === _honWDragEl) return;
  const items = [...target.parentElement.children];
  if (items.indexOf(_honWDragEl) < items.indexOf(target)) target.after(_honWDragEl);
  else target.before(_honWDragEl);
}
function _honWDragEnd(ev) {
  ev.currentTarget.classList.remove('dragging');
  document.querySelectorAll('.hon-wlist-item.drag-over').forEach(el => el.classList.remove('drag-over'));
  _honWDragEl = null;
}

function salvarPersonalizarHon() {
  const list = document.getElementById('hon-wlist');
  const config = [...list.children].map(item => ({
    id: item.dataset.id,
    visible: item.querySelector('input[type="checkbox"]').checked,
  }));
  localStorage.setItem('hon_dashboard_widgets', JSON.stringify(config));
  closeModal('modal-personalizar-hon');
  _aplicarHonDashConfig();
}

function _atualizarBadgeHon() {
  const venc = _honorariosDB.filter(h => _statusGrupo(h) === 'vencido').length;
  const badge = document.getElementById('badge-honorarios-venc');
  if (badge) { badge.textContent = venc; badge.style.display = venc ? '' : 'none'; }
}

function filtrarHonorarios() {
  const q     = (document.getElementById('hon-search')?.value || '').toLowerCase();
  const st    = document.getElementById('hon-filtro-status')?.value || '';
  const tipo  = document.getElementById('hon-filtro-tipo')?.value   || '';
  const cliId = window._honFiltroCliente || '';

  const lista = _honorariosDB.filter(h => {
    const g = _statusGrupo(h);
    if (st && !(g === st || (st === 'pendente' && g === 'semana'))) return false;
    if (tipo && h.tipo   !== tipo) return false;
    if (cliId && h.cliente_id !== cliId) return false;
    if (q) {
      const proc = (window._processosDB||[]).find(p => p.id === h.processo_id);
      const procNome = proc?.apelido || proc?.nome || '';
      return (
        h.descricao.toLowerCase().includes(q) ||
        (h.cliente_nome || '').toLowerCase().includes(q) ||
        procNome.toLowerCase().includes(q)
      );
    }
    return true;
  });
  _renderHonorarios(lista);
}

// ── Pagamentos ───────────────────────────────────────────────────────────────
// Cada valor recebido vira uma linha em honorario_pagamentos e é abatido da
// cobrança mais antiga em aberto (HonCalc). Pagamento parcial e adiantamento
// de vários meses são o mesmo gesto: o advogado só diz quanto recebeu.

function abrirPagamentoHon(id) {
  const h = _honorariosDB.find(x => x.id === id);
  if (!h) return;
  if (!_honPagamentosOk) {
    showToast('O registro de pagamentos ainda não foi ativado no banco (migration_honorario_pagamentos.sql).', 'error');
    return;
  }
  const c = h._calc;
  document.getElementById('hon-pag-hid').value = id;
  const sugestao = c.emAtraso || c.proxima?.falta || 0;
  document.getElementById('hon-pag-valor').value = sugestao ? _fmtValor(sugestao) : '';
  document.getElementById('hon-pag-data').value  = HonCalc.hojeISO();
  document.getElementById('hon-pag-obs').value   = '';

  const valorAcordo = c.forma === 'recorrente' ? `${_honBRL(c.valorParcela)}${HonCalc.sufixoPeriodo(c.periodicidade)}`
    : c.forma === 'parcelado' ? `${_honBRL(c.totalContrato)} em ${c.n}×` : _honBRL(c.totalContrato);
  document.getElementById('hon-pag-resumo').innerHTML = `
    <div class="hon-pag-resumo-desc">${_esc(h.descricao)}</div>
    <div class="hon-pag-resumo-meta">${h.cliente_nome ? _esc(h.cliente_nome) + ' · ' : ''}${valorAcordo}${c.totalPago ? ` · já recebido ${_honBRL(c.totalPago)}` : ''}</div>
    ${_honSituacaoHtml(h)}`;

  const atalhos = [];
  if (c.emAtraso > 0) atalhos.push(['Atrasado', c.emAtraso]);
  if (c.proxima && !(c.emAtraso > 0 && c.proxima.situacao === 'vencida')) {
    atalhos.push([c.forma === 'avista' ? 'Restante' : (c.forma === 'parcelado' ? `Parcela ${c.proxima.n}` : c.proxima.rotulo), c.proxima.falta]);
  }
  if (c.finito) {
    const restante = c.parcelas.reduce((s, p) => s + p._faltaC, 0) / 100;
    if (restante > 0 && !atalhos.some(([, v]) => v === restante)) atalhos.push(['Quitar tudo', restante]);
  } else if (c.proxima) {
    // Mensal: atalho pra adiantar o que falta desta cobrança + as 2 seguintes
    const tres = c.proxima.falta + c.valorParcela * 2;
    atalhos.push(['Esta + 2 seguintes', Math.round(tres * 100) / 100]);
  }
  document.getElementById('hon-pag-atalhos').innerHTML = atalhos.map(([rot, v]) =>
    `<button type="button" class="hon-pag-atalho" onclick="document.getElementById('hon-pag-valor').value='${_fmtValor(v)}';_honPreviaPagamento()">${_esc(rot)}: <strong>${_honBRL(v)}</strong></button>`).join('');

  _honPreviaPagamento();
  openModal('modal-pagamento-hon');
  setTimeout(() => document.getElementById('hon-pag-valor')?.select(), 50);
}

function _honPreviaPagamento() {
  const box = document.getElementById('hon-pag-previa');
  const h   = _honorariosDB.find(x => x.id === document.getElementById('hon-pag-hid').value);
  const valor = _parseValorMoeda(document.getElementById('hon-pag-valor').value);
  const data  = document.getElementById('hon-pag-data').value || HonCalc.hojeISO();
  if (!box) return;
  if (!h || !valor || valor <= 0) { box.innerHTML = ''; return; }
  const s = HonCalc.simularPagamento(h, h._pags, valor, data);
  const MAX = 6;
  const linhas = s.efeitos.slice(0, MAX).map(e => `
    <li class="${e.quitou ? 'quita' : 'abate'}">
      <span>${_esc(e.rotulo)}${e.venc && e.rotulo !== _honMesAno(e.venc) ? ` <em>vence ${_fmtData(e.venc)}</em>` : ''}</span>
      <span>${e.quitou ? 'quita' : 'abate'} <strong>${_honBRL(e.aplicado)}</strong>${e.quitou ? '' : ` · falta ${_honBRL(e.falta)}`}</span>
    </li>`).join('');
  const mais = s.efeitos.length > MAX ? `<li class="mais">+ ${s.efeitos.length - MAX} cobranças adiantadas</li>` : '';
  const credito = s.credito > 0
    ? `<div class="hon-previa-credito">Sobram ${_honBRL(s.credito)} de crédito — o acordo não tem mais cobranças pra abater.</div>` : '';
  box.innerHTML = `<div class="hon-previa-titulo">Este pagamento</div><ul>${linhas}${mais}</ul>${credito}`;
}

async function salvarPagamentoHon() {
  const id = document.getElementById('hon-pag-hid').value;
  const h  = _honorariosDB.find(x => x.id === id);
  const valor = _parseValorMoeda(document.getElementById('hon-pag-valor').value);
  const data  = document.getElementById('hon-pag-data').value;
  if (!h) return;
  if (!valor || valor <= 0) { showToast('Informe o valor recebido.', 'error'); return; }
  if (!data) { showToast('Informe a data em que recebeu.', 'error'); return; }
  const btn = document.getElementById('hon-pag-salvar');
  btn.disabled = true;
  const { error } = await _supabase.from('honorario_pagamentos').insert({
    honorario_id:   id,
    user_id:        h.user_id,
    valor,
    data_pagamento: data,
    observacao:     document.getElementById('hon-pag-obs').value.trim() || null,
  });
  btn.disabled = false;
  if (error) { showToast('Erro ao registrar: ' + error.message, 'error'); return; }
  closeModal('modal-pagamento-hon');
  showToast(`Pagamento de ${_honBRL(valor)} registrado!`, 'success');
  await carregarHonorarios();
  _reabrirFinanceiroSeAberto(id);
}

async function excluirPagamentoHon(hid, pid) {
  const h = _honorariosDB.find(x => x.id === hid);
  const p = h?._calc?.pagamentos.find(x => x.id === pid);
  if (!h || !p) return;
  const ok = await _confirmar(
    `${_honBRL(p.valor)} de ${_fmtData(p.data_pagamento)} deixa de contar como recebido, e as cobranças que ele quitava voltam a ficar em aberto.`,
    'Apagar este pagamento?', { textoOk: 'Apagar', perigo: true, icone: '🗑️' });
  if (!ok) return;
  // Pagamentos do jeito antigo moram no próprio honorário: desfazer é limpar o campo.
  const r = pid === 'legado-entrada' ? await _supabase.from('honorarios').update({ valor_entrada: null }).eq('id', hid)
    : pid === 'legado-pago'          ? await _supabase.from('honorarios').update({ status: 'pendente', data_pagamento: null }).eq('id', hid)
    : await _supabase.from('honorario_pagamentos').delete().eq('id', pid);
  if (r.error) { showToast('Erro ao apagar: ' + r.error.message, 'error'); return; }
  showToast('Pagamento apagado.', 'success');
  await carregarHonorarios();
  _reabrirFinanceiroSeAberto(hid);
}

function _reabrirFinanceiroSeAberto(id) {
  const aberto = document.getElementById('modal-editar-honorario')?.classList.contains('open');
  if (!aberto || document.getElementById('hon-edit-id').value !== id) return;
  const h = _honorariosDB.find(x => x.id === id);
  if (h) _renderFinanceiroHon(h);
}

// Quadro de cobranças e pagamentos dentro do "Editar honorário".
function _renderFinanceiroHon(h) {
  const box = document.getElementById('hon-edit-financeiro');
  if (!box) return;
  const c = h._calc;
  if (!c) { box.innerHTML = ''; return; }

  const chip = { quitada: ['ok', 'Paga'], parcial: ['parcial', 'Parcial'], vencida: ['atraso', 'Em atraso'], aberta: ['aberta', 'A vencer'] };
  // Mostra o que já aconteceu + as 2 próximas em aberto; num mensal antigo,
  // as quitadas mais velhas viram uma linha só.
  let abertasMostradas = 0;
  let linhas = c.parcelas.filter(p => p.situacao !== 'aberta' || abertasMostradas++ < 2);
  let ocultas = 0;
  if (linhas.length > 12) { ocultas = linhas.length - 12; linhas = linhas.slice(-12); }
  // 3 colunas (a data vai embaixo do nome da cobrança): com 5, a tabela
  // passava da largura da janela no notebook e no celular.
  const situacaoTxt = { quitada: 'Paga', aberta: 'A vencer', vencida: 'Em atraso', parcial: 'Parcial' };
  const faltaLinha  = p => p.pago && p.falta ? `<div class="hon-parc-venc">falta ${_honBRL(p.falta)}</div>` : '';
  const tabela = `
    <table class="hon-parc-tab">
      <thead><tr><th>Cobrança</th><th class="num">Valor</th><th>Situação</th></tr></thead>
      <tbody>
        ${ocultas ? `<tr class="hon-parc-ocultas"><td colspan="3">${ocultas} cobrança${ocultas > 1 ? 's' : ''} anterior${ocultas > 1 ? 'es' : ''} paga${ocultas > 1 ? 's' : ''}</td></tr>` : ''}
        ${linhas.map(p => `<tr>
          <td>${_esc(p.rotulo)}${p.venc ? `<div class="hon-parc-venc">vence ${_fmtData(p.venc)}</div>` : ''}</td>
          <td class="num">${_honBRL(p.valor)}</td>
          <td><span class="hon-parc-chip ${chip[p.situacao][0]}">${situacaoTxt[p.situacao]}</span>${faltaLinha(p)}</td>
        </tr>`).join('')}
      </tbody>
    </table>`;

  const pags = c.pagamentos.slice().reverse();
  const listaPags = pags.length ? pags.map(p => `
    <div class="hon-pag-item">
      <div><strong class="hon-valor-sec">${_honBRL(p.valor)}</strong> <span>em ${_fmtData(p.data_pagamento)}</span>
        ${p.observacao ? `<div class="hon-pag-obs">${_esc(p.observacao)}</div>` : ''}</div>
      <button type="button" class="hon-pag-del" title="Apagar este pagamento" onclick="excluirPagamentoHon('${h.id}','${p.id}')"><i class="ti ti-trash"></i></button>
    </div>`).join('')
    : `<div class="hon-pag-vazio">Nenhum pagamento registrado ainda.</div>`;

  const resumo = [`Recebido <strong>${_honBRL(c.totalPago)}</strong>`];
  if (c.finito) resumo.push(`de <strong>${_honBRL(c.totalContrato)}</strong>`);
  if (c.emAtraso) resumo.push(`· <span class="atraso">em atraso ${_honBRL(c.emAtraso)}</span>`);
  if (c.credito)  resumo.push(`· crédito ${_honBRL(c.credito)}`);

  box.innerHTML = `
    <div class="hon-fin-topo">
      <div class="hon-fin-titulo">Cobranças e pagamentos</div>
      ${h.status !== 'cancelado' && c.grupo !== 'pago' ? `<button type="button" class="hon-pagar-btn" onclick="abrirPagamentoHon('${h.id}')"><i class="ti ti-cash"></i> Registrar pagamento</button>` : ''}
    </div>
    ${_honPagamentosOk ? '' : `<div class="hon-fin-aviso">O registro de pagamentos ainda não foi ativado no banco. Por enquanto só aparecem a entrada e o "pago" antigos.</div>`}
    <div class="hon-fin-resumo">${resumo.join(' ')}</div>
    ${tabela}
    <div class="hon-fin-subtitulo">Pagamentos recebidos</div>
    <div class="hon-pag-lista">${listaPags}</div>`;
}

function honSetCobranca(tipo) {
  document.getElementById('hon-cobranca-tipo').value = tipo;
  ['avista','parcelado','recorrente'].forEach(t => {
    document.getElementById('hon-pill-' + t)?.classList.toggle('active', t === tipo);
  });
  document.getElementById('hon-avista-box').style.display    = tipo === 'avista'     ? ''     : 'none';
  const pb = document.getElementById('hon-parcelado-box');
  if (pb) pb.style.display  = tipo === 'parcelado'  ? 'flex' : 'none';
  const rb = document.getElementById('hon-recorr-box');
  if (rb) rb.style.display  = tipo === 'recorrente' ? 'flex' : 'none';
  // No recorrente o valor é o de CADA cobrança (é assim que HonCalc lê)
  const lbl = document.getElementById('hon-valor-label');
  if (lbl) lbl.textContent = tipo === 'recorrente' ? 'Valor de cada cobrança (R$) *' : 'Valor total (R$) *';
  honCalcParcela();
}

function honCalcParcela() {
  const valor = _parseValorMoeda(document.getElementById('hon-valor')?.value) || 0;
  const qtd   = parseInt(document.getElementById('hon-parcelas-qtd')?.value) || 1;
  const label = document.getElementById('hon-parcela-valor');
  if (label) label.textContent = valor > 0 ? 'R$ ' + _fmtValor(valor / qtd) : 'R$ —';
}

function honSetCobrancaEdit(tipo) {
  document.getElementById('hon-edit-cobranca-tipo').value = tipo;
  ['avista','parcelado','recorrente'].forEach(t => {
    document.getElementById('hon-epill-' + t)?.classList.toggle('active', t === tipo);
  });
  document.getElementById('hon-edit-avista-box').style.display    = tipo === 'avista'     ? ''     : 'none';
  const pb = document.getElementById('hon-edit-parcelado-box');
  if (pb) pb.style.display  = tipo === 'parcelado'  ? 'flex' : 'none';
  const rb = document.getElementById('hon-edit-recorr-box');
  if (rb) rb.style.display  = tipo === 'recorrente' ? 'flex' : 'none';
  const lbl = document.getElementById('hon-edit-valor-label');
  if (lbl) lbl.textContent = tipo === 'recorrente' ? 'Valor de cada cobrança (R$) *' : 'Valor total (R$) *';
  honEditCalcParcela();
}

function honEditCalcParcela() {
  const valor = _parseValorMoeda(document.getElementById('hon-edit-valor')?.value) || 0;
  const qtd   = parseInt(document.getElementById('hon-edit-parcelas-qtd')?.value) || 1;
  const label = document.getElementById('hon-edit-parcela-valor');
  if (label) label.textContent = valor > 0 ? 'R$ ' + _fmtValor(valor / qtd) : 'R$ —';
}

function _popularSelectsClientes() {
  ['hon-cliente','hon-edit-cliente'].forEach(id => {
    const sel = document.getElementById(id);
    if (!sel) return;
    const cur = sel.value;
    sel.innerHTML = '<option value="">— Sem cliente vinculado —</option>';
    _clientesDB.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.id; opt.textContent = c.nome;
      sel.appendChild(opt);
    });
    if (cur) sel.value = cur;
  });
}

function _popularSelectsProcessos() {
  ['hon-processo','hon-edit-processo'].forEach(id => {
    const sel = document.getElementById(id);
    if (!sel) return;
    const cur = sel.value;
    // Arquivado é status 'Arquivado' — a coluna `arquivado` não existe, e o
    // filtro antigo deixava processo arquivado aparecer pra vincular.
    const todos = (window._processosDB || []).filter(p => p.status !== 'Arquivado');
    const favs  = todos.filter(p =>  p.favorito);
    const resto = todos.filter(p => !p.favorito);
    const mkOpt = p => { const o = document.createElement('option'); o.value = p.id; o.textContent = _labelProcesso(p).substring(0, 80); return o; };
    const mkGroup = (label, lista) => { const g = document.createElement('optgroup'); g.label = label; lista.forEach(p => g.appendChild(mkOpt(p))); return g; };
    sel.innerHTML = '<option value="">— Sem processo vinculado —</option>';
    if (favs.length)  sel.appendChild(mkGroup('⭐ Favoritos', favs));
    if (resto.length) sel.appendChild(mkGroup('Processos', resto));
    if (cur) sel.value = cur;
  });
}

async function salvarHonorario() {
  const desc = document.getElementById('hon-desc').value.trim();
  if (!desc) { showToast('Informe a descrição.', 'error'); return; }
  const valor = _parseValorMoeda(document.getElementById('hon-valor').value);
  if (!valor || valor <= 0) { showToast('Informe um valor válido.', 'error'); return; }
  const btn = document.getElementById('hon-save-btn');
  btn.disabled = true;

  const uid      = window._escritorioId || window._user?.id;
  const tipo     = document.getElementById('hon-tipo').value;
  const cobranca = document.getElementById('hon-cobranca-tipo')?.value || 'avista';
  const isParc   = cobranca === 'parcelado';
  const isRecorr = cobranca === 'recorrente';
  const parcelasQtd = isParc ? (parseInt(document.getElementById('hon-parcelas-qtd')?.value) || null) : null;
  const numCobr     = isRecorr ? (parseInt(document.getElementById('hon-parcelas')?.value) || null) : null;

  const dataVenc = isParc
    ? (document.getElementById('hon-parcela-inicio')?.value || null)
    : isRecorr
      ? (document.getElementById('hon-recorr-inicio')?.value || null)
      : (document.getElementById('hon-venc')?.value || null);
  // Sem a 1ª data não dá pra saber quando cada parcela/mensalidade vence
  if ((isParc || isRecorr) && !dataVenc) {
    btn.disabled = false;
    showToast(isParc ? 'Informe a data da 1ª parcela.' : 'Informe a data da 1ª cobrança.', 'error');
    return;
  }
  const entrada     = _parseValorMoeda(document.getElementById('hon-entrada')?.value);
  const entradaData = document.getElementById('hon-entrada-data')?.value || HonCalc.hojeISO();

  const payload = {
    user_id:        uid,
    descricao:      desc,
    cliente_id:     document.getElementById('hon-cliente').value  || null,
    processo_id:    document.getElementById('hon-processo').value || null,
    tipo:           isRecorr ? 'recorrente' : tipo,
    valor,
    status:         'pendente',
    data_vencimento: dataVenc || null,
    recorrente:     isRecorr,
    periodicidade:  isRecorr ? (document.getElementById('hon-period')?.value || null) : null,
    parcelas_total: isParc ? parcelasQtd : numCobr,
    parcela_atual:  isParc ? 1 : null,
    notas:          document.getElementById('hon-notas').value.trim() || null,
    // Sem a tabela de pagamentos (migration não rodada) a entrada fica no
    // campo antigo, que a conta também lê — nada se perde.
    valor_entrada:  _honPagamentosOk ? null : entrada,
  };

  const { data: criado, error } = await _supabase.from('honorarios').insert(payload).select('id').single();
  if (error) { btn.disabled = false; showToast('Erro: ' + error.message, 'error'); return; }
  let avisoEntrada = '';
  if (_honPagamentosOk && entrada > 0 && criado?.id) {
    const { error: errPag } = await _supabase.from('honorario_pagamentos').insert({
      honorario_id: criado.id, user_id: uid, valor: entrada, data_pagamento: entradaData, observacao: 'Entrada',
    });
    if (errPag) avisoEntrada = ' A entrada não foi registrada — registre pelo botão "Registrar pagamento".';
  }
  btn.disabled = false;
  showToast('Honorário salvo!' + avisoEntrada, avisoEntrada ? 'error' : 'success');
  closeModal('modal-novo-honorario');
  ['hon-desc','hon-valor','hon-entrada','hon-entrada-data','hon-notas'].forEach(id => {
    const el = document.getElementById(id); if (el) el.value = '';
  });
  honSetCobranca('avista');
  await carregarHonorarios();
}

// Só Ativo ou Cancelado: pago/vencido saem dos pagamentos. "Ativo" mantém o
// status gravado quando era o 'pago' antigo — trocar pra 'pendente' apagaria
// o pagamento que ele representa (pra isso existe a lixeira do pagamento).
let _honEditStatusOriginal = 'pendente';
function honEditSetStatus(status) {
  const valor = status === 'cancelado' ? 'cancelado' : (_honEditStatusOriginal === 'pago' ? 'pago' : 'pendente');
  document.getElementById('hon-edit-status').value = valor;
  document.getElementById('hon-epill-ativo')?.classList.toggle('active', valor !== 'cancelado');
  const canc = document.getElementById('hon-epill-cancelado');
  if (canc) canc.className = 'hon-pill' + (valor === 'cancelado' ? ' active-cancelado' : '');
}

function abrirEditarHonorario(id) {
  const h = _honorariosDB.find(x => x.id === id);
  if (!h) return;

  document.getElementById('hon-edit-id').value    = h.id;
  document.getElementById('hon-edit-desc').value    = h.descricao || '';
  document.getElementById('hon-edit-valor').value   = h.valor ? _fmtValor(h.valor) : '';
  document.getElementById('hon-edit-notas').value   = h.notas || '';

  const tipoEl = document.getElementById('hon-edit-tipo');
  if (tipoEl) tipoEl.value = h.tipo || 'fixo';

  // Mesma leitura do HonCalc: o campo `recorrente` decide (tipo é só o rótulo)
  let cobranca = 'avista';
  if (h.recorrente) cobranca = 'recorrente';
  else if (h.parcelas_total > 1) cobranca = 'parcelado';
  honSetCobrancaEdit(cobranca);

  // Preenche campos da cobrança
  document.getElementById('hon-edit-venc').value           = h.data_vencimento || '';
  document.getElementById('hon-edit-parcela-inicio').value = h.data_vencimento || '';
  document.getElementById('hon-edit-recorr-inicio').value  = h.data_vencimento || '';
  if (h.parcelas_total) {
    const qtdEl = document.getElementById('hon-edit-parcelas-qtd');
    if (qtdEl) qtdEl.value = h.parcelas_total;
    const parcEl = document.getElementById('hon-edit-parcelas');
    if (parcEl) parcEl.value = h.parcelas_total;
  }
  if (h.periodicidade) {
    const pdEl = document.getElementById('hon-edit-period');
    if (pdEl) pdEl.value = h.periodicidade;
  }

  // Status via pills
  _honEditStatusOriginal = h.status || 'pendente';
  honEditSetStatus(h.status === 'cancelado' ? 'cancelado' : 'ativo');
  _renderFinanceiroHon(h);

  _popularSelectsClientes();
  _popularSelectsProcessos();
  setTimeout(() => {
    document.getElementById('hon-edit-cliente').value  = h.cliente_id  || '';
    document.getElementById('hon-edit-processo').value = h.processo_id || '';
  }, 50);

  honEditCalcParcela();
  openModal('modal-editar-honorario');
}

async function atualizarHonorario() {
  const id   = document.getElementById('hon-edit-id').value;
  const desc = document.getElementById('hon-edit-desc').value.trim();
  if (!desc) { showToast('Informe a descrição.', 'error'); return; }
  const valor = _parseValorMoeda(document.getElementById('hon-edit-valor').value);
  if (!valor || valor <= 0) { showToast('Informe um valor válido.', 'error'); return; }

  const cobranca    = document.getElementById('hon-edit-cobranca-tipo')?.value || 'avista';
  const isParc      = cobranca === 'parcelado';
  const isRecorr    = cobranca === 'recorrente';
  const parcelasQtd = isParc ? (parseInt(document.getElementById('hon-edit-parcelas-qtd')?.value) || null) : null;
  const numCobr     = isRecorr ? (parseInt(document.getElementById('hon-edit-parcelas')?.value) || null) : null;

  const dataVenc = isParc
    ? (document.getElementById('hon-edit-parcela-inicio')?.value || null)
    : isRecorr
      ? (document.getElementById('hon-edit-recorr-inicio')?.value || null)
      : (document.getElementById('hon-edit-venc')?.value || null);
  if ((isParc || isRecorr) && !dataVenc) {
    showToast(isParc ? 'Informe a data da 1ª parcela.' : 'Informe a data da 1ª cobrança.', 'error');
    return;
  }
  // Recorrente leva o rótulo 'recorrente'; fora dele, 'recorrente' no select
  // virava acordo à vista com cara de mensal.
  const tipoSel = document.getElementById('hon-edit-tipo').value;
  const tipo    = isRecorr ? 'recorrente' : (tipoSel === 'recorrente' ? 'fixo' : tipoSel);

  // data_pagamento e valor_entrada não saem mais deste formulário: são
  // pagamentos e ficam no quadro "Cobranças e pagamentos".
  const { error } = await _supabase.from('honorarios').update({
    descricao:       desc,
    cliente_id:      document.getElementById('hon-edit-cliente').value  || null,
    processo_id:     document.getElementById('hon-edit-processo').value || null,
    tipo,
    valor,
    status:          document.getElementById('hon-edit-status').value,
    data_vencimento: dataVenc || null,
    recorrente:      isRecorr,
    periodicidade:   isRecorr ? (document.getElementById('hon-edit-period')?.value || null) : null,
    parcelas_total:  isParc ? parcelasQtd : numCobr,
    notas:           document.getElementById('hon-edit-notas').value.trim() || null,
  }).eq('id', id);
  if (error) { showToast('Erro: ' + error.message, 'error'); return; }
  showToast('Honorário atualizado!', 'success');
  closeModal('modal-editar-honorario');
  await carregarHonorarios();
}

async function excluirHonorario(id) {
  const h = _honorariosDB.find(x => x.id === id);
  const qtd = h?._pags?.length || 0;
  const ok = await _confirmar(
    `Essa ação não pode ser desfeita.${qtd ? ` Os ${qtd} pagamento${qtd > 1 ? 's' : ''} registrado${qtd > 1 ? 's' : ''} nele também são apagados.` : ''} Se o cliente só parou de pagar, prefira marcar como Cancelado — o histórico fica.`,
    'Excluir este honorário?', { textoOk: 'Excluir', perigo: true, icone: '🗑️' });
  if (!ok) return;
  const { error } = await _supabase.from('honorarios').delete().eq('id', id);
  if (error) { showToast('Erro ao excluir: ' + error.message, 'error'); return; }
  showToast('Honorário removido.', 'success');
  closeModal('modal-editar-honorario');
  await carregarHonorarios();
}
