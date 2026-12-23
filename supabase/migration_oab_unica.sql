-- ============================================================
-- Migração: uma OAB por conta, conferido no banco (dez/2026)
-- Execute no SQL Editor do Supabase (projeto ctsjhsdblallguftycqs)
--
-- Por quê: a checagem de OAB duplicada (/api/verificar-oab) só rodava na tela.
-- Pelo console do navegador dava para gravar a OAB de outro advogado no próprio
-- perfil e passar a receber as intimações e sugestões do DJEN dessa OAB (e,
-- no Conecta, aparecer com ela). A tela de Configurações nem fazia a checagem.
--
-- NÃO altera nem apaga nenhum dado. Contas que JÁ dividem uma OAB continuam
-- como estão; a trava vale só para OAB que entra (cadastro ou troca no perfil).
-- Conta sem e-mail confirmado não segura a OAB (mesma regra de antes).
-- Tudo numa transação, com autoteste antes da trigger: se a regra daqui não
-- bater com a do sistema (lerOab em lib/sync-comum.js = _oabsValidas em
-- js/auth-guard.js — mudou lá, mude aqui), nada é aplicado.
-- ============================================================

BEGIN;

-- "GO 050723, 1234-DF" → {GO50723, DF1234}. Mesma regra do lerOab: sem pontos,
-- hífen vira espaço, UF antes ou depois do número, zeros à esquerda fora.
CREATE OR REPLACE FUNCTION public.oabs_normalizadas(p_raw text)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT coalesce(array_agg(DISTINCT
           CASE WHEN m1 IS NOT NULL THEN m1[1] || regexp_replace(m1[2], '^0+', '')
                ELSE m2[2] || regexp_replace(m2[1], '^0+', '') END), '{}')
  FROM (
    SELECT regexp_match(s, '^(?:OAB[/ ]*)?([A-Z]{2})[/ ]*(\d{3,7}[A-Z]?)$') AS m1,
           regexp_match(s, '^(?:OAB[/ ]*)?(\d{3,7}[A-Z]?)[/ ]*([A-Z]{2})$') AS m2
    FROM (
      SELECT btrim(regexp_replace(replace(replace(upper(item), '.', ''), '-', ' '), '\s+', ' ', 'g')) AS s
      FROM unnest(string_to_array(coalesce(p_raw, ''), ',')) AS item
    ) itens
  ) lidos
  WHERE m1 IS NOT NULL OR m2 IS NOT NULL;
$$;

-- Alguma conta confirmada (fora p_ignorar) já usa alguma dessas OABs?
-- Usada por /api/verificar-oab (service role) — antes ela listava todos os
-- usuários do Auth, 1000 por vez, a cada chamada.
CREATE OR REPLACE FUNCTION public.oab_em_uso(p_oab text, p_ignorar uuid DEFAULT NULL)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT cardinality(public.oabs_normalizadas(p_oab)) > 0 AND EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.email_confirmed_at IS NOT NULL
      AND u.id IS DISTINCT FROM p_ignorar
      AND public.oabs_normalizadas(u.raw_user_meta_data->>'oab') && public.oabs_normalizadas(p_oab)
  );
$$;

REVOKE ALL ON FUNCTION public.oab_em_uso(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.oab_em_uso(text, uuid) TO service_role;

-- Trigger: só olha as OABs que ENTRARAM nesta gravação. Login, confirmação de
-- e-mail e as marcas que o sistema grava no perfil não mudam a OAB e passam direto.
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

  IF EXISTS (
    SELECT 1 FROM auth.users u
    WHERE u.id <> NEW.id
      AND u.email_confirmed_at IS NOT NULL
      AND public.oabs_normalizadas(u.raw_user_meta_data->>'oab') && v_novas
  ) THEN
    RAISE EXCEPTION 'Essa OAB já tem uma conta no Meu Processo.' USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.barrar_oab_duplicada() FROM PUBLIC, anon, authenticated;

-- Autoteste: mesmos casos de lerOab. Falhou = erro = nada aplicado.
DO $$
DECLARE
  c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('GO 50723',              '{GO50723}'),
    ('go 050723',             '{GO50723}'),
    ('GO50723',               '{GO50723}'),
    ('50723 GO',              '{GO50723}'),
    ('50723/GO',              '{GO50723}'),
    ('OAB/GO 50.723',         '{GO50723}'),
    ('OAB GO-50723',          '{GO50723}'),
    ('DF 12345A',             '{DF12345A}'),
    ('GO 50723, DF 70946',    '{DF70946,GO50723}'),
    ('GO 50723, GO 050723',   '{GO50723}'),
    ('50723',                 '{}'),
    ('',                      '{}'),
    (NULL,                    '{}'),
    ('qualquer coisa',        '{}')
  ) AS t(entrada, esperado)
  LOOP
    IF (SELECT array_agg(x ORDER BY x) FROM unnest(public.oabs_normalizadas(c.entrada)) x) IS DISTINCT FROM
       (SELECT array_agg(x ORDER BY x) FROM unnest(c.esperado::text[]) x) THEN
      RAISE EXCEPTION 'Autoteste da OAB falhou para "%": veio %, esperado %',
        c.entrada, public.oabs_normalizadas(c.entrada), c.esperado;
    END IF;
  END LOOP;
END;
$$;

DROP TRIGGER IF EXISTS barrar_oab_duplicada_trg ON auth.users;
CREATE TRIGGER barrar_oab_duplicada_trg
  BEFORE INSERT OR UPDATE OF raw_user_meta_data ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.barrar_oab_duplicada();

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ── CONFERÊNCIA (opcional) ──────────────────────────────────
-- SELECT public.oabs_normalizadas('OAB/GO 050.723, 1234-DF');   -- {DF1234,GO50723}
-- SELECT trigger_name FROM information_schema.triggers WHERE trigger_name = 'barrar_oab_duplicada_trg';

-- ── COMO DESFAZER ───────────────────────────────────────────
-- DROP TRIGGER IF EXISTS barrar_oab_duplicada_trg ON auth.users;
-- (as funções podem ficar: sem a trigger, nada as chama além da /api/verificar-oab,
--  que volta sozinha à lista do Auth se a função oab_em_uso não existir)
