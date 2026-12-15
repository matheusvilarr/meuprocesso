-- Erros da tela do advogado (navegador) gravados em error_log, origem 'navegador'.
-- A tabela só aceita escrita pela service role; esta função é a única porta de
-- entrada do navegador, com limites para uma página em loop de erro não encher o banco.
-- Aditiva: não mexe em dados nem nas policies existentes. Rodar no SQL Editor.

CREATE OR REPLACE FUNCTION public.registrar_erro_navegador(p_mensagem text, p_detalhes jsonb DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_msg text := left(btrim(coalesce(p_mensagem, '')), 500);
  v_det jsonb := p_detalhes;
BEGIN
  IF v_uid IS NULL OR v_msg = '' THEN RETURN; END IF;

  IF v_det IS NOT NULL AND (jsonb_typeof(v_det) <> 'object' OR length(v_det::text) > 8000) THEN
    v_det := jsonb_build_object('aviso', 'detalhes descartados (formato ou tamanho)');
  END IF;

  -- No máximo 30 por hora por conta, e o mesmo erro 1 vez a cada 10 minutos.
  IF (SELECT count(*) FROM error_log
        WHERE origem = 'navegador' AND user_id = v_uid
          AND created_at > now() - interval '1 hour') >= 30 THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM error_log
               WHERE origem = 'navegador' AND user_id = v_uid AND mensagem = v_msg
                 AND created_at > now() - interval '10 minutes') THEN
    RETURN;
  END IF;

  INSERT INTO error_log (origem, mensagem, detalhes, user_id)
  VALUES ('navegador', v_msg, v_det, v_uid);
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_erro_navegador(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_erro_navegador(text, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
