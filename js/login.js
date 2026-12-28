// ?redirect= só pode levar a uma página DESTE site: "javascript:..." ali rodava código no nosso
// domínio com a sessão do advogado, e "https://outro" ou "//outro" levava a um site falso.
// O URL() normaliza "/\outro" e tabulação como o navegador faz, por isso a comparação é pela origem.
function _destinoSeguro() {
  const r = new URLSearchParams(window.location.search).get('redirect') || '';
  try {
    const u = new URL(r, window.location.origin);
    if (r.startsWith('/') && u.origin === window.location.origin) return u.pathname + u.search + u.hash;
  } catch (_) {}
  return '/dashboard';
}

// ── Conta bloqueada via Google OAuth ────────────────────────────────────────
// O Supabase redireciona o erro de conta banida direto pro domínio raiz
// (ignora o redirectTo do botão), não pra cá — então index.html detecta e
// manda ?banned=1 pra cá. Mantém a checagem de hash também, de brinde, caso
// o Supabase mude esse comportamento e volte a cair direto no /login.
if (/error_code=user_banned/.test(window.location.hash) || new URLSearchParams(window.location.search).get('banned') === '1') {
  document.addEventListener('DOMContentLoaded', () => mostrarAvisoBloqueado());
  history.replaceState(null, '', window.location.pathname);
}

// ── Botão "Confirmar e entrar" do lembrete de cadastro ──────────────────────
// /confirmar-cadastro confirma o e-mail no servidor e manda pra cá com um login
// de uso único (token_hash); trocá-lo por sessão aqui já abre o painel.
// ?confirmacao= traz o desfecho quando não deu pra entrar direto.
(function () {
  const p = new URLSearchParams(window.location.search);
  const th = p.get('token_hash'), conf = p.get('confirmacao');
  if (!th && !conf) return;
  history.replaceState(null, '', window.location.pathname);
  const caixa = document.getElementById('avisoConfirmacao');
  const aviso = (titulo, texto, ok) => {
    if (!caixa) return;
    const [fundo, borda, cor] = ok ? ['#f0fdf4', '#bbf7d0', '#166534'] : ['#fffbeb', '#fde68a', '#92400e'];
    caixa.innerHTML = `<div style="background:${fundo};border:1.5px solid ${borda};border-radius:10px;padding:14px 16px;margin-bottom:16px;text-align:left">
      <div style="font-size:13.5px;font-weight:700;color:${cor};margin-bottom:5px">${titulo}</div>
      <div style="font-size:12.5px;color:${cor};line-height:1.6">${texto}</div></div>`;
    caixa.style.display = 'block';
  };
  if (th && p.get('type') === 'magiclink') {
    aviso('Confirmando seu e-mail…', 'Só um instante, já vamos abrir o sistema.', true);
    _supabase.auth.verifyOtp({ token_hash: th, type: 'magiclink' }).then(({ error }) => {
      if (!error) {
        try { sessionStorage.setItem('mp_login', 'email'); } catch (_) {}
        window.location.replace('/dashboard');
        return;
      }
      aviso('E-mail confirmado ✓', 'Só o acesso automático não funcionou (o link pode já ter sido aberto). Entre com seu e-mail e senha abaixo.', true);
    });
    return;
  }
  const msgs = {
    ok:       ['E-mail confirmado ✓', 'Agora é só entrar com seu e-mail e senha abaixo.', true],
    ja:       ['Seu e-mail já está confirmado', 'Entre com seu e-mail e senha — ou com Google, se foi assim que criou a conta.', true],
    invalida: ['Este link não vale mais', 'Entre com seu e-mail e senha. Se o e-mail ainda não foi confirmado, a tela oferece reenviar a confirmação.', false],
    erro:     ['Não conseguimos confirmar agora', 'Tente o botão do e-mail de novo em alguns minutos, ou escreva para contato@meuprocesso.app.br.', false],
  };
  if (msgs[conf]) aviso(...msgs[conf]);
})();

// ── Sessão já ativa → não mostra o login ────────────────────────────────────
// pageshow (não só DOMContentLoaded) pra pegar também quando o navegador
// restaura /login do cache ao voltar (o script não roda de novo nesse caso)
window.addEventListener('pageshow', async () => {
  const { data: { session } } = await _supabase.auth.getSession();
  if (session) {
    window.location.replace(_destinoSeguro());
  }
});

