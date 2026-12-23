-- ============================================================
-- TESTE da Conecta Jurídico (perfil automático, validação, proposta, conversa, bloqueio) — NÃO GRAVA NADA.
-- Rode no SQL Editor depois de migration_conecta_perfil_automatico.sql.
--
-- Cria contas de mentira DENTRO de um bloco que sempre termina em erro, então
-- o banco desfaz tudo: nenhuma conta, perfil ou mensagem fica gravada.
-- Resultado esperado: um erro com o texto "TUDO CERTO (nada foi gravado)".
-- Qualquer outro erro diz qual regra falhou.
-- ============================================================

DO $$
DECLARE
  a uuid := gen_random_uuid();  -- propõe
  b uuid := gen_random_uuid();  -- recebe
  c uuid := gen_random_uuid();  -- intruso
  t uuid[] := ARRAY(SELECT gen_random_uuid() FROM generate_series(1, 11));
  todos uuid[];
  u uuid;
  v_id uuid;
  v_id2 uuid;
  d uuid := gen_random_uuid();  -- conta nova com cadastro completo (perfil automático)
  e uuid := gen_random_uuid();  -- conta sem OAB
  f uuid := gen_random_uuid();  -- conta nova sem telefone
  n int;
  k int := 0;
  st text;
  falhou boolean;
