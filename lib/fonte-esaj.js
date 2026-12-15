// Fonte de andamentos: consulta pública do e-SAJ do TJSP e do TJAL (1º e 2º grau).
//
// TJAL (conferido em 14/12/2026): versão antiga do e-SAJ — sem a rota ajax (respondia
// 400), mas a página do processo já traz TODOS os andamentos (tabelaTodasMovimentacoes),
// com as mesmas classes de linha. 2º grau em cposg5. Sem captcha.
//
// Por que existe: na pane de nov/2026 o DataJud parou o TJSP em 26/10 e o TJSP
// não tem PJe. O eproc do TJSP (para onde os processos estão migrando) derruba
// acesso automatizado — fora de cogitação. O e-SAJ é aberto (sem login, sem
// captcha; conferido em 07/12/2026) e a maioria dos processos ainda tramita lá.
//
//   1º grau: GET cpopg/search.do?...  → página show.do do processo
//            GET cpopg/carregarMovimentacoesAjax.do?processo.codigo=X&processo.foro=Y[&cursor=]
//   2º grau: GET cposg/search.do?...  → página show.do (código no JS: cdProcessoMovimentacoes)
//            GET cposg/carregarMovimentacoesAjax.do?cdProcesso=X[&cursor=]
// O ajax devolve 5 andamentos por vez, do mais recente ao mais antigo, e o
// cursor da página seguinte (no link "Mais" ou em tr#metaPaginaMovimentacoes).
// Precisa do cookie da busca.
//
// LIMITAÇÃO (igual ao STF): andamento só com DATA, sem hora, e com nomes
// diferentes dos do DataJud. Gravado como "AAAA-MM-DDT00:00:00" e marcado
// soData — montarNovidadesPje não regrava dias já cobertos pelo DataJud.
//
// Processo MIGRADO para o eproc: o último andamento é "Remetidos os autos em
// razão de migração para outro sistema" e o e-SAJ congela. Volta com
// migrado: true — o worker grava o histórico mas não marca como verificado.
//
// Se o site pedir captcha/verificação de robô, lança erro com `parar: true`:
// a rodada para inteira — nunca tentar contornar.
//
// Mesmo formato de saída de lib/fonte-pje.js → buscarProcessoPje.

import { mascararCpf } from './fonte-comum.js';

// tr: código do tribunal no número CNJ (J = 8). embutido: andamentos na própria página.
export const TRIBUNAIS_ESAJ = {
  TJSP: { base: 'https://esaj.tjsp.jus.br', tr: '26', segundoGrau: 'cposg',  embutido: false },
  TJAL: { base: 'https://www2.tjal.jus.br', tr: '02', segundoGrau: 'cposg5', embutido: true },
};
export const ESAJ_TJSP = TRIBUNAIS_ESAJ.TJSP.base;
export const ESAJ_TJAL = TRIBUNAIS_ESAJ.TJAL.base;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const ESPERA_MS  = 30000;
const PAUSA_MS   = 1000;   // entre as requisições de um mesmo processo
const POR_PAGINA = 5;      // fixo no e-SAJ
const MAX_PAGINAS = 20;    // 100 andamentos
const dormir = ms => new Promise(r => setTimeout(r, ms));

// Redirecionamento seguido à mão, levando o cookie: o TJAL cria a sessão na
// resposta 302 da busca e, sem o cookie, a página do processo fica pendurada
// até o tempo esgotar (o fetch automático não leva cookie).
const juntarCookies = (antigo, r) => {
  const mapa = new Map(String(antigo || '').split('; ').filter(Boolean).map(c => [c.split('=')[0], c]));
  for (const c of r.headers.getSetCookie?.() || []) { const par = c.split(';')[0]; mapa.set(par.split('=')[0], par); }
  return [...mapa.values()].join('; ');
};
async function getHtml(url, cookie) {
  let r;
  for (let saltos = 0; ; saltos++) {
    r = await fetch(url, {
      redirect: 'manual',
      headers: {
        'User-Agent': UA, 'Accept-Language': 'pt-BR',
        ...(cookie ? { Cookie: cookie, 'X-Requested-With': 'XMLHttpRequest' } : {}),
      },
      signal: AbortSignal.timeout(ESPERA_MS),
    });
    cookie = juntarCookies(cookie, r);
    const destino = r.status >= 300 && r.status < 400 && r.headers.get('location');
    if (!destino) break;
    if (saltos >= 5) throw new Error('e-SAJ redirecionou demais');
    await r.body?.cancel();
    url = new URL(destino, url).href;
  }
  if (!r.ok) throw new Error(`e-SAJ respondeu ${r.status}`);
  const html = await r.text();
  if (/g-recaptcha|hcaptcha|cf-turnstile|challenge-platform/i.test(html)) {
    throw Object.assign(new Error('e-SAJ pediu verificação de robô (captcha) — rodada interrompida, nada foi contornado'), { parar: true });
  }
  return { html, cookie: cookie || '', url };
}

