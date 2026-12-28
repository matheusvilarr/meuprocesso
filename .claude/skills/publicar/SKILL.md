---
name: publicar
description: Publica no ar (commit + push na main = deploy na Vercel) as mudanças do Meu Processo, do jeito seguro — revisão pelo agente "revisor", testes, junta o que o outro lado publicou, confere se a Vercel subiu. Usar SÓ quando o usuário autorizar a publicação ("pode publicar", "publica", "/publicar"); nunca por iniciativa própria.
---

# Publicar o Meu Processo

Push na `main` = deploy imediato em produção. Siga os passos na ordem e **pare e pergunte** sempre que algo sair
do esperado. Fale com o usuário em português, sem jargão.

## 0. Autorização e lugar
- Só continue se o usuário autorizou publicar **nesta conversa, para estas mudanças**. Autorização de antes não vale
  para mudança nova.
- A raiz do repositório é a pasta com `CLAUDE.md` e `api/`. Se a sessão estiver na pasta de cima, é `meuprocesso/`.

## 1. O que vai subir
- `git status --short` e `git diff --stat`. Liste para o usuário, em uma linha cada, o que vai no commit.
- Adicione os arquivos **pelo nome** (nada de `git add -A`/`.`). Nunca suba `.env*`, `backups/`, `planejamento/`,
  logs/relatórios dos workers, `.claude/settings.local.json` — nem arquivo que você não reconhece. Arquivo estranho
  na lista = perguntar.

## 2. Revisão
- Chame o agente `revisor` (Agent, `subagent_type: "revisor"`), pedindo para revisar o que está para subir.
- `BLOQUEIA` ou veredito "Corrigir antes de publicar": **pare**, mostre os achados e pergunte o que fazer. Não corrija
  por conta própria — corrigir é outra autorização.
- `ATENÇÃO`/`NOTA`: mostre em poucas linhas e siga, a não ser que mude o que o usuário aprovou.
- Se o usuário pediu para pular a revisão, pule e diga isso no resumo final.

## 3. Testes
- `node --test "scripts/teste-fontes/*.test.mjs"` precisa passar (o hook do commit também roda e bloqueia).
  A saída do node usa `ℹ pass N` / `ℹ fail N`. Falhou = parar e mostrar.

## 4. Juntar com o que já está no GitHub
- `git fetch -q origin` e `git log --oneline HEAD..origin/main`. Matheus e o outro PC do Lucas também publicam.
- Se chegou commit novo: `git diff --stat HEAD...origin/main` e compare com os seus arquivos.
  - Arquivos diferentes: faça o commit (passo 5) e depois `git rebase origin/main`; rode os testes de novo.
  - Mesmo arquivo: **pergunte** antes de commitar — não junte mudanças no mesmo arquivo sozinho.
  - O rebase deu conflito: `git rebase --abort` e **pergunte** — não resolva conflito sozinho.
- Nunca `push --force`, `reset --hard` ou `--no-verify`.

## 5. Commit e push
- Mensagem em português: título curto dizendo o que muda para quem usa; corpo com o porquê e, se tiver migration,
  o nome dela e "falta rodar no SQL Editor". Nada de lista de falhas ainda abertas (o repositório é público).
- Termine com as linhas de atribuição que a sessão indicar.
- `git push origin main`. Recusado por "non-fast-forward" = voltar ao passo 4.

## 6. Conferir se a Vercel subiu
- Pegue o hash (`git rev-parse HEAD`) e consulte a API pública do GitHub (sem `gh`, ele não está instalado):
  `https://api.github.com/repos/matheusvilarr/meuprocesso/deployments?sha=<hash>` e, achando o deployment,
  `.../deployments/<id>/statuses` (`success` = no ar; `failure`/`error` = avisar na hora).
- Espere com intervalos de ~30–60 s, até uns 4 minutos. Sem deployment nenhum depois disso: a Vercel perdeu o aviso
  do push (já aconteceu). **Pergunte** se pode mandar um commit vazio
  (`git commit --allow-empty -m "Disparar deploy na Vercel"`) — não mande sem o ok.
- Não fique consultando além disso (limite de 60 consultas/hora da API sem login).

## 7. Resumo final
Em poucas linhas: hash publicado, se a Vercel subiu, o que a revisão apontou (ou que foi pulada) e o que ficou
pendente — principalmente **migration que o Matheus precisa rodar**, com o nome do arquivo e uma mensagem pronta para
ele se o usuário quiser. Se o item publicado estiver no cronograma da aba Revisão do painel admin, ofereça atualizar
a situação dele (mexer no banco é sempre com o ok do usuário).
