// Testes das regras de gravação dos andamentos (sem rede, sem banco).
// Rodar antes de publicar: node --test "scripts/teste-fontes/*.test.mjs"
//
// Cobrem o que já deu problema ou foi decidido com o Lucas/Matheus:
// soma sem apagar, duplicata entre fontes, "Novo" só do que é recente,
// publicação do PJe como rotina, CPF mascarado, fuso do TJMT, e o mesmo
// comportamento no servidor (lib/sync-comum.js) e no navegador (js/dashboard.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { montarNovidadesPje, montarNovidadesDatajud, movRotina, silenciarNovidadesPje, mesclarHistorico, tirarDiasDoEsaj, datajudIndexFromNumero, temDatajud } from '../../lib/sync-comum.js';
import { mascararCpf } from '../../lib/fonte-comum.js';
import { dataPjeParaIso } from '../../lib/fonte-pje.js';
import { dataTjmtParaIso } from '../../lib/fonte-tjmt.js';
import { lerAndamentosStf } from '../../lib/fonte-stf.js';
import { lerAndamentosEsaj, lerAndamentosEmbutidosEsaj, cursorSeguinteEsaj } from '../../lib/fonte-esaj.js';
import { lerFasesStj, dataStjParaIso, escolherProcessoStj } from '../../lib/fonte-stj.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dia = n => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);   // n dias atrás

// Processo com o DataJud parado há 34+ dias e uma publicação recente do DJEN
const salvos = [
  { nome: 'Juntada de Certidão',    data: `${dia(34)}T15:05:01` },
  { nome: 'Conclusos para decisão', data: `${dia(40)}T10:00:00` },
  { nome: 'DJEN — Intimação',       data: `${dia(5)}T00:00:00`, _fonte: 'djen', _url: 'https://x/1' },
];
const proc = { movimentos_recentes: salvos, created_at: `${dia(300)}T00:00:00`, notificacao_pendente: false, novos_movimentos: [] };
const doPje = [
  { nome: 'Publicado Decisão em 23/11/2026.',   data: `${dia(2)}T02:15:34` },
  { nome: 'Deferido o pedido de FULANO',        data: `${dia(6)}T14:00:00` },
  { nome: 'Recebidos os autos',                 data: `${dia(10)}T09:00:00` },
  { nome: 'Juntada de certidão',                data: `${dia(34)}T15:05:01` },   // = DataJud, outro nome
  { nome: 'Audiência de conciliação realizada', data: `${dia(50)}T15:00:00` },   // antigo e inédito
];

test('PJe: soma sem apagar e não duplica andamento do DataJud', () => {
  const r = montarNovidadesPje(proc, doPje);
  assert.equal(r.ineditos, 4);
  for (const n of ['Juntada de Certidão', 'Conclusos para decisão', 'DJEN — Intimação']) {
    assert.ok(r.upd.movimentos_recentes.some(m => m.nome === n), `apagou "${n}"`);
  }
  assert.equal(r.upd.movimentos_recentes.filter(m => m._fonte === 'pje').length, 4);
});

test('PJe: "Novo" só para o que é mais recente que o último andamento salvo', () => {
  const r = montarNovidadesPje(proc, doPje);
  assert.equal(r.novos.length, 3);
  assert.ok(!r.novos.some(m => /Audiência/.test(m.nome)), 'histórico antigo virou novidade');
  assert.ok(r.importantes.some(m => /Deferido/.test(m.nome)));
  assert.ok(!r.importantes.some(m => /Publicado/.test(m.nome)), 'publicação do PJe deveria ser rotina');
  assert.equal(r.upd.notificacao_pendente, true);
});

test('PJe: rodar de novo sem novidade não grava nada', () => {
  const r1 = montarNovidadesPje(proc, doPje);
  const r2 = montarNovidadesPje({ ...proc, movimentos_recentes: r1.upd.movimentos_recentes }, doPje);
  assert.equal(r2.upd, null);
});

test('PJe silencioso: põe o atraso em dia sem avisar; a rodada seguinte avisa só o posterior', () => {
  const pendente = { ...proc, notificacao_pendente: true, novos_movimentos: [{ nome: 'Antigo não lido', data: `${dia(40)}T10:00:00` }] };
  const r = silenciarNovidadesPje(montarNovidadesPje(pendente, doPje));
  assert.deepEqual(Object.keys(r.upd), ['movimentos_recentes'], 'silencioso só pode gravar o histórico');
  assert.equal(r.upd.movimentos_recentes.filter(m => m._fonte === 'pje').length, 4);
  assert.ok(!r.upd.movimentos_recentes.some(m => m._fonte === 'pje' && m._detectadoEm), 'ficou marca de "chegou hoje"');
  assert.equal(r.importantes.length, 0);
  // depois: só o andamento novo de verdade avisa
  const depois = montarNovidadesPje({ ...proc, movimentos_recentes: r.upd.movimentos_recentes },
    [{ nome: 'Julgado procedente o pedido', data: `${dia(0)}T11:00:00` }, ...doPje]);
  assert.deepEqual(depois.novos.map(m => m.nome), ['Julgado procedente o pedido']);
  assert.equal(depois.upd.notificacao_pendente, true);
});

test('PJe: histórico cheio (100) — inédito mais antigo que todos não regrava o processo', () => {
  const cheio = Array.from({ length: 100 }, (_, i) => ({ nome: `Andamento ${i}`, data: `${dia(i + 1)}T10:00:00` }));
  const r = montarNovidadesPje({ ...proc, movimentos_recentes: cheio }, [{ nome: 'Antiquíssimo', data: `${dia(500)}T10:00:00` }]);
  assert.equal(r.upd, null);
  assert.equal(r.ineditos, 0);
});

test('PJe: 1ª passada avisa o importante do mesmo dia do andamento mais recente', () => {
  const r = montarNovidadesPje({ movimentos_recentes: [], created_at: `${dia(300)}T00:00:00` }, [
    { nome: 'Recebidos os autos',             data: `${dia(0)}T10:16:30` },
    { nome: 'Transitado em Julgado em 01/12', data: `${dia(0)}T10:16:29` },
    { nome: 'Decorrido prazo de FULANO',      data: `${dia(1)}T02:15:00` },
  ]);
  assert.ok(r.importantes.some(m => /Transitado/.test(m.nome)));
  assert.ok(!r.novos.some(m => /Decorrido/.test(m.nome)));
});

