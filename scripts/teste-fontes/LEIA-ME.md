# Rotina de teste das fontes

Duas partes:

1. **Regras de gravação** (`regras.test.mjs`, sem rede nem banco) — o que já deu problema ou foi
   decidido: somar andamentos sem apagar, não duplicar entre fontes, "Novo" só do que é recente,
   publicação do PJe como rotina, CPF mascarado, fuso do TJMT, e servidor e navegador iguais.
   **Rodar antes de publicar:** `node --test "scripts/teste-fontes/*.test.mjs"`

2. **Saúde das fontes** (`saude-fontes.mjs`, online) — para cada fonte (DJEN, DataJud, PJe TJDFT 1º e 2º
   grau, PJe TRF1 1º grau, TJMT) pega um processo **real e recente no DJEN** (nenhum número fixo no código;
   o STF não publica no DJEN e usa uma ação pública histórica, a ADI 4277, só para conferir formato;
   o e-SAJ do TJSP usa os processos do TJSP da própria base, os mais ativos no e-SAJ — os números do DJEN
   quase sempre já migraram ao eproc — e tolera 5 dias úteis no 1º grau e 10 no 2º;
   o **STJ** pega um AREsp/REsp recente do DJEN e refaz a conversão da fila STJ — classe+número →
   número único — e o link do dashboard, conferindo com o número que o DJEN publicou)
   e confere se responde, se o formato ainda é o esperado, se os dados estão frescos e o tempo.
   - ✔ ok · ! atenção (lento ou mais atrasado que o normal da fonte) · ✖ falha
   - Atraso normal medido em 02/12/2026: PJe do TJDFT/TRF1 no mesmo dia; portal do TJMT 5 a 11 dias. O atraso é contado em dias úteis (tolerância: 2 no PJe, 10 no TJMT).

## Rodar

- Agora: duplo-clique em `rodar.bat` (só mostra o resultado).
- Com o `.env` dos workers e `--alertar` (ou o `.bat` chamado com qualquer argumento): registra no
  **histórico de execuções** do painel admin (`teste-fontes`) e manda **e-mail aos admins** quando uma
  fonte falha — 1 por fonte por dia.

## O que os admins veem

- **E-mail** quando uma fonte está em falha (1 por fonte por dia). "Atenção" não manda e-mail.
- **Painel admin → Execuções:** cada rodada, com o resumo ("5 ok · 1 com atenção (TJMT) · 1 com falha (DataJud)").
- **Painel admin → Saúde do sistema:** "Fonte de dados com falha no último teste", "Teste das fontes parado"
  (não roda há mais de 36h — computador desligado ou tarefa removida) e "Teste das fontes ainda não agendado".

## Agendar (1x por dia, às 8h)

No PowerShell, nesta pasta:

```powershell
schtasks /Create /TN "MeuProcesso - Teste das fontes" /TR "`"$PWD\rodar.bat`" agendado" /SC DAILY /ST 08:00 /F
```

## Ao criar um worker novo

Acrescente a fonte em `saude-fontes.mjs` (`fonteTribunal(...)`, com o atraso normal dela) e, se houver
regra nova de gravação, um teste em `regras.test.mjs`.
