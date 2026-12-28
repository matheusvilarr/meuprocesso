// Página pública do advogado na Conecta Jurídico: meuprocesso.app.br/adv/<usuario>.
// O vercel.json reescreve para api/verificar-oab?pagina=<usuario> (sem função nova: o limite é 12).
//  GET  → HTML montado aqui no servidor: a prévia do link no WhatsApp sai com foto e nome, e o Google acha.
//  POST → formulário do cliente: vai por e-mail ao advogado, com "responder" apontando para o cliente.
//         O texto não fica guardado; conecta_contatos só guarda quem recebeu e um código do IP, para limitar spam.
// Só aparece perfil validado com usuário escolhido. Antes do lançamento, só o de admin (para testar).
import { createHmac } from 'node:crypto';
import { cabecalho, rodape, enviarEmail, lerOab } from './sync-comum.js';

const SITE = 'https://www.meuprocesso.app.br'; // canonical com www: o sem-www redireciona (308) pra cá, como o index.html
const RE_USUARIO = /^[a-z0-9](?:[a-z0-9.]{1,28})[a-z0-9]$/; // o mesmo CHECK de migration_conecta_pagina.sql
const RE_EMAIL = /^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$/;
const LIMITES = { porIpHora: 3, porAdvogadoDia: 10, totalDia: 40 }; // o total protege a cota da Resend (100/dia)
const TIPOS = { assumo: 'assume a causa', divido: 'divide a causa', audiencia: 'faz audiência ou diligência', parecer: 'dá parecer ou consultoria' };

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const primeiro = n => String(n || '').trim().split(/\s+/)[0] || '';
const oabTexto = oab => {
  const v = String(oab || '').split(',').map(lerOab).filter(Boolean);
  return v.length ? v.map(o => `${o.uf} ${o.num}`).join(', ') : String(oab || '');
};
const ufDe = p => p.uf || (lerOab(String(p.oab || '').split(',')[0]) || {}).uf || '';
// Telefone guardado só com dígitos; sem o 55 na frente, acrescenta
const zap = n => { const d = String(n || '').replace(/\D/g, ''); return d ? (d.length <= 11 ? '55' + d : d) : ''; };
const vcEsc = s => String(s ?? '').replace(/[\\,;]/g, c => '\\' + c).replace(/[\r\n]+/g, ' ');
// "Salvar na agenda": o cliente guarda o contato no celular sem digitar nada
function vcard(p, { nome, oab, whats, url }) {
  const l = ['BEGIN:VCARD', 'VERSION:3.0', `FN:${vcEsc(nome)}`, `N:${vcEsc(nome)};;;;`, `TITLE:${vcEsc(`Advocacia · OAB/${oab}`)}`,
    whats && `TEL;TYPE=CELL:+${whats}`, p.contato_email && `EMAIL:${vcEsc(p.contato_email)}`, `URL:${url}`, 'END:VCARD'];
  return 'data:text/vcard;charset=utf-8,' + encodeURIComponent(l.filter(Boolean).join('\r\n'));
}

export async function paginaAdvogado(req, res, admin) {
  const usuario = String(req.query?.pagina || '').toLowerCase().slice(0, 30);
  const p = await carregar(admin, usuario);
  if (req.method === 'POST') return contato(req, res, admin, p);
  if (req.method !== 'GET') return res.status(405).end();
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (!p) {
    res.setHeader('Cache-Control', 'public, s-maxage=30');
    return res.status(404).send(naoEncontrada());
  }
  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
  return res.status(200).send(montarPagina(p));
}

async function carregar(admin, usuario) {
  if (!RE_USUARIO.test(usuario) || usuario.includes('..')) return null;
  const { data: p } = await admin.from('conecta_perfis').select('*').eq('usuario', usuario).eq('status', 'aprovado').maybeSingle();
  if (!p) return null;
  const [{ data: cfg }, { data: adm }, { data: u }] = await Promise.all([
    admin.from('conecta_config').select('lancado_em').maybeSingle(),
    admin.from('admins').select('user_id').eq('user_id', p.user_id).maybeSingle(),
    admin.auth.admin.getUserById(p.user_id),
  ]);
  if (!cfg?.lancado_em && !adm) return null;
  const email = u?.user?.email || null;
  // Quem desligou os e-mails do sistema não receberia a mensagem: aí o formulário nem aparece
  return { ...p, emailConta: email, formulario: !!(p.recebe_mensagens && email && !u.user.user_metadata?.emails_desativados) };
}

