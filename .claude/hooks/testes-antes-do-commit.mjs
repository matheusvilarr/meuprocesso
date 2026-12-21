// Hook PreToolUse do Claude Code: antes de um `git commit`, roda as regras das fontes
// (node --test "scripts/teste-fontes/*.test.mjs") e bloqueia o commit (exit 2) se algum teste falhar.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

let entrada = {};
try { entrada = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch { process.exit(0); }

const comando = String(entrada?.tool_input?.command || '');
if (!/\bgit\b(\s+-{1,2}\S+(\s+(?!commit\b)\S+)?)*\s+commit\b/.test(comando)) process.exit(0);

// A raiz vem da pasta do próprio hook, não do CLAUDE_PROJECT_DIR: a sessão aberta na pasta de cima
// (Documents/meuprocesso) usa este mesmo arquivo, e lá os testes não estão.
const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const r = spawnSync(process.execPath, ['--test', 'scripts/teste-fontes/*.test.mjs'], {
  cwd: raiz, encoding: 'utf8', timeout: 110_000, maxBuffer: 20 * 1024 * 1024,
});

if (r.status === 0) process.exit(0);

const saida = `${r.stdout || ''}\n${r.stderr || ''}`.trim();
const falhas = saida.split(/\r?\n/).filter(l => /^\s*(not ok|# fail|# pass|✖|ℹ (pass|fail))/.test(l) || /Error|AssertionError/.test(l));
process.stderr.write(
  'Commit bloqueado: os testes de scripts/teste-fontes/ falharam' +
  (r.error ? ` (${r.error.message})` : '') + '.\n' +
  'Rode `node --test "scripts/teste-fontes/*.test.mjs"` para ver tudo.\n\n' +
  (falhas.length ? falhas.slice(0, 40).join('\n') : saida.slice(-4000)) + '\n'
);
process.exit(2);
