// Fonte de andamentos: consulta processual do STJ (API JSON por trás do site).
//
// A consulta nova (consulta-processo.web.stj.jus.br, 12/2026) é um app Angular
// que lê uma API JSON aberta — sem login nem captcha; as páginas do site ficam
// atrás do Cloudflare, a /api não. Conferido em 14/12/2026:
//   POST /processo/buscar {"pa":"0","nu":"<20 dígitos>"} → lista; [] = não existe.
//        (também {"cn":"AREsp 3254978"}: é o que a fila STJ usa para converter)
//   GET  /fase-processo-externa/{numeroRegistro} → todas as fases, da mais
//        recente para a mais antiga, com data E hora (dataHoraFaseProc).
// O número único que a busca aceita é o do processo na base: o do próprio STJ
// (".3.00.0000", índice api_publica_stj) ou o de origem (processo que subiu de
// um TJ e tem o AREsp/REsp guardado em numero_registro_superior).
//
// Mesmo formato de saída de lib/fonte-pje.js → buscarProcessoPje.

import { mascararCpf } from './fonte-comum.js';

export const STJ_API = 'https://consulta-processo.web.stj.jus.br/api/consulta-processual-externa-service';
const CABECALHOS = {
  Accept: 'application/json',
  Origin: 'https://consulta-processo.web.stj.jus.br',
  Referer: 'https://consulta-processo.web.stj.jus.br/',
};

async function pedir(caminho, corpo) {
  const r = await fetch(`${STJ_API}${caminho}`, {
    method: corpo ? 'POST' : 'GET',
    headers: corpo ? { ...CABECALHOS, 'Content-Type': 'application/json' } : CABECALHOS,
    body: corpo ? JSON.stringify(corpo) : undefined,
    signal: AbortSignal.timeout(25000),
  });
  // O Cloudflare do site passar a barrar a /api: sai da rodada sem insistir (nada é contornado).
  if (!/json/.test(r.headers.get('content-type') || '')) {
    throw Object.assign(new Error(`STJ respondeu ${r.status} sem JSON (bloqueio ou mudança no site) — rodada interrompida`), { parar: true });
  }
  if (!r.ok) throw new Error(`STJ respondeu ${r.status}`);
  return r.json();
}

// [2026, 12, 11, 5, 52, 12] → "2026-12-11T05:52:12" (hora de Brasília, como o site mostra)
export function dataStjParaIso(v) {
  if (!Array.isArray(v) || v.length < 3) return null;
  const [a, m, d, h = 0, mi = 0, s = 0] = v.map(Number);
  if (![a, m, d, h, mi, s].every(Number.isFinite)) return null;
  const p = n => String(n).padStart(2, '0');
  return `${a}-${p(m)}-${p(d)}T${p(h)}:${p(mi)}:${p(s)}`;
}

// Lê as fases da resposta da API (exportada para teste, sem rede).
export function lerFasesStj(fases) {
  const movimentos = [];
  for (const f of Array.isArray(fases) ? fases : []) {
    const data = dataStjParaIso(f?.dataHoraFaseProc);
    const nome = String(f?.textoFase || '').replace(/\s+/g, ' ').trim();
    if (!data || !nome) continue;
    movimentos.push({ nome: mascararCpf(nome.slice(0, 500)), data });
  }
  return movimentos.sort((a, b) => b.data.localeCompare(a.data));   // mais recente primeiro
}

// Qual dos processos achados é o nosso. Mais de um com o mesmo número único só se
// resolve pelo AREsp/REsp guardado — sem ele, melhor não gravar nada que gravar o errado.
export function escolherProcessoStj(lista, registroSuperior) {
  const m = /^\s*(\S+)\s+(\d+)/.exec(String(registroSuperior || ''));
  if (m) {
    const certo = lista.find(p => String(p.codigoClasse).toLowerCase() === m[1].toLowerCase() && Number(p.numeroClasse) === Number(m[2]));
    if (certo) return certo;
  }
  return lista.length === 1 ? lista[0] : null;
}

export async function buscarProcessoStj(numero, { registroSuperior = null } = {}) {
  const digitos = String(numero || '').replace(/\D/g, '');
  let lista = digitos.length === 20 ? await pedir('/processo/buscar', { pa: '0', nu: digitos }) : [];
  // Número único que o STJ não acha, mas com o AREsp/REsp guardado: tenta por ele.
  if (!lista.length && /^\s*a?resp\s+\d+/i.test(registroSuperior || '')) {
    const [classe, num] = registroSuperior.trim().split(/\s+/);
    lista = await pedir('/processo/buscar', { pa: '0', cn: `${classe}${num}`.toUpperCase() });
  }
  const p = escolherProcessoStj(Array.isArray(lista) ? lista : [], registroSuperior);
  // Segredo de justiça: fica de fora (as fases não são públicas).
  if (!p || p.segredoJustica || p.visualizacaoRestrita) return null;

  const movimentos = lerFasesStj(await pedir(`/fase-processo-externa/${encodeURIComponent(p.numeroRegistro)}`));
  return {
    fonte: 'STJ (consulta processual)',
    numero: digitos,
    classe: null,
    registro: `${p.codigoClasse} ${p.numeroClasse}`,   // "AREsp 3254978"
    assunto: null,
    ultimaMovimentacao: movimentos[0]?.nome || null,
    totalMovimentos: movimentos.length,
    movimentos,
  };
}
