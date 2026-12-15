// Fonte de andamentos: consulta pública do PJe (API JSON por trás do site).
//
// Por que existe: na pane de nov/2026 o DataJud do CNJ ficou semanas sem dados
// novos. O site de consulta pública do PJe de cada tribunal é um app Angular
// que lê uma API JSON aberta (sem captcha, sem login) — a mesma que o site
// usa. Medido em 25/11/2026 no TJDFT: resposta em ~0,2s e andamentos do dia
// anterior, enquanto o DataJud estava parado desde ~28/10.
//
// Endereços: o próprio site informa em /assets/env.js (window.__env.apiUrl).
// 1º grau e 2º grau são sites separados; número que termina em .0000 é do
// tribunal (2º grau). Pra adicionar outro tribunal em PJe, basta conferir o
// env.js dele e acrescentar em TRIBUNAIS_PJE — o formato da API é o mesmo.
//
// Só lê. Quem grava é o worker (scripts/worker-pje).
//
// Também despacha para fontes de tribunal que não são a consulta pública
// padrão do PJe mas devolvem o mesmo formato (campo `formato` abaixo).

import { mascararCpf } from './fonte-comum.js';
import { TJMT_API, buscarProcessoTjmt } from './fonte-tjmt.js';
import { STF_PORTAL, buscarProcessoStf } from './fonte-stf.js';
import { ESAJ_TJSP, ESAJ_TJAL, buscarProcessoEsaj } from './fonte-esaj.js';
import { STJ_API, buscarProcessoStj } from './fonte-stj.js';

export const TRIBUNAIS_PJE = {
  // índice do DataJud → APIs da consulta pública (conferido em 25/11/2026)
  api_publica_tjdft: {
    sigla: 'TJDFT',
    primeiroGrau: 'https://pje-consultapublica-api.tjdft.jus.br/v1',
    segundoGrau:  'https://pje2i-consultapublica-api.tjdft.jus.br/v1',
  },
  // TRF1 (conferido em 01/12/2026): 1º grau na mesma API. O 2º grau
  // (pje2g-consultapublica) fica atrás do Cloudflare — site e API respondem
  // 403 "Just a moment..." — e precisaria de navegador real, como o STJ.
  api_publica_trf1: {
    sigla: 'TRF1',
    primeiroGrau: 'https://pje1g-consultapublica.trf1.jus.br/consultapublica/api/v1',
    segundoGrau:  null,
  },
  // TJMT (conferido em 01/12/2026): portal próprio com outra API, que cobre
  // os dois graus — implementação em lib/fonte-tjmt.js.
  api_publica_tjmt: {
    sigla: 'TJMT',
    formato: 'tjmt',
    primeiroGrau: TJMT_API,
    segundoGrau:  TJMT_API,
  },
  // STF (conferido em 02/12/2026): portal aberto, andamento só com data —
  // implementação e limitação em lib/fonte-stf.js. Tribunal de instância única
  // (número termina em .0000): a mesma fonte vale para qualquer "grau".
  api_publica_stf: {
    sigla: 'STF',
    formato: 'stf',
    primeiroGrau: STF_PORTAL,
    segundoGrau:  STF_PORTAL,
  },
  // TJSP (conferido em 07/12/2026): e-SAJ aberto, 1º e 2º grau — implementação
  // e limitações em lib/fonte-esaj.js. O eproc do TJSP bloqueia robô: processo
  // migrado para lá fica com o DataJud. Site mais lento e mais requisições por
  // processo: pausa maior entre processos.
  // liberarCom: o worker só inclui com ESAJ_TJSP=1 no .env (ou --so=TJSP) — a
  // 1ª gravação é feita à mão, em --silencioso (ver scripts/worker-pje/LEIA-ME.md).
  api_publica_tjsp: {
    sigla: 'TJSP',
    formato: 'esaj',
    liberarCom: 'ESAJ_TJSP',
    primeiroGrau: ESAJ_TJSP,
    segundoGrau:  ESAJ_TJSP,
    pausaMs: 1500,
  },
  // TJAL (conferido em 14/12/2026): e-SAJ antigo, sem captcha, andamentos já na página
  // do processo (1 requisição por processo) — mesmas limitações do TJSP (só data).
  // liberarCom: fonte nova — só entra com ESAJ_TJAL=1 no .env (ou --so=TJAL).
  api_publica_tjal: {
    sigla: 'TJAL',
    formato: 'esaj',
    liberarCom: 'ESAJ_TJAL',
    primeiroGrau: ESAJ_TJAL,
    segundoGrau:  ESAJ_TJAL,
    pausaMs: 1500,
  },
  // STJ (conferido em 14/12/2026): API JSON da consulta processual nova, fases com
  // data e hora — implementação em lib/fonte-stj.js. Instância única: a mesma fonte
  // vale para o número do STJ (.3.00.0000) e para o de origem de quem subiu.
  // liberarCom: fonte nova — só entra com FONTE_STJ=1 no .env (ou --so=STJ).
  api_publica_stj: {
    sigla: 'STJ',
    formato: 'stj',
    liberarCom: 'FONTE_STJ',
    primeiroGrau: STJ_API,
    segundoGrau:  STJ_API,
    pausaMs: 500,
  },
};

