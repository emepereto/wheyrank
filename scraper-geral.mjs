// WheyRank — scraper da lista GERAL de whey (tabela wheys_geral: qualquer marca, com soja, com açúcar).
// Roda em job separado (.github/workflows/geral.yml), 3x por dia, para não pesar na rodada de hora em hora.
// Só grava preço no Supabase; quem gera a página /whey/ranking-geral é o gerar.mjs da rodada normal.
// Uso: SUPABASE_URL=... SUPABASE_KEY=... node scraper-geral.mjs
import fs from 'node:fs';
import { precoPelaPagina } from './ml-pagina.mjs';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY;
if (!SUPABASE_URL || !SUPABASE_KEY) { console.error('Defina SUPABASE_URL e SUPABASE_KEY'); process.exit(1); }
const H = { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' };
const dormir = ms => new Promise(r => setTimeout(r, ms));
const PARALELO = 3;      // leituras ao mesmo tempo (mais que isso o ML tende a pedir verificação)
const PAUSA_MS = 1000;   // pausa de cada "fila" entre um produto e o próximo
const velho = d => !d || (Date.now() - new Date(d)) / 864e5 > 3;

async function supa(caminho, opts = {}) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${caminho}`, { ...opts, headers: { ...H, ...(opts.headers || {}) } });
  if (!r.ok) throw new Error(`Supabase ${r.status} em ${caminho}: ${(await r.text()).slice(0, 200)}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

const lista = (await supa('wheys_geral?select=id,nome,marca,ml_item_id,link_ml,preco_atual,preco_atualizado_em&ativo=eq.true&order=id'))
  .filter(p => p.link_ml);
const ok = [], falhas = [], suspeitos = [], esgotados = [];
let bloqueios = 0;

async function ler(p) {
  const label = `${p.marca} ${p.nome}`;
  let r;
  try { r = await precoPelaPagina(p.link_ml, p.ml_item_id); }
  catch (e) { r = { status: 'erro_rede: ' + e.message }; }
  if (r.status === 'ok') {
    const ratio = p.preco_atual ? r.preco / Number(p.preco_atual) : 1;
    if ((ratio < 0.6 || ratio > 1.7) && !velho(p.preco_atualizado_em)) { suspeitos.push(`${label}: R$${r.preco} (antes R$${p.preco_atual}) — "${r.titulo}"`); return; }
    const patch = { preco_atual: r.preco, preco_atualizado_em: new Date().toISOString(), disponivel: true };
    if (r.nota) patch.nota = r.nota;
    if (r.imagem) patch.imagem = r.imagem;
    if (r.product_id && r.product_id !== p.ml_item_id) patch.ml_item_id = r.product_id;
    await supa(`wheys_geral?id=eq.${p.id}`, { method: 'PATCH', body: JSON.stringify(patch) });
    ok.push(label);
    console.log(`OK ${label}: R$${r.preco.toFixed(2)}`);
  } else {
    if (r.status === 'bloqueado_verificacao' || r.status.startsWith('http_4')) bloqueios++;
    if (r.status === 'link_quebrado') esgotados.push(p);
    falhas.push(`${label} (${p.ml_item_id}): ${r.status}`);
    console.log(`XX ${label}: ${r.status}`);
  }
}

// PARALELO filas puxando da mesma lista
const fila = [...lista];
await Promise.all(Array.from({ length: PARALELO }, async () => {
  for (let p; (p = fila.shift());) { await ler(p); await dormir(PAUSA_MS); }
}));

// Esgotado sai da página (volta sozinho quando o link abrir o produto). Muitos de uma vez = instabilidade.
if (esgotados.length && esgotados.length <= Math.max(3, lista.length * 0.15)) {
  for (const p of esgotados) await supa(`wheys_geral?id=eq.${p.id}`, { method: 'PATCH', body: JSON.stringify({ disponivel: false }) });
} else if (esgotados.length) console.log(`${esgotados.length} links sem produto de uma vez: parece instabilidade do ML, nada foi tirado`);

const resumo = `### Scraper da lista geral\n${ok.length} de ${lista.length} com preço\n\n` +
  (falhas.length ? `**Falhas**\n${falhas.map(x => `- ${x}`).join('\n')}\n\n` : '') +
  (suspeitos.length ? `**Preço suspeito (não salvo)**\n${suspeitos.map(x => `- ${x}`).join('\n')}\n` : '');
console.log('\n' + resumo);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, resumo);
if (bloqueios > lista.length / 2) { console.error('Mercado Livre bloqueou a maioria das páginas.'); process.exit(2); }
