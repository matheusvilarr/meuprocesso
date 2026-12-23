// Página pública do advogado (lib/conecta-pagina.js): só aparece perfil validado (antes do lançamento, só o de admin),
// tudo o que o advogado e o cliente escrevem sai escapado, e o formulário barra robô, dado faltando e excesso de envio.
import test from 'node:test';
import assert from 'node:assert/strict';
import { paginaAdvogado, montarPagina, montarEmailContato } from '../../lib/conecta-pagina.js';

const PERFIL = { user_id: 'u1', usuario: 'helenaprado', status: 'aprovado', nome: 'Helena <b>Prado</b>', oab: 'DF 48215', uf: 'DF',
  areas: ['Cível'], frase: 'Frase "com" aspas', recebe_mensagens: true, contato_whatsapp: '61999990000' };

// Banco de mentira: responde as consultas que a página faz e guarda o que foi gravado
function banco({ perfil = PERFIL, lancado = true, admin = false, contagens = [0, 0, 0] } = {}) {
  const gravados = [];
  let i = 0;
  const q = (tabela) => {
    const st = { head: false, insert: null };
    const api = {
      select(_c, o) { if (o?.head) st.head = true; return api; },
      eq() { return api; }, gt() { return api; },
      insert(r) { st.insert = r; gravados.push([tabela, r]); return api; },
      delete() { gravados.push([tabela, 'delete']); return api; },
      maybeSingle() { return api; }, single() { return api; },
      then(ok) {
        if (st.head) return Promise.resolve({ count: contagens[i++], error: null }).then(ok);
        if (st.insert) return Promise.resolve({ data: { id: 1 }, error: null }).then(ok);
        const data = tabela === 'conecta_perfis' ? perfil : tabela === 'conecta_config' ? { lancado_em: lancado ? '2026-12-01' : null }
          : tabela === 'admins' ? (admin ? { user_id: 'u1' } : null) : null;
        return Promise.resolve({ data, error: null }).then(ok);
      },
    };
    return api;
  };
  return { gravados, from: q, auth: { admin: { getUserById: async () => ({ data: { user: { email: 'helena@exemplo.com', user_metadata: {} } } }) } } };
}
function chamar(db, { metodo = 'GET', usuario = 'helenaprado', corpo } = {}) {
  const res = { codigo: 200, corpo: null, headers: {},
    status(c) { this.codigo = c; return this; }, setHeader(k, v) { this.headers[k] = v; },
    send(b) { this.corpo = b; return this; }, json(b) { this.corpo = b; return this; }, end() { return this; } };
  return paginaAdvogado({ method: metodo, query: { pagina: usuario }, headers: { 'x-forwarded-for': '1.2.3.4' }, body: corpo }, res, db).then(() => res);
}
const CLIENTE = { nome: 'Carla', telefone: '(61) 98888-7777', email: '', mensagem: 'Preciso de ajuda com pensão.', aceite: true, site: '' };

test('página mostra perfil validado, escapa o que o advogado escreveu e manda o WhatsApp com 55', async () => {
  const r = await chamar(banco());
  assert.equal(r.codigo, 200);
  assert.ok(!r.corpo.includes('<b>Prado</b>') && r.corpo.includes('Helena &lt;b&gt;Prado&lt;/b&gt;'));
  assert.ok(r.corpo.includes('Frase &quot;com&quot; aspas') && r.corpo.includes('wa.me/5561999990000'));
  assert.ok(r.corpo.includes('id="pg-form"'));
});

test('antes do lançamento só a página de admin aparece; usuário inválido e perfil não validado dão 404', async () => {
  assert.equal((await chamar(banco({ lancado: false }))).codigo, 404);
  assert.equal((await chamar(banco({ lancado: false, admin: true }))).codigo, 200);
  assert.equal((await chamar(banco({ perfil: null }))).codigo, 404);
  assert.equal((await chamar(banco(), { usuario: '../admin' })).codigo, 404);
  assert.equal((await chamar(banco(), { usuario: 'dois..pontos' })).codigo, 404);
});

test('formulário: robô não grava nada, dado faltando volta com o motivo, e o limite barra excesso', async () => {
  let db = banco();
  let r = await chamar(db, { metodo: 'POST', corpo: { ...CLIENTE, site: 'http://spam' } });
  assert.deepEqual(r.corpo, { ok: true });
  assert.equal(db.gravados.length, 0);
  r = await chamar(banco(), { metodo: 'POST', corpo: { ...CLIENTE, aceite: false } });
  assert.equal(r.codigo, 400);
  r = await chamar(banco(), { metodo: 'POST', corpo: { ...CLIENTE, telefone: '', email: '' } });
  assert.equal(r.codigo, 400);
  r = await chamar(banco({ contagens: [3, 0, 0] }), { metodo: 'POST', corpo: CLIENTE });
  assert.equal(r.codigo, 429);
  r = await chamar(banco({ perfil: { ...PERFIL, recebe_mensagens: false } }), { metodo: 'POST', corpo: CLIENTE });
  assert.equal(r.codigo, 404);
  db = banco();
  r = await chamar(db, { metodo: 'POST', corpo: CLIENTE });
  assert.deepEqual(r.corpo, { ok: true });
  assert.equal(db.gravados[0][0], 'conecta_contatos');
  assert.ok(!JSON.stringify(db.gravados).includes('pensão') && !JSON.stringify(db.gravados).includes('1.2.3.4'), 'não guarda texto nem IP');
});

test('e-mail do contato escapa o que o cliente escreveu', () => {
  const { html, assunto } = montarEmailContato(PERFIL, { nome: '<i>Carla</i>', tel: '61988887777', email: 'c@x.com', msg: '<script>x</script>' });
  assert.ok(!html.includes('<script>x') && !html.includes('<i>Carla'));
  assert.ok(html.includes('wa.me/5561988887777') && assunto.includes('<i>Carla</i>'));
  assert.ok(!montarPagina({ ...PERFIL, recebe_mensagens: false, formulario: false }).includes('id="pg-form"'));
});
