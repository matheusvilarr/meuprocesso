// Autorização de uso da OAB (lib/oab-autorizacao.js) com um banco falso em memória.
// A regra de quem pode usar a OAB mora no banco e tem teste próprio: supabase/teste_oab_autorizacao.sql.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { oabAutorizacao, comOab, semOab, montarEmailPedido, montarEmailAprovado } from '../../lib/oab-autorizacao.js';

delete process.env.RESEND_API_KEY;   // enviarEmail não sai sem a chave

function bancoFalso({ bloqueada = true, dono = 'A' } = {}) {
  const usuarios = {
    A: { id: 'A', email: 'dono@ex.invalid', email_confirmed_at: 'x', user_metadata: { full_name: 'Ana Dona', oab: 'GO 50723' } },
    B: { id: 'B', email: 'beto@ex.invalid', email_confirmed_at: 'x', user_metadata: { full_name: 'Beto Pede', oab: 'DF 1234', telefone: '61999990000' } },
  };
  const tabelas = { oab_autorizacoes: [], notif_log: [] };
  let seq = 0;

  function consulta(nome) {
    const filtros = [];
    let op = 'select', valores = null, unico = false, devolver = false;
    const passa = l => filtros.every(f => f(l));
    const q = {
      select() { if (op !== 'select') devolver = true; return q; },
      eq(c, v) { filtros.push(l => l[c] === v); return q; },
      in(c, vs) { filtros.push(l => vs.includes(l[c])); return q; },
      or(expr) {
        const partes = expr.split(',').map(p => p.split('.eq.'));
        filtros.push(l => partes.some(([c, v]) => l[c] === v));
        return q;
      },
      order() { return q; }, limit() { return q; },
      maybeSingle() { unico = true; return q; },
      insert(v) { op = 'insert'; valores = v; return q; },
      upsert(v) { op = 'upsert'; valores = v; return q; },
      update(v) { op = 'update'; valores = v; return q; },
      delete() { op = 'delete'; return q; },
      then(ok, falha) {
        try {
          const linhas = tabelas[nome];
          let data = null, error = null;
          if (op === 'select') {
            const achou = linhas.filter(passa);
            data = unico ? (achou[0] || null) : achou;
          } else if (op === 'insert') {
            if (nome === 'notif_log' && linhas.some(l => l.user_id === valores.user_id && l.tipo === valores.tipo && l.data === valores.data)) {
              error = { code: '23505' };
            } else linhas.push({ ...valores });
          } else if (op === 'upsert') {
            const atual = linhas.find(l => l.oab === valores.oab && l.autorizado_id === valores.autorizado_id);
            if (atual) Object.assign(atual, valores); else linhas.push({ id: 'p' + (++seq), ...valores });
          } else if (op === 'update') {
            const achou = linhas.filter(passa);
            achou.forEach(l => Object.assign(l, valores));
            if (devolver) data = achou.map(l => ({ id: l.id }));
          } else if (op === 'delete') {
            tabelas[nome] = linhas.filter(l => !passa(l));
          }
          return Promise.resolve({ data, error }).then(ok, falha);
        } catch (e) { return Promise.reject(e).then(ok, falha); }
      },
    };
    return q;
  }

  const admin = {
    tabelas, usuarios,
    from: consulta,
    rpc: async (fn, args) => {
      if (fn === 'oab_bloqueada_para') {
        const aprovada = tabelas.oab_autorizacoes.some(l => l.autorizado_id === args.p_uid && l.status === 'aprovada' && args.p_chaves.includes(l.oab));
        return { data: bloqueada && !aprovada, error: null };
      }
      if (fn === 'oab_dono') return { data: dono, error: null };
      throw new Error('rpc inesperada ' + fn);
    },
    auth: {
      getUser: async token => ({ data: { user: usuarios[token] || null }, error: usuarios[token] ? null : { message: 'x' } }),
      admin: {
        getUserById: async id => ({ data: { user: usuarios[id] || null }, error: null }),
        updateUserById: async (id, { user_metadata }) => { usuarios[id].user_metadata = user_metadata; return { error: null }; },
      },
    },
  };
  return admin;
}

async function chamar(admin, quem, acao, body = {}) {
  const res = { status_: 200, corpo: null, status(s) { this.status_ = s; return this; }, json(c) { this.corpo = c; return this; } };
  await oabAutorizacao({ method: 'POST', headers: { authorization: `Bearer ${quem}` }, query: { acao }, body }, res, admin);
  return { ...res.corpo, http: res.status_ };
}

test('OAB autorizada: junta e tira da lista do perfil sem mexer nas outras', () => {
  assert.equal(comOab('DF 1234', 'GO50723'), 'DF 1234, GO 50723');
  assert.equal(comOab('DF 1234, GO 050723', 'GO50723'), 'DF 1234, GO 050723');   // já tinha, em outra grafia
  assert.equal(comOab('', 'GO50723'), 'GO 50723');
  assert.equal(semOab('DF 1234, GO 050723', 'GO50723'), 'DF 1234');
  assert.equal(semOab('GO 50723', 'GO50723'), '');
});

