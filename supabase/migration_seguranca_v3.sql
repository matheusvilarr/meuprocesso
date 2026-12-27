-- ============================================================
-- Migração: Segurança v3 (dez/2026)
--   1. Colaborador só entra pelo convite
--   2. Parceiro não cria nem passa tarefa para a conta de terceiros
--   3. Membro de quadro compartilhado não cria tarefa na conta de terceiros
--   4. Documento enviado por parceiro fica no escritório dono do processo
-- Execute no SQL Editor do Supabase (projeto ctsjhsdblallguftycqs)
--
-- ── 1. COLABORADORES ── Por quê: a policy "colaboradores_escritorio" (FOR ALL) só exigia que quem grava
-- fosse o titular (escritorio_id = auth.uid()). Qualquer conta podia inserir pela
-- API uma linha dizendo que OUTRA conta é sua colaboradora "ativa", sem convite nem
-- aceite (o id sai do e-mail por buscar_usuario_por_email). Efeito na vítima:
--   - a tela (auth-guard.js) passa a tratá-la como colaboradora: o que ela cadastra
--     vai para a conta de quem a "adicionou";
--   - o cron do DJEN soma as OABs dos colaboradores às do titular
--     (buscarOabsUsuarios): as intimações dela passam a chegar ao outro.
-- Em 22/12/2026 a tabela estava vazia — não houve uso.
--
-- Agora: a entrada é só por aceitar_convite_fn (SECURITY DEFINER, não depende de
-- policy). O titular lê e REMOVE (status 'removido'); não troca quem é o
-- colaborador nem reativa sem novo convite. O que a tela faz continua igual.
-- NÃO altera nem apaga nenhum dado. Tudo numa transação.
-- ============================================================

BEGIN;

DROP POLICY IF EXISTS "colaboradores_escritorio" ON public.colaboradores;
DROP POLICY IF EXISTS "colaboradores_ler"        ON public.colaboradores;
DROP POLICY IF EXISTS "colaboradores_titular"    ON public.colaboradores;

-- Mesma leitura de antes: titular, o próprio colaborador e os colegas do escritório.
CREATE POLICY "colaboradores_ler" ON public.colaboradores
  FOR SELECT USING (
    auth.uid() = escritorio_id
    OR auth.uid() = user_id
    OR public.is_membro_escritorio(escritorio_id)
  );

-- Titular atualiza as linhas do próprio escritório (o que a trigger abaixo deixar).
-- Sem policy de INSERT nem de DELETE: pela API ninguém insere nem apaga.
CREATE POLICY "colaboradores_titular" ON public.colaboradores
  FOR UPDATE USING (auth.uid() = escritorio_id)
  WITH CHECK (auth.uid() = escritorio_id);

CREATE OR REPLACE FUNCTION public.proteger_colaborador()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;   -- service role / funções do banco
  IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.escritorio_id IS DISTINCT FROM OLD.escritorio_id THEN
    RAISE EXCEPTION 'Não é permitido trocar o colaborador ou o escritório.';
  END IF;
  IF NEW.status = 'ativo' AND OLD.status IS DISTINCT FROM 'ativo' THEN
    RAISE EXCEPTION 'Para voltar, o colaborador precisa aceitar um novo convite.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS proteger_colaborador_trg ON public.colaboradores;
CREATE TRIGGER proteger_colaborador_trg
  BEFORE UPDATE ON public.colaboradores
  FOR EACH ROW EXECUTE FUNCTION public.proteger_colaborador();

-- Sem INSERT/DELETE também no privilégio (a policy já barra; isto fecha a porta dos dois lados).
REVOKE INSERT, DELETE ON public.colaboradores FROM anon, authenticated;


-- ── 2. TAREFAS DE PROCESSO COMPARTILHADO ────────────────────
-- "tarefas_shared_insert" só conferia que o processo estava compartilhado com quem
-- grava — não DE QUEM é a tarefa. O parceiro podia criar tarefa com o user_id de
-- qualquer conta (ela aparecia no kanban da vítima, e o cron de prazo mandava
-- e-mail com o texto dele). "tarefas_shared_update" deixava trocar o dono.
-- A tela sempre cria no nome de quem está logado e nunca muda o dono: nada muda nela.
DROP POLICY IF EXISTS "tarefas_shared_insert" ON public.tarefas;
CREATE POLICY "tarefas_shared_insert" ON public.tarefas
  FOR INSERT WITH CHECK (
    processo_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.processo_compartilhamentos pc
      JOIN public.processos p ON p.id = pc.processo_id
      WHERE pc.processo_id    = tarefas.processo_id
        AND pc.shared_with_id = auth.uid()
        AND pc.status         = 'aceito'
        AND tarefas.user_id IN (auth.uid(), p.user_id)
    )
  );

