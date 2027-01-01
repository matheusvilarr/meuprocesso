// Funções compartilhadas da sincronização (DataJud + DJEN), usadas por
// api/cron/sincronizar.js, lib/djen-cadernos.js, api/admin.js e
// api/buscar-processo.js. Ficam em lib/ (e não em api/) porque todo arquivo
// em api/ vira uma função serverless, e o plano Hobby da Vercel aceita no
// máximo 12 — além disso, evita import circular entre os crons.

import { createClient } from '@supabase/supabase-js';
import { createHmac, timingSafeEqual } from 'node:crypto';

const SUPA_URL_COMUM = 'https://ctsjhsdblallguftycqs.supabase.co';

// E-mail transacional via Resend. Mesmo serviço/remetente usado pelos
// digests de api/cron/verificar-atualizacoes.js (cópia isolada aqui — ver
// comentário no topo do arquivo sobre por que evitar import entre crons).
// Todo e-mail automático passa por aqui: quem se descadastrou não recebe, e
// quem recebe ganha o link de descadastro no rodapé + o cabeçalho
// List-Unsubscribe (botão "Cancelar inscrição" nativo do Gmail/Outlook).
// replyTo: "responder" vai para outra pessoa (o cliente da página pública do advogado)
export async function enviarEmail(para, assunto, html, { replyTo } = {}) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return;

  const user = await usuarioPorEmail(para);
  if (user?.user_metadata?.emails_desativados) return;

  const headers = {};
  if (user) {
    const link = linkDescadastro(user.id);
    const aviso = `<div style="max-width:560px;margin:0 auto 32px;text-align:center;font-size:11px;color:#9ca3af;line-height:1.6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">Não quer mais receber estes e-mails? <a href="${link}" style="color:#6b7280">Descadastrar</a></div>`;
    html = html.includes('</body>') ? html.replace('</body>', `${aviso}</body>`) : html + aviso;
    headers['List-Unsubscribe'] = `<${link}>`;
    headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
  }

  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({ from: 'notificacoes@meuprocesso.app.br', to: para, subject: assunto, html, headers, ...(replyTo && { reply_to: replyTo }) }),
  });
  if (!r.ok) {
    const msg = await r.text().catch(() => 'erro desconhecido');
    throw new Error(`Resend ${r.status}: ${msg}`);
  }
  await registrarEnvio(para, assunto);
}

// Contador pro limite do plano grátis da Resend (100/dia, 3.000/mês) — ver
// supabase/migration_email_envios.sql. Nunca derruba o envio que já saiu.
export async function registrarEnvio(para, assunto) {
  if (!process.env.SUPABASE_SERVICE_KEY) return;
  try {
    await createClient(SUPA_URL_COMUM, process.env.SUPABASE_SERVICE_KEY)
      .from('email_envios').insert({ para, assunto: String(assunto || '').slice(0, 200) });
  } catch { /* tabela ainda não criada / falha de rede: o e-mail já foi */ }
}

// ── DESCADASTRO ───────────────────────────────────────────────────────────────
// Preferência fica no user_metadata (emails_desativados) — sem tabela nova.
// O link leva um HMAC do user_id: sem ele qualquer um descadastraria qualquer
// conta só trocando o id na URL.

const SITE = 'https://www.meuprocesso.app.br';  // com www: o sem-www faz 308 e o POST do Gmail se perde

export function tokenDescadastro(userId) {
  return createHmac('sha256', process.env.SUPABASE_SERVICE_KEY || '')
    .update(`descadastro:${userId}`).digest('hex').slice(0, 32);
}

export function linkDescadastro(userId) {
  return `${SITE}/descadastrar?u=${encodeURIComponent(userId)}&t=${tokenDescadastro(userId)}`;
}

// Botão do lembrete "falta confirmar seu e-mail": confirma e já entra
// (verificar-atualizacoes?acao=confirmar-cadastro). Propósito e prazo próprios
// no HMAC: o token de descadastro (só o id) vai em TODO e-mail e, se valesse
// aqui, qualquer e-mail antigo viraria login. Sem a chave do servidor, nenhum
// link vale (HMAC de chave vazia seria falsificável).
const VALIDADE_CONFIRMAR_S = 14 * 86400;
function tokenConfirmarCadastro(userId, exp) {
  return createHmac('sha256', process.env.SUPABASE_SERVICE_KEY || '')
    .update(`confirmar-cadastro:${userId}:${exp}`).digest('hex').slice(0, 32);
}
export function linkConfirmarCadastro(userId, agora = Date.now()) {
  const exp = Math.floor(agora / 1000) + VALIDADE_CONFIRMAR_S;
  return `${SITE}/confirmar-cadastro?u=${encodeURIComponent(userId)}&exp=${exp}&t=${tokenConfirmarCadastro(userId, exp)}`;
}
export function validarLinkConfirmarCadastro(userId, exp, t, agora = Date.now()) {
  if (!process.env.SUPABASE_SERVICE_KEY || !userId || !/^\d{9,11}$/.test(String(exp || '')) || !t) return false;
  if (Number(exp) * 1000 < agora) return false;
  const esperado = Buffer.from(tokenConfirmarCadastro(userId, exp));
  const recebido = Buffer.from(String(t));
  return esperado.length === recebido.length && timingSafeEqual(esperado, recebido);
}

// Um listUsers por execução (cache de 5 min) em vez de um getUserById por
// e-mail — cron manda dezenas de e-mails seguidos.
let _usersCache = { em: 0, porEmail: null };
async function usuarioPorEmail(email) {
  const alvo = String(email || '').trim().toLowerCase();
  if (!alvo || !process.env.SUPABASE_SERVICE_KEY) return null;
  if (!_usersCache.porEmail || Date.now() - _usersCache.em > 5 * 60 * 1000) {
    try {
      const admin = createClient(SUPA_URL_COMUM, process.env.SUPABASE_SERVICE_KEY);
      const porEmail = new Map();
      for (let page = 1; ; page++) {
        const { data, error } = await admin.auth.admin.listUsers({ perPage: 1000, page });
        if (error) throw error;
        const users = data?.users || [];
        for (const u of users) if (u.email) porEmail.set(u.email.toLowerCase(), u);
        if (users.length < 1000) break;
      }
      _usersCache = { em: Date.now(), porEmail };
    } catch {
      return null;   // falha de leitura não pode travar e-mail de prazo
    }
  }
  return _usersCache.porEmail.get(alvo) || null;
}

export async function definirDescadastro(admin, userId, desativar) {
  const { data, error } = await admin.auth.admin.getUserById(userId);
  if (error || !data?.user) throw new Error('Usuário não encontrado.');
  const { error: e2 } = await admin.auth.admin.updateUserById(userId, {
    user_metadata: { ...data.user.user_metadata, emails_desativados: !!desativar },
  });
  if (e2) throw e2;
  _usersCache.em = 0;
}

// Cabeçalho/rodapé padrão dos e-mails transacionais — mesmo visual usado nos
// digests de api/cron/verificar-atualizacoes.js (cópia isolada aqui também).
export function cabecalho(subtitulo) {
  return `<div style="background:#1a2e6b;padding:24px 28px"><div style="font-size:18px;font-weight:700;color:#fff">Meu Processo</div><div style="font-size:12px;color:rgba(255,255,255,.6);margin-top:2px">${subtitulo}</div></div>`;
}

export function rodape() {
  return `<div style="padding:16px 28px;background:#f9fafb;border-top:1px solid #e5e7eb"><div style="font-size:11px;color:#9ca3af;text-align:center">Notificações automáticas do Meu Processo · <a href="https://meuprocesso.app.br/dashboard" style="color:#9ca3af">dashboard</a></div></div>`;
}

export function btnDashboard(cor) {
  return `<div style="text-align:center;margin-top:20px;padding:0 28px 24px"><a href="https://meuprocesso.app.br/dashboard" style="display:inline-block;background:${cor};color:#fff;text-decoration:none;padding:12px 28px;border-radius:8px;font-size:14px;font-weight:600">Abrir dashboard →</a></div>`;
}

// ── ACESSO / ASSINATURA ───────────────────────────────────────────────────────
// Mesma regra do auth-guard.js: admin sempre tem acesso; os demais só com
// assinatura 'ativo' e não expirada. Sem linha em assinaturas = sem acesso
// (o auth-guard manda pra /aguardando). Os scans continuam rodando pra conta
// sem acesso — só o e-mail com os detalhes é que não sai.
export async function usuariosComAcesso(admin, userIds) {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (!ids.length) return new Set();
  const [{ data: assin, error: e1 }, { data: admins, error: e2 }] = await Promise.all([
    admin.from('assinaturas').select('escritorio_id, status, data_expiracao').in('escritorio_id', ids),
    admin.from('admins').select('user_id').in('user_id', ids),
  ]);
  // Na dúvida (falha de leitura), não bloqueia ninguém — melhor um e-mail a
  // mais do que um cliente pagante sem aviso de prazo.
  if (e1 || e2) return new Set(ids);
  const agora = Date.now();
  const ok = new Set((admins || []).map(a => a.user_id));
  for (const a of assin || []) {
    if (a.status === 'ativo' && new Date(a.data_expiracao).getTime() > agora) ok.add(a.escritorio_id);
  }
  return ok;
}

