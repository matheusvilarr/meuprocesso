-- ============================================================
-- Migração: Conecta Jurídico — etapa 1 (perfil do advogado e vitrine)
-- Execute no SQL Editor do Supabase (projeto ctsjhsdblallguftycqs)
--
-- Conecta Jurídico = rede de advogados dentro do Meu Processo: cada advogado
-- monta um perfil curto e acha colegas de outras áreas/cidades para parceria.
--
-- Só ACRESCENTA: 2 tabelas, 1 gatilho e 1 função. Não mexe em nada existente.
-- Enquanto conecta_config.lancado_em estiver vazio, só os admins veem a
-- Conecta no menu (o lançamento é preencher essa data).
--
-- Regras (decisão do Matheus, 21/12/2026):
--  - Quem já tinha conta no lançamento entra pré-aprovado: ao publicar o perfil,
--    já aparece. Conta criada depois do lançamento passa pela aprovação da equipe.
--  - Qualquer advogado logado VÊ os perfis; para publicar o seu (e, nas próximas
--    etapas, propor parceria e conversar) precisa do cadastro completo — a mesma
--    regra de _pendenciasCadastro (js/auth-guard.js): OAB com UF e número e,
--    para conta criada desde 23/11/2026, telefone.
--  - Nome, OAB e selos vêm do cadastro, nunca do que o advogado digita aqui.
-- ============================================================

BEGIN;

-- ── configuração (1 linha só) ──
CREATE TABLE IF NOT EXISTS public.conecta_config (
  id         boolean PRIMARY KEY DEFAULT true CHECK (id),
  lancado_em timestamptz
);
INSERT INTO public.conecta_config (id) VALUES (true) ON CONFLICT DO NOTHING;

ALTER TABLE public.conecta_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "conecta_config_ler" ON public.conecta_config;
CREATE POLICY "conecta_config_ler" ON public.conecta_config
  FOR SELECT TO authenticated USING (true);
-- O projeto dá permissão total a authenticated em tabela nova: tira antes de liberar só o necessário (migration_conecta_permissoes.sql)
REVOKE ALL ON public.conecta_config FROM anon, authenticated;
GRANT SELECT ON public.conecta_config TO authenticated;
GRANT SELECT, UPDATE ON public.conecta_config TO service_role;