// ── Tab switching ─────────────────────────────────────────────────────────────

function switchTab(tab) {
  const isSignup = tab === 'signup';
  document.getElementById('loginForm').style.display  = isSignup ? 'none' : 'flex';
  document.getElementById('signupForm').style.display = isSignup ? 'flex' : 'none';
  document.getElementById('tabLogin').classList.toggle('active', !isSignup);
  document.getElementById('tabSignup').classList.toggle('active', isSignup);

  // O mesmo botão do Google serve para entrar e para criar conta (o OAuth
  // cria a conta sozinho na primeira vez). Só o texto muda, para quem está
  // na aba de cadastro entender que não precisa preencher o formulário.
  document.getElementById('btnGoogleTxt').textContent =
    isSignup ? 'Criar conta com Google' : 'Entrar com Google';
  document.getElementById('btnLinkedinTxt').textContent =
    isSignup ? 'Criar conta com LinkedIn' : 'Entrar com LinkedIn';
  document.getElementById('googleHint').style.display = isSignup ? 'block' : 'none';
  document.getElementById('trialBanner').style.display = isSignup ? 'block' : 'none';
}

if (new URLSearchParams(window.location.search).get('tab') === 'signup') {
  switchTab('signup');
}

// ── LinkedIn OAuth ────────────────────────────────────────────────────────────
// Mesmo fluxo do Google: cria a conta na 1ª vez, sem OAB (a tela "Falta só
// sua OAB" do dashboard exige antes de liberar o painel, com a checagem
// anti-abuso). Provedor "linkedin_oidc"
// — o "linkedin" antigo foi desligado pelo LinkedIn.
document.getElementById('btnLinkedin').addEventListener('click', async function () {
  this.disabled = true;
  document.getElementById('btnLinkedinTxt').textContent = 'Redirecionando...';
  try { sessionStorage.setItem('mp_login', 'linkedin'); } catch (_) {}
  const destino = _destinoSeguro();
  const { error } = await _supabase.auth.signInWithOAuth({
    provider: 'linkedin_oidc',
    options: { redirectTo: window.location.origin + destino },
  });
  if (error) {
    this.disabled = false;
    document.getElementById('btnLinkedinTxt').textContent = 'Entrar com LinkedIn';
    alert('Não foi possível entrar com o LinkedIn agora. Tente de novo ou use o Google/e-mail.');
  }
});

// ── Google OAuth ──────────────────────────────────────────────────────────────

document.getElementById('btnGoogle').addEventListener('click', async function () {
  this.disabled = true;
  // Trocar o textContent do botão apagaria o ícone do Google junto.
  document.getElementById('btnGoogleTxt').textContent = 'Redirecionando...';
  try { sessionStorage.setItem('mp_login', 'google'); } catch (_) {}
  const destino = _destinoSeguro();
  await _supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: window.location.origin + destino },
  });
});

// ── Login ─────────────────────────────────────────────────────────────────────

document.getElementById('togglePw').addEventListener('click', function () {
  const input = document.getElementById('password');
  const hide  = input.type === 'password';
  input.type  = hide ? 'text' : 'password';
  this.innerHTML = hide ? iconEyeOff() : iconEye();
});

