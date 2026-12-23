// Conecta Jurídico no servidor (a tela fica em js/conecta.js).
//  - e-mail de lançamento para quem já tem conta: 1 por advogado, enviado pelo painel admin;
//  - avisos por e-mail: conversa nova (na hora, pedido pela tela via api/email-transacional),
//    mensagem não lida há 2h (pelo cron de e-mail, 1 por conversa por dia, só entre 7h e 22h);
//  - ações do painel admin (api/admin.js?acao=conecta...): aprovar, pedir ajuste, suspender, denúncias, lançar.
import { cabecalho, rodape, enviarEmail, lerOab, alertarAdmins, logErro, usuariosComAcesso } from './sync-comum.js';

const SITE = 'https://www.meuprocesso.app.br';
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// falta = '' (cadastro completo) | 'a OAB' | 'o telefone' — a mesma regra de _pendenciasCadastro.
// validado = a equipe já conferiu a OAB (status 'aprovado'): já pode conversar.
export function montarEmailConecta(nome, falta = '', validado = false) {
  const primeiro = String(nome || '').trim().split(/\s+/)[0] || 'colega';
  const assunto = 'Novidade no Meu Processo: Conecta Jurídico, a rede de advogados';
  const botao = (href, texto) => `<div style="text-align:center;padding:4px 24px 26px"><a href="${href}" style="display:inline-block;background:#1a2e6b;color:#fff;text-decoration:none;padding:13px 30px;border-radius:8px;font-size:14px;font-weight:600">${texto}</a></div>`;
  const item = (titulo, texto) => `<tr><td style="padding:6px 10px 6px 0;vertical-align:top;color:#2196f3;font-size:14px">✓</td><td style="padding:6px 0;font-size:14px;color:#374151;line-height:1.5"><b style="color:#111827">${titulo}</b> ${texto}</td></tr>`;

  const chamada = falta === 'a OAB'
    ? `<p style="margin:0 0 12px">Para <b>aparecer para os colegas</b> e conversar com eles, falta completar o seu cadastro: a OAB. Leva menos de 1 minuto.</p>`
    : falta
    ? `<p style="margin:0 0 12px">Seu perfil já aparece para os colegas com o selo "Em validação". Para a equipe validar e você conversar com eles, falta completar o seu cadastro: ${esc(falta)}. Leva menos de 1 minuto.</p>`
    : validado
    ? `<p style="margin:0 0 12px">Seu perfil <b>já está na Conecta e já foi validado</b> pela equipe: você já pode conversar com os colegas. Deixe ele com a sua cara: foto, cidade, áreas e uma frase de apresentação. Leva uns 2 minutos.</p>`
    : `<p style="margin:0 0 12px">Seu perfil <b>já está na Conecta</b>, com o selo "Em validação" até a equipe conferir a sua OAB. Enquanto isso, deixe ele com a sua cara: foto, cidade, áreas e uma frase de apresentação. Leva uns 2 minutos.</p>`;

  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
<div style="max-width:560px;margin:32px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.1)">
  ${cabecalho('Novidade: Conecta Jurídico')}
  <div style="padding:22px 24px 6px;font-size:14px;color:#374151;line-height:1.6">
    <p style="margin:0 0 12px">Olá, ${esc(primeiro)}.</p>
    <p style="margin:0 0 12px">O Meu Processo agora tem a <b>Conecta Jurídico</b>, uma rede de advogados dentro do sistema. Nela você encontra colegas de outras áreas e cidades e conversa com eles ali mesmo, para assumir ou dividir uma causa, fazer uma audiência ou dar um parecer.</p>
  </div>
  <div style="padding:6px 24px 4px;text-align:center">
    <img src="${SITE}/img/screenshots/home/conecta-cartao-recorte.jpg" width="360" alt="Exemplo de perfil na Conecta Jurídico: foto, áreas, OAB e cidade onde atende" style="display:inline-block;width:360px;max-width:100%;height:auto;border-radius:12px">
    <div style="font-size:11px;color:#9ca3af;margin-top:6px">Exemplo de perfil (ilustrativo)</div>
  </div>
  <div style="padding:14px 24px 8px">
    <table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse">
      ${item('Converse direto com o colega,', 'pelo chat do próprio Meu Processo.')}
      ${item('Quem atende a sua região aparece primeiro.', 'Dá para filtrar por área, estado e tipo de parceria.')}
      ${item('A equipe confere cada OAB.', 'Nome e OAB vêm do cadastro, e ninguém aparece com OAB digitada à mão.')}
      ${item('Sem comissão.', 'O acordo de honorários é só entre vocês, e a Conecta não tem custo a mais.')}
    </table>
  </div>
  <div style="padding:8px 24px 4px;font-size:14px;color:#374151;line-height:1.6">${chamada}</div>
  ${falta ? botao(`${SITE}/dashboard?completar=1`, 'Completar meu cadastro →') : botao(`${SITE}/dashboard?abrir=conecta`, 'Completar meu perfil →')}
  ${rodape()}
</div>
</body></html>`;
  return { assunto, html };
}

// ── avisos por e-mail ──
const diaBrasilia = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
const primeiroNome = n => String(n || '').trim().split(/\s+/)[0] || 'colega';

function carta(subtitulo, paragrafos, href, textoBotao) {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
<div style="max-width:560px;margin:32px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.1)">
  ${cabecalho(subtitulo)}
  <div style="padding:22px 24px 6px;font-size:14px;color:#374151;line-height:1.6">${paragrafos}</div>
  <div style="text-align:center;padding:8px 24px 26px"><a href="${href}" style="display:inline-block;background:#1a2e6b;color:#fff;text-decoration:none;padding:13px 30px;border-radius:8px;font-size:14px;font-weight:600">${textoBotao}</a></div>
  ${rodape()}
</div>
</body></html>`;
}
const p = t => `<p style="margin:0 0 12px">${t}</p>`;
const LINK_CONVERSAS = `${SITE}/dashboard?abrir=conecta-conversas`;

