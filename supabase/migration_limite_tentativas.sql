-- ============================================================
-- Migração: limite de tentativas nas rotas da API (jan/2027)
-- Execute no SQL Editor do Supabase (projeto ctsjhsdblallguftycqs)
--
-- Por quê: algumas rotas respondem sem login (checagem de OAB no cadastro, código
-- de acesso). Sem limite, um programa podia testar OAB por OAB quem usa o sistema.
-- Serve para outras rotas depois (a chave pode ser o id da conta).
--
-- O que cria:
--   - tabela limite_tentativas: uma linha por tentativa, com uma chave (rota + código
--     do IP ou id da conta). O IP não é guardado, só um código dele (HMAC, lib/limite.js).
--   - função limite_tentativa(chave, máximo, janela em segundos): conta e registra
--     numa tacada só; devolve false quando passou do limite.
-- Só o servidor (service_role) usa. Linhas de mais de 1 dia saem na limpeza do cron
-- (limparLogsAntigos) e na própria função.
-- NÃO altera nem apaga nenhum dado existente. Tudo numa transação.
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.limite_tentativas (
  id        bigserial   PRIMARY KEY,
  chave     text        NOT NULL CHECK (length(chave) BETWEEN 1 AND 120),
  criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS limite_tentativas_chave_idx ON public.limite_tentativas (chave, criado_em);
CREATE INDEX IF NOT EXISTS limite_tentativas_criado_idx ON public.limite_tentativas (criado_em);

ALTER TABLE public.limite_tentativas ENABLE ROW LEVEL SECURITY;
-- Sem policy: ninguém pela API, só o servidor.
REVOKE ALL ON public.limite_tentativas FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.limite_tentativas TO service_role;
REVOKE ALL ON SEQUENCE public.limite_tentativas_id_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SEQUENCE public.limite_tentativas_id_seq TO service_role;

CREATE OR REPLACE FUNCTION public.limite_tentativa(p_chave text, p_max int, p_janela_seg int)
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_desde timestamptz := now() - make_interval(secs => greatest(p_janela_seg, 1));
  v_n     int;
BEGIN
  IF p_chave IS NULL OR length(p_chave) = 0 OR length(p_chave) > 120 OR p_max IS NULL OR p_max < 1 THEN
    RETURN true;
  END IF;
  -- Duas chamadas ao mesmo tempo com a mesma chave não passam juntas do limite.
  PERFORM pg_advisory_xact_lock(hashtext('limite_tentativa:' || p_chave));
  DELETE FROM public.limite_tentativas WHERE chave = p_chave AND criado_em < now() - interval '1 day';
  SELECT count(*) INTO v_n FROM public.limite_tentativas WHERE chave = p_chave AND criado_em >= v_desde;
  -- Passou do limite: recusa sem registrar (quem insiste não estica a espera).
  IF v_n >= p_max THEN RETURN false; END IF;
  INSERT INTO public.limite_tentativas (chave) VALUES (p_chave);
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.limite_tentativa(text, int, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.limite_tentativa(text, int, int) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ── CONFERÊNCIA (opcional) ──────────────────────────────────
-- Deve voltar true, true, false (limite de 2) e não deixar linha nenhuma:
-- BEGIN;
--   SELECT public.limite_tentativa('conferencia', 2, 60), public.limite_tentativa('conferencia', 2, 60),
--          public.limite_tentativa('conferencia', 2, 60);
-- ROLLBACK;
-- Visitante e conta logada sem acesso (deve voltar false, false):
-- SELECT has_table_privilege('anon', 'public.limite_tentativas', 'SELECT'),
--        has_function_privilege('authenticated', 'public.limite_tentativa(text,int,int)', 'EXECUTE');

-- ── COMO DESFAZER ───────────────────────────────────────────
-- As rotas deixam passar sozinhas quando a função não existe (lib/limite.js), então dá para remover:
-- DROP FUNCTION IF EXISTS public.limite_tentativa(text, int, int);
-- DROP TABLE IF EXISTS public.limite_tentativas;
