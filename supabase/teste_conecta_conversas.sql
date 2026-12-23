-- ============================================================
-- TESTE da Conecta Jurídico (perfil automático, validação, conversa, bloqueio, mural, página pública) — NÃO GRAVA NADA.
-- Rode no SQL Editor depois de migration_conecta_pagina.sql.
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
  d uuid := gen_random_uuid();  -- conta nova com cadastro completo (perfil automático)
  e uuid := gen_random_uuid();  -- conta sem OAB
  f uuid := gen_random_uuid();  -- conta nova sem telefone
  n int;
  k int := 0;
  st text;
  falhou boolean;
  an1 uuid;
  conv uuid;
  proc11 uuid := gen_random_uuid();   -- processo de t[11], público
  proc11s uuid := gen_random_uuid();  -- processo de t[11], em segredo de justiça
  procA uuid := gen_random_uuid();    -- processo de A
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

  -- 1. A abre conversa com B já com a 1ª mensagem
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
  v_id := public.conecta_conversar(b, 'Olá, preciso de alguém para assumir uma causa de cobrança.');
  SELECT count(*) INTO n FROM public.conecta_mensagens WHERE proposta_id = v_id;
  IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 1: a 1ª mensagem devia estar na conversa (%)', n; END IF;

  -- 2. pedir de novo (de qualquer lado) volta a mesma conversa: uma por dupla
  IF public.conecta_conversar(b, 'Mandei os detalhes por aqui mesmo.') <> v_id THEN RAISE EXCEPTION 'FALHOU 2a: abriu 2ª conversa com o mesmo colega'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  IF public.conecta_conversar(a, 'Oi, vi sua mensagem.') <> v_id THEN RAISE EXCEPTION 'FALHOU 2b: o outro lado abriu conversa duplicada'; END IF;

  -- 3. B responde direto, sem aceite
  INSERT INTO public.conecta_mensagens (proposta_id, autor, texto) VALUES (v_id, b, 'Consigo sim. <script>alert(1)</script>');

  -- 4. ninguém muda a conversa direto, e a proposta antiga saiu
  falhou := false;
  BEGIN UPDATE public.conecta_propostas SET status = 'recusada' WHERE id = v_id;
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 4a: mudou a conversa direto'; END IF;
  falhou := false;
  BEGIN PERFORM public.conecta_propor(t[1], 'Cível', NULL, 'parecer', NULL, 'Proposta antiga não deve mais funcionar.');
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 4b: a proposta antiga ainda funciona'; END IF;

  -- 5. A não escreve em nome de B
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  falhou := false;
  BEGIN INSERT INTO public.conecta_mensagens (proposta_id, autor, texto) VALUES (v_id, b, 'falsificada');
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 5: escreveu em nome do outro'; END IF;

  -- 6. C não vê a conversa nem as mensagens, e não escreve nela
  PERFORM set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.conecta_propostas WHERE id = v_id;
  IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 6a: intruso viu a conversa'; END IF;
  SELECT count(*) INTO n FROM public.conecta_mensagens WHERE proposta_id = v_id;
  IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 6b: intruso leu a conversa'; END IF;
  falhou := false;
  BEGIN INSERT INTO public.conecta_mensagens (proposta_id, autor, texto) VALUES (v_id, c, 'intruso');
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 6c: intruso escreveu na conversa'; END IF;

  -- 7. B vê as 4 mensagens (o texto fica como texto; a tela escapa)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.conecta_mensagens WHERE proposta_id = v_id;
  IF n <> 4 THEN RAISE EXCEPTION 'FALHOU 7: B devia ver 4 mensagens e viu %', n; END IF;

  -- 8. B bloqueia A: ninguém mais escreve, nem reabre a conversa
  INSERT INTO public.conecta_bloqueios (quem, bloqueado) VALUES (b, a);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  falhou := false;
  BEGIN INSERT INTO public.conecta_mensagens (proposta_id, autor, texto) VALUES (v_id, a, 'depois do bloqueio');
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 8a: escreveu depois de bloqueado'; END IF;
  falhou := false;
  BEGIN PERFORM public.conecta_conversar(b, 'tentando pelo outro caminho');
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 8b: reabriu a conversa depois de bloqueado'; END IF;
  SELECT count(*) INTO n FROM public.conecta_bloqueios;
  IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 8c: o bloqueado viu quem o bloqueou'; END IF;

  -- 9. quem desligou "Aceitando parcerias" não recebe conversa nova
  PERFORM set_config('role', 'none', true);
  UPDATE public.conecta_perfis SET aceitando = false WHERE user_id = t[1];
  PERFORM set_config('role', 'authenticated', true);
  falhou := false;
  BEGIN PERFORM public.conecta_conversar(t[1], 'Olá, você pega um parecer?');
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 9: abriu conversa com quem não está aceitando'; END IF;

  -- 10. sem limite por dia: A abre conversa com 9 colegas seguidos
  FOR i IN 2..10 LOOP
    PERFORM public.conecta_conversar(t[i], 'Olá, preciso de correspondente para uma audiência.');
  END LOOP;
  SELECT count(*) INTO n FROM public.conecta_propostas WHERE de = a;
  IF n <> 10 THEN RAISE EXCEPTION 'FALHOU 10: devia ter 10 conversas e tem %', n; END IF;

  -- 11. ninguém se valida nem tira a suspensão sozinho
  PERFORM set_config('role', 'none', true);
  UPDATE public.conecta_perfis SET status = 'suspenso' WHERE user_id = c;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
  falhou := false;
  BEGIN UPDATE public.conecta_perfis SET status = 'aprovado' WHERE user_id = c;
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 11a: suspenso se reaprovou'; END IF;

  -- 12. suspenso não abre conversa
  falhou := false;
  BEGIN PERFORM public.conecta_conversar(t[11], 'Suspenso tentando conversar.');
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 12: suspenso abriu conversa'; END IF;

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

  -- 17. quem não foi validado não conversa, e não se põe na vitrine nem se valida
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  falhou := false;
  BEGIN PERFORM public.conecta_conversar(b, 'Ainda não validado tentando conversar.');
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 17a: não validado abriu conversa'; END IF;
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

  -- ── MURAL DE PARCERIAS ── (t[11] anuncia, t[10] se interessa; lançamento já preenchido na regra 16)
  PERFORM set_config('role', 'none', true);
  INSERT INTO public.processos (id, user_id, nome, numero, classe, tribunal, orgao_julgador, area, nivel_sigilo) VALUES
    (proc11,  t[11], 'Teste', '0000001-00.2026.8.07.0001', 'Procedimento Comum Cível', 'TJDFT', '1ª Vara Cível', 'Cível', 0),
    (proc11s, t[11], 'Teste', '0000002-00.2026.8.07.0001', 'Divórcio', 'TJDFT', 'Vara de Família', 'Família', 1),
    (procA,   a,     'Teste', '0000003-00.2026.8.07.0001', 'Procedimento Comum Cível', 'TJDFT', '2ª Vara Cível', 'Cível', 0);

  -- 20. validado anuncia em sigilo; quem está em validação não anuncia
  PERFORM set_config('request.jwt.claims', json_build_object('sub', t[11], 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
  an1 := public.conecta_anunciar('parecer', 'Cível', 'DF', 'Brasília', NULL, 'Preciso de parecer sobre contrato de locação comercial.', NULL, false, NULL);
  SELECT count(*) INTO n FROM public.conecta_anuncios WHERE id = an1 AND numero IS NULL;
  IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 20a: anúncio em sigilo não ficou como devia'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  falhou := false;
  BEGIN PERFORM public.conecta_anunciar('parecer', 'Cível', 'DF', NULL, NULL, 'Quem está em validação tentando anunciar.', NULL, false, NULL);
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 20b: perfil em validação anunciou'; END IF;

  -- 21. mostrar o processo: o número vem do processo; segredo de justiça e processo de outro advogado não passam
  PERFORM set_config('request.jwt.claims', json_build_object('sub', t[11], 'role', 'authenticated')::text, true);
  v_id := public.conecta_anunciar('audiencia', 'Cível', 'DF', NULL, NULL, 'Audiência de instrução, preciso de correspondente.', proc11, true, 'Audiência marcada');
  SELECT numero INTO st FROM public.conecta_anuncios WHERE id = v_id;
  IF st IS DISTINCT FROM '0000001-00.2026.8.07.0001' THEN RAISE EXCEPTION 'FALHOU 21a: número do processo não entrou (%)', st; END IF;
  falhou := false;
  BEGIN PERFORM public.conecta_anunciar('divido', 'Família', 'DF', NULL, NULL, 'Processo em segredo de justiça mostrado.', proc11s, true, NULL);
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 21b: mostrou processo em segredo de justiça'; END IF;
  falhou := false;
  BEGIN PERFORM public.conecta_anunciar('divido', 'Cível', 'DF', NULL, NULL, 'Anunciando o processo de outro advogado.', procA, true, NULL);
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 21c: anunciou processo de outro advogado'; END IF;

  -- 22. até 5 anúncios abertos
  FOR i IN 3..5 LOOP
    PERFORM public.conecta_anunciar('assumo', 'Cível', 'DF', NULL, NULL, 'Anúncio de teste para o limite de cinco.', NULL, false, NULL);
  END LOOP;
  falhou := false;
  BEGIN PERFORM public.conecta_anunciar('assumo', 'Cível', 'DF', NULL, NULL, 'Sexto anúncio aberto deve parar.', NULL, false, NULL);
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 22: passou de 5 anúncios abertos'; END IF;

  -- 23. validado vê o anúncio; quem está em validação não vê
  PERFORM set_config('request.jwt.claims', json_build_object('sub', t[10], 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.conecta_anuncios WHERE id = an1;
  IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 23a: validado não viu o anúncio'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.conecta_anuncios WHERE id = an1;
  IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 23b: perfil em validação viu o anúncio'; END IF;

  -- 24. "Tenho interesse": abre a conversa com o cartão do anúncio; ninguém forja cartão na mão
  PERFORM set_config('request.jwt.claims', json_build_object('sub', t[10], 'role', 'authenticated')::text, true);
  conv := public.conecta_conversar(t[11], 'Tenho interesse, faço parecer de locação.', an1);
  SELECT count(*) INTO n FROM public.conecta_mensagens WHERE proposta_id = conv AND anuncio_id = an1 AND cartao->>'de' = 'anuncio';
  IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 24a: a conversa não levou o cartão do anúncio'; END IF;
  falhou := false;
  BEGIN INSERT INTO public.conecta_mensagens (proposta_id, autor, texto, cartao) VALUES (conv, t[10], 'forjado', '{"numero":"123"}');
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 24b: gravou cartão forjado direto'; END IF;

  -- 25. "Mostrar processo" no chat: só quem está na conversa
  PERFORM set_config('request.jwt.claims', json_build_object('sub', t[11], 'role', 'authenticated')::text, true);
  PERFORM public.conecta_mostrar_processo(conv, 'parecer', 'Cível', 'DF', NULL, NULL, 'Contrato de locação com cláusula de reajuste.', proc11, true, 'Contestação');
  SELECT count(*) INTO n FROM public.conecta_mensagens WHERE proposta_id = conv AND cartao->>'numero' = '0000001-00.2026.8.07.0001';
  IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 25a: cartão do processo não entrou na conversa'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  falhou := false;
  BEGIN PERFORM public.conecta_mostrar_processo(conv, 'parecer', 'Cível', 'DF', NULL, NULL, 'Intruso mandando processo na conversa.', NULL, false, NULL);
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 25b: intruso mandou processo na conversa'; END IF;

  -- 26. só o autor encerra; encerrado sai do mural
  PERFORM set_config('request.jwt.claims', json_build_object('sub', t[10], 'role', 'authenticated')::text, true);
  falhou := false;
  BEGIN PERFORM public.conecta_encerrar_anuncio(an1);
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 26a: encerrou anúncio de outro'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', t[11], 'role', 'authenticated')::text, true);
  PERFORM public.conecta_encerrar_anuncio(an1);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', t[10], 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM public.conecta_anuncios WHERE id = an1;
  IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 26b: anúncio encerrado continuou no mural'; END IF;

  -- ── PÁGINA PÚBLICA ──
  -- 27. o advogado escolhe o usuário e os contatos da página
  PERFORM set_config('request.jwt.claims', json_build_object('sub', t[10], 'role', 'authenticated')::text, true);
  UPDATE public.conecta_perfis SET usuario = 'teste.conecta.zz', contato_whatsapp = '61999990000',
    contato_email = 'pagina@exemplo.invalid', recebe_mensagens = true WHERE user_id = t[10];
  SELECT count(*) INTO n FROM public.conecta_perfis WHERE user_id = t[10] AND usuario = 'teste.conecta.zz' AND recebe_mensagens;
  IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 27: não gravou o usuário da página'; END IF;

  -- 28. usuário repetido, reservado ou fora do formato não passa; WhatsApp só com números
  PERFORM set_config('request.jwt.claims', json_build_object('sub', t[9], 'role', 'authenticated')::text, true);
  UPDATE public.conecta_perfis SET usuario = 'teste.conecta.zz2' WHERE user_id = t[9];
  SELECT count(*) INTO n FROM public.conecta_perfis WHERE user_id = t[9] AND usuario = 'teste.conecta.zz2';
  IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 28a: não gravou um usuário válido'; END IF;
  FOREACH st IN ARRAY ARRAY['teste.conecta.zz', 'admin', 'Maiuscula', 'ab', '.ponto', 'ponto.', 'dois..pontos', 'com espaco'] LOOP
    falhou := false;
    BEGIN UPDATE public.conecta_perfis SET usuario = st WHERE user_id = t[9];
    EXCEPTION WHEN OTHERS THEN falhou := true; END;
    IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 28b: aceitou o usuário "%"', st; END IF;
  END LOOP;
  falhou := false;
  BEGIN UPDATE public.conecta_perfis SET contato_whatsapp = '12ab' WHERE user_id = t[9];
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 28c: aceitou WhatsApp inválido'; END IF;

  -- 29. o controle do formulário da página é só do servidor
  falhou := false;
  BEGIN PERFORM 1 FROM public.conecta_contatos LIMIT 1;
  EXCEPTION WHEN OTHERS THEN falhou := true; END;
  IF NOT falhou THEN RAISE EXCEPTION 'FALHOU 29: advogado leu o controle do formulário'; END IF;

  RAISE EXCEPTION 'TUDO CERTO (nada foi gravado): 29 regras conferidas';
END $$;
