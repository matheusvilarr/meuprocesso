// Conecta Jurídico — rede de advogados dentro do Meu Processo (página #page-conecta, css/conecta.css).
// Perfil, vitrine dos colegas, mural de parcerias e conversa (chat) entre advogados.
// As regras valem no banco (migration_conecta_juridico, _conversas, _perfil_automatico, _chat e _mural); a tela só acompanha:
//  - o menu só aparece para admins até conecta_config.lancado_em ser preenchido (lançamento);
//  - toda conta com OAB já tem perfil e aparece na vitrine; sem validação da equipe, com o selo "Em validação";
//  - nome, OAB e selos vêm do cadastro (função conecta_sincronizar), nunca do formulário;
//  - conversa só entre perfis validados (status 'aprovado'), aberta pela função conecta_conversar;
//  - anúncio e cartão de processo são montados pelo banco (conecta_cartao): número/classe/órgão só vêm do processo, nunca partes.
'use strict';

// Nomes já gravados em perfis e anúncios — não renomear um existente, só acrescentar.
const CJ_AREAS = ['Administrativo', 'Aeronáutico', 'Agrário e Agronegócio', 'Ambiental', 'Animal',
  'Arbitragem e Mediação', 'Bancário', 'Cível', 'Compliance e Anticorrupção', 'Condominial', 'Constitucional',
  'Consumidor', 'Contratos', 'Criminal', 'Desportivo', 'Digital e Proteção de Dados', 'Direito do Idoso',
  'Direitos Humanos', 'Educacional', 'Eleitoral', 'Empresarial', 'Energia e Regulatório', 'Família',
  'Imigração e Internacional', 'Imobiliário', 'Infância e Juventude', 'Licitações e Contratos Públicos',
  'Marítimo e Portuário', 'Militar', 'Minerário', 'Notarial e Registral', 'Penal Econômico',
  'Pessoa com Deficiência', 'Previdenciário', 'Propriedade Intelectual', 'Recuperação Judicial e Falência',
  'Saúde e Direito Médico', 'Securitário', 'Servidor Público', 'Sucessões e Inventário', 'Trabalhista',
  'Trânsito', 'Tributário'];
const CJ_TIPOS = { assumo: 'Assumo a causa', divido: 'Divido a causa', audiencia: 'Faço audiência ou diligência', parecer: 'Dou parecer ou consultoria' };
const CJ_TIPOS_CURTO = { assumo: 'Assume a causa', divido: 'Divide a causa', audiencia: 'Faz audiência', parecer: 'Dá parecer' };
// O mesmo tipo, do lado de quem propõe (o mesmo texto do e-mail em lib/conecta.js)
const CJ_PEDIDOS = { assumo: 'Assumir a causa', divido: 'Dividir a causa', audiencia: 'Audiência ou diligência', parecer: 'Parecer ou consultoria' };
const CJ_INSTANCIAS = ['1ª instância', 'Tribunais', 'Tribunais superiores'];
const CJ_REDES = { google: ['ti-brand-google', 'Google'], linkedin: ['ti-brand-linkedin', 'LinkedIn'], instagram: ['ti-brand-instagram', 'Instagram'] };
const CJ_LIMITES = { areas: 4, especialidades: 8, correspondente: 15 };
const CJ_MAX_ANUNCIOS = 5; // o mesmo limite de conecta_anunciar
const CJ_MOTIVOS_DENUNCIA = { spam: 'Propaganda ou spam', ofensa: 'Ofensa ou desrespeito', golpe: 'Golpe ou pedido de dinheiro', captacao: 'Captação indevida de clientela', outro: 'Outro motivo' };
// Colunas que o advogado escreve (as mesmas do GRANT da migration)
const CJ_CAMPOS = ['foto_url', 'cidade', 'uf', 'atende', 'correspondente', 'areas', 'especialidades', 'tipos',
  'instancias', 'formacao', 'inscrito_desde', 'frase', 'sobre', 'linkedin', 'instagram', 'aceitando', 'aparecer_busca',
  'usuario', 'contato_whatsapp', 'contato_email', 'recebe_mensagens'];
// Página pública: meuprocesso.app.br/adv/<usuario> (lib/conecta-pagina.js). O mesmo CHECK da migration_conecta_pagina.
const CJ_RE_USUARIO = /^[a-z0-9](?:[a-z0-9.]{1,28})[a-z0-9]$/;
const CJ_LINK_PAGINA = 'meuprocesso.app.br/adv/';
// Mesmo filtro do CHECK de foto_url no banco
const CJ_FOTO_OK = /^https:\/\/(ctsjhsdblallguftycqs\.supabase\.co\/storage\/v1\/object\/public\/avatars\/|lh3\.googleusercontent\.com\/)/;

const CJ = { iniciado: false, lancado: false, carregado: false, aba: 'colegas', meu: null, form: null, colegas: [],
  filtros: { area: '', uf: '', tipo: '', nome: '' }, salvando: false, erro: '',
  propostas: [], perfis: {}, bloqueados: new Set(), conversa: null, msgs: {}, canal: null, enviando: false, semConversas: false,
  anuncios: [], meusAnuncios: [], interessados: {}, anFiltros: { area: '', uf: '', tipo: '' }, semMural: false, abrirUsuario: null };

const cjNorm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const cjMeta = () => window._user?.user_metadata || {};
const cjUfDaOab = () => (window._oabsValidas?.(cjMeta().oab) || [])[0]?.uf || '';
// Perfil que o advogado ainda não preencheu: a UF da OAB serve de estado
const cjUfDe = p => p.uf || (window._oabsValidas?.(p.oab) || [])[0]?.uf || '';
const cjOabTexto = oab => {
  const v = window._oabsValidas?.(oab) || [];
  return v.length ? v.map(o => `${o.uf} ${o.num}`).join(', ') : String(oab || '');
};
function cjFaltaCadastro() {
  const p = window._pendenciasCadastro?.(window._user) || {};
  return p.oab ? 'a OAB' : p.telefone ? 'o telefone' : '';
}

// ── início: mostra o item no menu (chamado pelo auth-guard depois do login) ──
async function conectaIniciar() {
  if (CJ.iniciado || !window._user) return;
  CJ.iniciado = true;
  const { data, error } = await _supabase.from('conecta_config').select('lancado_em').maybeSingle();
  if (error) return; // migration ainda não rodada: a Conecta fica escondida
  CJ.lancado = !!data?.lancado_em;
  const nav = document.getElementById('nav-item-conecta');
  if (!nav || !(CJ.lancado || window._isAdmin)) return;
  nav.style.display = 'flex';
  cjCarregarConversas();
  cjTempoReal();
  // Botões dos e-mails (lib/conecta.js): ?abrir=conecta (perfil), conecta-conversas, conecta-colegas;
  // da página pública do advogado: conecta-adv&u=<usuario> (abre o perfil dele)
  const abrir = typeof _paramsEntrada !== 'undefined' ? _paramsEntrada.get('abrir') || '' : '';
  if (/^conecta(-conversas|-colegas|-adv)?$/.test(abrir) && !window._acessoRestrito) {
    _paramsEntrada.delete('abrir');
    if (abrir === 'conecta-adv') CJ.abrirUsuario = String(_paramsEntrada.get('u') || '').toLowerCase().slice(0, 30);
    CJ.aba = abrir === 'conecta' ? 'perfil' : abrir === 'conecta-adv' ? 'colegas' : abrir.slice(8);
    showPage('conecta');
  }
}

async function conectaAbrir() {
  if (!CJ.carregado) cjRender();
  const uid = window._user.id;
  // shortcut: traz até 500 perfis de uma vez, filtro na tela; paginar quando a rede passar disso
  const [meu, colegas] = await Promise.all([
    _supabase.from('conecta_perfis').select('*').eq('user_id', uid).maybeSingle(),
    _supabase.from('conecta_perfis').select('*').eq('na_vitrine', true).eq('aparecer_busca', true).neq('status', 'suspenso')
      .neq('user_id', uid).order('criado_em', { ascending: false }).limit(500),
    cjCarregarConversas(),
    cjCarregarMural(),
  ]);
  const erro = meu.error || colegas.error;
  if (erro) {
    document.getElementById('cj-root').innerHTML = `<div class="cj-vazio"><i class="ti ti-alert-triangle"></i>Não deu para abrir a Conecta Jurídico agora.<br>${_esc(erro.message)}</div>`;
    return;
  }
  CJ.meu = meu.data;
  // Validados primeiro; "Em validação" depois
  CJ.colegas = (colegas.data || []).sort((x, y) => (y.status === 'aprovado') - (x.status === 'aprovado'));
  CJ.colegas.forEach(p => { CJ.perfis[p.user_id] = p; });
  if (!CJ.form || !CJ.carregado) CJ.form = cjFormDe(CJ.meu);
  CJ.carregado = true;
  cjRender();
  if (CJ.abrirUsuario) cjAbrirPorUsuario(CJ.abrirUsuario);
}

// Veio da página pública de um colega: abre o perfil dele para conversar
async function cjAbrirPorUsuario(u) {
  CJ.abrirUsuario = null;
  if (u === CJ.meu?.usuario) return cjAba('perfil');
  let p = CJ.colegas.find(x => x.usuario === u);
  if (!p && CJ_RE_USUARIO.test(u)) {
    const { data } = await _supabase.from('conecta_perfis').select('*').eq('usuario', u).maybeSingle();
    if (data) { p = data; CJ.perfis[p.user_id] = p; }
  }
  if (!p) return showToast('Não encontramos esse advogado na Conecta.');
  cjAbrirPerfil(p.user_id);
}

function cjFormDe(p) {
  const f = {};
  CJ_CAMPOS.forEach(k => { f[k] = p ? p[k] : null; });
  ['atende', 'correspondente', 'areas', 'especialidades', 'tipos', 'instancias', 'formacao'].forEach(k => { f[k] = [...(f[k] || [])]; });
  // Perfil criado sozinho no cadastro nasce vazio: sugere a foto do sistema e a UF da OAB.
  // A foto só fica visível aos colegas quando o advogado salva.
  if (!f.foto_url) { const foto = cjMeta().avatar_url; f.foto_url = CJ_FOTO_OK.test(foto || '') ? foto : null; }
  if (!f.uf) f.uf = cjUfDaOab() || null;
  if (!p) { f.aceitando = true; f.aparecer_busca = true; }
  return f;
}

