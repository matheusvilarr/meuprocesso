# Worker do PJe (local)

Traz os andamentos **direto da consulta pública do tribunal**, sem depender do DataJud do CNJ.
Hoje cobre o **TJDFT** (1º e 2º grau), o **TRF1** (1º grau — o 2º grau fica atrás do Cloudflare e continua
só com o DataJud) o **TJMT** (pelo portal próprio de consulta, `lib/fonte-tjmt.js`) e o **STF** (`lib/fonte-stf.js` — inclusive
processos que subiram ao STF e têm o número de lá registrado; esses não são marcados como verificados, para
continuarem na fila do DataJud do tribunal de origem). Outros tribunais em PJe entram em `lib/fonte-pje.js`
(`TRIBUNAIS_PJE`), conferindo o endereço da API no `/assets/env.js` do site de consulta de cada um.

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

## Agendar

Depois de ligar a gravação, a cada 3 horas das 7h às 22h:

```powershell
schtasks /Create /TN "MeuProcesso - Worker PJe" /TR "`"$PWD\rodar.bat`" agendado" /SC DAILY /ST 07:00 /RI 180 /DU 15:00 /F
```

Remover: `schtasks /Delete /TN "MeuProcesso - Worker PJe" /F`
