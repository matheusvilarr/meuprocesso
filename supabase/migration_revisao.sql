-- ============================================================
-- Migração: Cronograma de revisão do sistema (painel admin → aba "Revisão")
-- Execute no SQL Editor do Supabase (projeto ctsjhsdblallguftycqs)
--
-- Por quê no banco e não num arquivo do site: o repositório é público, e a lista
-- traz falhas ainda abertas. Aqui só os administradores leem e editam.
-- Cria uma tabela nova e a função que conta o que pede atenção (revisao_pendencias, usada nos
-- avisos aos admins); NÃO altera nem apaga nenhum dado existente. Tudo numa transação.
-- Os itens do cronograma são gravados depois, pelo painel ou por script local.
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.revisao_itens (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  etapa          smallint    NOT NULL CHECK (etapa BETWEEN 1 AND 99),
  etapa_nome     text        NOT NULL CHECK (char_length(etapa_nome) BETWEEN 1 AND 80),
  ordem          smallint    NOT NULL DEFAULT 0,
  titulo         text        NOT NULL CHECK (char_length(titulo) BETWEEN 1 AND 200),
  o_que_conferir text        NOT NULL DEFAULT '' CHECK (char_length(o_que_conferir) <= 2000),
  status         text        NOT NULL DEFAULT 'a_revisar' CHECK (status IN
                   ('a_revisar', 'revisando', 'ok', 'achado', 'corrigindo', 'aguarda_banco', 'corrigido', 'adiado')),
  prioridade     text        NOT NULL DEFAULT 'media' CHECK (prioridade IN ('alta', 'media', 'baixa')),
  notas          text        NOT NULL DEFAULT '' CHECK (char_length(notas) <= 5000),
  referencia     text        NOT NULL DEFAULT '' CHECK (char_length(referencia) <= 300),
  previsto       date,
  historico      jsonb       NOT NULL DEFAULT '[]'::jsonb,
  criado_em      timestamptz NOT NULL DEFAULT now(),
  atualizado_em  timestamptz NOT NULL DEFAULT now(),
  atualizado_por text        NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS revisao_itens_etapa_idx ON public.revisao_itens (etapa, ordem);

-- Quem mexeu e quando: preenchido pelo banco (o navegador não escolhe).
-- Cada troca de situação entra no histórico (máx. 50 por item).
CREATE OR REPLACE FUNCTION public.revisao_itens_carimbar()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  quem text;
BEGIN
  SELECT coalesce(nullif(u.raw_user_meta_data->>'full_name', ''), nullif(u.raw_user_meta_data->>'nome', ''), split_part(u.email, '@', 1))
    INTO quem FROM auth.users u WHERE u.id = auth.uid();
  quem := coalesce(quem, 'sistema');

  NEW.atualizado_em  := now();
  NEW.atualizado_por := quem;
  IF TG_OP = 'INSERT' THEN
    NEW.criado_em := now();
    NEW.historico := jsonb_build_array(jsonb_build_object('para', NEW.status, 'por', quem, 'em', now()));
  ELSE
    NEW.criado_em := OLD.criado_em;
    NEW.historico := OLD.historico;
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      NEW.historico := OLD.historico || jsonb_build_object('de', OLD.status, 'para', NEW.status, 'por', quem, 'em', now());
      IF jsonb_array_length(NEW.historico) > 50 THEN
        NEW.historico := (SELECT jsonb_agg(e ORDER BY n) FROM jsonb_array_elements(NEW.historico) WITH ORDINALITY AS t(e, n)
                          WHERE n > jsonb_array_length(NEW.historico) - 50);
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.revisao_itens_carimbar() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS revisao_itens_carimbar_trg ON public.revisao_itens;
CREATE TRIGGER revisao_itens_carimbar_trg
  BEFORE INSERT OR UPDATE ON public.revisao_itens
  FOR EACH ROW EXECUTE FUNCTION public.revisao_itens_carimbar();

ALTER TABLE public.revisao_itens ENABLE ROW LEVEL SECURITY;

-- Só administradores (tabela admins) leem e escrevem.
DROP POLICY IF EXISTS "revisao_itens_admin" ON public.revisao_itens;
CREATE POLICY "revisao_itens_admin" ON public.revisao_itens FOR ALL
  USING      (EXISTS (SELECT 1 FROM public.admins a WHERE a.user_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.admins a WHERE a.user_id = auth.uid()));

REVOKE ALL ON public.revisao_itens FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.revisao_itens TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.revisao_itens TO service_role;

-- O que gera aviso aos admins (menu do sistema, Saúde do sistema, e-mail semanal) — regra num lugar só:
-- aguardando decisão, corrigido faltando rodar no banco, ou data prevista vencida (dia de Brasília).
-- SECURITY INVOKER: quem não é admin passa pela RLS e recebe tudo zerado.
CREATE OR REPLACE FUNCTION public.revisao_pendencias()
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH p AS (
    SELECT r.etapa, r.ordem, r.titulo, r.status, r.previsto,
           (r.previsto IS NOT NULL AND r.status NOT IN ('ok', 'corrigido')
            AND r.previsto < (now() AT TIME ZONE 'America/Sao_Paulo')::date) AS atrasado
    FROM public.revisao_itens r
  )
  SELECT jsonb_build_object(
    'decisao',   count(*) FILTER (WHERE status = 'achado'),
    'banco',     count(*) FILTER (WHERE status = 'aguarda_banco'),
    'atrasados', count(*) FILTER (WHERE atrasado),
    'total',     count(*) FILTER (WHERE status IN ('achado', 'aguarda_banco') OR atrasado),
    'itens',     coalesce(jsonb_agg(jsonb_build_object('etapa', etapa, 'titulo', titulo, 'status', status,
                   'previsto', previsto, 'atrasado', atrasado) ORDER BY etapa, ordem)
                   FILTER (WHERE status IN ('achado', 'aguarda_banco') OR atrasado), '[]'::jsonb)
  )
  FROM p;
$$;
REVOKE ALL ON FUNCTION public.revisao_pendencias() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revisao_pendencias() TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ── CONFERÊNCIA (opcional) ──────────────────────────────────
-- SELECT policyname, cmd FROM pg_policies WHERE tablename = 'revisao_itens';   -- 1 linha: revisao_itens_admin, ALL

-- ── COMO DESFAZER (apaga a tabela e os itens do cronograma) ──
-- DROP FUNCTION public.revisao_pendencias(); DROP TABLE public.revisao_itens; DROP FUNCTION public.revisao_itens_carimbar();