// A mensagem vem do colega: sempre escapada.
export function montarEmailAviso(evento, { para, de, mensagem = '', motivo = '' }) {
  const ola = p(`Olá, ${esc(primeiroNome(para))}.`);
  const quem = esc(de || 'Um colega');
  if (evento === 'conversa') {
    return { assunto: `${de || 'Um colega'} quer conversar com você na Conecta Jurídico`,
      html: carta('Conecta Jurídico: conversa nova', ola
        + p(`<b>${quem}</b> te mandou uma mensagem na Conecta Jurídico:`)
        + `<div style="margin:0 0 12px;padding:12px 14px;background:#f5f5f2;border-radius:8px;white-space:pre-wrap">${esc(String(mensagem).slice(0, 600))}</div>`
        + p('Responda por lá. O acordo de honorários é só entre vocês.'),
        LINK_CONVERSAS, 'Responder →') };
  }
  if (evento === 'mensagem') {
    return { assunto: `Mensagem de ${de || 'um colega'} na Conecta Jurídico`,
      html: carta('Conecta Jurídico: mensagem não lida', ola + p(`<b>${quem}</b> te mandou mensagem na Conecta Jurídico e ela ainda não foi lida.`),
        LINK_CONVERSAS, 'Ler a mensagem →') };
  }
  if (evento === 'aprovado') {
    return { assunto: 'Seu perfil na Conecta Jurídico foi validado',
      html: carta('Conecta Jurídico: perfil validado', ola + p('A equipe do Meu Processo conferiu a sua OAB e validou o seu perfil. Você já pode conversar com os colegas.'),
        `${SITE}/dashboard?abrir=conecta-colegas`, 'Encontrar colegas →') };
  }
  if (evento === 'ajuste') {
    return { assunto: 'Ajuste no seu perfil da Conecta Jurídico',
      html: carta('Conecta Jurídico: ajuste no perfil', ola + p(`A equipe do Meu Processo pediu um ajuste no seu perfil antes de validar: <b>${esc(motivo)}</b>`)
        + p('Depois de ajustar, é só salvar de novo que o perfil volta para a equipe.'),
        `${SITE}/dashboard?abrir=conecta`, 'Ajustar meu perfil →') };
  }
  throw new Error(`evento desconhecido: ${evento}`);
}

