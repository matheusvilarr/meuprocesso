// Upload de avatar server-side usando service key (evita RLS no Storage)
import { createClient } from '@supabase/supabase-js';

const SUPA_URL         = 'https://ctsjhsdblallguftycqs.supabase.co';
const SUPA_ANON_KEY    = 'sb_publishable_i2UzINt5Xv1QthMl1M0Tgw_iNkiO0K1';
const SUPA_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;

const MAX_BYTES = 3 * 1024 * 1024;
const TIPOS = {
  'image/jpeg': { ext: 'jpg',  confere: b => b.length > 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF },
  'image/png':  { ext: 'png',  confere: b => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])) },
  'image/webp': { ext: 'webp', confere: b => b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' },
};

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Método não permitido' });
  if (!SUPA_SERVICE_KEY) return res.status(500).json({ erro: 'Servidor não configurado.' });

  const authHeader = req.headers['authorization'];
  if (!authHeader?.startsWith('Bearer ')) return res.status(401).json({ erro: 'Não autorizado.' });
  const token = authHeader.slice(7);

  // Verifica o token do usuário
  const userClient = createClient(SUPA_URL, SUPA_ANON_KEY);
  const { data: { user }, error: userErr } = await userClient.auth.getUser(token);
  if (userErr || !user) return res.status(401).json({ erro: 'Token inválido.' });

  // O bucket é público: tipo e extensão livres deixavam hospedar HTML ou qualquer
  // arquivo no endereço do Supabase. Só imagem, conferida pelos primeiros bytes,
  // e a extensão sai do tipo — nunca do que o navegador mandou.
  const { base64, contentType } = req.body || {};
  const tipo = TIPOS[contentType];
  if (typeof base64 !== 'string' || !tipo) return res.status(400).json({ erro: 'Envie uma imagem JPG, PNG ou WebP.' });

  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length > MAX_BYTES) return res.status(413).json({ erro: 'Imagem muito grande (máx. 3 MB).' });
  if (!tipo.confere(buffer)) return res.status(400).json({ erro: 'O arquivo não é uma imagem válida.' });

  const path = `${user.id}/avatar.${tipo.ext}`;

  // Upload usando service key (bypassa RLS)
  const admin = createClient(SUPA_URL, SUPA_SERVICE_KEY);
  const { error: upErr } = await admin.storage
    .from('avatars')
    .upload(path, buffer, { upsert: true, contentType });

  if (upErr) return res.status(500).json({ erro: upErr.message });

  const { data: urlData } = admin.storage.from('avatars').getPublicUrl(path);
  return res.status(200).json({ url: urlData.publicUrl + '?t=' + Date.now() });
}
