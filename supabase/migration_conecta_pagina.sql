-- ============================================================
-- Migração: Conecta Jurídico — página pública do advogado (23/12/2026)
-- Execute no SQL Editor do Supabase (projeto ctsjhsdblallguftycqs),
-- DEPOIS de migration_conecta_mural.sql.
--
-- Decisão do Matheus (23/12/2026):
--  - O advogado escolhe um nome de usuário e ganha o link meuprocesso.app.br/adv/<usuario>,
--    para divulgar (Instagram, WhatsApp, assinatura). Sem usuário, não há página pública.
--  - A página serve para conseguir clientes (botões de WhatsApp/e-mail que ele escolhe e um
--    formulário que chega por e-mail) e conexão com advogados (abre o perfil na Conecta).
--  - Só perfil validado tem página no ar (a página é montada pelo servidor, api/verificar-oab).
--
-- Só ACRESCENTA: 4 colunas em conecta_perfis e 1 tabela de controle do formulário
-- (sem o conteúdo das mensagens: só para limitar o envio). Nenhum dado é apagado ou alterado.
-- ============================================================

BEGIN;

ALTER TABLE public.conecta_perfis ADD COLUMN IF NOT EXISTS usuario text;
ALTER TABLE public.conecta_perfis ADD COLUMN IF NOT EXISTS contato_whatsapp text;
ALTER TABLE public.conecta_perfis ADD COLUMN IF NOT EXISTS contato_email text;
ALTER TABLE public.conecta_perfis ADD COLUMN IF NOT EXISTS recebe_mensagens boolean NOT NULL DEFAULT false;

-- Usuário: 3 a 30 letras minúsculas, números e ponto; sem ponto no começo/fim nem dois seguidos.
-- Palavras do próprio site ficam reservadas (ninguém vira /adv/admin nem /adv/suporte).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conecta_perfis_usuario_formato') THEN
    ALTER TABLE public.conecta_perfis ADD CONSTRAINT conecta_perfis_usuario_formato CHECK (
      usuario IS NULL OR (
        usuario ~ '^[a-z0-9](?:[a-z0-9.]{1,28})[a-z0-9]$' AND usuario !~ '\.\.'
        AND usuario NOT IN ('admin', 'administrador', 'suporte', 'contato', 'ajuda', 'meuprocesso', 'meu.processo',
                            'conecta', 'conectajuridico', 'equipe', 'oab', 'advogado', 'advogados', 'login', 'cadastro',
                            'dashboard', 'api', 'www', 'teste', 'root', 'sistema')));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conecta_perfis_contato_whatsapp_formato') THEN
    ALTER TABLE public.conecta_perfis ADD CONSTRAINT conecta_perfis_contato_whatsapp_formato
      CHECK (contato_whatsapp IS NULL OR contato_whatsapp ~ '^[0-9]{10,13}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conecta_perfis_contato_email_formato') THEN
    ALTER TABLE public.conecta_perfis ADD CONSTRAINT conecta_perfis_contato_email_formato
      CHECK (contato_email IS NULL OR (char_length(contato_email) <= 120 AND contato_email ~ '^[^@\s<>"]+@[^@\s<>"]+\.[^@\s<>"]+$'));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS conecta_perfis_usuario_unico ON public.conecta_perfis (usuario) WHERE usuario IS NOT NULL;

-- O advogado grava as colunas novas junto com o resto do perfil
GRANT INSERT (usuario, contato_whatsapp, contato_email, recebe_mensagens) ON public.conecta_perfis TO authenticated;
GRANT UPDATE (usuario, contato_whatsapp, contato_email, recebe_mensagens) ON public.conecta_perfis TO authenticated;

-- Controle do formulário da página: quem recebeu e um código do IP (HMAC, nunca o IP), para limitar
-- spam. O texto da mensagem não fica guardado: vai direto por e-mail ao advogado. Só o servidor usa.
CREATE TABLE IF NOT EXISTS public.conecta_contatos (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  perfil    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  ip_hash   text NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS conecta_contatos_perfil_idx ON public.conecta_contatos (perfil, criado_em DESC);
CREATE INDEX IF NOT EXISTS conecta_contatos_ip_idx ON public.conecta_contatos (ip_hash, criado_em DESC);
ALTER TABLE public.conecta_contatos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.conecta_contatos FROM anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.conecta_contatos TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- Conferência: as 4 colunas novas e a tabela (esperado: 5 linhas)
SELECT table_name, column_name FROM information_schema.columns
 WHERE table_schema = 'public' AND ((table_name = 'conecta_perfis' AND column_name IN ('usuario', 'contato_whatsapp', 'contato_email', 'recebe_mensagens'))
    OR (table_name = 'conecta_contatos' AND column_name = 'ip_hash'));
