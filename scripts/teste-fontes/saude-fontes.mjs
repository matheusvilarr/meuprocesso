// Saúde das fontes de andamentos e publicações — rotina de teste diária.
//
// Para cada fonte, pega um processo REAL e recente no DJEN (nada fixo no código:
// número de processo de terceiro não fica gravado no repositório) e confere:
//   1. responde (sem erro, sem captcha/bloqueio novo);
//   2. o formato ainda é o esperado (consegue ler os andamentos);
//   3. os dados estão frescos (para o PJe/TJMT: o processo que teve publicação
//      no DJEN tem andamento a partir dessa data no tribunal);
//   4. o tempo de resposta.
// Sites de tribunal mudam sem aviso — é isso que esta rotina pega.
//
// Uso:  node scripts/teste-fontes/saude-fontes.mjs            (só mostra o relatório)
//       node scripts/teste-fontes/saude-fontes.mjs --alertar  (com o .env dos workers: registra no
//         histórico de execuções do painel e manda e-mail aos admins quando uma fonte falha)
// Ou:   scripts\teste-fontes\rodar.bat — roda os testes de regras e depois este.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { buscarProcessoPje } from '../../lib/fonte-pje.js';
import { chaveDatajud } from '../../lib/sync-comum.js';

const PASTA = path.dirname(fileURLToPath(import.meta.url));
const ALERTAR = process.argv.includes('--alertar');
const LENTO_MS = 10000;
const diaBR = (n = 0) => new Date(Date.now() - 3 * 3600 * 1000 - n * 86400000).toISOString().slice(0, 10);

async function djen(params) {
  const q = new URLSearchParams({ dataDisponibilizacaoInicio: diaBR(10), dataDisponibilizacaoFim: diaBR(0), itensPorPagina: 50, pagina: 1, ...params });
  const r = await fetch(`https://comunicaapi.pje.jus.br/api/v1/comunicacao?${q}`, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`DJEN respondeu ${r.status}`);
  return (await r.json()).items || [];
}

// Processos recentes do DJEN de um tribunal (com a data da publicação), filtrados.
async function candidatos(sigla, filtro = () => true, max = 4) {
  const vistos = new Map();
  // Até 4 páginas: numa segunda cedo as 50 mais recentes do TJDFT podem ser todas de 1º grau.
  for (let pagina = 1; pagina <= 4 && !vistos.size; pagina++) {
    const itens = await djen({ siglaTribunal: sigla, pagina });
    for (const i of itens) {
      const n = i.numeroprocessocommascara;
      if (n && filtro(n) && !vistos.has(n)) vistos.set(n, i.data_disponibilizacao);
    }
    if (itens.length < 50) break;
  }
  return [...vistos].slice(0, max).map(([numero, publicadoEm]) => ({ numero, publicadoEm }));
}

// .env dos workers (se houver): carregado já aqui porque o teste do TJSP lê a base.
const envPath = [path.join(PASTA, '..', 'worker-djen', '.env'), path.join(PASTA, '..', 'worker-pje', '.env')].find(p => fs.existsSync(p));
if (envPath) for (const [k, v] of Object.entries(parseEnv(fs.readFileSync(envPath, 'utf8').replace(/^﻿/, '')))) if (v) process.env[k] = v;

const resultados = [];
function registrar(fonte, nivel, detalhe, ms) {
  resultados.push({ fonte, nivel, detalhe, ms });
  const icone = { ok: '✔', atencao: '!', falha: '✖' }[nivel];
  console.log(`${icone} ${fonte.padEnd(22)} ${String(ms ?? '').padStart(6)}ms  ${detalhe}`);
}

async function medir(fonte, fn, lentoMs = LENTO_MS) {
  const t0 = Date.now();
  try {
    const { nivel, detalhe } = await fn();
    const ms = Date.now() - t0;
    registrar(fonte, nivel === 'ok' && ms > lentoMs ? 'atencao' : nivel, ms > lentoMs ? `${detalhe} (lento)` : detalhe, ms);
  } catch (e) {
    registrar(fonte, 'falha', String(e.message || e).slice(0, 200), Date.now() - t0);
  }
}

