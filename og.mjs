// Imagem de prévia (og:image) por página: card 1200x630 com a resposta do dia (produto + preço).
// Aparece quando o link é compartilhado no WhatsApp e no Google Discover.
//
// As imagens NÃO vão para o git (o workflow roda ~17x/dia): ficam no Supabase Storage, bucket público "og",
// com nome = hash do conteúdo. Só sobe imagem nova quando o produto/preço da página muda.
// Precisa de @resvg/resvg-js instalado fora do repositório (OG_MODULES) e da chave service_role;
// sem isso (ex.: rodando local), ogAtivo = false e as páginas continuam com /og.png.
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY;
const BUCKET = 'og';

let Resvg = null;
if (process.env.OG_MODULES) {
  try { Resvg = createRequire(path.join(process.env.OG_MODULES, 'x.js'))('@resvg/resvg-js').Resvg; }
  catch (e) { console.log('OG: @resvg/resvg-js indisponível (ignorado):', e.message); }
}
// Upload exige service_role; a chave anon (pública) só lê.
const ehServiceRole = (() => {
  try { return JSON.parse(Buffer.from(SUPABASE_KEY.split('.')[1], 'base64url').toString()).role === 'service_role'; }
  catch { return false; }
})();
export const ogAtivo = Boolean(Resvg && SUPABASE_URL && ehServiceRole) || process.env.OG_TESTE === '1';

const pendentes = new Map(); // nome do arquivo -> dados do card

const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const semTags = s => String(s).replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();

// Quebra em linhas por nº aproximado de caracteres (fonte sem serifa em negrito ≈ 0,62 × tamanho (DejaVu, a fonte do Actions))
function quebrar(txt, tam, largura, maxLinhas) {
  const max = Math.floor(largura / (tam * 0.62));
  const linhas = [];
  let atual = '';
  for (const p of txt.split(' ')) {
    if ((atual + ' ' + p).trim().length > max && atual) { linhas.push(atual); atual = p; } else atual = (atual + ' ' + p).trim();
  }
  if (atual) linhas.push(atual);
  if (linhas.length > maxLinhas) { linhas.length = maxLinhas; linhas[maxLinhas - 1] = linhas[maxLinhas - 1].replace(/\s*\S*$/, '') + '…'; }
  return linhas;
}

export function svgCard({ titulo, produto, preco, rodape }) {
  const F = 'DejaVu Sans, Arial, Helvetica, sans-serif';
  const tLinhas = quebrar(titulo, 44, 1060, 2);
  const pLinhas = quebrar(produto, 50, 1060, 2);
  let y = 175;
  const tit = tLinhas.map(l => { const r = `<text x="70" y="${y}" font-size="44" fill="#a9abb3" font-family="${F}">${xml(l)}</text>`; y += 56; return r; }).join('');
  y += 30;
  const prod = pLinhas.map(l => { const r = `<text x="70" y="${y}" font-size="50" font-weight="bold" fill="#ffffff" font-family="${F}">${xml(l)}</text>`; y += 62; return r; }).join('');
  y += 70;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<rect width="1200" height="630" fill="#111214"/>
<rect x="0" y="0" width="14" height="630" fill="#c8f135"/>
<text x="70" y="95" font-size="46" font-weight="bold" font-family="${F}" letter-spacing="2"><tspan fill="#c8f135">WHEY</tspan><tspan fill="#ffffff">RANK</tspan></text>
<text x="1130" y="95" font-size="26" fill="#7a7c84" font-family="${F}" text-anchor="end">custo real por grama de proteína</text>
${tit}${prod}
${preco ? `<text x="70" y="${Math.min(y, 480)}" font-size="92" font-weight="bold" fill="#ffe600" font-family="${F}">${xml(preco)}</text>
<text x="72" y="${Math.min(y, 480) + 50}" font-size="32" fill="#a9abb3" font-family="${F}">no Mercado Livre</text>` : ''}
<text x="70" y="600" font-size="26" fill="#7a7c84" font-family="${F}">${xml(rodape)}</text>
</svg>`;
}

// Chamada pelo template de cada página. Devolve a URL da imagem (ou null para usar /og.png).
export function ogDaPagina({ h1, corpo, data }) {
  if (!ogAtivo) return null;
  // Produto e preço da resposta da página: 1º botão do Mercado Livre (o da Resposta rápida, quando existe)
  const btn = corpo.match(/<a [^>]*class="btn-ml"[^>]*data-produto="([^"]+)"[^>]*>([^<]*)</);
  if (!btn) return null;
  const preco = (btn[2].match(/R\$\s?[\d.,]+/) || [''])[0].replace(/R\$\s?/, 'R$ ');
  const dados = {
    titulo: semTags(h1).replace(/\s*vale a pena\?$/i, '') + ' — hoje:',
    produto: semTags(btn[1]),
    preco,
    rodape: `Preço de ${data} · wheyrank.com.br`,
  };
  // LAYOUT entra no hash: mudou o desenho, mude o número para gerar as imagens de novo
  const LAYOUT = 2;
  const nome = crypto.createHash('sha1').update(JSON.stringify({ LAYOUT, ...dados })).digest('hex').slice(0, 16) + '.png';
  pendentes.set(nome, dados);
  return `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${nome}`;
}

// No fim do gerar.mjs: desenha e sobe só as imagens que ainda não existem no bucket.
export async function publicarOG() {
  if (!ogAtivo || !pendentes.size || process.env.OG_TESTE === '1') return;
  const H = { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` };
  // cria o bucket público na primeira vez (409 = já existe)
  await fetch(`${SUPABASE_URL}/storage/v1/bucket`, {
    method: 'POST', headers: { ...H, 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: BUCKET, name: BUCKET, public: true }),
  }).catch(() => {});
  let novas = 0, erros = 0;
  for (const [nome, dados] of pendentes) {
    const url = `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${nome}`;
    const existe = await fetch(url, { method: 'HEAD' }).then(r => r.ok).catch(() => false);
    if (existe) continue;
    try {
      const png = new Resvg(svgCard(dados), { fitTo: { mode: 'width', value: 1200 }, font: { loadSystemFonts: true, defaultFontFamily: 'DejaVu Sans' } }).render().asPng();
      const r = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}/${nome}`, {
        method: 'POST', headers: { ...H, 'Content-Type': 'image/png', 'Cache-Control': 'max-age=31536000', 'x-upsert': 'true' }, body: png,
      });
      if (r.ok) novas++; else { erros++; console.log('OG upload', nome, r.status, (await r.text()).slice(0, 120)); }
    } catch (e) { erros++; console.log('OG falhou', nome, e.message); }
  }
  console.log(`OG: ${pendentes.size} páginas, ${novas} imagens novas, ${erros} erros`);
}
