// Painel admin → aba "Conecta Jurídico": lançar, e-mail de lançamento, aprovar perfis e resolver denúncias.
// Servidor: lib/conecta.js (conectaAdmin), chamado por api/admin.js?acao=conecta...
'use strict';

let _cjAdm = null;
const CJA_STATUS = { em_analise: 'Aguardando validação', ajuste: 'Ajuste pedido', aprovado: 'Validado', suspenso: 'Suspenso', rascunho: 'Cadastro incompleto' };
const CJA_MOTIVOS = { spam: 'Propaganda ou spam', ofensa: 'Ofensa ou desrespeito', golpe: 'Golpe ou pedido de dinheiro', captacao: 'Captação indevida de clientela', outro: 'Outro motivo' };
const cjaData = iso => iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';

async function carregarConectaAdmin() {
  const wrap = document.getElementById('cja-wrap');
  wrap.innerHTML = '<p style="color:#9f9f98;padding:20px 0;">Carregando...</p>';
  try {
    const r = await fetch('/api/admin?acao=conecta', { headers: { 'Authorization': `Bearer ${_adminToken}` } });
    const d = await r.json();
    if (!r.ok) throw new Error(d.erro || `erro ${r.status}`);
    _cjAdm = d;
    renderConectaAdmin();
  } catch (e) {
    wrap.innerHTML = `<div class="saude-alerta alerta-atencao" style="margin:0"><i class="ti ti-database-off"></i><div>
      <strong>Não deu para abrir a Conecta Jurídico</strong>
      <div>Se o erro fala de tabela que não existe, rode <code>supabase/migration_conecta_conversas.sql</code> no SQL Editor do Supabase.</div>
      <div style="margin-top:6px;color:#6b7280;font-size:12px;">Detalhe técnico: ${esc(e.message)}</div></div></div>`;
  }
}