document.getElementById('loginForm').addEventListener('submit', async function (e) {
  e.preventDefault();

  const email    = document.getElementById('email').value.trim();
  const password = document.getElementById('password').value;
  const btn      = document.getElementById('btnSubmit');
  const emailErr = document.getElementById('emailError');
  const pwErr    = document.getElementById('passwordError');

  emailErr.classList.remove('show');
  pwErr.classList.remove('show');
  document.getElementById('email').classList.remove('error');
  document.getElementById('password').classList.remove('error');
  const avisoAnterior = document.getElementById('avisoConfirmacao');
  if (avisoAnterior) avisoAnterior.style.display = 'none';

  let ok = true;
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    emailErr.textContent = 'Digite um e-mail válido.';
    emailErr.classList.add('show');
    document.getElementById('email').classList.add('error');
    ok = false;
  }
  if (!password || password.length < 6) {
    pwErr.textContent = 'A senha deve ter pelo menos 6 caracteres.';
    pwErr.classList.add('show');
    document.getElementById('password').classList.add('error');
    ok = false;
  }
  if (!ok) return;

  btn.classList.add('loading');
  btn.textContent = 'Entrando...';

  const { error } = await _supabase.auth.signInWithPassword({ email, password });

  if (error) {
    const texto = (error.message || '').toLowerCase();
    btn.classList.remove('loading');
    btn.textContent = 'Entrar';

    // Caso mais comum logo depois do cadastro: a senha está CERTA, só falta
    // confirmar o e-mail. Dizer "verifique suas credenciais" aqui fazia a
    // pessoa achar que errou a senha, tentar de novo e desistir.
    if (texto.includes('not confirmed') || texto.includes('não confirmado')) {
      mostrarAvisoConfirmacao(email);
      return;
    }

    // Conta bloqueada manualmente pelo admin (Supabase Auth ban) — a pessoa
    // nem chega a logar, então precisa saber o motivo e como resolver aqui,
    // não só "não foi possível entrar".
    if (texto.includes('banned')) {
      mostrarAvisoBloqueado();
      return;
    }

    pwErr.textContent = texto.includes('invalid')
      ? 'E-mail ou senha incorretos.'
      : 'Não foi possível entrar agora. Tente de novo em instantes.';
    pwErr.classList.add('show');
    document.getElementById('password').classList.add('error');
    return;
  }

  btn.textContent = 'Redirecionando...';
  // O evento "login" do GA sai no dashboard (auth-guard.js) — daqui o
  // redirect corta o envio.
  try { sessionStorage.setItem('mp_login', 'email'); } catch (_) {}
  window.location.href = _destinoSeguro();
});