// ── formulário do cliente ──
async function contato(req, res, admin, p) {
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  if (b.site) return res.json({ ok: true }); // campo escondido: só robô preenche
  if (!p || !p.formulario) return res.status(404).json({ erro: 'Este advogado não está recebendo mensagens pela página agora.' });
  const nome = String(b.nome || '').replace(/\s+/g, ' ').trim().slice(0, 80); // vai no assunto do e-mail: uma linha só
  const tel = String(b.telefone || '').replace(/\D/g, '').slice(0, 13);
  const email = String(b.email || '').trim().slice(0, 120);
  const msg = String(b.mensagem || '').trim().slice(0, 1500);
  const erro = nome.length < 2 ? 'Escreva seu nome.'
    : tel && tel.length < 10 ? 'Confira o telefone, com DDD.'
    : email && !RE_EMAIL.test(email) ? 'Confira o e-mail.'
    : !tel && !email ? 'Deixe um telefone ou e-mail para receber a resposta.'
    : msg.length < 10 ? 'Conte um pouco sobre o que você precisa.'
    : b.aceite !== true ? 'Marque que concorda em enviar seus dados.' : '';
  if (erro) return res.status(400).json({ erro });

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || String(req.headers['x-real-ip'] || 'sem-ip');
  const ipHash = createHmac('sha256', process.env.SUPABASE_SERVICE_KEY || 'meuprocesso').update(ip).digest('hex').slice(0, 32);
  const desde = h => new Date(Date.now() - h * 3600 * 1000).toISOString();
  const contar = q => q.select('id', { count: 'exact', head: true });
  const [porIp, porAdv, total] = await Promise.all([
    contar(admin.from('conecta_contatos')).eq('ip_hash', ipHash).gt('criado_em', desde(1)),
    contar(admin.from('conecta_contatos')).eq('perfil', p.user_id).gt('criado_em', desde(24)),
    contar(admin.from('conecta_contatos')).gt('criado_em', desde(24)),
  ]);
  const falha = porIp.error || porAdv.error || total.error;
  if (falha) return res.status(500).json({ erro: 'Não deu para enviar agora. Tente de novo em instantes.' });
  if (porIp.count >= LIMITES.porIpHora || porAdv.count >= LIMITES.porAdvogadoDia || total.count >= LIMITES.totalDia) {
    return res.status(429).json({ erro: 'Muitas mensagens agora. Tente mais tarde ou use os outros contatos da página.' });
  }
  const { data: linha, error: errLog } = await admin.from('conecta_contatos').insert({ perfil: p.user_id, ip_hash: ipHash }).select('id').single();
  if (errLog) return res.status(500).json({ erro: 'Não deu para enviar agora. Tente de novo em instantes.' });
  try {
    const { assunto, html } = montarEmailContato(p, { nome, tel, email, msg });
    await enviarEmail(p.emailConta, assunto, html, { replyTo: email || undefined });
  } catch (_) {
    await admin.from('conecta_contatos').delete().eq('id', linha.id);
    return res.status(502).json({ erro: 'Não deu para enviar agora. Tente de novo em instantes.' });
  }
  return res.json({ ok: true });
}

