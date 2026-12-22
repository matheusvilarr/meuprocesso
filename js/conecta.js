// Conecta Jurídico — rede de advogados dentro do Meu Processo (página #page-conecta, css/conecta.css).
// Etapa 1: perfil (montar, editar, publicar) e vitrine dos colegas. Proposta e conversa vêm depois.
// As regras valem no banco (supabase/migration_conecta_juridico.sql); a tela só acompanha:
//  - o menu só aparece para admins até conecta_config.lancado_em ser preenchido (lançamento);
//  - qualquer advogado logado vê os perfis aprovados; publicar o seu exige cadastro completo;
//  - nome, OAB e selos vêm do cadastro (função conecta_publicar_perfil), nunca do formulário.
'use strict';

const CJ_AREAS = ['Cível', 'Trabalhista', 'Criminal', 'Família', 'Previdenciário', 'Tributário', 'Consumidor',
  'Empresarial', 'Imobiliário', 'Administrativo', 'Bancário', 'Ambiental'];
const CJ_TIPOS = { assumo: 'Assumo a causa', divido: 'Divido a causa', audiencia: 'Faço audiência ou diligência', parecer: 'Dou parecer ou consultoria' };
const CJ_TIPOS_CURTO = { assumo: 'Assume a causa', divido: 'Divide a causa', audiencia: 'Faz audiência', parecer: 'Dá parecer' };
const CJ_INSTANCIAS = ['1ª instância', 'Tribunais', 'Tribunais superiores'];
const CJ_REDES = { google: ['ti-brand-google', 'Google'], linkedin: ['ti-brand-linkedin', 'LinkedIn'], instagram: ['ti-brand-instagram', 'Instagram'] };
const CJ_LIMITES = { areas: 4, especialidades: 8, correspondente: 15 };
// Colunas que o advogado escreve (as mesmas do GRANT da migration)
const CJ_CAMPOS = ['foto_url', 'cidade', 'uf', 'atende', 'correspondente', 'areas', 'especialidades', 'tipos',
  'instancias', 'formacao', 'inscrito_desde', 'frase', 'sobre', 'linkedin', 'instagram', 'aceitando', 'aparecer_busca'];
// Mesmo filtro do CHECK de foto_url no banco
const CJ_FOTO_OK = /^https:\/\/(ctsjhsdblallguftycqs\.supabase\.co\/storage\/v1\/object\/public\/avatars\/|lh3\.googleusercontent\.com\/)/;

const CJ = { iniciado: false, lancado: false, carregado: false, aba: 'colegas', meu: null, form: null, colegas: [],
  filtros: { area: '', uf: '', tipo: '', nome: '' }, salvando: false, erro: '' };

const cjNorm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const cjMeta = () => window._user?.user_metadata || {};
const cjUfDaOab = () => (window._oabsValidas?.(cjMeta().oab) || [])[0]?.uf || '';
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
  if (nav && (CJ.lancado || window._isAdmin)) nav.style.display = 'flex';
}

async function conectaAbrir() {
  if (!CJ.carregado) cjRender();
  const uid = window._user.id;
  // shortcut: traz até 500 perfis de uma vez, filtro na tela; paginar quando a rede passar disso
  const [meu, colegas] = await Promise.all([
    _supabase.from('conecta_perfis').select('*').eq('user_id', uid).maybeSingle(),
    _supabase.from('conecta_perfis').select('*').eq('status', 'aprovado').eq('aparecer_busca', true)
      .neq('user_id', uid).order('aprovado_em', { ascending: false }).limit(500),
  ]);
  const erro = meu.error || colegas.error;
  if (erro) {
    document.getElementById('cj-root').innerHTML = `<div class="cj-vazio"><i class="ti ti-alert-triangle"></i>Não deu para abrir a Conecta Jurídico agora.<br>${_esc(erro.message)}</div>`;
    return;
  }
  CJ.meu = meu.data;
  CJ.colegas = colegas.data || [];
  if (!CJ.form || !CJ.carregado) CJ.form = cjFormDe(CJ.meu);
  CJ.carregado = true;
  cjRender();
}

