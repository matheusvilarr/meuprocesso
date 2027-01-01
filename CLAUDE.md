# CLAUDE.md — Orientações para o assistente AI

Este arquivo é lido automaticamente pelo Claude Code no início de cada sessão.
Leia com atenção antes de qualquer alteração.

---

## O que é este projeto

**Meu Processo** — sistema de gestão jurídica para advogados.
Permite cadastrar, monitorar e receber notificações de processos judiciais.
URL de produção: `meuprocesso.app.br` (hospedado na Vercel, branch `main`).
Repositório: `github.com/matheusvilarr/meuprocesso`

---

## Stack técnica

| Camada | Tecnologia |
|---|---|
| Frontend | HTML/CSS/JS puro (sem framework) |
| Backend serverless | Vercel Functions (`/api/*.js`) — ES Modules |
| Banco de dados | Supabase (PostgreSQL + RLS) |
| Auth | Supabase Auth |
| Deploy | Vercel (push na `main` = deploy automático) |
| Scraping PJe | Python + Playwright (`/scripts/`) — roda local ou Docker |
| Busca DJe | API direta no browser (`pesquisadje.tjdft.jus.br/api/v1/buscador`) |
| Busca CNJ | DataJud API pública (`api-publica.datajud.cnj.jus.br`) |

---

## Estrutura de arquivos

```
/
├── dashboard.html          # App principal (SPA — página única)
├── index.html              # Landing page de marketing (+ script que redireciona ?code= do Supabase)
├── login.html              # Login + aba de cadastro, Google OAuth
├── registro.html           # Cadastro com código de acesso
├── aceitar-convite.html    # Aceite de convite de colaborador
├── aguardando.html         # "Aguardando aprovação" (fluxo antigo — só sem linha em assinaturas)
├── admin.html              # Painel admin
├── esqueci-senha.html / redefinir-senha.html / cadastro-confirmado.html
├── assinatura-vencida.html # Stub: só redireciona pro /dashboard (links antigos)
├── precos.html, calculadora-prazo-processual.html, privacidade.html, termos.html
├── blog/                   # Artigos de SEO
├── demo/                   # Páginas estáticas de demonstração
├── css/                    # dashboard, admin, home, login, blog, style, conecta
├── js/
│   ├── dashboard.js        # TODA a lógica do app (~10.700 linhas)
│   ├── auth-guard.js       # Sessão, assinatura, OAB obrigatória, detecção de colaborador
│   ├── registro-erros.js   # Erros não tratados do dashboard → error_log (origem 'navegador')
│   ├── honorarios-calc.js  # Conta dos honorários (globalThis.HonCalc) — tela E cron de e-mail
│   ├── conecta.js          # Conecta Jurídico (rede de advogados) — ver seção própria
│   ├── admin-revisao.js    # Painel admin → aba Revisão (cronograma de revisão; itens em revisao_itens)
│   ├── supabase-client.js  # Inicializa Supabase (_supabase global, PKCE)
│   ├── login.js, registro.js, admin.js, home.js
│   └── main.js             # Legado — nenhuma página carrega
├── api/                    # ⚠️ 12 funções = LIMITE do plano Hobby da Vercel (ver abaixo)
│   ├── buscar-processo.js  # Proxy DataJud CNJ (busca por número, OAB, nome, CPF) — exige login
│   ├── admin.js            # Backend do painel admin (~22 ?acao=)
│   ├── colaboradores.js    # Convidar / aceitar convite de colaborador
│   ├── codigo-acesso.js    # Validar / registrar código de acesso (público — roda antes da sessão existir)
│   ├── verificar-oab.js    # OAB já usada em outra conta? (público) + página pública /adv/<usuario> (?pagina=)
│   ├── processos-descobertos.js # Processos achados pela OAB: listar / ignorar / marcar importado
│   ├── email-transacional.js    # E-mail "cadastro recebido"
│   ├── salvar-evento.js    # Salva eventos de calendário
│   ├── upload-avatar.js    # Upload de foto de perfil
│   ├── debug.js            # Diagnóstico DataJud / e-mail — só admins
│   └── cron/
│       ├── sincronizar.js             # Cron principal — ver seção "Crons" abaixo
│       └── verificar-atualizacoes.js  # Cron de e-mail: lê o que sincronizar.js gravou
├── lib/                    # Código de servidor compartilhado (fora de api/ = não conta no limite)
│   ├── sync-comum.js       # Funções compartilhadas entre crons (DataJud, e-mail, etc.)
│   ├── conecta.js          # Conecta no servidor: e-mails, avisos, painel admin
│   ├── conecta-pagina.js   # Página pública do advogado (/adv/<usuario>) e o formulário de contato
│   ├── djen-cadernos.js    # Lógica do cron de cadernos do DJEN
│   ├── oab-autorizacao.js  # Dono da OAB autoriza outra conta (rotas ?acao= de api/verificar-oab.js)
│   ├── revisao.js          # Revisão do sistema: alerta na Saúde do sistema e e-mail semanal aos admins
│   └── limite.js           # Limite de tentativas nas rotas (LIMITES; deixa passar se o banco falhar)
├── scripts/
│   ├── api.py              # FastAPI — expõe scrapers como REST (porta 8000)
│   ├── scraper_pje.py      # Playwright: scraping do portal PJe TJDFT
│   ├── monitor_dje.py      # Busca intimações no DJe TJDFT via API
│   ├── requirements.txt    # playwright, fastapi, uvicorn, requests
│   ├── backup.bat / backup.sh  # Backup local do banco (ver BACKUP-LEIA-ME.md; saída em backups/, fora do git)
│   ├── servidor-local.mjs  # Servidor estático local (sem vercel dev — /api responde 501)
│   ├── fila_stj/           # Worker da fila STJ/STF — ver seção própria abaixo
│   │   ├── worker.py
│   │   ├── requirements.txt
│   │   ├── rodar.bat       # Duplo-clique pra rodar (venv fica fora do repo)
│   │   └── .env            # Local, fora do git (SUPABASE_SERVICE_KEY, STJ_FILA_SECRET)
│   ├── painel-workers/     # painel.bat: última/próxima execução dos workers deste PC, rodar agora,
│   │                       # agendar (pasta "MeuProcesso" do Agendador) e notificação do Windows no fim
│   └── worker-djen/        # Worker local do DJEN (Node) — ver seção própria abaixo
│       ├── worker.mjs      # Roda lib/djen-cadernos.js a partir do IP do escritório
│       ├── rodar.bat       # Duplo-clique ou Agendador de Tarefas (LEIA-ME.md)
│       └── .env            # Local, fora do git (modelo: exemplo.env)
├── supabase/
│   ├── schema.sql          # Schema completo — rode no SQL Editor do Supabase
│   └── migration_*.sql     # Migrations aditivas (não destroem dados) — rodar uma por uma
├── Dockerfile              # Para rodar o backend Python em servidor (ex: Railway)
└── vercel.json             # Rotas, cache e cron jobs da Vercel
```

