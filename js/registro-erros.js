// Erros não tratados da tela do advogado → error_log (origem 'navegador'),
// pela função registrar_erro_navegador (migration_erros_navegador.sql).
// Fica no nosso banco — nada vai para serviço de fora. Nunca pode quebrar a página.
(function () {
  const MAX_POR_PAGINA = 10;
  const enviados = new Set();
  let total = 0;

  // Ruído que não é bug nosso: extensão do navegador, script de outro site
  // (o navegador esconde a mensagem: "Script error."), internet caída.
  const RUIDO = /^Script error\.?$|ResizeObserver loop|Failed to fetch|NetworkError|Load failed|network error|AbortError|signal is aborted/i;
  const EXTENSAO = /(?:chrome|moz|safari(?:-web)?)-extension:\/\//;

  const encurtar = (s, n) => String(s || '').split(location.origin).join('').slice(0, n);

  function registrar(tipo, mensagem, extra) {
    try {
      mensagem = String(mensagem || '').trim();
      if (!mensagem || RUIDO.test(mensagem)) return;
      if (EXTENSAO.test((extra.arquivo || '') + ' ' + (extra.stack || ''))) return;
      if (extra.arquivo && !String(extra.arquivo).startsWith(location.origin)) return;
      if (enviados.has(mensagem) || total >= MAX_POR_PAGINA) return;
      if (typeof _supabase === 'undefined' || !navigator.onLine) return;
      enviados.add(mensagem);
      total++;

      const detalhes = {
        tipo,
        arquivo: extra.arquivo ? encurtar(extra.arquivo, 200) : null,
        linha: extra.linha || null,
        coluna: extra.coluna || null,
        stack: extra.stack ? encurtar(extra.stack, 1500) : null,
        tela: document.querySelector('.page.active')?.id || null,
        url: location.pathname,
        navegador: String(navigator.userAgent || '').slice(0, 200),
      };
      Promise.resolve(_supabase.rpc('registrar_erro_navegador', { p_mensagem: mensagem.slice(0, 500), p_detalhes: detalhes }))
        .catch(() => {});
    } catch (_) { /* o registro de erro nunca gera outro erro */ }
  }

  window.addEventListener('error', (ev) => {
    if (!ev || !ev.message) return;   // falha ao carregar imagem/script não traz mensagem
    registrar('erro', ev.message, {
      arquivo: ev.filename, linha: ev.lineno, coluna: ev.colno, stack: ev.error && ev.error.stack,
    });
  });

  window.addEventListener('unhandledrejection', (ev) => {
    const r = ev && ev.reason;
    if (r == null) return;
    const msg = r instanceof Error ? r.message
      : typeof r === 'object' ? [r.message, r.code && `(código ${r.code})`].filter(Boolean).join(' ') || JSON.stringify(r).slice(0, 300)
      : String(r);
    registrar('promessa', msg, { stack: r instanceof Error ? r.stack : null });
  });
})();