// ── desenho ──
function cjRender() {
  const root = document.getElementById('cj-root');
  if (!root) return;
  if (!CJ.carregado) { root.innerHTML = '<div class="cj-vazio"><i class="ti ti-loader-2"></i>Carregando a Conecta Jurídico</div>'; return; }
  const abas = [['colegas', 'ti-search', 'Encontrar colegas'], ['parcerias', 'ti-briefcase', 'Parcerias'], ['conversas', 'ti-messages', 'Conversas'], ['perfil', 'ti-user-circle', 'Meu perfil']];
  root.innerHTML = `
    ${CJ.lancado ? '' : '<div class="cj-info"><i class="ti ti-eye-off"></i><div>Antes do lançamento, só os admins veem a Conecta Jurídico.</div></div>'}
    ${cjFaixa()}
    <div class="cj-tabs" role="tablist">${abas.map(([k, ic, nome]) =>
      `<button class="cj-tab ${CJ.aba === k ? 'on' : ''}" role="tab" aria-selected="${CJ.aba === k}" onclick="cjAba('${k}')"><i class="ti ${ic}"></i>${nome}${k === 'conversas' ? '<span class="cj-n" id="cj-conv-n"></span>' : ''}</button>`).join('')}</div>
    ${CJ.aba === 'perfil' ? cjTelaPerfil() : CJ.aba === 'conversas' ? cjTelaConversas() : CJ.aba === 'parcerias' ? cjTelaParcerias() : cjTelaColegas()}`;
  cjAtualizarContador();
  if (CJ.aba === 'conversas') cjDepoisDoPainel();
}
function cjAba(k) { CJ.aba = k; if (k !== 'conversas') CJ.conversa = null; cjRender(); }

function cjFaixa() {
  const falta = cjFaltaCadastro(), p = CJ.meu;
  const completar = '<button class="btn-secondary cj-faixa-acao" onclick="_abrirCompletarCadastro()">Completar cadastro</button>';
  const vazio = !p || (!p.frase && !(p.areas || []).length);
  const montar = CJ.aba === 'perfil' || !vazio ? '' : `<button class="btn-primary cj-faixa-acao" onclick="cjAba('perfil')">Completar meu perfil</button>`;
  if (falta === 'a OAB') return `<div class="cj-aviso"><i class="ti ti-id-badge-2"></i><div>Você ainda não aparece para os colegas. Para aparecer e conversar com eles, complete seu cadastro: falta a OAB.</div>${completar}</div>`;
  if (falta) return `<div class="cj-aviso"><i class="ti ti-id-badge-2"></i><div>Você aparece para os colegas com o selo "Em validação". Para a equipe validar seu perfil e você conversar com eles, complete seu cadastro: falta ${falta}.</div>${completar}</div>`;
  if (!p) return `<div class="cj-info"><i class="ti ti-user-plus"></i><div>Monte seu perfil para os colegas te acharem. Leva uns 3 minutos.</div>${montar}</div>`;
  if (p.status === 'em_analise' || p.status === 'rascunho') return `<div class="cj-info"><i class="ti ti-clock"></i><div>Seu perfil já aparece para os colegas com o selo "Em validação". A equipe do Meu Processo confere a sua OAB e, depois disso, você pode conversar com eles.</div>${montar}</div>`;
  if (p.status === 'ajuste') return `<div class="cj-aviso"><i class="ti ti-pencil"></i><div><b>A equipe pediu um ajuste no seu perfil:</b> ${_esc(p.motivo_ajuste || '')}</div>
    ${CJ.aba === 'perfil' ? '' : `<button class="btn-secondary cj-faixa-acao" onclick="cjAba('perfil')">Ajustar perfil</button>`}</div>`;
  if (p.status === 'suspenso') return '<div class="cj-aviso"><i class="ti ti-lock"></i><div>Seu perfil está suspenso pela equipe do Meu Processo. Fale com o suporte para entender o motivo.</div></div>';
  if (!p.aparecer_busca) return '<div class="cj-info"><i class="ti ti-eye-off"></i><div>Você escolheu não aparecer na busca dos colegas. Mude em Meu perfil → Privacidade.</div></div>';
  if (montar) return `<div class="cj-info"><i class="ti ti-user-plus"></i><div>Complete seu perfil para os colegas te acharem: foto, cidade, áreas e uma frase. Leva uns 3 minutos.</div>${montar}</div>`;
  return '';
}

// ── vitrine ──
function cjTelaColegas() {
  const f = CJ.filtros, opt = (v, t, sel) => `<option value="${_esc(v)}" ${sel === v ? 'selected' : ''}>${_esc(t)}</option>`;
  return `
  <p class="cj-intro">Ache colegas de outras áreas e cidades para dividir causas, fazer audiências e trocar pareceres. Quem está mais perto de você aparece primeiro.</p>
  <div class="cj-filtros">
    <select aria-label="Área" onchange="cjFiltrar('area', this.value)">${opt('', 'Todas as áreas', f.area)}${CJ_AREAS.map(a => opt(a, a, f.area)).join('')}</select>
    <select aria-label="Estado" onchange="cjFiltrar('uf', this.value)">${opt('', 'Todos os estados', f.uf)}${_UFS.map(u => opt(u, u, f.uf)).join('')}</select>
    <select aria-label="Forma de parceria" onchange="cjFiltrar('tipo', this.value)">${opt('', 'Qualquer parceria', f.tipo)}${Object.entries(CJ_TIPOS_CURTO).map(([k, t]) => opt(k, t, f.tipo)).join('')}</select>
    <input type="search" aria-label="Nome ou cidade" placeholder="Nome ou cidade" value="${_esc(f.nome)}" oninput="cjFiltrar('nome', this.value)">
  </div>
  <div id="cj-resultados">${cjResultados()}</div>`;
}
function cjFiltrar(k, v) { CJ.filtros[k] = v; document.getElementById('cj-resultados').innerHTML = cjResultados(); }

function cjResultados() {
  const f = CJ.filtros, busca = cjNorm(f.nome);
  const vazio = msg => `<div class="cj-vazio"><i class="ti ti-users"></i>${msg}</div>`;
  if (!CJ.colegas.length) return vazio('Ainda não há colegas na Conecta. Chame quem você conhece.');
  const lista = CJ.colegas.filter(p => !CJ.bloqueados.has(p.user_id) && (!f.area || p.areas.includes(f.area))
    && (!f.uf || cjUfDe(p) === f.uf || p.atende.includes(f.uf))
    && (!f.tipo || p.tipos.includes(f.tipo))
    && (!busca || cjNorm(`${p.nome} ${p.cidade} ${p.correspondente.join(' ')}`).includes(busca)));
  if (!lista.length) return vazio('Ninguém com esse filtro ainda.');
  const cidade = CJ.form?.cidade, uf = CJ.form?.uf || cjUfDaOab();
  const grupos = [
    cidade && uf && [`Em ${cidade}–${uf}`, p => cjNorm(p.cidade) === cjNorm(cidade) && p.uf === uf],
    uf && [`Atendem ${uf}`, p => cjUfDe(p) === uf || p.atende.includes(uf)],
    [uf ? 'Outros estados' : 'Colegas', () => true],
  ].filter(Boolean);
  const usados = new Set();
  return grupos.map(([titulo, entra]) => {
    const g = lista.filter(p => !usados.has(p.user_id) && entra(p));
    g.forEach(p => usados.add(p.user_id));
    return g.length ? `<div class="cj-grupo">${_esc(titulo)}<span class="n">${g.length}</span></div><div class="cj-grid">${g.map(p => cjCartao(p)).join('')}</div>` : '';
  }).join('');
}

function cjAvatar(url, tam, icone = 'ti-user') {
  return `<span class="cj-av" style="width:${tam}px;height:${tam}px">${url ? `<img src="${_esc(url)}" alt="" loading="lazy">` : `<i class="ti ${icone}" style="font-size:${Math.round(tam / 2.6)}px"></i>`}</span>`;
}
function cjSelo(p) {
  if (p.status && p.status !== 'aprovado') return '<span class="cj-validando" title="A equipe do Meu Processo ainda não conferiu a OAB deste advogado"><i class="ti ti-clock"></i>Em validação</span>';
  const redes = Object.keys(CJ_REDES).filter(k => p.selos?.[k]);
  if (!redes.length) return '';
  const nomes = redes.map(k => CJ_REDES[k][1]);
  return `<span class="cj-verif" title="Verificado: conta ${_esc(nomes.join(' e '))} confirmada"><i class="ti ti-discount-check"></i>Verificado<span class="redes">${redes.map(k => `<i class="ti ${CJ_REDES[k][0]}" aria-label="${CJ_REDES[k][1]}"></i>`).join('')}</span></span>`;
}

// A "carteirinha": foto, nome, áreas e OAB em fonte de carimbo; o resto em texto discreto.
// estatico = a prévia do próprio perfil, que mostra onde vai cada campo ainda vazio.
function cjCartao(p, estatico) {
  const vazio = t => estatico ? t : '';
  const onde = p.cidade ? `${_esc(p.cidade)}–${_esc(p.uf || '')}` : vazio('Sua cidade') || _esc(cjUfDe(p));
  const anos = p.inscrito_desde ? ` · ${new Date().getFullYear() - p.inscrito_desde} anos` : '';
  const tipos = (p.tipos || []).map(t => CJ_TIPOS_CURTO[t]).filter(Boolean).join(' · ');
  const atende = (p.atende || []).filter(u => u !== p.uf);
  const abrir = estatico ? '' : `tabindex="0" role="button" onclick="cjAbrirPerfil('${_jsArg(p.user_id)}')" onkeydown="if(event.key==='Enter')cjAbrirPerfil('${_jsArg(p.user_id)}')"`;
  return `
  <div class="cj-card ${estatico ? 'estatico' : ''}" ${abrir}>
    <div class="cj-card-top">${cjAvatar(p.foto_url, 72, estatico ? 'ti-camera' : 'ti-user')}
      <div style="min-width:0">
        <div class="cj-nome">${_esc(p.nome || vazio('Seu nome'))}</div>
        ${p.areas?.length || estatico ? `<div class="cj-areas">${p.areas?.length ? p.areas.map(_esc).join(' · ') : 'Suas áreas'}</div>` : ''}
        <div class="cj-oab">OAB/${_esc(cjOabTexto(p.oab))}${anos}</div>
      </div>
    </div>
    ${p.frase || estatico ? `<div class="cj-frase ${p.frase ? '' : 'vazio'}">${p.frase ? _esc(p.frase) : 'Sua frase de apresentação aparece aqui'}</div>` : ''}
    ${tipos ? `<div class="cj-tipos">${tipos}</div>` : ''}
    <div class="cj-card-foot">
      <span class="cj-meta">${onde ? `<i class="ti ti-map-pin"></i>${onde}` : ''}${atende.length ? ` · atende ${atende.map(_esc).join(', ')}` : ''}${p.aceitando === false ? ' · não aceitando agora' : ''}</span>
      ${cjSelo(p)}
    </div>
  </div>`;
}