### Limites do plano Hobby da Vercel
- **Cada arquivo em `api/` vira uma função, e o limite é 12 — já estamos nele.** Rota nova não
  ganha arquivo novo: entra como `?acao=`/`?tipo=` numa função existente, com a lógica em `lib/`.
- **Cron roda no máximo 1x por dia por entrada** — por isso o `vercel.json` repete a mesma rota
  em vários horários. Um `*/5` quebrou todos os deploys desde 31/07/2026.

---

## Banco de dados (Supabase)

**Projeto ativo:** `ctsjhsdblallguftycqs.supabase.co`
(Existe outro projeto `ijnhvfpzgqdehxxgmfrl` que é um teste antigo — ignorar.)

**Tabelas:**

### `processos`
Campos importantes:
- `nome` — título do tribunal (imutável, não editar)
- `apelido` — nome personalizado pelo advogado (editável)
- `movimentos_recentes` (jsonb) — array `[{ nome, data }]`
- `movimentos_hash` — string para detectar mudanças (concatenação de data+nome)
- `notificacao_pendente` (boolean) — true quando há novo movimento não lido
- `novos_movimentos` (jsonb) — movimentos novos desde última leitura
- `datajud_index` — ex: `api_publica_tjdft` (identifica de qual tribunal veio)
- `notas_manuais` (jsonb) — array `[{ texto, created_at, id }]`
- `numero_registro_superior` — número tradicional do STJ/STF (ex: "AREsp 3254978"), quando o processo veio da fila de conversão. Nunca é apagado por um sync normal.
- `historico_numeros` (jsonb) — array `[{ numero, etiqueta, origem, data }]`, só cresce — todos os números que a causa já teve (1ª instância, STJ, STF...)
- `aviso_stj_pendente` (boolean) — true logo após a fila importar/mesclar; o dashboard mostra um toast e desliga

### `fila_consulta_stj`
Números no formato STJ/STF ("AREsp 3254978") colados na busca ou no cadastro manual entram aqui — ver seção "Fila de conversão STJ/STF" abaixo.
- `user_id`, `entrada_original`, `termo_busca` (normalizado, sem sufixo de UF)
- `status` — `pendente` | `processando` | `resolvido` | `nao_encontrado` | `erro` | `importado`
- `numero_cnj`, `classe_descricao`, `numero_registro_tribunal` — preenchidos pelo worker
- `processo_id` — FK pro processo criado/mesclado, preenchido na importação
- `unique(user_id, termo_busca)`

### `honorarios` e `honorario_pagamentos`
O honorário é o ACORDO; as cobranças não são gravadas, saem dele. Pagamentos ficam em
`honorario_pagamentos` (`migration_honorario_pagamentos.sql`) e são abatidos da cobrança mais
antiga em aberto — parcial e adiantado de vários meses são o mesmo gesto.
- `recorrente` = true → `valor` é o de CADA cobrança (`periodicidade`, `parcelas_total` = nº de
  cobranças ou null = sem fim); `parcelas_total` > 1 sem recorrente → parcelado, `valor` = total
- `data_vencimento` = 1ª cobrança; `status` só `pendente` (ativo) | `cancelado` — pago/vencido
  saem da conta. Legado: `status='pago'` e `valor_entrada` valem como pagamento sem mexer no banco
- A conta mora em **`js/honorarios-calc.js`** (`globalThis.HonCalc`), carregado pela tela E
  importado pelo cron de e-mail — nunca duplicar a regra em outro lugar

### `tarefas`
- `titulo` (not null) — descrição da tarefa
- `coluna` — `a_fazer` | `em_andamento` | `revisao` | `concluida`
- `prioridade` — `baixa` | `media` | `urgente`
- `prazo` (date)
- `processo_id` (FK opcional)

### `prazos`
- `descricao`, `data_prazo`, `urgencia`, `tipo`, `notificar_dias`
- **Nenhum código usa mais** — prazos de verdade hoje são `tarefas.prazo` e `eventos`

### `colaboradores`
- `escritorio_id` (FK → auth.users) — dono/titular
- `user_id` (FK → auth.users) — conta real do colaborador
- `cargo` — texto livre ("Advogado Associado", "Estagiário"...)
- `nivel_acesso` — `total` | `restrito`
- `status` — `ativo` | `removido`

### `convites`
- `escritorio_id`, `email`, `cargo`, `nivel_acesso`
- `token` (hex 32 bytes, único) — usado na URL `/aceitar-convite?token=...`
- `status` — `pendente` | `aceito` | `expirado`
- `expires_at` — 7 dias após criação

