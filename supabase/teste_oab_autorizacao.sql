-- ============================================================
-- TESTE da autorização de OAB (migration_oab_autorizacao.sql) — NÃO GRAVA NADA.
-- Rode no SQL Editor depois da migration.
--
-- Cria contas de mentira DENTRO de um bloco que sempre termina em erro, então
-- o banco desfaz tudo: nenhuma conta, pedido ou perfil fica gravado.
-- Resultado esperado: um erro com o texto "TUDO CERTO (nada foi gravado)".
-- Qualquer outro erro diz qual regra falhou.
-- ============================================================

DO $$
DECLARE
  a uuid := gen_random_uuid();  -- dono da OAB ZZ 910001
  b uuid := gen_random_uuid();  -- pede para usar
  c uuid := gen_random_uuid();  -- intruso, sem autorização
  falhou boolean;
  n int;
  v text;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at, email_confirmed_at)
  VALUES (a, 'authenticated', 'authenticated', 'teste-oab-a-' || a || '@exemplo.invalid',
          '{"oab":"ZZ 910001","telefone":"61999990000","full_name":"Dono Teste"}', '{}', now() - interval '2 days', now(), now()),
         (b, 'authenticated', 'authenticated', 'teste-oab-b-' || b || '@exemplo.invalid',
          '{"telefone":"61999990001","full_name":"Autorizado Teste"}', '{}', now() - interval '1 day', now(), now()),
         (c, 'authenticated', 'authenticated', 'teste-oab-c-' || c || '@exemplo.invalid',
          '{"telefone":"61999990002","full_name":"Intruso Teste"}', '{}', now(), now(), now());

  -- 1. Sem autorização: B não consegue pôr a OAB do A
  falhou := false;
  BEGIN UPDATE auth.users SET raw_user_meta_data = raw_user_meta_data || '{"oab":"ZZ 910001"}' WHERE id = b;
  EXCEPTION WHEN unique_violation THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 1: OAB de outra conta entrou sem autorização'; END IF;
  IF public.oab_dono('ZZ910001') IS DISTINCT FROM a THEN RAISE EXCEPTION 'FALHOU 1b: dono da OAB errado'; END IF;

  -- 2. Pedido pendente ainda não libera
  INSERT INTO public.oab_autorizacoes (oab, dono_id, autorizado_id) VALUES ('ZZ910001', a, b);
  falhou := false;
  BEGIN UPDATE auth.users SET raw_user_meta_data = raw_user_meta_data || '{"oab":"ZZ 910001"}' WHERE id = b;
  EXCEPTION WHEN unique_violation THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 2: pedido pendente liberou a OAB'; END IF;

  -- 3. Aprovado: B põe a OAB (e uma própria); o dono continua sendo o A
  UPDATE public.oab_autorizacoes SET status = 'aprovada', respondido_em = now() WHERE autorizado_id = b;
  UPDATE auth.users SET raw_user_meta_data = raw_user_meta_data || '{"oab":"ZZ 910001"}' WHERE id = b;
  IF public.oab_dono('ZZ910001') IS DISTINCT FROM a THEN RAISE EXCEPTION 'FALHOU 3: a conta autorizada virou dona'; END IF;

  -- 4. Conecta: o perfil do B não usa a OAB do A; o do A continua com ela
  SELECT oab INTO v FROM public.conecta_perfis WHERE user_id = b;
  IF v IS NOT NULL THEN RAISE EXCEPTION 'FALHOU 4: perfil da Conecta do autorizado com a OAB do dono (%)', v; END IF;
  SELECT count(*) INTO n FROM public.conecta_perfis WHERE user_id = b AND na_vitrine;
  IF n > 0 THEN RAISE EXCEPTION 'FALHOU 4b: autorizado na vitrine da Conecta só com a OAB do dono'; END IF;
  SELECT oab INTO v FROM public.conecta_perfis WHERE user_id = a;
  IF v IS DISTINCT FROM 'ZZ 910001' THEN RAISE EXCEPTION 'FALHOU 4c: perfil do dono perdeu a OAB (%)', v; END IF;
  UPDATE auth.users SET raw_user_meta_data = raw_user_meta_data || '{"oab":"ZZ 910001, ZZ 910002"}' WHERE id = b;
  SELECT oab INTO v FROM public.conecta_perfis WHERE user_id = b;
  IF v IS DISTINCT FROM 'ZZ 910002' THEN RAISE EXCEPTION 'FALHOU 4d: perfil do autorizado devia ter só a OAB própria (%)', v; END IF;

  -- 5. O intruso continua barrado
  falhou := false;
  BEGIN UPDATE auth.users SET raw_user_meta_data = raw_user_meta_data || '{"oab":"910001/ZZ"}' WHERE id = c;
  EXCEPTION WHEN unique_violation THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 5: intruso pôs a OAB autorizada a outra conta'; END IF;

  -- 6. O dono tira a própria OAB e põe de volta (o autorizado não o trava)
  UPDATE auth.users SET raw_user_meta_data = raw_user_meta_data || '{"oab":""}' WHERE id = a;
  UPDATE auth.users SET raw_user_meta_data = raw_user_meta_data || '{"oab":"ZZ 910001"}' WHERE id = a;

  -- 7. Leitura: cada um vê só os pedidos em que está
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.oab_autorizacoes;
  IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 7: autorizado não vê o próprio pedido'; END IF;
  falhou := false;
  BEGIN UPDATE public.oab_autorizacoes SET status = 'aprovada';
  EXCEPTION WHEN insufficient_privilege THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 7b: pelo navegador deu para mudar o pedido'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.oab_autorizacoes;
  IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 7c: intruso vê pedido dos outros'; END IF;
  PERFORM set_config('role', 'none', true);

  -- 8. Retirada: tirou do perfil, não volta mais
  UPDATE public.oab_autorizacoes SET status = 'retirada', respondido_em = now() WHERE autorizado_id = b;
  UPDATE auth.users SET raw_user_meta_data = raw_user_meta_data || '{"oab":"ZZ 910002"}' WHERE id = b;
  falhou := false;
  BEGIN UPDATE auth.users SET raw_user_meta_data = raw_user_meta_data || '{"oab":"ZZ 910002, ZZ 910001"}' WHERE id = b;
  EXCEPTION WHEN unique_violation THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 8: OAB voltou depois de retirada a autorização'; END IF;

  RAISE EXCEPTION 'TUDO CERTO (nada foi gravado)';
END;
$$;