function cjAbrirPerfil(id) {
  const p = CJ.colegas.find(x => x.user_id === id) || CJ.perfis[id];
  if (!p) return;
  const linha = (k, v) => v ? `<div class="k">${k}</div><div>${v}</div>` : '';
  const chips = l => (l || []).map(x => `<span class="cj-chip">${_esc(x)}</span>`).join('');
  const insta = /^[A-Za-z0-9._]{1,30}$/.test(p.instagram || '') ? `<a href="https://instagram.com/${p.instagram}" target="_blank" rel="noopener">@${_esc(p.instagram)}</a>` : '';
  const li = _hrefExterno(p.linkedin) ? `<a href="${_hrefExterno(p.linkedin)}" target="_blank" rel="noopener">LinkedIn</a>` : '';
  cjModal(`
    <div class="cj-modal-h">Perfil<button class="cj-icone-btn" onclick="cjFecharModal()" aria-label="Fechar"><i class="ti ti-x"></i></button></div>
    <div class="cj-modal-b">
      <div class="cj-pf-top">${cjAvatar(p.foto_url, 112)}
        <div style="min-width:0">
          <div class="cj-pf-nome">${_esc(p.nome)}</div>
          <div class="cj-areas">${(p.areas || []).map(_esc).join(' · ')}</div>
          <div class="cj-oab">OAB/${_esc(cjOabTexto(p.oab))}${p.inscrito_desde ? ` · inscrição desde ${p.inscrito_desde}` : ''}</div>
          ${p.frase ? `<div class="cj-frase">${_esc(p.frase)}</div>` : ''}
          <div class="cj-meta" style="gap:16px">${cjSelo(p)}${p.cidade || cjUfDe(p) ? `<span><i class="ti ti-map-pin"></i> ${p.cidade ? `${_esc(p.cidade)}–${_esc(p.uf || '')}` : _esc(cjUfDe(p))}</span>` : ''}${p.status === 'aprovado' ? `<span>${p.aceitando === false ? 'Não aceitando parcerias agora' : 'Aceitando parcerias'}</span>` : ''}</div>
        </div>
      </div>
      <div class="cj-pf-sec">
        ${linha('Onde atua', [cjUfDe(p), ...(p.atende || []).filter(u => u !== cjUfDe(p))].filter(Boolean).map(_esc).join(', '))}
        ${linha('Correspondente em', (p.correspondente || []).map(_esc).join(', '))}
        ${linha('Áreas', chips(p.areas))}
        ${linha('Especialidades', chips(p.especialidades))}
        ${linha('Em parceria', (p.tipos || []).map(t => CJ_TIPOS[t]).filter(Boolean).join(' · '))}
        ${linha('Instâncias', (p.instancias || []).map(_esc).join(' · '))}
        ${linha('Formação', (p.formacao || []).map(_esc).join('<br>'))}
        ${linha('Sobre', _esc(p.sobre))}
        ${linha('Redes', [li, insta].filter(Boolean).join(' · '))}
        ${linha('Página', p.usuario && p.status === 'aprovado' ? `<a href="/adv/${_esc(p.usuario)}" target="_blank" rel="noopener">${CJ_LINK_PAGINA}${_esc(p.usuario)}</a>` : '')}
      </div>
    </div>
    <div class="cj-modal-f">${cjAcaoPerfil(p)}</div>`);
}

function cjModal(html) {
  cjFecharModal();
  const ov = document.createElement('div');
  ov.className = 'cj-ov'; ov.id = 'cj-ov';
  ov.addEventListener('click', e => { if (e.target === ov) cjFecharModal(); });
  ov.innerHTML = `<div class="cj-modal" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(ov);
  ov.querySelector('button')?.focus();
}
function cjFecharModal() { document.getElementById('cj-ov')?.remove(); }
document.addEventListener('keydown', e => { if (e.key === 'Escape') cjFecharModal(); });

// ── meu perfil ──
function cjEuComoPerfil() {
  const meta = cjMeta(), provs = window._user?.app_metadata?.providers || [];
  return { ...CJ.form, status: CJ.meu?.status || 'rascunho', nome: meta.full_name || meta.nome || window._user?.email?.split('@')[0], oab: meta.oab,
    selos: { google: provs.includes('google'), linkedin: provs.some(x => x.startsWith('linkedin')), instagram: !!CJ.meu?.selos?.instagram } };
}
function cjAtualizarPrevia() {
  const el = document.getElementById('cj-previa');
  if (el) el.innerHTML = cjCartao(cjEuComoPerfil(), true);
}

function cjTelaPerfil() {
  const f = CJ.form, eu = cjEuComoPerfil();
  const tg = (k, v, rotulo, classe = '') => `<button type="button" class="cj-tg ${classe} ${f[k].includes(v) ? 'on' : ''}" aria-pressed="${f[k].includes(v)}" onclick="cjAlternar('${k}', '${_jsArg(v)}')">${_esc(rotulo)}</button>`;
  const sw = (k, titulo, sub) => `<label class="cj-switch"><input type="checkbox" ${f[k] ? 'checked' : ''} onchange="cjCampo('${k}', this.checked)"><span>${titulo}<small>${sub}</small></span></label>`;
  const verif = (k, ok) => `<div class="cj-meta" style="margin-bottom:8px"><i class="ti ${CJ_REDES[k][0]}"></i>${CJ_REDES[k][1]}: ${ok ? '<b style="color:var(--cj-ok);font-weight:500">confirmado</b>' : 'entre no Meu Processo com essa conta para ganhar o selo'}</div>`;
  return `
  ${cjFaixaLink()}
  <div class="cj-editor">
    <div class="cj-pilha">
      <div class="cj-box"><h3><i class="ti ti-id"></i>Do seu cadastro</h3>
        <div class="sub">Nome e OAB vêm do seu cadastro no Meu Processo. Para mudar, vá em Configurações.</div>
        <div class="cj-linha">
          <div><label class="cj-lbl" for="cj-nome">Nome</label><input class="cj-in" id="cj-nome" readonly value="${_esc(eu.nome)}"></div>
          <div><label class="cj-lbl" for="cj-oab">OAB</label><input class="cj-in" id="cj-oab" readonly value="${_esc(eu.oab ? cjOabTexto(eu.oab) : 'Falta no cadastro')}"></div>
        </div></div>

      <div class="cj-box"><h3><i class="ti ti-camera"></i>Foto</h3>
        <div class="cj-foto">${cjAvatar(f.foto_url, 96, 'ti-camera')}
          <div><label class="btn-secondary" style="cursor:pointer;display:inline-flex;gap:6px;align-items:center"><i class="ti ti-upload"></i>${f.foto_url ? 'Trocar foto' : 'Enviar foto'}<input type="file" accept="image/*" hidden onchange="cjTrocarFoto(this)"></label>
            <ul class="cj-regras"><li>Seu rosto, de frente, sem óculos escuros</li><li>Sem logo, desenho ou foto em grupo</li></ul></div>
        </div>
        <div class="cj-meta" style="margin-top:12px">É a mesma foto do seu perfil no Meu Processo. Os colegas só veem a foto depois que você salvar.</div></div>

      <div class="cj-box"><h3><i class="ti ti-map-pin"></i>Onde você atua</h3>
        <div class="cj-linha cj-campo">
          <div style="flex:2"><label class="cj-lbl" for="cj-cidade">Cidade do escritório</label><input class="cj-in" id="cj-cidade" maxlength="80" value="${_esc(f.cidade || '')}" oninput="cjCampo('cidade', this.value)"></div>
          <div><label class="cj-lbl" for="cj-uf">Estado</label><select class="cj-in" id="cj-uf" onchange="cjCampo('uf', this.value, true)"><option value="">Escolha</option>${_UFS.map(u => `<option ${f.uf === u ? 'selected' : ''}>${u}</option>`).join('')}</select></div>
        </div>
        <div class="cj-campo"><span class="cj-lbl">Também atende nos estados <small>opcional</small></span>
          <div class="cj-toggles">${_UFS.filter(u => u !== f.uf).map(u => tg('atende', u, u, 'uf')).join('')}</div></div>
        <div class="cj-campo"><label class="cj-lbl" for="cj-correspondente">Faz audiência ou diligência como correspondente em <small>cidades, até ${CJ_LIMITES.correspondente}</small></label>${cjTags('correspondente', 'Escreva a cidade e aperte Enter')}</div></div>

      <div class="cj-box"><h3><i class="ti ti-scale"></i>Áreas e especialidades</h3>
        <div class="cj-campo"><span class="cj-lbl">Áreas <small>até ${CJ_LIMITES.areas}</small></span><div class="cj-toggles">${CJ_AREAS.map(a => tg('areas', a, a)).join('')}</div></div>
        <div class="cj-campo"><label class="cj-lbl" for="cj-especialidades">Especialidades <small>até ${CJ_LIMITES.especialidades}, ex.: Aposentadoria especial</small></label>${cjTags('especialidades', 'Escreva e aperte Enter')}</div>
        <div class="cj-campo"><span class="cj-lbl">Instâncias em que atua</span><div class="cj-toggles">${CJ_INSTANCIAS.map(i => tg('instancias', i, i)).join('')}</div></div></div>

      <div class="cj-box"><h3><i class="ti ti-heart-handshake"></i>Em parceria, você</h3>
        <div class="cj-toggles">${Object.entries(CJ_TIPOS).map(([k, t]) => tg('tipos', k, t)).join('')}</div></div>

      <div class="cj-box"><h3><i class="ti ti-user"></i>Apresentação</h3>
        <div class="cj-campo"><label class="cj-lbl" for="cj-frase">Frase de apresentação <small>aparece no cartão</small></label>
          <input class="cj-in" id="cj-frase" maxlength="90" placeholder="Ex.: Previdenciário em Anápolis, foco em aposentadoria especial" value="${_esc(f.frase || '')}" oninput="cjCampo('frase', this.value)">
          <div class="cj-contador" id="cj-frase-n">${(f.frase || '').length}/90</div></div>
        <div class="cj-campo"><label class="cj-lbl" for="cj-sobre">Sobre você <small>opcional</small></label>
          <textarea class="cj-in" id="cj-sobre" maxlength="600" oninput="cjCampo('sobre', this.value)">${_esc(f.sobre || '')}</textarea>
          <div class="cj-contador" id="cj-sobre-n">${(f.sobre || '').length}/600</div></div>
        <div class="cj-linha cj-campo">
          <div><label class="cj-lbl" for="cj-desde">Inscrito na OAB desde <small>ano, opcional</small></label><input class="cj-in" id="cj-desde" type="number" min="1950" max="${new Date().getFullYear()}" value="${_esc(f.inscrito_desde || '')}" oninput="cjCampo('inscrito_desde', this.value)"></div><div></div>
        </div>
        <div class="cj-campo"><span class="cj-lbl">Formação <small>até 4, ex.: Direito — UFG</small></span>
          ${[0, 1, 2, 3].map(i => `<input class="cj-in" style="margin-bottom:8px" maxlength="100" aria-label="Formação ${i + 1}" value="${_esc(f.formacao[i] || '')}" oninput="cjFormacao(${i}, this.value)">`).join('')}</div></div>

      <div class="cj-box"><h3><i class="ti ti-discount-check"></i>Verificação e redes</h3>
        <div class="sub">O selo Verificado vem de entrar no Meu Processo com a conta Google ou LinkedIn.</div>
        ${verif('google', eu.selos.google)}${verif('linkedin', eu.selos.linkedin)}
        <div class="cj-linha" style="margin-top:16px">
          <div><label class="cj-lbl" for="cj-linkedin">LinkedIn <small>opcional</small></label><input class="cj-in" id="cj-linkedin" maxlength="200" placeholder="linkedin.com/in/seu-nome" value="${_esc(f.linkedin || '')}" oninput="cjCampo('linkedin', this.value)"></div>
          <div><label class="cj-lbl" for="cj-instagram">Instagram <small>opcional</small></label><input class="cj-in" id="cj-instagram" maxlength="31" placeholder="@seu.perfil" value="${_esc(f.instagram ? '@' + f.instagram.replace(/^@/, '') : '')}" oninput="cjCampo('instagram', this.value)"></div>
        </div></div>

      ${'recebe_mensagens' in (CJ.meu || {}) ? cjBoxPagina() : ''}

      <div class="cj-box"><h3><i class="ti ti-lock"></i>Privacidade</h3>
        ${sw('aparecer_busca', 'Aparecer na busca dos colegas', 'Desligado: ninguém te acha na Conecta')}
        ${sw('aceitando', 'Aceitando parcerias agora', 'Desligado: colegas novos não conseguem puxar conversa com você; quem já conversa continua')}</div>

      <div class="cj-salvar">
        <button class="btn-primary" onclick="cjSalvar()" ${CJ.salvando ? 'disabled' : ''}>${CJ.salvando ? 'Salvando' : 'Salvar perfil'}</button>
        <span class="cj-erro" role="alert">${_esc(CJ.erro)}</span>
      </div>
    </div>
    <div class="cj-previa"><div class="rot">Como os colegas veem você</div><div id="cj-previa">${cjCartao(eu, true)}</div></div>
  </div>`;
}

// Página pública: o advogado escolhe o usuário (sem ele, não há página) e os contatos que aparecem.
function cjBoxPagina() {
  const f = CJ.form, meta = cjMeta(), salvo = CJ.meu?.usuario;
  const palavras = cjNorm(meta.full_name || meta.nome || '').replace(/[^a-z\s]/g, '').split(/\s+/).filter(Boolean);
  const sugestao = palavras.length > 1 ? palavras[0] + palavras.at(-1) : palavras[0] || '';
  const tel = String(meta.telefone || '').replace(/\D/g, '');
  const usar = (k, v, t) => `<button type="button" class="cj-link" onclick="cjCampo('${k}', '${_jsArg(v)}', true)">${t}</button>`;
  const situacao = !salvo ? ''
    : CJ.meu.status !== 'aprovado' ? '<div class="cj-meta" style="margin-top:8px"><i class="ti ti-clock"></i>Sua página entra no ar quando a equipe validar seu perfil.</div>'
    : `<div class="cj-meta" style="margin-top:8px"><i class="ti ti-world"></i>No ar: <a href="/adv/${_esc(salvo)}" target="_blank" rel="noopener">${CJ_LINK_PAGINA}${_esc(salvo)}</a>
        <button type="button" class="cj-link" onclick="cjCopiarLink()">Copiar link</button></div>`;
  return `<div class="cj-box" id="cj-box-pagina"><h3><i class="ti ti-world"></i>Sua página pública</h3>
    <div class="sub">Um link para divulgar no Instagram, no WhatsApp e na assinatura do e-mail: clientes falam com você e colegas te acham na Conecta. Sem nome de usuário, a página não existe.</div>
    <div class="cj-campo"><label class="cj-lbl" for="cj-usuario">Nome de usuário <small>letras minúsculas, números e ponto</small></label>
      <div class="cj-url"><span>${CJ_LINK_PAGINA}</span><input class="cj-in" id="cj-usuario" maxlength="30" autocomplete="off" spellcheck="false" placeholder="${_esc(sugestao)}" value="${_esc(f.usuario || '')}" oninput="cjCampo('usuario', this.value)"></div>
      ${!f.usuario && CJ_RE_USUARIO.test(sugestao) ? `<div style="margin-top:8px">${usar('usuario', sugestao, `Usar ${_esc(sugestao)}`)}</div>` : ''}
      ${salvo && f.usuario !== salvo ? '<div class="cj-meta" style="margin-top:8px">Se trocar, o link antigo para de funcionar.</div>' : situacao}</div>
    <div class="cj-linha cj-campo">
      <div><label class="cj-lbl" for="cj-whats">WhatsApp na página <small>opcional</small></label>
        <input class="cj-in" id="cj-whats" inputmode="tel" maxlength="20" placeholder="(61) 99999-0000" value="${_esc(f.contato_whatsapp || '')}" oninput="cjCampo('contato_whatsapp', this.value)">
        ${!f.contato_whatsapp && tel.length >= 10 ? `<div style="margin-top:8px">${usar('contato_whatsapp', tel, 'Usar o telefone do cadastro')}</div>` : ''}</div>
      <div><label class="cj-lbl" for="cj-cemail">E-mail na página <small>opcional</small></label>
        <input class="cj-in" id="cj-cemail" type="email" maxlength="120" value="${_esc(f.contato_email || '')}" oninput="cjCampo('contato_email', this.value)">
        ${!f.contato_email && window._user?.email ? `<div style="margin-top:8px">${usar('contato_email', window._user.email, 'Usar o e-mail da conta')}</div>` : ''}</div>
    </div>
    <label class="cj-switch"><input type="checkbox" ${f.recebe_mensagens ? 'checked' : ''} onchange="cjCampo('recebe_mensagens', this.checked)"><span>Receber mensagens de clientes pela página<small>Chegam no e-mail da sua conta. O Meu Processo não guarda o texto.</small></span></label>
  </div>`;
}
// Topo de Meu perfil: o link pessoal, para copiar e divulgar (ou o convite para criar)
function cjFaixaLink() {
  if (!('recebe_mensagens' in (CJ.meu || {}))) return '';
  const u = CJ.meu.usuario;
  if (!u) return `<div class="cj-link-pub"><i class="ti ti-world"></i><div class="txt"><b>Crie seu link público</b><span>Uma página sua para divulgar no Instagram e no WhatsApp: clientes falam com você e colegas te acham.</span></div>
    <button class="btn-primary" onclick="cjIrParaLink()">Criar meu link</button></div>`;
  const noAr = CJ.meu.status === 'aprovado';
  return `<div class="cj-link-pub"><i class="ti ti-world"></i><div class="txt"><b>Seu link público</b>
      <span class="url">${noAr ? `<a href="/adv/${_esc(u)}" target="_blank" rel="noopener">${CJ_LINK_PAGINA}${_esc(u)}</a>` : `${CJ_LINK_PAGINA}${_esc(u)} · entra no ar quando a equipe validar seu perfil`}</span></div>
    ${noAr ? `<button class="btn-secondary" onclick="window.open('/adv/${_jsArg(u)}', '_blank')"><i class="ti ti-external-link"></i> Abrir</button><button class="btn-primary" onclick="cjCopiarLink()"><i class="ti ti-copy"></i> Copiar link</button>` : ''}</div>`;
}
function cjIrParaLink() {
  document.getElementById('cj-box-pagina')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  setTimeout(() => document.getElementById('cj-usuario')?.focus({ preventScroll: true }), 400);
}
function cjCopiarLink() {
  navigator.clipboard?.writeText(`https://${CJ_LINK_PAGINA}${CJ.meu.usuario}`).then(() => showToast('Link copiado.'), () => showToast(`Copie: ${CJ_LINK_PAGINA}${CJ.meu.usuario}`));
}