### Outras tabelas (resumo — detalhes na migration indicada)
| Tabela | Migration | Para quê |
|---|---|---|
| `eventos` | — (nenhum `.sql` cria; só `ALTER` em `migration_evento*.sql`) | Calendário |
| `clientes` | `clientes_honorarios` | Cadastro de clientes do escritório |
| `documentos` | `docs_comentarios_historico` | Anexos (ver TODO: bucket não existe) |
| `assinaturas` | `assinaturas` | Plano/trial por `escritorio_id` (`assinatura_ativa()`, trial de 30 dias via trigger) |
| `solicitacoes_licenca` | `solicitacoes_licenca` | Pedido de plano feito pela tela |
| `admins`, `codigos_acesso` | `admin_panel` | Painel admin e códigos de convite do cadastro |
| `processo_compartilhamentos` | `compartilhamentos` | "Parceiros": compartilhar processo entre contas |
| `quadros`, `tarefa_comentarios` | `quadros_tarefas_v1` | Pastas do kanban e comentários de tarefa |
| `quadro_compartilhamentos` | `quadro_compartilhamentos_v1` | Compartilhar quadro de tarefas |
| `processos_descobertos` | `processos_descobertos` | Processos achados pela OAB, aguardando decisão |
| `djen_cadernos_fila` | `djen_cadernos` | Fila do cron de cadernos do DJEN |
| `cron_execucoes` | `cron_execucoes` | 1 linha por execução de cron (saúde no painel admin) |
| `email_envios` | `email_envios` | Controle da cota do Resend |
| `limite_tentativas` | `limite_tentativas` | Limite de tentativas por IP (código, sem guardar o IP) ou por conta: checagem de OAB e código de acesso (a busca de processos ainda não: a tela reconsulta a cada 30 min o processo que o DataJud não acha, e conta grande passa de 1000/h no uso normal). Só o servidor, pela função `limite_tentativa()`; valores em `LIMITES` (lib/limite.js). Rota pública nova = pôr limite |
| `notif_log` | `notif_log` | Evita e-mail repetido no mesmo dia |
| `error_log` | `error_log`, `erros_navegador` | Erros dos crons (service role) e da tela do advogado (origem `navegador`, só pela RPC `registrar_erro_navegador`, com limite); só admins leem |
| `avisos_sistema` | `aviso_sistema` | Faixa no topo do dashboard escrita pelo admin (painel → "Aviso aos advogados"); 1 ativo por vez |
| `revisao_itens` | `revisao` | Cronograma de revisão do sistema (painel admin → Revisão). Só admins; fica no banco e não no código porque o repositório é público. O que gera aviso (número no menu "Painel Admin", sino no topo do painel admin, alerta na Saúde do sistema, e-mail às segundas no cron `morning`) é decidido por `revisao_pendencias()` — não repetir a regra no JS |
| `oab_autorizacoes` | `oab_autorizacao` | Dono da OAB autoriza outra conta a usá-la (ver "Cadastro: OAB + telefone"); cada um lê só os pedidos em que está, quem grava é o servidor |
| `conecta_perfis`, `conecta_config` | `conecta_juridico`, `conecta_perfil_automatico` | Conecta Jurídico: perfil do advogado na rede (criado sozinho no cadastro) e data de lançamento |
| `conecta_anuncios` (+ `cartao`/`anuncio_id` em `conecta_mensagens`) | `conecta_mural` | Conecta: mural de parcerias (anúncio) e cartão do caso dentro da conversa |
| `conecta_contatos` (+ `usuario`, `contato_*`, `recebe_mensagens` em `conecta_perfis`) | `conecta_pagina` | Conecta: página pública do advogado; a tabela só limita o formulário (sem texto, sem IP) |
| `conecta_propostas`, `conecta_mensagens`, `conecta_bloqueios`, `conecta_denuncias` | `conecta_conversas`, `conecta_chat` | Conecta: conversa (linha de `conecta_propostas` com status `aceita` — nome histórico), mensagens, bloqueio e denúncia |

Notas, comentários de processo e de cliente são editados por funções SQL atômicas
(`anexar_`/`remover_nota_processo`, `..._comentario_processo`, `..._comentario_cliente`) —
usar essas RPCs, não ler-modificar-gravar o jsonb pelo navegador.
Buckets do Storage (`avatars`, `documentos`) não têm SQL — são criados no painel.

**RLS ativo em todas as tabelas.**
- `processos`, `tarefas`, `prazos`, `eventos`: colaboradores ativos de um escritório veem os dados do titular via EXISTS subquery na tabela `colaboradores`.
- Migration para aplicar: `supabase/migration_colaboradores_v1.sql`

### Workspace colaborativo — variáveis globais
```javascript
window._isColaborador   // boolean — true se o usuário logado é colaborador
window._escritorioId    // uuid — sempre o ID do titular (owner)
window._colaboradorInfo // { escritorio_id, cargo, nivel_acesso } | null
```
- `auth-guard.js` detecta colaborador no login e define essas variáveis
- Colaborador **só entra pelo convite** (`aceitar_convite_fn`): pela API ninguém insere nem apaga em `colaboradores`;
  o titular só lê e remove (`migration_seguranca_v3.sql`). Uma linha `ativo` muda o `_escritorioId` da pessoa e soma
  as OABs dela às do titular no DJEN — nunca abrir INSERT nessa tabela.
- INSERTs usam `window._escritorioId` como `user_id` (não `window._user.id`)
- RLS deixa o colaborador acessar os dados porque usa EXISTS no SELECT

---

## Como rodar localmente

```bash
# Frontend + APIs serverless (porta 3000 ou 3002)
npx vercel dev --port 3002

# Backend Python (scrapers — porta 8000)
cd scripts && python api.py
```

Sem `vercel dev`, as rotas `/api/*` não funcionam (busca CNJ, upload, cron).
Sem npm/npx, dá pra testar só as telas com `node scripts/servidor-local.mjs [porta]`
(as rotas `/api/*` respondem 501).
O Supabase é sempre remoto — **testar localmente mexe nos dados reais de produção**.

---

## Funcionalidades e estado atual

### ✅ Funcionando
- Login / logout / recuperação de senha (Supabase Auth)
- **Workspace colaborativo (Fase 1)**: convite por link, até 3 colaboradores, RLS compartilhado.
  O backend funciona, mas o card "Colaboradores de escritório" em `dashboard.html` está
  desabilitado com selo "EM DESENVOLVIMENTO". O que está no ar é "Parceiros"
  (`processo_compartilhamentos`): compartilhar processo entre contas diferentes
- Cadastro manual de processos
- Busca por número CNJ (DataJud) — individual e em lote (cole vários números)
- Busca por OAB, nome advogado, nome cliente, CPF (DataJud — requer vercel dev ou produção)
- Multi-select nos resultados: importar vários processos de uma vez
- Merge inteligente: processo já cadastrado é atualizado, dados do advogado preservados
- Apelido editável: campo separado do título, editável pelo card (lápis no hover) ou no detalhe
- Monitoramento CNJ: DataJud 8x/dia e DJEN 6x/dia (ver "Crons"), badge de notificação e e-mail
- Clientes e honorários (pagamento parcial/adiantado), painel admin, assinaturas/trial
- Timeline de movimentos + notas manuais
- Calendário e prazos
- Kanban de tarefas
- Colaboradores
- Arquivamento de processos
- DJe TJDFT: busca por OAB/nome direto do browser (sem Python)
- **Fila de conversão STJ/STF**: número tradicional (AREsp/REsp) na busca ou cadastro manual → card criado na hora → worker local resolve o número único via scraping → importa/mescla automaticamente, preservando o número do STJ e um histórico completo — ver seção própria abaixo

### 🔧 Em manutenção / incompleto
- **Página TJDFT** (`#page-tjdft` em `dashboard.html`): existe, mas está inacessível — não há
  item na barra lateral nem nada chamando `showPage('tjdft')`
  - DJe: funciona no browser
  - PJe (scraper): requer servidor Python rodando — não disponível em produção ainda
    (além do `PYTHON_API`, há um `http://localhost:8000/pje` fixo no `dashboard.js`)
  - Para reativar: adicionar o item de navegação que chama `showPage('tjdft')`
- **Backend Python em produção**: Dockerfile criado, planejado para Railway (~$5/mês)
  - Por enquanto só funciona local: `cd scripts && python api.py`
  - `PYTHON_API` em `dashboard.js` aponta para `localhost:8000` (local) ou Railway (produção)

