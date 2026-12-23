// Conecta Jurídico no servidor (lib/conecta.js): e-mails escapam o que o colega escreveu,
// a regra de cadastro completo bate com a do banco, e pedido de aviso malformado nem chega ao banco.
import test from 'node:test';
import assert from 'node:assert/strict';
import { montarEmailAviso, montarEmailConecta, faltaNoCadastro, avisarConecta } from '../../lib/conecta.js';

test('e-mail de proposta escapa nome e texto do colega', () => {
  const { assunto, html } = montarEmailAviso('proposta', {
    para: 'Helena Prado', de: '<img src=x onerror=alert(1)>',
    proposta: { area: 'Cível', tipo: 'assumo', onde: 'Brasília', texto: 'Oi <script>alert(1)</script>' },
  });
  assert.ok(!html.includes('<script>') && !html.includes('<img src=x'));
  assert.ok(html.includes('&lt;script&gt;') && html.includes('Olá, Helena.'));
  assert.ok(html.includes('Assumir a causa') && assunto.includes('Cível'));
});

test('cadastro completo: OAB sempre; telefone só para conta criada desde 23/11/2026', () => {
  const conta = (oab, telefone, criada) => ({ created_at: criada, user_metadata: { oab, telefone } });
  assert.equal(faltaNoCadastro(conta('', '', '2026-10-01T00:00:00Z')), 'a OAB');
  assert.equal(faltaNoCadastro(conta('DF 12345', '', '2026-10-01T00:00:00Z')), '');
  assert.equal(faltaNoCadastro(conta('12345/DF', '', '2026-12-01T00:00:00Z')), 'o telefone');
  assert.equal(faltaNoCadastro(conta('OAB/GO 4521', '(62) 99999-0000', '2026-12-01T00:00:00Z')), '');
});

test('aviso por e-mail recusa pedido malformado antes de consultar o banco', async () => {
  assert.deepEqual(await avisarConecta(null, { id: 'x' }, { evento: 'proposta', id: '1; drop' }), { erro: 'pedido inválido.' });
  assert.deepEqual(await avisarConecta(null, { id: 'x' }, { evento: 'outro', id: '00000000-0000-4000-8000-000000000000' }), { erro: 'pedido inválido.' });
});

test('e-mail de lançamento: texto certo para sem OAB, sem telefone, em validação e validado', () => {
  const sem = montarEmailConecta('<b>Ana</b> Souza', 'a OAB').html;
  assert.ok(sem.includes('aparecer para os colegas') && sem.includes('?completar=1') && !sem.includes('<b>Ana</b>'));
  assert.ok(montarEmailConecta('Ana', 'o telefone').html.includes('Em validação'));
  const espera = montarEmailConecta('Ana', '').html;
  assert.ok(espera.includes('Em validação') && espera.includes('?abrir=conecta') && !espera.includes('sem passar por aprovação'));
  assert.ok(montarEmailConecta('Ana', '', true).html.includes('já foi validado'));
});
