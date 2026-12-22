-- ============================================================
-- Migração: Conecta Jurídico — conserta as permissões das tabelas
-- Execute no SQL Editor do Supabase (projeto ctsjhsdblallguftycqs),
-- DEPOIS de migration_conecta_juridico.sql e migration_conecta_conversas.sql.
--
-- Por quê: este projeto do Supabase ainda dá, sozinho, permissão TOTAL a todo
-- usuário logado em toda tabela nova (privilégio padrão do schema public). Isso
-- passava por cima das permissões por coluna das duas migrations da Conecta:
-- pela API, o advogado conseguia mudar o próprio status para "aprovado", o nome,
-- a OAB e os selos, e mudar uma proposta sem passar pelas regras. Achado em
-- 22/12/2026 pelo teste_conecta_conversas.sql (regra 3), antes do lançamento;
-- conferido no banco: nenhum perfil tinha sido alterado assim.
--
-- O que faz: tira tudo de anon e authenticated nas 6 tabelas da Conecta e devolve
-- só o que a tela usa. Não apaga nem altera nenhum dado. service_role não muda.
-- ============================================================

BEGIN;

REVOKE ALL ON public.conecta_config, public.conecta_perfis, public.conecta_propostas,
              public.conecta_mensagens, public.conecta_bloqueios, public.conecta_denuncias
  FROM anon, authenticated;

GRANT SELECT ON public.conecta_config TO authenticated;

GRANT SELECT ON public.conecta_perfis TO authenticated;
GRANT INSERT (user_id, foto_url, cidade, uf, atende, correspondente, areas, especialidades, tipos,
              instancias, formacao, inscrito_desde, frase, sobre, linkedin, instagram, aceitando, aparecer_busca)
  ON public.conecta_perfis TO authenticated;
GRANT UPDATE (foto_url, cidade, uf, atende, correspondente, areas, especialidades, tipos,
              instancias, formacao, inscrito_desde, frase, sobre, linkedin, instagram, aceitando, aparecer_busca)
  ON public.conecta_perfis TO authenticated;

GRANT SELECT ON public.conecta_propostas TO authenticated;
GRANT SELECT ON public.conecta_mensagens TO authenticated;
GRANT INSERT (proposta_id, autor, texto) ON public.conecta_mensagens TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.conecta_bloqueios TO authenticated;
GRANT INSERT (quem, denunciado, proposta_id, motivo, texto) ON public.conecta_denuncias TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- Conferência: o que o usuário logado pode fazer em cada tabela, depois do conserto.
-- Esperado: config, perfis, propostas e mensagens só SELECT; bloqueios DELETE, INSERT, SELECT;
-- denúncias nenhuma linha (só INSERT por coluna). Nada para anon.
SELECT grantee, table_name, string_agg(privilege_type, ', ' ORDER BY privilege_type) AS pode
FROM information_schema.role_table_grants
WHERE table_schema = 'public' AND table_name LIKE 'conecta%' AND grantee IN ('anon', 'authenticated')
GROUP BY grantee, table_name
ORDER BY grantee, table_name;
