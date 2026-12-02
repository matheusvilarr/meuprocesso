// Utilidades comuns às fontes de andamentos direto dos tribunais
// (lib/fonte-pje.js, lib/fonte-tjmt.js). Sem importar nenhuma delas — evita
// dependência circular entre os módulos de fonte.

// O PJe às vezes põe o CPF da parte no texto do andamento ("Deferido o pedido
// de FULANO - CPF: 045.835.866-55"). Grava mascarado (LGPD, decisão de
// 25/11/2026): o advogado ainda reconhece, e o número não fica inteiro no
// banco nem nos e-mails.
export function mascararCpf(texto) {
  return String(texto || '').replace(/\b(\d{3})[.\s]?(\d{3})[.\s]?(\d{3})-?(\d{2})\b/g, (_, a, b, c) => `***.${b}.${c}-**`);
}