export function montarEmailContato(p, { nome, tel, email, msg }) {
  const linha = (k, v) => v ? `<tr><td style="padding:4px 12px 4px 0;color:#6b7280;font-size:13px;vertical-align:top">${k}</td><td style="padding:4px 0;font-size:14px;color:#111827">${v}</td></tr>` : '';
  const whats = tel ? `https://wa.me/${zap(tel)}` : '';
  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
<div style="max-width:560px;margin:32px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.1)">
  ${cabecalho('Mensagem pela sua página')}
  <div style="padding:22px 24px 6px;font-size:14px;color:#374151;line-height:1.6">
    <p style="margin:0 0 12px">Olá, ${esc(primeiro(p.nome) || 'colega')}.</p>
    <p style="margin:0 0 12px"><b>${esc(nome)}</b> escreveu pela sua página no Meu Processo (meuprocesso.app.br/adv/${esc(p.usuario)}):</p>
    <div style="margin:0 0 16px;padding:12px 14px;background:#f5f5f2;border-radius:8px;white-space:pre-wrap">${esc(msg)}</div>
    <table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:0 0 16px">
      ${linha('Nome', esc(nome))}
      ${linha('Telefone', tel ? `<a href="${whats}" style="color:#0b63ad">${esc(tel)}</a> (WhatsApp)` : '')}
      ${linha('E-mail', email ? `<a href="mailto:${esc(email)}" style="color:#0b63ad">${esc(email)}</a>` : '')}
    </table>
    ${email ? '<p style="margin:0 0 12px">Para responder por e-mail, é só responder esta mensagem.</p>' : ''}
    <p style="margin:0 0 12px;font-size:12px;color:#6b7280">O Meu Processo não confere quem escreve pela página e não guarda esta mensagem. Desconfie de pedido de dinheiro ou de dados bancários.</p>
  </div>
  ${whats ? `<div style="text-align:center;padding:4px 24px 26px"><a href="${whats}" style="display:inline-block;background:#1a2e6b;color:#fff;text-decoration:none;padding:13px 30px;border-radius:8px;font-size:14px;font-weight:600">Responder pelo WhatsApp →</a></div>` : ''}
  ${rodape()}
</div>
</body></html>`;
  return { assunto: `Mensagem pela sua página: ${nome}`, html };
}

// ── página ──
function casca({ titulo, descricao, canonico, imagem, corpo, robots = 'index, follow', extraHead = '' }) {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titulo)}</title>
<meta name="description" content="${esc(descricao)}">
<meta name="robots" content="${robots}">
${canonico ? `<link rel="canonical" href="${esc(canonico)}">` : ''}
<meta property="og:type" content="profile">
<meta property="og:site_name" content="Meu Processo">
<meta property="og:title" content="${esc(titulo)}">
<meta property="og:description" content="${esc(descricao)}">
${canonico ? `<meta property="og:url" content="${esc(canonico)}">` : ''}
<meta property="og:image" content="${esc(imagem)}">
<meta name="twitter:card" content="summary">
<link rel="icon" type="image/png" href="/img/images/logo.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap" rel="stylesheet">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@tabler/icons-webfont@2.44.0/tabler-icons.min.css">
<link rel="stylesheet" href="/css/conecta-pagina.css">
${extraHead}
</head>
<body>
<header class="pg-top"><div class="pg-top-in">
  <a href="/" class="pg-marca"><img src="/img/images/logo-96.png" width="32" height="32" alt="">Meu Processo</a>
  <a href="#advogados" class="pg-top-link">Sou advogado</a>
</div></header>
${corpo}
<footer class="pg-rodape"><div class="pg-rodape-in">
  <p>Página informativa do advogado, conforme o Provimento 205/2021 da OAB. O Meu Processo não intermedeia a contratação nem participa dos honorários.</p>
  <p><a href="/">Meu Processo</a> · sistema de gestão para advogados · <a href="/privacidade">Privacidade</a></p>
</div></footer>
</body>
</html>`;
}

function naoEncontrada() {
  return casca({
    titulo: 'Página não encontrada · Meu Processo', descricao: 'Esta página de advogado não existe ou saiu do ar.',
    imagem: `${SITE}/img/screenshots/social.jpg`, robots: 'noindex',
    corpo: `<main class="pg-vazio"><div class="pg-cartao">
      <h1>Página não encontrada</h1>
      <p>O endereço pode estar errado, ou o advogado tirou a página do ar.</p>
      <a class="pg-btn" href="/">Conhecer o Meu Processo</a>
    </div></main>`,
  });
}

