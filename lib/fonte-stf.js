// Fonte de andamentos: acompanhamento processual do portal do STF.
//
// Aberto, sem login nem captcha (conferido em 02/12/2026):
//   GET portal.stf.jus.br/processos/listarProcessos.asp?numeroUnico=<20 dígitos>
//       → redireciona para detalhe.asp?incidente=N (processo achado)
//   GET portal.stf.jus.br/processos/abaAndamentos.asp?incidente=N
//       → HTML: .andamento-item com .andamento-data (dd/mm/aaaa), h5.andamento-nome
//         e o complemento no div .col-md-9 seguinte.
// O STF não publica no DJEN (tem DJe próprio) — por isso esta fonte importa.
//
// LIMITAÇÃO: o andamento vem só com a DATA (sem hora) e com nomes diferentes
// dos do DataJud. Fica gravado como "AAAA-MM-DDT00:00:00"; a regra contra aviso
// em dobro com o DataJud está em lib/sync-comum.js (montarNovidadesDatajud).
//
// Mesmo formato de saída de lib/fonte-pje.js → buscarProcessoPje.

import { mascararCpf } from './fonte-comum.js';

export const STF_PORTAL = 'https://portal.stf.jus.br/processos';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

async function getHtml(url, referer) {
  const r = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR', ...(referer ? { Referer: referer } : {}) },
    signal: AbortSignal.timeout(25000),
  });
  if (!r.ok) throw new Error(`STF respondeu ${r.status}`);
  return { url: r.url, html: await r.text() };
}

const textoLimpo = s => String(s || '')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/\s+/g, ' ').trim();

// "01/12/2014" → "2014-12-01T00:00:00" (só data — ver LIMITAÇÃO acima)
export function dataStfParaIso(s) {
  const m = String(s || '').match(/(\d{2})\/(\d{2})\/(\d{4})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}T00:00:00` : null;
}

// Lê os andamentos do HTML da aba (exportada para teste, sem rede).
export function lerAndamentosStf(html) {
  const itens = String(html || '').split(/<div class="andamento-item/).slice(1);
  const movimentos = [];
  for (const item of itens) {
    const data = dataStfParaIso(item.match(/andamento-data[^"]*"[^>]*>([^<]*)</)?.[1]);
    const nome = textoLimpo(item.match(/<h5 class="andamento-nome[^"]*"[^>]*>([\s\S]*?)<\/h5>/)?.[1]);
    if (!data || !nome) continue;
    const compl = textoLimpo(item.match(/<div class="col-md-9[^"]*"[^>]*>([\s\S]*?)<\/div>/)?.[1]);
    const completo = compl ? `${nome} ${compl}` : nome;
    movimentos.push({ nome: mascararCpf(completo.slice(0, 300)), data });
  }
  return movimentos;   // o portal já lista do mais recente para o mais antigo
}

export async function buscarProcessoStf(numero) {
  const digitos = String(numero || '').replace(/\D/g, '');
  if (digitos.length !== 20) return null;
  const busca = await getHtml(`${STF_PORTAL}/listarProcessos.asp?numeroUnico=${digitos}`);
  const incidente = busca.url.match(/incidente=(\d+)/)?.[1] || busca.html.match(/detalhe\.asp\?incidente=(\d+)/)?.[1];
  if (!incidente) return null;

  const detalhe = `${STF_PORTAL}/detalhe.asp?incidente=${incidente}`;
  const aba = await getHtml(`${STF_PORTAL}/abaAndamentos.asp?incidente=${incidente}&imprimir=`, detalhe);
  const movimentos = lerAndamentosStf(aba.html);
  // "AÇÃO DIRETA DE INCONSTITUCIONALIDADE" (div.processo-classe); "ADI 4277" (input#classe-numero-processo)
  const classe = textoLimpo(busca.html.match(/class="processo-classe[^"]*"[^>]*>([\s\S]*?)</)?.[1]) || null;
  const registro = busca.html.match(/id="classe-numero-processo"[^>]*value="([^"]+)"/)?.[1] || null;

  return {
    fonte: 'STF (portal)',
    numero: digitos,
    classe,
    registro,   // número tradicional do STF ("ADI 4277") — o sistema guarda em numero_registro_superior
    assunto: null,
    ultimaMovimentacao: movimentos[0]?.nome || null,
    totalMovimentos: movimentos.length,
    movimentos,
  };
}