-- Dono da tarefa não muda pela API (mesma regra de proteger_processo).
CREATE OR REPLACE FUNCTION public.proteger_tarefa()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;   -- service role / crons
  IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Não é permitido transferir a tarefa para outra conta.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS proteger_tarefa_trg ON public.tarefas;
CREATE TRIGGER proteger_tarefa_trg
  BEFORE UPDATE ON public.tarefas
  FOR EACH ROW EXECUTE FUNCTION public.proteger_tarefa();


-- ── 3. TAREFAS DE QUADRO COMPARTILHADO ──────────────────────
-- Mesma falha do item 2, pelo outro caminho: "tarefas_quadro_shared_insert"
-- (migration_quadro_compartilhamentos_v1) só conferia que quem grava é membro
-- aceito do quadro — não DE QUEM é a tarefa. Agora a tarefa tem de ser de quem
-- cria ou do dono do quadro. A tela cria no nome de quem está logado: nada muda.
DROP POLICY IF EXISTS "tarefas_quadro_shared_insert" ON public.tarefas;
CREATE POLICY "tarefas_quadro_shared_insert" ON public.tarefas
  FOR INSERT WITH CHECK (
    quadro_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.quadro_compartilhamentos qc
      WHERE qc.quadro_id = tarefas.quadro_id
        AND qc.membro_id = auth.uid()
        AND qc.status    = 'aceito'
        AND tarefas.user_id IN (auth.uid(), qc.dono_id)
    )
  );


-- ── 4. DOCUMENTOS ENVIADOS POR PARCEIRO ─────────────────────
-- "documentos_parceiro" (migration_assinatura_no_servidor) deixava o parceiro
-- gravar o documento com o escritorio_id de qualquer conta e em nome de outra
-- pessoa (uploader_id). Agora o documento novo (ou alterado) tem de ficar no
-- escritório dono do processo e registrar quem enviou de verdade — é o que a
-- tela já faz (uploadDocumento). Ler e apagar continuam iguais.
-- (Os anexos ainda não funcionam — o bucket não existe —, então nada em uso muda.)
DROP POLICY IF EXISTS "documentos_parceiro" ON public.documentos;
CREATE POLICY "documentos_parceiro" ON public.documentos FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.processo_compartilhamentos pc
      WHERE pc.processo_id    = documentos.processo_id
        AND pc.shared_with_id = auth.uid()
        AND pc.status         = 'aceito'
        AND pc.nivel_acesso   = 'total'
    )
  )
  WITH CHECK (
    documentos.uploader_id = auth.uid() AND EXISTS (
      SELECT 1 FROM public.processo_compartilhamentos pc
      JOIN public.processos p ON p.id = pc.processo_id
      WHERE pc.processo_id    = documentos.processo_id
        AND pc.shared_with_id = auth.uid()
        AND pc.status         = 'aceito'
        AND pc.nivel_acesso   = 'total'
        AND documentos.escritorio_id = p.user_id
    )
  );

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ── CONFERÊNCIA (opcional) ──────────────────────────────────
-- Deve listar só colaboradores_ler (SELECT) e colaboradores_titular (UPDATE):
-- SELECT policyname, cmd FROM pg_policies WHERE tablename = 'colaboradores';
-- SELECT trigger_name FROM information_schema.triggers WHERE trigger_name IN ('proteger_colaborador_trg', 'proteger_tarefa_trg');

-- ── COMO DESFAZER (volta às regras antigas, com as falhas) ──
-- DROP TRIGGER proteger_tarefa_trg ON public.tarefas;   (a policy antiga de tarefas está em migration_tarefas_compartilhamento.sql)
-- Itens 3 e 4: as regras antigas estão em migration_quadro_compartilhamentos_v1.sql
-- ("tarefas_quadro_shared_insert") e migration_assinatura_no_servidor.sql ("documentos_parceiro").
-- DROP POLICY "colaboradores_ler" ON public.colaboradores;
-- DROP POLICY "colaboradores_titular" ON public.colaboradores;
-- DROP TRIGGER proteger_colaborador_trg ON public.colaboradores;
-- GRANT INSERT, DELETE ON public.colaboradores TO authenticated;
-- CREATE POLICY "colaboradores_escritorio" ON public.colaboradores FOR ALL
--   USING (auth.uid() = escritorio_id OR auth.uid() = user_id OR public.is_membro_escritorio(escritorio_id))
--   WITH CHECK (auth.uid() = escritorio_id);