### 📋 TODOs conhecidos
- **Anexos de documentos não funcionam em produção** (achado em 20/10/2026): `uploadDocumento()`
  em `dashboard.js` envia pro bucket `documentos` do Supabase Storage, que **nunca foi criado** —
  só existe `avatars`; tabela `documentos` tem 0 linhas. Fazer a lógica inteira, não só criar o bucket:
  bucket privado + policies (só o escritório dono e colaboradores ativos), limite maior que os 2 MB
  atuais (20–25 MB), coluna de "onde o arquivo está" (supabase/r2) pra poder migrar pro Cloudflare R2
  depois sem mexer na tela, apagar os arquivos junto com o processo, cota por plano. Custos e
  alternativas discutidos: Supabase Pro (100 GB inclusos) agora, R2 quando passar de ~100 GB.
- Servidor Python para produção (Railway ou servidor próprio do cliente)
- Notificação automática DJe: cron que busca OAB de cada usuário e push notification
- Busca por OAB no DataJud retorna campos limitados por LGPD (partes podem vir vazias)

---

## Crons (`vercel.json` está em UTC; Brasília = UTC−3)

**`api/cron/sincronizar.js`** — sem `?tipo=` = `datajud`
| `tipo` | O que faz | Quando (BRT) |
|---|---|---|
| `datajud` | Atualiza movimentos no DataJud | 8x/dia: 00h, 02h, 04h, 06h, 08h, 10h, 14h, 20h |
| `djen` | Processa a fila de cadernos do DJEN (`lib/djen-cadernos.js`) | 6x/dia: 06h, 08h40, 12h, 14h40, 19h, 21h40 |
| `fila_stj` | Importa o que o worker da fila STJ resolveu | Chamado pelo worker local (`STJ_FILA_SECRET`) |
| `onboarding`, `historico_oab` | Boas-vindas + busca no DJEN pela OAB | Chamado pelo navegador com o token do usuário |
| `oab` | Varredura por OAB no DataJud | Fora do agendamento — a API pública não expõe partes, nunca retorna nada |

**`api/cron/verificar-atualizacoes.js`** — só e-mail, não consulta o DataJud
| `tipo` | Quando (BRT) |
|---|---|
| `morning` | 07h30 todo dia (às segundas também o resumo da revisão aos admins, só se houver pendência) |
| `afternoon` | 13h30 seg–sex / 15h30 sáb–dom |
| `evening` | 18h seg–sex |
| `prazo_fatal` (tarefas vencendo em até 3 dias) | 09h |
| `honorario_vencido` | 09h30 |
| `cadastro_incompleto` (máx. 2 lembretes) | 10h |
| `instant` | Fora do agendamento — chamado pelo próprio sync quando há novidade |

`/descadastrar` é um rewrite pra `verificar-atualizacoes?acao=descadastrar` (link assinado
com HMAC, não usa `CRON_SECRET`). Os dois crons recusam qualquer chamada se `CRON_SECRET`
não estiver configurado na Vercel.

---

## Fila de conversão STJ/STF

A API pública do DataJud só aceita o número único (CNJ, 20 dígitos) — nunca o número
tradicional do STJ/STF (ex: "AREsp 3254978"). Esse número não dá pra resolver sozinho:
o STJ resolve pela API JSON da consulta nova (`consulta-processo.web.stj.jus.br`, sem navegador —
a antiga `processo.stj.jus.br` foi desativada em 12/2026); o STF ainda usa navegador real local (Scrapling).

**Fluxo:**
1. `js/dashboard.js` detecta o padrão (`/^a?resp\.?\s*\d/i`) na busca ou no cadastro manual,
   já cria o card na hora (editável, enquanto espera) e grava em `fila_consulta_stj`.
2. `scripts/fila_stj/rodar.bat` — rodado manualmente, quando o Matheus quiser (sem agendamento
   automático por enquanto; também pelo `scripts/painel-workers`) — resolve cada número pendente
   (STJ: `POST .../processo/buscar` da API nova; STF: navegador headless via Scrapling) e grava o
   resultado na fila. Também varre `processos` por números
   STJ "antigos" que nunca passaram pela fila (ex: cadastrados manualmente antes dela existir).
3. No final, chama `api/cron/sincronizar.js?tipo=fila_stj`, que busca no DataJud pelo número
   resolvido e importa/mescla em `processos` (mesma lógica de merge do `_importarComMerge`),
   em paralelo via `comPool` (uma consulta por item sequencial estoura o `maxDuration`).
4. Manda 1 e-mail por advogado (resumo de tudo resolvido naquela execução, só quando cria
   processo novo — não quando só mescla/corrige um existente já acompanhado).

**Ambiente do worker (fora do repo, fora do OneDrive):**
- venv: `%USERPROFILE%\scrapling-env\.venv` (no PC do Matheus, `C:\Users\mathe\...`) — criado com `uv`, tem Scrapling + supabase-py +
  python-dotenv. Fica fora do OneDrive de propósito (binário de navegador é pesado, sem
  necessidade de sincronizar pra nuvem).
- Credenciais em `scripts/fila_stj/.env` ou, sem ele, `scripts/worker-djen/.env` (local, fora do git): `SUPABASE_SERVICE_KEY`,
  `STJ_FILA_SECRET`.

**`STJ_FILA_SECRET` ≠ `CRON_SECRET`:** o `CRON_SECRET` nativo da Vercel só aceita "Rotate"
no painel (gera valor aleatório próprio, não aceita colar um valor manual) — por isso o
worker usa uma variável própria (`STJ_FILA_SECRET`, tipo "Config", editável normalmente),
que `api/cron/sincronizar.js` aceita como credencial alternativa.

**Armadilha de produção já pisada:** `meuprocesso.app.br` (sem `www`) faz redirect 308 pra
`www.meuprocesso.app.br`, e `requests`/curl descartam o header `Authorization` ao seguir
redirect pra outro host — isso parecia "CRON_SECRET errado" (401) mas na real nunca chegava
no handler. `SYNC_ENDPOINT` no `.env` do worker já aponta pro host `www.` direto.

---

## Fontes de dados jurídicos (`js/fontes-juridicas.js`)

Mapa de todas as fontes de andamentos/publicações (CNJ, consultas públicas dos tribunais, serviços
pagos), exibido no painel admin → aba **Fontes de dados**. Objetivo: não depender só do DataJud.
**Ao criar ou mudar um worker, atualize o `status` da fonte nesse arquivo no mesmo commit.**
Teste rápido das APIs do CNJ a partir do computador local (sem Vercel): `scripts/diagnostico/testar-datajud.bat`.

---

## Rotina de teste das fontes (`scripts/teste-fontes/`)

- **Antes de publicar:** `node --test "scripts/teste-fontes/*.test.mjs"` — regras de gravação dos andamentos
  (soma sem apagar, duplicata entre fontes, "Novo", rotina, CPF, fuso, servidor = navegador).
  No Claude Code isso roda sozinho antes de cada `git commit` e bloqueia se falhar
  (hook em `.claude/settings.json` → `.claude/hooks/testes-antes-do-commit.mjs`).
