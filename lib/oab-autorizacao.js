// Dono da OAB autoriza outra conta a usar a OAB dele (migration_oab_autorizacao.sql).
// Rotas: POST /api/verificar-oab?acao=situacao|pedir|listar|responder|cancelar (com login).
// A outra conta pede; o dono recebe e-mail e aprova em Configurações; ao aprovar, o
// servidor põe a OAB no perfil da outra conta, e ao retirar, tira. A regra de quem pode
// usar a OAB mora no banco (oab_bloqueada_para / trigger barrar_oab_duplicada).

import { lerOab, enviarEmail, cabecalho, rodape } from './sync-comum.js';

const SITE = 'https://www.meuprocesso.app.br';
const LINK_CONFIG = `${SITE}/dashboard?abrir=oab-autorizacoes`;
const RECUSA_ESPERA_DIAS = 7;

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const chaveDe = raw => { const o = lerOab(raw); return o ? o.uf + o.num : null; };
export const textoOab = k => `${k.slice(0, 2)} ${k.slice(2)}`;
const nomeDe = u => {
  const m = u?.user_metadata || {};
  return String(m.full_name || m.nome || (u?.email || '').split('@')[0] || 'Advogado').trim();
};
const diaBrasilia = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);

// Junta/tira uma OAB da lista do perfil ("GO 50723, DF 1234"), mantendo as outras como estão.
export function comOab(lista, chave) {
  const itens = String(lista || '').split(',').map(s => s.trim()).filter(Boolean);
  if (itens.some(o => chaveDe(o) === chave)) return itens.join(', ');
  return [...itens, textoOab(chave)].join(', ');
}
export function semOab(lista, chave) {
  return String(lista || '').split(',').map(s => s.trim()).filter(o => o && chaveDe(o) !== chave).join(', ');
}

async function usuario(admin, id) {
  const { data, error } = await admin.auth.admin.getUserById(id);
  if (error) throw error;
  return data?.user || null;
}

// Relê o usuário antes de gravar (mesmo cuidado do marcarMetadata): não perde marca gravada no meio.
async function trocarOabDoPerfil(admin, id, trocar) {
  const u = await usuario(admin, id);
  if (!u) throw new Error('Conta não encontrada.');
  const meta = u.user_metadata || {};
  const oab = trocar(meta.oab);
  if (oab === String(meta.oab || '')) return;
  const { error } = await admin.auth.admin.updateUserById(id, { user_metadata: { ...meta, oab } });
  if (error) throw error;
}

// 1 e-mail por tipo, por conta e por dia (notif_log), como nos outros avisos.
async function avisar(admin, userId, tipo, email, assunto, html) {
  const { error: trava } = await admin.from('notif_log').insert({ user_id: userId, tipo, data: diaBrasilia() });
  if (trava?.code === '23505') return;
  if (trava) throw trava;
  try {
    await enviarEmail(email, assunto, html);
  } catch (e) {
    await admin.from('notif_log').delete().eq('user_id', userId).eq('tipo', tipo).eq('data', diaBrasilia());
    throw e;
  }
}