// ── Fontes ────────────────────────────────────────────────────────────────────

await medir('DJEN', async () => {
  const itens = await djen({ siglaTribunal: 'TJDFT', dataDisponibilizacaoInicio: diaBR(5) });
  if (!itens.length) return { nivel: 'atencao', detalhe: 'nenhuma publicação do TJDFT nos últimos 5 dias (feriado? DJEN parado?)' };
  const ultima = itens.map(i => i.data_disponibilizacao).sort().pop();
  if (!('destinatarioadvogados' in itens[0]) || !('link' in itens[0])) return { nivel: 'falha', detalhe: 'formato mudou: faltam campos que o robô lê' };
  return { nivel: 'ok', detalhe: `${itens.length} publicação(ões), a mais recente de ${ultima}` };
});

await medir('DataJud', async () => {
  const r = await fetch('https://api-publica.datajud.cnj.jus.br/api_publica_tjdft/_search', {
    method: 'POST', signal: AbortSignal.timeout(70000),
    headers: { Authorization: `APIKey ${chaveDatajud()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ size: 1, track_total_hits: false, query: { range: { dataHoraUltimaAtualizacao: { gte: 'now-7d' } } }, _source: ['dataHoraUltimaAtualizacao'] }),
  });
  const t = await r.text();
  if (r.status === 429 || /rejected_execution/.test(t)) return { nivel: 'falha', detalhe: `sobrecarregado (HTTP ${r.status}, fila cheia)` };
  // 12/2026: o CNJ invalidou a chave pública sem aviso — o robô inteiro para com 401.
  if (r.status === 401 && /invalidated/.test(t)) return { nivel: 'falha', detalhe: 'HTTP 401: o CNJ invalidou a chave pública da API. Pegar a nova na wiki do DataJud (datajud-wiki.cnj.jus.br/api-publica/acesso) e trocar DATAJUD_API_KEY na Vercel e nos .env' };
  if (!r.ok) return { nivel: 'falha', detalhe: `HTTP ${r.status}` };
  const j = JSON.parse(t);
  if (j.timed_out || j._shards?.failed > 0) return { nivel: 'falha', detalhe: 'resposta pela metade (shards com falha)' };
  if (!(j.hits?.hits || []).length) return { nivel: 'falha', detalhe: 'responde, mas sem nenhum dado novo do TJDFT nos últimos 7 dias (CNJ não está recebendo dados)' };
  return { nivel: 'ok', detalhe: `dado mais recente: ${j.hits.hits[0]._source.dataHoraUltimaAtualizacao}` };
});

// Fonte direta do tribunal: o processo que saiu no DJEN tem andamento a partir dessa data?
// `toleranciaDias`: atraso normal da fonte em relação ao DJEN. Medido em 02/12/2026:
// PJe do TJDFT/TRF1 tem o andamento no mesmo dia; o portal do TJMT fica 5 a 11 dias corridos atrás (até ~8 úteis)
// (10 processos com publicação em 02/12: o andamento mais recente era de 27/11 ou antes).
// Dias úteis entre as datas (sem sábado e domingo): andamento de sexta lido na segunda = 1 dia,
// não 3 — senão toda segunda-feira vira "atenção". Feriados não entram (margem da tolerância).
function diasUteisEntre(de, ate) {
  let d = Date.parse(de.slice(0, 10) + 'T12:00:00Z'), n = 0;
  const fim = Date.parse(ate.slice(0, 10) + 'T12:00:00Z');
  while (d < fim) { d += 86400000; const s = new Date(d).getUTCDay(); if (s !== 0 && s !== 6) n++; }
  return n;
}

async function fonteTribunal(fonte, sigla, indice, filtro, toleranciaDias = 2, lentoMs = LENTO_MS, maxCandidatos = 4) {
  await medir(fonte, async () => {
    const lista = await candidatos(sigla, filtro, maxCandidatos);
    if (!lista.length) return { nivel: 'atencao', detalhe: `sem processo do ${sigla} no DJEN para testar` };
    let lidos = 0, melhor = null;
    for (const c of lista) {
      const p = await buscarProcessoPje(c.numero, indice);
      if (!p || !p.movimentos.length) continue;
      lidos++;
      const maisRecente = p.movimentos[0].data.slice(0, 10);
      const atraso = diasUteisEntre(maisRecente, c.publicadoEm);
      if (!melhor || atraso < melhor.atraso) melhor = { atraso, maisRecente, publicadoEm: c.publicadoEm, total: p.movimentos.length };
      if (atraso <= toleranciaDias) break;
    }
    if (!lidos) return { nivel: 'falha', detalhe: `nenhum de ${lista.length} processo(s) testado(s) voltou com andamentos — fonte fora do ar ou formato mudou` };
    const txt = `${lidos} processo(s) lido(s); andamento mais recente ${melhor.maisRecente} para publicação de ${melhor.publicadoEm} no DJEN`;
    return melhor.atraso <= toleranciaDias
      ? { nivel: 'ok', detalhe: txt }
      : { nivel: 'atencao', detalhe: `${txt} — ${melhor.atraso} dia(s) útil(eis) de atraso (normal até ${toleranciaDias})` };
  }, lentoMs);
}

await fonteTribunal('PJe TJDFT 1º grau', 'TJDFT', 'api_publica_tjdft', n => !/\.0000$/.test(n));
await fonteTribunal('PJe TJDFT 2º grau', 'TJDFT', 'api_publica_tjdft', n => /\.0000$/.test(n));
await fonteTribunal('PJe TRF1 1º grau',  'TRF1',  'api_publica_trf1',  n => !/\.0000$/.test(n));
await fonteTribunal('TJMT',              'TJMT',  'api_publica_tjmt',  () => true, 10);
// STJ (lib/fonte-stj.js): em 14/12/2026, 7 de 8 processos do DJEN tinham fase do mesmo dia.
// Até 10 candidatos: em 22/12/2026 os 4 mais recentes do DJEN eram segredo de justiça (HDE, APn) ou não
// existiam na consulta — o leitor os deixa de fora e o teste acusava "fonte fora do ar" sem estar.
await fonteTribunal('STJ (andamentos)',  'STJ',   'api_publica_stj',   () => true, 1, LENTO_MS, 10);
// e-SAJ do TJAL (lib/fonte-esaj.js): em 14/12/2026 a maioria tinha andamento do mesmo dia da publicação;
// 2 a 6s por processo (página com o histórico todo) — "lento" só acima de 60s.
await fonteTribunal('e-SAJ TJAL 1º grau', 'TJAL', 'api_publica_tjal', n => !/\.0000$/.test(n), 2, 60000);
// e-SAJ do TJSP: não dá para usar o DJEN — o processo migrado ao eproc mantém o número e
// segue publicando lá, então os números recentes do DJEN quase nunca estão ativos no e-SAJ
// (medido em 07/12/2026). Usa os processos do TJSP da própria base (precisa do .env), os mais
// ativos no e-SAJ primeiro, e confere: responde, lê o formato, e o andamento mais recente
// entre eles é recente. Número começado em 4 nasceu no eproc (não está no e-SAJ).
// 2º grau anda mais devagar (relator, pauta): tolerância maior. Tempo: vários processos com
// pausa de propósito entre as requisições — "lento" só acima de 60s.
async function esajTjsp(fonte, segundoGrau, toleranciaDias) {
  await medir(fonte, async () => {
    if (!process.env.SUPABASE_SERVICE_KEY) return { nivel: 'atencao', detalhe: 'sem o .env dos workers não dá para escolher processos do TJSP para testar' };
    const { createClient } = await import('@supabase/supabase-js');
    const { ehMovDJEN, ehMovPJe, parsarData } = await import('../../lib/sync-comum.js');
    const sb = createClient('https://ctsjhsdblallguftycqs.supabase.co', process.env.SUPABASE_SERVICE_KEY);
    const { data, error } = await sb.from('processos').select('numero, movimentos_recentes')
      .eq('datajud_index', 'api_publica_tjsp').neq('status', 'Arquivado').limit(1000);
    if (error) throw new Error(`base: ${error.message}`);
    const ultimo = (p, f) => (p.movimentos_recentes || []).filter(f).map(m => String(parsarData(m.data) || '').slice(0, 10)).sort().pop() || '';
    const lista = [...new Map((data || [])
      .filter(p => /\.0000$/.test(p.numero) === segundoGrau && !/^4/.test(p.numero))
      .map(p => [p.numero, `${ultimo(p, ehMovPJe)}|${ultimo(p, m => !ehMovDJEN(m))}`])).entries()]
      .sort((a, b) => b[1].localeCompare(a[1])).slice(0, 6).map(([numero]) => numero);
    if (!lista.length) return { nivel: 'atencao', detalhe: 'nenhum processo do TJSP na base para testar' };
    let lidos = 0, maisRecente = '';
    for (const numero of lista) {
      const p = await buscarProcessoPje(numero, 'api_publica_tjsp');
      if (!p || p.migrado || !p.movimentos.length) continue;   // sigiloso, não existe ou migrado
      lidos++;
      if (p.movimentos[0].data.slice(0, 10) > maisRecente) maisRecente = p.movimentos[0].data.slice(0, 10);
      if (diasUteisEntre(maisRecente, diaBR(0)) <= 2) break;
    }
    if (!lidos) return { nivel: 'atencao', detalhe: `os ${lista.length} processo(s) testado(s) são sigilosos, não existem ou migraram ao eproc` };
    const atraso = diasUteisEntre(maisRecente, diaBR(0));
    const txt = `${lidos} processo(s) lido(s); andamento mais recente ${maisRecente}`;
    return atraso <= toleranciaDias ? { nivel: 'ok', detalhe: txt } : { nivel: 'atencao', detalhe: `${txt} — ${atraso} dia(s) útil(eis) sem andamento nos mais ativos (normal até ${toleranciaDias})` };
  }, 60000);
}
await esajTjsp('e-SAJ TJSP 1º grau', false, 5);
await esajTjsp('e-SAJ TJSP 2º grau', true, 10);

// STF: não publica no DJEN (tem DJe próprio), então não dá pra tirar um processo recente
// de lá. Usa uma ação pública histórica e encerrada (ADI 4277, julgada em 2011) só para
// conferir que o portal responde e que o formato ainda é lido — o frescor não se aplica.
await medir('STF', async () => {
  const p = await buscarProcessoPje('0006667-55.2009.0.01.0000', 'api_publica_stf');
  if (!p) return { nivel: 'falha', detalhe: 'busca por número único não achou a ADI 4277 — portal ou busca mudaram' };
  if (p.movimentos.length < 100) return { nivel: 'falha', detalhe: `só ${p.movimentos.length} andamento(s) lidos da ADI 4277 (eram 116) — formato do HTML mudou?` };
  return { nivel: 'ok', detalhe: `${p.registro || 'ADI 4277'}: ${p.movimentos.length} andamento(s) lidos (formato ok; frescor não se aplica)` };
});

// STJ (fila de conversão, scripts/fila_stj): a consulta antiga foi desativada em 12/2026 sem
// ninguém perceber — a fila parou de converter. O DJEN traz, de cada publicação do STJ, o
// número único e o cabeçalho "AREsp 3391153/RS": refaz o caminho do worker (classe+número →
// número único, ?cn=) e o do link do dashboard (?nu=), e confere um contra o outro.
const STJ_API = 'https://consulta-processo.web.stj.jus.br/api/consulta-processual-externa-service/processo/buscar';
async function buscarStj(corpo) {
  const r = await fetch(STJ_API, {
    method: 'POST', signal: AbortSignal.timeout(20000),
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Origin: 'https://consulta-processo.web.stj.jus.br', Referer: 'https://consulta-processo.web.stj.jus.br/' },
    body: JSON.stringify({ pa: '0', ...corpo }),
  });
  if (!r.ok) throw new Error(`API do STJ respondeu HTTP ${r.status}`);
  if (!/json/.test(r.headers.get('content-type') || '')) throw new Error(`API do STJ respondeu ${r.headers.get('content-type')} em vez de JSON (endereço mudou ou bloqueio)`);
  return await r.json();
}
await medir('STJ (conversão)', async () => {
  const itens = [];
  for (let pagina = 1; pagina <= 3 && itens.length < 4; pagina++) {
    for (const i of await djen({ siglaTribunal: 'STJ', dataDisponibilizacaoInicio: diaBR(5), pagina })) {
      const m = /<b>\s*(A?REsp)\s+(\d+)\s*\//i.exec(i.texto || '');
      if (m && i.numero_processo?.length === 20 && itens.length < 4) itens.push({ classe: m[1], numero: Number(m[2]), cnj: i.numero_processo });
    }
  }
  if (!itens.length) return { nivel: 'atencao', detalhe: 'sem AREsp/REsp no DJEN dos últimos 5 dias para testar' };
  let achados = 0;
  for (const c of itens) {
    const lista = await buscarStj({ cn: `${c.classe}${c.numero}`.toUpperCase() });
    if (!Array.isArray(lista)) throw new Error('formato mudou: a busca não devolveu uma lista');
    const p = lista.find(x => String(x.codigoClasse).toLowerCase() === c.classe.toLowerCase() && x.numeroClasse === c.numero);
    if (!p) continue;
    achados++;
    if (String(p.numeroUnico || '').replace(/\D/g, '') !== c.cnj) continue;
    const porNu = await buscarStj({ nu: c.cnj });
    if (!porNu.some(x => x.numeroClasse === c.numero)) return { nivel: 'atencao', detalhe: `${c.classe} ${c.numero} converte, mas a busca pelo número único (link do dashboard) não acha` };
    return { nivel: 'ok', detalhe: `${c.classe} ${c.numero} → número único confere com o DJEN (conversão e link ok)` };
  }
  return achados
    ? { nivel: 'atencao', detalhe: `${achados} processo(s) achado(s), mas o número único do STJ difere do DJEN — conferir` }
    : { nivel: 'falha', detalhe: `nenhum de ${itens.length} AREsp/REsp do DJEN foi achado na API do STJ — busca ou formato mudaram` };
});

// ── Resumo, histórico e alerta ────────────────────────────────────────────────

const falhas = resultados.filter(r => r.nivel === 'falha');
const atencao = resultados.filter(r => r.nivel === 'atencao');
console.log(`\n${resultados.length} fonte(s): ${resultados.length - falhas.length - atencao.length} ok, ${atencao.length} com atenção, ${falhas.length} com falha.`);

if (ALERTAR) {
  if (!envPath) {
    console.log('(--alertar: sem .env dos workers — nada registrado nem enviado)');
  } else {
    delete process.env.VERCEL; delete process.env.CRON_SECRET;
    process.env.VERCEL_REGION = 'worker-local';
    const { createClient } = await import('@supabase/supabase-js');
    const { abrirExecucao, fecharExecucao, alertarAdmins } = await import('../../lib/sync-comum.js');
    const admin = createClient('https://ctsjhsdblallguftycqs.supabase.co', process.env.SUPABASE_SERVICE_KEY);
    const id = await abrirExecucao(admin, 'teste-fontes');
    await fecharExecucao(admin, id, {
      inicioMs: Date.now() - resultados.reduce((s, r) => s + (r.ms || 0), 0),
      processados: resultados.length,
      resultados: Object.fromEntries(resultados.map(r => [r.fonte, `${r.nivel}: ${r.detalhe}`])),
      erro: falhas.length ? `${falhas.length} fonte(s) com falha: ${falhas.map(f => f.fonte).join(', ')}` : null,
    });
    // 1 e-mail por fonte por dia (trava em notif_log), só para falha — "atenção" fica no histórico.
    for (const f of falhas) {
      await alertarAdmins(admin, `fonte-${f.fonte.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, `Fonte de dados com problema: ${f.fonte}`,
        `A rotina de teste diária encontrou um problema na fonte "${f.fonte}": ${f.detalhe}. Os andamentos/publicações que vêm dela podem não estar atualizando.`);
    }
    console.log('(registrado no histórico de execuções do painel' + (falhas.length ? ' e admins avisados por e-mail' : '') + ')');
  }
}
process.exit(falhas.length ? 1 : 0);