- **Diária (agendada):** `saude-fontes.mjs --alertar` — para cada fonte pega um processo real e recente
  no DJEN e confere se responde, formato, frescor e tempo; registra no histórico de execuções
  (`teste-fontes`) e avisa os admins por e-mail quando uma fonte falha.
- **Worker novo = fonte nova em `saude-fontes.mjs`** (com o atraso normal dela) e teste em `regras.test.mjs`.
- TJSP no teste diário: candidatos da própria base (os do DJEN quase sempre já migraram ao eproc).
- Painel admin: aba Execuções mostra "Teste das fontes" e "Andamentos (PJe/TJMT/STF/TJSP)" com resumo por fonte;
  a Saúde do sistema avisa "Teste das fontes ainda não agendado", "Teste das fontes parado" (>36h — o
  computador do escritório desligado), "Fonte de dados com falha no último teste" e "Worker de andamentos parado".

## Worker local do PJe (`scripts/worker-pje/`)

Andamentos direto da consulta pública do tribunal (hoje TJDFT 1º e 2º grau, TRF1 1º grau — o 2º grau do
TRF1 está atrás do Cloudflare —, TJMT, pelo portal próprio, em `lib/fonte-tjmt.js`, e STF, em `lib/fonte-stf.js`),
sem DataJud. STF: entram também os processos que **subiram** ao STF (`numero_registro_superior` com classe do
STF — o portal acha pelo número de origem); consultar só o STF **não** marca o processo como verificado
(ele continua na fila do DataJud do tribunal de origem). Andamento do STF só tem data: o DataJud só avisa o que
for de dia posterior ao último andamento vindo da fonte direta (`montarNovidadesDatajud`).
Processo que a fonte não acha, ou acha sem nenhum andamento, **não** é marcado como verificado.
TJSP pelo e-SAJ (`lib/fonte-esaj.js`, 1º e 2º grau, HTML aberto): andamento só com data (`soData` em
`montarNovidadesPje` — dia já coberto pelo DataJud não entra), migrado ao eproc grava mas **não** marca verificado,
segredo de justiça fica de fora, captcha tira o TJSP da rodada na hora (nunca contornar).
TJAL pelo mesmo e-SAJ (versão antiga: andamentos já na página do processo; só com `ESAJ_TJAL=1` ou `--so=TJAL`);
o período do e-SAJ (`tirarDiasDoEsaj`) vale para os dois e conta só andamento **sem hora** — fase do STJ de quem subiu não conta.
STJ pela API da consulta nova (`lib/fonte-stj.js`, fases com data e hora; só com `FONTE_STJ=1` ou `--so=STJ`):
acha pelo número único ou pelo AREsp/REsp de `numero_registro_superior`; os que **subiram** ao STJ, como no STF,
não marcam verificado; segredo/visualização restrita fica de fora. Quando o DataJud voltar:
no período que o e-SAJ já cobriu fica o e-SAJ e o DataJud daqueles dias não entra (`tirarDiasDoEsaj` /
`_tirarDiasDoEsaj`, decisão do Lucas de 08/12/2026; período fixo — não cresce sobre dia que só o DataJud trouxe). Só roda com `ESAJ_TJSP=1`
no `.env` ou `--so=TJSP` (`liberarCom` em `TRIBUNAIS_PJE`). Falhas contadas por tribunal; a fila intercala os tribunais.
O site de consulta é um app Angular que lê uma API JSON aberta — endereço em `/assets/env.js` do
site; rotas `/v1/processos?numeroProcesso=`, `/v1/processos/{id}/movimentacoes?page=N` (15 por página).
Cliente em `lib/fonte-pje.js` (`TRIBUNAIS_PJE` — outro tribunal em PJe = acrescentar o endereço).
- **Simula por padrão**; grava só com `PJE_GRAVAR=1` no `.env` (o mesmo `.env` do worker do DJEN serve).
- `--silencioso` (`silenciarNovidadesPje`): grava só o histórico, sem "Novo" nem e-mail — usado uma vez em
  07/12/2026 para pôr em dia o atraso da pane (125 processos) sem despejar semanas de aviso no advogado.
- Regras em `montarNovidadesPje` (`lib/sync-comum.js`): andamentos marcados `_fonte: 'pje'`, somados sem
  apagar nada; mesmo horário de um andamento do DataJud = mesmo andamento (`minutosEquivalentes`, aceita
  ±3h de fuso); "Novo" só para o que é mais recente que o último andamento salvo; publicação do PJe é
  rotina (o aviso vem do DJEN); CPF mascarado (`mascararCpf`); acento quebrado corrigido (`corrigirMojibake`,
  comparando o salvo também corrigido); andamento igual no mesmo dia conta pela **quantidade** (o e-SAJ repete
  "Documento juntado" no dia — um a mais é inédito).
- `montarNovidadesDatajud` e `_atualizacaoDatajud` (navegador) **preservam** os andamentos do PJe e não
  re-avisam o que já veio por ele. Mudou um, mude os três.

## Worker local do DJEN (`scripts/worker-djen/`)

Roda a **mesma** rotina do cron `?tipo=djen` (`lib/djen-cadernos.js`) a partir de um computador
do escritório. Motivo: a API do DJEN limita/bloqueia por IP e região, e a Vercel não tem IP fixo
— na pane de nov/2026 ela respondia normal de IP residencial enquanto o cron parava.
- Usa a mesma fila e a mesma reivindicação atômica do cron: pode rodar junto, sem duplicar item.
- `.env` local: `SUPABASE_SERVICE_KEY` (obrigatória), `STJ_FILA_SECRET` (e-mail de intimação na
  hora — `verificar-atualizacoes` aceita esse segredo **só** no `?tipo=instant`), `RESEND_API_KEY`
  (e-mail de processo novo encontrado).
- Sem o teto de 180s da Vercel: passa `req.orcamentoMs` (20 min) pro handler.
- Execuções aparecem no painel com região `worker-local`. Log em `worker-djen.log` (fora do git).
- Agendamento pelo Agendador de Tarefas do Windows — comando no `LEIA-ME.md` da pasta.

## Pane do DataJud (nov/2026) — o que ficou de regra no código

- **Chave da API:** é pública (wiki do CNJ) e o CNJ troca sem aviso — em 12/2026 a anterior foi
  invalidada e tudo respondia 401 ("api key ... has been invalidated"). Fica num lugar só:
  `chaveDatajud()` / `DATAJUD_CHAVE_PUBLICA` em `lib/sync-comum.js`; `DATAJUD_API_KEY` (Vercel e
  `.env` dos workers) vale mais. O teste diário das fontes avisa quando ela é invalidada, e o cron
  manda o alerta próprio "DataJud recusou a chave de acesso" quando toda a rodada volta 401/403.