function carta(subtitulo, paragrafos, textoBotao) {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
<div style="max-width:560px;margin:32px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.1)">
  ${cabecalho(subtitulo)}
  <div style="padding:22px 24px 6px;font-size:14px;color:#374151;line-height:1.6">${paragrafos.map(t => `<p style="margin:0 0 12px">${t}</p>`).join('')}</div>
  <div style="text-align:center;padding:8px 24px 26px"><a href="${LINK_CONFIG}" style="display:inline-block;background:#1a2e6b;color:#fff;text-decoration:none;padding:13px 30px;border-radius:8px;font-size:14px;font-weight:600">${textoBotao}</a></div>
  ${rodape()}
</div>
</body></html>`;
}

export function montarEmailPedido({ dono, quem, email, chave }) {
  return {
    assunto: `${quem} pediu para usar a sua OAB ${textoOab(chave)}`,
    html: carta('Pedido para usar a sua OAB', [
      `Olá, ${esc(dono.split(/\s+/)[0])}.`,
      `<b>${esc(quem)}</b> (${esc(email)}) pediu para usar a sua OAB <b>${esc(textoOab(chave))}</b> numa conta própria do Meu Processo.`,
      'Se você autorizar, essa conta passa a receber as publicações do DJEN e as sugestões de processos dessa OAB, e os e-mails dessas novidades vão para as duas contas. Seus processos, clientes e tarefas continuam só seus.',
      'Você pode retirar a autorização quando quiser, em Configurações. Se não conhece essa pessoa, é só recusar.',
    ], 'Ver o pedido'),
  };
}

export function montarEmailAprovado({ quem, dono, chave }) {
  return {
    assunto: `Sua conta já pode usar a OAB ${textoOab(chave)}`,
    html: carta('Autorização aprovada', [
      `Olá, ${esc(quem.split(/\s+/)[0])}.`,
      `<b>${esc(dono)}</b> autorizou a sua conta a usar a OAB <b>${esc(textoOab(chave))}</b>. Ela já está no seu perfil, e a busca de processos está liberada.`,
      'A partir de agora você recebe as publicações do DJEN e as sugestões de processos dessa OAB.',
    ], 'Abrir o Meu Processo'),
  };
}

export async function oabAutorizacao(req, res, admin) {
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Método não permitido.' });
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return res.status(401).json({ erro: 'Entre na sua conta de novo.' });
  const { data: { user } = {}, error: authErr } = await admin.auth.getUser(auth.slice(7));
  if (authErr || !user) return res.status(401).json({ erro: 'Entre na sua conta de novo.' });

  const acao = String(req.query?.acao || '');
  const body = req.body || {};

  try {
    if (acao === 'situacao' || acao === 'pedir') {
      const chave = chaveDe(String(body.oab || '').slice(0, 40));
      if (!chave) return res.status(400).json({ erro: 'OAB inválida.' });

      const { data: bloqueada, error } = await admin.rpc('oab_bloqueada_para', { p_uid: user.id, p_chaves: [chave] });
      if (error) throw error;
      if (!bloqueada) return res.json({ situacao: 'livre' });

      const { data: pedido } = await admin.from('oab_autorizacoes')
        .select('id, status, respondido_em').eq('oab', chave).eq('autorizado_id', user.id).maybeSingle();
      if (acao === 'situacao') return res.json({ situacao: 'em_uso', pedido: pedido?.status || null });

      if (!user.email_confirmed_at) return res.status(403).json({ erro: 'Confirme o seu e-mail antes de pedir a autorização.' });
      if (pedido?.status === 'pendente') return res.json({ status: 'pendente', jaPedido: true });
      if (pedido?.status === 'recusada' && Date.now() - Date.parse(pedido.respondido_em) < RECUSA_ESPERA_DIAS * 86400000) {
        return res.status(429).json({ erro: 'O dono da OAB recusou esse pedido há pouco. Fale com ele antes de pedir de novo.' });
      }

      const { data: donoId, error: e2 } = await admin.rpc('oab_dono', { p_chave: chave });
      if (e2) throw e2;
      if (!donoId || donoId === user.id) return res.status(409).json({ erro: 'Não encontramos o dono dessa OAB. Fale com o suporte.' });

      const { error: e3 } = await admin.from('oab_autorizacoes').upsert({
        oab: chave, dono_id: donoId, autorizado_id: user.id, status: 'pendente',
        pedido_em: new Date().toISOString(), respondido_em: null,
      }, { onConflict: 'oab,autorizado_id' });
      if (e3) throw e3;

      const dono = await usuario(admin, donoId);
      if (dono?.email) {
        const { assunto, html } = montarEmailPedido({ dono: nomeDe(dono), quem: nomeDe(user), email: user.email, chave });
        await avisar(admin, donoId, `oab-pedido:${chave}`, dono.email, assunto, html)
          .catch(e => console.error('[oab-autorizacao] e-mail do pedido:', e.message));
      }
      return res.json({ status: 'pendente' });
    }

    if (acao === 'listar') {
      const { data: linhas, error } = await admin.from('oab_autorizacoes')
        .select('id, oab, dono_id, autorizado_id, status, pedido_em, respondido_em')
        .or(`dono_id.eq.${user.id},autorizado_id.eq.${user.id}`)
        .in('status', ['pendente', 'aprovada', 'recusada', 'retirada'])
        .order('pedido_em', { ascending: false }).limit(50);
      if (error) throw error;
      const recente = l => l.status === 'pendente' || l.status === 'aprovada'
        || Date.now() - Date.parse(l.respondido_em || l.pedido_em) < 30 * 86400000;
      const recebidos = [], enviados = [];
      for (const l of (linhas || []).filter(recente)) {
        if (l.dono_id === user.id) {
          if (l.status !== 'pendente' && l.status !== 'aprovada') continue;
          const u = await usuario(admin, l.autorizado_id).catch(() => null);
          recebidos.push({ id: l.id, oab: textoOab(l.oab), status: l.status, pedido_em: l.pedido_em, nome: nomeDe(u), email: u?.email || '' });
        } else {
          // Quem pediu só fica sabendo o nome do dono depois de aprovado — e nunca o e-mail.
          const dono = l.status === 'aprovada' ? await usuario(admin, l.dono_id).catch(() => null) : null;
          enviados.push({ id: l.id, oab: textoOab(l.oab), status: l.status, pedido_em: l.pedido_em, dono: dono ? nomeDe(dono) : null });
        }
      }
      return res.json({ recebidos, enviados });
    }

    if (acao === 'responder' || acao === 'cancelar') {
      const id = String(body.id || '');
      const { data: l } = await admin.from('oab_autorizacoes')
        .select('id, oab, dono_id, autorizado_id, status').eq('id', id).maybeSingle();
      const agora = new Date().toISOString();

      if (acao === 'cancelar') {
        if (!l || l.autorizado_id !== user.id) return res.status(404).json({ erro: 'Pedido não encontrado.' });
        if (l.status !== 'pendente') return res.status(422).json({ erro: 'Esse pedido já foi respondido.' });
        const { error } = await admin.from('oab_autorizacoes').update({ status: 'cancelada', respondido_em: agora }).eq('id', id).eq('status', 'pendente');
        if (error) throw error;
        return res.json({ ok: true });
      }

      if (!l || l.dono_id !== user.id) return res.status(404).json({ erro: 'Pedido não encontrado.' });
      const decisao = String(body.decisao || '');

      if (decisao === 'aprovar' || decisao === 'recusar') {
        if (l.status !== 'pendente') return res.status(422).json({ erro: 'Esse pedido já foi respondido.' });
        if (decisao === 'aprovar') {
          const { data: donoAtual } = await admin.rpc('oab_dono', { p_chave: l.oab });
          if (donoAtual !== user.id) return res.status(409).json({ erro: 'Essa OAB não está mais no seu perfil.' });
        }
        const status = decisao === 'aprovar' ? 'aprovada' : 'recusada';
        const { data: mudou, error } = await admin.from('oab_autorizacoes')
          .update({ status, respondido_em: agora }).eq('id', id).eq('status', 'pendente').select('id');
        if (error) throw error;
        if (!mudou?.length) return res.status(422).json({ erro: 'Esse pedido já foi respondido.' });
        if (decisao === 'recusar') return res.json({ ok: true });

        try {
          await trocarOabDoPerfil(admin, l.autorizado_id, lista => comOab(lista, l.oab));
        } catch (e) {
          await admin.from('oab_autorizacoes').update({ status: 'pendente', respondido_em: null }).eq('id', id);
          throw e;
        }
        const autorizado = await usuario(admin, l.autorizado_id).catch(() => null);
        if (autorizado?.email) {
          const { assunto, html } = montarEmailAprovado({ quem: nomeDe(autorizado), dono: nomeDe(user), chave: l.oab });
          await avisar(admin, l.autorizado_id, `oab-aprovada:${l.oab}`, autorizado.email, assunto, html)
            .catch(e => console.error('[oab-autorizacao] e-mail da aprovação:', e.message));
        }
        return res.json({ ok: true });
      }

      if (decisao === 'retirar') {
        if (l.status !== 'aprovada') return res.status(422).json({ erro: 'Essa autorização não está ativa.' });
        const { error } = await admin.from('oab_autorizacoes').update({ status: 'retirada', respondido_em: agora }).eq('id', id);
        if (error) throw error;
        try {
          await trocarOabDoPerfil(admin, l.autorizado_id, lista => semOab(lista, l.oab));
        } catch (e) {
          await admin.from('oab_autorizacoes').update({ status: 'aprovada' }).eq('id', id);
          throw e;
        }
        return res.json({ ok: true });
      }
      return res.status(400).json({ erro: 'Decisão inválida.' });
    }

    return res.status(400).json({ erro: 'Ação inválida.' });
  } catch (e) {
    console.error('[oab-autorizacao]', acao, e.message);
    return res.status(500).json({ erro: 'Não deu para concluir agora. Tente de novo em instantes.' });
  }
}
