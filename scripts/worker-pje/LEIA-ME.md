# Worker do PJe (local)

Traz os andamentos **direto da consulta pública do tribunal**, sem depender do DataJud do CNJ.
Hoje cobre o **TJDFT** (1º e 2º grau), o **TRF1** (1º grau — o 2º grau fica atrás do Cloudflare e continua
só com o DataJud) o **TJMT** (pelo portal próprio de consulta, `lib/fonte-tjmt.js`) e o **STF** (`lib/fonte-stf.js` — inclusive
processos que subiram ao STF e têm o número de lá registrado; esses não são marcados como verificados, para
continuarem na fila do DataJud do tribunal de origem). Outros tribunais em PJe entram em `lib/fonte-pje.js`
(`TRIBUNAIS_PJE`), conferindo o endereço da API no `/assets/env.js` do site de consulta de cada um.

**TJSP (e-SAJ, `lib/fonte-esaj.js`)** — 1º e 2º grau, pela consulta pública aberta do e-SAJ (sem login, sem
captcha). Detalhes que mudam a gravação:
- Andamento **só com data** (sem hora): entra marcado `soData` e o dia já coberto pelo DataJud salvo não
  entra de novo (seria o mesmo histórico com outro nome).
- Processo **migrado para o eproc** (último andamento "Remetidos os autos em razão de migração para outro
  sistema"): grava o que o e-SAJ tem, mas **não** marca como verificado — dali em diante é o DataJud.
- **Segredo de justiça** (o site pede senha) e número que nasceu no eproc (começa com 4): "não encontrado".
- O e-SAJ é mais lento e pagina de 5 em 5: 1s entre requisições e 1,5s entre processos; a fila intercala os
  tribunais para o TJSP não gastar a rodada sozinho. Se o site pedir captcha, o TJSP sai da rodada na hora
  (nunca contornar) e os admins recebem o alerta.
- **Só roda com `ESAJ_TJSP=1` no `.env`** (fonte nova: a 1ª gravação é feita à mão, ver abaixo).

**TJAL (e-SAJ, mesmo `lib/fonte-esaj.js`)** — versão antiga do e-SAJ: sem a rota ajax, mas a página do
processo já traz **todos** os andamentos (1 requisição por processo; 2º grau em `cposg5`). Mesmas regras do
TJSP (só data, segredo de justiça fica de fora, período do e-SAJ vale quando o DataJud voltar). A busca cria a
sessão no redirecionamento: o leitor segue o redirecionamento à mão levando o cookie (senão a página trava).
- **Só roda com `ESAJ_TJAL=1` no `.env`** (mesmo roteiro do TJSP abaixo, com `--so=TJAL`).

**STJ (`lib/fonte-stj.js`)** — fases do processo pela API JSON aberta da consulta nova
(`consulta-processo.web.stj.jus.br`, a mesma da fila de conversão; sem navegador nem login). Acha pelo
número único e, se não achar, pelo AREsp/REsp guardado em `numero_registro_superior`. Entram os processos
do índice do STJ e os que **subiram** ao STJ (AREsp/REsp registrado); estes, como no STF, não são marcados
como verificados. Segredo de justiça / visualização restrita: "não encontrado".
- **Só roda com `FONTE_STJ=1` no `.env`** (mesmo roteiro do TJSP abaixo, com `--so=STJ`).

**Por quê:** na pane de nov/2026 o DataJud ficou semanas sem dados novos. A consulta pública do PJe
tem uma API aberta (a mesma que o site usa), sem captcha nem login, que respondia em ~0,2s com
andamentos do dia anterior.

## Como ele grava (lib/sync-comum.js → `montarNovidadesPje`)

- **Soma, não substitui:** os andamentos do PJe entram na linha do tempo com o selo **PJe**; nada do
  DataJud ou do DJEN é apagado. Andamento com o mesmo horário de um do DataJud é o mesmo andamento
  e não entra de novo.
- **"Novo" e e-mail** só para o que é mais recente que o último andamento que o advogado já tinha.
  O histórico antigo entra calado.
- **Publicação** ("Publicado Decisão em…", "Disponibilizado no DJ Eletrônico") é **rotina**: o aviso
  da publicação já vem pelo DJEN.
- **CPF** no texto do andamento é gravado mascarado (`***.835.866-**`).
- Processo verificado pelo PJe conta como atualizado (sai da fila do DataJud por 20h).

## Configurar

1. Mesmo do worker do DJEN: Node instalado e `npm ci` na raiz do projeto.
2. O `.env` pode ficar nesta pasta **ou** ser o mesmo de `scripts/worker-djen/.env` (o worker procura
   nos dois). Precisa de `SUPABASE_SERVICE_KEY`; `STJ_FILA_SECRET` faz o e-mail sair na hora.

## Rodar — primeiro SIMULANDO

1. Duplo-clique em `rodar.bat`. **Por padrão ele só simula:** consulta o PJe e diz o que mudaria em
   cada processo, sem gravar nada.
2. Confira o arquivo `simulacao-AAAA-MM-DD.txt` que ele cria nesta pasta (fora do git).
3. Estando certo, acrescente `PJE_GRAVAR=1` no `.env` — a partir daí ele grava.

**Pôr um atraso grande em dia sem avisar ninguém** (feito em 07/12/2026 para a pane do DataJud: 125
processos, 2.435 andamentos): `node worker.mjs --gravar --silencioso`. Grava só o histórico, sem "Novo"
e sem e-mail; as rodadas seguintes avisam apenas o que for posterior ao último andamento salvo. Não é
para o uso diário.

**Opções:** `--ver` (uma linha por processo na tela, para acompanhar), `--minutos=N` (tempo máximo; padrão 40), `--simular` (não grava, mesmo com `PJE_GRAVAR=1`) e `--so=TJSP` (só esses tribunais —
inclui fonte ainda não liberada no `.env`). Ligar o TJSP:
1. `node worker.mjs --simular --so=TJSP` e conferir o `simulacao-AAAA-MM-DD.txt`;
2. `node worker.mjs --gravar --silencioso --so=TJSP --minutos=90` (põe o atraso em dia sem avisar ninguém; a 1ª passada pagina o histórico e passa dos 40 min padrão);
3. acrescentar `ESAJ_TJSP=1` no `.env` — a partir daí entra nas rodadas agendadas.

## Agendar

Depois de ligar a gravação, a cada 3 horas das 7h às 22h:

```powershell
schtasks /Create /TN "MeuProcesso - Worker PJe" /TR "`"$PWD\rodar.bat`" agendado" /SC DAILY /ST 07:00 /RI 180 /DU 15:00 /F
```

Remover: `schtasks /Delete /TN "MeuProcesso - Worker PJe" /F`
