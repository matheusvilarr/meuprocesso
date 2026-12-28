-- ============================================================
-- Migração: dono da OAB autoriza outra conta a usar a OAB dele (dez/2026)
-- Execute no SQL Editor do Supabase (projeto ctsjhsdblallguftycqs)
-- Precisa antes: migration_oab_unica.sql e migration_conecta_perfil_automatico.sql.
--
-- Decisão do Lucas (28/12/2026): a outra conta pede; o dono recebe e-mail, aprova
-- em Configurações e pode retirar quando quiser. Com a autorização, a OAB entra no
-- perfil da outra conta (DJEN, sugestões e e-mails passam a valer para as duas).
-- Na Conecta a OAB continua só do dono (o perfil da outra conta não a usa).
--
-- O que muda no banco:
--  - tabela nova oab_autorizacoes (cada um lê só os pedidos em que é dono ou autorizado;
--    quem grava é o servidor — api/verificar-oab.js → lib/oab-autorizacao.js);
--  - oab_bloqueada_para(): regra única de "essa OAB é de outra conta", usada pela trigger
--    barrar_oab_duplicada (agora deixa passar a OAB autorizada) e pelo servidor;
--  - conecta_sincronizar(): igual à de migration_conecta_perfil_automatico.sql, só que
--    ignora a OAB recebida por autorização. Para quem não tem autorização nada muda.
-- NÃO altera nem apaga nenhum dado. Tudo numa transação.
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.oab_autorizacoes (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  oab            text        NOT NULL CHECK (oab ~ '^[A-Z]{2}\d{3,7}[A-Z]?$'),   -- "GO50723" (oabs_normalizadas)
  dono_id        uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  autorizado_id  uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status         text        NOT NULL DEFAULT 'pendente'
                   CHECK (status IN ('pendente', 'aprovada', 'recusada', 'retirada', 'cancelada')),
  pedido_em      timestamptz NOT NULL DEFAULT now(),
  respondido_em  timestamptz,
  CHECK (dono_id <> autorizado_id),
  UNIQUE (oab, autorizado_id)
);

CREATE INDEX IF NOT EXISTS oab_autorizacoes_dono_idx ON public.oab_autorizacoes (dono_id, status);
CREATE INDEX IF NOT EXISTS oab_autorizacoes_autorizado_idx ON public.oab_autorizacoes (autorizado_id, status);

ALTER TABLE public.oab_autorizacoes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "oab_autorizacoes_ler" ON public.oab_autorizacoes;
CREATE POLICY "oab_autorizacoes_ler" ON public.oab_autorizacoes
  FOR SELECT TO authenticated USING (auth.uid() = dono_id OR auth.uid() = autorizado_id);

REVOKE ALL ON public.oab_autorizacoes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.oab_autorizacoes TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.oab_autorizacoes TO service_role;

-- OABs que a conta usa por autorização aprovada ({GO50723, ...}).
CREATE OR REPLACE FUNCTION public.oabs_autorizadas(p_uid uuid)
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(array_agg(a.oab), '{}') FROM public.oab_autorizacoes a
  WHERE a.autorizado_id = p_uid AND a.status = 'aprovada';
$$;

-- Alguma dessas OABs é de outra conta confirmada? Não conta: a OAB que p_uid usa por
-- autorização, nem a conta que p_uid (o dono) autorizou — senão o dono que tirou a
-- própria OAB do perfil não conseguiria pôr de volta.
CREATE OR REPLACE FUNCTION public.oab_bloqueada_para(p_uid uuid, p_chaves text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM auth.users u
    CROSS JOIN LATERAL unnest(public.oabs_normalizadas(u.raw_user_meta_data->>'oab')) AS k
    WHERE u.id IS DISTINCT FROM p_uid
      AND u.email_confirmed_at IS NOT NULL
      AND k = ANY (p_chaves)
      AND k <> ALL (public.oabs_autorizadas(p_uid))
      AND NOT EXISTS (SELECT 1 FROM public.oab_autorizacoes a
                      WHERE a.autorizado_id = u.id AND a.dono_id = p_uid AND a.oab = k AND a.status = 'aprovada')
  );
$$;

