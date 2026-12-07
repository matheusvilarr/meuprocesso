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
const ORCAMENTO_MS    = 25 * 60 * 1000;   // por execução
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
const GRAVAR = process.argv.includes('--gravar') || process.env.PJE_GRAVAR === '1';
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
  const { montarNovidadesPje, silenciarNovidadesPje, gravarComNovidades, ehMovPJe, chaveMov, tituloProcesso, CLASSES_STF,
          abrirExecucao, fecharExecucao, alertarAdmins } = await importar('lib/sync-comum.js');

  const admin   = createClient(SUPA_URL, process.env.SUPABASE_SERVICE_KEY);
  const indices = Object.keys(TRIBUNAIS_PJE);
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
  log(`${processos.length} consulta(s) na fila.`);

  const execId = GRAVAR ? await abrirExecucao(admin, 'pje') : null;
  const t = { semFonte: 0, consultados: 0, comInedito: 0, ineditos: 0, novos: 0, importantes: 0, naoEncontrados: 0, falhas: 0, gravados: 0 };
  const relatorio = [];
  let falhasSeguidas = 0, parou = null;
  const agora = () => new Date().toISOString();

  for (const proc of processos) {
    if (Date.now() - inicio > ORCAMENTO_MS) { parou = 'tempo'; break; }
    // Grau sem fonte (ex.: 2º grau do TRF1, atrás do Cloudflare): fica com o DataJud.
    if (!apiPjeDoNumero(proc.numero, proc._indiceFonte)) { t.semFonte++; continue; }
    try {
      const pjeSalvos = (proc.movimentos_recentes || []).filter(ehMovPJe);
      let p = await buscarProcessoPje(proc.numero, proc._indiceFonte, { paginas: pjeSalvos.length ? 1 : PAGINAS_PRIMEIRA });
      t.consultados++;
      falhasSeguidas = 0;
      // Não achou, ou achou sem nenhum andamento visível (processo sigiloso, recém-
      // distribuído): não marca como verificado — "verificado sem dado" foi o que
      // escondeu a pane do DataJud. Fica com as outras fontes.
      if (!p || !p.movimentos.length) { t.naoEncontrados++; await dormir(PAUSA_MS); continue; }
      // Muita coisa nova desde a última passada (nenhum dos 15 mais recentes conhecido): busca mais.
      const conhecidas = new Set(pjeSalvos.map(chaveMov));
      if (pjeSalvos.length && p.movimentos.length && p.movimentos.every(m => !conhecidas.has(chaveMov(m)))) {
        p = await buscarProcessoPje(proc.numero, proc._indiceFonte, { paginas: PAGINAS_PRIMEIRA }) || p;
      }

      const r = montarNovidadesPje(proc, p.movimentos);
      const completar = (proc.nome && proc.nome === proc.numero && p.classe)
        ? { nome: tituloProcesso(p.classe), classe: tituloProcesso(p.classe) } : {};
      if (r.ineditos) {
        t.comInedito++; t.ineditos += r.ineditos; t.novos += r.novos.length; t.importantes += r.importantes.length;
        const rotulo = proc._indiceFonte !== proc.datajud_index ? `${proc.numero} (no STF: ${proc.numero_registro_superior})` : proc.numero;
        relatorio.push(`${rotulo}: ${r.ineditos} andamento(s) inédito(s), ${r.novos.length} novidade(s)` +
          (r.importantes.length ? ` — AVISA: ${r.importantes.map(m => m.nome).join(' | ')}` : ''));
      }

      if (GRAVAR) {
        const verificado = proc._marcaVerificado
          ? { ultima_verificacao: agora(), sync_ultima_tentativa: agora(), sync_falhas: 0, sync_ultimo_erro: null, ...completar }
          : { ...completar };
        if (r.upd) {
          // Relê o processo na hora e monta de novo (não desfaz um "lido" — ver gravarComNovidades).
          const g = await gravarComNovidades(admin, proc.id, fresco => {
            let m = montarNovidadesPje({ ...proc, ...fresco }, p.movimentos);
            if (SILENCIOSO) m = silenciarNovidadesPje(m);
            const upd = { ...(m.upd || {}), ...verificado };
            return { ...m, upd: Object.keys(upd).length ? upd : null };
          });
          if (g.gravado) t.gravados++;
        } else if (Object.keys(verificado).length) {
          // Sem andamento inédito: só marca a verificação (consulta só ao STF não marca nada).
          const { error } = await admin.from('processos').update(verificado).eq('id', proc.id);
          if (error) throw new Error(`Falha ao gravar: ${error.message}`);
        }
      }
    } catch (e) {
      t.falhas++;
      relatorio.push(`${proc.numero}: ERRO — ${String(e.message || e).slice(0, 200)}`);
      if (++falhasSeguidas >= FALHAS_PARAR) { parou = `PJe falhou ${FALHAS_PARAR} vezes seguidas: ${e.message}`; break; }
    }
    await dormir(PAUSA_MS);
  }

  const resumo = `${t.consultados} consultado(s)${t.semFonte ? ` (+${t.semFonte} em grau sem fonte PJe, ficam com o DataJud)` : ''}, ${t.naoEncontrados} não encontrado(s) no PJe, ${t.comInedito} com andamento inédito ` +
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
        `O worker do PJe parou: ${parou}. Os andamentos dos processos do ${indices.map(i => TRIBUNAIS_PJE[i].sigla).join(', ')} não foram atualizados nesta rodada.`);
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
