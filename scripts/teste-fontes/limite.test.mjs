// Limite de tentativas nas rotas (lib/limite.js). A conta em si mora no banco e tem teste
// próprio (migration_limite_tentativas.sql: conferência no fim do arquivo). Aqui: o servidor
// deixa passar quando o banco falha, responde 429 quando passou, e o código do IP não guarda o IP.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITES, MENSAGEM_LIMITE, codigoIp, dentroDoLimite, recusouPorLimite } from '../../lib/limite.js';

const bancoQue = resposta => ({
  chamadas: [],
  async rpc(nome, args) {
    this.chamadas.push({ nome, args });
    if (resposta instanceof Error) throw resposta;
    return resposta;
  },
});

function respostaFalsa() {
  return {
    codigo: 200, corpo: null, cabecalhos: {},
    status(c) { this.codigo = c; return this; },
    json(b) { this.corpo = b; return this; },
    setHeader(k, v) { this.cabecalhos[k] = v; },
  };
}

test('limite: dentro do limite passa e manda chave, máximo e janela ao banco', async () => {
  const admin = bancoQue({ data: true, error: null });
  assert.equal(await dentroDoLimite(admin, 'oab:abc', LIMITES.oab), true);
  assert.deepEqual(admin.chamadas[0], { nome: 'limite_tentativa', args: { p_chave: 'oab:abc', p_max: 30, p_janela_seg: 3600 } });
});

test('limite: passou do limite recusa com 429, mensagem e Retry-After', async () => {
  const res = respostaFalsa();
  const recusou = await recusouPorLimite(res, bancoQue({ data: false, error: null }), 'codigo:x', LIMITES.codigo, { valido: false });
  assert.equal(recusou, true);
  assert.equal(res.codigo, 429);
  assert.deepEqual(res.corpo, { valido: false, erro: MENSAGEM_LIMITE });
  assert.equal(res.cabecalhos['Retry-After'], '600');
});

test('limite: banco com erro, migration não rodada ou exceção = deixa passar (nunca trava cadastro)', async () => {
  const avisos = console.warn; console.warn = () => {};
  try {
    for (const admin of [
      bancoQue({ data: null, error: { code: 'PGRST202', message: 'function not found' } }),
      bancoQue({ data: null, error: { code: '57014', message: 'timeout' } }),
      bancoQue(new Error('rede')),
    ]) {
      const res = respostaFalsa();
      assert.equal(await recusouPorLimite(res, admin, 'oab:u', LIMITES.oab), false);
      assert.equal(res.corpo, null);
    }
  } finally { console.warn = avisos; }
});

test('limite: o código do IP não contém o IP, é estável e cabe na chave do banco', () => {
  process.env.SUPABASE_SERVICE_KEY ??= 'chave-de-teste';
  const req = ip => ({ headers: { 'x-forwarded-for': ip } });
  const a = codigoIp(req('203.0.113.7, 10.0.0.1'));
  assert.equal(a, codigoIp(req('203.0.113.7')));            // só o 1º endereço conta
  assert.notEqual(a, codigoIp(req('203.0.113.8')));
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.ok(!a.includes('203'));
  assert.equal(codigoIp({ headers: { 'x-real-ip': '198.51.100.2' } }), codigoIp(req('198.51.100.2')));
  assert.ok(('codigo-uso:' + a).length <= 120);
});