function cjTags(k, dica) {
  return `<div class="cj-toggles" style="margin-bottom:8px">${CJ.form[k].map(v =>
    `<button type="button" class="cj-tg on" onclick="cjTirar('${k}', '${_jsArg(v)}')" aria-label="Tirar ${_esc(v)}">${_esc(v)}<i class="ti ti-x"></i></button>`).join('')}</div>
    <input class="cj-in" id="cj-${k}" maxlength="60" placeholder="${dica}" onkeydown="if(event.key==='Enter'||event.key===','){event.preventDefault();cjPor('${k}', this.value)}" onblur="if(this.value.trim())cjPor('${k}', this.value)">`;
}

function cjCampo(k, v, redesenhar) {
  CJ.form[k] = v;
  if (k === 'uf') CJ.form.atende = CJ.form.atende.filter(u => u !== v);
  const n = document.getElementById(`cj-${k}-n`);
  if (n) n.textContent = `${String(v).length}/${k === 'frase' ? 90 : 600}`;
  if (redesenhar) cjRender(); else cjAtualizarPrevia();
}
function cjFormacao(i, v) { CJ.form.formacao[i] = v; }
function cjAlternar(k, v) {
  const l = CJ.form[k];
  if (!l.includes(v) && l.length >= (CJ_LIMITES[k] || 99)) return showToast(`No máximo ${CJ_LIMITES[k]}.`);
  CJ.form[k] = l.includes(v) ? l.filter(x => x !== v) : [...l, v];
  cjRender();
}
function cjPor(k, v) {
  v = String(v || '').replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
  const l = CJ.form[k];
  if (v && !l.some(x => cjNorm(x) === cjNorm(v))) {
    if (l.length >= CJ_LIMITES[k]) return showToast(`No máximo ${CJ_LIMITES[k]}.`);
    l.push(v);
  }
  cjRender();
  document.getElementById(`cj-${k}`)?.focus();
}
function cjTirar(k, v) { CJ.form[k] = CJ.form[k].filter(x => x !== v); cjRender(); }

async function cjTrocarFoto(input) {
  await uploadFotoPerfil(input); // a mesma foto do perfil do sistema (dashboard.js)
  const url = cjMeta().avatar_url;
  if (url && url !== CJ.form.foto_url) { CJ.form.foto_url = url; cjRender(); }
}