async function emailDe(admin, userId) {
  const { data } = await admin.auth.admin.getUserById(userId);
  return data?.user?.email || null;
}
async function nomesDe(admin, ids) {
  const { data } = await admin.from('conecta_perfis').select('user_id, nome').in('user_id', ids);
  return Object.fromEntries((data || []).map(x => [x.user_id, x.nome]));
}

// Trava em notif_log antes de enviar: 1 e-mail por chave por dia, mesmo com dois pedidos ao mesmo tempo.
async function enviarComTrava(admin, userId, chave, montar) {
  const dia = diaBrasilia();
  const { error: trava } = await admin.from('notif_log').insert({ user_id: userId, tipo: chave, data: dia });
  if (trava?.code === '23505') return 'ja-enviado';
  if (trava) throw trava;
  try {
    const email = await emailDe(admin, userId);
    if (!email) return 'sem-email';
    const { assunto, html } = await montar();
    await enviarEmail(email, assunto, html);
    return 'enviado';
  } catch (e) {
    await admin.from('notif_log').delete().eq('user_id', userId).eq('tipo', chave).eq('data', dia);
    throw e;
  }
}

// Pedido da tela logo depois de abrir uma conversa. Só quem abriu pede, e só nos 10 minutos seguintes.
export async function avisarConecta(admin, user, { evento, id } = {}) {
  if (evento !== 'conversa' || !/^[0-9a-f-]{36}$/i.test(String(id || ''))) return { erro: 'pedido inválido.' };
  const { data: c } = await admin.from('conecta_propostas').select('*').eq('id', id).maybeSingle();
  const recente = t => t && Date.now() - new Date(t) < 10 * 60 * 1000;
  if (!(c && c.de === user.id && c.status === 'aceita' && recente(c.criado_em))) return { erro: 'conversa não encontrada.' };
  const destino = c.para;
  const [nomes, { data: primeira }] = await Promise.all([
    nomesDe(admin, [c.de, c.para]),
    admin.from('conecta_mensagens').select('texto').eq('proposta_id', c.id).order('id').limit(1).maybeSingle(),
  ]);
  const r = await enviarComTrava(admin, destino, `conecta-conversa:${c.id}`,
    () => montarEmailAviso('conversa', { para: nomes[destino], de: nomes[user.id], mensagem: primeira?.texto || '' }));
  return { ok: true, resultado: r };
}

