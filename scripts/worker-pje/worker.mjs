// Worker local do PJe — traz os andamentos direto da consulta pública do
// tribunal (lib/fonte-pje.js), sem depender do DataJud.
//
// Por que existe: na pane de nov/2026 o DataJud do CNJ ficou semanas sem
// dados novos. A consulta pública do PJe do TJDFT tem uma API JSON aberta
// (a mesma que o site usa) que respondia em ~0,2s com andamentos do dia
// anterior. Ver "Fontes de dados" no painel admin.
//
// SIMULA POR PADRÃO: lista o que mudaria em cada processo e não grava nada.
// Gravação só com PJE_GRAVAR=1 no .env (ou --gravar), depois de revisar a
// simulação. Regras de gravação em lib/sync-comum.js → montarNovidadesPje:
// soma os andamentos (marcados _fonte 'pje') sem apagar nada; "Novo" só para
// o que é mais recente que o último andamento salvo; publicação do PJe é
// rotina (o aviso vem do DJEN); CPF mascarado.
//
// Uso: rodar.bat (duplo-clique) ou `node scripts/worker-pje/worker.mjs [--gravar]`.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';
import { createClient } from '@supabase/supabase-js';

const PASTA = path.dirname(fileURLToPath(import.meta.url));
const RAIZ  = path.resolve(PASTA, '..', '..');
const LOG   = path.join(PASTA, 'worker-pje.log');
const TRAVA = path.join(PASTA, '.rodando');
const SUPA_URL        = 'https://ctsjhsdblallguftycqs.supabase.co';
const ORCAMENTO_PADRAO_MS = 40 * 60 * 1000;   // por execução (rodada normal do TJSP: poucas páginas por processo)
const PAUSA_MS        = 400;              // entre processos — não sobrecarregar o tribunal
const FALHAS_PARAR    = 5;                // falhas seguidas = PJe fora do ar: para a rodada
const PAGINAS_PRIMEIRA = 7;               // 1ª vez num processo: até ~100 andamentos
const TRAVA_VELHA_MS  = 60 * 60 * 1000;

function log(msg) {
  const quando = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const linha = `[${quando}] ${msg}`;
  console.log(linha);
  try { fs.appendFileSync(LOG, linha + '\n'); } catch (_) {}
}
const dormir = ms => new Promise(r => setTimeout(r, ms));

// .env desta pasta; se não houver, o do worker do DJEN (mesmas chaves).
// Lido à mão por causa do BOM do Bloco de Notas (ver worker-djen).
const envPath = [path.join(PASTA, '.env'), path.join(PASTA, '..', 'worker-djen', '.env')].find(p => fs.existsSync(p));
if (!envPath) {
  log('ERRO: falta o .env (nesta pasta ou em scripts/worker-djen). Ver LEIA-ME.md.');
  process.exit(1);
}
const envTexto = fs.readFileSync(envPath, 'utf8').replace(/^﻿/, '');
for (const [k, v] of Object.entries(parseEnv(envTexto))) if (v) process.env[k] = v;
delete process.env.VERCEL;
delete process.env.CRON_SECRET;
process.env.VERCEL_REGION = 'worker-local';

if (!process.env.SUPABASE_SERVICE_KEY) {
  log('ERRO: SUPABASE_SERVICE_KEY vazia no .env.');
  process.exit(1);
}
// --simular vale mais que o PJE_GRAVAR=1 do .env (para testar fonte nova sem gravar).
const GRAVAR = !process.argv.includes('--simular') && (process.argv.includes('--gravar') || process.env.PJE_GRAVAR === '1');
// --so=TJSP,TJDFT: roda só esses tribunais (inclui os ainda não liberados no .env).
// --minutos=N: tempo máximo desta execução (a 1ª passada do TJSP pagina o histórico todo — ~60 min).
const ORCAMENTO_MS = (Number(process.argv.find(a => a.startsWith('--minutos='))?.slice(10)) || 0) * 60000 || ORCAMENTO_PADRAO_MS;
// --ver: uma linha por processo na tela (só na tela, não no log) — para acompanhar uma rodada aberta à mão.
const VER = process.argv.includes('--ver');
const SO = (process.argv.find(a => a.startsWith('--so='))?.slice(5) || '').toUpperCase().split(',').filter(Boolean);
// --silencioso: grava os andamentos no histórico sem "Novo" e sem e-mail. Usado uma vez,
// para pôr em dia o atraso da pane do DataJud (decisão de 07/12/2026: o advogado não
// recebe semanas de andamento de uma vez; dali em diante só avisa o que for posterior).
const SILENCIOSO = process.argv.includes('--silencioso');