test('DataJud depois do PJe: não re-avisa, mantém o PJe e tira a duplicata', () => {
  const comPje = { ...proc, movimentos_recentes: montarNovidadesPje(proc, doPje).upd.movimentos_recentes };
  const r = montarNovidadesDatajud(comPje, [
    { nome: 'Decisão',                data: `${dia(6)}T14:00:00` },     // = "Deferido o pedido" do PJe
    { nome: 'Juntada de Certidão',    data: `${dia(34)}T15:05:01` },
    { nome: 'Conclusos para decisão', data: `${dia(40)}T10:00:00` },
  ]);
  assert.equal(r.novos.length, 0);
  const movs = r.upd.movimentos_recentes;
  assert.ok(movs.some(m => m._fonte === 'pje' && /Publicado/.test(m.nome)), 'apagou andamento do PJe');
  assert.ok(movs.some(m => m.nome === 'Decisão') && !movs.some(m => /Deferido/.test(m.nome)), 'duplicata ficou');
  assert.ok(movs.some(m => m._fonte === 'djen'), 'apagou o DJEN');
});

test('DataJud: resposta sem movimentos não apaga o histórico', () => {
  const r = montarNovidadesDatajud(proc, []);
  assert.equal(r.upd.movimentos_recentes.length, 3);
  assert.equal(r.novos.length, 0);
});

test('rotina: publicações do PJe sim, "Publicação" do DataJud sem DJEN ao lado não', () => {
  assert.equal(movRotina({ nome: 'Expedição de Publicação ao Diário de Justiça Eletrônico Nacional.', _fonte: 'pje' }), true);
  assert.equal(movRotina({ nome: 'Disponibilizado no DJ Eletrônico em 19/11/2026', _fonte: 'pje' }), true);
  assert.equal(movRotina({ nome: 'Publicação' }, []), false);
});

// Nomes reais do e-SAJ (simulação de 07/12/2026): rotina × aviso
const ESAJ_ROTINA = ['Certidão de Publicação Expedida — Relação: 2034/2026 Data da Publicação: 04/12/2026',
  'Remetido ao DJE — Relação: 2034/2026 Teor do ato: Manifeste-se a autora', 'Documento Juntado',
  'Expedido Termo — Termo de Juntada - Automática', 'Expedido Certidão', 'Mensagem Eletrônica (e-mail) Juntada',
  'Certidão de Remessa da Intimação Para o Portal Eletrônico Expedida', 'Certidão de Cartório Expedida — Certidão - Genérica',
  'Suspensão do Prazo — Prazo referente ao usuário foi alterado para 04/05/2028 devido à alteração da tabela de feriados',
  'Certidão de Não Consulta ao Teor da Informação - Contagem de Prazo do Ato - Expedida', 'Pedido de Habilitação Juntado — Nº Protocolo: X',
  'Embargos de Declaração Juntados — Nº Protocolo: X', 'Contrarrazões Juntada',
  'Ato Publicado — Relação: 0290/2026 Data da Publicação: 03/09/2026', 'Disponibilização no Diário da Justiça Eletrônico — Relação: 0290/2026 Teor do ato: 1.'];
const ESAJ_AVISA = ['Expedido Termo — Vistos. 1. Nos termos do artigo 1042, mantenho o quanto decidido. 2. Subam os autos.',
  'Proferidas Outras Decisões não Especificadas — Vistos. Defiro o levantamento', 'Ato Ordinatório - Intimação - Portal',
  'Trânsito em Julgado às partes - com Baixa', 'Processo encaminhado para o STJ (Expedido Certidão)', 'Laudo Pericial Juntado',
  'Agravo de Instrumento - Acórdão e Demais Peças Juntados - Com Trânsito em Julgado', 'Audiência de Instrução e Julgamento — Data: 27/04/2027',
  'Ato ordinatório praticado — ATO ORDINATÓRIO Em cumprimento', 'Julgado procedente em parte do pedido — Isto exposto, julgo', 'Mandado devolvido cumprido — OJ - Certidão Positiva'];

test('rotina: nomes do e-SAJ (cartório é rotina; decisão, laudo, intimação pelo portal avisam)', () => {
  for (const nome of ESAJ_ROTINA) assert.equal(movRotina({ nome, _fonte: 'pje' }), true, `devia ser rotina: ${nome}`);
  for (const nome of ESAJ_AVISA) assert.equal(movRotina({ nome, _fonte: 'pje' }), false, `devia avisar: ${nome}`);
});

// Fases do STJ (simulação de 14/12/2026: 541 avisos em 257 processos, quase todos destes tipos)
const STJ_ROTINA = ['ADVOCACIA-GERAL DA UNIÃO intimado eletronicamente da(o) Decisões e Vistas em 14/12/2026',
  'MINISTÉRIO PÚBLICO FEDERAL intimado eletronicamente da(o) Acórdãos em 14/05/2026',
  'Disponibilizada intimação eletrônica (Decisões e Vistas) ao(à) ADVOCACIA-GERAL DA UNIÃO',
  'Disponibilizada intimação eletrônica (Pauta de Julgamentos) ao(à) MINISTÉRIO PÚBLICO FEDERAL',
  'Protocolizada Petição 1300987/2026 (PET - PETIÇÃO) em 01/12/2026',
  'Tipo de petição alterado (Petição nº 437281/2026 alterada de PET para CieMPF)',
  'Ato ordinatório praticado - Documento encaminhado à publicação - Publicação prevista para 15/12/2026',
  'Ato ordinatório praticado - Acórdão encaminhado à publicação - Petição Nº 1/2026 - EDcl no AgInt no AREsp 1'];
const STJ_AVISA = ['Juntada de Certidão : Certifico que decorreu o prazo sem manifestação',
  'Expedição de Ofício nº 000757/2026 enviado à Vara de Família', 'Transitado em Julgado em 12/05/2026',
  'Proclamação Final de Julgamento: A TERCEIRA TURMA, por unanimidade, negou provimento',
  'Incluído em pauta para 10/02/2027 14:00:00 pela TERCEIRA TURMA', 'Deferido o pedido de FULANO',
  'Processo Suspenso por depender do julgamento de outra causa', 'Ato ordinatório praticado (VISTA à(s) parte(s) agravada(s))',
  'Erro ou recusa na comunicação do(a) Vistas Diversas'];

