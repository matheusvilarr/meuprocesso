-- ============================================================
-- Migração: Conecta Jurídico — mural de parcerias e "mostrar processo" no chat (22/12/2026)
-- Execute no SQL Editor do Supabase (projeto ctsjhsdblallguftycqs),
-- DEPOIS de migration_conecta_chat.sql.
--
-- Decisão do Matheus (22/12/2026):
--  - Aba "Parcerias": o advogado anuncia que procura parceria para um caso (puxando um
--    processo dele ou descrevendo um caso novo). Colegas clicam "Tenho interesse" e caem
--    no chat com o cartão do anúncio.
--  - Em sigilo (padrão): área, estado, tipo de ajuda e descrição. "Mostrar o processo":
--    + número, classe, tribunal/órgão e fase. NUNCA nome de cliente ou parte contrária.
--    Processo em segredo de justiça (nivel_sigilo > 0) não pode ser mostrado.
--  - Só advogados validados veem e anunciam; até 5 anúncios abertos; vence em 30 dias.
--  - No chat, "Mostrar processo" manda o mesmo cartão (uma foto do processo naquela hora,
--    sem dar acesso ao processo).
--
-- Só ACRESCENTA: 1 tabela, 2 colunas em conecta_mensagens, 1 em conecta_denuncias e funções.
-- conecta_conversar ganha um 3º parâmetro opcional (o anúncio); a versão antiga sai para o
-- banco não ficar com duas iguais. Nenhum dado é apagado ou alterado. Tudo numa transação.
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.conecta_anuncios (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  autor        uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  processo_id  uuid REFERENCES public.processos(id) ON DELETE SET NULL,
  tipo         text NOT NULL CHECK (tipo IN ('assumo', 'divido', 'audiencia', 'parecer')),
  area         text NOT NULL CHECK (char_length(area) BETWEEN 1 AND 40),
  uf           text NOT NULL CHECK (uf ~ '^[A-Z]{2}$'),
  cidade       text CHECK (char_length(cidade) <= 80),
  prazo        date,
  descricao    text NOT NULL CHECK (char_length(descricao) BETWEEN 20 AND 600),
  -- só quando o advogado escolheu mostrar o processo; vêm do processo, nunca digitados
  numero       text,
  classe       text,
  orgao        text,
  fase         text CHECK (char_length(fase) <= 120),
  status       text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'encerrado', 'removido')),
  criado_em    timestamptz NOT NULL DEFAULT now(),
  encerrado_em timestamptz
);
CREATE INDEX IF NOT EXISTS conecta_anuncios_abertos_idx ON public.conecta_anuncios (criado_em DESC) WHERE status = 'aberto';
CREATE INDEX IF NOT EXISTS conecta_anuncios_autor_idx ON public.conecta_anuncios (autor, criado_em DESC);

ALTER TABLE public.conecta_anuncios ENABLE ROW LEVEL SECURITY;

-- Quem vê: o autor, os admins e, depois do lançamento, advogado validado vê anúncio aberto
-- (até 30 dias) de autor validado, menos entre quem se bloqueou.
DROP POLICY IF EXISTS "conecta_anuncios_ver" ON public.conecta_anuncios;
CREATE POLICY "conecta_anuncios_ver" ON public.conecta_anuncios
  FOR SELECT TO authenticated USING (
    autor = auth.uid()
    OR EXISTS (SELECT 1 FROM public.admins a WHERE a.user_id = auth.uid())
    OR (status = 'aberto' AND criado_em > now() - interval '30 days'
        AND public.conecta_aprovado(auth.uid()) AND public.conecta_aprovado(autor)
        AND NOT public.conecta_bloqueio_entre(auth.uid(), autor)
        AND EXISTS (SELECT 1 FROM public.conecta_config WHERE lancado_em IS NOT NULL))
  );

-- Gravar, só pelas funções abaixo
REVOKE ALL ON public.conecta_anuncios FROM anon, authenticated;
GRANT SELECT ON public.conecta_anuncios TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.conecta_anuncios TO service_role;

-- Cartão na conversa: foto do anúncio ou do processo, montada pelo banco
ALTER TABLE public.conecta_mensagens ADD COLUMN IF NOT EXISTS cartao jsonb
  CHECK (cartao IS NULL OR pg_column_size(cartao) < 4000);
