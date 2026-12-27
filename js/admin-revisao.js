// Painel admin → aba "Revisão": cronograma de revisão do sistema, ponto a ponto.
// Itens em public.revisao_itens (supabase/migration_revisao.sql) — só admins leem e gravam (RLS).
// A lista fica no banco, não no código, porque o repositório é público e ela traz falhas ainda abertas.
'use strict';

const RV_STATUS = {
  achado:        { label: 'Aguardando decisão',         cls: 'achado',    icon: 'ti-alert-triangle' },
  revisando:     { label: 'Em revisão',                 cls: 'andamento', icon: 'ti-search' },
  corrigindo:    { label: 'Correção em andamento',      cls: 'andamento', icon: 'ti-tool' },
  aguarda_banco: { label: 'Corrigido, falta no banco',  cls: 'banco',     icon: 'ti-database-cog' },
  a_revisar:     { label: 'A revisar',                  cls: 'cinza',     icon: 'ti-circle-dashed' },
  adiado:        { label: 'Deixado para depois',        cls: 'adiado',    icon: 'ti-clock-pause' },
  corrigido:     { label: 'Corrigido e publicado',      cls: 'feito',     icon: 'ti-circle-check' },
  ok:            { label: 'Revisado, sem problema',     cls: 'feito',     icon: 'ti-check' },
};
const RV_CONCLUIDO = new Set(['ok', 'corrigido']);
const RV_PRIORIDADE = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };

let _rvItens = [];
let _rvFiltro = 'todos';
let _rvBusca = '';
const _rvAbertos = new Set();

const rvData = iso => iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const rvDia = d => d ? d.split('-').reverse().join('/') : '';
const rvHoje = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

function rvAviso(msg, erro) {
  let el = document.getElementById('rv-aviso');
  if (!el) { el = document.createElement('div'); el.id = 'rv-aviso'; el.className = 'rv-aviso'; document.body.appendChild(el); }
  el.textContent = msg;
  el.classList.toggle('erro', !!erro);
  el.classList.add('visivel');
  clearTimeout(rvAviso._t);
  rvAviso._t = setTimeout(() => el.classList.remove('visivel'), erro ? 6000 : 2200);
}

// Mesma regra do menu do sistema, da Saúde do sistema e do e-mail semanal: revisao_pendencias() no banco.
async function rvAtualizarBadge() {
  try {
    const { data, error } = await _supabase.rpc('revisao_pendencias');
    if (error) return;
    const n = data?.total || 0;
    const b = document.getElementById('badge-revisao');
    if (b) { b.textContent = n || ''; b.style.display = n ? 'inline-block' : 'none'; b.title = n ? 'Aguardando decisão, faltando rodar no banco ou com data vencida' : ''; }
    // Sino no topo do painel: aparece assim que a função existe; o número só quando há pendência.
    const sino = document.getElementById('adm-sino-revisao'), num = document.getElementById('adm-sino-num');
    if (sino && num) {
      const partes = [
        data?.decisao && `${data.decisao} aguardando decisão`,
        data?.banco && `${data.banco} faltando rodar no banco`,
        data?.atrasados && `${data.atrasados} com data prevista vencida`,
      ].filter(Boolean);
      sino.hidden = false;
      num.hidden = !n;
      num.textContent = n > 99 ? '99+' : String(n);
      sino.title = n ? `Revisão do sistema: ${partes.join(', ')}` : 'Revisão do sistema: nada pendente';
      sino.setAttribute('aria-label', sino.title);
    }
  } catch (_) { /* função ainda não existe: sem badge */ }
}

async function carregarRevisao() {
  const wrap = document.getElementById('rv-wrap');
  if (!_rvItens.length) wrap.innerHTML = '<p style="color:#9f9f98;padding:20px 0;">Carregando...</p>';
  const { data, error } = await _supabase.from('revisao_itens').select('*').order('etapa').order('ordem').order('criado_em');
  if (error) {
    const semTabela = /revisao_itens|42P01|PGRST205|schema cache/i.test(`${error.code} ${error.message}`);
    wrap.innerHTML = `<div class="saude-alerta alerta-atencao"><i class="ti ti-database-off"></i><div class="saude-alerta-txt">
      <strong>${semTabela ? 'O cronograma ainda não foi criado no banco' : 'Não deu para abrir o cronograma'}</strong>
      <div>${semTabela ? 'Rode <code class="adm-code">supabase/migration_revisao.sql</code> no SQL Editor do Supabase.' : 'Tente atualizar em instantes.'}</div>
      <div style="margin-top:6px;color:#6b7280;font-size:12px;">Detalhe técnico: ${esc(error.message)}</div></div></div>`;
    return;
  }
  _rvItens = data || [];
  renderRevisao();
  rvAtualizarBadge();
}