// Limpa o formulário no formato das colunas do banco; devolve { dados } ou { erro }.
function cjDadosParaGravar(f) {
  const txt = v => String(v || '').trim() || null;
  let linkedin = txt(f.linkedin);
  if (linkedin) {
    linkedin = /^https?:\/\//i.test(linkedin) ? linkedin : 'https://' + linkedin.replace(/^\/+/, '');
    if (!/^https:\/\/([a-z]{2,3}\.)?linkedin\.com\//i.test(linkedin)) return { erro: 'O LinkedIn precisa ser um endereço linkedin.com/in/...' };
  }
  const instagram = txt(f.instagram)?.replace(/^@/, '') || null;
  if (instagram && !/^[A-Za-z0-9._]{1,30}$/.test(instagram)) return { erro: 'O Instagram só aceita letras, números, ponto e sublinhado.' };
  const ano = Number(f.inscrito_desde) || null;
  if (ano && (ano < 1950 || ano > new Date().getFullYear())) return { erro: 'Confira o ano de inscrição na OAB.' };
  // Página pública: só manda as colunas novas depois que migration_conecta_pagina.sql rodou
  let pagina = {};
  if ('recebe_mensagens' in (CJ.meu || {})) {
    const usuario = txt(f.usuario)?.toLowerCase().replace(/^@/, '') || null;
    if (usuario && (!CJ_RE_USUARIO.test(usuario) || usuario.includes('..'))) return { erro: 'Nome de usuário: de 3 a 30 letras minúsculas, números e ponto (sem ponto no começo nem no fim).' };
    const whats = String(f.contato_whatsapp || '').replace(/\D/g, '') || null;
    if (whats && (whats.length < 10 || whats.length > 13)) return { erro: 'Confira o WhatsApp da página, com DDD.' };
    const email = txt(f.contato_email);
    if (email && !/^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/.test(email)) return { erro: 'Confira o e-mail da página.' };
    if (f.recebe_mensagens && !usuario) return { erro: 'Para receber mensagens pela página, escolha um nome de usuário.' };
    pagina = { usuario, contato_whatsapp: whats, contato_email: email, recebe_mensagens: !!f.recebe_mensagens };
  }
  return { dados: { ...pagina,
    foto_url: f.foto_url || null, cidade: txt(f.cidade), uf: f.uf || null,
    atende: f.atende, correspondente: f.correspondente, areas: f.areas, especialidades: f.especialidades,
    tipos: f.tipos, instancias: f.instancias, formacao: f.formacao.map(x => String(x || '').trim()).filter(Boolean),
    inscrito_desde: ano, frase: txt(f.frase), sobre: txt(f.sobre), linkedin, instagram,
    aceitando: !!f.aceitando, aparecer_busca: !!f.aparecer_busca,
  } };
}

async function cjSalvar() {
  if (CJ.salvando) return;
  const { dados, erro } = cjDadosParaGravar(CJ.form);
  if (erro) { CJ.erro = erro; return cjRender(); }
  const uid = window._user.id;
  CJ.salvando = true; CJ.erro = ''; cjRender();
  // Inserir ou atualizar (não upsert: o advogado não tem permissão de gravar a coluna user_id num UPDATE)
  const gravar = CJ.meu
    ? _supabase.from('conecta_perfis').update(dados).eq('user_id', uid)
    : _supabase.from('conecta_perfis').insert({ user_id: uid, ...dados });
  const { error: errGravar } = await gravar;
  let status = null, errPub = null;
  if (!errGravar) ({ data: status, error: errPub } = await _supabase.rpc('conecta_publicar_perfil'));
  const { data: meu } = await _supabase.from('conecta_perfis').select('*').eq('user_id', uid).maybeSingle();
  CJ.meu = meu || CJ.meu;
  CJ.salvando = false;
  if (errGravar) CJ.erro = errGravar.code === '23505' && /usuario/.test(errGravar.message) ? 'Esse nome de usuário já está em uso. Escolha outro.'
    : errGravar.code === '23514' && /usuario/.test(errGravar.message) ? 'Esse nome de usuário não pode ser usado. Escolha outro.'
    : `Não deu para salvar: ${errGravar.message}`;
  else if (errPub) CJ.erro = `O perfil foi salvo, mas não deu para conferir o cadastro: ${errPub.message}`;
  cjRender();
  if (errGravar || errPub) return;
  showToast(status === 'aprovado' ? 'Perfil salvo.'
    : status === 'em_analise' ? 'Perfil salvo. A equipe do Meu Processo vai validar sua OAB.'
    : 'Perfil salvo. Complete seu cadastro para a equipe validar seu perfil.');
}

// ── parcerias: mural de anúncios ──
// O advogado validado anuncia que procura parceria para um caso; o colega clica "Tenho interesse" e cai na conversa
// com o cartão do anúncio. Em sigilo, só área, estado, tipo de ajuda e descrição; "mostrar" acrescenta número,
// classe e órgão vindos do processo. Vence em 30 dias.
const cjDiasRestantes = a => Math.max(1, 30 - Math.floor((Date.now() - new Date(a.criado_em)) / 864e5));

async function cjCarregarMural() {
  const uid = cjEu(), desde = new Date(Date.now() - 30 * 864e5).toISOString();
  // shortcut: os 200 anúncios mais recentes, filtro na tela; paginar quando o mural passar disso
  const [mural, meus] = await Promise.all([
    _supabase.from('conecta_anuncios').select('*').eq('status', 'aberto').neq('autor', uid).gt('criado_em', desde).order('criado_em', { ascending: false }).limit(200),
    _supabase.from('conecta_anuncios').select('*').eq('status', 'aberto').eq('autor', uid).gt('criado_em', desde).order('criado_em', { ascending: false }),
  ]);
  CJ.semMural = !!(mural.error || meus.error); // migration_conecta_mural.sql ainda não rodada
  if (CJ.semMural) return;
  CJ.anuncios = mural.data || [];
  CJ.meusAnuncios = meus.data || [];
  const ids = CJ.meusAnuncios.map(a => a.id);
  const { data: msgs } = ids.length ? await _supabase.from('conecta_mensagens').select('anuncio_id, proposta_id').in('anuncio_id', ids) : { data: [] };
  CJ.interessados = {};
  (msgs || []).forEach(m => { (CJ.interessados[m.anuncio_id] ||= new Set()).add(m.proposta_id); });
  await cjGarantirPerfis(CJ.anuncios.map(a => a.autor));
}

function cjTelaParcerias() {
  if (CJ.semMural) return '<div class="cj-vazio"><i class="ti ti-briefcase"></i>O mural de parcerias ainda não está disponível.</div>';
  const intro = '<p class="cj-intro">Anuncie que procura parceria para um caso, ou ajude um colega que está procurando. O nome do cliente nunca aparece.</p>';
  if (CJ.meu?.status !== 'aprovado') return `${intro}<div class="cj-vazio"><i class="ti ti-lock"></i>Os anúncios aparecem só para advogados validados.<br>Depois que a equipe validar seu perfil, você vê e anuncia aqui.</div>`;
  const cheio = CJ.meusAnuncios.length >= CJ_MAX_ANUNCIOS;
  const f = CJ.anFiltros, opt = (v, t, sel) => `<option value="${_esc(v)}" ${sel === v ? 'selected' : ''}>${_esc(t)}</option>`;
  return `
  <div class="cj-mural-topo">${intro}
    <button class="btn-primary" onclick="cjAnuncioForm()" ${cheio ? `disabled title="Você já tem ${CJ_MAX_ANUNCIOS} anúncios abertos"` : ''}><i class="ti ti-plus"></i> Anunciar parceria</button></div>
  ${CJ.meusAnuncios.length ? `<div class="cj-grupo">Seus anúncios<span class="n">${CJ.meusAnuncios.length} de ${CJ_MAX_ANUNCIOS} abertos</span></div>
    <div class="cj-an-grid">${CJ.meusAnuncios.map(cjMeuAnuncio).join('')}</div>` : ''}
  <div class="cj-grupo">Colegas procurando parceria<span class="n">${CJ.anuncios.length}</span></div>
  <div class="cj-filtros">
    <select aria-label="Área" onchange="cjFiltrarMural('area', this.value)">${opt('', 'Todas as áreas', f.area)}${CJ_AREAS.map(a => opt(a, a, f.area)).join('')}</select>
    <select aria-label="Estado" onchange="cjFiltrarMural('uf', this.value)">${opt('', 'Todos os estados', f.uf)}${_UFS.map(u => opt(u, u, f.uf)).join('')}</select>
    <select aria-label="Tipo de ajuda" onchange="cjFiltrarMural('tipo', this.value)">${opt('', 'Qualquer ajuda', f.tipo)}${Object.entries(CJ_PEDIDOS).map(([k, t]) => opt(k, t, f.tipo)).join('')}</select>
  </div>
  <div id="cj-mural">${cjMural()}</div>`;
}
function cjFiltrarMural(k, v) { CJ.anFiltros[k] = v; document.getElementById('cj-mural').innerHTML = cjMural(); }

function cjMural() {
  const f = CJ.anFiltros;
  const lista = CJ.anuncios.filter(a => !CJ.bloqueados.has(a.autor) && (!f.area || a.area === f.area) && (!f.uf || a.uf === f.uf) && (!f.tipo || a.tipo === f.tipo));
  if (!lista.length) return `<div class="cj-vazio"><i class="ti ti-briefcase"></i>${CJ.anuncios.length ? 'Nenhum anúncio com esse filtro.' : 'Nenhum colega anunciou ainda. Seja o primeiro.'}</div>`;
  return `<div class="cj-an-grid">${lista.map(cjAnuncioCard).join('')}</div>`;
}

// O caso: o mesmo desenho no mural, no "Tenho interesse" e no cartão dentro da conversa
function cjCasoHtml(x) {
  const prazo = x.prazo ? new Date(x.prazo + 'T12:00').toLocaleDateString('pt-BR') : '';
  return `<div class="cj-caso">
    <div class="cj-caso-t">${CJ_PEDIDOS[x.tipo] || ''}<span class="cj-chip">${_esc(x.area)}</span></div>
    <div class="cj-meta"><i class="ti ti-map-pin"></i>${x.cidade ? `${_esc(x.cidade)}–` : ''}${_esc(x.uf)}${prazo ? ` · <b class="cj-prazo">prazo até ${prazo}</b>` : ''}</div>
    <div class="cj-caso-txt">${_esc(x.descricao)}</div>
    ${x.numero
      ? `<div class="cj-caso-proc"><span class="cj-oab">${_esc(x.numero)}</span><span>${[x.classe, x.orgao].filter(Boolean).map(_esc).join(' · ')}</span></div>`
      : '<div class="cj-meta"><i class="ti ti-lock"></i>Número do processo não divulgado</div>'}
    ${x.fase ? `<div class="cj-meta">Fase: ${_esc(x.fase)}</div>` : ''}
  </div>`;
}

function cjAnuncioCard(a) {
  const p = CJ.perfis[a.autor] || {};
  const autor = `${cjAvatar(p.foto_url, 32)}<span class="txt"><span class="nome">${_esc(p.nome || 'Colega validado')}</span><span class="cj-oab">${p.oab ? `OAB/${_esc(cjOabTexto(p.oab))} · ` : ''}${cjDia(new Date(a.criado_em), true)}</span></span>`;
  const naVitrine = CJ.colegas.some(x => x.user_id === a.autor);
  return `<div class="cj-an">
    ${cjCasoHtml(a)}
    <div class="cj-an-foot">
      ${naVitrine ? `<button class="cj-an-autor" onclick="cjAbrirPerfil('${_jsArg(a.autor)}')">${autor}</button>` : `<span class="cj-an-autor">${autor}</span>`}
      <span class="acoes"><button class="cj-icone-btn" onclick="cjDenunciarAbrir('${_jsArg(a.id)}', true)" title="Denunciar anúncio" aria-label="Denunciar anúncio"><i class="ti ti-flag"></i></button>
        <button class="btn-primary" onclick="cjInteresseAbrir('${_jsArg(a.id)}')">Tenho interesse</button></span>
    </div></div>`;
}

function cjMeuAnuncio(a) {
  const n = CJ.interessados[a.id]?.size || 0, dias = cjDiasRestantes(a);
  return `<div class="cj-an meu">
    ${cjCasoHtml(a)}
    <div class="cj-an-foot">
      <span class="cj-meta">${n ? `${n} interessado${n > 1 ? 's' : ''}` : 'Nenhum interessado ainda'} · sai do mural em ${dias} dia${dias > 1 ? 's' : ''}</span>
      <span class="acoes">${n ? `<button class="cj-link" onclick="cjAba('conversas')">Ver conversas</button>` : ''}
        <button class="btn-secondary" onclick="cjEncerrarAnuncio('${_jsArg(a.id)}')">Encerrar</button></span>
    </div></div>`;
}

async function cjEncerrarAnuncio(id) {
  if (!(await _confirmar('O anúncio sai do mural. As conversas que ele abriu continuam.', 'Encerrar anúncio?', { textoOk: 'Encerrar' }))) return;
  const { error } = await _supabase.rpc('conecta_encerrar_anuncio', { p_id: id });
  if (error) return showToast(`Não deu: ${error.message}`, 'error');
  CJ.meusAnuncios = CJ.meusAnuncios.filter(a => a.id !== id);
  cjRender();
  showToast('Anúncio encerrado.');
}

function cjInteresseAbrir(id) {
  const a = CJ.anuncios.find(x => x.id === id);
  if (!a) return;
  const primeiro = _esc((CJ.perfis[a.autor]?.nome || 'o colega').split(' ')[0]);
  cjModal(`
    <div class="cj-modal-h">Tenho interesse<button class="cj-icone-btn" onclick="cjFecharModal()" aria-label="Fechar"><i class="ti ti-x"></i></button></div>
    <div class="cj-modal-b">
      <div class="cj-an estatico">${cjCasoHtml(a)}</div>
      <label class="cj-lbl" for="cj-c-texto" style="margin-top:20px">Sua mensagem para ${primeiro}</label>
      <textarea class="cj-in" id="cj-c-texto" maxlength="2000" placeholder="Ex.: Atuo nessa área há 8 anos e consigo fazer a audiência. Podemos conversar sobre os detalhes?"></textarea>
      <span class="cj-erro" id="cj-c-erro" role="alert"></span>
    </div>
    <div class="cj-modal-f"><span class="cj-meta" style="margin-right:auto">O anúncio vai junto na conversa.</span>
      <button class="btn-secondary" onclick="cjFecharModal()">Cancelar</button>
      <button class="btn-primary" id="cj-c-enviar" onclick="cjConversarEnviar('${_jsArg(a.autor)}', '${_jsArg(a.id)}')"><i class="ti ti-send"></i> Enviar</button></div>`);
  document.getElementById('cj-c-texto').focus();
}

// Formulário do caso: anunciar no mural, ou (com conversa) mostrar o processo dentro do chat
function cjAnuncioForm(conversa = '') {
  const procs = (window._processosDB || []).filter(p => !p.arquivado);
  const uf = CJ.meu?.uf || cjUfDaOab();
  cjModal(`
    <div class="cj-modal-h">${conversa ? 'Mostrar um processo na conversa' : 'Anunciar parceria'}<button class="cj-icone-btn" onclick="cjFecharModal()" aria-label="Fechar"><i class="ti ti-x"></i></button></div>
    <div class="cj-modal-b">
      <div class="cj-campo"><label class="cj-lbl" for="cj-a-proc">Processo</label>
        <select class="cj-in" id="cj-a-proc" onchange="cjAnuncioProcesso(this.value)"><option value="">Caso sem processo cadastrado</option>
          ${procs.map(p => `<option value="${_esc(p.id)}">${_esc(p.apelido || p.nome || 'Processo')}${p.numero ? ` · ${_esc(p.numero)}` : ''}</option>`).join('')}</select></div>
      <fieldset class="cj-radios"><legend class="cj-lbl">Você procura alguém para</legend>
        ${Object.entries(CJ_PEDIDOS).map(([k, t], i) => `<label><input type="radio" name="cj-a-tipo" value="${k}" ${i ? '' : 'checked'}>${t}</label>`).join('')}</fieldset>
      <div class="cj-linha cj-campo">
        <div><label class="cj-lbl" for="cj-a-area">Área</label><select class="cj-in" id="cj-a-area"><option value="">Escolha</option>${CJ_AREAS.map(a => `<option>${a}</option>`).join('')}</select></div>
        <div><label class="cj-lbl" for="cj-a-uf">Estado</label><select class="cj-in" id="cj-a-uf">${_UFS.map(u => `<option ${u === uf ? 'selected' : ''}>${u}</option>`).join('')}</select></div>
      </div>
      <div class="cj-linha cj-campo">
        <div><label class="cj-lbl" for="cj-a-cidade">Cidade <small>opcional</small></label><input class="cj-in" id="cj-a-cidade" maxlength="80"></div>
        <div><label class="cj-lbl" for="cj-a-prazo">Prazo <small>opcional</small></label><input class="cj-in" id="cj-a-prazo" type="date"></div>
      </div>
      <div class="cj-campo"><label class="cj-lbl" for="cj-a-desc">O que você precisa <small>sem nome nem dados do cliente</small></label>
        <textarea class="cj-in" id="cj-a-desc" maxlength="600" placeholder="Ex.: Ação de cobrança contra empresa de Goiânia. Preciso de alguém para a audiência de conciliação e para acompanhar até a sentença." oninput="document.getElementById('cj-a-desc-n').textContent=this.value.length+'/600'"></textarea>
        <div class="cj-contador" id="cj-a-desc-n">0/600</div></div>
      <div class="cj-campo"><label class="cj-lbl" for="cj-a-fase">Fase do processo <small>opcional</small></label>
        <input class="cj-in" id="cj-a-fase" maxlength="120" placeholder="Ex.: Aguardando audiência de instrução"></div>
      <label class="cj-switch"><input type="checkbox" id="cj-a-mostrar" disabled><span>Mostrar número, classe e tribunal<small id="cj-a-mostrar-nota">Escolha um processo para poder mostrar.</small></span></label>
      <span class="cj-erro" id="cj-a-erro" role="alert"></span>
    </div>
    <div class="cj-modal-f"><span class="cj-meta" style="margin-right:auto">Nome das partes nunca aparece.</span>
      <button class="btn-secondary" onclick="cjFecharModal()">Cancelar</button>
      <button class="btn-primary" id="cj-a-enviar" onclick="cjAnuncioEnviar('${_jsArg(conversa)}')">${conversa ? 'Enviar na conversa' : 'Publicar anúncio'}</button></div>`);
}

// Escolheu um processo: sugere área e estado; segredo de justiça não pode ser mostrado.
// A fase fica para o advogado escrever: o texto do andamento pode trazer nome de parte.
function cjAnuncioProcesso(id) {
  const p = (window._processosDB || []).find(x => x.id === id);
  const mostrar = document.getElementById('cj-a-mostrar'), sigilo = Number(p?.nivel_sigilo) > 0;
  mostrar.disabled = !p || sigilo;
  if (mostrar.disabled) mostrar.checked = false;
  document.getElementById('cj-a-mostrar-nota').textContent = !p ? 'Escolha um processo para poder mostrar.'
    : sigilo ? 'Processo em segredo de justiça: só dá para anunciar em sigilo.' : 'Desligado, o anúncio fica em sigilo.';
  if (!p) return;
  if (CJ_AREAS.includes(p.area)) document.getElementById('cj-a-area').value = p.area;
  const tj = /^TJ(DFT|[A-Z]{2})$/.exec(p.tribunal || '');
  if (tj) document.getElementById('cj-a-uf').value = tj[1] === 'DFT' ? 'DF' : tj[1];
}

async function cjAnuncioEnviar(conversa) {
  const v = id => document.getElementById(id).value.trim();
  const erro = document.getElementById('cj-a-erro'), btn = document.getElementById('cj-a-enviar');
  const args = { p_tipo: document.querySelector('input[name="cj-a-tipo"]:checked')?.value, p_area: v('cj-a-area'), p_uf: v('cj-a-uf'),
    p_cidade: v('cj-a-cidade') || null, p_prazo: v('cj-a-prazo') || null, p_descricao: v('cj-a-desc'),
    p_processo: v('cj-a-proc') || null, p_mostrar: document.getElementById('cj-a-mostrar').checked, p_fase: v('cj-a-fase') || null };
  erro.textContent = '';
  if (!args.p_area) { erro.textContent = 'Escolha a área.'; return; }
  if (args.p_descricao.length < 20) { erro.textContent = 'Descreva o caso em pelo menos 20 letras.'; return; }
  btn.disabled = true;
  const { error } = conversa
    ? await _supabase.rpc('conecta_mostrar_processo', { p_conversa: conversa, ...args })
    : await _supabase.rpc('conecta_anunciar', args);
  btn.disabled = false;
  if (error) { erro.textContent = error.message.replace(/^PERFIL: /, ''); return; }
  cjFecharModal();
  if (conversa) {
    await cjCarregarMensagens(conversa);
    cjRedesenharConversas();
    const box = document.getElementById('cj-msgs');
    if (box) box.scrollTop = box.scrollHeight;
    return;
  }
  await cjCarregarMural();
  cjRender();
  showToast('Anúncio publicado. Ele fica no mural por 30 dias.', 'success');
}

// ── conversas ──
// Conversa direta entre colegas validados. No banco, cada conversa é uma linha de conecta_propostas com status
// 'aceita' (nome histórico: a 1ª versão tinha proposta com aceite); área, tipo e texto só nas conversas antigas.
const cjEu = () => window._user?.id;
const cjOutro = c => (c.de === cjEu() ? c.para : c.de);
function cjNaoLida(c) {
  const visto = c.de === cjEu() ? c.visto_de : c.visto_para;
  return !!c.ultima_msg_em && (!visto || new Date(c.ultima_msg_em) > new Date(visto));
}
function cjAtualizarContador() {
  const n = CJ.propostas.filter(cjNaoLida).length;
  const nav = document.getElementById('badge-conecta');
  if (nav) { nav.textContent = n; nav.style.display = n ? '' : 'none'; }
  const tab = document.getElementById('cj-conv-n');
  if (tab) tab.textContent = n || '';
}
const cjHora = d => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
function cjDia(d, curto) {
  const hoje = new Date(), ontem = new Date(Date.now() - 864e5);
  if (d.toDateString() === hoje.toDateString()) return curto ? cjHora(d) : 'Hoje';
  if (d.toDateString() === ontem.toDateString()) return 'Ontem';
  return d.toLocaleDateString('pt-BR', curto ? { day: '2-digit', month: '2-digit' } : { day: 'numeric', month: 'long' });
}

async function cjCarregarConversas() {
  // shortcut: as 200 conversas mais recentes; paginar quando alguém passar disso
  const [prop, bloq] = await Promise.all([
    _supabase.from('conecta_propostas').select('*').eq('status', 'aceita').order('criado_em', { ascending: false }).limit(200),
    _supabase.from('conecta_bloqueios').select('bloqueado'),
  ]);
  CJ.semConversas = !!prop.error; // migration_conecta_conversas.sql ainda não rodada
  if (prop.error) return;
  CJ.propostas = prop.data || [];
  CJ.bloqueados = new Set((bloq.data || []).map(x => x.bloqueado));
  await cjGarantirPerfis(CJ.propostas.map(cjOutro));
  cjAtualizarContador();
}
async function cjGarantirPerfis(ids) {
  const faltam = [...new Set(ids)].filter(id => !CJ.perfis[id]);
  if (!faltam.length) return;
  const { data } = await _supabase.from('conecta_perfis').select('*').in('user_id', faltam);
  (data || []).forEach(p => { CJ.perfis[p.user_id] = p; });
}
async function cjCarregarMensagens(id) {
  // shortcut: as 500 primeiras mensagens da conversa; paginar se alguma conversa passar disso
  const { data, error } = await _supabase.from('conecta_mensagens').select('*').eq('proposta_id', id).order('id').limit(500);
  if (!error) CJ.msgs[id] = data || [];
}

// Tempo real: conversa nova e mensagem chegam sem recarregar. Se o canal cair, confere a cada 30 s.
function cjTempoReal() {
  if (CJ.canal || !_supabase.channel) return;
  CJ.canal = _supabase.channel('conecta')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'conecta_mensagens' }, ({ new: m }) => cjChegouMensagem(m))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'conecta_propostas' }, ({ new: c }) => cjChegouConversa(c))
    .subscribe();
  setInterval(async () => {
    if (document.visibilityState !== 'visible' || CJ.canal.state === 'joined') return;
    await cjCarregarConversas();
    if (CJ.conversa && CJ.msgs[CJ.conversa]) await cjCarregarMensagens(CJ.conversa);
    cjRedesenharConversas();
  }, 30000);
}
async function cjChegouConversa(c) {
  if (!c?.id || c.status !== 'aceita') return;
  const i = CJ.propostas.findIndex(x => x.id === c.id);
  if (i >= 0) CJ.propostas[i] = c; else CJ.propostas.unshift(c);
  await cjGarantirPerfis([cjOutro(c)]);
  cjAtualizarContador();
  cjRedesenharConversas();
}
function cjChegouMensagem(m) {
  if (!m?.id) return;
  const lista = CJ.msgs[m.proposta_id];
  if (lista && !lista.some(x => x.id === m.id)) lista.push(m);
  const c = CJ.propostas.find(x => x.id === m.proposta_id);
  if (c) {
    c.ultima_msg_em = m.criado_em;
    if (m.autor === cjEu()) c[c.de === cjEu() ? 'visto_de' : 'visto_para'] = m.criado_em;
  }
  if (m.autor !== cjEu() && CJ.conversa === m.proposta_id && cjVendoConversa()) cjMarcarVisto(c);
  cjAtualizarContador();
  cjRedesenharConversas();
}
const cjVendoConversa = () => document.visibilityState === 'visible' && document.getElementById('cj-msgs');
function cjMarcarVisto(c) {
  if (!c || !cjNaoLida(c)) return;
  c[c.de === cjEu() ? 'visto_de' : 'visto_para'] = new Date().toISOString();
  _supabase.rpc('conecta_marcar_visto', { p_id: c.id });
  cjAtualizarContador();
}
document.addEventListener('visibilitychange', () => {
  if (cjVendoConversa()) { cjMarcarVisto(CJ.propostas.find(x => x.id === CJ.conversa)); cjRedesenharConversas(); }
});