// &ccedil; &atilde; &ordm; ... → caractere (o e-SAJ mistura UTF-8 e entidades)
const MARCAS = { acute: '́', grave: '̀', circ: '̂', tilde: '̃', cedil: '̧', uml: '̈' };
const ENTIDADES = { nbsp: ' ', amp: '&', acute: "'", quot: '"', apos: "'", lt: '<', gt: '>', ordm: 'º', ordf: 'ª', deg: '°', sect: '§', ndash: '–', mdash: '—' };
export function decodificarEntidades(s) {
  return String(s || '')
    .replace(/&([a-zA-Z])(acute|grave|circ|tilde|cedil|uml);/g, (_, l, m) => (l + MARCAS[m]).normalize('NFC'))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (t, n) => ENTIDADES[n.toLowerCase()] ?? t);
}
const textoLimpo = s => decodificarEntidades(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

// "04/12/2026" → "2026-12-04T00:00:00" (só data — ver LIMITAÇÃO acima)
export function dataEsajParaIso(s) {
  const m = String(s || '').match(/(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}T00:00:00` : null;
}

// Complemento que muda depois de gravado (situação da intimação no portal:
// "Aguardando..." → "Prazo Expirado - Intimação de Portal Eletrônico") faria o
// mesmo andamento voltar como inédito. Fica só o título nesses casos.
const COMPLEMENTO_MUTAVEL = /portal eletr[oô]nico|prazo (expirado|em curso|aberto)|aguardando (leitura|ci[eê]ncia)|ci[eê]ncia (expressa|t[aá]cita)/i;

// Lê as linhas de andamento de uma resposta do ajax (1º ou 2º grau) — exportada para teste, sem rede.
export function lerAndamentosEsaj(html) {
  const movimentos = [];
  for (const [tr] of String(html || '').matchAll(/<tr[^>]*class="[^"]*(?:containerMovimentacao|movimentacaoProcesso)[^"]*"[\s\S]*?<\/tr>/g)) {
    const data = dataEsajParaIso(tr.match(/class="dataMovimentacao(?:Processo)?"[^>]*>([\s\S]*?)<\/td>/)?.[1]);
    const desc = tr.match(/class="descricaoMovimentacao(?:Processo)?"[^>]*>([\s\S]*?)<\/td>/)?.[1] || '';
    const titulo = textoLimpo(desc.split(/<br\s*\/?>/i)[0]);
    if (!data || !titulo) continue;
    let compl = textoLimpo(desc.match(/<span[^>]*>([\s\S]*?)<\/span>/)?.[1]);
    if (COMPLEMENTO_MUTAVEL.test(compl)) compl = '';
    movimentos.push({ nome: mascararCpf((compl ? `${titulo} — ${compl}` : titulo).slice(0, 300)), data });
  }
  return movimentos;
}

// Cursor da próxima página (null = acabou). Cada grau marca de um jeito:
//   2º grau: 1ª resposta no a#linkMaisRecolherMovimentacoes; seguintes em
//            tr#metaPaginaMovimentacoes (data-tem-mais-paginas="true")
//   1º grau: 1ª resposta no input#cursorMovimentacoesPaginado; seguintes em tr#trCursorMovimentacoes
export function cursorSeguinteEsaj(html) {
  const h = String(html || '');
  const meta = h.match(/<tr[^>]*id="metaPaginaMovimentacoes"[^>]*>/)?.[0];
  if (meta) return /data-tem-mais-paginas="true"/.test(meta) ? (meta.match(/data-cursor="([^"]+)"/)?.[1] || null) : null;
  const tag = h.match(/<tr[^>]*id="trCursorMovimentacoes"[^>]*>/)?.[0]
           || h.match(/<a[^>]*id="linkMaisRecolherMovimentacoes"[^>]*>/)?.[0];
  if (tag) return tag.match(/data-cursor="([^"]+)"/)?.[1] || null;
  const input = h.match(/<input[^>]*id="cursorMovimentacoesPaginado"[^>]*>/)?.[0];
  return input?.match(/value="([^"]+)"/)?.[1] || null;
}

// Página da busca sem o processo: não existe, ou segredo de justiça (pede senha —
// fica de fora, nunca tentar contornar). Qualquer outra página inesperada é erro.
// Para o log: o que era a página inesperada (título + começo do texto da mensagem).
const resumoPagina = html => textoLimpo((html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '') + ' · ' +
  (html.match(/id="(?:mensagemRetorno|spwTabelaMensagem)"[\s\S]{0,600}/)?.[0] || '').replace(/<script[\s\S]*?<\/script>/gi, '')).slice(0, 160);

const NAO_EXISTE = /N[ãa]o existem informa[çc][õo]es dispon[íi]veis|Nenhum processo encontrado/i;
const SEGREDO    = /id="senhaProcesso"|segredo de justi[çc]a/i;

const MIGRADO = /migra[cç][aã]o para outro sistema/i;

function partesDoNumero(numero, trTribunal) {
  const m = String(numero || '').replace(/\D/g, '').match(/^(\d{7})(\d{2})(\d{4})(\d)(\d{2})(\d{4})$/);
  if (!m) return null;
  const [, seq, dv, ano, j, tr, foro] = m;
  if (j !== '8' || tr !== trTribunal) return null;   // número de outro tribunal
  return { formatado: `${seq}-${dv}.${ano}.${j}.${tr}.${foro}`, seqDvAno: `${seq}-${dv}.${ano}`, foro, segundoGrau: foro === '0000' };
}

// Andamentos embutidos na página (TJAL): só a tabela completa — a de "últimas"
// repete os 5 primeiros. 100 no máximo, como a paginação do TJSP.
export function lerAndamentosEmbutidosEsaj(html) {
  const h = String(html || '');
  const i = h.indexOf('id="tabelaTodasMovimentacoes"');
  return lerAndamentosEsaj(i >= 0 ? h.slice(i) : h).slice(0, MAX_PAGINAS * POR_PAGINA);
}

// Busca o processo e os andamentos mais recentes.
// paginas: equivalência com a fonte do PJe (1 = ~15 andamentos); ate: 'AAAA-MM-DD' —
// para de paginar quando o andamento mais antigo da página é anterior a esse dia
// (o worker passa o último dia já salvo). Devolve null se o processo não existe.
export async function buscarProcessoEsaj(numero, { paginas = 1, ate = null, tribunal = 'TJSP' } = {}) {
  const t = TRIBUNAIS_ESAJ[tribunal];
  const n = t && partesDoNumero(numero, t.tr);
  if (!n) return null;
  const base = `${t.base}/${n.segundoGrau ? t.segundoGrau : 'cpopg'}`;
  const q = new URLSearchParams(n.segundoGrau
    ? { conversationId: '', paginaConsulta: '0', cbPesquisa: 'NUMPROC', numeroDigitoAnoUnificado: n.seqDvAno, foroNumeroUnificado: n.foro,
        dePesquisaNuUnificado: n.formatado, dePesquisa: '', tipoNuProcesso: 'UNIFICADO' }
    : { conversationId: '', cbPesquisa: 'NUMPROC', numeroDigitoAnoUnificado: n.seqDvAno, foroNumeroUnificado: n.foro,
        'dadosConsulta.valorConsultaNuUnificado': n.formatado, 'dadosConsulta.valorConsulta': '', 'dadosConsulta.tipoNuProcesso': 'UNIFICADO' });
  if (n.segundoGrau) q.append('dePesquisaNuUnificado', 'UNIFICADO');

  // Página do processo: tem o número (id="numeroProcesso") ou, em parte do 2º grau, só o
  // código dos andamentos no JS.
  const abriu = h => /id="numeroProcesso"|cdProcessoMovimentacoes\s*=/.test(h);
  const mesmoNumero = s => String(s || '').replace(/\D/g, '') === n.formatado.replace(/\D/g, '');
  let { html, cookie, url } = await getHtml(`${base}/search.do?${q}`);
  if (!abriu(html)) {
    if (SEGREDO.test(html) || NAO_EXISTE.test(html)) return null;
    // Mais de um resultado. 2º grau com incidentes/recursos: "Selecione o processo" — o 1º
    // radio processoSelecionado seguido do próprio número é o principal. 1º grau: lista
    // #listagemDeProcessos com a.linkProcesso — abre o 1º com o próprio número.
    const escolha = html.match(/name="processoSelecionado"[^>]*value="([A-Z0-9]+)"[\s\S]{0,400}?modal__process-choice__number">\s*([\d.\-]+)/);
    const link = [...html.matchAll(/<a[^>]*href="([^"]*show\.do\?[^"]*)"[^>]*class="linkProcesso"[^>]*>\s*([\d.\-]+)\s*<\/a>/g)]
      .find(([, , num]) => mesmoNumero(num))?.[1];
    let destino = null;
    if (escolha && mesmoNumero(escolha[2])) destino = `${base}/show.do?processo.codigo=${escolha[1]}`;
    else if (link) destino = new URL(link.replace(/&amp;/g, '&'), t.base).href;
    if (!destino) throw new Error(`e-SAJ devolveu uma página inesperada na busca (${resumoPagina(html)})`);
    await dormir(PAUSA_MS);
    ({ html, cookie, url } = await getHtml(destino, cookie));
    if (!abriu(html)) {
      if (SEGREDO.test(html)) return null;
      throw new Error(`e-SAJ devolveu uma página inesperada ao abrir o processo (${resumoPagina(html)})`);
    }
  }

  const urlAjax = t.embutido ? null : n.segundoGrau
    ? (() => { const cd = html.match(/cdProcessoMovimentacoes\s*=\s*'([^']+)'/)?.[1]; return cd && `${base}/carregarMovimentacoesAjax.do?cdProcesso=${encodeURIComponent(cd)}`; })()
    : (() => {
        // Código do próprio processo: o da URL final (o HTML também tem links de apensos/incidentes).
        const cod  = url.match(/[?&]processo\.codigo=([A-Z0-9]+)/)?.[1] || html.match(/processo\.codigo=([A-Z0-9]+)/)?.[1];
        const foro = url.match(/[?&]processo\.foro=(\d+)/)?.[1] || html.match(/processo\.foro=(\d+)/)?.[1];
        return cod && `${base}/carregarMovimentacoesAjax.do?processo.codigo=${cod}&processo.foro=${foro || ''}`;
      })();

  const movimentos = t.embutido ? lerAndamentosEmbutidosEsaj(html) : [];
  if (urlAjax) {
    const limite = Math.min(MAX_PAGINAS, Math.max(1, paginas) * 3);
    let cursor = null;
    for (let p = 0; p < limite; p++) {
      await dormir(PAUSA_MS);
      const r = await getHtml(cursor ? `${urlAjax}&cursor=${encodeURIComponent(cursor)}` : urlAjax, cookie);
      const pag = lerAndamentosEsaj(r.html);
      movimentos.push(...pag);
      cursor = cursorSeguinteEsaj(r.html);
      if (!cursor || pag.length < POR_PAGINA) break;
      if (ate && pag.at(-1).data.slice(0, 10) < ate) break;
    }
  }

  const situacao = textoLimpo(html.match(/id="(?:labelSituacaoProcesso|situacaoProcesso)"[^>]*>([^<]*)</)?.[1]) || null;
  const campo = id => textoLimpo(html.match(new RegExp(`id="${id}"[^>]*>([\\s\\S]*?)</(?:div|span|td)>`))?.[1]) || null;
  return {
    fonte: `e-SAJ ${tribunal} ${n.segundoGrau ? 2 : 1}º grau`,
    numero: n.formatado,
    classe: campo('classeProcesso'),
    assunto: campo('assuntoProcesso'),
    situacao,
    migrado: movimentos.some(m => MIGRADO.test(m.nome)),
    soData: true,
    ultimaMovimentacao: movimentos[0]?.nome || null,
    totalMovimentos: movimentos.length,
    movimentos,   // mais recente primeiro
  };
}