const ESPERA_MS   = 20000;
const POR_PAGINA  = 15;   // fixo na API

async function getJson(url) {
  const r = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(ESPERA_MS) });
  if (!r.ok) throw new Error(`PJe respondeu ${r.status} (${new URL(url).host})`);
  const json = await r.json();
  if (json.status && json.status !== 'ok') throw new Error(`PJe: ${json.messages?.join('; ') || json.status}`);
  return json;
}

// Máscara de CPF em lib/fonte-comum.js (usada também pelas outras fontes).
export { mascararCpf };

// "19/11/2026 02:58:43" → "2026-11-19T02:58:43" (hora de Brasília, sem fuso —
// mesmo formato textual que o resto do sistema compara em chaveMov).
export function dataPjeParaIso(s) {
  const m = String(s || '').match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  return `${m[3]}-${m[2]}-${m[1]}T${m[4] || '00'}:${m[5] || '00'}:${m[6] || '00'}`;
}

// Qual API consultar para este número (null = tribunal ou grau ainda sem fonte PJe).
export function apiPjeDoNumero(numero, indice) {
  const t = TRIBUNAIS_PJE[indice];
  if (!t) return null;
  const segundoGrau = /\.0000$/.test(String(numero || '').trim()) || String(numero || '').replace(/\D/g, '').endsWith('0000');
  const base = segundoGrau ? t.segundoGrau : t.primeiroGrau;
  if (!base) return null;
  return { sigla: t.sigla, base, grau: segundoGrau ? 2 : 1 };
}

// Busca o processo e os andamentos mais recentes.
// paginas: quantas páginas de 15 andamentos trazer (1 = os 15 mais recentes).
// ate ('AAAA-MM-DD', só e-SAJ): pode parar de paginar antes desse dia.
// registroSuperior (só STJ): o AREsp/REsp guardado no processo, para achar o certo.
// Devolve null se o processo não existe nesse grau/tribunal.
export async function buscarProcessoPje(numero, indice, { paginas = 1, ate = null, registroSuperior = null } = {}) {
  const api = apiPjeDoNumero(numero, indice);
  if (!api) throw new Error(`Tribunal sem fonte PJe configurada (${indice})`);
  if (TRIBUNAIS_PJE[indice].formato === 'tjmt') return buscarProcessoTjmt(numero);
  if (TRIBUNAIS_PJE[indice].formato === 'stf')  return buscarProcessoStf(numero);
  if (TRIBUNAIS_PJE[indice].formato === 'esaj') return buscarProcessoEsaj(numero, { paginas, ate, tribunal: TRIBUNAIS_PJE[indice].sigla });
  if (TRIBUNAIS_PJE[indice].formato === 'stj')  return buscarProcessoStj(numero, { registroSuperior });

  const busca = await getJson(`${api.base}/processos?numeroProcesso=${encodeURIComponent(numero)}&page=0`);
  const achado = (busca.result || [])[0];
  if (!achado) return null;

  const movimentos = [];
  let total = null;
  for (let p = 0; p < paginas; p++) {
    const pag = await getJson(`${api.base}/processos/${encodeURIComponent(achado.idProcesso)}/movimentacoes?page=${p}`);
    total = pag.pageInfo?.count ?? total;
    for (const m of pag.result || []) {
      if (m.movimentoExcluido) continue;
      const data = dataPjeParaIso(m.dataAtualizacao);
      if (!data || !m.movimento) continue;
      movimentos.push({ nome: mascararCpf(String(m.movimento).replace(/\s+/g, ' ').trim()), data });
    }
    if ((pag.result || []).length < POR_PAGINA) break;
  }

  return {
    fonte: `PJe ${api.sigla} ${api.grau}º grau`,
    numero: achado.numeroProcesso,
    classe: achado.classe || null,
    assunto: achado.assunto || null,
    ultimaMovimentacao: achado.ultimaMovimentacao || null,
    totalMovimentos: total,
    movimentos,   // mais recente primeiro
  };
}
