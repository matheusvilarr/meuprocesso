-- ============================================================
-- Migração: Conecta Jurídico — etapa 2 (proposta de parceria, conversa,
-- bloquear e denunciar)
-- Execute no SQL Editor do Supabase (projeto ctsjhsdblallguftycqs),
-- DEPOIS de migration_conecta_juridico.sql.
--
-- Só ACRESCENTA: 4 tabelas, 7 funções, 1 gatilho. A única coisa que muda no
-- que já existe é a regra de quem VÊ um perfil (conecta_perfis_ver): agora
-- quem conversa com você continua vendo seu nome e foto mesmo se você sair
-- da busca. Nenhum dado é apagado ou alterado.
--
-- Como funciona:
--  - A acha B na vitrine e manda uma PROPOSTA (área, onde, o que precisa,
--    prazo e um texto curto sem dados do cliente).
--  - B aceita (abre a conversa) ou recusa com um motivo de 1 clique.
--    Sem resposta em 7 dias, a proposta vence (calculado, sem cron).
--  - Na conversa, só texto. Bloquear tira o colega da sua vitrine e impede
--    proposta e mensagem nos dois sentidos. Denúncia vai para o painel admin.
--
-- Regras contra abuso, aqui no banco e não só na tela:
--  - só quem tem perfil APROVADO propõe, aceita e escreve (suspenso não);
--  - até 10 propostas por dia;
--  - depois de uma recusa, nova proposta à mesma pessoa só em 30 dias;
--  - uma conversa aberta por dupla de cada vez.
-- ============================================================

BEGIN;

-- ── propostas (cada proposta aceita vira uma conversa) ──
CREATE TABLE IF NOT EXISTS public.conecta_propostas (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  de            uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  para          uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  area          text NOT NULL CHECK (char_length(area) BETWEEN 1 AND 40),
  onde          text CHECK (char_length(onde) <= 80),
  tipo          text NOT NULL CHECK (tipo IN ('assumo', 'divido', 'audiencia', 'parecer')),
  prazo         date,
  texto         text NOT NULL CHECK (char_length(texto) BETWEEN 20 AND 400),
  status        text NOT NULL DEFAULT 'enviada' CHECK (status IN ('enviada', 'aceita', 'recusada', 'cancelada')),
  motivo_recusa text CHECK (motivo_recusa IN ('fora_area', 'sem_agenda', 'regiao', 'outro')),
  criado_em     timestamptz NOT NULL DEFAULT now(),
  respondida_em timestamptz,
  ultima_msg_em timestamptz,
  visto_de      timestamptz,
  visto_para    timestamptz,
  CHECK (de <> para)
);
CREATE INDEX IF NOT EXISTS conecta_propostas_de_idx   ON public.conecta_propostas (de, criado_em DESC);
CREATE INDEX IF NOT EXISTS conecta_propostas_para_idx ON public.conecta_propostas (para, criado_em DESC);