- **Índices** (conferidos na API em 15/12/2026): o mapa é `datajudIndexFromNumero` (`lib/sync-comum.js`)
  = `_indiceDoNumero` (dashboard.js), e `api/buscar-processo.js` usa o do servidor. TST (J=5, TR 00) e
  TSE (J=6, TR 00) existem; **o STF não existe na API pública** (`api_publica_stf` = 404): o índice fica
  como etiqueta (o worker do PJe acha o STF por ele), mas `temDatajud` / `_temDatajud` o tiram do cron,
  do botão do admin, da tela, da fila STJ e da data de distribuição do DJEN. 404 de índice não conta no disjuntor.

- O DataJud sobrecarregado responde 429, 504 após 60s, **ou 200 com a busca pela metade**
  (`_shards.failed > 0`, `timed_out`). Resposta parcial é **erro**, nunca "não encontrado"
  (`hitsValidos` em `sincronizar.js`; mesmo teste em `buscar-processo.js`).
- Processo cujo lote não chegou a ser consultado **não grava nada** (`'nao-tentado'`) — marcar
  como verificado sem consultar escondia a pane por 20h.
- Disjuntor: o cron para depois de 3 lotes seguidos com falha **lenta ou fatal** (sem resposta em 60s,
  5xx, 401/403, rede). O 429 "fila cheia" (`es_rejected_execution_exception`, volta em ~0,1s, sem
  `Retry-After`) **não conta**: ganha até 3 tentativas (2s, 4s) e o robô segue pros outros tribunais —
  até 23/11/2026 contava, e o robô desistia da rodada depois de ~8 lotes. Espaçamento de 500ms
  (≤120/min, limite do CNJ) vale também para as retentativas.
- Resposta sem movimentos **nunca** substitui as movimentações já salvas
  (`montarNovidadesDatajud` / `_atualizacaoDatajud`).
- **Cópia antiga** do processo (em 08/12/2026 um TJMG voltou só até junho e sumiram os andamentos de
  outubro): andamento salvo mais novo que tudo o que veio continua (`manterMaisNovosQueResposta` /
  `_manterMaisNovosQueResposta`). Novidade não lida que saiu do histórico não é levada adiante
  (`pendentesNoHistorico` / `_pendentesNoHistorico`). Mudar nas duas cópias.
- DJEN: "Novo"/e-mail vale para publicação de até 7 dias **ou** posterior à última busca
  bem-sucedida daquela OAB (`ultimoSucessoOab`) — assim as intimações de uma pane não entram caladas.
- **Admin fica sabendo na hora:** `alertarAdmins()` (`lib/sync-comum.js`) manda e-mail a cada admin quando
  o DataJud não responde, o DJEN falha por inteiro, ou um cron para com erro — 1 por tipo por dia (trava
  em `notif_log`, tipo `alerta:<chave>`). Problema novo detectado num cron → chamar `alertarAdmins`.
- Faixa na tela do advogado: o aviso escrito pelo admin (`avisos_sistema`) tem prioridade. A automática
  do CNJ só aparece quando **nenhuma** consulta deu certo há 2+ dias, sem números internos, com "Entendi".

## Conecta Jurídico (`js/conecta.js`, `css/conecta.css`, página `#page-conecta`)

Rede de advogados dentro do sistema: perfil curto + vitrine dos colegas, para parceria entre advogados.
No código: perfil, vitrine, mural de parcerias, conversa (chat), bloquear/denunciar e a aba "Conecta Jurídico"
do painel admin (`js/admin-conecta.js` → `api/admin.js?acao=conecta...` → `lib/conecta.js`). Regras (Matheus, 21/12/2026):
- **Escondida até o lançamento:** o item do menu só aparece para admins enquanto `conecta_config.lancado_em`
  estiver vazio. Lançar = preencher essa data.
- **Perfil automático** (`migration_conecta_perfil_automatico.sql`, decisão de 22/12/2026): toda conta com OAB ganha
  o perfil sozinha — gatilho `conecta_perfil_do_cadastro_trg` em `auth.users` chama `conecta_sincronizar(uid)`, que
  copia nome/OAB/selos do cadastro e acerta a situação. O gatilho **nunca** pode travar cadastro/login (erro vira aviso).
  Situação: `rascunho` = cadastro incompleto · `em_analise` = esperando a equipe validar · `aprovado` = validado.
  Trocar de OAB depois de validado volta para `em_analise`. Acabou o pré-aprovado.
- Vitrine: quem tem OAB, nome e e-mail confirmado (`na_vitrine`, calculada pelo banco), menos suspenso; quem não foi
  validado aparece com o selo "Em validação" e sem botão de conversar. Antes do lançamento só os admins veem os perfis
  (regra na policy). Foto só depois que o advogado salva o perfil. Cadastro completo = `_pendenciasCadastro` =
  `conecta_sincronizar` (SQL) = `faltaNoCadastro` (lib/conecta.js) — mudar nas três.
- Nome, OAB e selos (Google/LinkedIn = login com essa conta) vêm do cadastro; o advogado só grava as colunas do
  GRANT da migration. Salvar é inserir-ou-atualizar, não upsert (o UPDATE não pode tocar `user_id`).
- **Conversa (chat)** (`migration_conecta_chat.sql`, 22/12/2026 — substituiu a proposta com aceite): o validado abre a
  conversa no perfil do colega validado já com a 1ª mensagem (`conecta_conversar`); 1 conversa por dupla; **sem limite
  por dia** (decisão do Matheus); "Aceitando parcerias" desligado = não recebe conversa nova. No banco a conversa é uma
  linha de `conecta_propostas` com status `aceita` (área/tipo/texto só nas antigas); `conecta_propor/_responder/_cancelar`
  ficam no banco sem permissão. Mensagem, bloqueio e denúncia por RLS; só perfil **aprovado** escreve. Bloqueio vale nos
  dois sentidos e o bloqueado não fica sabendo. Teste das regras (perfil automático, validação, conversa, mural, página pública): `supabase/teste_conecta_conversas.sql` (não grava nada; contas falsas com OAB "ZZ", uma por conta, porque o banco recusa OAB repetida).