function cjFormDe(p) {
  const f = {};
  CJ_CAMPOS.forEach(k => { f[k] = p ? p[k] : null; });
  ['atende', 'correspondente', 'areas', 'especialidades', 'tipos', 'instancias', 'formacao'].forEach(k => { f[k] = [...(f[k] || [])]; });
  if (!p) {
    const foto = cjMeta().avatar_url;
    f.foto_url = CJ_FOTO_OK.test(foto || '') ? foto : null;
    f.uf = cjUfDaOab() || null;
    f.aceitando = true; f.aparecer_busca = true;
  }
  return f;
}

// ── desenho ──
function cjRender() {
  const root = document.getElementById('cj-root');
  if (!root) return;
  if (!CJ.carregado) { root.innerHTML = '<div class="cj-vazio"><i class="ti ti-loader-2"></i>Carregando a Conecta Jurídico</div>'; return; }
  const abas = [['colegas', 'ti-search', 'Encontrar colegas'], ['perfil', 'ti-user-circle', 'Meu perfil']];
  root.innerHTML = `
    ${CJ.lancado ? '' : '<div class="cj-info"><i class="ti ti-eye-off"></i><div>Antes do lançamento, só os admins veem a Conecta Jurídico.</div></div>'}
    ${cjFaixa()}
    <div class="cj-tabs" role="tablist">${abas.map(([k, ic, nome]) =>
      `<button class="cj-tab ${CJ.aba === k ? 'on' : ''}" role="tab" aria-selected="${CJ.aba === k}" onclick="cjAba('${k}')"><i class="ti ${ic}"></i>${nome}</button>`).join('')}</div>
    ${CJ.aba === 'perfil' ? cjTelaPerfil() : cjTelaColegas()}`;
}
function cjAba(k) { CJ.aba = k; cjRender(); }

function cjFaixa() {
  const falta = cjFaltaCadastro(), p = CJ.meu;
  if (falta) return `<div class="cj-aviso"><i class="ti ti-id-badge-2"></i><div>Você já pode ver os colegas. Para publicar seu perfil e conversar com eles, complete seu cadastro: falta ${falta}.</div>
    <button class="btn-secondary cj-faixa-acao" onclick="_abrirCompletarCadastro()">Completar cadastro</button></div>`;
  if (!p || p.status === 'rascunho') return `<div class="cj-info"><i class="ti ti-user-plus"></i><div>Monte seu perfil para os colegas te acharem. Leva uns 3 minutos.</div>
    ${CJ.aba === 'perfil' ? '' : `<button class="btn-primary cj-faixa-acao" onclick="cjAba('perfil')">Montar meu perfil</button>`}</div>`;
  if (p.status === 'em_analise') return '<div class="cj-info"><i class="ti ti-clock"></i><div>Seu perfil está com a equipe do Meu Processo para aprovação. Até lá, você vê os colegas, mas ainda não aparece para eles.</div></div>';
  if (p.status === 'ajuste') return `<div class="cj-aviso"><i class="ti ti-pencil"></i><div><b>A equipe pediu um ajuste no seu perfil:</b> ${_esc(p.motivo_ajuste || '')}</div>
    ${CJ.aba === 'perfil' ? '' : `<button class="btn-secondary cj-faixa-acao" onclick="cjAba('perfil')">Ajustar perfil</button>`}</div>`;
  if (p.status === 'suspenso') return '<div class="cj-aviso"><i class="ti ti-lock"></i><div>Seu perfil está suspenso pela equipe do Meu Processo. Fale com o suporte para entender o motivo.</div></div>';
  if (!p.aparecer_busca) return '<div class="cj-info"><i class="ti ti-eye-off"></i><div>Seu perfil está publicado, mas você escolheu não aparecer na busca. Mude em Meu perfil → Privacidade.</div></div>';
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
  if (!CJ.colegas.length) return vazio('Ainda não há colegas publicados. Monte o seu e chame quem você conhece.');
  const lista = CJ.colegas.filter(p => (!f.area || p.areas.includes(f.area))
    && (!f.uf || p.uf === f.uf || p.atende.includes(f.uf))
    && (!f.tipo || p.tipos.includes(f.tipo))
    && (!busca || cjNorm(`${p.nome} ${p.cidade} ${p.correspondente.join(' ')}`).includes(busca)));
  if (!lista.length) return vazio('Ninguém com esse filtro ainda.');
  const cidade = CJ.form?.cidade, uf = CJ.form?.uf || cjUfDaOab();
  const grupos = [
    cidade && uf && [`Em ${cidade}–${uf}`, p => cjNorm(p.cidade) === cjNorm(cidade) && p.uf === uf],
    uf && [`No estado de ${uf} e quem atende ${uf}`, p => p.uf === uf || p.atende.includes(uf)],
    [uf ? 'Outros estados' : 'Colegas', () => true],
  ].filter(Boolean);
  const usados = new Set();
  return grupos.map(([titulo, entra]) => {
    const g = lista.filter(p => !usados.has(p.user_id) && entra(p));
    g.forEach(p => usados.add(p.user_id));
    return g.length ? `<div class="cj-grupo">${_esc(titulo)}<span class="n">${g.length}</span></div><div class="cj-grid">${g.map(p => cjCartao(p)).join('')}</div>` : '';
  }).join('');
}

