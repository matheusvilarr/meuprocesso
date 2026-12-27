// Cronograma de revisão do sistema (tabela revisao_itens, só admins) — avisos aos admins.
// A regra do que pede atenção mora no banco: revisao_pendencias() (supabase/migration_revisao.sql).
// Usado pela Saúde do sistema (api/admin.js) e pelo e-mail semanal (cron de e-mail da manhã, segunda-feira).
import { enviarEmail, cabecalho, rodape, logErro } from './sync-comum.js';

const SITE = 'https://www.meuprocesso.app.br';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

// null = tabela/função ainda não existe (migration não rodada) — quem chama simplesmente não avisa.
export async function revisaoPendencias(admin) {
  try {
    const { data, error } = await admin.rpc('revisao_pendencias');
    return error ? null : data;
  } catch (_) { return null; }
}

export function textoPendencias(rv) {
  return [
    rv.decisao   && `${plural(rv.decisao, 'item aguardando decisão', 'itens aguardando decisão')}`,
    rv.banco     && `${plural(rv.banco, 'correção faltando rodar no banco', 'correções faltando rodar no banco')}`,
    rv.atrasados && `${plural(rv.atrasados, 'item com data prevista vencida', 'itens com data prevista vencida')}`,
  ].filter(Boolean).join(', ');
}

export function montarEmailRevisao(rv) {
  const itens = Array.isArray(rv.itens) ? rv.itens : [];
  const dia = d => d ? String(d).split('-').reverse().join('/') : '';
  const grupo = (titulo, cor, lista, extra) => lista.length ? `
  <div style="margin-top:18px">
    <div style="font-size:13px;font-weight:700;color:${cor};margin-bottom:6px">${titulo} (${lista.length})</div>
    <ul style="margin:0;padding-left:18px;font-size:13.5px;color:#374151;line-height:1.7">
      ${lista.slice(0, 15).map(i => `<li>${esc(i.titulo)}${extra ? extra(i) : ''} <span style="color:#9ca3af">· etapa ${esc(i.etapa)}</span></li>`).join('')}
      ${lista.length > 15 ? `<li style="color:#6b7280">e mais ${lista.length - 15}…</li>` : ''}
    </ul>
  </div>` : '';
  return `<!DOCTYPE html><html lang="pt-BR"><body style="margin:0;padding:24px;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.1)">
${cabecalho('Revisão do sistema · resumo da semana')}
<div style="padding:24px 28px">
  <div style="font-size:17px;font-weight:700;color:#92400e">${esc(plural(rv.total, 'item pede atenção', 'itens pedem atenção'))} na revisão do sistema</div>
  <div style="font-size:14px;color:#374151;line-height:1.6;margin-top:6px">${esc(textoPendencias(rv))}.</div>
  ${grupo('Aguardando decisão', '#92400e', itens.filter(i => i.status === 'achado'))}
  ${grupo('Corrigido, falta rodar no banco', '#5b21b6', itens.filter(i => i.status === 'aguarda_banco'))}
  ${grupo('Data prevista vencida', '#991b1b', itens.filter(i => i.atrasado), i => ` <span style="color:#991b1b">(previsto ${esc(dia(i.previsto))})</span>`)}
  <div style="font-size:12px;color:#6b7280;margin-top:18px;line-height:1.6">Resumo enviado às segundas-feiras aos administradores, só quando há algo pendente. Os detalhes ficam no painel admin, aba Revisão.</div>
</div>
<div style="text-align:center;padding:0 28px 24px"><a href="${SITE}/admin#revisao" style="display:inline-block;background:#92400e;color:#fff;text-decoration:none;padding:12px 28px;border-radius:8px;font-size:14px;font-weight:600">Abrir a revisão →</a></div>
${rodape()}
</div></body></html>`;
}

// Segunda-feira (Brasília), no cron de e-mail da manhã. 1 por admin por dia (trava em notif_log). Nunca derruba o cron.
export async function revisaoResumoSemanal(admin, agora = new Date()) {
  try {
    const brt = new Date(agora.getTime() - 3 * 3600 * 1000);
    if (brt.getUTCDay() !== 1 || !process.env.RESEND_API_KEY) return { enviados: 0, motivo: 'fora do dia' };
    const rv = await revisaoPendencias(admin);
    if (!rv?.total) return { enviados: 0, motivo: rv ? 'nada pendente' : 'sem tabela' };
    const { data: admins, error } = await admin.from('admins').select('user_id');
    if (error || !admins?.length) return { enviados: 0, motivo: 'sem admins' };

    const dia = brt.toISOString().slice(0, 10);
    const tipo = 'revisao-semanal';
    const html = montarEmailRevisao(rv);
    const assunto = `[Meu Processo] Revisão do sistema: ${plural(rv.total, 'item pede', 'itens pedem')} atenção`;
    let enviados = 0;
    for (const { user_id } of admins) {
      const { error: travaErr } = await admin.from('notif_log').insert({ user_id, tipo, data: dia });
      if (travaErr?.code === '23505') continue;   // já recebeu hoje
      const { data: u } = await admin.auth.admin.getUserById(user_id);
      if (!u?.user?.email) continue;
      try {
        await enviarEmail(u.user.email, assunto, html);
        enviados++;
      } catch (e) {
        if (!travaErr) await admin.from('notif_log').delete().eq('user_id', user_id).eq('tipo', tipo).eq('data', dia);
        await logErro(admin, 'revisao-semanal', String(e.message || e).slice(0, 200), {}, user_id);
      }
    }
    return { enviados };
  } catch (_) { return { enviados: 0, motivo: 'erro' }; }
}