export function montarPagina(p) {
  const nome = p.nome || 'Advogado', pn = primeiro(nome), uf = ufDe(p), oab = oabTexto(p.oab);
  const onde = p.cidade ? `${p.cidade}–${p.uf || uf}` : uf;
  const atende = (p.atende || []).filter(x => x !== uf);
  const areas = p.areas || [];
  const canonico = `${SITE}/adv/${p.usuario}`;
  const descricao = [p.frase || (areas.length ? `Advocacia: ${areas.join(', ')}` : ''), onde, `OAB/${oab}`].filter(Boolean).join(' · ');
  const iniciais = nome.split(/\s+/).map(x => (x.match(/\p{L}/u) || [''])[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
  const insta = /^[A-Za-z0-9._]{1,30}$/.test(p.instagram || '') ? p.instagram : '';
  const linkedin = /^https:\/\/([a-z]{2,3}\.)?linkedin\.com\//i.test(p.linkedin || '') ? p.linkedin : '';
  const whats = zap(p.contato_whatsapp);
  const textoWhats = encodeURIComponent(`Olá, ${pn}. Vi sua página no Meu Processo e gostaria de falar sobre um caso.`);
  const tipos = (p.tipos || []).map(t => TIPOS[t]).filter(Boolean);

  const desde = Number(p.inscrito_desde) || 0;
  const temContato = !!(whats || p.formulario || p.contato_email);

  const acoes = [
    whats && `<a class="pg-btn zap" href="https://wa.me/${whats}?text=${textoWhats}" target="_blank" rel="noopener"><i class="ti ti-brand-whatsapp"></i>Conversar no WhatsApp</a>`,
    p.formulario && `<a class="pg-btn ${whats ? 'sec' : ''}" href="#contato"><i class="ti ti-message"></i>Enviar mensagem</a>`,
    p.contato_email && `<a class="pg-btn sec" href="mailto:${esc(p.contato_email)}"><i class="ti ti-mail"></i><span class="pg-btn-txt">${esc(p.contato_email)}</span></a>`,
  ].filter(Boolean).join('');
  // Barra fixa no celular: os dois jeitos mais rápidos de falar, sempre à mão
  const barra = [
    whats && `<a class="pg-btn zap" href="https://wa.me/${whats}?text=${textoWhats}" target="_blank" rel="noopener"><i class="ti ti-brand-whatsapp"></i>WhatsApp</a>`,
    p.formulario && `<a class="pg-btn ${whats ? 'sec' : ''}" href="#contato"><i class="ti ti-message"></i>Mensagem</a>`,
    !whats && !p.formulario && p.contato_email && `<a class="pg-btn" href="mailto:${esc(p.contato_email)}"><i class="ti ti-mail"></i>Enviar e-mail</a>`,
  ].filter(Boolean).join('');
  const redes = [
    linkedin && `<a href="${esc(linkedin)}" target="_blank" rel="noopener nofollow"><i class="ti ti-brand-linkedin"></i>LinkedIn</a>`,
    insta && `<a href="https://instagram.com/${esc(insta)}" target="_blank" rel="noopener nofollow"><i class="ti ti-brand-instagram"></i>@${esc(insta)}</a>`,
    (whats || p.contato_email) && `<a href="${vcard(p, { nome, oab, whats, url: canonico })}" download="${esc(p.usuario)}.vcf"><i class="ti ti-address-book"></i>Salvar na agenda</a>`,
    `<button type="button" class="pg-compartilhar" data-url="${esc(canonico)}" data-titulo="${esc(nome)}"><i class="ti ti-share"></i><span>Compartilhar</span></button>`,
  ].filter(Boolean).join('');
  const bloco = (titulo, html) => html ? `<section class="pg-cartao pg-bloco"><h2>${titulo}</h2>${html}</section>` : '';
  const dl = linhas => {
    const l = linhas.filter(([, v]) => v);
    return l.length ? `<dl class="pg-dl">${l.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>` : '';
  };

  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org', '@type': 'Person', name: nome, url: canonico, ...(p.foto_url && { image: p.foto_url }),
    ...(p.frase && { description: p.frase }), ...(areas.length && { knowsAbout: areas }),
    ...(onde && { address: { '@type': 'PostalAddress', ...(p.cidade && { addressLocality: p.cidade }), addressRegion: p.uf || uf, addressCountry: 'BR' } }),
    ...([linkedin, insta && `https://instagram.com/${insta}`].filter(Boolean).length && { sameAs: [linkedin, insta && `https://instagram.com/${insta}`].filter(Boolean) }),
  }).replace(/</g, '\\u003c');

  const corpo = `<main class="pg-main">
  <aside class="pg-cartao pg-id">
    <div class="pg-capa" aria-hidden="true"></div>
    <div class="pg-id-corpo">
      <div class="pg-foto ${p.foto_url ? '' : 'sem'}">${p.foto_url ? `<img src="${esc(p.foto_url)}" alt="Foto de ${esc(nome)}">` : `<span>${esc(iniciais)}</span>`}</div>
      <div class="pg-id-txt">
        <h1>${esc(nome)}</h1>
        <div class="pg-oab-linha"><span class="pg-oab">OAB/${esc(oab)}</span><span class="pg-selo"><i class="ti ti-discount-check"></i>OAB conferida pela equipe</span></div>
      </div>
      ${p.frase ? `<p class="pg-frase">${esc(p.frase)}</p>` : ''}
      ${areas.length ? `<div class="pg-chips">${areas.map(a => `<span class="pg-chip">${esc(a)}</span>`).join('')}</div>` : ''}
      ${onde || desde ? `<div class="pg-meta">${onde ? `<span><i class="ti ti-map-pin"></i>${esc(onde)}${atende.length ? ` · atende também ${esc(atende.join(', '))}` : ''}</span>` : ''}${desde ? `<span><i class="ti ti-certificate"></i>Na OAB desde ${desde}</span>` : ''}</div>` : ''}
      ${acoes ? `<div class="pg-acoes" id="pg-acoes">${acoes}</div>` : ''}
      <div class="pg-redes">${redes}</div>
    </div>
  </aside>

  <div class="pg-conteudo">
    ${bloco('Sobre', p.sobre ? `<p class="pg-texto">${esc(p.sobre)}</p>` : '')}
    ${bloco('Atuação', dl([
      ['Especialidades', (p.especialidades || []).map(esc).join(' · ')],
      ['Instâncias', (p.instancias || []).map(esc).join(' · ')],
      ['Escritório', p.cidade ? esc(onde) : ''],
      ['Atende nos estados', esc([uf, ...atende].filter(Boolean).join(', '))],
      ['Audiência e diligência em', esc((p.correspondente || []).join(', '))],
    ]))}
    ${bloco('Formação', dl([
      ['Formação', (p.formacao || []).map(esc).join('<br>')],
    ]))}
    ${p.formulario ? `<section class="pg-cartao pg-bloco" id="contato">
      <h2>Fale com ${esc(pn)}</h2>
      <ol class="pg-passos">
        <li><i class="ti ti-pencil"></i><span>Você conta o caso em poucas linhas</span></li>
        <li><i class="ti ti-mail-forward"></i><span>A mensagem vai direto para o e-mail de ${esc(pn)}</span></li>
        <li><i class="ti ti-phone-call"></i><span>${esc(pn)} responde pelo telefone ou e-mail que você deixar</span></li>
      </ol>
      <form class="pg-form" id="pg-form" data-ok="Mensagem enviada. ${esc(pn)} vai responder pelo contato que você deixou." novalidate>
        <label>Seu nome<input name="nome" maxlength="80" autocomplete="name" required></label>
        <div class="pg-linha">
          <label>Telefone ou WhatsApp<input name="telefone" inputmode="tel" maxlength="20" autocomplete="tel" placeholder="(61) 99999-0000"></label>
          <label><span>E-mail <small>opcional</small></span><input name="email" type="email" maxlength="120" autocomplete="email"></label>
        </div>
        <label>Sobre o que você precisa<textarea name="mensagem" maxlength="1500" rows="5" required placeholder="Conte em poucas linhas. Não envie documentos nem senhas."></textarea></label>
        <label class="pg-site" aria-hidden="true">Não preencha<input name="site" tabindex="-1" autocomplete="off"></label>
        <label class="pg-check"><input type="checkbox" name="aceite">Concordo em enviar estes dados a ${esc(nome)} para receber uma resposta.</label>
        <div class="pg-enviar"><button class="pg-btn" type="submit"><i class="ti ti-send"></i>Enviar mensagem</button><span class="pg-msg" role="alert"></span></div>
      </form>
    </section>` : ''}
    <section class="pg-cartao pg-bloco pg-adv" id="advogados">
      <h2>É advogado?</h2>
      <p class="pg-texto">${esc(pn)} está na Conecta Jurídico, a rede de advogados do Meu Processo.${tipos.length ? ` Em parceria, ${esc(pn)} ${esc(tipos.join(', ').replace(/, ([^,]*)$/, ' e $1'))}.` : ''} Converse por lá para dividir causas, fazer audiências e trocar pareceres.</p>
      <div class="pg-acoes linha">
        <a class="pg-btn" href="/dashboard?abrir=conecta-adv&amp;u=${esc(p.usuario)}"><i class="ti ti-users"></i>Conectar na Conecta Jurídico</a>
        <a class="pg-btn sec" href="/login?tab=signup">Criar conta grátis</a>
      </div>
    </section>
    <p class="pg-avisar">Algo errado nesta página? <a href="mailto:contato@meuprocesso.app.br?subject=${encodeURIComponent(`Página /adv/${p.usuario}`)}">Avise a equipe</a></p>
  </div>
</main>
${barra && temContato ? `<nav class="pg-barra" id="pg-barra" aria-label="Falar com ${esc(pn)}">${barra}</nav>` : ''}
<script>
(function () {
  var b = document.querySelector('.pg-compartilhar');
  b && b.addEventListener('click', async function () {
    var url = b.dataset.url, t = b.querySelector('span');
    try {
      if (navigator.share) { await navigator.share({ title: b.dataset.titulo, url: url }); return; }
      await navigator.clipboard.writeText(url); t.textContent = 'Link copiado';
    } catch (e) { if (e && e.name === 'AbortError') return; t.textContent = url; }
    setTimeout(function () { t.textContent = 'Compartilhar'; }, 2500);
  });
  // A barra do celular aparece quando os botões do cartão saem da tela e some no formulário
  var barra = document.getElementById('pg-barra');
  if (!barra || !('IntersectionObserver' in window)) return;
  var vis = new Set();
  function olhar(el, margem) {
    if (!el) return;
    new IntersectionObserver(function (es) {
      es.forEach(function (e) { e.isIntersecting ? vis.add(e.target) : vis.delete(e.target); });
      barra.classList.toggle('on', vis.size === 0);
    }, { rootMargin: margem }).observe(el);
  }
  olhar(document.getElementById('pg-acoes'), '0px');
  olhar(document.getElementById('contato'), '-45% 0px -45% 0px'); // o formulário conta só quando chega ao meio da tela
})();
</script>
${p.formulario ? `<script>
document.getElementById('pg-form').addEventListener('submit', async function (e) {
  e.preventDefault();
  var f = this, msg = f.querySelector('.pg-msg'), btn = f.querySelector('button[type=submit]');
  var dados = Object.fromEntries(new FormData(f)); dados.aceite = f.aceite.checked;
  btn.disabled = true; msg.textContent = '';
  try {
    var r = await fetch(location.pathname, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(dados) });
    var j = await r.json().catch(function () { return {}; });
    if (!r.ok) throw new Error(j.erro || 'Não deu para enviar agora. Tente de novo em instantes.');
    var ok = document.createElement('div'); ok.className = 'pg-ok'; ok.setAttribute('role', 'status');
    var ic = document.createElement('i'); ic.className = 'ti ti-circle-check'; ok.append(ic, document.createTextNode(f.dataset.ok));
    f.replaceWith(ok);
  } catch (err) { msg.textContent = err.message; btn.disabled = false; }
});
</script>` : ''}`;

  return casca({
    titulo: `${nome} · OAB/${oab}`, descricao, canonico, corpo,
    imagem: p.foto_url || `${SITE}/img/screenshots/social.jpg`,
    extraHead: `<script type="application/ld+json">${jsonLd}</script>`,
  });
}