-- ── mensagens ──
CREATE TABLE IF NOT EXISTS public.conecta_mensagens (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  proposta_id uuid NOT NULL REFERENCES public.conecta_propostas(id) ON DELETE CASCADE,
  autor       uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  texto       text NOT NULL CHECK (char_length(btrim(texto)) BETWEEN 1 AND 2000),
  criado_em   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS conecta_mensagens_conversa_idx ON public.conecta_mensagens (proposta_id, id);

-- ── bloqueios ──
CREATE TABLE IF NOT EXISTS public.conecta_bloqueios (
  quem      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  bloqueado uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  criado_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (quem, bloqueado),
  CHECK (quem <> bloqueado)
);

-- ── denúncias (o admin lê e resolve pelo painel, com a service role) ──
CREATE TABLE IF NOT EXISTS public.conecta_denuncias (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quem          uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  denunciado    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  proposta_id   uuid REFERENCES public.conecta_propostas(id) ON DELETE SET NULL,
  motivo        text NOT NULL CHECK (motivo IN ('spam', 'ofensa', 'golpe', 'captacao', 'outro')),
  texto         text CHECK (char_length(texto) <= 600),
  status        text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta', 'arquivada', 'suspenso')),
  criado_em     timestamptz NOT NULL DEFAULT now(),
  resolvido_em  timestamptz,
  resolvido_por uuid REFERENCES auth.users(id),
  CHECK (quem <> denunciado)
);
CREATE INDEX IF NOT EXISTS conecta_denuncias_status_idx ON public.conecta_denuncias (status, criado_em DESC);

-- ── ajudantes ──
CREATE OR REPLACE FUNCTION public.conecta_aprovado(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.conecta_perfis WHERE user_id = p_user AND status = 'aprovado');
$$;

CREATE OR REPLACE FUNCTION public.conecta_bloqueio_entre(a uuid, b uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.conecta_bloqueios
                 WHERE (quem = a AND bloqueado = b) OR (quem = b AND bloqueado = a));
$$;

-- Pode escrever nesta conversa? Usada na regra de INSERT das mensagens.
CREATE OR REPLACE FUNCTION public.conecta_pode_conversar(p_proposta uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.conecta_propostas c
    WHERE c.id = p_proposta AND c.status = 'aceita'
      AND auth.uid() IN (c.de, c.para)
      AND public.conecta_aprovado(auth.uid())
      AND NOT public.conecta_bloqueio_entre(c.de, c.para));
$$;

-- ── RLS ──
ALTER TABLE public.conecta_propostas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conecta_mensagens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conecta_bloqueios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conecta_denuncias ENABLE ROW LEVEL SECURITY;

-- Proposta: só os dois lados veem. Mudar, só pelas funções abaixo.
DROP POLICY IF EXISTS "conecta_propostas_ver" ON public.conecta_propostas;
CREATE POLICY "conecta_propostas_ver" ON public.conecta_propostas
  FOR SELECT TO authenticated USING (auth.uid() IN (de, para));

DROP POLICY IF EXISTS "conecta_mensagens_ver" ON public.conecta_mensagens;
CREATE POLICY "conecta_mensagens_ver" ON public.conecta_mensagens
  FOR SELECT TO authenticated USING (EXISTS (
    SELECT 1 FROM public.conecta_propostas c WHERE c.id = proposta_id AND auth.uid() IN (c.de, c.para)));

DROP POLICY IF EXISTS "conecta_mensagens_enviar" ON public.conecta_mensagens;
CREATE POLICY "conecta_mensagens_enviar" ON public.conecta_mensagens
  FOR INSERT TO authenticated WITH CHECK (autor = auth.uid() AND public.conecta_pode_conversar(proposta_id));

-- Bloqueio: cada um vê e mexe só nos que ele mesmo fez (o bloqueado não fica sabendo).
DROP POLICY IF EXISTS "conecta_bloqueios_meus" ON public.conecta_bloqueios;
CREATE POLICY "conecta_bloqueios_meus" ON public.conecta_bloqueios
  FOR ALL TO authenticated USING (quem = auth.uid()) WITH CHECK (quem = auth.uid());

DROP POLICY IF EXISTS "conecta_denuncias_criar" ON public.conecta_denuncias;
CREATE POLICY "conecta_denuncias_criar" ON public.conecta_denuncias
  FOR INSERT TO authenticated WITH CHECK (quem = auth.uid());

-- O projeto dá permissão total a authenticated em tabela nova: tira antes de liberar só o necessário (migration_conecta_permissoes.sql)
REVOKE ALL ON public.conecta_propostas, public.conecta_mensagens, public.conecta_bloqueios, public.conecta_denuncias FROM anon, authenticated;
GRANT SELECT ON public.conecta_propostas TO authenticated;
GRANT SELECT ON public.conecta_mensagens TO authenticated;
GRANT INSERT (proposta_id, autor, texto) ON public.conecta_mensagens TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.conecta_bloqueios TO authenticated;
GRANT INSERT (quem, denunciado, proposta_id, motivo, texto) ON public.conecta_denuncias TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.conecta_propostas TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.conecta_mensagens TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.conecta_bloqueios TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.conecta_denuncias TO service_role;

-- Quem conversa com você continua vendo seu perfil, mesmo fora da busca.
DROP POLICY IF EXISTS "conecta_perfis_ver" ON public.conecta_perfis;
CREATE POLICY "conecta_perfis_ver" ON public.conecta_perfis
  FOR SELECT TO authenticated USING (
    user_id = auth.uid()
    OR EXISTS (SELECT 1 FROM public.admins a WHERE a.user_id = auth.uid())
    OR (status = 'aprovado' AND aparecer_busca)
    OR EXISTS (SELECT 1 FROM public.conecta_propostas c
               WHERE (c.de = auth.uid() AND c.para = conecta_perfis.user_id)
                  OR (c.para = auth.uid() AND c.de = conecta_perfis.user_id))
  );

-- Mensagem nova: a conversa sobe na lista e quem escreveu já "viu" até ali.
CREATE OR REPLACE FUNCTION public.conecta_mensagem_nova()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.conecta_propostas SET
    ultima_msg_em = NEW.criado_em,
    visto_de   = CASE WHEN de   = NEW.autor THEN NEW.criado_em ELSE visto_de END,
    visto_para = CASE WHEN para = NEW.autor THEN NEW.criado_em ELSE visto_para END
  WHERE id = NEW.proposta_id;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS conecta_mensagem_nova ON public.conecta_mensagens;
CREATE TRIGGER conecta_mensagem_nova AFTER INSERT ON public.conecta_mensagens
  FOR EACH ROW EXECUTE FUNCTION public.conecta_mensagem_nova();

-- ── propor ──
CREATE OR REPLACE FUNCTION public.conecta_propor(p_para uuid, p_area text, p_onde text, p_tipo text, p_prazo date, p_texto text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_id  uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sessão expirada. Entre de novo.'; END IF;
  IF v_uid = p_para THEN RAISE EXCEPTION 'Não dá para propor parceria para você mesmo.'; END IF;
  -- Uma proposta por vez por advogado: o limite do dia não escapa com dois cliques ao mesmo tempo
  PERFORM pg_advisory_xact_lock(hashtext('conecta_propor:' || v_uid));

  IF NOT public.conecta_aprovado(v_uid) THEN
    RAISE EXCEPTION 'PERFIL: publique seu perfil na Conecta antes de propor parceria.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.conecta_perfis WHERE user_id = p_para AND status = 'aprovado' AND aceitando) THEN
    RAISE EXCEPTION 'Este colega não está aceitando parcerias agora.';
  END IF;
  IF public.conecta_bloqueio_entre(v_uid, p_para) THEN
    RAISE EXCEPTION 'Não foi possível enviar a proposta para este colega.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.conecta_propostas
             WHERE ((de = v_uid AND para = p_para) OR (de = p_para AND para = v_uid))
               AND (status = 'aceita' OR (status = 'enviada' AND criado_em > now() - interval '7 days'))) THEN
    RAISE EXCEPTION 'Vocês já têm uma proposta ou conversa aberta. Abra em Conversas.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.conecta_propostas
             WHERE de = v_uid AND para = p_para AND status = 'recusada' AND respondida_em > now() - interval '30 days') THEN
    RAISE EXCEPTION 'Este colega recusou uma proposta sua há menos de 30 dias. Tente outro colega.';
  END IF;
  IF (SELECT count(*) FROM public.conecta_propostas WHERE de = v_uid AND criado_em > now() - interval '24 hours') >= 10 THEN
    RAISE EXCEPTION 'Limite de 10 propostas por dia. Tente de novo amanhã.';
  END IF;

  INSERT INTO public.conecta_propostas (de, para, area, onde, tipo, prazo, texto, visto_de)
  VALUES (v_uid, p_para, btrim(p_area), nullif(btrim(coalesce(p_onde, '')), ''), p_tipo, p_prazo, btrim(p_texto), now())
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- ── responder (quem recebeu) ──
CREATE OR REPLACE FUNCTION public.conecta_responder(p_id uuid, p_aceitar boolean, p_motivo text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_c   public.conecta_propostas%ROWTYPE;
BEGIN
  SELECT * INTO v_c FROM public.conecta_propostas WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR v_c.para IS DISTINCT FROM v_uid THEN RAISE EXCEPTION 'Proposta não encontrada.'; END IF;
  IF v_c.status <> 'enviada' THEN RAISE EXCEPTION 'Esta proposta já foi respondida ou cancelada.'; END IF;
  IF v_c.criado_em <= now() - interval '7 days' THEN RAISE EXCEPTION 'Esta proposta venceu (7 dias sem resposta).'; END IF;

  IF p_aceitar THEN
    IF NOT public.conecta_aprovado(v_uid) THEN RAISE EXCEPTION 'Seu perfil precisa estar publicado para aceitar.'; END IF;
    IF public.conecta_bloqueio_entre(v_c.de, v_c.para) THEN RAISE EXCEPTION 'Não foi possível abrir esta conversa.'; END IF;
    UPDATE public.conecta_propostas SET status = 'aceita', respondida_em = now(), ultima_msg_em = now(), visto_para = now()
    WHERE id = p_id;
    RETURN 'aceita';
  END IF;

  UPDATE public.conecta_propostas SET status = 'recusada', respondida_em = now(), visto_para = now(),
    motivo_recusa = CASE WHEN p_motivo IN ('fora_area', 'sem_agenda', 'regiao', 'outro') THEN p_motivo ELSE 'outro' END
  WHERE id = p_id;
  RETURN 'recusada';
END;
$$;

-- ── cancelar (quem enviou, enquanto ninguém respondeu) ──
CREATE OR REPLACE FUNCTION public.conecta_cancelar(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.conecta_propostas SET status = 'cancelada', respondida_em = now()
  WHERE id = p_id AND de = auth.uid() AND status = 'enviada';
  IF NOT FOUND THEN RAISE EXCEPTION 'Esta proposta não pode mais ser cancelada.'; END IF;
END;
$$;

-- ── marcar como visto (cada lado só o seu) ──
CREATE OR REPLACE FUNCTION public.conecta_marcar_visto(p_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.conecta_propostas SET
    visto_de   = CASE WHEN de   = auth.uid() THEN now() ELSE visto_de END,
    visto_para = CASE WHEN para = auth.uid() THEN now() ELSE visto_para END
  WHERE id = p_id AND auth.uid() IN (de, para);
$$;

REVOKE ALL ON FUNCTION public.conecta_aprovado(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.conecta_bloqueio_entre(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.conecta_pode_conversar(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.conecta_propor(uuid, text, text, text, date, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.conecta_responder(uuid, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.conecta_cancelar(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.conecta_marcar_visto(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conecta_aprovado(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.conecta_bloqueio_entre(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.conecta_pode_conversar(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.conecta_propor(uuid, text, text, text, date, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.conecta_responder(uuid, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.conecta_cancelar(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.conecta_marcar_visto(uuid) TO authenticated;

-- ── tempo real: mensagem nova e proposta respondida aparecem sem recarregar ──
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'conecta_mensagens') THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.conecta_mensagens;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'conecta_propostas') THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.conecta_propostas;
    END IF;
  END IF;
END $$;

COMMIT;

NOTIFY pgrst, 'reload schema';