function rvPassaFiltro(it) {
  if (_rvFiltro === 'pendentes' && RV_CONCLUIDO.has(it.status)) return false;
  if (_rvFiltro !== 'todos' && _rvFiltro !== 'pendentes' && it.status !== _rvFiltro) return false;
  if (_rvBusca) {
    const alvo = `${it.titulo} ${it.o_que_conferir} ${it.notas} ${it.referencia} ${it.etapa_nome}`.toLowerCase();
    if (!alvo.includes(_rvBusca)) return false;
  }
  return true;
}

function rvBarra(feitos, total) {
  const pct = total ? Math.round(feitos / total * 100) : 0;
  return `<div class="rv-barra" title="${pct}%"><span style="width:${pct}%"></span></div>`;
}

function renderRevisao() {
  const wrap = document.getElementById('rv-wrap');
  if (!_rvItens.length) {
    wrap.innerHTML = `<div class="saude-alerta alerta-atencao"><i class="ti ti-list-check"></i><div class="saude-alerta-txt">
      <strong>Cronograma vazio</strong><div>A tabela já existe, mas ainda não tem itens. Use "Novo item" para começar.</div></div></div>`;
    return;
  }
  const total = _rvItens.length;
  const feitos = _rvItens.filter(i => RV_CONCLUIDO.has(i.status)).length;
  const conta = {};
  _rvItens.forEach(i => { conta[i.status] = (conta[i.status] || 0) + 1; });
  const hoje = rvHoje();
  const atrasados = _rvItens.filter(i => i.previsto && i.previsto < hoje && !RV_CONCLUIDO.has(i.status)).length;
  const ultima = _rvItens.reduce((m, i) => (!m || i.atualizado_em > m.atualizado_em) ? i : m, null);

  const chip = (chave, label, n, cls = '') =>
    `<button class="rv-filtro ${cls} ${_rvFiltro === chave ? 'ativo' : ''}" onclick="rvFiltrar('${chave}')">${label} <b>${n}</b></button>`;

  const etapas = [];
  _rvItens.forEach(i => {
    let e = etapas.find(x => x.etapa === i.etapa);
    if (!e) etapas.push(e = { etapa: i.etapa, nome: i.etapa_nome, itens: [] });
    e.itens.push(i);
  });

  const blocos = etapas.map(e => {
    const visiveis = e.itens.filter(rvPassaFiltro);
    if (!visiveis.length) return '';
    const fe = e.itens.filter(i => RV_CONCLUIDO.has(i.status)).length;
    const dec = e.itens.filter(i => i.status === 'achado').length;
    return `<div class="rv-etapa">
      <div class="rv-etapa-cab">
        <div><span class="rv-etapa-num">Etapa ${e.etapa}</span><h3>${esc(e.nome)}</h3></div>
        <div class="rv-etapa-prog">${dec ? `<span class="rv-pill achado">${dec} aguardando decisão</span>` : ''}
          <span>${fe} de ${e.itens.length} concluídos</span>${rvBarra(fe, e.itens.length)}</div>
      </div>
      ${visiveis.map(rvLinha).join('')}
    </div>`;
  }).join('');

  wrap.innerHTML = `
    <div class="rv-resumo">
      <div class="rv-resumo-num"><b>${feitos}</b> de ${total} itens concluídos (${total ? Math.round(feitos / total * 100) : 0}%)</div>
      ${rvBarra(feitos, total)}
      <div class="rv-resumo-sub">${conta.achado ? `<b>${conta.achado}</b> aguardando decisão · ` : ''}${conta.aguarda_banco ? `<b>${conta.aguarda_banco}</b> corrigidos esperando rodar no banco · ` : ''}${atrasados ? `<b class="rv-atrasado">${atrasados} com data prevista vencida</b> · ` : ''}última mudança: ${ultima ? `${esc(ultima.atualizado_por || '—')}, ${rvData(ultima.atualizado_em)}` : '—'}</div>
    </div>
    <div class="rv-filtros">
      ${chip('todos', 'Todos', total)}
      ${chip('pendentes', 'Não concluídos', total - feitos)}
      ${Object.entries(RV_STATUS).filter(([k]) => conta[k]).map(([k, s]) => chip(k, s.label, conta[k], s.cls)).join('')}
      <input type="search" class="rv-busca" placeholder="Buscar..." value="${esc(_rvBusca)}" oninput="rvBuscar(this.value)">
    </div>
    <div id="rv-novo"></div>
    ${blocos || '<p style="color:#9f9f98;padding:16px 0;">Nenhum item com esse filtro.</p>'}`;
}

