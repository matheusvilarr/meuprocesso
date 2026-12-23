-- ============================================================
-- Migração: Conecta Jurídico — perfil automático e validação pela equipe (22/12/2026)
-- Execute no SQL Editor do Supabase (projeto ctsjhsdblallguftycqs)
-- Precisa antes: migration_oab_unica.sql (usa oabs_normalizadas).
--
-- Lógica nova (decisão do Matheus, 22/12/2026):
--  - Toda conta com OAB ganha o perfil na Conecta sozinha, no cadastro, para formar a base.
--  - Na vitrine aparece só quem tem OAB, nome e e-mail confirmado. Quem a equipe ainda não
--    validou aparece com o selo "Em validação" e sem botão de conversar.
--  - Para conversar: cadastro completo (OAB e telefone) E validação da equipe no painel admin.
--    Acabou o "pré-aprovado" de quem já tinha conta.
--  - A foto só aparece depois que o advogado salva o perfil (o perfil automático nasce sem foto).
--  - Antes do lançamento (conecta_config.lancado_em vazio), só os admins veem os perfis.
--
-- Situação (status) a partir daqui:
--   rascunho   = cadastro incompleto (falta OAB, telefone ou confirmar o e-mail)
--   em_analise = cadastro completo, esperando a equipe validar
--   ajuste / aprovado / suspenso = como antes (aprovado = validado)
--
-- O que muda no banco:
--  - 1 coluna nova (na_vitrine), 1 função de sincronizar o perfil com o cadastro,
--    1 gatilho em auth.users e a regra de quem vê os perfis;
--  - cria o perfil de quem já tem conta com OAB (só na tabela da Conecta) e atualiza
--    nome/OAB/selos dos 2 perfis que já existem a partir do cadastro.
--  - NÃO apaga nada e não mexe em nenhuma outra tabela. Tudo numa transação.
-- O gatilho nunca trava cadastro nem login: se a Conecta der erro, só fica um aviso no log.
-- ============================================================

BEGIN;

-- Calculada pelo banco (o advogado não grava): tem OAB, nome e e-mail confirmado
ALTER TABLE public.conecta_perfis ADD COLUMN IF NOT EXISTS na_vitrine boolean NOT NULL DEFAULT false;

-- Copia nome, OAB e selos do cadastro e acerta a situação. Cria o perfil se a conta tem OAB.
-- Devolve a situação (ou null quando a conta não tem perfil).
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
BEGIN
  SELECT * INTO u FROM auth.users WHERE id = p_uid;
  IF NOT FOUND THEN RETURN NULL; END IF;
  v_meta := coalesce(u.raw_user_meta_data, '{}'::jsonb);
  v_oab  := CASE WHEN cardinality(public.oabs_normalizadas(v_meta->>'oab')) > 0 THEN upper(btrim(v_meta->>'oab')) END;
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

-- Gatilho no cadastro: conta nova, OAB/nome/telefone trocados, e-mail confirmado
CREATE OR REPLACE FUNCTION public.conecta_perfil_do_cadastro()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  BEGIN
    PERFORM public.conecta_sincronizar(NEW.id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Conecta: perfil de % não sincronizou: %', NEW.id, SQLERRM;   -- nunca travar cadastro/login
  END;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.conecta_perfil_do_cadastro() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS conecta_perfil_do_cadastro_trg ON auth.users;
CREATE TRIGGER conecta_perfil_do_cadastro_trg
  AFTER INSERT OR UPDATE OF raw_user_meta_data, email_confirmed_at ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.conecta_perfil_do_cadastro();

-- Salvar o perfil pela tela: quem estava em "ajuste" volta para a equipe; nome/OAB/selos
-- vêm do cadastro. Mantém o nome antigo para a tela já publicada continuar funcionando.
CREATE OR REPLACE FUNCTION public.conecta_publicar_perfil()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sessão expirada. Entre de novo.'; END IF;
  UPDATE public.conecta_perfis SET status = 'em_analise', motivo_ajuste = NULL, enviado_em = now()
   WHERE user_id = v_uid AND status = 'ajuste';
  RETURN public.conecta_sincronizar(v_uid);
END;
$$;

REVOKE ALL ON FUNCTION public.conecta_publicar_perfil() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conecta_publicar_perfil() TO authenticated;

-- Quem vê: o próprio, os admins, quem tem conversa/proposta com a pessoa e, depois do
-- lançamento, qualquer advogado logado vê quem está na vitrine (validado ou "Em validação").
DROP POLICY IF EXISTS "conecta_perfis_ver" ON public.conecta_perfis;
CREATE POLICY "conecta_perfis_ver" ON public.conecta_perfis
  FOR SELECT TO authenticated USING (
    user_id = auth.uid()
    OR EXISTS (SELECT 1 FROM public.admins a WHERE a.user_id = auth.uid())
    OR (na_vitrine AND aparecer_busca AND status <> 'suspenso'
        AND EXISTS (SELECT 1 FROM public.conecta_config WHERE lancado_em IS NOT NULL))
    OR EXISTS (SELECT 1 FROM public.conecta_propostas c
               WHERE (c.de = auth.uid() AND c.para = conecta_perfis.user_id)
                  OR (c.para = auth.uid() AND c.de = conecta_perfis.user_id))
  );

-- Quem já tem conta: cria/atualiza o perfil de cada uma
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT id FROM auth.users LOOP
    PERFORM public.conecta_sincronizar(r.id);
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ── CONFERÊNCIA ──
-- Mostra quantos perfis ficaram em cada situação (hoje: ~24 na vitrine, quase todos esperando validação).
SELECT status, count(*) AS perfis, count(*) FILTER (WHERE na_vitrine) AS na_vitrine
FROM public.conecta_perfis GROUP BY status ORDER BY status;

-- ── COMO DESFAZER (os perfis criados ficam, mas ninguém de fora dos admins os vê antes do lançamento) ──
-- DROP TRIGGER IF EXISTS conecta_perfil_do_cadastro_trg ON auth.users;