// Redesenha a lista e as mensagens sem refazer o campo de texto (não perde o que está sendo digitado).
function cjRedesenharConversas() {
  const lista = document.getElementById('cj-conv-lista');
  if (!lista) return;
  lista.innerHTML = cjListaConversas();
  const c = CJ.propostas.find(x => x.id === CJ.conversa);
  const painel = document.getElementById('cj-painel');
  if (!c || !painel) return;
  if (painel.dataset.bloq !== String(CJ.bloqueados.has(cjOutro(c)))) { painel.outerHTML = cjPainel(c); cjDepoisDoPainel(); return; }
  const box = document.getElementById('cj-msgs');
  if (!box) return;
  const noFim = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  box.innerHTML = cjMensagensHtml(c);
  if (noFim) box.scrollTop = box.scrollHeight;
}

function cjTelaConversas() {
  if (CJ.semConversas) return '<div class="cj-vazio"><i class="ti ti-messages-off"></i>As conversas ainda não estão disponíveis.</div>';
  const c = CJ.propostas.find(x => x.id === CJ.conversa);
  return `<div class="cj-conv ${c ? 'com-aberta' : ''}">
    <aside class="cj-conv-lista" id="cj-conv-lista" aria-label="Conversas">${cjListaConversas()}</aside>
    ${c ? cjPainel(c) : `<section class="cj-painel" id="cj-painel"><div class="cj-painel-nada"><i class="ti ti-messages"></i>${CJ.propostas.length ? 'Escolha uma conversa.' : 'Quando você conversar com um colega, a conversa aparece aqui.'}</div></section>`}
  </div>`;
}

