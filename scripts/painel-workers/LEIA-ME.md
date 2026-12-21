# Painel dos workers

Mostra e controla os workers **deste computador**: DJEN, PJe, Teste das fontes e Fila STJ.

**Abrir:** duplo-clique em `painel.bat`. A tela se atualiza sozinha a cada 20s.

Para cada worker, o painel mostra:
- **Última execução:** quando foi, se deu certo, quanto tempo levou e o resumo (ex.: "12 OAB(s) consultada(s)").
- **Próxima execução:** pelo Agendador de Tarefas do Windows.
- **RODANDO AGORA**, quando é o caso.
- **Falta:** o que ainda não está configurado neste computador (`.env`, Node, ambiente Python).

| Tecla | Faz |
|---|---|
| `1`–`4` | Roda agora, numa janela aberta (fica aberta no fim até apertar Enter) |
| `V` | Abre a saída completa da última rodada de um worker |
| `H` | Abre o histórico de todas as rodadas |
| `A` | Agenda os workers já configurados (o que falta configurar fica de fora e o painel avisa) |
| `D` | Remove o agendamento de um worker ou de todos (`T`) |

## Ao fim de cada rodada

Aparece uma **notificação do Windows** com o resultado. Durante a rodada agendada, a janela
fica minimizada na barra de tarefas. Para silenciar as notificações: Configurações → Sistema →
Notificações → Windows PowerShell.

## Horários

São deslocados dos horários do computador do Matheus (LEIA-ME de cada worker). Se um dos
computadores estiver desligado, o outro cobre. Rodar nos dois ao mesmo tempo não estraga nada: o
DJEN reivindica cada item da fila de forma atômica e o PJe relê o processo antes de gravar.

| Worker | Aqui |
|---|---|
| DJEN | a cada 2h, das 8h às 22h |
| PJe | a cada 3h, das 8h30 às 20h30 |
| Teste das fontes | 12h |
| Fila STJ | só manual |

As tarefas ficam na pasta **MeuProcesso** do Agendador de Tarefas. O usuário precisa estar logado.

- **Computador suspenso (dormindo):** a tarefa acorda o PC para rodar. Para isso o Windows precisa
  de "Permitir despertadores" **ativado** no plano de energia; o `A` liga essa opção na tomada e
  avisa se não conseguir. Na bateria o notebook não é acordado.
- **Durante a rodada:** o PC não suspende no meio, e volta ao normal no fim.
- **Computador desligado no horário:** a tarefa roda assim que ele ligar.
- Tarefa criada antes dessa opção existir aparece com "Não acorda o PC suspenso". Aperte `A` de novo
  para atualizar.

## Arquivos (fora do git — têm números de processo)

- `historico.log`: uma linha por rodada (`data | worker | situação | duração | resumo`).
- `ultima-<worker>.txt`: a saída completa da última rodada.

`executar.ps1 -Worker djen|pje|teste-fontes|fila-stj` é o que o Agendador chama. Ele roda o
`rodar.bat` de cada worker com um argumento, para o `.bat` não esperar tecla no fim.