function cjAvatar(url, tam) {
  return `<span class="cj-av" style="width:${tam}px;height:${tam}px">${url ? `<img src="${_esc(url)}" alt="" loading="lazy">` : `<i class="ti ti-camera" style="font-size:${Math.round(tam / 2.6)}px"></i>`}</span>`;
}
function cjSelo(p) {
  const redes = Object.keys(CJ_REDES).filter(k => p.selos?.[k]);
  if (!redes.length) return '';
  const nomes = redes.map(k => CJ_REDES[k][1]);
  return `<span class="cj-verif" title="Verificado: conta ${_esc(nomes.join(' e '))} confirmada"><i class="ti ti-discount-check"></i>Verificado<span class="redes">${redes.map(k => `<i class="ti ${CJ_REDES[k][0]}" aria-label="${CJ_REDES[k][1]}"></i>`).join('')}</span></span>`;
}

// A "carteirinha": foto, nome, áreas e OAB em fonte de carimbo; o resto em texto discreto.
function cjCartao(p, estatico) {
  const anos = p.inscrito_desde ? ` · ${new Date().getFullYear() - p.inscrito_desde} anos` : '';
  const tipos = (p.tipos || []).map(t => CJ_TIPOS_CURTO[t]).filter(Boolean).join(' · ');
  const atende = (p.atende || []).filter(u => u !== p.uf);
  const abrir = estatico ? '' : `tabindex="0" role="button" onclick="cjAbrirPerfil('${_jsArg(p.user_id)}')" onkeydown="if(event.key==='Enter')cjAbrirPerfil('${_jsArg(p.user_id)}')"`;
  return `
  <div class="cj-card ${estatico ? 'estatico' : ''}" ${abrir}>
    <div class="cj-card-top">${cjAvatar(p.foto_url, 72)}
      <div style="min-width:0">
        <div class="cj-nome">${_esc(p.nome || 'Seu nome')}</div>
        <div class="cj-areas">${p.areas?.length ? p.areas.map(_esc).join(' · ') : 'Suas áreas'}</div>
        <div class="cj-oab">OAB/${_esc(cjOabTexto(p.oab))}${anos}</div>
      </div>
    </div>
    <div class="cj-frase ${p.frase ? '' : 'vazio'}">${p.frase ? _esc(p.frase) : 'Sua frase de apresentação aparece aqui'}</div>
    ${tipos ? `<div class="cj-tipos">${tipos}</div>` : ''}
    <div class="cj-card-foot">
      <span class="cj-meta"><i class="ti ti-map-pin"></i>${p.cidade ? `${_esc(p.cidade)}–${_esc(p.uf || '')}` : 'Sua cidade'}${atende.length ? ` · atende ${atende.map(_esc).join(', ')}` : ''}${p.aceitando === false ? ' · não aceitando agora' : ''}</span>
      ${cjSelo(p)}
    </div>
  </div>`;
}