function cjListaConversas() {
  if (!CJ.propostas.length) return `<div class="cj-conv-vazia">Nenhuma conversa ainda.<button class="cj-link" onclick="cjAba('colegas')">Encontrar colegas</button></div>`;
  const ordem = c => new Date(c.ultima_msg_em || c.criado_em);
  return [...CJ.propostas].sort((a, b) => ordem(b) - ordem(a)).map(cjItemConversa).join('');
}

function cjItemConversa(c) {
  const p = CJ.perfis[cjOutro(c)] || {}, nova = cjNaoLida(c);
  const resumo = p.areas?.length ? p.areas.map(_esc).join(' · ') : p.oab ? `OAB/${_esc(cjOabTexto(p.oab))}` : '';
  return `<button class="cj-conv-item ${c.id === CJ.conversa ? 'on' : ''} ${nova ? 'nova' : ''}" onclick="cjAbrirConversa('${_jsArg(c.id)}')">
    ${cjAvatar(p.foto_url, 40)}
    <span class="txt"><span class="l1"><span class="nome">${_esc(p.nome || 'Colega')}</span><time>${cjDia(new Date(c.ultima_msg_em || c.criado_em), true)}</time></span>
      <span class="l2">${resumo}</span></span>
    ${nova ? '<span class="ponto" aria-label="Novo"></span>' : ''}
  </button>`;
}

function cjPainel(c) {
  const outro = cjOutro(c), p = CJ.perfis[outro] || {}, bloqueei = CJ.bloqueados.has(outro);
  const prazo = c.prazo ? new Date(c.prazo + 'T12:00').toLocaleDateString('pt-BR') : '';
  // Conversa antiga, que começou por proposta: a proposta fica recolhida numa linha no topo
  const cartao = !c.texto ? '' : `<details class="cj-prop">
    <summary class="cj-prop-t"><span class="t">${c.de === cjEu() ? 'Sua proposta' : `Proposta de ${_esc((p.nome || 'colega').split(' ')[0])}`}<span class="cj-prop-resumo"> · ${_esc(c.area)} · ${CJ_PEDIDOS[c.tipo] || ''}</span></span>
      <span class="q">${cjDia(new Date(c.criado_em), true)}<i class="ti ti-chevron-down"></i></span></summary>
    <div class="cj-prop-d">${_esc(c.area)} · ${CJ_PEDIDOS[c.tipo] || ''}${c.onde ? ` · ${_esc(c.onde)}` : ''}${prazo ? ` · <b>prazo até ${prazo}</b>` : ''}</div>
    <div class="cj-prop-txt">${_esc(c.texto)}</div>
  </details>`;
  return `<section class="cj-painel" id="cj-painel" data-bloq="${bloqueei}">
    <div class="cj-painel-h">
      <button class="cj-icone-btn cj-voltar" onclick="cjVoltarLista()" aria-label="Voltar para a lista"><i class="ti ti-arrow-left"></i></button>
      ${cjAvatar(p.foto_url, 40)}
      <div style="min-width:0;flex:1"><div class="cj-nome">${_esc(p.nome || 'Colega')}</div><div class="cj-oab">${p.oab ? `OAB/${_esc(cjOabTexto(p.oab))}` : ''}${p.cidade ? ` · ${_esc(p.cidade)}–${_esc(p.uf || '')}` : ''}</div></div>
      <button class="cj-icone-btn" onclick="cjBloquear('${_jsArg(outro)}', ${!bloqueei})" title="${bloqueei ? 'Desbloquear' : 'Bloquear'}" aria-label="${bloqueei ? 'Desbloquear' : 'Bloquear'}"><i class="ti ti-${bloqueei ? 'lock-open' : 'ban'}"></i></button>
      <button class="cj-icone-btn" onclick="cjDenunciarAbrir('${_jsArg(c.id)}')" title="Denunciar" aria-label="Denunciar"><i class="ti ti-flag"></i></button>
    </div>
    ${cartao}
    <div class="cj-msgs" id="cj-msgs" aria-live="polite">${cjMensagensHtml(c)}</div>
    ${bloqueei
      ? `<div class="cj-escrever bloqueado">Você bloqueou este colega.<button class="cj-link" onclick="cjBloquear('${_jsArg(outro)}', false)">Desbloquear</button></div>`
      : `<div class="cj-escrever">
          <div class="cj-cuidado"><i class="ti ti-shield-lock"></i>Evite dados sensíveis do cliente aqui. Para trabalhar no processo, use Parceiros.</div>
          <div class="cj-escrever-linha">
            ${CJ.semMural ? '' : `<button class="cj-icone-btn cj-anexar" onclick="cjAnuncioForm('${_jsArg(c.id)}')" title="Mostrar um processo" aria-label="Mostrar um processo"><i class="ti ti-file-text"></i></button>`}
            <textarea class="cj-in" id="cj-texto" rows="1" maxlength="2000" placeholder="Escreva uma mensagem" aria-label="Mensagem"
              onkeydown="if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();cjEnviar()}" oninput="this.style.height='auto';this.style.height=Math.min(this.scrollHeight,160)+'px'"></textarea>
            <button class="btn-primary" onclick="cjEnviar()" aria-label="Enviar"><i class="ti ti-send"></i></button>
          </div></div>`}
  </section>`;
}