// Explica o que realmente aconteceu e dá o caminho de saída ali mesmo, em vez
// de mandar a pessoa adivinhar ou tentar "esqueci minha senha" sem motivo.
// aposCadastro: logo depois de criar a conta (mesmo painel, texto de boas-vindas).
function mostrarAvisoConfirmacao(email, aposCadastro = false) {
  const caixa = document.getElementById('avisoConfirmacao');
  if (!caixa) return;
  const end = email.replace(/[<>&"]/g, '');
  caixa.innerHTML = `
    <div style="background:#eff6ff;border:1.5px solid #bfdbfe;border-radius:10px;padding:14px 16px;margin-bottom:16px;text-align:left">
      <div style="font-size:13.5px;font-weight:700;color:#1e3a5f;margin-bottom:5px">${aposCadastro ? '✅ Conta criada! Falta só confirmar seu e-mail' : 'Falta confirmar seu e-mail'}</div>
      <div style="font-size:12.5px;color:#1e40af;line-height:1.6">
        ${aposCadastro ? 'Enviamos agora um link de confirmação para' : 'Sua senha está correta. Enviamos um link de confirmação para'}
        <strong>${end}</strong> — abra o e-mail e clique nele para entrar.
        <br><span style="color:#64748b">Não chegou em 2 minutos? Veja no lixo eletrônico ou em Promoções, ou peça de novo abaixo.${aposCadastro ? ' E-mail digitado errado? Escreva para contato@meuprocesso.app.br.' : ''}</span>
      </div>
      <button type="button" id="btnReenviar" style="margin-top:11px;background:#1e3a5f;color:#fff;border:none;border-radius:8px;padding:9px 16px;font-size:13px;font-weight:600;cursor:pointer;font-family:inherit">
        Reenviar e-mail de confirmação
      </button>
      <div id="reenvioStatus" style="font-size:12px;color:#15803d;margin-top:9px;display:none"></div>
    </div>`;
  caixa.style.display = 'block';

  document.getElementById('btnReenviar').addEventListener('click', async function () {
    this.disabled = true;
    this.textContent = 'Enviando...';
    const { error } = await _supabase.auth.resend({ type: 'signup', email });
    const status = document.getElementById('reenvioStatus');
    status.style.display = 'block';
    if (error) {
      // O plano grátis do Supabase limita os envios por hora — dizer isso é
      // melhor do que a pessoa ficar clicando achando que está quebrado.
      status.style.color = '#b45309';
      status.textContent = /rate|limit|seconds/i.test(error.message || '')
        ? 'Muitas tentativas seguidas. Espere alguns minutos e tente de novo.'
        : 'Não conseguimos reenviar agora: ' + error.message;
      this.disabled = false;
      this.textContent = 'Reenviar e-mail de confirmação';
      return;
    }
    status.style.color = '#15803d';
    status.textContent = 'E-mail reenviado. Confira a caixa de entrada e o lixo eletrônico.';
    this.textContent = 'E-mail reenviado';
  });
}

function mostrarAvisoBloqueado() {
  const caixa = document.getElementById('avisoConfirmacao');
  if (!caixa) return;
  caixa.innerHTML = `
    <div style="background:#fffbeb;border:1.5px solid #fde68a;border-radius:10px;padding:14px 16px;margin-bottom:16px;text-align:left">
      <div style="font-size:13.5px;font-weight:700;color:#92400e;margin-bottom:5px">Sua assinatura expirou</div>
      <div style="font-size:12.5px;color:#78350f;line-height:1.6">
        Seu acesso ao Meu Processo está pausado. Pra reativar ou tirar alguma dúvida, entre em contato:
        <br><a href="mailto:contato@meuprocesso.app.br" style="color:#92400e;font-weight:700;text-decoration:underline">contato@meuprocesso.app.br</a>
      </div>
    </div>`;
  caixa.style.display = 'block';
}

// ── Cadastro ──────────────────────────────────────────────────────────────────

document.getElementById('togglePwSu').addEventListener('click', function () {
  const input = document.getElementById('su-password');
  const hide  = input.type === 'password';
  input.type  = hide ? 'text' : 'password';
  this.innerHTML = hide ? iconEyeOff() : iconEye();
});

// Força da senha — avalia critérios e atualiza barra visual
function avaliarSenha(pw) {
  const criterios = [
    pw.length >= 8,
    /[A-Z]/.test(pw),
    /[0-9]/.test(pw),
    /[^A-Za-z0-9]/.test(pw),
  ];
  return criterios.filter(Boolean).length; // 0–4
}

document.getElementById('su-password').addEventListener('input', function () {
  const score = avaliarSenha(this.value);
  const fill  = document.getElementById('pwStrengthFill');
  const label = document.getElementById('pwStrengthLabel');
  const cores  = ['#ef4444', '#f97316', '#eab308', '#22c55e'];
  const labels = ['Senha muito fraca', 'Senha fraca', 'Senha razoável', 'Senha forte'];

  if (!this.value) {
    fill.style.width = '0%';
    label.textContent = '';
    return;
  }

  fill.style.width      = (score * 25) + '%';
  fill.style.background = cores[score - 1] || '#ef4444';
  label.textContent     = labels[score - 1] || 'Senha muito fraca';
  label.style.color     = cores[score - 1] || '#ef4444';
});

// Impede que a mesma OAB (mesmo advogado) crie várias contas pra ganhar
// vários trials — checa contra as contas já cadastradas.
let _oabDuplicadaSu   = false;
let _oabSemSu         = false;   // OAB de outra conta: cria a conta sem ela e pede autorização depois de entrar
let _oabUltimaCheckSu = '';
let _oabTimerSu       = null;

document.getElementById('su-uf').addEventListener('change', agendarCheckOabSu);
document.getElementById('su-oab-num').addEventListener('input', agendarCheckOabSu);

function agendarCheckOabSu() {
  clearTimeout(_oabTimerSu);
  const uf  = document.getElementById('su-uf').value.trim().toUpperCase();
  const num = document.getElementById('su-oab-num').value.trim().replace(/\D/g, '');
  if (!uf || num.length < 3) return;
  _oabTimerSu = setTimeout(() => checarOabSu(`${uf}${num}`), 600);
}

async function checarOabSu(oab) {
  try {
    const r = await fetch('/api/verificar-oab?oab=' + encodeURIComponent(oab));
    const { existe } = await r.json();
    _oabDuplicadaSu   = !!existe;
    _oabUltimaCheckSu = oab;
    const err = document.getElementById('suOabError');
    if (_oabDuplicadaSu) {
      _oabSemSu = false;
      err.innerHTML = 'Esse número de OAB já tem uma conta cadastrada. Já tem conta? Faça login. ' +
        'Se a OAB é de outro advogado, <a href="#" id="su-oab-sem">crie a conta sem ela</a> e, depois de entrar, peça a ele autorização para usá-la.';
      err.classList.add('show');
      document.getElementById('su-oab-sem')?.addEventListener('click', ev => {
        ev.preventDefault();
        _oabSemSu = true;
        err.textContent = 'A conta será criada sem a OAB. Depois de entrar, informe a OAB e peça autorização ao dono.';
      });
    } else {
      err.classList.remove('show');
    }
  } catch (_) {}
}

document.getElementById('signupForm').addEventListener('submit', async function (e) {
  e.preventDefault();

  const nome     = document.getElementById('su-nome').value.trim();
  const email    = document.getElementById('su-email').value.trim();
  const uf       = document.getElementById('su-uf').value.trim().toUpperCase();
  const oabNum   = document.getElementById('su-oab-num').value.trim().replace(/\D/g, '');
  const telefone = document.getElementById('su-telefone').value.trim().replace(/\D/g, '');
  const password = document.getElementById('su-password').value;
  const comoConheceu = document.getElementById('su-como-conheceu').value;
  const btn      = document.getElementById('btnSignup');

  const nomeErr  = document.getElementById('suNomeError');
  const emailErr = document.getElementById('suEmailError');
  const oabErr   = document.getElementById('suOabError');
  const telErr   = document.getElementById('suTelError');
  const ccErr    = document.getElementById('suComoConheceuError');
  const pwErr    = document.getElementById('suPwError');

  [nomeErr, emailErr, oabErr, telErr, ccErr, pwErr].forEach(el => el.classList.remove('show'));
  document.getElementById('su-uf').classList.remove('error');

  let ok = true;

  if (!nome) {
    nomeErr.textContent = 'Digite seu nome completo.';
    nomeErr.classList.add('show');
    ok = false;
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    emailErr.textContent = 'Digite um e-mail válido.';
    emailErr.classList.add('show');
    ok = false;
  }
  if (!uf) {
    oabErr.textContent = 'Selecione o estado da OAB.';
    oabErr.classList.add('show');
    document.getElementById('su-uf').classList.add('error');
    ok = false;
  } else if (!oabNum || oabNum.length < 3) {
    oabErr.textContent = 'Digite o número da OAB (somente números).';
    oabErr.classList.add('show');
    ok = false;
  }
  if (!telefone || telefone.length < 10) {
    telErr.textContent = 'Digite um telefone válido com DDD.';
    telErr.classList.add('show');
    ok = false;
  }
  if (!comoConheceu) {
    ccErr.textContent = 'Conta pra gente como conheceu o Meu Processo.';
    ccErr.classList.add('show');
    ok = false;
  }

  const score = avaliarSenha(password);
  if (!password || score < 3) {
    pwErr.textContent = 'Senha fraca. Use 8+ caracteres, maiúscula, número e símbolo.';
    pwErr.classList.add('show');
    ok = false;
  }

  if (!ok) return;

  const oab = `${uf}${oabNum}`;

  // Recheca a OAB se o campo mudou desde a última verificação.
  if (oab !== _oabUltimaCheckSu) {
    btn.classList.add('loading');
    btn.textContent = 'Verificando OAB...';
    await checarOabSu(oab);
  }
  if (_oabDuplicadaSu && !_oabSemSu) {
    btn.classList.remove('loading');
    btn.textContent = 'Criar conta';
    return;
  }
  const oabConta = _oabDuplicadaSu ? '' : oab;

  btn.classList.add('loading');
  btn.textContent = 'Criando conta...';

  const { data, error } = await _supabase.auth.signUp({
    email,
    password,
    options: {
      data: { full_name: nome, nome, oab: oabConta, telefone, como_conheceu: comoConheceu, origem: window.mpOrigem?.() || null },
      emailRedirectTo: window.location.origin + '/dashboard',
    },
  });

  btn.classList.remove('loading');

  if (error) {
    pwErr.textContent = error.message.includes('already registered')
      ? 'Este e-mail já tem uma conta. Faça login.'
      : 'Erro ao criar conta: ' + error.message;
    pwErr.classList.add('show');
    btn.textContent = 'Criar conta';
    return;
  }

  if (data.session) {
    window.location.href = '/dashboard';
    return;
  }

  // Painel no topo com o endereço, dica de spam e botão de reenviar. Antes era
  // só "Conta criada! Verifique seu e-mail" no pé do formulário — e quem não
  // achou o e-mail (o Supabase manda uma vez só) desistia ali.
  document.getElementById('signupForm').style.display = 'none';
  mostrarAvisoConfirmacao(email, true);
  window.scrollTo({ top: 0, behavior: 'smooth' });
});

// ── Ícones ────────────────────────────────────────────────────────────────────

function iconEye() {
  return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
}
function iconEyeOff() {
  return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;
}
