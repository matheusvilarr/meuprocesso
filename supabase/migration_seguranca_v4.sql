-- ============================================================
-- Migração: Segurança v4 (dez/2026) — visitante sem login fora do banco
-- Execute no SQL Editor do Supabase (projeto ctsjhsdblallguftycqs)
--
-- Por quê: o papel "anon" (quem chama a API sem login) ainda tinha permissão total
-- (ler, inserir, alterar, apagar) nas tabelas antigas, e EXECUTE em funções que
-- rodam com poder total. Hoje só as policies (RLS) seguram — e estão certas: testado
-- em 27/12, sem login nenhuma tabela entrega dados. Mas uma policy nova escrita com
-- erro abriria os dados para qualquer pessoa na internet. Nenhuma tela usa o banco sem
-- login (login, cadastro, convite e página pública passam pelo servidor, com a chave
-- própria), então tirar a permissão não muda nada para ninguém.
--
-- O que muda:
--   1. anon perde toda permissão nas tabelas do schema public (as atuais e as futuras).
--   2. Funções do public que rodam com poder total deixam de ser chamáveis por anon
--      (quem está logado continua igual).
-- Quem está logado (authenticated) e o sistema (service_role) NÃO mudam.
-- NÃO altera nem apaga nenhum dado. Tudo numa transação.
-- ============================================================

BEGIN;

-- 1. Tabelas: tira tudo de anon, em todas as tabelas e views do schema public.
DO $$
DECLARE t record;
BEGIN
  FOR t IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v', 'm', 'p')
  LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM anon', t.relname);
  END LOOP;
END $$;

-- Tabela criada daqui pra frente (pelo SQL Editor) também nasce sem permissão para anon.
-- Se um dia uma tela sem login precisar ler uma tabela, dar GRANT SELECT ... TO anon nela.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;

-- 2. Funções com poder total (SECURITY DEFINER): anon e PUBLIC sem EXECUTE.
--    Mantém (ou devolve) o EXECUTE de quem está logado nas que já o tinham — o painel usa.
--    Funções de gatilho ficam de fora: não são chamáveis pela API e o gatilho dispara igual.
DO $$
DECLARE f record; logado boolean;
BEGIN
  FOR f IN
    SELECT p.oid, p.oid::regprocedure AS assinatura
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prosecdef AND p.prorettype <> 'trigger'::regtype
  LOOP
    logado := has_function_privilege('authenticated', f.oid, 'EXECUTE');
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f.assinatura);
    IF logado THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.assinatura);
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- ── CONFERÊNCIA (opcional) ──────────────────────────────────
-- Deve voltar vazio (nenhuma tabela com permissão para anon):
-- SELECT table_name, string_agg(privilege_type, ', ') FROM information_schema.role_table_grants
--  WHERE table_schema = 'public' AND grantee = 'anon' GROUP BY table_name;
-- Deve voltar vazio (nenhuma função com poder total chamável por anon):
-- SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--  WHERE n.nspname = 'public' AND p.prosecdef AND p.prorettype <> 'trigger'::regtype
--    AND has_function_privilege('anon', p.oid, 'EXECUTE');

-- ── COMO DESFAZER (volta a permissão de anon nas tabelas e funções) ──
-- ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon;
-- DO $$ DECLARE t record; BEGIN FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public'
--   LOOP EXECUTE format('GRANT ALL ON public.%I TO anon', t.tablename); END LOOP; END $$;
-- (funções: GRANT EXECUTE ON FUNCTION <nome>(<args>) TO anon; — a lista sai da 2ª conferência, antes de rodar)