function renderConectaAdmin() {
  const d = _cjAdm, n = d.numeros || {};
  const nome = Object.fromEntries(d.perfis.map(p => [p.user_id, p.nome || '(sem nome)']));
  const fila = d.perfis.filter(p => p.status === 'em_analise');
  const abertas = d.denuncias.filter(x => x.status === 'aberta');
  const validados = d.perfis.filter(p => p.status === 'aprovado').length;
  const badge = document.getElementById('badge-conecta-adm');
  if (badge) { badge.textContent = fila.length + abertas.length || ''; badge.style.display = fila.length + abertas.length ? 'inline-block' : 'none'; }

  const l = d.lancamento || {};
  const lancamento = d.lancado_em
    ? `<p style="margin:0 0 8px;">Lançada em <b>${cjaData(d.lancado_em)}</b>. Todos os advogados veem a Conecta no menu.</p>`
    : `<p style="margin:0 0 8px;"><b>Ainda escondida:</b> só os administradores veem a Conecta no menu. Cada advogado com OAB já tem perfil; ao lançar, quem a equipe ainda não validou aparece como "Em validação" e não conversa até ser validado.</p>
       <button class="adm-btn-primary" onclick="cjaLancar()"><i class="ti ti-rocket"></i> Lançar para todos</button>`;
  const email = l.erro ? `<p style="color:#c0392b;">Não deu para contar o público do e-mail: ${esc(l.erro)}</p>`
    : `<p style="margin:12px 0 8px;">E-mail de lançamento: <b>${l.ja_receberam ?? 0}</b> já receberam, <b>${l.faltam ?? 0}</b> ainda não (advogados com e-mail confirmado e acesso ao sistema; o texto muda para quem já foi validado). Sai no máximo 40 por vez, respeitando a cota de 100 e-mails por dia.</p>
       <button class="adm-btn-secondary" onclick="cjaEmailLancamento()" ${!d.lancado_em || !l.faltam ? 'disabled' : ''}><i class="ti ti-mail"></i> Enviar e-mail de lançamento</button>
       ${!d.lancado_em ? '<span style="font-size:12px;color:#6b7280;margin-left:8px;">Primeiro lance a Conecta.</span>' : ''}`;

  const linhaPerfil = (p, acoes) => `<tr>
      <td><div style="display:flex;gap:10px;align-items:center;">${p.foto_url ? `<img src="${esc(p.foto_url)}" alt="" style="width:36px;height:36px;border-radius:8px;object-fit:cover;">` : ''}<div><b>${esc(p.nome || '(sem nome)')}</b><div style="font-size:12px;color:#6b7280;">OAB/${esc(p.oab || '—')}</div></div></div></td>
      <td>${esc(p.cidade || '—')}${p.uf ? `–${esc(p.uf)}` : ''}</td>
      <td class="adm-td-livre">${esc((p.areas || []).join(', '))}<div style="font-size:12px;color:#6b7280;">${esc(p.frase || '')}</div></td>
      <td>${CJA_STATUS[p.status] || esc(p.status)}${p.pre_aprovado ? '<div style="font-size:11px;color:#6b7280;">pré-aprovado</div>' : ''}${p.status === 'ajuste' && p.motivo_ajuste ? `<div style="font-size:11px;color:#6b7280;white-space:normal;">${esc(p.motivo_ajuste)}</div>` : ''}</td>
      <td>${cjaData(p.enviado_em)}</td>
      <td>${acoes(p)}</td></tr>`;
  const btn = (p, op, txt, classe = '') => `<button class="adm-btn-small ${classe}" onclick="cjaPerfil('${esc(p.user_id)}', '${op}')">${txt}</button>`;
  const acoesFila = p => `${btn(p, 'aprovar', 'Validar', 'ok')} ${btn(p, 'ajuste', 'Pedir ajuste')} ${btn(p, 'suspender', 'Suspender', 'danger')}`;
  const acoesTodos = p => p.status === 'suspenso' ? btn(p, 'reativar', 'Reativar', 'ok')
    : p.status === 'em_analise' ? acoesFila(p) : btn(p, 'suspender', 'Suspender', 'danger');
  const cabecalho = '<tr><th>Advogado</th><th>Cidade</th><th>Áreas e frase</th><th>Situação</th><th>Entrou na fila</th><th></th></tr>';

  const denuncia = x => {
    const conv = d.conversas?.[x.proposta_id], an = d.anuncios?.[x.anuncio_id];
    const msgs = (conv?.mensagens || []).map(m => `<div style="margin:4px 0;"><span style="color:#6b7280;font-size:11px;">${cjaData(m.criado_em)} · ${esc(nome[m.autor] || 'desconhecido')}</span><div style="white-space:pre-wrap;">${esc(m.texto)}</div></div>`).join('');
    return `<div class="saude-alerta alerta-atencao" style="display:block;margin:0 0 12px;">
      <div><b>${esc(nome[x.quem] || 'Alguém')}</b> denunciou <b>${esc(nome[x.denunciado] || 'um advogado')}</b> · ${CJA_MOTIVOS[x.motivo] || esc(x.motivo)} · ${cjaData(x.criado_em)}</div>
      ${x.texto ? `<div style="margin-top:6px;white-space:pre-wrap;">"${esc(x.texto)}"</div>` : ''}
      ${conv?.proposta?.texto ? `<div style="margin-top:10px;font-size:12px;color:#374151;"><b>Proposta</b> (${esc(conv.proposta.area)}): <span style="white-space:pre-wrap;">${esc(conv.proposta.texto)}</span></div>` : ''}
      ${msgs ? `<div style="margin-top:8px;max-height:220px;overflow:auto;background:#fff;border-radius:8px;padding:8px 12px;font-size:13px;">${msgs}</div>` : ''}
      ${an ? `<div style="margin-top:8px;background:#fff;border-radius:8px;padding:8px 12px;font-size:13px;"><b>Anúncio</b> (${esc(an.area)} · ${esc(an.uf)}${an.status !== 'aberto' ? ` · ${esc(an.status)}` : ''})${an.numero ? ` · ${esc(an.numero)}` : ''}<div style="white-space:pre-wrap;margin-top:4px;">${esc(an.descricao)}</div>${an.fase ? `<div style="color:#6b7280;margin-top:4px;">Fase: ${esc(an.fase)}</div>` : ''}</div>` : ''}
      <div style="margin-top:10px;display:flex;gap:8px;">
        <button class="adm-btn-small" onclick="cjaDenuncia('${esc(x.id)}', 'arquivar')">Arquivar (sem problema)</button>
        ${an?.status === 'aberto' ? `<button class="adm-btn-small danger" onclick="cjaDenuncia('${esc(x.id)}', 'remover')">Tirar o anúncio do ar</button>` : ''}
        <button class="adm-btn-small danger" onclick="cjaDenuncia('${esc(x.id)}', 'suspender')">Suspender ${esc((nome[x.denunciado] || '').split(' ')[0])}</button>
      </div></div>`;
  };

  document.getElementById('cja-wrap').innerHTML = `
    <div class="sync-stats-row">
      <div class="sync-stat sync-stat-blue"><span class="sync-stat-val">${validados}</span><span class="sync-stat-lbl">Perfis validados</span></div>
      <div class="sync-stat ${fila.length ? 'sync-stat-orange' : ''}"><span class="sync-stat-val">${fila.length}</span><span class="sync-stat-lbl">Aguardando validação</span></div>
      <div class="sync-stat ${abertas.length ? 'sync-stat-orange' : ''}"><span class="sync-stat-val">${abertas.length}</span><span class="sync-stat-lbl">Denúncias abertas</span></div>
      <div class="sync-stat"><span class="sync-stat-val">${n.conversas ?? 0}</span><span class="sync-stat-lbl">Conversas</span></div>
      <div class="sync-stat"><span class="sync-stat-val">${n.mensagens ?? 0}</span><span class="sync-stat-lbl">Mensagens</span></div>
      <div class="sync-stat"><span class="sync-stat-val">${n.anuncios ?? 0}</span><span class="sync-stat-lbl">Anúncios abertos</span></div>
    </div>
    <div style="margin-top:24px;font-size:14px;line-height:1.6;">
      <h3 style="font-size:15px;margin:0 0 8px;">Lançamento</h3>${lancamento}${email}
    </div>
    <h3 style="font-size:15px;margin:28px 0 4px;">Aguardando validação${fila.length ? ` (${fila.length})` : ''}</h3>
    <p style="font-size:12px;color:#6b7280;margin:0 0 12px;">Confira no CNA se o nome bate com a OAB. Se o perfil já tiver foto e frase: foto do rosto, frase sem promessa de resultado. Depois do lançamento, o advogado recebe e-mail ao ser validado ou quando você pede ajuste; antes, a validação vai junto no e-mail de lançamento.</p>
    ${fila.length ? `<div class="adm-table-wrap"><table class="adm-table">${cabecalho}${fila.map(p => linhaPerfil(p, acoesFila)).join('')}</table></div>` : '<p style="color:#9f9f98;">Ninguém esperando.</p>'}
    <h3 style="font-size:15px;margin:28px 0 12px;">Denúncias abertas${abertas.length ? ` (${abertas.length})` : ''}</h3>
    ${abertas.length ? abertas.map(denuncia).join('') : '<p style="color:#9f9f98;">Nenhuma denúncia aberta.</p>'}
    <h3 style="font-size:15px;margin:28px 0 12px;">Todos os perfis (${d.perfis.length})</h3>
    ${d.perfis.length ? `<div class="adm-table-wrap"><table class="adm-table">${cabecalho}${d.perfis.map(p => linhaPerfil(p, acoesTodos)).join('')}</table></div>` : '<p style="color:#9f9f98;">Nenhum perfil ainda.</p>'}`;
}