- **Mural de parcerias** (aba "Parcerias", `migration_conecta_mural.sql`, decisão de 22/12/2026): só validado vê e anuncia;
  até 5 abertos (`conecta_anunciar`), sai do mural em 30 dias; "Tenho interesse" = `conecta_conversar(p_para, p_texto, p_anuncio)`
  (chega mesmo com "Aceitando parcerias" desligado) e leva o cartão do anúncio. No chat, "Mostrar processo" =
  `conecta_mostrar_processo`. O cartão é montado pelo banco (`conecta_cartao`): em sigilo = área, estado, tipo, descrição;
  "mostrar" acrescenta número/classe/órgão **vindos do processo** (do advogado ou do escritório) — nunca partes; segredo de
  justiça (`nivel_sigilo` > 0) não mostra. A fase é digitada pelo advogado (texto de andamento pode ter nome de parte).
  Gravar cartão direto em `conecta_mensagens` não passa (GRANT por coluna). Admin tira anúncio do ar pela denúncia.
- **Página pública** (`/adv/<usuario>`, `migration_conecta_pagina.sql`, decisão de 23/12/2026): o advogado escolhe o
  nome de usuário em Meu perfil (sem usuário não há página — é o "ligar"); só perfil **aprovado** fica no ar, e antes do
  lançamento só o de admin. Rewrite no `vercel.json` → `api/verificar-oab?pagina=` → `lib/conecta-pagina.js` (HTML montado
  no servidor: prévia do link com foto e nome). Para clientes: WhatsApp/e-mail que ele escolhe + formulário (vai por
  e-mail ao advogado com "responder" para o cliente; **não guarda** o texto; `conecta_contatos` limita 3/h por IP, 10/dia
  por advogado, 40/dia no total — cota da Resend). Para advogados: `?abrir=conecta-adv&u=<usuario>` abre o perfil na Conecta.
  Formato do usuário = CHECK da migration = `CJ_RE_USUARIO` (conecta.js) = `RE_USUARIO` (conecta-pagina.js) — mudar nos três.
- Tempo real: Supabase Realtime em `conecta_mensagens`/`conecta_propostas`; se o canal cair, a tela confere a cada 30 s.
- E-mail: conversa nova sai na hora, com a 1ª mensagem (`api/email-transacional` `tipo: 'conecta-aviso'`, evento
  `conversa`, só quem abriu pede, até 10 min depois); mensagem não lida há 2h sai pelo cron de e-mail (`conectaLembretes`,
  1 por conversa por dia, horários só entre 7h e 22h, pula a conversa recém-aberta já avisada); fila de aprovação/denúncia avisa os admins (`alertarAdmins`, 1 por dia).
- **Lançar** = botão no painel admin (grava `lancado_em`); o e-mail de lançamento sai pelo painel, 40 por clique,
  respeitando a cota da Resend, 1 por advogado (`notif_log` tipo `conecta-lancamento`).
- Foto = a mesma do perfil do sistema (`uploadFotoPerfil`). Cobrança: nenhuma por enquanto; nunca no acordo
  entre advogados (Lei 8.906/94, art. 34, III) — se um dia cobrar, é na assinatura.
- Planejamento, protótipo e próximas etapas: pasta `planejamento/` (fora do git, o repositório é público).

## Área do direito (`processos.area`)

- DataJud e DJEN não informam a área — é **palpite** de `_detectarArea` (dashboard.js) e
  `detectarArea` (lib/sync-comum.js), **mesma regra nas duas cópias — mudar nas duas**. Ordem: dígito J
  do número CNJ (5 = Trabalho, 7/9 = Militar), classe, órgão julgador só quando especializado (vara
  "Cível e Criminal" não conta), assuntos. Palavra inteira e sem acento.
- O advogado troca em "Editar dados" (ou clicando na etiqueta da área no detalhe).
- A sincronização (cron e botão do admin) só **corrige** a área quando foi o sistema que escolheu
  (`areaParaCorrigir`): histórico sem `dados_editados` nem `criado_manual` E área atual igual a um
  palpite antigo do sistema. Escolha do advogado nunca muda. Sem correção em massa no banco.

## Cadastro: OAB + telefone liberam a busca de processos

- Conta sem OAB válida (ou sem telefone, só para conta criada a partir de 23/11/2026) usa todo o sistema,
  **menos buscar/cadastrar processo**. Regra única: `window._pendenciasCadastro` (auth-guard.js).
  Trava em `openModal` (`modal-busca-tribunal`, `modal-novo-processo`) e `_exigirCadastroCompleto()` nas
  funções de buscar/importar/salvar e no scan do DJEN. Colaborador nunca é travado.
- **Uma OAB por conta, no banco:** trigger `barrar_oab_duplicada` em `auth.users` (`migration_oab_unica.sql`) recusa
  OAB que **entra** no perfil quando outra conta confirmada já a usa (duplicatas antigas ficam como estão). A tela avisa
  antes por `/api/verificar-oab` (função `oab_em_uso`). Leitura da OAB: `oabs_normalizadas` (SQL) = `lerOab`
  (lib/sync-comum.js) = `_oabsValidas` (auth-guard.js) — **mudar nas três** (a migration tem autoteste).
- **Dono da OAB autoriza outra conta** (`migration_oab_autorizacao.sql`, tabela `oab_autorizacoes`; decisão do Lucas,
  28/12/2026): a outra conta pede (tela "Complete seu cadastro", Configurações, ou cria a conta sem a OAB no cadastro
  por e-mail); o dono recebe e-mail e aprova/recusa/retira no cartão "Autorizações de OAB" das Configurações
  (`?abrir=oab-autorizacoes`). Ao aprovar, o **servidor** põe a OAB no perfil da outra conta; ao retirar, tira
  (`lib/oab-autorizacao.js`, rotas `POST /api/verificar-oab?acao=`). A regra "essa OAB é de outra conta" é
  `oab_bloqueada_para()` — a trigger e o servidor usam a mesma. A conta autorizada recebe DJEN, sugestões e e-mails
  da OAB (cada conta o seu; 2 destinatários = 2 da cota da Resend — limites a definir); na **Conecta** a OAB continua
  só do dono: `conecta_sincronizar` nessa migration é cópia da de `migration_conecta_perfil_automatico.sql` que ignora
  a OAB autorizada — **mudou uma, mude a outra**. Teste do banco: `supabase/teste_oab_autorizacao.sql`.
- "Complete seu cadastro" (`#tela-oab`) abre sozinho só no 1º acesso (fecha em "Agora não"); depois fica a
  faixa `.aviso-cadastro`. `?completar=1` (botões de e-mail) abre direto.
- Boas-vindas para **toda** conta nova no 1º acesso (`boas_vindas_enviada`, até 7 dias); a busca pela OAB
  + "Encontramos X processos" é separada (`onboarding_email_enviado`, até 30 dias). Marcas no
  user_metadata via `marcarMetadata` (relê o usuário antes de gravar).
- Lembrete diário `cadastro_incompleto` cobre também quem **não confirmou o e-mail** (o Supabase manda a
  confirmação 1 vez só), com botão `/confirmar-cadastro` (link HMAC próprio, 14 dias — nunca reaproveitar
  o token de descadastro, que vai em todo e-mail).
