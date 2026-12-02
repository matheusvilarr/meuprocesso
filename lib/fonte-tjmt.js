// Fonte de andamentos: Consulta Processual do TJMT (portal próprio do tribunal).
//
// O site consultaprocessual.tjmt.jus.br é um app Angular que lê uma API JSON
// aberta, sem login nem captcha (conferido em 01/12/2026, ~0,2s por consulta):
//   GET {API}/ProcessosJudiciais/v2?numeroUnico=<20 dígitos>&Skip=0&Take=5  → busca
//   GET {API}/ProcessosJudiciais/<numero>/<id>                               → detalhe + eventos
// O link do detalhe vem na busca (campo links.detalhe, com o host interno
// consultaprocessual-api — troca pelo público). As datas vêm no horário de
// Cuiabá (-04:00): são convertidas para o de Brasília, o mesmo das outras fontes.
//
// Mesmo formato de saída de lib/fonte-pje.js → buscarProcessoPje.

import { mascararCpf } from './fonte-comum.js';

export const TJMT_API = 'https://hellsgate.tjmt.jus.br/consultaprocessual';
const HOST_INTERNO = /^https?:\/\/consultaprocessual-api\.tjmt\.jus\.br/;
const CABECALHOS = {
  Accept: 'application/json',
  Origin: 'https://consultaprocessual.tjmt.jus.br',
  Referer: 'https://consultaprocessual.tjmt.jus.br/',
};

async function getJson(url) {
  const r = await fetch(url, { headers: CABECALHOS, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`TJMT respondeu ${r.status}`);
  return r.json();
}

// "2026-11-20T11:21:57.245-04:00" → "2026-11-20T12:21:57" (Brasília, sem fuso)
export function dataTjmtParaIso(s) {
  const t = Date.parse(String(s || ''));
  if (isNaN(t)) return null;
  return new Date(t - 3 * 3600 * 1000).toISOString().slice(0, 19);
}

export async function buscarProcessoTjmt(numero) {
  const digitos = String(numero || '').replace(/\D/g, '');
  if (digitos.length !== 20) return null;
  const busca = await getJson(`${TJMT_API}/ProcessosJudiciais/v2?Skip=0&Take=5&numeroUnico=${digitos}`);
  const achado = (busca.itens || [])[0];
  const link = achado?.links?.detalhe;
  if (!link) return null;

  const d = await getJson(String(link).replace(HOST_INTERNO, TJMT_API));
  const movimentos = (d.eventos || [])
    .filter(e => !e.sigilo && e.descricao)
    .map(e => ({ nome: mascararCpf(String(e.descricao).replace(/\s+/g, ' ').trim()), data: dataTjmtParaIso(e.data) }))
    .filter(m => m.data)
    .sort((a, b) => (b.data > a.data ? 1 : -1));

  return {
    fonte: 'TJMT (consulta processual)',
    numero: d.numeroUnico || digitos,
    classe: d.classe?.nome || null,
    assunto: null,
    ultimaMovimentacao: achado.ultimoEvento?.descricao || null,
    totalMovimentos: (d.eventos || []).length,
    movimentos,
  };
}
