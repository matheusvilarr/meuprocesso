-- ============================================================
-- Migração: Conecta Jurídico — chat direto no lugar da proposta de parceria (22/12/2026)
-- Execute no SQL Editor do Supabase (projeto ctsjhsdblallguftycqs),
-- DEPOIS de migration_conecta_perfil_automatico.sql.
--
-- Decisão do Matheus (22/12/2026): conversa normal entre advogados, sem proposta nem
-- aceite, e sem limite de conversas novas por dia.
--  - O advogado validado abre a conversa no perfil do colega validado, já com a 1ª mensagem.
--  - Uma conversa por dupla: pedir de novo devolve a mesma.
--  - Colega com "Aceitando parcerias" desligado não recebe conversa NOVA (as que já existem seguem).
--  - Bloqueio e denúncia continuam como antes.
--
-- No banco a conversa continua sendo uma linha de conecta_propostas com status 'aceita'
-- (nome histórico): mensagens, "visto", tempo real, lembrete por e-mail e denúncia já
-- funcionam com ela. Área, tipo e texto passam a ser opcionais (só as conversas antigas têm).
--
-- NÃO apaga nada nem mexe em dado existente: a conversa que já existe continua igual.
-- As funções de proposta (conecta_propor/_responder/_cancelar) ficam no banco, mas o
-- advogado deixa de poder chamá-las. Tudo numa transação.
-- ============================================================

BEGIN;

ALTER TABLE public.conecta_propostas ALTER COLUMN area  DROP NOT NULL;
ALTER TABLE public.conecta_propostas ALTER COLUMN tipo  DROP NOT NULL;
ALTER TABLE public.conecta_propostas ALTER COLUMN texto DROP NOT NULL;

-- Abre (ou reaproveita) a conversa com o colega e grava a mensagem. Devolve o id da conversa.
CREATE OR REPLACE FUNCTION public.conecta_conversar(p_para uuid, p_texto text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_txt text := btrim(coalesce(p_texto, ''));
  v_id  uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sessão expirada. Entre de novo.'; END IF;
  IF p_para IS NULL OR v_uid = p_para THEN RAISE EXCEPTION 'Escolha um colega para conversar.'; END IF;
  IF char_length(v_txt) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Escreva a mensagem (até 2000 letras).'; END IF;
  -- Dois cliques ao mesmo tempo (ou os dois colegas juntos) não abrem duas conversas da mesma dupla
  PERFORM pg_advisory_xact_lock(hashtext('conecta_conversar:' || least(v_uid, p_para) || greatest(v_uid, p_para)));

  IF NOT public.conecta_aprovado(v_uid) THEN
    RAISE EXCEPTION 'PERFIL: seu perfil ainda está em validação pela equipe do Meu Processo.';
  END IF;
  IF public.conecta_bloqueio_entre(v_uid, p_para) THEN
    RAISE EXCEPTION 'Não foi possível falar com este colega.';
  END IF;

  SELECT id INTO v_id FROM public.conecta_propostas
   WHERE status = 'aceita' AND ((de = v_uid AND para = p_para) OR (de = p_para AND para = v_uid))
   ORDER BY criado_em LIMIT 1;
  IF v_id IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.conecta_perfis WHERE user_id = p_para AND status = 'aprovado' AND aceitando) THEN
      RAISE EXCEPTION 'Este colega não está aceitando novas conversas agora.';
    END IF;
    INSERT INTO public.conecta_propostas (de, para, status, respondida_em)
    VALUES (v_uid, p_para, 'aceita', now())
    RETURNING id INTO v_id;
  END IF;

  INSERT INTO public.conecta_mensagens (proposta_id, autor, texto) VALUES (v_id, v_uid, v_txt);
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.conecta_conversar(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conecta_conversar(uuid, text) TO authenticated;

-- Proposta com aceite saiu do sistema
REVOKE EXECUTE ON FUNCTION public.conecta_propor(uuid, text, text, text, date, text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.conecta_responder(uuid, boolean, text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.conecta_cancelar(uuid) FROM authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ── COMO DESFAZER ──
-- GRANT EXECUTE ON FUNCTION public.conecta_propor(uuid, text, text, text, date, text), public.conecta_responder(uuid, boolean, text), public.conecta_cancelar(uuid) TO authenticated;
-- REVOKE EXECUTE ON FUNCTION public.conecta_conversar(uuid, text) FROM authenticated;