-- ── perfil ──
CREATE TABLE IF NOT EXISTS public.conecta_perfis (
  user_id        uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,

  -- Preenchidos só pela função conecta_publicar_perfil (a partir do cadastro) ou pelo admin
  nome           text,
  oab            text,
  selos          jsonb NOT NULL DEFAULT '{}'::jsonb,
  status         text NOT NULL DEFAULT 'rascunho'
                 CHECK (status IN ('rascunho', 'em_analise', 'ajuste', 'aprovado', 'suspenso')),
  pre_aprovado   boolean NOT NULL DEFAULT false,
  motivo_ajuste  text,
  enviado_em     timestamptz,
  aprovado_em    timestamptz,
  aprovado_por   uuid REFERENCES auth.users(id),

  -- Escritos pelo advogado
  foto_url       text CHECK (foto_url IS NULL OR foto_url ~ '^https://(ctsjhsdblallguftycqs\.supabase\.co/storage/v1/object/public/avatars/|lh3\.googleusercontent\.com/)'),
  cidade         text CHECK (char_length(cidade) <= 80),
  uf             text CHECK (uf IS NULL OR uf ~ '^[A-Z]{2}$'),
  atende         text[] NOT NULL DEFAULT '{}' CHECK (cardinality(atende) <= 27),
  correspondente text[] NOT NULL DEFAULT '{}' CHECK (cardinality(correspondente) <= 15),
  areas          text[] NOT NULL DEFAULT '{}' CHECK (cardinality(areas) <= 4),
  especialidades text[] NOT NULL DEFAULT '{}' CHECK (cardinality(especialidades) <= 8),
  tipos          text[] NOT NULL DEFAULT '{}' CHECK (cardinality(tipos) <= 4),
  instancias     text[] NOT NULL DEFAULT '{}' CHECK (cardinality(instancias) <= 3),
  formacao       text[] NOT NULL DEFAULT '{}' CHECK (cardinality(formacao) <= 4),
  inscrito_desde smallint CHECK (inscrito_desde IS NULL OR inscrito_desde BETWEEN 1950 AND 2100),
  frase          text CHECK (char_length(frase) <= 90),
  sobre          text CHECK (char_length(sobre) <= 600),
  linkedin       text CHECK (char_length(linkedin) <= 200),
  instagram      text CHECK (char_length(instagram) <= 60),
  aceitando      boolean NOT NULL DEFAULT true,
  aparecer_busca boolean NOT NULL DEFAULT true,

  criado_em      timestamptz NOT NULL DEFAULT now(),
  atualizado_em  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS conecta_perfis_status_idx ON public.conecta_perfis (status);

CREATE OR REPLACE FUNCTION public.conecta_perfis_atualizado()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.atualizado_em := now(); RETURN NEW; END $$;
DROP TRIGGER IF EXISTS conecta_perfis_atualizado ON public.conecta_perfis;
CREATE TRIGGER conecta_perfis_atualizado BEFORE UPDATE ON public.conecta_perfis
  FOR EACH ROW EXECUTE FUNCTION public.conecta_perfis_atualizado();

ALTER TABLE public.conecta_perfis ENABLE ROW LEVEL SECURITY;

-- Ver: o próprio perfil, os admins veem todos, e qualquer advogado logado vê os
-- aprovados que escolheram aparecer na busca. Suspenso/em análise não aparece.
DROP POLICY IF EXISTS "conecta_perfis_ver" ON public.conecta_perfis;
CREATE POLICY "conecta_perfis_ver" ON public.conecta_perfis
  FOR SELECT TO authenticated USING (
    user_id = auth.uid()
    OR EXISTS (SELECT 1 FROM public.admins a WHERE a.user_id = auth.uid())
    OR (status = 'aprovado' AND aparecer_busca)
  );

DROP POLICY IF EXISTS "conecta_perfis_criar" ON public.conecta_perfis;
CREATE POLICY "conecta_perfis_criar" ON public.conecta_perfis
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "conecta_perfis_editar" ON public.conecta_perfis;
CREATE POLICY "conecta_perfis_editar" ON public.conecta_perfis
  FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- O advogado só escreve as colunas dele: status, nome, OAB e selos ficam de fora
-- (mudam pela função abaixo ou pelo painel admin, com a service role).
REVOKE ALL ON public.conecta_perfis FROM anon, authenticated;
GRANT SELECT ON public.conecta_perfis TO authenticated;
GRANT INSERT (user_id, foto_url, cidade, uf, atende, correspondente, areas, especialidades, tipos,
              instancias, formacao, inscrito_desde, frase, sobre, linkedin, instagram, aceitando, aparecer_busca)
  ON public.conecta_perfis TO authenticated;
GRANT UPDATE (foto_url, cidade, uf, atende, correspondente, areas, especialidades, tipos,
              instancias, formacao, inscrito_desde, frase, sobre, linkedin, instagram, aceitando, aparecer_busca)
  ON public.conecta_perfis TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.conecta_perfis TO service_role;

-- ── publicar ──
-- Confere o cadastro e o perfil, copia nome/OAB/selos do cadastro e decide:
-- aprovado (pré-aprovado ou já aprovado antes) ou em_analise. Devolve o status.
CREATE OR REPLACE FUNCTION public.conecta_publicar_perfil()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_user   auth.users%ROWTYPE;
  v_p      public.conecta_perfis%ROWTYPE;
  v_meta   jsonb;
  v_oab    text;
  v_lanc   timestamptz;
  v_status text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sessão expirada. Entre de novo.'; END IF;
  SELECT * INTO v_user FROM auth.users WHERE id = v_uid;
  SELECT * INTO v_p FROM public.conecta_perfis WHERE user_id = v_uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Salve o perfil antes de publicar.'; END IF;
  IF v_p.status = 'suspenso' THEN RAISE EXCEPTION 'Seu perfil está suspenso pela equipe do Meu Processo.'; END IF;

  -- Cadastro completo: mesma regra de _pendenciasCadastro (js/auth-guard.js) — mudar nos dois
  v_meta := coalesce(v_user.raw_user_meta_data, '{}'::jsonb);
  v_oab  := upper(trim(coalesce(v_meta->>'oab', '')));
  IF regexp_replace(v_oab, '^OAB[/ ]*', '') !~ '[A-Z]{2}' OR v_oab !~ '[0-9]{3}' THEN
    RAISE EXCEPTION 'CADASTRO: falta a OAB (UF e número) no seu cadastro.';
  END IF;
  IF v_user.created_at >= '2026-11-23 03:00:00+00'
     AND length(regexp_replace(coalesce(v_meta->>'telefone', ''), '\D', '', 'g')) < 10 THEN
    RAISE EXCEPTION 'CADASTRO: falta o telefone no seu cadastro.';
  END IF;

  -- Perfil mínimo (o mesmo que a tela pede)
  IF v_p.foto_url IS NULL THEN RAISE EXCEPTION 'Falta a foto.'; END IF;
  IF coalesce(trim(v_p.cidade), '') = '' OR v_p.uf IS NULL THEN RAISE EXCEPTION 'Falta a cidade.'; END IF;
  IF cardinality(v_p.areas) = 0 THEN RAISE EXCEPTION 'Escolha pelo menos 1 área.'; END IF;
  IF cardinality(v_p.tipos) = 0 THEN RAISE EXCEPTION 'Escolha pelo menos 1 forma de parceria.'; END IF;
  IF char_length(coalesce(trim(v_p.frase), '')) < 10 THEN RAISE EXCEPTION 'Escreva a frase de apresentação.'; END IF;

  SELECT lancado_em INTO v_lanc FROM public.conecta_config;
  v_status := CASE
    WHEN v_p.status = 'aprovado' THEN 'aprovado'
    WHEN v_user.created_at <= coalesce(v_lanc, now()) THEN 'aprovado'   -- já estava no sistema: pré-aprovado
    ELSE 'em_analise'
  END;

  UPDATE public.conecta_perfis SET
    nome  = coalesce(nullif(trim(v_meta->>'full_name'), ''), nullif(trim(v_meta->>'nome'), ''), split_part(v_user.email, '@', 1)),
    oab   = v_oab,
    selos = jsonb_build_object(
      'google',    EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = v_uid AND i.provider = 'google'),
      'linkedin',  EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = v_uid AND i.provider IN ('linkedin_oidc', 'linkedin')),
      'instagram', coalesce((v_p.selos->>'instagram')::boolean, false)),
    status        = v_status,
    pre_aprovado  = v_p.pre_aprovado OR (v_status = 'aprovado' AND v_p.status <> 'aprovado'),
    motivo_ajuste = NULL,
    enviado_em    = now(),
    aprovado_em   = CASE WHEN v_status = 'aprovado' THEN coalesce(v_p.aprovado_em, now()) END
  WHERE user_id = v_uid;

  RETURN v_status;
END;
$$;

REVOKE ALL ON FUNCTION public.conecta_publicar_perfil() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conecta_publicar_perfil() TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