// Conta sem acesso recebe isto no lugar do e-mail com os detalhes: diz QUE
// tem novidade, nunca QUAL (número, parte, tribunal ficam de fora).
// No máximo 1 a cada 7 dias por conta, pra não virar spam diário.
// `tipos`: { processosNovos: bool, movimentacoes: bool }
export async function enviarAvisoReativacao(admin, userId, tipos = {}) {
  const seteDiasAtras = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
  const { data: recente } = await admin.from('notif_log')
    .select('user_id').eq('user_id', userId).eq('tipo', 'reativacao')
    .gte('data', seteDiasAtras).limit(1);
  if (recente?.length) return false;

  const { data: ud } = await admin.auth.admin.getUserById(userId);
  const email = ud?.user?.email;
  if (!email) return false;

  const primeiroNome = (ud.user.user_metadata?.full_name || ud.user.user_metadata?.nome || '').trim().split(' ')[0];
  const tratamento = inferirTratamento(primeiroNome);
  const nome = primeiroNome ? (tratamento ? `${tratamento} ${primeiroNome}` : primeiroNome) : 'Olá';

  const novidades = [];
  if (tipos.processosNovos) novidades.push('📂 <b>Processo novo</b> encontrado na sua OAB');
  if (tipos.movimentacoes)  novidades.push('⚖️ <b>Movimentação nova</b> em processo que você acompanha');
  if (!novidades.length)    novidades.push('🔔 <b>Novidades</b> nos seus processos');

  const assunto = tipos.processosNovos
    ? `${primeiroNome || 'Doutor(a)'}, apareceu um processo novo na sua OAB 👀`
    : `${primeiroNome || 'Doutor(a)'}, seus processos se movimentaram — não fique de fora`;

  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
<div style="max-width:560px;margin:32px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.1)">
  ${cabecalho('Você tem novidades esperando')}
  <div style="padding:24px 28px 8px">
    <div style="font-size:20px;font-weight:700;color:#1a2b4a;line-height:1.3">
      ${escHtmlServidor(nome)}, enquanto sua conta esteve pausada, a gente continuou de olho. 👁️
    </div>
    <div style="margin:18px 0;padding:14px 16px;background:#eff6ff;border-left:4px solid #2563eb;border-radius:6px;font-size:14px;color:#1e3a8a;line-height:1.9">
      ${novidades.join('<br>')}
    </div>
    <div style="font-size:14px;color:#374151;line-height:1.6">
      Um prazo perdido custa muito mais que a assinatura. Os detalhes já estão
      guardados no seu painel — <b>reative agora mesmo e não perca nenhuma atualização</b>.
    </div>
  </div>
  <div style="text-align:center;padding:20px 28px 8px">
    <a href="https://www.meuprocesso.app.br/precos" style="display:inline-block;background:linear-gradient(135deg,#053958 0%,#0d5a96 55%,#2196f3 100%);color:#fff;text-decoration:none;padding:15px 36px;border-radius:9px;font-size:16px;font-weight:700">Reativar minha conta agora →</a>
  </div>
  <div style="text-align:center;font-size:12px;color:#6b7280;padding:4px 28px 24px">
    Volta na hora, com tudo que ficou guardado. Sem cobrança automática.
  </div>
  ${rodape()}
</div>
</body></html>`;

  await enviarEmail(email, assunto, html);
  const hoje = new Date().toISOString().slice(0, 10);
  await admin.from('notif_log').upsert({ user_id: userId, tipo: 'reativacao', data: hoje }, { onConflict: 'user_id,tipo,data' });
  return true;
}

// Nomes comuns no Brasil que fogem da regra geral do português ("-a" no
// final = feminino, resto = masculino) — femininos que não terminam em "a",
// e masculinos (quase sempre bíblicos/hebraicos) que terminam em "a". Fora
// dessas listas e fora do padrão "-a", a regra geral já acerta a grande
// maioria dos nomes brasileiros.
const NOMES_FEMININOS_EXCECAO = new Set([
  'beatriz', 'isabel', 'raquel', 'ruth', 'rute', 'noemi', 'carmen', 'ingrid',
  'iris', 'íris', 'maite', 'maitê', 'esther', 'ester', 'jurema', 'miriam',
  'tais', 'taís', 'grace', 'elisabeth', 'elizabeth', 'jacqueline', 'jaqueline',
  'madalena', 'mirian', 'nair', 'marize', 'elisangela', 'marisol',
]);
const NOMES_MASCULINOS_EXCECAO = new Set([
  'luca', 'joshua', 'noa', 'elisha', 'jonas', 'lucas', 'matias', 'matías',
  'tobias', 'isaias', 'isaías', 'elias', 'josue', 'josué', 'jeremias',
  'ezequias', 'amos', 'amós', 'caetano', 'bernardo', 'rodrigo',
]);

// "Dr."/"Dra." pro primeiro nome — só arrisca quando a regra é forte o
// bastante (padrão do português + exceções conhecidas). Nome ambíguo ou fora
// do padrão (ex: estrangeiro) retorna null — e quem chama usa só o nome, sem
// tratamento, em vez de arriscar errar o gênero de alguém num e-mail real.
export function inferirTratamento(primeiroNome) {
  const norm = String(primeiroNome || '').trim().split(/\s+/)[0]
    ?.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  // Nome muito curto/estranho (ex: só iniciais) não é nome de verdade pra
  // arriscar — null aqui, quem chama usa só o nome, sem tratamento.
  if (!norm || norm.length < 3 || !/^[a-z]+$/.test(norm)) return null;
  if (NOMES_FEMININOS_EXCECAO.has(norm)) return 'Dra.';
  if (NOMES_MASCULINOS_EXCECAO.has(norm)) return 'Dr.';
  // Termina em "a": feminino (regra forte em português). Qualquer outra
  // terminação: masculino na esmagadora maioria dos nomes brasileiros — as
  // exceções femininas comuns já estão cobertas na lista acima.
  return norm.endsWith('a') ? 'Dra.' : 'Dr.';
}

export function parsarData(s) {
  if (!s) return null;
  const str = String(s);
  if (/^\d{14}$/.test(str)) return `${str.slice(0,4)}-${str.slice(4,6)}-${str.slice(6,8)}T${str.slice(8,10)}:${str.slice(10,12)}:${str.slice(12,14)}`;
  if (/^\d{8}$/.test(str))  return `${str.slice(0,4)}-${str.slice(4,6)}-${str.slice(6,8)}`;
  return s;
}

// Antes: UTF-8 estrito e, ao primeiro byte inválido, o texto INTEIRO era lido
// como windows-1252 — um byte ruim no meio da resposta transformava todos os
// acentos em lixo ("PRESIDÊNCIA" virava "PRESIDÃŠNCIA"). Agora o UTF-8
// tolerante estraga só o byte ruim, e o windows-1252 só entra quando a
// resposta realmente não é UTF-8.
export function decodificarBuffer(buffer) {
  const utf8  = new TextDecoder('utf-8').decode(buffer);          // tolerante
  const ruins = (utf8.match(/�/g) || []).length;
  if (!ruins) return utf8;

  const win = new TextDecoder('windows-1252').decode(buffer);
  // "Ã"/"Â" em excesso é assinatura de UTF-8 lido como win1252 — nesse caso o
  // texto é UTF-8 mesmo, só com alguns bytes corrompidos na origem.
  const mojibake = (win.match(/[ÃÂ]/g) || []).length;
  return mojibake > ruins ? utf8 : win;
}

// Texto que já chegou (ou foi salvo) como UTF-8 lido em windows-1252.
// Só mexe quando a conversão de volta dá um UTF-8 válido, então nome legítimo
// como "SÃO PAULO" ou "JOÃO" passa intacto.
const WIN1252_ALTOS = {
  '€':0x80,'‚':0x82,'ƒ':0x83,'„':0x84,'…':0x85,'†':0x86,'‡':0x87,'ˆ':0x88,'‰':0x89,
  'Š':0x8A,'‹':0x8B,'Œ':0x8C,'Ž':0x8E,'‘':0x91,'’':0x92,'“':0x93,'”':0x94,'•':0x95,
  '–':0x96,'—':0x97,'˜':0x98,'™':0x99,'š':0x9A,'›':0x9B,'œ':0x9C,'ž':0x9E,'Ÿ':0x9F,
};

export function corrigirMojibake(texto) {
  const s = String(texto ?? '');
  if (!/[ÃÂ]./.test(s)) return s;
  const bytes = [];
  for (const c of s) {
    const cp = WIN1252_ALTOS[c] ?? c.codePointAt(0);
    if (cp > 0xFF) return s;  // caractere que não cabe em 1 byte → não é mojibake
    bytes.push(cp);
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes)); }
  catch { return s; }
}

// Teto de linhas iguais por execução. Um bloqueio do DJEN chegou a gravar 522
// linhas idênticas num dia — isso não ajuda a diagnosticar nada e só ocupa
// espaço do plano grátis (500 MB no Supabase). A janela se reabre sozinha
// depois de 5 min, porque a função pode ficar "quente" entre execuções.
const MAX_ERROS_IGUAIS = 20;
const _contagemErros   = new Map();
let   _janelaErros     = 0;

export async function logErro(admin, origem, mensagem, detalhes, userId) {
  try {
    if (Date.now() - _janelaErros > 5 * 60 * 1000) { _contagemErros.clear(); _janelaErros = Date.now(); }
    const chave = `${origem}|${String(mensagem || '').replace(/\d+/g, '#').slice(0, 80)}`;
    const n = (_contagemErros.get(chave) || 0) + 1;
    _contagemErros.set(chave, n);
    if (n > MAX_ERROS_IGUAIS) return;          // já registrou o bastante desse tipo
    const msg = n === MAX_ERROS_IGUAIS
      ? `${mensagem} — [e outras ocorrências iguais nesta execução, não registradas]`
      : mensagem;
    await admin.from('error_log').insert({ origem, mensagem: msg, detalhes: detalhes || null, user_id: userId || null });
  } catch (_) {}
}

// ── ALERTA AOS ADMINISTRADORES ───────────────────────────────────────────────
// "Os administradores precisam ter conhecimento de todos os problemas,
// imediatamente" (21/11/2026): na pane de nov/2026 a falha ficou quase uma
// semana sem ninguém saber, porque o painel só mostra quando alguém abre.
// E-mail a cada admin na PRIMEIRA vez que o problema aparece no dia — o cron
// roda várias vezes por dia e o plano grátis da Resend é 100 e-mails/dia.
// A trava é a chave primária de notif_log (user_id + tipo + data): inserir
// antes de enviar garante 1 por dia mesmo com duas execuções ao mesmo tempo.
const escHtmlServidor = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export async function alertarAdmins(admin, chave, titulo, detalhe) {
  try {
    // Sem chave da Resend (ex: worker local sem ela) não envia — e não marca
    // como avisado, pra a próxima execução que tiver a chave avisar.
    if (!process.env.RESEND_API_KEY) return;
    const { data: admins, error } = await admin.from('admins').select('user_id');
    if (error || !admins?.length) return;

    const dia  = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
    const tipo = `alerta:${chave}`;
    const quando = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const html = `<!DOCTYPE html><html lang="pt-BR"><body style="margin:0;padding:24px;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.1)">
${cabecalho('Alerta para administradores')}
<div style="padding:24px 28px">
  <div style="font-size:17px;font-weight:700;color:#991b1b;margin-bottom:10px">⚠️ ${escHtmlServidor(titulo)}</div>
  <div style="font-size:14px;color:#374151;line-height:1.65">${escHtmlServidor(detalhe)}</div>
  <div style="font-size:12px;color:#6b7280;margin-top:16px;line-height:1.6">Detectado em ${quando}. Este alerta é enviado uma vez por dia para cada tipo de problema — o histórico completo fica no painel (Saúde do sistema e Execuções).</div>
</div>
<div style="text-align:center;padding:0 28px 24px"><a href="https://www.meuprocesso.app.br/admin" style="display:inline-block;background:#991b1b;color:#fff;text-decoration:none;padding:12px 28px;border-radius:8px;font-size:14px;font-weight:600">Abrir painel admin →</a></div>
${rodape()}
</div></body></html>`;

    await Promise.all(admins.map(async ({ user_id }) => {
      const { error: travaErr } = await admin.from('notif_log').insert({ user_id, tipo, data: dia });
      if (travaErr?.code === '23505') return;   // esse admin já foi avisado disso hoje
      const { data: u } = await admin.auth.admin.getUserById(user_id);
      if (!u?.user?.email) return;
      try {
        await enviarEmail(u.user.email, `[Meu Processo] ⚠️ ${titulo}`, html);
      } catch (e) {
        // Não saiu: libera a trava, pra próxima execução tentar de novo.
        if (!travaErr) await admin.from('notif_log').delete().eq('user_id', user_id).eq('tipo', tipo).eq('data', dia);
        await logErro(admin, 'alerta-admin', `${titulo}: ${String(e.message || e).slice(0, 200)}`, {}, user_id);
      }
    }));
  } catch (_) { /* alerta nunca derruba o cron */ }
}

// Retenção: o painel só olha 14 dias. Guardar mais que 30 não ajuda em nada
// e vai comendo o espaço do banco, que no plano grátis é limitado.
export async function limparLogsAntigos(admin) {
  const limite = new Date(Date.now() - 30 * 86400000).toISOString();
  const dia    = limite.slice(0, 10);
  const apagar = (tabela, coluna, valor) =>
    admin.from(tabela).delete().lt(coluna, valor).then(() => {}, () => {});
  await Promise.all([
    apagar('error_log', 'created_at', limite),
    apagar('notif_log', 'data', dia),
    apagar('djen_cadernos_fila', 'data', dia),   // a fila só usa os últimos 7 dias
    apagar('cron_execucoes', 'iniciado_em', limite),
    apagar('email_envios', 'enviado_em', new Date(Date.now() - 35 * 86400000).toISOString()),
    apagar('conecta_contatos', 'criado_em', limite),   // a privacidade promete até 30 dias
    apagar('limite_tentativas', 'criado_em', new Date(Date.now() - 86400000).toISOString()),   // a janela maior é de 1h
  ]);
}

// ── REGISTRO DAS EXECUÇÕES AUTOMÁTICAS ────────────────────────────────────────
// Uma linha por execução: gravada no começo e completada no fim. Execução que
// fica com terminou_em vazio é a que morreu no meio (estourou o tempo da
// Vercel) — sem isso não há como saber que ela nem chegou ao fim.
// Nunca derruba o cron: se o registro falhar, a sincronização segue.

export async function abrirExecucao(admin, cron) {
  try {
    const { data } = await admin.from('cron_execucoes').insert({
      cron,
      regiao: process.env.VERCEL_REGION || null,
      deploy: (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7) || null,
    }).select('id').single();
    return data?.id ?? null;
  } catch { return null; }
}

export async function fecharExecucao(admin, id, dados = {}) {
  if (!id) return;
  const { inicioMs, fila = null, processados = null, resultados = null, erro = null } = dados;
  try {
    await admin.from('cron_execucoes').update({
      terminou_em: new Date().toISOString(),
      duracao_ms: inicioMs ? Date.now() - inicioMs : null,
      fila, processados, resultados,
      erro: erro ? String(erro).slice(0, 500) : null,
    }).eq('id', id);
  } catch { /* registro é diagnóstico, não pode quebrar o cron */ }
}

// ── PADRÃO DE CADASTRO ────────────────────────────────────────────────────────
// Todo lugar que grava um processo passa por aqui. Antes cada caminho de
// importação salvava num formato: a busca por número gravava com pontuação, o
// scan por OAB gravava os 20 dígitos corridos. Isso criava dois problemas:
// o número sem pontuação ficava fora da fila de sincronização, e o mesmo
// processo podia ser cadastrado duas vezes (o índice único compara texto).

// Número de registro do STJ em qualquer grafia que o advogado cola —
// "AREsp 3080419", "REsp nº 2280984 / AL", "AgInt no AREsp 3.080.419/AL",
// "AREsp 2722519 - AL" — vira a forma canônica "AREsp 3080419". Null se não
// for número do STJ. Mesma regra em js/dashboard.js e scripts/fila_stj/worker.py.
export function normalizarNumeroSTJ(texto) {
  const s = String(texto ?? '');
  if (s.replace(/\D/g, '').length === 20) return null;   // já é CNJ
  const m = s.match(/\b(a?resp)\b\.?\s*(?:n[º°o]?\.?\s*)?(\d[\d.]*)/i);
  if (!m) return null;
  const num = m[2].replace(/\D/g, '');
  if (num.length < 5 || num.length > 8) return null;
  return `${m[1].toLowerCase() === 'aresp' ? 'AREsp' : 'REsp'} ${num}`;
}

// STJ ou STF: { tribunal, termo }. Classes do STF só as que não existem no STJ
// (HC/MS/RMS existem nos dois — ambíguo, fica de fora). Mesma regra em
// js/dashboard.js e scripts/fila_stj/worker.py.
export const CLASSES_STF = ['ARE', 'RE', 'AI', 'Rcl', 'ADI', 'ADPF', 'ADC', 'ADO', 'MI'];
export function normalizarNumeroSuperior(texto) {
  const stj = normalizarNumeroSTJ(texto);
  if (stj) return { tribunal: 'stj', termo: stj };
  const s = String(texto ?? '');
  if (s.replace(/\D/g, '').length === 20) return null;
  const m = s.match(/\b(ARE|RE|AI|Rcl|ADI|ADPF|ADC|ADO|MI)\b\.?\s*(?:n[º°o]?\.?\s*)?(\d[\d.]*)/i);
  if (!m) return null;
  const num = m[2].replace(/\D/g, '');
  if (num.length < 3 || num.length > 8) return null;
  const classe = CLASSES_STF.find(c => c.toLowerCase() === m[1].toLowerCase());
  return { tribunal: 'stf', termo: `${classe} ${num}` };
}

// Chave PÚBLICA da API do DataJud — a mesma para todos, publicada na wiki do CNJ
// (datajud-wiki.cnj.jus.br/api-publica/acesso). O CNJ troca sem aviso: em 12/2026 a
// anterior foi invalidada e tudo passou a responder 401 ("api key ... has been invalidated").
// DATAJUD_API_KEY (Vercel / .env dos workers) vale mais que esta. Lida na hora da chamada,
// não no import: os workers carregam o .env depois de importar.
export const DATAJUD_CHAVE_PUBLICA = 'TXpyMllLSUJIOW84aDU4bldtY2M6ZnQxaTN0WkxRcENaanQzWU9aRGw2dw==';
export function chaveDatajud() {
  return process.env.DATAJUD_API_KEY || DATAJUD_CHAVE_PUBLICA;
}

// Formato canônico do CNJ: NNNNNNN-DD.AAAA.J.TR.OOOO
export function normalizarNumeroCNJ(numero) {
  const s = String(numero ?? '').trim();
  const d = s.replace(/\D/g, '');
  if (d.length !== 20) return s;   // não é número CNJ — devolve como veio
  return `${d.slice(0,7)}-${d.slice(7,9)}.${d.slice(9,13)}.${d.slice(13,14)}.${d.slice(14,16)}.${d.slice(16)}`;
}

// Título do processo em caixa padronizada. O DataJud devolve "Procedimento
// Comum Cível" e o DJEN devolve "PROCEDIMENTO COMUM CíVEL" — na lista os dois
// apareciam lado a lado. Preposições ficam em minúsculo, como em português.
const PREPOSICOES = new Set([
  'de','da','do','das','dos','e','ou','a','o','as','os','em','por','para','com','sem',
  'ao','aos','à','às','no','na','nos','nas','num','numa','contra','sob','sobre','entre',
  'perante','até','após','desde','durante','mediante','conforme','segundo','pelo','pela',
]);

export function tituloProcesso(...partes) {
  const texto = partes.filter(Boolean).join(' · ').replace(/\s+/g, ' ').trim();
  if (!texto) return '';
  return corrigirMojibake(texto).toLowerCase().replace(/[^\s·]+/g, (p, pos) =>
    (pos === 0 || !PREPOSICOES.has(p)) ? p.charAt(0).toUpperCase() + p.slice(1) : p);
}

// Área do direito é PALPITE: DataJud e DJEN não informam. O advogado corrige em
// "Editar dados" e nenhuma sincronização regrava. Sinais, do mais confiável pro
// menos: ramo da Justiça (dígito J do número CNJ), classe, órgão julgador — só
// quando especializado ("Vara Cível e Criminal", "Juizado Especial Cível e
// Criminal" e "Vara da Fazenda Pública" não dizem a área) — e assuntos.
// Palavra inteira e sem acento: "Penalidades" e "Cláusula Penal" não são crime,
// "Reclamação" do STF/STJ não é trabalhista. Classe cível nunca vira Criminal.
// Mesma regra em js/dashboard.js (_detectarArea) — mudar nas duas (o frontend é
// script solto, sem import, e não dá pra compartilhar o módulo).
export function detectarArea({ tribunal, classe, orgao, assuntos, numero } = {}) {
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

// Áreas que o sistema já gravou sozinho antes de 23/11/2026: 'Cível' fixo da
// importação, a regra antiga só com a classe (até 20/11) e a de 20/11 que
// juntava classe, órgão e assuntos num texto só (vara "Cível e Criminal" virava
// Criminal). Se a área atual é uma delas, quem escolheu foi o sistema.
function palpitesAntigosDeArea({ tribunal, classe, orgao, assuntos }) {
  const regraAntiga = (t, c) => {
    if (t.startsWith('TRT') || c.includes('TRABALH') || c.includes('RECLAMAÇÃO')) return 'Trabalhista';
    if (c.includes('FAMÍL') || c.includes('DIVÓRC') || c.includes('ALIMENT') || c.includes('GUARDA') || c.includes('ADOÇÃO')) return 'Família';
    if (c.includes('TRIBUT') || c.includes('FISCAL') || c.includes('EXECUÇÃO FISCAL') || c.includes('FAZENDA PÚBLICA')) return 'Tributário';
    if (c.includes('PREVIDÊN') || c.includes('BENEFÍCIO') || c.includes('INSS') || c.includes('APOSENTAD')) return 'Previdenciário';
    if (c.includes('CRIMIN') || c.includes('PENAL') || c.includes('CRIME') || c.includes('INQUÉRIT') || c.includes('JÚRI')) return 'Criminal';
    return 'Cível';
  };
  const t = String(tribunal || '').toUpperCase();
  const listaAssuntos = [assuntos].flat(Infinity).map(x => (typeof x === 'string' ? x : x?.nome)).filter(Boolean).join(' ');
  const junta = (...p) => p.filter(Boolean).join(' ').toUpperCase();
  return new Set(['Cível', regraAntiga(t, junta(classe)), regraAntiga(t, junta(classe, orgao)),
                  regraAntiga(t, junta(classe, orgao, listaAssuntos))]);
}

// Área que a sincronização pode gravar no lugar da atual, ou null. Só corrige o
// que foi o sistema que escolheu: o advogado nunca usou "Editar dados" nem
// cadastrou o processo à mão (marcas no `historico`) E a área atual é um palpite
// que o sistema já gravou. Qualquer outra área é escolha do advogado e não muda.
// Decisão do Matheus em 23/11/2026 — sem correção em massa no banco.
export function areaParaCorrigir(proc, dados) {
  if (!proc || proc.area === undefined) return null;   // leitura sem a coluna: não arrisca
  const hist = Array.isArray(proc.historico) ? proc.historico : [];
  if (hist.some(h => h?.tipo === 'dados_editados' || h?.tipo === 'criado_manual')) return null;
  const atual = proc.area || 'Cível';
  if (!palpitesAntigosDeArea(dados).has(atual)) return null;
  const nova = detectarArea(dados);
  return nova !== atual ? nova : null;
}

// ── MOVIMENTOS ────────────────────────────────────────────────────────────────

// Chave estável de um movimento pra comparar listas antigas e novas, mesmo
// que a data tenha sido gravada em formatos diferentes (ISO com/sem ms,
// "yyyyMMddHHmmss"...) por versões diferentes do código.
// Só texto (sem new Date): o navegador roda em horário de Brasília e o
// servidor em UTC, e a chave precisa dar igual nos dois.
export function chaveMov(m) {
  const dia = String(parsarData(m?.data) || '')
    .replace(/\.\d+/, '').replace(/(Z|[+-]\d{2}:?\d{2})$/, '').slice(0, 16);
  return `${dia}|${(m?.nome || '').trim()}`;
}

// Movimentos vindos do DataJud, de todos os graus do processo (G1, G2, JE...
// são documentos separados no índice com o mesmo número), sem duplicatas,
// do mais recente pro mais antigo.
export function movimentosDosHits(hits) {
  const vistos = new Map();
  for (const h of hits || []) {
    for (const m of h._source?.movimentos || []) {
      const mov = { nome: corrigirMojibake(m.nome), data: parsarData(m.dataHora) };
      const k = chaveMov(mov);
      if (!vistos.has(k)) vistos.set(k, mov);
    }
  }
  const ts = m => { const t = new Date(m.data).getTime(); return isNaN(t) ? 0 : t; };
  return [...vistos.values()].sort((a, b) => ts(b) - ts(a)).slice(0, 100);
}

// ── IMPORTANTE × ROTINA ───────────────────────────────────────────────────────
// Andamento de rotina do cartório (petição juntada, remessa, conclusão...) não
// pede nada do advogado: entra no histórico, mas não acende "Novo" nem manda
// e-mail. Em 05/11/2026 a conta do Lucas (439 processos) tinha 228 marcados
// como "Novo" e 1.296 andamentos novos acumulados, a maioria destes tipos — o
// que importava (intimação, decisão) se perdia no meio.
// Lista FECHADA de propósito: nome que não está aqui conta como importante,
// pra nunca esconder o que não temos certeza de que é rotina. A mesma lista
// existe em js/dashboard.js (_movRotina) — mudar nos dois.
const ROTINA_RE = [
  /^peticao\b/, /^protocolo de peticao/, /^juntada de (peticao|documento)/, /^documento$/,
  /^remessa\b/, /^remetidos? os autos/, /^recebimento\b/, /^recebidos? os autos/,
  /^conclusao\b/, /^conclusos?\b/, /^expedicao de documento/, /^expedida\/certificada/,
  /^processo devolvido/, /^distribui(do|da|cao)\b/,
];
// "Publicação" / "Disponibilização no Diário" do DataJud repetem a intimação que
// o DJEN já trouxe (com o texto) — só é rotina quando ela está ali do lado.
const PUBLICACAO_RE = /^(publicacao|disponibilizacao no diario)/;
const semAcento = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const diaMs = m => Date.parse(String(m?.data || '').slice(0, 10));

// "Publicado Decisão em ..." / "Disponibilizado no DJ Eletrônico" do PJe repetem a
// publicação que o DJEN já avisa — rotina SEMPRE (decisão de 25/11/2026: sem aviso em dobro).
const PUBLICACAO_PJE_RE = /^(publicad[oa]\b.*\bem \d|disponibilizad[oa] no dj|expedicao de publicacao)/;
// Rotina de cartório com os nomes do e-SAJ (TJSP; TJAL: "Ato Publicado" e "Disponibilização no Diário", 14/12/2026), medida na simulação de 07/12/2026:
// publicação (o DJEN já avisa), termo/certidão automáticos, prazo por feriado, petição
// da parte juntada (no DataJud é "Juntada de Petição", também rotina). Decisão, laudo,
// mandado, ofício e ato ordinatório com intimação pelo portal continuam avisando.
const ROTINA_ESAJ_RE = /^(ato publicado\b|disponibilizacao no diario da justica eletronico|certidao de publicacao expedida|remetido ao dje\b|documento juntado|expedido termo( — termo de juntada\b.*)?$|expedido certidao$|certidao de remessa da intimacao|certidao de cartorio expedida|suspensao do prazo|prazo\b|mensagem eletronica.*juntada|certidao de nao (consulta|leitura)|(pedido de|contrarrazoes|emenda|embargos de declaracao|manifestacao|impugnacao|replica)[^—]*juntad[oa]s?\b)/;

// Rotina com os nomes das fases do STJ (lib/fonte-stj.js), medida na simulação de 14/12/2026:
// intimação eletrônica de ente público (AGU, MPF, Defensoria — "X intimado eletronicamente",
// "Disponibilizada intimação eletrônica ao(à) X"), envio à publicação (o DJEN já avisa) e
// petição protocolada. Certidão, ofício, decisão, pauta e suspensão continuam avisando.
const ROTINA_STJ_RE = /^(disponibilizada intimacao eletronica\b|protocolizada peticao\b|tipo de peticao alterado|ato ordinatorio praticado - (documento|acordao) encaminhad[oa] a publicacao)|\bintimad[oa] eletronicamente da\(o\)/;

export function movRotina(m, contexto = []) {
  if (!m || ehMovDJEN(m)) return false;
  const n = semAcento(m.nome);
  if (ehMovPJe(m) && (PUBLICACAO_PJE_RE.test(n) || ROTINA_ESAJ_RE.test(n) || ROTINA_STJ_RE.test(n))) return true;
  if (ROTINA_RE.some(r => r.test(n))) return true;
  if (PUBLICACAO_RE.test(n)) {
    const d = diaMs(m);
    return contexto.some(o => ehMovDJEN(o) && Math.abs(diaMs(o) - d) <= 3 * 86400000);
  }
  return false;
}

// Pro e-mail: importantes primeiro (o e-mail mostra só os 3 primeiros).
export function novidadesParaEmail(novos, n = 3) {
  const lista = novos || [];
  const imp = lista.filter(m => !movRotina(m, lista));
  return [...imp, ...lista.filter(m => movRotina(m, lista))].slice(0, n);
}

// Monta o update de um processo com o que veio do DataJud. `proc` precisa estar
// FRESCO (lido do banco agora) — ver gravarComNovidades. Novo = não estava na
// lista salva, até 30 dias de atraso (tribunais mandam ao DataJud com dias ou
// semanas de atraso). Cada andamento novo leva _detectadoEm (o dia em que
// chegou aqui), que fica guardado também no histórico: o painel mostra "chegou
// hoje" num andamento de duas semanas atrás.
// `hoje` no fuso de Brasília: em UTC, depois das 21h já seria o dia seguinte.
export function montarNovidadesDatajud(proc, todosMovs, hoje = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10)) {
  const salvos      = proc.movimentos_recentes || [];
  // Andamentos do DJEN e do PJe não vêm do DataJud: ficam de fora da troca.
  const anteriores  = salvos.filter(m => !ehMovDJEN(m) && !ehMovPJe(m));
  const pjeSalvos   = salvos.filter(ehMovPJe);
  const minutosPje  = new Set(pjeSalvos.flatMap(minutosEquivalentes));
  // DataJud sobrecarregado às vezes devolve o processo sem "movimentos". A
  // lista abaixo é substituída pelo que veio — vazio apagava todo o histórico
  // do DataJud já salvo (ficavam só as publicações do DJEN). Mantém o salvo.
  todosMovs = tirarDiasDoEsaj(proc.numero, salvos, todosMovs);
  if (!todosMovs.length && anteriores.length) todosMovs = anteriores;
  todosMovs = manterMaisNovosQueResposta(anteriores, todosMovs);
  const chegada     = new Map(anteriores.filter(m => m._detectadoEm).map(m => [chaveMov(m), m._detectadoEm]));
  const conhecidas  = new Set(anteriores.map(chaveMov));
  const importadoEm = (proc.created_at || '').slice(0, 10);
  const limite30d   = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  // Primeira sincronização (nenhum andamento do DataJud salvo): só o mais
  // recente conta como novidade.
  // Fonte direta do tribunal (PJe, TJMT, STF) já trouxe andamentos: o DataJud só
  // avisa o que for de DIA posterior ao último deles. O STF manda andamento só
  // com data e com outros nomes — sem isto, quando o DataJud voltasse, avisaria
  // de novo o que o advogado já recebeu pela fonte direta.
  const diaFonteDireta = pjeSalvos.map(m => String(m.data || '').slice(0, 10)).sort().pop() || '';
  const candidatos  = (anteriores.length ? todosMovs.filter(m => !conhecidas.has(chaveMov(m))) : todosMovs.slice(0, 1))
    // já chegou (e já foi avisado) pelo PJe
    .filter(m => !minutosEquivalentes(m).some(k => minutosPje.has(k)))
    .filter(m => !diaFonteDireta || String(m.data || '').slice(0, 10) > diaFonteDireta);
  const novos = candidatos
    .filter(m => m.data && m.data.slice(0, 10) >= limite30d && (!importadoEm || m.data.slice(0, 10) >= importadoEm))
    .map(m => ({ ...m, _detectadoEm: hoje }));
  for (const m of novos) chegada.set(chaveMov(m), hoje);

  // Publicações DJEN e andamentos do PJe já salvos continuam — o DataJud não os
  // conhece. Andamento do PJe que o DataJud também trouxe sai (fica o do DataJud).
  const minutosDatajud = new Set(todosMovs.flatMap(minutosEquivalentes));
  const movimentos = [
    ...todosMovs.map(m => chegada.has(chaveMov(m)) ? { ...m, _detectadoEm: chegada.get(chaveMov(m)) } : m),
    ...salvos.filter(ehMovDJEN),
    ...pjeSalvos.filter(m => !minutosEquivalentes(m).some(k => minutosDatajud.has(k))),
  ].sort((a, b) => (b.data || '') > (a.data || '') ? 1 : -1).slice(0, 100);

  const importantes = novos.filter(m => !movRotina(m, movimentos));
  const upd = { movimentos_recentes: movimentos };
  // Só rotina e nada pendente: entra no histórico em silêncio. Já pendente:
  // a rotina se junta às novidades (pra aparecer marcada ao abrir), sem novo e-mail.
  if (importantes.length || (proc.notificacao_pendente && novos.length)) {
    const pendentes = pendentesNoHistorico(proc, movimentos);
    const chaves    = new Set(novos.map(chaveMov));
    upd.novos_movimentos = [...novos, ...pendentes.filter(m => !chaves.has(chaveMov(m)))];
    if (importantes.length) { upd.notificacao_pendente = true; upd.email_pendente = true; }
  }
  return { upd, novos, importantes };
}

// O DataJud em pane às vezes devolve uma cópia ANTIGA do processo: em 08/12/2026
// um TJMG voltou só até junho, a lista substituiu a salva e sumiram os
// andamentos de outubro (que ainda estavam como "Novo"). Andamento do DataJud
// já salvo e mais novo que tudo o que veio na resposta continua.
// Cópia em js/dashboard.js (_manterMaisNovosQueResposta) — mudar nas duas.
export function manterMaisNovosQueResposta(salvosDatajud, resposta) {
  const quando = m => chaveMov(m).split('|')[0];
  const topo = (resposta || []).map(quando).sort().pop() || '';
  if (!topo) return resposta || [];
  const maisNovos = (salvosDatajud || []).filter(m => quando(m) > topo);
  return maisNovos.length ? [...maisNovos, ...resposta] : resposta;
}

// Tribunal com fonte e-SAJ pelo número CNJ (J = 8; TR 26 = TJSP, 02 = TJAL).
export function ehNumeroEsaj(numero) {
  const d = String(numero || '').replace(/\D/g, '');
  return d.length === 20 && ['826', '802'].includes(d.slice(13, 16));
}

// TJSP/TJAL: no período que o e-SAJ já cobriu, fica o e-SAJ e o DataJud daqueles
// dias não entra (decisão do Lucas, 08/12/2026). O e-SAJ só tem o dia e outros
// nomes — sem isto, quando o DataJud voltasse, a linha do tempo mostraria o
// mesmo período duas vezes (e, nos processos que só têm e-SAJ, o histórico todo).
// Período: do 1º dia do e-SAJ (ou logo depois do último dia do DataJud salvo
// antes dele) até o último dia do e-SAJ antes do 1º dia que o DataJud gravar
// depois — assim o período não cresce e não engole dia que só o DataJud trouxe.
// Andamento do e-SAJ = fonte direta SEM hora: as fases do STJ de um processo que
// subiu (também _fonte 'pje', mas com hora) não contam como período do e-SAJ.
// Cópia em js/dashboard.js (_tirarDiasDoEsaj) — mudar nas duas.
export function tirarDiasDoEsaj(numero, salvos, resposta) {
  if (!ehNumeroEsaj(numero) || !resposta?.length) return resposta || [];
  const dia  = m => chaveMov(m).slice(0, 10);
  const doEsaj = m => ehMovPJe(m) && /T00:00(:00(\.0+)?)?Z?$/.test(String(m.data || ''));
  const esaj = (salvos || []).filter(doEsaj).map(dia).filter(Boolean).sort();
  if (!esaj.length) return resposta;
  const inicio = esaj[0];
  const datajudSalvo = (salvos || []).filter(m => !ehMovPJe(m) && !ehMovDJEN(m)).map(dia).filter(Boolean).sort();
  const antes  = datajudSalvo.filter(d => d < inicio).pop() || '';
  const depois = datajudSalvo.find(d => d > inicio);
  const fim    = (depois ? esaj.filter(d => d < depois) : esaj).pop();
  const coberto = d => (antes ? d > antes : d >= inicio) && d <= fim;
  return resposta.filter(m => !coberto(dia(m)));
}

// Novidades ainda não lidas que continuam no histórico. As que saíram (corte
// dos 100, troca pelo DataJud) não são levadas adiante — senão o "Novo" ficava
// apontando para andamento que o advogado não acha na linha do tempo.
export function pendentesNoHistorico(proc, movimentos) {
  if (!proc?.notificacao_pendente) return [];
  const ficam = new Set((movimentos || []).map(chaveMov));
  return (proc.novos_movimentos || []).filter(m => ficam.has(chaveMov(m)));
}

// Monta o update de um processo com os andamentos da consulta pública do PJe
// (scripts/worker-pje). `proc` FRESCO, como no DataJud. Diferenças:
//  - não substitui nada: soma os andamentos do PJe (marcados _fonte 'pje') aos
//    que já estão salvos, de qualquer fonte;
//  - andamento do PJe com o mesmo horário de um do DataJud já salvo é o mesmo
//    andamento com outro nome — não entra;
//  - "Novo" só para o que é mais recente que o último andamento que o advogado
//    já tinha (DataJud ou PJe). Assim a 1ª passada não marca o histórico
//    inteiro como novidade, e o que saiu enquanto o DataJud estava parado avisa.
//  - soData (fonte que só informa o dia, ex.: e-SAJ do TJSP): o horário não
//    serve para reconhecer o andamento do DataJud, então dia já coberto pelo
//    DataJud salvo não entra (seria o mesmo histórico repetido com outro nome);
//    e o "Novo" compara pelo dia (vários andamentos no mesmo dia, todos 00:00).
// Devolve upd = null quando não há andamento inédito (só marcar verificado).
export function montarNovidadesPje(proc, movsPje, hoje = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10), { soData = false } = {}) {
  const salvos     = proc.movimentos_recentes || [];
  const pjeSalvos  = salvos.filter(ehMovPJe);
  const datajud    = salvos.filter(m => !ehMovPJe(m) && !ehMovDJEN(m));
  const minutosDatajud = new Set(datajud.flatMap(minutosEquivalentes));
  const diaDatajud = soData ? datajud.map(m => String(parsarData(m.data) || '').slice(0, 10)).filter(Boolean).sort().pop() || '' : '';
  // Acento quebrado na origem (o TRF1 já mandou "HabilitaÃ§Ã£o") é corrigido
  // aqui, para todas as fontes diretas; o salvo é comparado já corrigido, senão
  // o mesmo andamento voltaria como inédito com o nome certo.
  const chaveLimpa = m => chaveMov({ data: m.data, nome: corrigirMojibake(m.nome) });
  // Conta quantas vezes cada andamento já está salvo, em vez de "já existe ou
  // não": o e-SAJ não tem hora e repete o mesmo evento no dia (3 "Documento
  // juntado"); um 4º igual, num dia já salvo, é inédito — antes era descartado.
  const jaSalvos = new Map();
  for (const m of pjeSalvos) jaSalvos.set(chaveLimpa(m), (jaSalvos.get(chaveLimpa(m)) || 0) + 1);

  const ineditos = [];
  for (const m of movsPje || []) {
    if (!m?.data || !m?.nome) continue;
    const k = chaveLimpa(m);
    if (jaSalvos.get(k) > 0) { jaSalvos.set(k, jaSalvos.get(k) - 1); continue; }
    if (minutosEquivalentes(m).some(x => minutosDatajud.has(x))) continue;
    if (diaDatajud && m.data.slice(0, 10) <= diaDatajud) continue;
    ineditos.push({ nome: corrigirMojibake(m.nome), data: m.data, _fonte: 'pje' });
  }
  if (!ineditos.length) return { upd: null, novos: [], importantes: [], ineditos: 0 };

  // O DJEN não entra no marco: publicação vem com hora 00:00 e não é andamento.
  const marco = [...pjeSalvos, ...datajud].map(m => String(parsarData(m.data) || '')).filter(Boolean).sort().pop() || null;
  const importadoEm = (proc.created_at || '').slice(0, 10);
  const limite30d   = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  // Sem nenhum andamento salvo (processo recém-importado): só o dia mais
  // recente pode ser novidade. Era "só o andamento mais recente" (regra do
  // DataJud), mas no PJe vários saem no mesmo minuto — "Recebidos os autos"
  // (rotina) escondia um "Transitado em Julgado" do mesmo dia.
  const diaMaisRecente = ineditos.map(m => m.data.slice(0, 10)).sort().pop();
  const depoisDoMarco = m => soData ? m.data.slice(0, 10) >= marco.slice(0, 10) : String(m.data) > marco;
  const candidatos = marco ? ineditos.filter(depoisDoMarco) : ineditos.filter(m => m.data.slice(0, 10) === diaMaisRecente);
  const novos = candidatos
    .filter(m => m.data.slice(0, 10) >= limite30d && (!importadoEm || m.data.slice(0, 10) >= importadoEm))
    .map(m => ({ ...m, _detectadoEm: hoje }));
  const chavesNovos = new Set(novos.map(chaveMov));

  const entram = ineditos.map(m => chavesNovos.has(chaveMov(m)) ? { ...m, _detectadoEm: hoje } : m);
  const movimentos = [...salvos, ...entram]
    .sort((a, b) => (b.data || '') > (a.data || '') ? 1 : -1).slice(0, 100);
  // Histórico já no limite de 100: inédito mais antigo que todos sai no corte e
  // voltaria como "inédito" em toda rodada (regravando o processo à toa).
  // Pelo próprio objeto, não pela chave: iguais no mesmo dia têm a mesma chave.
  const ineditosQueFicam = entram.filter(m => movimentos.includes(m)).length;
  if (!ineditosQueFicam) return { upd: null, novos: [], importantes: [], ineditos: 0 };

  const importantes = novos.filter(m => !movRotina(m, movimentos));
  const upd = { movimentos_recentes: movimentos };
  if (importantes.length || (proc.notificacao_pendente && novos.length)) {
    const pendentes = pendentesNoHistorico(proc, movimentos);
    upd.novos_movimentos = [...novos, ...pendentes.filter(m => !chavesNovos.has(chaveMov(m)))];
    if (importantes.length) { upd.notificacao_pendente = true; upd.email_pendente = true; }
  }
  return { upd, novos, importantes, ineditos: ineditosQueFicam };
}

// Versão silenciosa do resultado de montarNovidadesPje: só o histórico, sem
// "Novo", sem e-mail e sem mexer no que já estava pendente de leitura. Usada uma
// vez para pôr em dia o atraso da pane do DataJud (worker-pje --silencioso,
// decisão de 07/12/2026). As rodadas seguintes avisam só o que for posterior.
export function silenciarNovidadesPje(r) {
  if (!r?.upd) return r;
  const novos = new Set(r.novos.map(chaveMov));
  const movimentos_recentes = r.upd.movimentos_recentes.map(m => {
    if (!novos.has(chaveMov(m))) return m;
    const { _detectadoEm, ...resto } = m;
    return resto;
  });
  return { ...r, upd: { movimentos_recentes }, novos: [], importantes: [] };
}

// Grava novidade num processo sem desfazer um "lido". O cron do DataJud lê a
// fila e só grava ~2 min depois; se o advogado abria o processo nesse meio
// tempo, a gravação em cima da cópia velha trazia de volta o "Novo" que ele
// tinha acabado de ler (o "li e não ficou registrado"). Aqui: relê na hora,
// monta, e só grava se o lido/não lido não mudou desde a leitura — se mudou,
// relê e monta de novo. `montar(fresco)` devolve { upd, ... } ou null.
export async function gravarComNovidades(admin, id, montar) {
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    const { data: fresco, error } = await admin.from('processos')
      .select('numero, created_at, movimentos_recentes, notificacao_pendente, novos_movimentos').eq('id', id).maybeSingle();
    if (error) throw new Error(`Falha ao ler o processo ${id}: ${error.message}`);
    // Apagado/arquivado no meio da rodada: pula, sem derrubar o resto do lote.
    if (!fresco) return { gravado: false, naoEncontrado: true };
    const r = montar(fresco);
    if (!r?.upd) return { ...r, gravado: false };
    let q = admin.from('processos').update(r.upd).eq('id', id);
    q = fresco.notificacao_pendente == null ? q.is('notificacao_pendente', null) : q.eq('notificacao_pendente', fresco.notificacao_pendente);
    const { data, error: e2 } = await q.select('id');
    if (e2) throw new Error(`Falha ao gravar: ${e2.message}`);
    if (data?.length) return { ...r, gravado: true };
  }
  throw new Error(`Processo ${id} mudou durante a gravação 3 vezes seguidas`);
}

// ── DJEN ─────────────────────────────────────────────────────────────────────

export function ehMovDJEN(m) {
  return m?._fonte === 'djen' || (m?.nome || '').startsWith('DJEN');
}

// Andamento trazido da consulta pública do PJe do tribunal (scripts/worker-pje).
export function ehMovPJe(m) {
  return m?._fonte === 'pje';
}

// O mesmo andamento vem do DataJud e do PJe com nomes diferentes ("Juntada de
// Certidão" × "Juntada de certidão", "Publicação" × "Publicado Decisão em..."),
// mas com o mesmo horário. Compara pelo minuto — e aceita 3h de diferença, porque
// não dá pra garantir que as duas fontes usam o mesmo fuso (o PJe usa Brasília).
export function minutosEquivalentes(m) {
  const base = chaveMov(m).split('|')[0];   // AAAA-MM-DDTHH:MM
  if (base.length < 16) return [base];
  const t = Date.parse(base + ':00Z');
  if (isNaN(t)) return [base];
  const fmt = ms => new Date(ms).toISOString().slice(0, 16);
  return [base, fmt(t + 3 * 3600000), fmt(t - 3 * 3600000)];
}

// Mesma publicação gravada por caminhos diferentes (cron antigo: data "AAAA-MM-DD"
// e nome "DJEN — Tipo"; busca manual: data com "T00:00:00" e nome "DJEN — Tipo ·
// Decisão"; cron de cadernos: com _url). Compara pelo link quando os dois têm,
// senão pelo dia + tipo.
export function mesmoMovDJEN(a, b) {
  if (a?._url && b?._url) return a._url === b._url;
  const dia  = m => String(m?.data || '').slice(0, 10);
  const tipo = m => String(m?.nome || '').split(' · ')[0].trim();
  return dia(a) === dia(b) && tipo(a) === tipo(b);
}

// Junta ao histórico salvo os andamentos de uma reimportação (busca do
// advogado, fila STJ) ou de uma publicação salva pela tela, SEM apagar nada:
//  - DataJud: o que chegou substitui o salvo (é a lista completa); se chegou
//    vazio, fica o salvo;
//  - DJEN: os salvos ficam; o recebido entra se ainda não estiver lá;
//  - PJe/e-SAJ: os salvos ficam, menos o que o DataJud trouxe no mesmo minuto
//    (mesma regra de montarNovidadesDatajud).
// Ordem por data (texto normalizado, igual no navegador e no servidor), 100 no máximo.
// Cópia em js/dashboard.js (_mesclarHistorico) — mudar nas duas.
export function mesclarHistorico(salvos, recebidos, numero = null) {
  salvos = salvos || []; recebidos = recebidos || [];
  const doDatajud    = m => !ehMovDJEN(m) && !ehMovPJe(m);
  const datajudSalvo = salvos.filter(doDatajud);
  const datajudNovo  = tirarDiasDoEsaj(numero, salvos, recebidos.filter(doDatajud));
  const chegada      = new Map(datajudSalvo.filter(m => m._detectadoEm).map(m => [chaveMov(m), m._detectadoEm]));
  const datajud      = datajudNovo.length
    ? manterMaisNovosQueResposta(datajudSalvo, datajudNovo.map(m => !m._detectadoEm && chegada.has(chaveMov(m)) ? { ...m, _detectadoEm: chegada.get(chaveMov(m)) } : m))
    : datajudSalvo;

  const djen = salvos.filter(ehMovDJEN);
  for (const m of recebidos.filter(ehMovDJEN)) if (!djen.some(s => mesmoMovDJEN(s, m))) djen.push(m);

  const pjeSalvos = salvos.filter(ehMovPJe);
  const chavesPje = new Set(pjeSalvos.map(chaveMov));
  const pje = [...pjeSalvos, ...recebidos.filter(m => ehMovPJe(m) && !chavesPje.has(chaveMov(m)))];
  const minutosDatajud = new Set(datajud.flatMap(minutosEquivalentes));

  const ordem = m => chaveMov(m).split('|')[0];
  return [...datajud, ...djen, ...pje.filter(m => !minutosEquivalentes(m).some(k => minutosDatajud.has(k)))]
    .sort((a, b) => ordem(b) > ordem(a) ? 1 : ordem(b) < ordem(a) ? -1 : 0)
    .slice(0, 100);
}

// silencioso: entra na timeline sem "Novo" nem e-mail — publicação antiga que
// a janela de 30 dias do scan por OAB encontrou (só até 7 dias avisa).
export async function _djenAtualizarProcesso(processoId, movDJEN, admin, { silencioso = false } = {}) {
  // Ordena por data: antes a publicação entrava sempre no topo, e uma antiga
  // virava a "última movimentação" do processo.
  const ts = m => { const t = new Date(parsarData(m?.data)).getTime(); return isNaN(t) ? 0 : t; };
  const r = await gravarComNovidades(admin, processoId, fresco => {
    const movsAtuais = fresco.movimentos_recentes || [];
    if (movsAtuais.some(m => ehMovDJEN(m) && mesmoMovDJEN(m, movDJEN))) return null;
    const movimentos = [movDJEN, ...movsAtuais].sort((a, b) => ts(b) - ts(a)).slice(0, 100);
    // Mais antiga que as 100 guardadas: cairia fora na hora — sem gravar, senão
    // seria "redescoberta" e regravada a cada execução.
    if (!movimentos.includes(movDJEN)) return null;
    const pendentes = pendentesNoHistorico(fresco, movimentos);
    // Sem ultima_verificacao aqui: ela controla a fila do DataJud, e uma
    // publicação no DJEN não significa que o DataJud foi consultado.
    return { upd: silencioso ? { movimentos_recentes: movimentos } : {
      movimentos_recentes:  movimentos,
      notificacao_pendente: true,
      email_pendente:       true,
      novos_movimentos:     [movDJEN, ...pendentes],
    } };
  });
  return r.gravado;
}

// Processo que apareceu numa intimação mas não está cadastrado: NÃO entra
// direto na lista do advogado. Vira uma sugestão que ele aceita ou recusa.
//
// Por quê: aparecer a OAB numa publicação não significa que o processo é dele
// hoje — pode ser caso encerrado, homônimo, ou trabalho que saiu do escritório.
// Quem decide o que fica atrelado ao perfil é o advogado.
//
// `marcoISO` é a data da primeira importação dele. Publicação anterior a isso
// é de antes de ele usar o sistema: se não cadastrou naquela época, foi
// escolha dele, e não faz sentido ressuscitar agora. Antes o corte era "ano
// corrente", que ainda trazia coisa anterior à chegada da pessoa.
export async function _djenSugerirProcesso(numeroBruto, userId, movDJEN, admin, marcoISO, tribunal, extra = {}) {
  const numero = normalizarNumeroCNJ(numeroBruto);
  if (!/^\d{7}-\d{2}\.\d{4}\./.test(numero)) return false;

  const dataPub = String(movDJEN?.data || '').slice(0, 10);
  if (marcoISO && dataPub && dataPub < String(marcoISO).slice(0, 10)) return false;

  try {
    // Já cadastrado de verdade? Então não é descoberta.
    const { data: jaTem } = await admin.from('processos')
      .select('id').eq('user_id', userId).eq('numero', numero).maybeSingle();
    if (jaTem) return false;

    // Já sugerido antes (pendente, importado ou ignorado) — não insiste.
    const { data: jaSugerido } = await admin.from('processos_descobertos')
      .select('id').eq('user_id', userId).eq('numero', numero).maybeSingle();
    if (jaSugerido) return false;

    const { error } = await admin.from('processos_descobertos').insert({
      user_id:  userId,
      numero,
      tribunal: tribunal || datajudIndexFromNumero(numero) || 'desconhecido',
      // Formato que _importarComMerge() espera, para o "Importar" de um clique
      // já levar a intimação para a timeline.
      dados: {
        numero,
        tribunal:      tribunal || null,
        _datajudIndex: datajudIndexFromNumero(numero),
        // Sem isso o advogado só via o número na tela de sugestões — e o
        // processo importado também nascia sem cliente/classe preenchidos.
        classe:        extra.classe || null,
        orgaoJulgador: extra.orgaoJulgador || null,
        partes:        extra.partes || [],
        movimentos:    [movDJEN],
        _origem:       'djen',
        // Achado em publicação antiga (scan de 1 ano / janela de 30 dias):
        // a tela agrupa pela data da última publicação em vez de chamar de "novo".
        _historico:    !!extra.historico,
        _intimacao:    { nome: movDJEN?.nome || null, data: movDJEN?.data || null, url: movDJEN?._url || null },
      },
    });
    return !error;
  } catch (_) {
    return false;
  }
}

// Deriva o índice DataJud a partir do número CNJ (NNNNNNN-DD.AAAA.J.TT.OOOO).
// Aceita com ou sem pontuação: até 30/09/2026 só a versão com máscara era
// reconhecida, e processo salvo com os 20 dígitos corridos ficava sem índice —
// ou seja, fora da fila de sincronização PARA SEMPRE, sem nunca atualizar.
export function datajudIndexFromNumero(numero) {
  const d = String(numero || '').replace(/\D/g, '');
  if (d.length !== 20) return null;
  const seg = d[13], trib = parseInt(d.slice(14, 16), 10);
  // STF: NÃO existe na API pública (api_publica_stf responde 404, conferido em
  // 15/12/2026). O índice fica como etiqueta do tribunal — o worker do PJe usa
  // para achar os processos do STF (lib/fonte-stf.js) —, mas nunca é consultado
  // no DataJud (temDatajud).
  if (seg === '1') return 'api_publica_stf';
  if (seg === '3') return 'api_publica_stj';
  // J=7 é a Justiça Militar da União; índice conferido em 30/09/2026 (200 OK).
  // J=2 (CNJ) não tem índice na API pública — testado, devolve 404.
  if (seg === '7') return 'api_publica_stm';
  if (seg === '4' && trib >= 1 && trib <= 6)  return `api_publica_trf${trib}`;
  // TR 00 = tribunal superior do ramo: TST (J=5) e TSE (J=6) — índices conferidos em 15/12/2026 (200 OK).
  if (seg === '5' && trib === 0)              return 'api_publica_tst';
  if (seg === '5' && trib >= 1 && trib <= 24) return `api_publica_trt${trib}`;
  if (seg === '6' && trib === 0)              return 'api_publica_tse';
  if (seg === '6') {
    const ufsTre = ['','ac','al','ap','am','ba','ce','df','es','go','ma','mt','ms','mg','pa','pb','pr','pe','pi','rj','rn','rs','ro','rr','sc','se','sp','to'];
    const uf = ufsTre[trib];
    if (!uf) return null;
    return `api_publica_tre-${uf}`;
  }
  if (seg === '8') {
    const ufs = ['','ac','al','ap','am','ba','ce','dft','es','go','ma','mt','ms','mg','pa','pb','pr','pe','pi','rj','rn','rs','ro','rr','sc','se','sp','to'];
    const uf = ufs[trib];
    if (!uf) return null;
    return uf === 'dft' ? 'api_publica_tjdft' : `api_publica_tj${uf}`;
  }
  if (seg === '9') {
    if (trib === 13) return 'api_publica_tjmmg';
    if (trib === 21) return 'api_publica_tjmrs';
    if (trib === 26) return 'api_publica_tjmsp';
    return null;
  }
  return null;
}

// Índice que existe na API pública do DataJud. Consultar o do STF dava 404 em
// toda rodada — e o 404 contava no disjuntor do cron como se o CNJ estivesse fora.
// Mesma regra em js/dashboard.js (_temDatajud) — mudar nas duas.
export const INDICES_FORA_DO_DATAJUD = ['api_publica_stf'];
export function temDatajud(index) {
  return /^api_publica_[a-z0-9-]+$/.test(String(index || '')) && !INDICES_FORA_DO_DATAJUD.includes(index);
}

// ── OABs dos usuários ─────────────────────────────────────────────────────────

// Uma OAB em qualquer grafia comum → { uf, num }, ou null. Aceita "DF 59360",
// "OAB/DF 59.360", "DF-59360", "DF - 59360", "59360/DF" e número com letra no
// fim ("2557A" — o próprio DJEN devolve assim). Até 21/11/2026 "DF - 59360"
// (dois espaços depois de tirar o hífen) e "59360/DF" não eram reconhecidas, e
// o advogado ficava sem receber publicação nenhuma sem entender por quê.
// Mesma regra de js/auth-guard.js (_oabsValidas) — mudar nos dois.
export function lerOab(texto) {
  const s = String(texto || '').toUpperCase().replace(/\./g, '').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  const ufAntes  = s.match(/^(?:OAB[/ ]*)?([A-Z]{2})[/ ]*(\d{3,7}[A-Z]?)$/);
  const ufDepois = !ufAntes && s.match(/^(?:OAB[/ ]*)?(\d{3,7}[A-Z]?)[/ ]*([A-Z]{2})$/);
  if (!ufAntes && !ufDepois) return null;
  const uf  = ufAntes ? ufAntes[1] : ufDepois[2];
  const num = (ufAntes ? ufAntes[2] : ufDepois[1]).replace(/^0+/, '');
  return { uf, num };
}

export async function buscarOabsUsuarios(admin, userIds) {
  if (!userIds.length) return {};
  const result = {};

  // num sem zeros à esquerda — o DJEN manda "8746", o advogado pode ter
  // cadastrado "08746". Mesma regra de js/auth-guard.js (_oabsValidas).
  const parseOab = raw => (raw || '').split(',').map(lerOab).filter(Boolean);

  // Colaboradores ativos de uma vez só
  const { data: colabs } = await admin
    .from('colaboradores')
    .select('escritorio_id, user_id')
    .in('escritorio_id', userIds)
    .eq('status', 'ativo');

  const colabPorEscritorio = {};
  for (const c of colabs || []) {
    (colabPorEscritorio[c.escritorio_id] ||= []).push(c.user_id);
  }

  // Um único listUsers paginado no lugar de N chamadas getUserById sequenciais.
  // Conta que nunca confirmou o e-mail não entra no site, então não entra no
  // robô: em 04/11/2026 um cadastro falso com "SP 999999" (código que a
  // Defensoria de SP usa no DJEN) gerou 859 sugestões, travou o scan da OAB 5
  // vezes e mandou e-mail de intimações pra um endereço que não existe.
  const metaMap = {};
  try {
    let page = 1;
    while (true) {
      const { data: listResult, error: listErr } = await admin.auth.admin.listUsers({ perPage: 1000, page });
      if (listErr) throw listErr;
      const users = listResult?.users || [];
      for (const u of users) if (u.email_confirmed_at) metaMap[u.id] = u.user_metadata?.oab;
      if (users.length < 1000) break;
      page++;
    }
  } catch (e) {
    await logErro(admin, 'cron:buscar-oabs', e.message, {});
    return result;
  }

  // Inclui usuários com OAB mesmo sem processos — permite auto-import para novos usuários
  const todosComOab = [...new Set([...userIds, ...Object.keys(metaMap).filter(id => metaMap[id])])];

  for (const uid of todosComOab) {
    const oabs = new Map();
    for (const oab of parseOab(metaMap[uid])) {
      oabs.set(`${oab.uf}${oab.num}`, oab);
    }
    for (const colabId of colabPorEscritorio[uid] || []) {
      for (const oab of parseOab(metaMap[colabId])) {
        oabs.set(`${oab.uf}${oab.num}`, oab);
      }
    }
    if (oabs.size) result[uid] = [...oabs.values()];
  }
  return result;
}