async function cjaPerfil(userId, op) {
  const p = _cjAdm.perfis.find(x => x.user_id === userId);
  let motivo = '';
  if (op === 'ajuste') {
    motivo = prompt(`O que ${p?.nome || 'o advogado'} precisa ajustar? Ele recebe este texto por e-mail.`, 'A foto precisa mostrar o seu rosto, de frente.');
    if (!motivo) return;
  }
  if (op === 'suspender' && !confirm(`Suspender ${p?.nome || 'este advogado'}? Ele some da vitrine e não consegue mais conversar. Dá para reativar depois.`)) return;
  const r = await chamarAdmin('conecta-perfil', { userId, op, motivo });
  if (r.erro) return alert(r.erro);
  if (r.email && r.email !== 'enviado') alert(`Feito. E-mail ao advogado: ${r.email}`);
  carregarConectaAdmin();
}

async function cjaDenuncia(id, op) {
  if (op === 'suspender' && !confirm('Suspender o advogado denunciado? Ele some da vitrine e não consegue mais conversar.')) return;
  const r = await chamarAdmin('conecta-denuncia', { id, op });
  if (r.erro) return alert(r.erro);
  carregarConectaAdmin();
}

async function cjaLancar() {
  if (!confirm('Lançar a Conecta Jurídico para todos os advogados?\n\nO menu aparece para todo mundo. Quem a equipe ainda não validou aparece como "Em validação" e só conversa depois de validado. Isto não tem volta pelo painel.')) return;
  const r = await chamarAdmin('conecta-lancar', {});
  if (r.erro) return alert(r.erro);
  carregarConectaAdmin();
}

async function cjaEmailLancamento() {
  const faltam = _cjAdm.lancamento?.faltam || 0;
  if (!confirm(`Enviar o e-mail de lançamento agora para até ${Math.min(40, faltam)} advogados (de ${faltam} que ainda não receberam)?`)) return;
  const r = await chamarAdmin('conecta-email-lancamento', { limite: 40 });
  if (r.erro) return alert(r.erro);
  alert(`${r.enviados} e-mail(s) enviado(s). Faltam ${r.faltam}.${r.falhas?.length ? `\n\nFalharam:\n${r.falhas.join('\n')}` : ''}`);
  carregarConectaAdmin();
}