if (fs.existsSync(TRAVA) && Date.now() - fs.statSync(TRAVA).mtimeMs < TRAVA_VELHA_MS) {
  log('Já tem uma execução em andamento — saindo.');
  process.exit(0);
}
fs.writeFileSync(TRAVA, String(process.pid));

const importar = rel => import(pathToFileURL(path.join(RAIZ, rel)).href);
let codigoSaida = 0;
try {
  // libs do projeto só depois do .env carregado (leem process.env)
  const { TRIBUNAIS_PJE, buscarProcessoPje, apiPjeDoNumero } = await importar('lib/fonte-pje.js');
  const { montarNovidadesPje, silenciarNovidadesPje, gravarComNovidades, ehMovPJe, ehMovDJEN, parsarData, chaveMov, tituloProcesso, CLASSES_STF,
          abrirExecucao, fecharExecucao, alertarAdmins } = await importar('lib/sync-comum.js');

  const admin   = createClient(SUPA_URL, process.env.SUPABASE_SERVICE_KEY);
  // Fonte nova (liberarCom) só entra liberada no .env ou pedida em --so=.
  const indices = Object.keys(TRIBUNAIS_PJE).filter(i => {
    const t = TRIBUNAIS_PJE[i];
    if (SO.length) return SO.includes(t.sigla);
    return !t.liberarCom || process.env[t.liberarCom] === '1';
  });
  if (!indices.length) throw new Error(`Nenhum tribunal para rodar (--so=${SO.join(',')})`);
  const inicio  = Date.now();
  log(`Iniciando — modo ${GRAVAR ? 'GRAVAÇÃO' : 'SIMULAÇÃO (nada é gravado)'}${SILENCIOSO ? ' SILENCIOSA (sem "Novo" e sem e-mail)' : ''} — tribunais: ${indices.map(i => TRIBUNAIS_PJE[i].sigla).join(', ')}`);

  // Fila: quem foi verificado há mais tempo primeiro (nunca verificado antes de todos).
  const CAMPOS = 'id, user_id, numero, nome, classe, created_at, datajud_index, numero_registro_superior, movimentos_recentes, notificacao_pendente, novos_movimentos';
  const lerTodos = async (filtrar) => {
    const linhas = [];
    for (let de = 0; ; de += 1000) {
      const { data, error } = await filtrar(admin.from('processos').select(CAMPOS))
        .not('numero', 'is', null).neq('status', 'Arquivado')
        .order('ultima_verificacao', { ascending: true, nullsFirst: true }).order('id')
        .range(de, de + 999);
      if (error) throw new Error(`Falha ao ler processos: ${error.message}`);
      linhas.push(...(data || []));
      if ((data || []).length < 1000) break;
    }
    return linhas;
  };
  // 1) processos do próprio tribunal da fonte (índice do DataJud).
  const processos = (await lerTodos(q => q.in('datajud_index', indices)))
    .map(p => ({ ...p, _indiceFonte: p.datajud_index, _marcaVerificado: true }));
  // 2) processos que SUBIRAM ao STF (número do STF registrado, ex.: "ARE 1570000"):
  //    o STF acha pelo número de origem. Consultar o STF NÃO marca como verificado —
  //    senão o processo sairia da fila do DataJud do tribunal de origem.
  if (indices.includes('api_publica_stf')) {
    const filtroStf = CLASSES_STF.map(c => `numero_registro_superior.like.${c} %`).join(',');
    for (const p of await lerTodos(q => q.or(filtroStf))) {
      if (p.datajud_index !== 'api_publica_stf') processos.push({ ...p, _indiceFonte: 'api_publica_stf', _marcaVerificado: false });
    }
  }
  // 3) idem para quem SUBIU ao STJ (AREsp/REsp guardado pela fila STJ): mesma regra do STF.
  if (indices.includes('api_publica_stj')) {
    for (const p of await lerTodos(q => q.or('numero_registro_superior.ilike.aresp %,numero_registro_superior.ilike.resp %'))) {
      if (p.datajud_index !== 'api_publica_stj') processos.push({ ...p, _indiceFonte: 'api_publica_stj', _marcaVerificado: false });
    }
  }
  // Intercala os tribunais (1 de cada por vez): o TJSP, mais lento e com centenas de
  // processos, não pode gastar o tempo da rodada antes dos outros.
  const porFonte = new Map();
  for (const p of processos) porFonte.set(p._indiceFonte, [...(porFonte.get(p._indiceFonte) || []), p]);
  const fila = [];
  for (let i = 0; fila.length < processos.length; i++) for (const l of porFonte.values()) if (l[i]) fila.push(l[i]);
  log(`${fila.length} consulta(s) na fila.`);

  const execId = GRAVAR ? await abrirExecucao(admin, 'pje') : null;
  const t = { semFonte: 0, consultados: 0, comInedito: 0, ineditos: 0, novos: 0, importantes: 0, naoEncontrados: 0, migrados: 0, falhas: 0, gravados: 0 };
  const relatorio = [];
  // Falhas contadas por tribunal: o que cair (ou pedir captcha) sai da rodada e os
  // outros seguem — com a fila intercalada, uma contagem única nunca chegaria a 5.
  const falhasSeguidas = {}, fontesFora = new Map();
  let parou = null;
  const agora = () => new Date().toISOString();

  // Progresso no log a cada 50 processos (o resumo só sai no fim; a rodada do TJSP leva ~30 min).
  let vistos = 0;
  const progresso = () => {
    const min = Math.round((Date.now() - inicio) / 60000);
    if (VER) console.log('');
    log(`Progresso: ${vistos}/${fila.length} — ${t.consultados} consultado(s), ${t.comInedito} com andamento inédito, ` +
      `${t.naoEncontrados} não encontrado(s), ${t.falhas} falha(s) — ${min} min`);
  };

  const ver = (proc, msg) => {
    if (VER) console.log(`  [${vistos}/${fila.length}] ${TRIBUNAIS_PJE[proc._indiceFonte].sigla} ${proc.numero}: ${msg}`);
  };

  for (const proc of fila) {
    if (vistos && vistos % 50 === 0) progresso();
    vistos++;
    if (Date.now() - inicio > ORCAMENTO_MS) { parou = 'tempo'; break; }
    // Grau sem fonte (ex.: 2º grau do TRF1, atrás do Cloudflare): fica com o DataJud.
    if (!apiPjeDoNumero(proc.numero, proc._indiceFonte)) { t.semFonte++; continue; }
    if (fontesFora.has(proc._indiceFonte)) continue;
    const pausa = TRIBUNAIS_PJE[proc._indiceFonte].pausaMs ?? PAUSA_MS;
    try {
      const pjeSalvos = (proc.movimentos_recentes || []).filter(ehMovPJe);
      // e-SAJ pagina de 5 em 5: para ao passar do último dia já salvo.
      const ate = (proc.movimentos_recentes || []).filter(m => !ehMovDJEN(m))
        .map(m => String(parsarData(m.data) || '').slice(0, 10)).filter(Boolean).sort().pop() || null;
      const registroSuperior = proc.numero_registro_superior;
      let p = await buscarProcessoPje(proc.numero, proc._indiceFonte, { paginas: pjeSalvos.length ? 1 : PAGINAS_PRIMEIRA, ate, registroSuperior });
      t.consultados++;
      falhasSeguidas[proc._indiceFonte] = 0;
      // Não achou, ou achou sem nenhum andamento visível (processo sigiloso, recém-
      // distribuído): não marca como verificado — "verificado sem dado" foi o que
      // escondeu a pane do DataJud. Fica com as outras fontes.
      if (!p || !p.movimentos.length) { t.naoEncontrados++; ver(proc, 'não encontrado (sigiloso, nasceu no eproc ou sem andamento)'); await dormir(pausa); continue; }
      // Muita coisa nova desde a última passada (nenhum dos 15 mais recentes conhecido): busca mais.
      const conhecidas = new Set(pjeSalvos.map(chaveMov));
      if (pjeSalvos.length && p.movimentos.length && p.movimentos.every(m => !conhecidas.has(chaveMov(m)))) {
        p = await buscarProcessoPje(proc.numero, proc._indiceFonte, { paginas: PAGINAS_PRIMEIRA, ate, registroSuperior }) || p;
      }
      // Migrado do e-SAJ para o eproc do TJSP: grava o que o e-SAJ tem (inclusive o
      // aviso de migração), mas não marca verificado — dali em diante só o DataJud.
      if (p.migrado) t.migrados++;
      const marcaVerificado = proc._marcaVerificado && !p.migrado;
      const opcoes = { soData: !!p.soData };

      const r = montarNovidadesPje(proc, p.movimentos, undefined, opcoes);
      const completar = (proc.nome && proc.nome === proc.numero && p.classe)
        ? { nome: tituloProcesso(p.classe), classe: tituloProcesso(p.classe) } : {};
      if (r.ineditos) {
        t.comInedito++; t.ineditos += r.ineditos; t.novos += r.novos.length; t.importantes += r.importantes.length;
        const rotulo = proc._indiceFonte !== proc.datajud_index
          ? `${proc.numero} (no ${TRIBUNAIS_PJE[proc._indiceFonte].sigla}: ${proc.numero_registro_superior})` : proc.numero;
        relatorio.push(`${rotulo}: ${r.ineditos} andamento(s) inédito(s), ${r.novos.length} novidade(s)` +
          (r.importantes.length ? ` — AVISA: ${r.importantes.map(m => m.nome).join(' | ')}` : ''));
      }

      if (GRAVAR) {
        const verificado = marcaVerificado
          ? { ultima_verificacao: agora(), sync_ultima_tentativa: agora(), sync_falhas: 0, sync_ultimo_erro: null, ...completar }
          : { ...completar };
        if (r.upd) {
          // Relê o processo na hora e monta de novo (não desfaz um "lido" — ver gravarComNovidades).
          const g = await gravarComNovidades(admin, proc.id, fresco => {
            let m = montarNovidadesPje({ ...proc, ...fresco }, p.movimentos, undefined, opcoes);
            if (SILENCIOSO) m = silenciarNovidadesPje(m);
            const upd = { ...(m.upd || {}), ...verificado };
            return { ...m, upd: Object.keys(upd).length ? upd : null };
          });
          if (g.gravado) t.gravados++;
          ver(proc, `${r.ineditos} andamento(s) novo(s) no histórico${SILENCIOSO ? ' (silencioso)' : `, ${r.importantes.length} com aviso`}${p.migrado ? ' — migrado ao eproc' : ''}${g.gravado ? ' ✔ gravado' : ''}`);
        } else if (Object.keys(verificado).length) {
          // Sem andamento inédito: só marca a verificação (consulta só ao STF não marca nada).
          const { error } = await admin.from('processos').update(verificado).eq('id', proc.id);
          if (error) throw new Error(`Falha ao gravar: ${error.message}`);
          ver(proc, `nada novo${p.migrado ? ' — migrado ao eproc' : ''}`);
        }
      } else ver(proc, (r.ineditos ? `${r.ineditos} andamento(s) novo(s), ${r.importantes.length} com aviso (simulação)` : 'nada novo') + (p.migrado ? ' — migrado ao eproc' : ''));
    } catch (e) {
      t.falhas++;
      relatorio.push(`${proc.numero}: ERRO — ${String(e.message || e).slice(0, 200)}`);
      ver(proc, `ERRO — ${String(e.message || e).slice(0, 120)}`);
      // Site pediu captcha / verificação de robô: o tribunal sai da rodada na hora, sem insistir.
      const sigla = TRIBUNAIS_PJE[proc._indiceFonte].sigla;
      falhasSeguidas[proc._indiceFonte] = (falhasSeguidas[proc._indiceFonte] || 0) + 1;
      if (e.parar) fontesFora.set(proc._indiceFonte, `${sigla}: ${e.message}`);
      else if (falhasSeguidas[proc._indiceFonte] >= FALHAS_PARAR) fontesFora.set(proc._indiceFonte, `${sigla} falhou ${FALHAS_PARAR} vezes seguidas: ${e.message}`);
    }
    await dormir(pausa);
  }
  if (fontesFora.size) parou = [...fontesFora.values()].join(' | ') + (parou === 'tempo' ? ' (e acabou o tempo da rodada)' : '');

  const resumo = `${t.consultados} consultado(s)${t.semFonte ? ` (+${t.semFonte} em grau sem fonte PJe, ficam com o DataJud)` : ''}, ${t.naoEncontrados} não encontrado(s) no PJe${t.migrados ? `, ${t.migrados} migrado(s) ao eproc` : ''}, ${t.comInedito} com andamento inédito ` +
    (SILENCIOSO
      ? `(${t.ineditos} andamento(s) no histórico; sem o silencioso seriam ${t.novos} novidade(s), ${t.importantes} com aviso), ${t.falhas} falha(s)`
      : `(${t.ineditos} andamento(s), ${t.novos} novidade(s), ${t.importantes} com aviso), ${t.falhas} falha(s)`) +
    (GRAVAR ? `, ${t.gravados} gravado(s)` : '') + (SILENCIOSO ? ' — SILENCIOSO: ninguém foi avisado' : '') + (parou ? ` — PAROU: ${parou}` : '') +
    ` em ${Math.round((Date.now() - inicio) / 1000)}s`;
  log((GRAVAR ? 'Pronto: ' : 'SIMULAÇÃO pronta (nada foi gravado): ') + resumo);

  const diaBR = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
  const arquivo = path.join(PASTA, `${GRAVAR ? 'gravacao' : 'simulacao'}-${diaBR}.txt`);
  fs.writeFileSync(arquivo, [resumo, '', ...relatorio].join('\n'));
  log(`Detalhe por processo em ${path.basename(arquivo)}`);

  if (GRAVAR) {
    await fecharExecucao(admin, execId, {
      inicioMs: inicio, fila: processos.length, processados: t.consultados,
      resultados: { ...t }, erro: parou && parou !== 'tempo' ? parou : null,
    });
    if (parou && parou !== 'tempo') {
      await alertarAdmins(admin, 'pje', 'PJe (consulta pública) sem responder',
        `O worker do PJe parou de consultar: ${parou}. Os andamentos desse(s) tribunal(is) não foram atualizados nesta rodada (os demais seguiram normalmente).`);
    }
    // Andamento importante: e-mail na hora (mesmo disparo do worker do DJEN).
    if (t.importantes && !SILENCIOSO && process.env.STJ_FILA_SECRET) {
      try {
        const r = await fetch('https://www.meuprocesso.app.br/api/cron/verificar-atualizacoes?tipo=instant', {
          headers: { Authorization: `Bearer ${process.env.STJ_FILA_SECRET}` }, signal: AbortSignal.timeout(15000),
        });
        if (!r.ok) log(`Aviso: e-mail instantâneo respondeu ${r.status} — vai no resumo da manhã/tarde.`);
      } catch (e) { log(`Aviso: e-mail instantâneo falhou (${e.message}) — vai no resumo da manhã/tarde.`); }
    }
  }
  if (parou && parou !== 'tempo') codigoSaida = 1;
} catch (e) {
  codigoSaida = 1;
  log(`ERRO inesperado: ${e?.stack || e}`);
} finally {
  fs.rmSync(TRAVA, { force: true });
}
process.exit(codigoSaida);
