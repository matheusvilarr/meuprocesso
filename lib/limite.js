// Limite de tentativas nas rotas da API (migration_limite_tentativas.sql).
// A conta fica no banco (limite_tentativa): conta e registra numa tacada só, e vale
// para todas as instâncias da Vercel ao mesmo tempo.
// Se o banco falhar ou a migration não tiver sido rodada, a rota DEIXA PASSAR —
// o limite existe contra abuso, e nunca pode travar um cadastro ou uma busca de verdade.
import { createHmac } from 'node:crypto';

// [máximo, janela em segundos]. A busca de processos (/api/buscar-processo) ainda NÃO tem
// limite: a tela reconsulta a cada 30 min, em cada aba, o processo que o DataJud não acha, e
// uma conta grande passa de 1000/h no uso normal. Primeiro a tela precisa marcar esse processo
// como verificado (como o servidor já faz); depois calibrar o limite por conta.
export const LIMITES = {
  oab:        [30, 3600],     // checagem de OAB sem login (cadastro usa 1 a 3)
  codigo:     [20, 3600],     // validar código de acesso
  codigoUso:  [10, 3600],     // registrar uso do código (1 por cadastro)
};

export const MENSAGEM_LIMITE = 'Muitas tentativas seguidas. Espere alguns minutos e tente de novo.';

// O IP não é guardado: só um código dele (mesmo cálculo de lib/conecta-pagina.js).
export function codigoIp(req) {
  const ip = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim()
    || String(req.headers?.['x-real-ip'] || 'sem-ip');
  return createHmac('sha256', process.env.SUPABASE_SERVICE_KEY || 'meuprocesso').update(ip).digest('hex').slice(0, 32);
}

export async function dentroDoLimite(admin, chave, [max, janelaSeg]) {
  try {
    const { data, error } = await admin.rpc('limite_tentativa', { p_chave: chave, p_max: max, p_janela_seg: janelaSeg });
    if (error) {
      if (error.code !== 'PGRST202') console.warn('[limite] sem conferir:', error.code || error.message);
      return true;
    }
    return data !== false;
  } catch (e) {
    console.warn('[limite] sem conferir:', e?.message);
    return true;
  }
}

// true = passou do limite e a resposta 429 já foi enviada.
export async function recusouPorLimite(res, admin, chave, limite, corpo = {}) {
  if (await dentroDoLimite(admin, chave, limite)) return false;
  res.setHeader('Retry-After', String(Math.min(limite[1], 600)));
  res.status(429).json({ ...corpo, erro: MENSAGEM_LIMITE });
  return true;
}
