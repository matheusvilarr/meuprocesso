-- ============================================================
-- TESTE da Conecta Jurídico (proposta, conversa, bloqueio) — NÃO GRAVA NADA.
-- Rode no SQL Editor depois de migration_conecta_conversas.sql.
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
  n int;
  falhou boolean;
BEGIN
  todos := ARRAY[a, b, c] || t;

  -- contas antigas (pré-aprovadas), com OAB e telefone
  FOREACH u IN ARRAY todos LOOP
    INSERT INTO auth.users (id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at, email_confirmed_at)
    VALUES (u, 'authenticated', 'authenticated', 'teste-conecta-' || u || '@exemplo.invalid',
            '{"oab":"DF 12345","telefone":"61999990000","full_name":"Teste Conecta"}', '{}', now() - interval '1 year', now(), now());
    INSERT INTO public.conecta_perfis (user_id, nome, oab, status, cidade, uf, areas, tipos, frase, aceitando, aparecer_busca, aprovado_em)
    VALUES (u, 'Teste Conecta', 'DF 12345', 'aprovado', 'Brasília', 'DF', '{Cível}', '{assumo}', 'Frase de teste da Conecta', true, true, now());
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

  RAISE EXCEPTION 'TUDO CERTO (nada foi gravado): 12 regras conferidas';
END $$;