- Parâmetros de entrada do dashboard (`?abrir=`, `?completar=`) são lidos de `_paramsEntrada`: o
  DOMContentLoaded faz `replaceState('/dashboard')` e apaga a query antes de qualquer função ler.

---

## Convenções do código

### `dashboard.js` — organização por seção
Seções marcadas com `// ── NOME ──` (achar com `grep -n "^// ── " js/dashboard.js`). As principais:
- `BUSCA UNIFICADA` — modal de busca, DataJud, DJEN por OAB, lote
- `SUPABASE: SALVAR PROCESSO` / `SUPABASE: CARREGAR PROCESSOS`
- `TABELA` — visão padrão de Meus Processos
- `DETALHE DO PROCESSO`, `HISTÓRICO`, `COMENTÁRIOS`, `DOCUMENTOS`, `APELIDO`
- `NOTIFICAÇÕES`, `SYNC AUTOMÁTICO`, `NOVIDADES: IMPORTANTE × ROTINA`
- `INIT` — carrega os dados ao abrir o dashboard
- `COLABORADORES`, `PARCEIROS & COMPARTILHAMENTO`, `CONFIGURAÇÕES / PERFIL`
- `CALENDÁRIO: EVENTOS DO BANCO`, `KANBAN: TAREFAS DO BANCO`, `QUADROS`, `PAINEL DETALHE TAREFA`
- `IMPORTAÇÃO COM MERGE INTELIGENTE` — `_importarComMerge()` (sempre usar esta função para importar)
- `IMPORTAÇÃO EM LOTE`, `PROCESSOS DESCOBERTOS (OAB)`, `SCAN DE 1 ANO NO DJEN`, `AVISOS DA FILA STJ`
- `CLIENTES`, `HONORÁRIOS`

### Escape de HTML — obrigatório
O app monta telas com `innerHTML` + template string. Todo valor que não é literal do código
(dado do usuário, do DataJud, do DJEN, mensagem de erro) passa por:
- `_esc(s)` — texto dentro de HTML ou de atributo entre aspas
- `_jsArg(s)` — valor dentro de string JS num `onclick="f('...')"`
- `_escTextoHtml(s)` — texto que veio de HTML externo (publicação do DJEN): decodifica
  entidades e escapa
- `_hrefExterno(url)` — link externo em `href`: só aceita http(s), senão devolve `''`

`showToast()` e `_confirmar()` usam `textContent` — **não** passar `_esc` neles (mostraria `&amp;`).

### Variáveis globais importantes
```javascript
window._user          // usuário logado (Supabase Auth)
window._processosDB   // array com todos os processos do usuário (cache local)
_supabase             // cliente Supabase (de supabase-client.js)
_processoAtual        // processo aberto no detalhe
_loteResultados       // resultados da busca em lote com checkboxes
window._buscaResultados // resultados da busca individual
```

### Função de importação — SEMPRE usar `_importarComMerge(d)`
```javascript
// d = objeto normalizado do DataJud com: numero, classe, tribunal, partes, movimentos, etc.
const result = await _importarComMerge(d);
// result.status: 'importado' | 'mesclado' | 'erro'
// Preserva: apelido, cliente, notas_manuais do usuário
// Atualiza: movimentos_recentes, tribunal, orgao_julgador, classe
```
O histórico é **somado**, nunca trocado: `_mesclarHistorico` (navegador) = `mesclarHistorico`
(`lib/sync-comum.js`, usado também pela fila STJ) — mantém DJEN e PJe/e-SAJ, ordena por data, 100 no
máximo. Mudar nas duas. Publicação do DJEN salva pela tela passa por `_montarPublicacaoDJEN` (entra na
data dela, fora dos 100 não grava, "Novo"/e-mail só até 7 dias).

---

## Instruções de trabalho

- **NÃO commitar** sem o usuário pedir explicitamente
- **Mudanças locais primeiro** — testar antes de commitar
- Push na `main` = deploy imediato em produção (Vercel)
- **Publicar = skill `/publicar`** (`.claude/skills/publicar/`): chama o agente `revisor` (`.claude/agents/revisor.md`,
  só lê — confere a mudança contra as regras deste arquivo), roda os testes, junta o que o outro lado publicou e confere
  se a Vercel subiu. Regra nova que o revisor deva cobrar → acrescentar no checklist dele
- O usuário (Matheus Vilar) é o advogado dono do produto — falar em português
- Preferir edições cirúrgicas a reescritas grandes
- Não adicionar comentários óbvios no código — só onde o "porquê" é não-óbvio
- Erros de coluna no Supabase geralmente = migration não aplicada → rodar a migration específica em `supabase/`
- **NUNCA rodar `schema.sql` em produção** — ele faz `DROP TABLE` em processos/tarefas e apaga dados de clientes reais
- Migrations novas devem ser só aditivas (sem DROP TABLE / DELETE / UPDATE em massa de dados)
- **Tabela nova precisa de GRANT na mesma migration** — desde 30/10/2026 o Supabase não dá mais
  acesso automático da API a tabelas criadas no schema `public`; sem isso o site recebe
  "permission denied". Tabelas que já existiam não mudam. Junto do `CREATE TABLE`:
  ```sql
  grant select, insert, update, delete on public.nova_tabela to authenticated;
  grant select, insert, update, delete on public.nova_tabela to service_role;
  -- anon só se a tela de login/landing precisar ler (raro)
  ```
  RLS continua obrigatório — o GRANT libera a API, a policy decide quais linhas cada um vê.
- **Visitante sem login (`anon`) não tem permissão em nada do `public`** (`migration_seguranca_v4.sql`): nenhuma tela
  usa o banco sem login. Função `SECURITY DEFINER` nova: `REVOKE EXECUTE ... FROM PUBLIC, anon` + `GRANT ... TO authenticated`.
- **Mas este projeto ainda dá permissão TOTAL a `authenticated` em tabela nova** (privilégio padrão do schema
  public — conferido em 22/12/2026). GRANT por coluna (ex.: "o advogado não grava `status`") só vale se a migration
  fizer antes `REVOKE ALL ON public.tabela FROM anon, authenticated;` — senão a coluna protegida continua gravável
  pela API. Modelo: `migration_conecta_permissoes.sql`.
- Erro "schema cache" → rodar `NOTIFY pgrst, 'reload schema';` no SQL Editor
- **Todo `DELETE`/`UPDATE` em massa direto no banco (fora da UI) precisa filtrar por `user_id`**
  e mostrar um `SELECT` de prévia antes de rodar — em 08/10/2026 um delete sem esse filtro
  apagou um processo real de outro usuário junto com o de teste que era pra apagar. Sem backup
  recente daquele registro específico, a recuperação teve que ser manual.