function rvLinha(it) {
  const s = RV_STATUS[it.status] || RV_STATUS.a_revisar;
  const aberto = _rvAbertos.has(it.id);
  const id = esc(it.id);
  const atrasado = it.previsto && it.previsto < rvHoje() && !RV_CONCLUIDO.has(it.status);
  const opcoes = Object.entries(RV_STATUS).map(([k, v]) => `<option value="${k}" ${k === it.status ? 'selected' : ''}>${v.label}</option>`).join('');
  const hist = (Array.isArray(it.historico) ? it.historico : []).slice().reverse().map(h =>
    `<li>${rvData(h.em)} · ${esc(h.por || '—')}: ${h.de ? `${esc(RV_STATUS[h.de]?.label || h.de)} → ` : 'criado como '}<b>${esc(RV_STATUS[h.para]?.label || h.para)}</b></li>`).join('');
  return `<div class="rv-item ${aberto ? 'aberto' : ''}" id="rv-${id}">
    <div class="rv-item-linha">
      <button class="rv-abrir" onclick="rvAbrir('${id}')" aria-expanded="${aberto}" title="Ver detalhes">
        <i class="ti ti-chevron-${aberto ? 'down' : 'right'}"></i>
        <span class="rv-prio ${esc(it.prioridade)}" title="Prioridade ${RV_PRIORIDADE[it.prioridade] || ''}"></span>
        <span class="rv-titulo">${esc(it.titulo)}</span>
        ${it.referencia ? `<code class="rv-ref">${esc(it.referencia)}</code>` : ''}
      </button>
      <div class="rv-item-ctl">
        <input type="date" class="rv-data ${atrasado ? 'atrasado' : ''}" value="${esc(it.previsto || '')}" title="Data prevista" onchange="rvSalvar('${id}', { previsto: this.value || null })">
        <span class="rv-status ${s.cls}"><i class="ti ${s.icon}"></i>
          <select aria-label="Situação" onchange="rvSalvar('${id}', { status: this.value })">${opcoes}</select></span>
      </div>
    </div>
    ${aberto ? `<div class="rv-item-det">
      ${it.o_que_conferir ? `<div class="rv-campo"><label>O que conferir</label><p>${esc(it.o_que_conferir)}</p></div>` : ''}
      <div class="rv-campo"><label for="rv-notas-${id}">Notas e decisão</label>
        <textarea id="rv-notas-${id}" rows="3" maxlength="5000" placeholder="O que foi achado, o que se decidiu, o que falta...">${esc(it.notas)}</textarea></div>
      <div class="rv-det-linha">
        <div class="rv-campo"><label for="rv-ref-${id}">Referência (commit, migration)</label>
          <input id="rv-ref-${id}" maxlength="300" value="${esc(it.referencia)}"></div>
        <div class="rv-campo"><label for="rv-prio-${id}">Prioridade</label>
          <select id="rv-prio-${id}">${Object.entries(RV_PRIORIDADE).map(([k, v]) => `<option value="${k}" ${k === it.prioridade ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
      </div>
      <div class="rv-det-acoes">
        <button class="adm-btn-primary" onclick="rvSalvarDetalhe('${id}')"><i class="ti ti-device-floppy"></i> Salvar</button>
        <button class="adm-btn-small danger" onclick="rvExcluir('${id}')"><i class="ti ti-trash"></i> Excluir item</button>
        <span class="rv-carimbo">Última mudança: ${esc(it.atualizado_por || '—')}, ${rvData(it.atualizado_em)}</span>
      </div>
      ${hist ? `<div class="rv-campo"><label>Histórico da situação</label><ul class="rv-hist">${hist}</ul></div>` : ''}
    </div>` : ''}
  </div>`;
}

function rvFiltrar(f) { _rvFiltro = f; renderRevisao(); }
function rvBuscar(v) {
  _rvBusca = v.trim().toLowerCase();
  clearTimeout(rvBuscar._t);
  rvBuscar._t = setTimeout(() => {
    renderRevisao();
    const el = document.querySelector('.rv-busca');
    if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  }, 250);
}
function rvAbrir(id) { _rvAbertos.has(id) ? _rvAbertos.delete(id) : _rvAbertos.add(id); renderRevisao(); }

async function rvSalvar(id, campos) {
  const { data, error } = await _supabase.from('revisao_itens').update(campos).eq('id', id).select().single();
  if (error) { rvAviso('Não foi possível salvar: ' + error.message, true); renderRevisao(); return false; }
  _rvItens = _rvItens.map(i => i.id === id ? data : i);
  renderRevisao();
  rvAtualizarBadge();
  rvAviso('Salvo');
  return true;
}

function rvSalvarDetalhe(id) {
  return rvSalvar(id, {
    notas: document.getElementById(`rv-notas-${id}`).value,
    referencia: document.getElementById(`rv-ref-${id}`).value.trim(),
    prioridade: document.getElementById(`rv-prio-${id}`).value,
  });
}

async function rvExcluir(id) {
  const it = _rvItens.find(i => i.id === id);
  if (!it || !confirm(`Excluir o item "${it.titulo}" do cronograma? O histórico dele some junto.`)) return;
  const { error } = await _supabase.from('revisao_itens').delete().eq('id', id);
  if (error) { rvAviso('Não foi possível excluir: ' + error.message, true); return; }
  _rvItens = _rvItens.filter(i => i.id !== id);
  _rvAbertos.delete(id);
  renderRevisao();
  rvAtualizarBadge();
  rvAviso('Item excluído');
}

function rvNovoItem() {
  document.querySelector('.adm-tab[data-tab="revisao"]')?.click();
  const desenhar = () => {
    const alvo = document.getElementById('rv-novo');
    if (!alvo) return false;
    const etapas = [...new Map(_rvItens.map(i => [i.etapa, i.etapa_nome])).entries()].sort((a, b) => a[0] - b[0]);
    alvo.innerHTML = `<div class="rv-novo">
      <h3>Novo item</h3>
      <div class="rv-det-linha">
        <div class="rv-campo"><label for="rv-n-etapa">Etapa</label>
          <select id="rv-n-etapa" onchange="document.getElementById('rv-n-etapa-nome-wrap').style.display = this.value === 'nova' ? '' : 'none'">
            ${etapas.map(([n, nome]) => `<option value="${n}">Etapa ${n}: ${esc(nome)}</option>`).join('')}
            <option value="nova" ${etapas.length ? '' : 'selected'}>Nova etapa...</option>
          </select></div>
        <div class="rv-campo" id="rv-n-etapa-nome-wrap" style="${etapas.length ? 'display:none' : ''}"><label for="rv-n-etapa-nome">Nome da nova etapa</label>
          <input id="rv-n-etapa-nome" maxlength="80"></div>
        <div class="rv-campo"><label for="rv-n-prio">Prioridade</label>
          <select id="rv-n-prio"><option value="alta">Alta</option><option value="media" selected>Média</option><option value="baixa">Baixa</option></select></div>
      </div>
      <div class="rv-campo"><label for="rv-n-titulo">Título</label><input id="rv-n-titulo" maxlength="200"></div>
      <div class="rv-campo"><label for="rv-n-conferir">O que conferir</label><textarea id="rv-n-conferir" rows="2" maxlength="2000"></textarea></div>
      <div class="rv-det-acoes">
        <button class="adm-btn-primary" onclick="rvCriar()"><i class="ti ti-plus"></i> Criar item</button>
        <button class="adm-btn-secondary" onclick="document.getElementById('rv-novo').innerHTML = ''">Cancelar</button>
      </div></div>`;
    document.getElementById('rv-n-titulo').focus();
    return true;
  };
  if (!desenhar()) setTimeout(desenhar, 600);
}

async function rvCriar() {
  const titulo = document.getElementById('rv-n-titulo').value.trim();
  if (!titulo) { rvAviso('Preencha o título.', true); return; }
  const escolha = document.getElementById('rv-n-etapa').value;
  let etapa, etapa_nome;
  if (escolha === 'nova') {
    etapa_nome = document.getElementById('rv-n-etapa-nome').value.trim();
    if (!etapa_nome) { rvAviso('Dê um nome à nova etapa.', true); return; }
    etapa = Math.max(0, ..._rvItens.map(i => i.etapa)) + 1;
  } else {
    etapa = Number(escolha);
    etapa_nome = _rvItens.find(i => i.etapa === etapa)?.etapa_nome || '';
  }
  const ordem = Math.max(0, ..._rvItens.filter(i => i.etapa === etapa).map(i => i.ordem)) + 1;
  const { data, error } = await _supabase.from('revisao_itens').insert({
    etapa, etapa_nome, ordem, titulo,
    o_que_conferir: document.getElementById('rv-n-conferir').value.trim(),
    prioridade: document.getElementById('rv-n-prio').value,
  }).select().single();
  if (error) { rvAviso('Não foi possível criar: ' + error.message, true); return; }
  _rvItens.push(data);
  _rvItens.sort((a, b) => a.etapa - b.etapa || a.ordem - b.ordem);
  _rvAbertos.add(data.id);
  _rvFiltro = 'todos';
  renderRevisao();
  rvAviso('Item criado');
}