ALTER TABLE public.conecta_mensagens ADD COLUMN IF NOT EXISTS anuncio_id uuid REFERENCES public.conecta_anuncios(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS conecta_mensagens_anuncio_idx ON public.conecta_mensagens (anuncio_id) WHERE anuncio_id IS NOT NULL;

-- Denúncia de anúncio
ALTER TABLE public.conecta_denuncias ADD COLUMN IF NOT EXISTS anuncio_id uuid REFERENCES public.conecta_anuncios(id) ON DELETE SET NULL;
GRANT INSERT (quem, denunciado, proposta_id, anuncio_id, motivo, texto) ON public.conecta_denuncias TO authenticated;

-- Confere e monta o cartão (o mesmo do anúncio e do chat). Processo: só o do próprio advogado
-- (ou do escritório onde ele é colaborador); mostrar = número/classe/órgão vindos do processo.
CREATE OR REPLACE FUNCTION public.conecta_cartao(p_tipo text, p_area text, p_uf text, p_cidade text, p_prazo date,
                                                 p_descricao text, p_processo uuid, p_mostrar boolean, p_fase text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_proc public.processos%ROWTYPE;
  v_desc text := btrim(coalesce(p_descricao, ''));
BEGIN
  IF p_tipo IS NULL OR p_tipo NOT IN ('assumo', 'divido', 'audiencia', 'parecer') THEN RAISE EXCEPTION 'Escolha o tipo de ajuda.'; END IF;
  IF char_length(btrim(coalesce(p_area, ''))) NOT BETWEEN 1 AND 40 THEN RAISE EXCEPTION 'Escolha a área.'; END IF;
  IF coalesce(p_uf, '') !~ '^[A-Z]{2}$' THEN RAISE EXCEPTION 'Escolha o estado.'; END IF;
  IF char_length(v_desc) NOT BETWEEN 20 AND 600 THEN RAISE EXCEPTION 'Descreva o caso em 20 a 600 letras, sem dados do cliente.'; END IF;
  IF char_length(coalesce(p_cidade, '')) > 80 OR char_length(coalesce(p_fase, '')) > 120 THEN RAISE EXCEPTION 'Texto grande demais.'; END IF;

  IF p_processo IS NOT NULL THEN
    SELECT * INTO v_proc FROM public.processos
     WHERE id = p_processo AND (user_id = v_uid OR public.is_membro_escritorio(user_id));
    IF NOT FOUND THEN RAISE EXCEPTION 'Processo não encontrado entre os seus.'; END IF;
  END IF;
  IF p_mostrar THEN
    IF p_processo IS NULL THEN RAISE EXCEPTION 'Para mostrar o processo, escolha um dos seus processos.'; END IF;
    IF coalesce(v_proc.nivel_sigilo, 0) > 0 THEN
      RAISE EXCEPTION 'Este processo está em segredo de justiça: só dá para anunciar em sigilo.';
    END IF;
  END IF;

  RETURN jsonb_strip_nulls(jsonb_build_object(
    'tipo', p_tipo, 'area', btrim(p_area), 'uf', p_uf, 'cidade', nullif(btrim(coalesce(p_cidade, '')), ''),
    'prazo', p_prazo, 'descricao', v_desc,
    'numero', CASE WHEN p_mostrar THEN v_proc.numero END,
    'classe', CASE WHEN p_mostrar THEN v_proc.classe END,
    'orgao',  CASE WHEN p_mostrar THEN nullif(concat_ws(' · ', v_proc.tribunal, v_proc.orgao_julgador), '') END,
    'fase',   nullif(btrim(coalesce(p_fase, '')), '')));
END;
$$;

REVOKE ALL ON FUNCTION public.conecta_cartao(text, text, text, text, date, text, uuid, boolean, text) FROM PUBLIC, anon, authenticated;

-- Anunciar no mural
CREATE OR REPLACE FUNCTION public.conecta_anunciar(p_tipo text, p_area text, p_uf text, p_cidade text, p_prazo date,
                                                   p_descricao text, p_processo uuid, p_mostrar boolean, p_fase text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  c     jsonb;
  v_id  uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sessão expirada. Entre de novo.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('conecta_anunciar:' || v_uid));
  IF NOT public.conecta_aprovado(v_uid) THEN
    RAISE EXCEPTION 'PERFIL: seu perfil ainda está em validação pela equipe do Meu Processo.';
  END IF;
  IF (SELECT count(*) FROM public.conecta_anuncios
       WHERE autor = v_uid AND status = 'aberto' AND criado_em > now() - interval '30 days') >= 5 THEN
    RAISE EXCEPTION 'Você já tem 5 anúncios abertos. Encerre um para anunciar outro.';
  END IF;
  c := public.conecta_cartao(p_tipo, p_area, p_uf, p_cidade, p_prazo, p_descricao, p_processo, p_mostrar, p_fase);
  INSERT INTO public.conecta_anuncios (autor, processo_id, tipo, area, uf, cidade, prazo, descricao, numero, classe, orgao, fase)
  VALUES (v_uid, p_processo, c->>'tipo', c->>'area', c->>'uf', c->>'cidade', (c->>'prazo')::date, c->>'descricao',
          c->>'numero', c->>'classe', c->>'orgao', c->>'fase')
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.conecta_anunciar(text, text, text, text, date, text, uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conecta_anunciar(text, text, text, text, date, text, uuid, boolean, text) TO authenticated;

-- Encerrar o próprio anúncio
CREATE OR REPLACE FUNCTION public.conecta_encerrar_anuncio(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.conecta_anuncios SET status = 'encerrado', encerrado_em = now()
   WHERE id = p_id AND autor = auth.uid() AND status = 'aberto';
  IF NOT FOUND THEN RAISE EXCEPTION 'Este anúncio não pode mais ser encerrado.'; END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.conecta_encerrar_anuncio(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conecta_encerrar_anuncio(uuid) TO authenticated;

-- Conversar: agora com o anúncio opcional ("Tenho interesse"). Quem anunciou está procurando
-- parceria, então recebe a conversa mesmo com "Aceitando parcerias" desligado.
DROP FUNCTION IF EXISTS public.conecta_conversar(uuid, text);
CREATE OR REPLACE FUNCTION public.conecta_conversar(p_para uuid, p_texto text, p_anuncio uuid DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_txt    text := btrim(coalesce(p_texto, ''));
  v_id     uuid;
  v_an     public.conecta_anuncios%ROWTYPE;
  v_cartao jsonb;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sessão expirada. Entre de novo.'; END IF;
  IF p_para IS NULL OR v_uid = p_para THEN RAISE EXCEPTION 'Escolha um colega para conversar.'; END IF;
  IF char_length(v_txt) NOT BETWEEN 1 AND 2000 THEN RAISE EXCEPTION 'Escreva a mensagem (até 2000 letras).'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('conecta_conversar:' || least(v_uid, p_para) || greatest(v_uid, p_para)));

  IF NOT public.conecta_aprovado(v_uid) THEN
    RAISE EXCEPTION 'PERFIL: seu perfil ainda está em validação pela equipe do Meu Processo.';
  END IF;
  IF public.conecta_bloqueio_entre(v_uid, p_para) THEN
    RAISE EXCEPTION 'Não foi possível falar com este colega.';
  END IF;
  IF p_anuncio IS NOT NULL THEN
    SELECT * INTO v_an FROM public.conecta_anuncios
     WHERE id = p_anuncio AND autor = p_para AND status = 'aberto' AND criado_em > now() - interval '30 days';
    IF NOT FOUND OR NOT public.conecta_aprovado(p_para) THEN RAISE EXCEPTION 'Este anúncio não está mais aberto.'; END IF;
    v_cartao := jsonb_strip_nulls(jsonb_build_object('de', 'anuncio', 'tipo', v_an.tipo, 'area', v_an.area, 'uf', v_an.uf,
      'cidade', v_an.cidade, 'prazo', v_an.prazo, 'descricao', v_an.descricao, 'numero', v_an.numero,
      'classe', v_an.classe, 'orgao', v_an.orgao, 'fase', v_an.fase));
  END IF;

  SELECT id INTO v_id FROM public.conecta_propostas
   WHERE status = 'aceita' AND ((de = v_uid AND para = p_para) OR (de = p_para AND para = v_uid))
   ORDER BY criado_em LIMIT 1;
  IF v_id IS NULL THEN
    IF p_anuncio IS NULL AND NOT EXISTS (SELECT 1 FROM public.conecta_perfis WHERE user_id = p_para AND status = 'aprovado' AND aceitando) THEN
      RAISE EXCEPTION 'Este colega não está aceitando novas conversas agora.';
    END IF;
    IF NOT public.conecta_aprovado(p_para) THEN RAISE EXCEPTION 'Este colega ainda não foi validado.'; END IF;
    INSERT INTO public.conecta_propostas (de, para, status, respondida_em)
    VALUES (v_uid, p_para, 'aceita', now())
    RETURNING id INTO v_id;
  END IF;

  INSERT INTO public.conecta_mensagens (proposta_id, autor, texto, cartao, anuncio_id) VALUES (v_id, v_uid, v_txt, v_cartao, p_anuncio);
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.conecta_conversar(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conecta_conversar(uuid, text, uuid) TO authenticated;

-- "Mostrar processo" dentro de uma conversa
CREATE OR REPLACE FUNCTION public.conecta_mostrar_processo(p_conversa uuid, p_tipo text, p_area text, p_uf text, p_cidade text,
                                                           p_prazo date, p_descricao text, p_processo uuid, p_mostrar boolean, p_fase text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id bigint;
  c    jsonb;
BEGIN
  IF NOT public.conecta_pode_conversar(p_conversa) THEN RAISE EXCEPTION 'Não foi possível enviar nesta conversa.'; END IF;
  c := public.conecta_cartao(p_tipo, p_area, p_uf, p_cidade, p_prazo, p_descricao, p_processo, p_mostrar, p_fase);
  INSERT INTO public.conecta_mensagens (proposta_id, autor, texto, cartao)
  VALUES (p_conversa, auth.uid(), 'Processo', c || '{"de":"processo"}')
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.conecta_mostrar_processo(uuid, text, text, text, text, date, text, uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.conecta_mostrar_processo(uuid, text, text, text, text, date, text, uuid, boolean, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