-- Dono de uma OAB: a conta confirmada mais antiga que a usa por conta própria (não por autorização).
CREATE OR REPLACE FUNCTION public.oab_dono(p_chave text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.id FROM auth.users u
  WHERE u.email_confirmed_at IS NOT NULL
    AND p_chave = ANY (public.oabs_normalizadas(u.raw_user_meta_data->>'oab'))
    AND p_chave <> ALL (public.oabs_autorizadas(u.id))
  ORDER BY u.created_at
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.oabs_autorizadas(uuid)          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.oab_bloqueada_para(uuid, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.oab_dono(text)                  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.oabs_autorizadas(uuid)          TO service_role;
GRANT EXECUTE ON FUNCTION public.oab_bloqueada_para(uuid, text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.oab_dono(text)                  TO service_role;

-- Trigger da OAB única: igual à de migration_oab_unica.sql, com a regra em oab_bloqueada_para.
CREATE OR REPLACE FUNCTION public.barrar_oab_duplicada()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_novas text[] := public.oabs_normalizadas(NEW.raw_user_meta_data->>'oab');
BEGIN
  IF cardinality(v_novas) = 0 THEN RETURN NEW; END IF;

  IF TG_OP = 'UPDATE' THEN
    v_novas := ARRAY(
      SELECT unnest(v_novas)
      EXCEPT
      SELECT unnest(public.oabs_normalizadas(OLD.raw_user_meta_data->>'oab'))
    );
    IF cardinality(v_novas) = 0 THEN RETURN NEW; END IF;
  END IF;

  IF public.oab_bloqueada_para(NEW.id, v_novas) THEN
    RAISE EXCEPTION 'Essa OAB já tem uma conta no Meu Processo.' USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.barrar_oab_duplicada() FROM PUBLIC, anon, authenticated;

-- Conecta: cópia de migration_conecta_perfil_automatico.sql — a única mudança é v_oab,
-- que deixa de fora a OAB recebida por autorização (mudou lá, mude aqui).
CREATE OR REPLACE FUNCTION public.conecta_sincronizar(p_uid uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  u        auth.users%ROWTYPE;
  v_meta   jsonb;
  v_oab    text;
  v_nome   text;
  v_ok     boolean;
  v_p      public.conecta_perfis%ROWTYPE;
  v_status text;
  v_selos  jsonb;
  v_vitr   boolean;
  v_autor  text[];
  v_propr  text[];
BEGIN
  SELECT * INTO u FROM auth.users WHERE id = p_uid;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_meta := coalesce(u.raw_user_meta_data, '{}'::jsonb);
  v_autor := public.oabs_autorizadas(p_uid);
  IF cardinality(v_autor) = 0 THEN
    v_oab := CASE WHEN cardinality(public.oabs_normalizadas(v_meta->>'oab')) > 0 THEN upper(btrim(v_meta->>'oab')) END;
  ELSE
    v_propr := ARRAY(SELECT unnest(public.oabs_normalizadas(v_meta->>'oab')) EXCEPT SELECT unnest(v_autor));
    v_oab := (SELECT string_agg(left(k, 2) || ' ' || substr(k, 3), ', ' ORDER BY k) FROM unnest(v_propr) AS k);
  END IF;
  v_nome := left(coalesce(nullif(btrim(v_meta->>'full_name'), ''), nullif(btrim(v_meta->>'nome'), '')), 120);
  -- Cadastro completo: mesma regra de _pendenciasCadastro (js/auth-guard.js) e faltaNoCadastro (lib/conecta.js) — mudar nas três
  v_ok := v_oab IS NOT NULL AND u.email_confirmed_at IS NOT NULL
          AND (u.created_at < '2026-11-23 03:00:00+00'
               OR length(regexp_replace(coalesce(v_meta->>'telefone', ''), '\D', '', 'g')) >= 10);

  SELECT * INTO v_p FROM public.conecta_perfis WHERE user_id = p_uid FOR UPDATE;
  IF NOT FOUND THEN
    IF v_oab IS NULL THEN RETURN NULL; END IF;   -- ganha o perfil quando puser a OAB
    INSERT INTO public.conecta_perfis (user_id) VALUES (p_uid) ON CONFLICT (user_id) DO NOTHING;
    SELECT * INTO v_p FROM public.conecta_perfis WHERE user_id = p_uid FOR UPDATE;
  END IF;

  v_status := CASE
    WHEN v_p.status = 'suspenso' THEN 'suspenso'
    WHEN NOT v_ok THEN 'rascunho'
    -- trocou de OAB depois de validado: a equipe confere de novo
    WHEN v_p.status = 'aprovado'
         AND public.oabs_normalizadas(v_p.oab) IS DISTINCT FROM public.oabs_normalizadas(v_oab) THEN 'em_analise'
    WHEN v_p.status = 'rascunho' THEN 'em_analise'
    ELSE v_p.status
  END;
  v_selos := jsonb_build_object(
    'google',    EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = p_uid AND i.provider = 'google'),
    'linkedin',  EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = p_uid AND i.provider IN ('linkedin_oidc', 'linkedin')),
    'instagram', coalesce((v_p.selos->>'instagram')::boolean, false));
  v_vitr := v_oab IS NOT NULL AND v_nome IS NOT NULL AND u.email_confirmed_at IS NOT NULL;

  IF (v_p.nome, v_p.oab, v_p.selos, v_p.status, v_p.na_vitrine) IS DISTINCT FROM (v_nome, v_oab, v_selos, v_status, v_vitr) THEN
    UPDATE public.conecta_perfis SET
      nome = v_nome, oab = v_oab, selos = v_selos, status = v_status, na_vitrine = v_vitr,
      motivo_ajuste = CASE WHEN v_status = 'ajuste' THEN v_p.motivo_ajuste END,
      enviado_em    = CASE WHEN v_status = 'em_analise' AND v_p.status <> 'em_analise' THEN now() ELSE v_p.enviado_em END
    WHERE user_id = p_uid;
  END IF;
  RETURN v_status;
END;
$$;

REVOKE ALL ON FUNCTION public.conecta_sincronizar(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.conecta_sincronizar(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ── CONFERÊNCIA ──
-- Rode supabase/teste_oab_autorizacao.sql: termina com "TUDO CERTO (nada foi gravado)".

-- ── COMO DESFAZER ──
-- Rode de novo migration_oab_unica.sql e migration_conecta_perfil_automatico.sql (só a parte das
-- funções) e: DROP TABLE public.oab_autorizacoes;  (as contas autorizadas ficam com a OAB no perfil)