function cjAbrirPerfil(id) {
  const p = CJ.colegas.find(x => x.user_id === id);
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
          <div class="cj-meta" style="gap:16px">${cjSelo(p)}<span><i class="ti ti-map-pin"></i> ${_esc(p.cidade)}–${_esc(p.uf)}</span><span>${p.aceitando === false ? 'Não aceitando parcerias agora' : 'Aceitando parcerias'}</span></div>
        </div>
      </div>
      <div class="cj-pf-sec">
        ${linha('Onde atua', (p.atende || []).length ? [p.uf, ...p.atende.filter(u => u !== p.uf)].map(_esc).join(', ') : _esc(p.uf))}
        ${linha('Correspondente em', (p.correspondente || []).map(_esc).join(', '))}
        ${linha('Áreas', chips(p.areas))}
        ${linha('Especialidades', chips(p.especialidades))}
        ${linha('Em parceria', (p.tipos || []).map(t => CJ_TIPOS[t]).filter(Boolean).join(' · '))}
        ${linha('Instâncias', (p.instancias || []).map(_esc).join(' · '))}
        ${linha('Formação', (p.formacao || []).map(_esc).join('<br>'))}
        ${linha('Sobre', _esc(p.sobre))}
        ${linha('Redes', [li, insta].filter(Boolean).join(' · '))}
      </div>
    </div>
    <div class="cj-modal-f"><span class="cj-meta" style="margin-right:auto">Proposta de parceria e conversa chegam em breve.</span><button class="btn-secondary" onclick="cjFecharModal()">Fechar</button></div>`);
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
  return { ...CJ.form, nome: meta.full_name || meta.nome || window._user?.email?.split('@')[0], oab: meta.oab,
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
  const publicado = CJ.meu?.status === 'aprovado';
  return `
  <div class="cj-editor">
    <div class="cj-pilha">
      <div class="cj-box"><h3><i class="ti ti-id"></i>Do seu cadastro</h3>
        <div class="sub">Nome e OAB vêm do seu cadastro no Meu Processo. Para mudar, vá em Configurações.</div>
        <div class="cj-linha">
          <div><label class="cj-lbl" for="cj-nome">Nome</label><input class="cj-in" id="cj-nome" readonly value="${_esc(eu.nome)}"></div>
          <div><label class="cj-lbl" for="cj-oab">OAB</label><input class="cj-in" id="cj-oab" readonly value="${_esc(eu.oab ? cjOabTexto(eu.oab) : 'Falta no cadastro')}"></div>
        </div></div>

      <div class="cj-box"><h3><i class="ti ti-camera"></i>Foto</h3>
        <div class="cj-foto">${cjAvatar(f.foto_url, 96)}
          <div><label class="btn-secondary" style="cursor:pointer;display:inline-flex;gap:6px;align-items:center"><i class="ti ti-upload"></i>${f.foto_url ? 'Trocar foto' : 'Enviar foto'}<input type="file" accept="image/*" hidden onchange="cjTrocarFoto(this)"></label>
            <ul class="cj-regras"><li>Seu rosto, de frente, sem óculos escuros</li><li>Sem logo, desenho ou foto em grupo</li></ul></div>
        </div>
        <div class="cj-meta" style="margin-top:12px">É a mesma foto do seu perfil no Meu Processo.</div></div>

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

      <div class="cj-box"><h3><i class="ti ti-lock"></i>Privacidade</h3>
        ${sw('aparecer_busca', 'Aparecer na busca dos colegas', 'Desligado: ninguém te acha na Conecta')}
        ${sw('aceitando', 'Aceitando parcerias agora', 'Desligado: seu cartão mostra "não aceitando agora"')}</div>

      <div class="cj-salvar">
        <button class="btn-primary" onclick="cjSalvar()" ${CJ.salvando ? 'disabled' : ''}>${CJ.salvando ? 'Salvando' : publicado ? 'Salvar alterações' : 'Salvar e publicar'}</button>
        <span class="cj-erro" role="alert">${_esc(CJ.erro)}</span>
      </div>
    </div>
    <div class="cj-previa"><div class="rot">Como os colegas veem você</div><div id="cj-previa">${cjCartao(eu, true)}</div></div>
  </div>`;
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
  return { dados: {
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
  const uid = window._user.id, eraAprovado = CJ.meu?.status === 'aprovado';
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
  if (errGravar) CJ.erro = `Não deu para salvar: ${errGravar.message}`;
  else if (errPub) CJ.erro = `Salvo como rascunho. Para publicar: ${errPub.message.replace(/^CADASTRO: /, '')}`;
  cjRender();
  if (errGravar || errPub) return;
  showToast(status === 'aprovado'
    ? (eraAprovado ? 'Perfil atualizado.' : 'Perfil publicado. Os colegas já te encontram na Conecta Jurídico.')
    : 'Perfil enviado para a equipe aprovar.');
}

if (window._user) conectaIniciar();