function cjMensagensHtml(c) {
  const lista = CJ.msgs[c.id];
  if (!lista) return '<div class="cj-msgs-nota">Carregando</div>';
  if (!lista.length) return '<div class="cj-msgs-nota">Escreva a primeira mensagem.</div>';
  const visto = c.de === cjEu() ? c.visto_para : c.visto_de;
  const ultimaMinha = [...lista].reverse().find(m => m.autor === cjEu());
  let dia = '';
  return lista.map(m => {
    const d = new Date(m.criado_em), k = d.toDateString();
    const sep = k !== dia ? `<div class="cj-dia">${cjDia(d)}</div>` : '';
    dia = k;
    const lida = m === ultimaMinha && visto && new Date(visto) >= d ? ' · visto' : '';
    const cartao = m.cartao ? `<div class="cj-msg-cartao"><div class="rot">${m.cartao.de === 'anuncio' ? 'Sobre o anúncio' : 'Processo'}</div>${cjCasoHtml(m.cartao)}</div>` : '';
    const bolha = m.cartao?.de === 'processo' ? '' : `<div class="bolha">${_esc(m.texto)}</div>`;
    return `${sep}<div class="cj-msg ${m.autor === cjEu() ? 'minha' : ''}">${cartao}${bolha}<div class="hora">${cjHora(d)}${lida}</div></div>`;
  }).join('');
}

async function cjAbrirConversa(id) {
  CJ.conversa = id; CJ.aba = 'conversas';
  if (document.getElementById('page-conecta')?.classList.contains('active')) cjRender(); else showPage('conecta');
}
function cjVoltarLista() { CJ.conversa = null; cjRender(); }

// Depois de desenhar o painel: carrega as mensagens, desce até a última e marca como visto.
async function cjDepoisDoPainel() {
  const c = CJ.propostas.find(x => x.id === CJ.conversa);
  if (!c) return;
  if (!CJ.msgs[c.id]) { await cjCarregarMensagens(c.id); cjRedesenharConversas(); }
  const box = document.getElementById('cj-msgs');
  if (box) box.scrollTop = box.scrollHeight;
  if (cjVendoConversa()) { cjMarcarVisto(c); document.getElementById('cj-conv-lista').innerHTML = cjListaConversas(); }
  if (window.matchMedia('(pointer: fine)').matches) document.getElementById('cj-texto')?.focus();
}

async function cjEnviar() {
  const ta = document.getElementById('cj-texto'), texto = ta?.value.trim();
  if (!texto || CJ.enviando) return;
  CJ.enviando = true;
  const { data, error } = await _supabase.from('conecta_mensagens')
    .insert({ proposta_id: CJ.conversa, autor: cjEu(), texto }).select().single();
  CJ.enviando = false;
  if (error) return showToast(error.code === '42501' ? 'Não foi possível enviar. A conversa foi bloqueada ou o seu perfil não está validado.' : `Não deu para enviar: ${error.message}`, 'error');
  ta.value = ''; ta.style.height = 'auto';
  cjChegouMensagem(data);
  const box = document.getElementById('cj-msgs');
  if (box) box.scrollTop = box.scrollHeight;
}

// O e-mail é um extra: o aviso no sistema já chegou pelo banco, então falha aqui não incomoda ninguém.
async function cjAvisarPorEmail(evento, id) {
  try {
    const { data: { session } } = await _supabase.auth.getSession();
    await fetch('/api/email-transacional', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token}` },
      body: JSON.stringify({ tipo: 'conecta-aviso', evento, id }),
    });
  } catch (_) { /* sem e-mail desta vez */ }
}

async function cjBloquear(id, bloquear) {
  const nome = (CJ.perfis[id]?.nome || 'este colega').split(' ')[0];
  if (bloquear && !(await _confirmar(`${nome} some da sua vitrine e vocês não conseguem mais conversar. ${nome} não é avisado. Dá para desbloquear depois.`, `Bloquear ${nome}?`, { textoOk: 'Bloquear', perigo: true }))) return;
  const q = bloquear
    ? _supabase.from('conecta_bloqueios').insert({ quem: cjEu(), bloqueado: id })
    : _supabase.from('conecta_bloqueios').delete().eq('quem', cjEu()).eq('bloqueado', id);
  const { error } = await q;
  if (error && error.code !== '23505') return showToast(`Não deu: ${error.message}`, 'error');
  if (bloquear) CJ.bloqueados.add(id); else CJ.bloqueados.delete(id);
  cjRender();
  showToast(bloquear ? `${nome} foi bloqueado.` : `${nome} foi desbloqueado.`);
}

// id = conversa, ou anúncio quando anuncio = true
const cjDenunciado = (id, anuncio) => anuncio ? CJ.anuncios.find(a => a.id === id)?.autor : cjOutro(CJ.propostas.find(x => x.id === id));
function cjDenunciarAbrir(id, anuncio = false) {
  const p = CJ.perfis[cjDenunciado(id, anuncio)] || {};
  cjModal(`
    <div class="cj-modal-h">Denunciar ${_esc((p.nome || 'colega').split(' ')[0])}<button class="cj-icone-btn" onclick="cjFecharModal()" aria-label="Fechar"><i class="ti ti-x"></i></button></div>
    <div class="cj-modal-b">
      <p class="cj-intro">A equipe do Meu Processo ${anuncio ? 'vê este anúncio' : 'lê as mensagens desta conversa'} para decidir. ${_esc((p.nome || 'O colega').split(' ')[0])} não fica sabendo quem denunciou.</p>
      <fieldset class="cj-radios"><legend class="cj-lbl">Motivo</legend>
        ${Object.entries(CJ_MOTIVOS_DENUNCIA).map(([k, t], i) => `<label><input type="radio" name="cj-den-motivo" value="${k}" ${i ? '' : 'checked'}>${t}</label>`).join('')}
      </fieldset>
      <label class="cj-lbl" for="cj-den-texto">O que aconteceu <small>opcional</small></label>
      <textarea class="cj-in" id="cj-den-texto" maxlength="600"></textarea>
    </div>
    <div class="cj-modal-f"><button class="btn-secondary" onclick="cjFecharModal()">Cancelar</button>
      <button class="btn-primary" onclick="cjDenunciar('${_jsArg(id)}', ${anuncio})">Enviar denúncia</button></div>`);
}
async function cjDenunciar(id, anuncio) {
  const motivo = document.querySelector('input[name="cj-den-motivo"]:checked')?.value || 'outro';
  const texto = document.getElementById('cj-den-texto').value.trim() || null;
  const { error } = await _supabase.from('conecta_denuncias').insert({ quem: cjEu(), denunciado: cjDenunciado(id, anuncio),
    [anuncio ? 'anuncio_id' : 'proposta_id']: id, motivo, texto });
  if (error) return showToast(`Não deu para enviar: ${error.message}`, 'error');
  cjFecharModal();
  showToast('Denúncia enviada. A equipe do Meu Processo vai analisar.', 'success');
}

// Botões do rodapé do perfil do colega: o que dá para fazer com ele agora.
function cjAcaoPerfil(p) {
  const fechar = '<button class="btn-secondary" onclick="cjFecharModal()">Fechar</button>';
  const nota = t => `<span class="cj-meta" style="margin-right:auto">${t}</span>`;
  const aberta = CJ.propostas.find(c => cjOutro(c) === p.user_id);
  if (aberta) return `${fechar}<button class="btn-primary" onclick="cjFecharModal();cjAbrirConversa('${_jsArg(aberta.id)}')">Abrir conversa</button>`;
  if (CJ.semConversas) return fechar;
  if (p.status !== 'aprovado') return nota('A equipe do Meu Processo ainda está validando este perfil. Depois disso, vocês podem conversar.') + fechar;
  const falta = cjFaltaCadastro();
  if (falta) return nota(`Para conversar, complete seu cadastro: falta ${falta}.`) + fechar
    + '<button class="btn-primary" onclick="cjFecharModal();_abrirCompletarCadastro()">Completar cadastro</button>';
  if (CJ.meu?.status !== 'aprovado') return nota(CJ.meu?.status === 'ajuste' ? 'A equipe pediu um ajuste no seu perfil. Depois de ajustar e validar, você pode conversar.'
    : 'Seu perfil ainda está em validação pela equipe. Depois disso, você pode conversar.') + fechar
    + (CJ.meu?.status === 'ajuste' ? `<button class="btn-primary" onclick="cjFecharModal();cjAba('perfil')">Ajustar meu perfil</button>` : '');
  if (p.aceitando === false) return nota('Não está aceitando novas conversas agora.') + fechar;
  return `${fechar}<button class="btn-primary" onclick="cjConversarAbrir('${_jsArg(p.user_id)}')"><i class="ti ti-message"></i> Conversar</button>`;
}

function cjConversarAbrir(id) {
  const p = CJ.perfis[id];
  if (!p) return;
  const primeiro = _esc((p.nome || 'colega').split(' ')[0]);
  cjModal(`
    <div class="cj-modal-h">Conversar com ${primeiro}<button class="cj-icone-btn" onclick="cjFecharModal()" aria-label="Fechar"><i class="ti ti-x"></i></button></div>
    <div class="cj-modal-b">
      <label class="cj-lbl" for="cj-c-texto">Sua mensagem <small>sem nome nem dados do cliente</small></label>
      <textarea class="cj-in" id="cj-c-texto" maxlength="2000" placeholder="Ex.: Tenho uma reclamação trabalhista em Goiânia e preciso de alguém para a audiência do dia 15. Você consegue?"></textarea>
      <span class="cj-erro" id="cj-c-erro" role="alert"></span>
    </div>
    <div class="cj-modal-f"><span class="cj-meta" style="margin-right:auto">O acordo de honorários é só entre vocês.</span>
      <button class="btn-secondary" onclick="cjFecharModal()">Cancelar</button>
      <button class="btn-primary" id="cj-c-enviar" onclick="cjConversarEnviar('${_jsArg(id)}')"><i class="ti ti-send"></i> Enviar</button></div>`);
  document.getElementById('cj-c-texto').focus();
}

async function cjConversarEnviar(id, anuncio) {
  const texto = document.getElementById('cj-c-texto').value.trim();
  const erro = document.getElementById('cj-c-erro'), btn = document.getElementById('cj-c-enviar');
  if (!texto) { erro.textContent = 'Escreva a mensagem.'; return; }
  btn.disabled = true;
  // p_anuncio só quando há anúncio: sem ele a chamada vale também antes da migration do mural
  const { data: conversaId, error } = await _supabase.rpc('conecta_conversar', { p_para: id, p_texto: texto, ...(anuncio && { p_anuncio: anuncio }) });
  btn.disabled = false;
  if (error) { erro.textContent = error.message.replace(/^PERFIL: /, ''); return; }
  cjFecharModal();
  cjAvisarPorEmail('conversa', conversaId);
  delete CJ.msgs[conversaId]; // a conversa pode já existir: recarrega com o cartão do anúncio
  await cjCarregarConversas();
  cjAbrirConversa(conversaId);
}

if (window._user) conectaIniciar();