BEGIN
  todos := ARRAY[a, b, c] || t;

  -- contas antigas com OAB e telefone, já validadas pela equipe. OAB "ZZ" (não existe) e uma por conta:
  -- o banco recusa OAB repetida (migration_oab_unica.sql)
  FOREACH u IN ARRAY todos LOOP
    k := k + 1;
    INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at, email_confirmed_at)
    VALUES (u, 'authenticated', 'authenticated', 'teste-conecta-' || u || '@exemplo.invalid',
            jsonb_build_object('oab', 'ZZ ' || (900000 + k), 'telefone', '61999990000', 'full_name', 'Teste Conecta'),
            '{}', now() - interval '1 year', now(), now());
    INSERT INTO public.conecta_perfis (user_id, status, cidade, uf, areas, tipos, frase, aceitando, aparecer_busca, aprovado_em)
    VALUES (u, 'aprovado', 'Brasília', 'DF', '{Cível}', '{assumo}', 'Frase de teste da Conecta', true, true, now())
    ON CONFLICT (user_id) DO UPDATE SET status = 'aprovado', cidade = 'Brasília', uf = 'DF', areas = '{Cível}', tipos = '{assumo}',
      frase = 'Frase de teste da Conecta', aceitando = true, aparecer_busca = true, aprovado_em = now();
  END LOOP;

  -- 1. A propõe para B
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
  v_id := public.conecta_propor(b, 'Cível', 'Brasília', 'assumo', NULL, 'Causa de cobrança, preciso de alguém para assumir.');

  -- 2. antes do aceite, ninguém escreve
  falhou := false;
  BEGIN INSERT INTO public.conecta_mensagens (proposta_id, autor, texto) VALUES (v_id, a, 'oi');
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 2: escreveu antes do aceite'; END IF;

  -- 3. A não muda a proposta direto (só pelas funções)
  falhou := false;
  BEGIN UPDATE public.conecta_propostas SET status = 'aceita' WHERE id = v_id;
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 3: quem propôs mudou o status sozinho'; END IF;

  -- 4. A não aceita a própria proposta
  falhou := false;
  BEGIN PERFORM public.conecta_responder(v_id, true);
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 4: quem propôs aceitou a própria proposta'; END IF;

  -- 5. B aceita; os dois escrevem
  PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  IF public.conecta_responder(v_id, true) <> 'aceita' THEN RAISE EXCEPTION 'FALHOU 5: aceite'; END IF;
  INSERT INTO public.conecta_mensagens (proposta_id, autor, texto) VALUES (v_id, b, 'Olá, consigo sim. <script>alert(1)</script>');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  INSERT INTO public.conecta_mensagens (proposta_id, autor, texto) VALUES (v_id, a, 'Ótimo, te mando os detalhes.');

  -- 6. A não escreve em nome de B
  falhou := false;
  BEGIN INSERT INTO public.conecta_mensagens (proposta_id, autor, texto) VALUES (v_id, b, 'falsificada');
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 6: escreveu em nome do outro'; END IF;

  -- 7. C não vê a proposta nem as mensagens, e não escreve na conversa
  PERFORM set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.conecta_propostas WHERE id = v_id;
  IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 7a: intruso viu a proposta'; END IF;
  SELECT count(*) INTO n FROM public.conecta_mensagens WHERE proposta_id = v_id;
  IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 7b: intruso leu a conversa'; END IF;
  falhou := false;
  BEGIN INSERT INTO public.conecta_mensagens (proposta_id, autor, texto) VALUES (v_id, c, 'intruso');
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 7c: intruso escreveu na conversa'; END IF;

  -- 8. B vê as 2 mensagens, e o texto fica como texto (a tela escapa)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.conecta_mensagens WHERE proposta_id = v_id;
  IF n <> 2 THEN RAISE EXCEPTION 'FALHOU 8: B devia ver 2 mensagens e viu %', n; END IF;

  -- 9. B bloqueia A: ninguém mais escreve nessa conversa
  INSERT INTO public.conecta_bloqueios (quem, bloqueado) VALUES (b, a);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  falhou := false;
  BEGIN INSERT INTO public.conecta_mensagens (proposta_id, autor, texto) VALUES (v_id, a, 'depois do bloqueio');
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 9: escreveu depois de bloqueado'; END IF;
  SELECT count(*) INTO n FROM public.conecta_bloqueios;
  IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 9b: o bloqueado viu quem o bloqueou'; END IF;

  -- 10. recusa: nova proposta à mesma pessoa só depois de 30 dias
  v_id2 := public.conecta_propor(t[1], 'Cível', NULL, 'parecer', NULL, 'Preciso de um parecer sobre um contrato de locação.');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', t[1], 'role', 'authenticated')::text, true);
  PERFORM public.conecta_responder(v_id2, false, 'sem_agenda');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  falhou := false;
  BEGIN PERFORM public.conecta_propor(t[1], 'Cível', NULL, 'parecer', NULL, 'Tentando de novo logo depois da recusa.');
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 10: propôs de novo logo depois da recusa'; END IF;

  -- 11. limite de 10 propostas por dia (A já mandou 2)
  FOR i IN 2..9 LOOP
    PERFORM public.conecta_propor(t[i], 'Cível', NULL, 'audiencia', NULL, 'Audiência de instrução, preciso de correspondente.');
  END LOOP;
  falhou := false;
  BEGIN PERFORM public.conecta_propor(t[10], 'Cível', NULL, 'audiencia', NULL, 'Esta é a 11ª proposta do dia e deve parar.');
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 11: passou do limite de 10 por dia'; END IF;

  -- 12. ninguém se autoaprova nem tira a suspensão sozinho
  PERFORM set_config('role', 'none', true);
  UPDATE public.conecta_perfis SET status = 'suspenso' WHERE user_id = c;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
  falhou := false;
  BEGIN UPDATE public.conecta_perfis SET status = 'aprovado' WHERE user_id = c;
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 12a: suspenso se reaprovou'; END IF;
  falhou := false;
  BEGIN PERFORM public.conecta_propor(t[11], 'Cível', NULL, 'assumo', NULL, 'Suspenso tentando mandar proposta.');
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 12b: suspenso mandou proposta'; END IF;

  -- 13. conta nova com cadastro completo ganha o perfil sozinha: na vitrine, esperando a equipe, sem foto
  PERFORM set_config('role', 'none', true);
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at, email_confirmed_at)
  VALUES (d, 'authenticated', 'authenticated', 'teste-conecta-' || d || '@exemplo.invalid',
          '{"oab":"ZZ 900100","telefone":"61999990000","full_name":"Conta Nova"}', '{}', now(), now(), now());
  SELECT count(*) INTO n FROM public.conecta_perfis
   WHERE user_id = d AND status = 'em_analise' AND na_vitrine AND nome = 'Conta Nova' AND oab = 'ZZ 900100' AND foto_url IS NULL;
  IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 13: perfil automático não foi criado como devia'; END IF;

  -- 14. conta sem OAB não ganha perfil
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at, email_confirmed_at)
  VALUES (e, 'authenticated', 'authenticated', 'teste-conecta-' || e || '@exemplo.invalid',
          '{"full_name":"Sem OAB"}', '{}', now(), now(), now());
  SELECT count(*) INTO n FROM public.conecta_perfis WHERE user_id = e;
  IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 14: conta sem OAB ganhou perfil'; END IF;

  -- 15. conta nova sem telefone: aparece (Em validação), mas não entra na fila da equipe
  INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at, email_confirmed_at)
  VALUES (f, 'authenticated', 'authenticated', 'teste-conecta-' || f || '@exemplo.invalid',
          '{"oab":"ZZ 900101","full_name":"Sem Telefone"}', '{}', now(), now(), now());
  SELECT status INTO st FROM public.conecta_perfis WHERE user_id = f;
  IF st IS DISTINCT FROM 'rascunho' THEN RAISE EXCEPTION 'FALHOU 15: sem telefone devia ficar rascunho e ficou %', st; END IF;

  -- 16. antes do lançamento só admin vê os perfis; depois, todo advogado vê quem está na vitrine, menos o suspenso
  UPDATE public.conecta_config SET lancado_em = NULL;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
  SELECT count(*) INTO n FROM public.conecta_perfis WHERE user_id = d;
  IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 16a: viu perfil antes do lançamento'; END IF;
  PERFORM set_config('role', 'none', true);
  UPDATE public.conecta_config SET lancado_em = now();
  PERFORM set_config('role', 'authenticated', true);
  SELECT count(*) INTO n FROM public.conecta_perfis WHERE user_id IN (d, f);
  IF n <> 2 THEN RAISE EXCEPTION 'FALHOU 16b: depois do lançamento devia ver 2 perfis "Em validação" e viu %', n; END IF;
  SELECT count(*) INTO n FROM public.conecta_perfis WHERE user_id = c;
  IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 16c: viu perfil suspenso'; END IF;

  -- 17. quem não foi validado não propõe, e não se põe na vitrine nem se valida
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  falhou := false;
  BEGIN PERFORM public.conecta_propor(b, 'Cível', NULL, 'assumo', NULL, 'Ainda não validado tentando propor.');
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 17a: não validado mandou proposta'; END IF;
  falhou := false;
  BEGIN UPDATE public.conecta_perfis SET na_vitrine = false WHERE user_id = d;
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 17b: advogado mexeu em na_vitrine'; END IF;
  IF public.conecta_publicar_perfil() <> 'em_analise' THEN RAISE EXCEPTION 'FALHOU 17c: salvar se validou sozinho'; END IF;

  -- 18. pedido de ajuste: ao salvar, volta para a equipe
  PERFORM set_config('role', 'none', true);
  UPDATE public.conecta_perfis SET status = 'ajuste', motivo_ajuste = 'teste' WHERE user_id = d;
  PERFORM set_config('role', 'authenticated', true);
  IF public.conecta_publicar_perfil() <> 'em_analise' THEN RAISE EXCEPTION 'FALHOU 18: ajuste salvo não voltou para a equipe'; END IF;

  -- 19. validado que troca de OAB volta para a equipe conferir
  PERFORM set_config('role', 'none', true);
  UPDATE public.conecta_perfis SET status = 'aprovado' WHERE user_id = d;
  UPDATE auth.users SET raw_user_meta_data = raw_user_meta_data || '{"oab":"900100/ZZ"}' WHERE id = d;   -- mesma OAB, outro jeito de escrever
  SELECT status INTO st FROM public.conecta_perfis WHERE user_id = d;
  IF st IS DISTINCT FROM 'aprovado' THEN RAISE EXCEPTION 'FALHOU 19a: mesma OAB escrita diferente tirou a validação'; END IF;
  UPDATE auth.users SET raw_user_meta_data = raw_user_meta_data || '{"oab":"ZZ 900102"}' WHERE id = d;
  SELECT status INTO st FROM public.conecta_perfis WHERE user_id = d;
  IF st IS DISTINCT FROM 'em_analise' THEN RAISE EXCEPTION 'FALHOU 19b: trocou a OAB e continuou validado (%)', st; END IF;

  RAISE EXCEPTION 'TUDO CERTO (nada foi gravado): 19 regras conferidas';
END $$;