// Cron de e-mail (só roda entre 7h e 22h de Brasília): mensagem não lida há 2h e fila do admin.
export async function conectaLembretes(admin) {
  const resumo = { mensagens: 0 };
  try {
    const { data: convs, error } = await admin.from('conecta_propostas')
      .select('id, de, para, visto_de, visto_para, ultima_msg_em, criado_em')
      .eq('status', 'aceita')
      .lt('ultima_msg_em', new Date(Date.now() - 2 * 3600 * 1000).toISOString())
      .gt('ultima_msg_em', new Date(Date.now() - 3 * 86400 * 1000).toISOString());
    if (error) return resumo; // migration ainda não rodada
    for (const c of convs || []) {
      // Conversa aberta e sem nada depois: o e-mail de "conversa nova" já avisou essa mensagem
      if (new Date(c.ultima_msg_em) - new Date(c.criado_em) < 10 * 60 * 1000) continue;
      const { data: ultima } = await admin.from('conecta_mensagens').select('autor')
        .eq('proposta_id', c.id).order('id', { ascending: false }).limit(1).maybeSingle();
      if (!ultima) continue;
      const leitor = ultima.autor === c.de ? c.para : c.de;
      const visto = leitor === c.de ? c.visto_de : c.visto_para;
      if (visto && new Date(visto) >= new Date(c.ultima_msg_em)) continue;
      const nomes = await nomesDe(admin, [c.de, c.para]);
      const r = await enviarComTrava(admin, leitor, `conecta-msg:${c.id}`,
        () => montarEmailAviso('mensagem', { para: nomes[leitor], de: nomes[ultima.autor] }));
      if (r === 'enviado') resumo.mensagens++;
    }
    const [{ count: perfis }, { count: denuncias }] = await Promise.all([
      admin.from('conecta_perfis').select('user_id', { count: 'exact', head: true }).eq('status', 'em_analise'),
      admin.from('conecta_denuncias').select('id', { count: 'exact', head: true }).eq('status', 'aberta'),
    ]);
    if (perfis || denuncias) {
      await alertarAdmins(admin, 'conecta-fila', 'Conecta Jurídico: fila esperando a equipe',
        `${perfis || 0} perfil(s) aguardando validação e ${denuncias || 0} denúncia(s) aberta(s). Veja no painel admin, aba Conecta Jurídico.`);
    }
  } catch (e) {
    await logErro(admin, 'cron:conecta', String(e.message || e).slice(0, 300), {});
  }
  return resumo;
}

// ── painel admin ──
// Mesma regra de _pendenciasCadastro (js/auth-guard.js) e de conecta_sincronizar (SQL) — mudar nas três.
const CORTE_TELEFONE = Date.parse('2026-11-23T03:00:00Z');
export function faltaNoCadastro(u) {
  const meta = u?.user_metadata || {};
  if (!String(meta.oab || '').split(',').some(o => lerOab(o))) return 'a OAB';
  if (Date.parse(u.created_at) >= CORTE_TELEFONE && String(meta.telefone || '').replace(/\D/g, '').length < 10) return 'o telefone';
  return '';
}

async function todosUsuarios(admin) {
  const users = [];
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ perPage: 1000, page });
    if (error) throw error;
    users.push(...(data?.users || []));
    if ((data?.users || []).length < 1000) break;
  }
  return users;
}

// Quem recebe o e-mail de lançamento: e-mail confirmado, com acesso ao sistema e que ainda não recebeu.
// validados = quem a equipe já validou (o texto do e-mail muda).
async function publicoLancamento(admin) {
  const [users, { data: perfis }, { data: enviados }] = await Promise.all([
    todosUsuarios(admin),
    admin.from('conecta_perfis').select('user_id').eq('status', 'aprovado'),
    admin.from('notif_log').select('user_id').eq('tipo', 'conecta-lancamento'),
  ]);
  const validados = new Set((perfis || []).map(x => x.user_id));
  const jaRecebeu = new Set((enviados || []).map(x => x.user_id));
  const confirmados = users.filter(u => u.email && u.email_confirmed_at && !u.user_metadata?.emails_desativados);
  const comAcesso = await usuariosComAcesso(admin, confirmados.map(u => u.id));
  const base = confirmados.filter(u => comAcesso.has(u.id));
  return { base, faltam: base.filter(u => !jaRecebeu.has(u.id)), jaRecebeu: jaRecebeu.size, validados };
}