test('rotina: fases do STJ (intimação de ente público, envio à publicação, petição protocolada) — servidor = navegador', () => {
  const linhas = fs.readFileSync(path.join(RAIZ, 'js', 'dashboard.js'), 'utf8').split(/\r?\n/);
  const a = linhas.findIndex(l => /^function _ehMovDJEN\(/.test(l)), r = linhas.findIndex(l => /^function _movRotina\(/.test(l));
  const b = linhas.findIndex((l, j) => j > r && l === '}');
  const { _movRotina } = new Function(linhas.slice(a, b + 1).join('\n') + '; return { _movRotina };')();
  for (const nome of STJ_ROTINA) {
    assert.equal(movRotina({ nome, _fonte: 'pje' }), true, `devia ser rotina: ${nome}`);
    assert.equal(_movRotina({ nome, _fonte: 'pje' }), true, `navegador: devia ser rotina: ${nome}`);
  }
  for (const nome of STJ_AVISA) {
    assert.equal(movRotina({ nome, _fonte: 'pje' }), false, `devia avisar: ${nome}`);
    assert.equal(_movRotina({ nome, _fonte: 'pje' }), false, `navegador: devia avisar: ${nome}`);
  }
});

test('CPF mascarado; número de processo intacto', () => {
  assert.equal(mascararCpf('Deferido o pedido de FULANO - CPF: 045.835.866-55 (EXEQUENTE).'),
               'Deferido o pedido de FULANO - CPF: ***.835.866-** (EXEQUENTE).');
  assert.equal(mascararCpf('processo 0710601-55.2024.8.07.0020'), 'processo 0710601-55.2024.8.07.0020');
});

test('datas: PJe e TJMT (Cuiabá → Brasília)', () => {
  assert.equal(dataPjeParaIso('19/11/2026 02:58:43'), '2026-11-19T02:58:43');
  assert.equal(dataTjmtParaIso('2026-11-20T11:21:57.245-04:00'), '2026-11-20T12:21:57');
});

test('STF: lê data, nome e complemento do HTML do portal (estrutura de 02/12/2026)', () => {
  const html = `<div class="processo-andamentos m-t-8"><ul>
    <li><div class="andamento-item"><div class="andamento-inner"><div class="message-head clearfix"><div class="andamento-detalhe">
      <div class="col-md-3 p-l-0"><div class="andamento-data ">01/12/2014</div></div>
      <div class="col-md-5 p-l-0 d-flex align-items-center gap-4"><h5 class="andamento-nome ">Baixa ao arquivo do STF, Guia nº</h5></div>
      <div class="col-md-4 andamento-docs"> </div><div class="col-md-3 p-0"></div><div class="col-md-9 p-0">10034/2014</div>
    </div></div></div></div></li>
    <li><div class="andamento-item"><div class="andamento-inner"><div class="message-head clearfix"><div class="andamento-detalhe">
      <div class="col-md-3 p-l-0"><div class="andamento-data ">27/11/2014</div></div>
      <div class="col-md-5 p-l-0"><h5 class="andamento-nome ">Transitado(a) em julgado</h5></div>
      <div class="col-md-3 p-0"></div><div class="col-md-9 p-0"></div>
    </div></div></div></div></li></ul></div>`;
  assert.deepEqual(lerAndamentosStf(html), [
    { nome: 'Baixa ao arquivo do STF, Guia nº 10034/2014', data: '2014-12-01T00:00:00' },
    { nome: 'Transitado(a) em julgado', data: '2014-11-27T00:00:00' },
  ]);
});

test('STJ: lê as fases da API (estrutura de 14/12/2026) — data e hora, CPF, ordem', () => {
  const fases = [
    { dataHoraFaseProc: [2026, 12, 10, 1, 0, 4], textoFase: 'Disponibilizado no DJ Eletrônico - DJEN (CNJ)', numeroFaseCnj: 1061 },
    { dataHoraFaseProc: [2026, 12, 11, 5, 52, 12], textoFase: 'Publicado  PAUTA DE JULGAMENTOS em 11/12/2026 ', numeroFaseCnj: 92 },
    { dataHoraFaseProc: [2026, 11, 13, 9, 3, 0], textoFase: 'Juntada de petição de FULANO, CPF 123.456.789-01', numeroFaseCnj: 85 },
    { dataHoraFaseProc: null, textoFase: 'sem data — fica de fora' },
    { dataHoraFaseProc: [2026, 11, 1, 0, 0, 0], textoFase: '  ' },
  ];
  assert.deepEqual(lerFasesStj(fases), [
    { nome: 'Publicado PAUTA DE JULGAMENTOS em 11/12/2026', data: '2026-12-11T05:52:12' },
    { nome: 'Disponibilizado no DJ Eletrônico - DJEN (CNJ)', data: '2026-12-10T01:00:04' },
    { nome: 'Juntada de petição de FULANO, CPF ***.456.789-**', data: '2026-11-13T09:03:00' },
  ]);
  assert.equal(dataStjParaIso([2026, 5, 7]), '2026-05-07T00:00:00');
  assert.equal(dataStjParaIso('2026-05-07'), null);
  assert.deepEqual(lerFasesStj(null), []);
});

test('STJ: mais de um processo com o mesmo número único só vale com o AREsp/REsp guardado', () => {
  const aresp = { codigoClasse: 'AREsp', numeroClasse: 3254978, numeroRegistro: '202601776150' };
  const hc = { codigoClasse: 'HC', numeroClasse: 912345, numeroRegistro: '202601999999' };
  assert.equal(escolherProcessoStj([aresp], null), aresp);
  assert.equal(escolherProcessoStj([aresp, hc], 'AREsp 3254978'), aresp);
  assert.equal(escolherProcessoStj([aresp, hc], 'aresp 3254978'), aresp);
  assert.equal(escolherProcessoStj([aresp, hc], null), null);
  assert.equal(escolherProcessoStj([aresp, hc], 'REsp 111'), null);
  assert.equal(escolherProcessoStj([], 'AREsp 3254978'), null);
});

test('STF só com data: o DataJud não re-avisa o que a fonte direta já trouxe', () => {
  // processo que veio pelo STF (andamento sem hora, nomes do STF)
  const comStf = { ...proc, movimentos_recentes: [...salvos,
    { nome: 'Conclusos ao(à) Relator(a)', data: `${dia(3)}T00:00:00`, _fonte: 'pje' },
    { nome: 'Decisão monocrática - negado seguimento', data: `${dia(1)}T00:00:00`, _fonte: 'pje' }] };
  const r = montarNovidadesDatajud(comStf, [
    { nome: 'Conclusão',                data: `${dia(3)}T14:22:10` },   // = "Conclusos" do STF
    { nome: 'Negação de Seguimento',     data: `${dia(1)}T18:05:00` },   // = decisão do STF
    { nome: 'Juntada de Certidão',       data: `${dia(34)}T15:05:01` },
  ]);
  assert.equal(r.novos.length, 0, 'DataJud re-avisou andamento que veio pelo STF');
  // e o que for de dia posterior ao último andamento do STF continua avisando
  const r2 = montarNovidadesDatajud(comStf, [{ nome: 'Baixa definitiva', data: `${dia(0)}T09:00:00` }, ...salvos.slice(0, 2)]);
  assert.equal(r2.novos.length, 1);
});

test('e-SAJ TJSP: lê os dois graus, entidades, complemento que muda e cursor (estrutura de 07/12/2026)', () => {
  const g1 = `<tr class="fundoClaro containerMovimentacao" style=""> <td class="dataMovimentacao" width="120"> 04/12/2026 </td>
    <td width="20" aria-hidden="true"> </td> <td class="descricaoMovimentacao" style="padding-bottom: 5px"> Petição Juntada <br />
    <span style="font-style: italic;"> N&ordm; Protocolo: WJMJ.26.41405910-2 Tipo da Peti&ccedil;&atilde;o: Peti&ccedil;&otilde;es Diversas </span> </td> </tr>
    <input type="hidden" id="cursorMovimentacoesPaginado" value="ABC_1" />`;
  const g2 = `<tbody id="tabelaMovimentacoesAjax"><tr class="fundoClaro movimentacaoProcesso" style=""> <td width="120" class="dataMovimentacaoProcesso"> 22/11/2026 </td>
    <td width="20"> <a class="linkMovVincProc" href="#?cdDocumento=44"><img src="x.gif"/></a> </td>
    <td style="vertical-align: top" class="descricaoMovimentacaoProcesso"> <a class="linkMovVincProc" href="#?cdDocumento=44"> Expedido Certidão </a> <br/>
    <span style="font-style: italic;">Prazo Expirado - Intima&ccedil;&atilde;o de Portal Eletr&ocirc;nico</span> </td> </tr>
    <tr id="metaPaginaMovimentacoes" data-tem-mais-paginas="false" data-cursor="XYZ"></tr></tbody>`;
  assert.deepEqual(lerAndamentosEsaj(g1), [{ nome: 'Petição Juntada — Nº Protocolo: WJMJ.26.41405910-2 Tipo da Petição: Petições Diversas', data: '2026-12-04T00:00:00' }]);
  // situação da intimação muda depois ("Aguardando..." → "Prazo Expirado"): fica só o título
  assert.deepEqual(lerAndamentosEsaj(g2), [{ nome: 'Expedido Certidão', data: '2026-11-22T00:00:00' }]);
  assert.equal(cursorSeguinteEsaj(g1), 'ABC_1');
  assert.equal(cursorSeguinteEsaj(g2), null);
  assert.equal(cursorSeguinteEsaj('<tr id="trCursorMovimentacoes" data-cursor="P3" style="display: none;">'), 'P3');
  assert.equal(cursorSeguinteEsaj('<a id="linkMaisRecolherMovimentacoes" href="javascript:" data-cursor="P2">'), 'P2');
  assert.equal(cursorSeguinteEsaj('<tr id="metaPaginaMovimentacoes" data-tem-mais-paginas="true" data-cursor="P4">'), 'P4');
});

test('e-SAJ só com data: não repete dia já coberto pelo DataJud; avisa o mesmo dia só uma vez', () => {
  // DataJud do TJSP parado: último andamento salvo há 34 dias, com hora
  const esaj = [
    { nome: 'Petição Juntada — Nº Protocolo: X1', data: `${dia(2)}T00:00:00` },
    { nome: 'Remetido ao DJE — Relação: 2034/2026', data: `${dia(5)}T00:00:00` },
    { nome: 'Certidão de Publicação Expedida', data: `${dia(34)}T00:00:00` },   // dia já coberto pelo DataJud
    { nome: 'Juntada de Petição', data: `${dia(40)}T00:00:00` },                // idem, outro nome
  ];
  const r = montarNovidadesPje(proc, esaj, undefined, { soData: true });
  assert.equal(r.ineditos, 2, 'regravou dia que o DataJud já cobre');
  assert.equal(r.novos.length, 2);
  // sem soData o histórico do DataJud voltaria repetido
  assert.equal(montarNovidadesPje(proc, esaj).ineditos, 4);

  // rodada seguinte: mesmo dia do último do e-SAJ, andamento que ainda não existia → é novidade
  const depois = { ...proc, movimentos_recentes: r.upd.movimentos_recentes };
  const r2 = montarNovidadesPje(depois, [{ nome: 'Decisão — Vistos. Defiro.', data: `${dia(2)}T00:00:00` }, ...esaj], undefined, { soData: true });
  assert.equal(r2.ineditos, 1);
  assert.equal(r2.novos.length, 1);
  // e rodar de novo sem nada novo não grava
  const r3 = montarNovidadesPje({ ...proc, movimentos_recentes: r2.upd.movimentos_recentes },
    [{ nome: 'Decisão — Vistos. Defiro.', data: `${dia(2)}T00:00:00` }, ...esaj], undefined, { soData: true });
  assert.equal(r3.upd, null);
});

test('navegador faz o mesmo que o servidor (_atualizacaoDatajud, _movRotina)', () => {
  const linhas = fs.readFileSync(path.join(RAIZ, 'js', 'dashboard.js'), 'utf8').split(/\r?\n/);
  const ini = re => linhas.findIndex(l => re.test(l));
  const fimFuncao = i => linhas.findIndex((l, j) => j > i && l === '}');
  const a = ini(/^function _ehMovDJEN\(/), b = fimFuncao(ini(/^function _movRotina\(/));
  const c = ini(/^function _atualizacaoDatajud\(/), d = fimFuncao(c);
  assert.ok(a >= 0 && b > a && c >= 0 && d > c, 'funções do navegador não encontradas — mudaram de nome?');
  const codigo = linhas.slice(a, b + 1).join('\n') + '\n' + linhas.slice(c, d + 1).join('\n');
  const { _atualizacaoDatajud, _movRotina } = new Function('_corrigirMojibake', '_tituloProcesso',
    codigo + '; return { _atualizacaoDatajud, _movRotina };')(s => s, s => s);

  const r = _atualizacaoDatajud({ movimentos_recentes: [
    { nome: 'Juntada de Certidão', data: `${dia(34)}T15:05:01` },
    { nome: 'Deferido o pedido de FULANO', data: `${dia(6)}T14:00:00`, _fonte: 'pje' },
    { nome: 'Publicado Decisão em 23/11/2026.', data: `${dia(2)}T02:15:34`, _fonte: 'pje' },
    { nome: 'DJEN — Intimação', data: `${dia(5)}T00:00:00`, _fonte: 'djen' },
  ], created_at: dia(300), nome: 'X', numero: '1' }, { movimentos: [
    { nome: 'Decisão', data: `${dia(6)}T14:00:00` },
    { nome: 'Juntada de Certidão', data: `${dia(34)}T15:05:01` },
  ] });
  const nomes = r.upd.movimentos_recentes.map(m => m.nome);
  assert.equal(r.novos.length, 0, 'navegador re-avisou o que veio pelo PJe');
  assert.ok(nomes.includes('Publicado Decisão em 23/11/2026.'), 'navegador apagou o PJe');
  assert.ok(nomes.includes('Decisão') && !nomes.includes('Deferido o pedido de FULANO'), 'navegador deixou duplicata');
  assert.ok(nomes.includes('DJEN — Intimação'), 'navegador apagou o DJEN');
  assert.equal(_movRotina({ nome: 'Disponibilizado no DJ Eletrônico em 19/11/2026', _fonte: 'pje' }), true);
  for (const nome of ESAJ_ROTINA) assert.equal(_movRotina({ nome, _fonte: 'pje' }), true, `navegador: devia ser rotina: ${nome}`);
  for (const nome of ESAJ_AVISA) assert.equal(_movRotina({ nome, _fonte: 'pje' }), false, `navegador: devia avisar: ${nome}`);

  // STF só com data: o navegador também não re-avisa
  const rStf = _atualizacaoDatajud({ movimentos_recentes: [
    { nome: 'Juntada de Certidão', data: `${dia(34)}T15:05:01` },
    { nome: 'Conclusos ao(à) Relator(a)', data: `${dia(3)}T00:00:00`, _fonte: 'pje' },
  ], created_at: dia(300), nome: 'X', numero: '1' }, { movimentos: [
    { nome: 'Conclusão', data: `${dia(3)}T14:22:10` },
    { nome: 'Juntada de Certidão', data: `${dia(34)}T15:05:01` },
  ] });
  assert.equal(rStf.novos.length, 0, 'navegador re-avisou andamento que veio pelo STF');
});

// ── Reimportação e publicação do DJEN salva pela tela (avaliação de 08/12/2026) ──
let _funcoesNav;
function funcoesDoNavegador() {
  if (_funcoesNav) return _funcoesNav;
  const linhas = fs.readFileSync(path.join(RAIZ, 'js', 'dashboard.js'), 'utf8').split(/\r?\n/);
  const ini = re => linhas.findIndex(l => re.test(l));
  const a = ini(/^function _ehMovDJEN\(/), r = ini(/^function _movRotina\(/);
  const b = linhas.findIndex((l, j) => j > r && l === '}');
  const c = ini(/^function _atualizacaoDatajud\(/), d = linhas.findIndex((l, j) => j > c && l === '}');
  return _funcoesNav = new Function('_corrigirMojibake', '_tituloProcesso',
    linhas.slice(a, b + 1).join('\n') + '\n' + linhas.slice(c, d + 1).join('\n')
    + '; return { _mesclarHistorico, _montarPublicacaoDJEN, _atualizacaoDatajud };')(s => s, s => s);
}
const historicoMisto = [
  { nome: 'Juntada de Certidão',   data: `${dia(34)}T15:05:01.000Z`, _detectadoEm: dia(34) },
  { nome: 'Conclusos para decisão', data: `${dia(40)}T10:00:00.000Z` },
  { nome: 'DJEN — Intimação',       data: `${dia(5)}T00:00:00`, _fonte: 'djen', _url: 'https://x/1' },
  { nome: 'Deferido o pedido',      data: `${dia(6)}T14:00:00`, _fonte: 'pje' },
  { nome: 'Remetidos os autos',     data: `${dia(2)}T00:00:00`, _fonte: 'pje' },   // e-SAJ, só data
];

test('reimportação: soma ao histórico, não apaga DJEN nem PJe/e-SAJ', () => {
  for (const [nome, mesclar] of [['servidor', mesclarHistorico], ['navegador', funcoesDoNavegador()._mesclarHistorico]]) {
    const r = mesclar(historicoMisto, [
      { nome: 'Decisão',             data: `${dia(6)}T14:00:00.000Z` },   // = PJe "Deferido", mesmo minuto
      { nome: 'Juntada de Certidão', data: `${dia(34)}T15:05:01.000Z` },
    ]);
    const nomes = r.map(m => m.nome);
    assert.ok(nomes.includes('DJEN — Intimação'), `${nome}: apagou o DJEN`);
    assert.ok(nomes.includes('Remetidos os autos'), `${nome}: apagou o e-SAJ`);
    assert.ok(nomes.includes('Decisão') && !nomes.includes('Deferido o pedido'), `${nome}: deixou duplicata do PJe`);
    assert.ok(!nomes.includes('Conclusos para decisão'), `${nome}: DataJud que chegou devia substituir o salvo`);
    assert.equal(r.find(m => m.nome === 'Juntada de Certidão')._detectadoEm, dia(34), `${nome}: perdeu a data de chegada`);
    assert.deepEqual(nomes, ['Remetidos os autos', 'DJEN — Intimação', 'Decisão', 'Juntada de Certidão'], `${nome}: fora de ordem`);
  }
});

test('reimportação: resposta vazia não apaga; publicação do DJEN repetida não duplica; 100 no máximo', () => {
  for (const [nome, mesclar] of [['servidor', mesclarHistorico], ['navegador', funcoesDoNavegador()._mesclarHistorico]]) {
    assert.equal(mesclar(historicoMisto, []).length, historicoMisto.length, `${nome}: resposta vazia apagou`);
    assert.equal(mesclar(historicoMisto, null).length, historicoMisto.length, `${nome}: resposta nula apagou`);
    const comDjen = mesclar(historicoMisto, [{ nome: 'DJEN — Intimação · Decisão', data: `${dia(5)}T00:00:00`, _fonte: 'djen', _url: 'https://x/1' }]);
    assert.equal(comDjen.filter(m => m._fonte === 'djen').length, 1, `${nome}: duplicou a publicação`);
    const muitos = Array.from({ length: 120 }, (_, i) => ({ nome: `A${i}`, data: `${dia(i + 1)}T10:00:00.000Z` }));
    assert.equal(mesclar(historicoMisto, muitos).length, 100, `${nome}: passou de 100`);
  }
  // navegador = servidor num caso com formatos de data diferentes
  const { _mesclarHistorico } = funcoesDoNavegador();
  const recebidos = [{ nome: 'X', data: '20261101103000' }, { nome: 'Y', data: '2026-11-03T09:00:00.000Z' }, { nome: 'DJEN — Edital', data: '2026-11-02', _fonte: 'djen' }];
  assert.deepEqual(_mesclarHistorico(historicoMisto, recebidos), mesclarHistorico(historicoMisto, recebidos));
});

test('DJEN salvo pela tela: entra na data dele, antiga não avisa, fora dos 100 não grava', () => {
  const { _montarPublicacaoDJEN } = funcoesDoNavegador();
  const fresco = { movimentos_recentes: historicoMisto, notificacao_pendente: false, novos_movimentos: null };

  const recente = { nome: 'DJEN — Intimação · Sentença', data: `${dia(1)}T00:00:00`, _fonte: 'djen', _url: 'https://x/2' };
  const r1 = _montarPublicacaoDJEN(fresco, recente);
  assert.equal(r1.upd.notificacao_pendente, true, 'publicação recente devia avisar');
  assert.equal(r1.upd.movimentos_recentes[0], recente);

  const antiga = { nome: 'DJEN — Intimação · Despacho', data: `${dia(20)}T00:00:00`, _fonte: 'djen', _url: 'https://x/3' };
  const r2 = _montarPublicacaoDJEN(fresco, antiga);
  assert.equal(r2.upd.notificacao_pendente, undefined, 'publicação de 20 dias não devia acender "Novo"');
  assert.equal(r2.upd.email_pendente, undefined, 'publicação de 20 dias não devia mandar e-mail');
  const ordem = r2.upd.movimentos_recentes.map(m => m.nome);
  assert.ok(ordem.indexOf(antiga.nome) > ordem.indexOf('DJEN — Intimação'), 'publicação antiga foi para o topo');
  assert.ok(ordem.indexOf(antiga.nome) < ordem.indexOf('Juntada de Certidão'), 'publicação antiga fora de ordem');

  assert.equal(_montarPublicacaoDJEN(fresco, { ...historicoMisto[2] }).duplicado, true);

  const cheio = { movimentos_recentes: Array.from({ length: 100 }, (_, i) => ({ nome: `A${i}`, data: `${dia(i + 1)}T10:00:00.000Z` })) };
  const muitoAntiga = { nome: 'DJEN — Edital', data: `${dia(400)}T00:00:00`, _fonte: 'djen', _url: 'https://x/4' };
  const r3 = _montarPublicacaoDJEN(cheio, muitoAntiga);
  assert.equal(r3.upd, null, 'gravou publicação que cai fora dos 100');
  assert.equal(r3.foraDoLimite, true);
});

// ── Itens 7, 8 e 9 da avaliação de 08/12/2026 ──
// Caso real (TJMG): o DataJud em pane devolveu uma cópia que ia só até junho, e
// os andamentos de outubro — ainda marcados "Novo" — sumiram do histórico.
const tjmgSalvo = {
  created_at: `${dia(300)}T00:00:00`, nome: 'X', numero: '1',
  notificacao_pendente: true,
  novos_movimentos: [{ nome: 'Ato ordinatório', data: `${dia(53)}T15:25:48.000Z`, _detectadoEm: dia(50) }],
  movimentos_recentes: [
    { nome: 'DJEN — Intimação · Despacho', data: `${dia(13)}T00:00:00`, _fonte: 'djen', _url: 'https://x/9' },
    { nome: 'Ato ordinatório', data: `${dia(53)}T15:25:48.000Z`, _detectadoEm: dia(50) },
    { nome: 'Petição',         data: `${dia(54)}T20:41:36.000Z` },
    { nome: 'Conclusão',       data: `${dia(180)}T17:01:58.000Z` },
  ],
};
const copiaAntiga = [{ nome: 'Conclusão', data: `${dia(180)}T17:01:58.000Z` }, { nome: 'Distribuído', data: `${dia(200)}T10:00:00.000Z` }];

test('DataJud com cópia antiga não apaga andamento mais novo nem o "Novo" pendente (servidor, navegador, reimportação)', () => {
  const s = montarNovidadesDatajud(tjmgSalvo, copiaAntiga);
  const nav = funcoesDoNavegador()._atualizacaoDatajud(tjmgSalvo, { movimentos: copiaAntiga });
  for (const [nome, movs] of [['servidor', s.upd.movimentos_recentes], ['navegador', nav.upd.movimentos_recentes],
                              ['reimportação', mesclarHistorico(tjmgSalvo.movimentos_recentes, copiaAntiga)],
                              ['reimportação navegador', funcoesDoNavegador()._mesclarHistorico(tjmgSalvo.movimentos_recentes, copiaAntiga)]]) {
    const nomes = movs.map(m => m.nome);
    assert.ok(nomes.includes('Ato ordinatório') && nomes.includes('Petição'), `${nome}: apagou andamento mais novo que a resposta`);
    assert.ok(nomes.includes('Distribuído'), `${nome}: não somou o que veio`);
    assert.equal(nomes.length, 5, `${nome}: duplicou ou perdeu andamento`);
  }
  assert.equal(s.novos.length, 0, 'servidor avisou de novo o que já estava salvo');
  assert.equal(nav.novos.length, 0, 'navegador avisou de novo o que já estava salvo');
  assert.equal(nav.upd.movimentos_hash, copiaAntiga.slice(0, 6).map(m => m.data + m.nome).join('|'), 'hash devia ser só da resposta');
  // Resposta completa continua substituindo normalmente
  const completa = montarNovidadesDatajud(tjmgSalvo, [{ nome: 'Ato ordinatório', data: `${dia(53)}T15:25:48.000Z` }, ...copiaAntiga]);
  assert.ok(!completa.upd.movimentos_recentes.some(m => m.nome === 'Petição'), 'resposta completa devia substituir o DataJud salvo');
});

test('novidade não lida que saiu do histórico não é levada adiante (servidor e navegador)', () => {
  const proc = { ...tjmgSalvo, novos_movimentos: [...tjmgSalvo.novos_movimentos, { nome: 'Sumiu', data: `${dia(400)}T10:00:00.000Z` }] };
  const resposta = [{ nome: 'Sentença', data: `${dia(1)}T10:00:00.000Z` }, ...tjmgSalvo.movimentos_recentes.filter(m => !m._fonte)];
  const s = montarNovidadesDatajud(proc, resposta);
  const nav = funcoesDoNavegador()._atualizacaoDatajud(proc, { movimentos: resposta });
  for (const [nome, r] of [['servidor', s], ['navegador', nav]]) {
    const pend = r.upd.novos_movimentos.map(m => m.nome);
    assert.deepEqual(pend, ['Sentença', 'Ato ordinatório'], `${nome}: novidades pendentes erradas`);
  }
  const djen = funcoesDoNavegador()._montarPublicacaoDJEN(proc, { nome: 'DJEN — Intimação · Sentença', data: `${dia(1)}T00:00:00`, _fonte: 'djen', _url: 'https://x/8' });
  assert.ok(!djen.upd.novos_movimentos.some(m => m.nome === 'Sumiu'), 'DJEN pela tela levou adiante novidade fora do histórico');
});

test('e-SAJ: o mesmo evento repetido no dia conta pela quantidade, não pela chave', () => {
  const juntada = { nome: 'Documento Juntado', data: `${dia(3)}T00:00:00`, _fonte: 'pje' };
  const p = { movimentos_recentes: [juntada, { ...juntada }, { ...juntada }], created_at: `${dia(300)}T00:00:00`, notificacao_pendente: false };
  const tres = [0, 1, 2].map(() => ({ nome: 'Documento Juntado', data: `${dia(3)}T00:00:00` }));
  assert.equal(montarNovidadesPje(p, tres, undefined, { soData: true }).upd, null, 'regravou os 3 que já estavam salvos');
  const r = montarNovidadesPje(p, [...tres, { nome: 'Documento Juntado', data: `${dia(3)}T00:00:00` }], undefined, { soData: true });
  assert.equal(r.ineditos, 1, 'o 4º igual no mesmo dia devia entrar');
  assert.equal(r.upd.movimentos_recentes.filter(m => m.nome === 'Documento Juntado').length, 4);
});

test('fonte direta com acento quebrado: grava corrigido e não duplica o que já estava salvo quebrado', () => {
  const quebrado = 'HabilitaÃ§Ã£o de advogado';
  const p = { movimentos_recentes: [{ nome: quebrado, data: `${dia(20)}T10:00:00`, _fonte: 'pje' }], created_at: `${dia(300)}T00:00:00`, notificacao_pendente: false };
  assert.equal(montarNovidadesPje(p, [{ nome: quebrado, data: `${dia(20)}T10:00:00` }]).upd, null, 'duplicou o andamento salvo com acento quebrado');
  assert.equal(montarNovidadesPje(p, [{ nome: 'Habilitação de advogado', data: `${dia(20)}T10:00:00` }]).upd, null, 'duplicou com o nome certo');
  const r = montarNovidadesPje(p, [{ nome: 'ConclusÃ£o para decisÃ£o', data: `${dia(2)}T10:00:00` }]);
  assert.ok(r.upd.movimentos_recentes.some(m => m.nome === 'Conclusão para decisão'), 'gravou com acento quebrado');
});

// ── Item 5 (decisão do Lucas, 08/12/2026): TJSP — no período do e-SAJ fica o e-SAJ ──
const esaj = (n, nome) => ({ nome, data: `${dia(n)}T00:00:00`, _fonte: 'pje' });
const dj   = (n, nome, h = '14:00:00') => ({ nome, data: `${dia(n)}T${h}.000Z` });

test('TJSP só com e-SAJ: quando o DataJud volta, o período do e-SAJ não repete; o resto entra (servidor = navegador)', () => {
  const proc = { numero: '1004428-91.2026.8.26.0100', created_at: `${dia(300)}T00:00:00`, nome: 'X', notificacao_pendente: false,
    movimentos_recentes: [esaj(3, 'Remetido ao DJE'), esaj(20, 'Despacho Proferido'), esaj(60, 'Distribuído Livremente')] };
  const resposta = [dj(1, 'Sentença'), dj(3, 'Publicação'), dj(20, 'Despacho'), dj(60, 'Distribuição'), dj(90, 'Petição')];
  const s = montarNovidadesDatajud(proc, resposta);
  const nav = funcoesDoNavegador()._atualizacaoDatajud(proc, { movimentos: resposta });
  for (const [nome, r] of [['servidor', s], ['navegador', nav]]) {
    const nomes = r.upd.movimentos_recentes.map(m => m.nome);
    assert.deepEqual(nomes, ['Sentença', 'Remetido ao DJE', 'Despacho Proferido', 'Distribuído Livremente', 'Petição'], `${nome}: período do e-SAJ repetido ou perdido`);
    assert.ok(r.novos.every(m => m.nome === 'Sentença'), `${nome}: avisou dia do período do e-SAJ`);
  }
  assert.deepEqual(s.novos.map(m => m.nome), ['Sentença'], 'servidor: aviso errado');
  // 2ª rodada (DataJud já gravou "Sentença"; o e-SAJ trouxe mais um dia depois): nada muda, nada avisa
  const depois = { ...proc, movimentos_recentes: [esaj(0, 'Conclusos'), ...s.upd.movimentos_recentes] };
  const s2 = montarNovidadesDatajud(depois, resposta);
  assert.equal(s2.novos.length, 0, 'avisou de novo');
  assert.deepEqual(s2.upd.movimentos_recentes.map(m => m.nome), ['Conclusos', 'Sentença', 'Remetido ao DJE', 'Despacho Proferido', 'Distribuído Livremente', 'Petição'],
    'o período cresceu e engoliu o dia que só o DataJud trouxe');
});

test('TJSP com DataJud antigo + e-SAJ da pane: só os dias do e-SAJ saem do DataJud; reimportação igual', () => {
  const numero = '1510028-13.2020.8.26.0014';
  const salvos = [esaj(5, 'Remetido ao DJE'), esaj(40, 'Certidão de Publicação Expedida'), dj(50, 'Juntada de Petição')];
  const resposta = [dj(2, 'Decisão'), dj(30, 'Conclusão'), dj(45, 'Expedição de documento'), dj(50, 'Juntada de Petição')];
  // O e-SAJ foi gravado a partir do último DataJud salvo (dia 50): o dia 45, sem e-SAJ, também é do período.
  const esperado = ['Decisão', 'Remetido ao DJE', 'Certidão de Publicação Expedida', 'Juntada de Petição'];
  const proc = { numero, created_at: `${dia(300)}T00:00:00`, nome: 'X', notificacao_pendente: false, movimentos_recentes: salvos };
  assert.deepEqual(montarNovidadesDatajud(proc, resposta).upd.movimentos_recentes.map(m => m.nome), esperado);
  assert.deepEqual(funcoesDoNavegador()._atualizacaoDatajud(proc, { movimentos: resposta }).upd.movimentos_recentes.map(m => m.nome), esperado);
  assert.deepEqual(mesclarHistorico(salvos, resposta, numero).map(m => m.nome), esperado);
  assert.deepEqual(funcoesDoNavegador()._mesclarHistorico(salvos, resposta, numero).map(m => m.nome), esperado);
  // Outro tribunal: nada muda
  assert.equal(tirarDiasDoEsaj('1000735-15.2026.8.13.0245', salvos, resposta).length, resposta.length);
  // Resposta toda dentro do período do e-SAJ não apaga o DataJud salvo
  assert.deepEqual(montarNovidadesDatajud(proc, [dj(30, 'Conclusão')]).upd.movimentos_recentes.map(m => m.nome),
    ['Remetido ao DJE', 'Certidão de Publicação Expedida', 'Juntada de Petição']);
});

test('TJAL: período do e-SAJ vale igual ao TJSP; fases do STJ (com hora) de quem subiu não contam como e-SAJ (servidor = navegador)', () => {
  const numero = '0700123-45.2023.8.02.0001';
  const stj = (n, nome) => ({ nome, data: `${dia(n)}T15:42:07`, _fonte: 'pje' });
  const nav = funcoesDoNavegador();
  // Só fases do STJ salvas: nenhum dia do DataJud do TJAL sai
  const soStj = [stj(10, 'Conclusos para decisão ao Ministro'), stj(40, 'Distribuído por sorteio')];
  const resposta = [dj(5, 'Decisão'), dj(10, 'Remessa'), dj(40, 'Remessa')];
  assert.equal(tirarDiasDoEsaj(numero, soStj, resposta).length, 3, 'servidor: fase do STJ virou período do e-SAJ');
  const procStj = { numero, created_at: `${dia(300)}T00:00:00`, nome: 'X', notificacao_pendente: false, movimentos_recentes: soStj };
  assert.ok(nav._atualizacaoDatajud(procStj, { movimentos: resposta }).upd.movimentos_recentes.some(m => m.nome === 'Remessa' && m.data.startsWith(dia(40))),
    'navegador: fase do STJ virou período do e-SAJ');
  // e-SAJ do TJAL: o período sai do DataJud, como no TJSP
  const salvos = [esaj(5, 'Ato Publicado'), esaj(20, 'Despacho de Mero Expediente'), ...soStj];
  const esperado = ['Ato Publicado', 'Conclusos para decisão ao Ministro', 'Despacho de Mero Expediente', 'Distribuído por sorteio'];
  assert.deepEqual(mesclarHistorico(salvos, [dj(5, 'Publicação'), dj(20, 'Despacho')], numero).map(m => m.nome), esperado);
  assert.deepEqual(nav._mesclarHistorico(salvos, [dj(5, 'Publicação'), dj(20, 'Despacho')], numero).map(m => m.nome), esperado);
});

test('TJAL: andamentos embutidos na página — só a tabela completa (a de "últimas" repete os primeiros)', () => {
  const linha = (d, t) => `<tr class="fundoClaro containerMovimentacao"><td class="dataMovimentacao">${d}</td><td></td>` +
    `<td class="descricaoMovimentacao">${t}<br/><span style="">Relação: 0290/2026</span></td></tr>`;
  const html = `<table id="tabelaUltimasMovimentacoes">${linha('02/09/2026', 'Ato Publicado')}</table>` +
    `<table id="tabelaTodasMovimentacoes">${linha('02/09/2026', 'Ato Publicado')}${linha('01/09/2026', 'Despacho de Mero Expediente')}</table>`;
  const m = lerAndamentosEmbutidosEsaj(html);
  assert.deepEqual(m.map(x => x.nome), ['Ato Publicado — Relação: 0290/2026', 'Despacho de Mero Expediente — Relação: 0290/2026']);
  assert.equal(m[1].data, '2026-09-01T00:00:00');
  // 2º grau (linhas movimentacaoProcesso)
  const h2 = '<table id="tabelaTodasMovimentacoes"><tr class="fundoClaro movimentacaoProcesso"><td class="dataMovimentacaoProcesso">05/11/2026</td>' +
    '<td></td><td class="descricaoMovimentacaoProcesso">Arquivado Definitivamente</td></tr></table>';
  assert.deepEqual(lerAndamentosEmbutidosEsaj(h2), [{ nome: 'Arquivado Definitivamente', data: '2026-11-05T00:00:00' }]);
});

// ── Índices do DataJud (revisão de 15/12/2026, conferidos na API) ──
test('índice do DataJud pelo número: TST/TSE existem, STF não é consultado (servidor = navegador)', () => {
  const linhas = fs.readFileSync(path.join(RAIZ, 'js', 'dashboard.js'), 'utf8').split(/\r?\n/);
  const a = linhas.findIndex(l => /^const _UF_TRE = /.test(l));
  const c = linhas.findIndex(l => /^function _temDatajud\(/.test(l));
  const d = linhas.findIndex((l, j) => j > c && l === '}');
  assert.ok(a >= 0 && c > a && d > c, 'funções do navegador não encontradas — mudaram de nome?');
  const { _indiceDoNumero, _temDatajud } = new Function(linhas.slice(a, d + 1).join('\n') + '; return { _indiceDoNumero, _temDatajud };')();

  const casos = {
    '0000001-00.2026.5.00.0000': 'api_publica_tst',
    '0000001-00.2026.6.00.0000': 'api_publica_tse',
    '0000001-00.2026.6.07.0000': 'api_publica_tre-df',
    '0000001-00.2026.8.07.0001': 'api_publica_tjdft',
    '0000001-00.2026.8.26.0100': 'api_publica_tjsp',
    '0000001-00.2026.5.02.0000': 'api_publica_trt2',
    '0000001-00.2026.3.00.0000': 'api_publica_stj',
    '0000001-00.2026.1.00.0000': 'api_publica_stf',
    '0000001-00.2026.9.26.0000': 'api_publica_tjmsp',
    '00000010020268070001':      'api_publica_tjdft',   // sem máscara
    '0000001-00.2026.2.00.0000': null,                  // CNJ: sem índice
  };
  for (const [numero, esperado] of Object.entries(casos)) {
    assert.equal(datajudIndexFromNumero(numero), esperado, `servidor: ${numero}`);
    assert.equal(_indiceDoNumero(numero), esperado, `navegador: ${numero}`);
  }
  for (const [index, esperado] of [['api_publica_tjsp', true], ['api_publica_tre-df', true], ['api_publica_stf', false],
                                    [null, false], ['api_publica_tjsp/_search?x', false], ['../x', false]]) {
    assert.equal(temDatajud(index), esperado, `servidor: ${index}`);
    assert.equal(_temDatajud(index), esperado, `navegador: ${index}`);
  }
});

test('DataJud, 1ª sincronização (só DJEN salvo): só o andamento mais recente pode avisar — servidor = navegador', () => {
  const procSoDjen = { movimentos_recentes: [{ nome: 'DJEN — Intimação', data: `${dia(20)}T00:00:00`, _fonte: 'djen' }],
    created_at: `${dia(25)}T00:00:00`, notificacao_pendente: false, novos_movimentos: [], nome: 'X', numero: '1' };
  const resposta = [
    { nome: 'Decisão interlocutória', data: `${dia(3)}T10:00:00` },
    { nome: 'Audiência designada',    data: `${dia(8)}T10:00:00` },
  ];
  const srv = montarNovidadesDatajud(procSoDjen, resposta);
  const nav = funcoesDoNavegador()._atualizacaoDatajud(procSoDjen, { movimentos: resposta });
  assert.deepEqual(srv.novos.map(m => m.nome), ['Decisão interlocutória']);
  assert.deepEqual(nav.novos.map(m => m.nome), srv.novos.map(m => m.nome), 'navegador diverge do servidor na 1ª sincronização');
  assert.ok(nav.upd.movimentos_recentes.some(m => m.nome === 'DJEN — Intimação'), 'navegador apagou o DJEN');
});
