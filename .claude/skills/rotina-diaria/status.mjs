// Uso: node .claude/skills/rotina-diaria/status.mjs [--lista]
// Lê o Supabase com a chave pública (anon) que está no index.html e mostra a saúde dos preços.
import { readFileSync } from 'node:fs';

const html = readFileSync('index.html', 'utf8');
const url = html.match(/https:\/\/[a-z0-9]+\.supabase\.co/)[0];
const key = html.match(/eyJ[\w-]+\.[\w-]+\.[\w-]+/)[0];
const get = (t) => fetch(`${url}/rest/v1/${t}?select=*`, { headers: { apikey: key, Authorization: `Bearer ${key}` } }).then((r) => r.json());

const [wheys, creatinas, pretreinos, omegas, vitds] = await Promise.all(['ranking_wheys', 'creatinas', 'pretreinos', 'omegas', 'vitaminas_d'].map(get));
const ativos = (l) => (Array.isArray(l) ? l : []).filter((r) => r.ativo !== false && (r.link_ml !== null || r.link_ml === undefined));
const hoje = new Date();
const horas = (d) => (d ? (hoje - new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(d) ? d : d + 'Z')) / 36e5 : Infinity);

for (const [nome, lista] of [['WHEYS', wheys], ['CREATINAS', creatinas], ['PRÉ-TREINOS', ativos(pretreinos)], ['ÔMEGA 3', ativos(omegas)], ['VITAMINA D', ativos(vitds)]]) {
  const velhos = lista.filter((r) => horas(r.preco_atualizado_em) > 30);
  const indisp = lista.filter((r) => r.disponivel === false || r.preco_atual == null);
  const maisNovo = lista.map((r) => r.preco_atualizado_em).filter(Boolean).sort().pop();
  console.log(`\n== ${nome}: ${lista.length} produtos | atualização mais recente: ${maisNovo}`);
  console.log(`   preço com mais de 30h: ${velhos.length}`);
  velhos.forEach((r) => console.log(`   - ${r.marca} ${r.nome} ${r.sabor || ''} ${r.peso_g ? r.peso_g + 'g' : ''} (${r.preco_atualizado_em})`));
  console.log(`   indisponível/sem preço: ${indisp.length}`);
  indisp.forEach((r) => console.log(`   - ${r.marca} ${r.nome} ${r.sabor || ''} ${r.peso_g ? r.peso_g + 'g' : ''}`));
  if (process.argv.includes('--lista'))
    lista.forEach((r) => console.log(`   ${r.marca} | ${r.nome} | ${r.sabor || ''} | ${r.peso_g ? r.peso_g + 'g' : ''} | R$ ${r.preco_atual} | ${r.ml_item_id}`));
}