export async function conectaAdmin(req, res, admin, adminUser, acao) {
  const corpo = req.body || {};
  if (acao === 'conecta' && req.method === 'GET') {
    const [config, perfis, denuncias, propostas, mensagens, anuncios, lanc] = await Promise.all([
      admin.from('conecta_config').select('lancado_em').maybeSingle(),
      admin.from('conecta_perfis').select('*').order('enviado_em', { ascending: false, nullsFirst: false }),
      admin.from('conecta_denuncias').select('*').order('criado_em', { ascending: false }).limit(100),
      admin.from('conecta_propostas').select('id', { count: 'exact', head: true }).eq('status', 'aceita'),
      admin.from('conecta_mensagens').select('id', { count: 'exact', head: true }),
      admin.from('conecta_anuncios').select('id', { count: 'exact', head: true }).eq('status', 'aberto')
        .gt('criado_em', new Date(Date.now() - 30 * 864e5).toISOString()),
      publicoLancamento(admin).catch(e => ({ erro: e.message })),
    ]);
    if (config.error || perfis.error) return res.status(500).json({ erro: (config.error || perfis.error).message });
    // Denúncia aberta: junta a conversa (proposta e mensagens) ou o anúncio denunciado para o admin decidir
    const abertas = (denuncias.data || []).filter(d => d.status === 'aberta' && d.proposta_id);
    const idsAnuncio = (denuncias.data || []).filter(d => d.status === 'aberta' && d.anuncio_id).map(d => d.anuncio_id);
    const { data: anunciosDenunciados } = idsAnuncio.length
      ? await admin.from('conecta_anuncios').select('*').in('id', idsAnuncio) : { data: [] };
    const conversas = {};
    await Promise.all(abertas.map(async d => {
      const [{ data: prop }, { data: msgs }] = await Promise.all([
        admin.from('conecta_propostas').select('*').eq('id', d.proposta_id).maybeSingle(),
        admin.from('conecta_mensagens').select('autor, texto, criado_em').eq('proposta_id', d.proposta_id).order('id').limit(200),
      ]);
      conversas[d.proposta_id] = { proposta: prop, mensagens: msgs || [] };
    }));
    return res.json({
      lancado_em: config.data?.lancado_em || null,
      perfis: perfis.data || [],
      denuncias: denuncias.data || [],
      conversas,
      anuncios: Object.fromEntries((anunciosDenunciados || []).map(a => [a.id, a])),
      numeros: { conversas: propostas.count || 0, mensagens: mensagens.count || 0, anuncios: anuncios.count || 0 },
      lancamento: lanc.erro ? { erro: lanc.erro } : { base: lanc.base.length, faltam: lanc.faltam.length, ja_receberam: lanc.jaRecebeu },
    });
  }
  if (req.method !== 'POST') return res.status(405).end();

  if (acao === 'conecta-perfil') {
    const { userId, op } = corpo;
    const motivo = String(corpo.motivo || '').trim().slice(0, 300);
    const mudar = {
      aprovar:   { status: 'aprovado', motivo_ajuste: null, aprovado_em: new Date().toISOString(), aprovado_por: adminUser.user.id },
      ajuste:    { status: 'ajuste', motivo_ajuste: motivo },
      suspender: { status: 'suspenso' },
      reativar:  { motivo_ajuste: null },
    }[op];
    if (!mudar || !userId) return res.status(400).json({ erro: 'pedido inválido.' });
    if (op === 'ajuste' && motivo.length < 5) return res.status(400).json({ erro: 'Escreva o motivo do ajuste.' });
    const [{ data: antes }, { data: cfg }] = await Promise.all([
      admin.from('conecta_perfis').select('status, nome, aprovado_em').eq('user_id', userId).maybeSingle(),
      admin.from('conecta_config').select('lancado_em').maybeSingle(),
    ]);
    if (!antes) return res.status(404).json({ erro: 'perfil não encontrado.' });
    // Reativar: quem já tinha sido validado volta validado; os outros voltam para a fila
    if (op === 'reativar') mudar.status = antes.aprovado_em ? 'aprovado' : 'em_analise';
    const { error } = await admin.from('conecta_perfis').update(mudar).eq('user_id', userId);
    if (error) return res.status(500).json({ erro: error.message });
    // Cadastro incompleto não fica na fila nem validado: o banco acerta a situação pelo cadastro
    if (op === 'reativar') await admin.rpc('conecta_sincronizar', { p_uid: userId });
    // Avisa por e-mail só o que o advogado precisa saber para agir. Antes do lançamento ele nem vê o menu:
    // a validação vai junto no e-mail de lançamento.
    let email = null;
    if (cfg?.lancado_em && ((op === 'aprovar' && antes.status !== 'aprovado') || op === 'ajuste')) {
      email = await enviarComTrava(admin, userId, `conecta-${op === 'aprovar' ? 'aprovado' : 'ajuste'}`,
        () => montarEmailAviso(op === 'aprovar' ? 'aprovado' : 'ajuste', { para: antes.nome, motivo }))
        .catch(e => `falhou: ${e.message}`);
    }
    return res.json({ ok: true, email });
  }

  if (acao === 'conecta-denuncia') {
    const { id, op } = corpo;
    if (!['arquivar', 'suspender', 'remover'].includes(op) || !id) return res.status(400).json({ erro: 'pedido inválido.' });
    const { data: d } = await admin.from('conecta_denuncias').select('denunciado, status, anuncio_id').eq('id', id).maybeSingle();
    if (!d) return res.status(404).json({ erro: 'denúncia não encontrada.' });
    // Tirar só o anúncio do ar, sem suspender o advogado (ex.: anúncio com nome de cliente)
    if (op === 'remover') {
      if (!d.anuncio_id) return res.status(400).json({ erro: 'esta denúncia não é de anúncio.' });
      const { error } = await admin.from('conecta_anuncios').update({ status: 'removido', encerrado_em: new Date().toISOString() }).eq('id', d.anuncio_id);
      if (error) return res.status(500).json({ erro: error.message });
    }
    if (op === 'suspender') {
      const { error } = await admin.from('conecta_perfis').update({ status: 'suspenso' }).eq('user_id', d.denunciado);
      if (error) return res.status(500).json({ erro: error.message });
    }
    const { error } = await admin.from('conecta_denuncias').update({
      status: op === 'suspender' ? 'suspenso' : 'arquivada', resolvido_em: new Date().toISOString(), resolvido_por: adminUser.user.id,
    }).eq('id', id);
    if (error) return res.status(500).json({ erro: error.message });
    return res.json({ ok: true });
  }

  if (acao === 'conecta-lancar') {
    const { data, error } = await admin.from('conecta_config').update({ lancado_em: new Date().toISOString() })
      .eq('id', true).is('lancado_em', null).select('lancado_em');
    if (error) return res.status(500).json({ erro: error.message });
    return res.json({ ok: true, lancado_em: data?.[0]?.lancado_em || null, ja_estava: !data?.length });
  }

  if (acao === 'conecta-email-lancamento') {
    const { data: cfg } = await admin.from('conecta_config').select('lancado_em').maybeSingle();
    if (!cfg?.lancado_em) return res.status(400).json({ erro: 'Lance a Conecta antes de mandar o e-mail: até lá, o advogado não vê o menu.' });
    // Cota grátis da Resend: 100 por dia. Deixa folga para os avisos de processo do dia.
    const { count: hoje } = await admin.from('email_envios').select('id', { count: 'exact', head: true })
      .gte('enviado_em', new Date(Date.now() - 86400000).toISOString());
    const cabe = Math.max(0, Math.min(Number(corpo.limite) || 40, 40, 85 - (hoje || 0)));
    if (!cabe) return res.status(429).json({ erro: `Já saíram ${hoje} e-mails nas últimas 24h. Mande o resto amanhã.` });
    const { faltam, validados } = await publicoLancamento(admin);
    let enviados = 0;
    const falhas = [];
    for (const u of faltam.slice(0, cabe)) {
      const r = await enviarComTrava(admin, u.id, 'conecta-lancamento',
        () => montarEmailConecta(u.user_metadata?.full_name || u.user_metadata?.nome, faltaNoCadastro(u), validados.has(u.id)))
        .catch(e => { falhas.push(`${u.email}: ${e.message}`); return null; });
      if (r === 'enviado') enviados++;
    }
    return res.json({ ok: true, enviados, faltam: faltam.length - enviados, falhas });
  }

  return res.status(400).json({ erro: 'acao inválida.' });
}