test('OAB autorizada: e-mails escapam nome e e-mail de quem pede', () => {
  const { html } = montarEmailPedido({ dono: 'Ana', quem: '<b>Beto</b>', email: 'x"@y', chave: 'GO50723' });
  assert.ok(!html.includes('<b>Beto</b>') && html.includes('&lt;b&gt;Beto&lt;/b&gt;') && html.includes('x&quot;@y'));
  assert.ok(html.includes('GO 50723') && html.includes('abrir=oab-autorizacoes'));
  assert.ok(montarEmailAprovado({ quem: 'Beto', dono: '<i>Ana</i>', chave: 'GO50723' }).html.includes('&lt;i&gt;Ana'));
});

test('OAB autorizada: pedir, aprovar e retirar (o servidor põe e tira a OAB do perfil)', async () => {
  const admin = bancoFalso();
  assert.equal((await chamar(admin, 'X', 'listar')).http, 401);

  assert.deepEqual(await chamar(admin, 'B', 'situacao', { oab: 'GO 050723' }), { situacao: 'em_uso', pedido: null, http: 200 });
  assert.equal((await chamar(admin, 'B', 'pedir', { oab: 'GO 50723' })).http, 200);
  const [pedido] = admin.tabelas.oab_autorizacoes;
  assert.deepEqual([pedido.oab, pedido.dono_id, pedido.autorizado_id, pedido.status], ['GO50723', 'A', 'B', 'pendente']);
  assert.equal((await chamar(admin, 'B', 'pedir', { oab: 'GO 50723' })).jaPedido, true);
  assert.equal((await chamar(admin, 'B', 'situacao', { oab: 'GO 50723' })).pedido, 'pendente');

  // O dono vê quem pediu (nome e e-mail); quem pediu não vê o nome nem o e-mail do dono antes de aprovar
  const doDono = await chamar(admin, 'A', 'listar');
  assert.deepEqual([doDono.recebidos[0].nome, doDono.recebidos[0].email, doDono.enviados.length], ['Beto Pede', 'beto@ex.invalid', 0]);
  const deQuemPediu = await chamar(admin, 'B', 'listar');
  assert.equal(deQuemPediu.enviados[0].dono, null);
  assert.ok(!JSON.stringify(deQuemPediu).includes('dono@ex.invalid'));

  // Só o dono responde
  assert.equal((await chamar(admin, 'B', 'responder', { id: pedido.id, decisao: 'aprovar' })).http, 404);
  assert.equal((await chamar(admin, 'A', 'responder', { id: pedido.id, decisao: 'aprovar' })).ok, true);
  assert.equal(pedido.status, 'aprovada');
  assert.equal(admin.usuarios.B.user_metadata.oab, 'DF 1234, GO 50723');
  assert.equal(admin.usuarios.B.user_metadata.telefone, '61999990000');   // o resto do perfil fica
  assert.equal((await chamar(admin, 'B', 'situacao', { oab: 'GO 50723' })).situacao, 'livre');
  assert.equal((await chamar(admin, 'B', 'listar')).enviados[0].dono, 'Ana Dona');
  assert.equal((await chamar(admin, 'A', 'responder', { id: pedido.id, decisao: 'aprovar' })).http, 422);

  assert.equal((await chamar(admin, 'A', 'responder', { id: pedido.id, decisao: 'retirar' })).ok, true);
  assert.equal(pedido.status, 'retirada');
  assert.equal(admin.usuarios.B.user_metadata.oab, 'DF 1234');
});

test('OAB autorizada: recusa recente impede pedir de novo; cancelar só o próprio pedido pendente', async () => {
  const admin = bancoFalso();
  await chamar(admin, 'B', 'pedir', { oab: 'GO 50723' });
  const [pedido] = admin.tabelas.oab_autorizacoes;
  assert.equal((await chamar(admin, 'A', 'responder', { id: pedido.id, decisao: 'recusar' })).ok, true);
  assert.equal(admin.usuarios.B.user_metadata.oab, 'DF 1234');
  assert.equal((await chamar(admin, 'B', 'pedir', { oab: 'GO 50723' })).http, 429);
  pedido.respondido_em = new Date(Date.now() - 8 * 86400000).toISOString();
  assert.equal((await chamar(admin, 'B', 'pedir', { oab: 'GO 50723' })).http, 200);
  assert.equal(pedido.status, 'pendente');

  assert.equal((await chamar(admin, 'A', 'cancelar', { id: pedido.id })).http, 404);
  assert.equal((await chamar(admin, 'B', 'cancelar', { id: pedido.id })).ok, true);
  assert.equal(pedido.status, 'cancelada');
});

test('OAB autorizada: OAB livre não gera pedido; dono não encontrado avisa', async () => {
  const livre = bancoFalso({ bloqueada: false });
  assert.equal((await chamar(livre, 'B', 'pedir', { oab: 'GO 50723' })).situacao, 'livre');
  assert.equal(livre.tabelas.oab_autorizacoes.length, 0);
  assert.equal((await chamar(livre, 'B', 'pedir', { oab: '50723' })).http, 400);
  assert.equal((await chamar(bancoFalso({ dono: null }), 'B', 'pedir', { oab: 'GO 50723' })).http, 409);
});
