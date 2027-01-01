// Verifica se um número de OAB já está cadastrado em outra conta — usado no
// cadastro pra evitar que o mesmo advogado crie várias contas (e vários
// trials) com a mesma OAB só formatada diferente.
//   GET /api/verificar-oab?oab=SP123456 -> { existe: true|false }
//   POST ?acao=... (com login) -> pedido de autorização ao dono da OAB (lib/oab-autorizacao.js)
// A trava de verdade é a trigger do banco (migration_oab_unica.sql); esta rota
// só deixa a tela avisar antes, com uma mensagem clara.
//
// Também serve a página pública do advogado (/adv/<usuario> → ?pagina=, lib/conecta-pagina.js):
// rota pública como esta, e o plano da Vercel não aceita função nova (limite de 12).

import { createClient } from '@supabase/supabase-js';
import { lerOab } from '../lib/sync-comum.js';
import { paginaAdvogado } from '../lib/conecta-pagina.js';
import { oabAutorizacao } from '../lib/oab-autorizacao.js';
import { LIMITES, codigoIp, recusouPorLimite } from '../lib/limite.js';

const SUPA_URL         = 'https://ctsjhsdblallguftycqs.supabase.co';
const SUPA_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;

// Mesma leitura do resto do sistema (UF antes ou depois, sem zeros à esquerda):
// antes "GO 050723" e "GO 50723" passavam como OABs diferentes.
const chavesOab = raw => String(raw || '').split(',').map(lerOab).filter(Boolean).map(o => o.uf + o.num);

export default async function handler(req, res) {
  if (req.query?.pagina !== undefined) {
    if (!SUPA_SERVICE_KEY) return res.status(500).send('Configuração ausente.');
    return paginaAdvogado(req, res, createClient(SUPA_URL, SUPA_SERVICE_KEY));
  }
  // Autorização de uso da OAB (com login): ?acao=situacao|pedir|listar|responder|cancelar
  if (req.query?.acao !== undefined) {
    if (!SUPA_SERVICE_KEY) return res.status(500).json({ erro: 'Configuração ausente.' });
    return oabAutorizacao(req, res, createClient(SUPA_URL, SUPA_SERVICE_KEY));
  }
  if (req.method !== 'GET') return res.status(405).end();

  const oab = String(req.query?.oab || '').slice(0, 40);
  const [chave] = chavesOab(oab);
  if (!chave) return res.status(400).json({ erro: 'OAB inválida.' });
  if (!SUPA_SERVICE_KEY) return res.status(500).json({ erro: 'Configuração ausente.' });

  try {
    const admin = createClient(SUPA_URL, SUPA_SERVICE_KEY);
    // Pública (o cadastro pergunta antes da conta existir): sem limite, dava para testar
    // OAB por OAB quem usa o sistema.
    if (await recusouPorLimite(res, admin, 'oab:' + codigoIp(req), LIMITES.oab)) return;

    // Uma consulta no banco (conta confirmada com essa OAB?).
    const { data, error } = await admin.rpc('oab_em_uso', { p_oab: chave });
    if (!error) return res.json({ existe: !!data });

    // Sem a migration aplicada: percorre o Auth, 1000 por página.
    let existe = false;
    for (let page = 1; page <= 50 && !existe; page++) {
      const { data: pag, error: e2 } = await admin.auth.admin.listUsers({ perPage: 1000, page });
      if (e2) return res.status(500).json({ erro: e2.message });
      const lote = pag?.users || [];
      // Conta sem e-mail confirmado não segura a OAB: senão um cadastro falso
      // (ou o próprio advogado que digitou o e-mail errado e tenta de novo)
      // trava o número pra sempre.
      existe = lote.some(u => u.email_confirmed_at && chavesOab(u.user_metadata?.oab).includes(chave));
      if (lote.length < 1000) break;
    }
    return res.json({ existe });
  } catch (e) {
    return res.status(500).json({ erro: e.message });
  }
}
