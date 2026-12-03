// WheyRank — gerador de páginas estáticas (roda no GitHub Actions após o scraper)
// - Escreve o ranking direto no HTML da home (Google passa a "ver" os produtos)
// - Injeta "Top 3 hoje" com links de afiliado nos artigos
// - Gera páginas por marca, por faixa de preço e comparativos em /whey/<slug>
// - Regenera o sitemap.xml
// Uso: SUPABASE_URL=... SUPABASE_KEY=... node gerar.mjs
import fs from 'node:fs';
import path from 'node:path';

const SITE = 'https://www.wheyrank.com.br';
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY;
const META = 24;              // g de proteína usados no cálculo padrão (igual à home)
const DIAS_FRESCO = 30;       // produtos com preço mais velho que isso ficam fora das páginas geradas
const FAIXAS = [100, 150, 200]; // páginas "melhor whey até R$X" (até R$150 é a que mais converte, via ChatGPT)
const FAIXA_CR = 50;           // página "melhor creatina até R$X"
const INDEXNOW_KEY = 'c3f1a9e27b6d4e5f8a0b2c4d6e8f1a3b'; // arquivo /<chave>.txt na raiz (Bing/ChatGPT search)
const COMPARATIVOS = [
  ['Black Skull', 'Max Titanium'],
  ['Max Titanium', 'Growth Supplements'],
  ['Black Skull', 'Growth Supplements'],
  ['Integralmedica', 'Black Skull'],
  ['Integralmedica', 'Max Titanium'],
  ['Optimum Nutrition', 'Max Titanium'],
  ['Dux Nutrition', 'Growth Supplements'],
  ['Vitafor', 'Max Titanium'],
  ['Probiótica', 'Integralmedica'],
  ['Soldiers Nutrition', 'Black Skull'],
  ['Soldiers Nutrition', 'Max Titanium'],
];

if (!SUPABASE_URL || !SUPABASE_KEY) { console.error('Defina SUPABASE_URL e SUPABASE_KEY'); process.exit(1); }

// ── Helpers ────────────────────────────────────────────────
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = n => 'R$' + Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const slug = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const dataBR = d => new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
const hoje = new Date();
const hojeISO = hoje.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const mesAno = hoje.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'America/Sao_Paulo' });
const MesAno = mesAno.charAt(0).toUpperCase() + mesAno.slice(1);
const nomeProd = w => `${w.nome} ${w.marca}${w.sabor ? ' ' + w.sabor : ''}`;

function substituir(html, marca, conteudo) {
  const ini = `<!-- GERADO:${marca} -->`, fim = `<!-- /GERADO:${marca} -->`;
  const a = html.indexOf(ini), b = html.indexOf(fim);
  if (a < 0 || b < 0) throw new Error(`Marcador ${marca} não encontrado`);
  return html.slice(0, a + ini.length) + '\n' + conteudo + '\n' + html.slice(b);
}

// ── Dados ──────────────────────────────────────────────────
const resp = await fetch(`${SUPABASE_URL}/rest/v1/ranking_wheys?select=*`, {
  headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
});
if (!resp.ok) { console.error('Supabase HTTP', resp.status); process.exit(1); }
const brutos = await resp.json();
if (!Array.isArray(brutos) || brutos.length < 5) { console.error('Poucos dados, abortando para não publicar página vazia'); process.exit(1); }

const todos = brutos
  .filter(w => w.preco_atual && w.prot_por_dose && w.num_doses)
  .map(w => {
    const preco = Number(w.preco_atual);
    const custo = (preco / w.num_doses) * (META / w.prot_por_dose);
    const idade = (hoje - new Date(w.preco_atualizado_em)) / 864e5;
    return { ...w, preco, custo, perc: Math.round((w.prot_por_dose / w.dose_g) * 100), fresco: w.disponivel !== false && idade <= DIAS_FRESCO };
  })
  .sort((a, b) => a.custo - b.custo);
const frescos = todos.filter(w => w.fresco);
const ultimaColeta = todos.map(w => w.preco_atualizado_em).filter(Boolean).sort().pop();

// ── Blocos reutilizáveis ───────────────────────────────────
// data-* alimentam o evento GA: qual produto, marca, posição e bloco da página geraram o clique
const dataAttrs = (nome, marca, pos, local) => `data-produto="${esc(nome)}" data-marca="${esc(marca)}" data-pos="${pos || 0}" data-local="${esc(local || '')}"`;
const btnML = (w, txt = 'Ver no Mercado Livre →', { pos = 0, local = '' } = {}) => w.link_ml
  ? `<a href="${esc(w.link_ml)}" target="_blank" rel="sponsored noopener" class="btn-ml" ${dataAttrs(nomeProd(w), w.marca, pos, local)}>${txt}</a>`
  : '';

// Guardado por flag: a página pode incluir este script mais de uma vez (top 3 + rodapé), e antes
// isso registrava cada clique em dobro no GA.
const SCRIPT_GA = `<script>
if(!window.__wrClique){window.__wrClique=1;document.addEventListener('click',function(e){var b=e.target.closest('.btn-ml');if(!b||typeof gtag!=='function')return;
gtag('event','clique_mercado_livre',{event_category:'compra',event_label:b.dataset.produto||document.title,marca:b.dataset.marca||'',posicao:Number(b.dataset.pos)||0,local:b.dataset.local||'',pagina:location.pathname,value:1});});}
</script>`;

function tabela(lista, { mostrarPos = true } = {}) {
  return `<div class="tabela-wrap"><table class="tabela">
<thead><tr>${mostrarPos ? '<th>#</th>' : ''}<th>Produto</th><th>Pote</th><th>Proteína</th><th>Custo p/ ${META}g prot</th><th></th></tr></thead>
<tbody>
${lista.map((w, i) => `<tr>${mostrarPos ? `<td class="pos">${i + 1}º</td>` : ''}<td><strong>${esc(nomeProd(w))}</strong><br><small>${w.peso_g}g · ${w.prot_por_dose}g prot/dose de ${w.dose_g}g</small></td><td>${brl(w.preco)}</td><td>${w.perc}%${w.perc < 50 ? " ⚠ muito carboidrato" : ""}</td><td class="custo">${brl(w.custo)}</td><td>${btnML(w, 'Comprar →', { pos: i + 1, local: 'tabela' })}</td></tr>`).join('\n')}
</tbody></table></div>
<p class="nota-tab">Preços do Mercado Livre coletados em ${dataBR(ultimaColeta)}; podem variar. Custo = preço do pote ÷ nº de doses × (${META}g ÷ proteína por dose).</p>`;
}

function top3Box(lista, titulo = `Top 3 custo-benefício hoje`) {
  const t = lista.slice(0, 3);
  const medalha = ['🥇', '🥈', '🥉'];
  return `<div class="top3" style="background:#18191d;border:1px solid rgba(200,241,53,.3);border-radius:12px;padding:16px 18px;margin:32px 0;">
  <div style="font-family:'Bebas Neue',sans-serif;font-size:20px;color:#c8f135;letter-spacing:.5px;margin-bottom:10px;">${titulo}</div>
  ${t.map((w, i) => `<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-top:${i ? '1px solid #2e2f35' : 'none'};flex-wrap:wrap;">
    <span style="font-size:20px;">${medalha[i]}</span>
    <span style="flex:1;min-width:160px;color:#e8e9ec;font-size:14px;font-weight:600;">${esc(nomeProd(w))}<br><span style="color:#7a7c84;font-size:12px;font-weight:400;">${brl(w.preco)} · ${brl(w.custo)} por ${META}g de proteína</span></span>
    ${w.link_ml ? `<a href="${esc(w.link_ml)}" target="_blank" rel="sponsored noopener" class="btn-ml" ${dataAttrs(nomeProd(w), w.marca, i + 1, 'top3')} style="background:#ffe600;color:#111;font-weight:700;font-size:12px;padding:8px 14px;border-radius:6px;text-decoration:none;white-space:nowrap;">Ver por ${brl(w.preco)} →</a>` : ''}
  </div>`).join('\n  ')}
  <div style="color:#7a7c84;font-size:11px;margin-top:8px;">Preços de ${dataBR(ultimaColeta)}. Links de afiliado: você paga o mesmo e apoia o site. <a href="/" style="color:#c8f135;">Ver ranking completo</a></div>
</div>
${SCRIPT_GA}`;
}

// "Resposta rápida": parágrafo no topo que responde a pergunta da página com produto, preço e data.
// É o trecho que assistentes de IA (ChatGPT etc.) citam, e o botão grande atende quem já chega decidido.
const ESTILO_RR = `background:#18191d;border:1px solid rgba(200,241,53,.45);border-radius:12px;padding:16px 18px;margin:20px 0 28px;`;
const ESTILO_RR_BTN = `display:block;text-align:center;background:#ffe600;color:#111;font-weight:700;font-size:15px;padding:13px 16px;border-radius:8px;text-decoration:none;margin:12px 0 8px;`;
function blocoRR({ data, texto, link, btnTxt, nome, marca, nota }) {
  return `<div class="resposta-rapida" style="${ESTILO_RR}">
  <div style="font-family:'Bebas Neue',sans-serif;font-size:18px;color:#c8f135;letter-spacing:.5px;margin-bottom:6px;">Resposta rápida · ${data}</div>
  <p style="margin:0;color:#e8e9ec;">${texto}</p>
  ${link ? `<a href="${esc(link)}" target="_blank" rel="sponsored noopener" class="btn-ml" ${dataAttrs(nome, marca, 1, 'resposta')} style="${ESTILO_RR_BTN}">${btnTxt}</a>` : ''}
  <div style="color:#7a7c84;font-size:11px;">${nota}</div>
</div>`;
}
const NOTA_ML = 'No Mercado Livre o preço pode aparecer menor no Pix, e alguns anúncios dão desconto levando 2 ou mais potes.';
function respostaRapida(lista, pergunta) {
  const a = lista[0];
  const b = lista.find(w => w.marca !== a.marca);
  return blocoRR({
    data: dataBR(ultimaColeta), link: a.link_ml, nome: nomeProd(a), marca: a.marca,
    texto: `<strong>${pergunta}</strong> Pelo custo por grama de proteína, hoje é o <strong>${esc(nomeProd(a))}</strong> (${a.peso_g}g): <strong>${brl(a.preco)}</strong> no Mercado Livre, ou ${brl(a.custo)} para cada ${META}g de proteína (${a.prot_por_dose}g de proteína por dose de ${a.dose_g}g).${b ? ` Se preferir outra marca, a melhor opção é o ${esc(nomeProd(b))}, por ${brl(b.preco)}.` : ''}`,
    btnTxt: `Ver ${esc(a.marca)} por ${brl(a.preco)} no Mercado Livre →`,
    nota: `Preço coletado em ${dataBR(ultimaColeta)}. ${NOTA_ML}`,
  });
}

const faqHTML = faqs => `<h2>Perguntas frequentes</h2>\n${faqs.map(f => `<h3>${esc(f.q)}</h3>\n<p>${f.a}</p>`).join('\n')}`;
const faqLD = faqs => ({
  '@type': 'FAQPage',
  mainEntity: faqs.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a.replace(/<[^>]+>/g, '') } })),
});
// Lista ranqueada simples (sem Product/Offer): o site compara, não vende. Product+Offer fazia o
// Google tratar as páginas como loja ("Listagens do comerciante") e exigir imagem, frete, devolução etc.
const itemListLD = (lista, nome) => ({
  '@type': 'ItemList', name: nome, itemListOrder: 'https://schema.org/ItemListOrderAscending',
  numberOfItems: Math.min(lista.length, 10),
  itemListElement: lista.slice(0, 10).map((w, i) => ({ '@type': 'ListItem', position: i + 1, name: nomeProd(w) })),
});
const ldScript = objs => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': objs }).replace(/</g, '\\u003c')}</script>`;

// ── Template de página gerada ──────────────────────────────
const CSS = fs.readFileSync('artigos/como-escolher-whey-proteina-custo-beneficio.html', 'utf8').match(/<style>([\s\S]*?)<\/style>/)[1] + `
h3 { font-size: 15px; color: var(--text); margin: 18px 0 6px; }
.tabela-wrap { overflow-x: auto; margin: 16px 0 6px; }
.tabela { width: 100%; border-collapse: collapse; font-size: 13px; }
.tabela th { text-align: left; font-size: 10px; text-transform: uppercase; letter-spacing: .5px; color: var(--muted); padding: 6px 8px; border-bottom: 1px solid var(--border); }
.tabela td { padding: 9px 8px; border-bottom: 1px solid var(--border); color: var(--muted); vertical-align: middle; }
.tabela td strong { color: var(--text); }
.tabela td.pos { font-family: var(--font-display); font-size: 18px; color: var(--accent); }
.tabela td.custo { color: var(--accent); font-weight: 700; white-space: nowrap; }
.btn-ml { display: inline-block; font-size: 11px; font-weight: 700; padding: 6px 12px; border-radius: 6px; text-decoration: none; background: #ffe600; color: #111; white-space: nowrap; }
.nota-tab { font-size: 11px; }
.links-rel { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; }
.links-rel a { font-size: 12px; color: var(--text); background: var(--bg2); border: 1px solid var(--border); border-radius: 20px; padding: 4px 12px; text-decoration: none; }
.links-rel a:hover { border-color: var(--accent); }`;

function pagina({ url, titulo, descricao, tag, h1, corpo, ld }) {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<!-- Gerado automaticamente por gerar.mjs — não edite à mão -->
<script async src="https://www.googletagmanager.com/gtag/js?id=G-V90KSFVZ2G"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-V90KSFVZ2G');</script>
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(titulo)}</title>
<meta name="description" content="${esc(descricao)}">
<link rel="canonical" href="${SITE}${url}">
<link rel="icon" type="image/png" href="/favicon.png">
<meta property="og:title" content="${esc(titulo)}">
<meta property="og:description" content="${esc(descricao)}">
<meta property="og:type" content="article">
<meta property="og:url" content="${SITE}${url}">
<meta property="og:image" content="${SITE}/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=DM+Sans:wght@400;500;600&display=swap" rel="stylesheet">
<style>${CSS}</style>
${ldScript(ld)}
</head>
<body>
<header><a class="logo" href="/"><em>WHEY</em><span>RANK</span></a></header>
<div class="article-wrap">
  <div class="article-tag">${esc(tag)}</div>
  <h1>${h1}</h1>
  <div class="article-meta">Atualizado em ${dataBR(ultimaColeta)} com preços do Mercado Livre</div>
${corpo}
  <div class="cta-box">
    <h3>Compare com todas as marcas</h3>
    <p>O ranking completo calcula o custo real de cada whey para a sua meta de proteína.</p>
    <a href="/" class="cta-btn">Ver ranking completo →</a>
  </div>
</div>
<footer><p>Links de afiliado: ao comprar, você apoia o site sem pagar nada a mais.</p><a href="/">← Voltar ao WheyRank</a></footer>
${SCRIPT_GA}
</body>
</html>
`;
}

// ── Páginas geradas ────────────────────────────────────────
const geradas = []; // { url, titulo, curto }
const porMarca = {};
frescos.forEach(w => (porMarca[w.marca] ||= []).push(w));
const marcas = Object.keys(porMarca).sort();

const linksRelacionados = atual => `<h2>Veja também</h2><div class="links-rel">${geradas.filter(g => g.url !== atual).map(g => `<a href="${g.url}">${esc(g.curto)}</a>`).join('')}<a href="/artigos/como-escolher-whey-proteina-custo-beneficio">Como escolher whey</a></div>`;

const paginas = [];

// Por marca
for (const m of marcas) {
  const lista = porMarca[m];
  const melhor = lista[0];
  const barato = [...lista].sort((a, b) => a.preco - b.preco)[0];
  const posGeral = frescos.indexOf(melhor) + 1;
  const url = `/whey/${slug(m)}`;
  const faqs = [
    { q: `Qual o whey ${m} com melhor custo-benefício?`, a: `Hoje é o <strong>${esc(nomeProd(melhor))}</strong>: ${brl(melhor.preco)} o pote, o que dá ${brl(melhor.custo)} para cada ${META}g de proteína. Ele está em ${posGeral}º lugar no ranking geral do WheyRank.` },
    { q: `Qual o whey ${m} mais barato?`, a: `O pote mais barato da ${esc(m)} no Mercado Livre é o <strong>${esc(nomeProd(barato))}</strong>, por ${brl(barato.preco)} (${barato.peso_g}g), preço de ${dataBR(barato.preco_atualizado_em)}.` },
    { q: `Quanto de proteína tem o whey ${m}?`, a: lista.map(w => `${esc(nomeProd(w))}: ${w.prot_por_dose}g por dose de ${w.dose_g}g (${w.perc}%)`).join('; ') + '. Dados do rótulo.' },
  ];
  geradas.push({ url, curto: `Whey ${m}`, tipo: 'marca' });
  paginas.push(() => ({
    url,
    html: pagina({
      url, tag: 'Ranking por marca',
      titulo: `Whey ${m}: preço e custo-benefício (${MesAno})`,
      descricao: `Compare os wheys ${m}: preço atualizado no Mercado Livre, % de proteína e custo real por grama. Melhor opção hoje: ${nomeProd(melhor)} a ${brl(melhor.preco)}.`,
      h1: `Whey <em>${esc(m)}</em>: qual vale mais a pena?`,
      corpo: `  ${respostaRapida(lista, `Qual o whey ${esc(m)} com melhor custo-benefício?`)}
  <p>Comparamos ${lista.length === 1 ? 'o whey' : `os ${lista.length} wheys`} da <strong>${esc(m)}</strong> pelo que realmente importa: <strong>quanto você paga por grama de proteína</strong>, e não só o preço do pote.</p>
  ${top3Box(lista, `Melhores ${esc(m)} hoje`)}
  <h2>Todos os wheys ${esc(m)} comparados</h2>
  ${tabela(lista)}
  <p>No ranking geral, o melhor ${esc(m)} está em <strong>${posGeral}º lugar</strong> entre ${frescos.length} wheys. ${posGeral > 1 ? `O líder geral hoje é o ${esc(nomeProd(frescos[0]))}, a ${brl(frescos[0].custo)} por ${META}g de proteína.` : 'Ou seja: é o melhor custo-benefício do site hoje.'}</p>
  ${faqHTML(faqs)}
  ${linksRelacionados(url)}`,
      ld: [faqLD(faqs), itemListLD(lista, `Wheys ${m}`)],
    }),
  }));
}

// Faixa de preço
for (const FAIXA of FAIXAS) {
  const lista = frescos.filter(w => w.preco <= FAIXA);
  if (lista.length < 3) continue;
  const url = `/whey/ate-${FAIXA}-reais`;
  const maisBarato = [...lista].sort((a, b) => a.preco - b.preco)[0];
  const faqs = [
    { q: `Qual o melhor whey até R$${FAIXA}?`, a: `Pelo custo por grama de proteína, hoje é o <strong>${esc(nomeProd(lista[0]))}</strong>: ${brl(lista[0].preco)}, ou ${brl(lista[0].custo)} para cada ${META}g de proteína.` },
    { q: `Qual o whey mais barato até R$${FAIXA}?`, a: `O pote mais barato da lista é o ${esc(nomeProd(maisBarato))} (${maisBarato.peso_g}g), por ${brl(maisBarato.preco)}. Mas compare pelo custo por grama de proteína: nem sempre o pote mais barato entrega a proteína mais barata.` },
    { q: `Whey barato é ruim?`, a: `Não necessariamente. O que importa é a proteína por dose e os ingredientes. Todos os produtos desta lista são 100% proteína do soro do leite, sem blend com soja, de marcas conhecidas.` },
  ];
  geradas.push({ url, curto: `Whey até R$${FAIXA}`, tipo: 'faixa' });
  paginas.push(() => ({
    url,
    html: pagina({
      url, tag: 'Faixa de preço',
      titulo: `Melhor whey até R$${FAIXA} (${MesAno}): ranking custo-benefício`,
      descricao: `Hoje o melhor whey até R$${FAIXA} é o ${nomeProd(lista[0])} (${brl(lista[0].preco)}). ${lista.length} wheys ranqueados pelo custo real por grama de proteína, preços do Mercado Livre de ${dataBR(ultimaColeta)}.`,
      h1: `Melhor whey <em>até R$${FAIXA}</em>`,
      corpo: `  ${respostaRapida(lista, `Qual o melhor whey até R$${FAIXA}?`)}
  <p>Separamos os wheys que custam <strong>até R$${FAIXA}</strong> no Mercado Livre e ordenamos pelo custo real de proteína. Assim dá para gastar pouco sem cair em produto que entrega menos proteína.</p>
  ${top3Box(lista)}
  <h2>Ranking completo até R$${FAIXA}</h2>
  ${tabela(lista)}
  ${faqHTML(faqs)}
  ${linksRelacionados(url)}`,
      ld: [faqLD(faqs), itemListLD(lista, `Melhor whey até R$${FAIXA}`)],
    }),
  }));
}

// Potes de 1kg ou mais (a venda de 02/12/2026 foi de 5 potes de 1kg)
{
  const lista = frescos.filter(w => w.peso_g >= 1000);
  const menores = frescos.filter(w => w.peso_g < 1000);
  if (lista.length >= 3) {
    const url = '/whey/1kg';
    const dif = menores.length ? Math.round((1 - lista[0].custo / menores[0].custo) * 100) : 0;
    const faqs = [
      { q: 'Qual o melhor whey de 1kg?', a: `Pelo custo por grama de proteína, hoje é o <strong>${esc(nomeProd(lista[0]))}</strong>: ${brl(lista[0].preco)} o pote de ${lista[0].peso_g}g, ou ${brl(lista[0].custo)} para cada ${META}g de proteína.` },
      { q: 'Whey de 1kg compensa mais que o de 900g?', a: menores.length ? (dif > 0 ? `Hoje sim: o melhor pote de 1kg sai ${dif}% mais barato por proteína que o melhor pote menor (${esc(nomeProd(menores[0]))}, ${brl(menores[0].custo)} por ${META}g).` : `Hoje não: o melhor pote menor (${esc(nomeProd(menores[0]))}) sai a ${brl(menores[0].custo)} por ${META}g de proteína, contra ${brl(lista[0].custo)} do melhor de 1kg. Pote maior nem sempre é mais barato por grama.`) : 'Compare sempre pelo custo por grama de proteína, não pelo tamanho do pote.' },
      { q: 'Quantas doses tem um whey de 1kg?', a: lista.map(w => `${esc(nomeProd(w))}: ${w.num_doses} doses de ${w.dose_g}g`).join('; ') + '. Dados do rótulo.' },
    ];
    geradas.push({ url, curto: 'Melhor whey 1kg', tipo: 'kg' });
    paginas.push(() => ({
      url,
      html: pagina({
        url, tag: 'Pote grande',
        titulo: `Melhor whey 1kg (${MesAno}): ranking custo-benefício`,
        descricao: `Hoje o melhor whey de 1kg é o ${nomeProd(lista[0])} (${brl(lista[0].preco)}). Potes de 1kg ranqueados pelo custo real por grama de proteína, preços do Mercado Livre.`,
        h1: `Melhor whey de <em>1kg</em>`,
        corpo: `  ${respostaRapida(lista, 'Qual o melhor whey de 1kg?')}
  <p>Potes maiores costumam sair mais baratos por grama, mas não sempre. Aqui estão só os wheys de <strong>1kg ou mais</strong>, ordenados pelo custo real de proteína.</p>
  ${top3Box(lista)}
  <h2>Ranking de wheys de 1kg</h2>
  ${tabela(lista)}
  ${faqHTML(faqs)}
  ${linksRelacionados(url)}`,
        ld: [faqLD(faqs), itemListLD(lista, 'Melhor whey 1kg')],
      }),
    }));
  }
}

// Comparativos
for (const [a, b] of COMPARATIVOS) {
  if (!porMarca[a] || !porMarca[b]) continue;
  const A = porMarca[a][0], B = porMarca[b][0];
  const venc = A.custo <= B.custo ? A : B, perd = venc === A ? B : A;
  const dif = Math.round((1 - venc.custo / perd.custo) * 100);
  const url = `/whey/${slug(a)}-vs-${slug(b)}`;
  const lista = [...porMarca[a], ...porMarca[b]].sort((x, y) => x.custo - y.custo);
  const faqs = [
    { q: `${a} ou ${b}: qual whey é melhor?`, a: `No custo por proteína, hoje vence a <strong>${esc(venc.marca)}</strong> com o ${esc(nomeProd(venc))}: ${brl(venc.custo)} por ${META}g de proteína, contra ${brl(perd.custo)} do melhor ${esc(perd.marca)}${dif > 0 ? ` (${dif}% mais barato)` : ''}.` },
    { q: `Qual tem mais proteína por dose, ${a} ou ${b}?`, a: `${esc(nomeProd(A))}: ${A.prot_por_dose}g em ${A.dose_g}g (${A.perc}%). ${esc(nomeProd(B))}: ${B.prot_por_dose}g em ${B.dose_g}g (${B.perc}%).` },
  ];
  geradas.push({ url, curto: `${a} vs ${b}`, tipo: 'vs' });
  paginas.push(() => ({
    url,
    html: pagina({
      url, tag: 'Comparativo',
      titulo: `Whey ${a} ou ${b}: qual compensa mais? (${MesAno})`,
      descricao: `${a} vs ${b}: comparamos preço, % de proteína e custo real por grama com preços atuais do Mercado Livre. Vencedor hoje: ${venc.marca}.`,
      h1: `${esc(a)} <em>vs</em> ${esc(b)}`,
      corpo: `  <p>Duas das marcas mais buscadas, lado a lado. Comparamos o <strong>melhor whey de cada uma</strong> pelo custo real de proteína.</p>
  <div class="example-grid">
    ${[A, B].map(w => `<div class="example-card${w === venc ? ' winner' : ''}">
      <div class="example-card-label">${esc(w.marca)}${w === venc ? ' — melhor custo ✓' : ''}</div>
      <div style="font-size:13px;color:var(--muted);margin-bottom:10px;">${esc(nomeProd(w))} · ${brl(w.preco)} · ${w.perc}% proteína</div>
      <div class="example-card-price">${brl(w.custo)}</div>
      <div class="example-card-detail">por ${META}g de proteína</div>
      <div style="margin-top:10px;">${btnML(w, `Ver por ${brl(w.preco)} →`, { pos: w === venc ? 1 : 2, local: 'vs' })}</div>
    </div>`).join('\n    ')}
  </div>
  <p><strong>Resultado:</strong> hoje a ${esc(venc.marca)} entrega proteína ${dif > 0 ? `<strong>${dif}% mais barata</strong>` : 'pelo mesmo preço'} que a ${esc(perd.marca)}. Como os preços mudam toda semana, esta página é atualizada automaticamente.</p>
  <h2>Todos os produtos das duas marcas</h2>
  ${tabela(lista)}
  ${faqHTML(faqs)}
  ${linksRelacionados(url)}`,
      ld: [faqLD(faqs), itemListLD(lista, `${a} vs ${b}`)],
    }),
  }));
}

// Escreve páginas (limpa as antigas geradas)
fs.rmSync('whey', { recursive: true, force: true });
fs.mkdirSync('whey');
for (const p of paginas) {
  const { url, html } = p();
  fs.writeFileSync(path.join('whey', url.replace('/whey/', '') + '.html'), html);
}

// ── Creatina ───────────────────────────────────────────────
// Todas são monohidratada pura, então o ranking justo é preço por grama de creatina.
const crResp = await fetch(`${SUPABASE_URL}/rest/v1/creatinas?select=*&ativo=eq.true`, {
  headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
});
const creatinas = (crResp.ok ? await crResp.json() : [])
  .filter(c => c.preco_atual && c.disponivel !== false && (hoje - new Date(c.preco_atualizado_em)) / 864e5 <= DIAS_FRESCO)
  .map(c => {
    const preco = Number(c.preco_atual);
    return { ...c, preco, porGrama: preco / c.peso_g, dose3: (preco / c.peso_g) * 3, doses: Math.round(c.peso_g / 3) };
  })
  .sort((a, b) => a.porGrama - b.porGrama);
const nomeCr = c => `${c.nome} ${c.marca} ${c.peso_g}g${c.creapure ? ' (Creapure)' : ''}`;
const btnCr = (c, txt = 'Comprar →', { pos = 0, local = '' } = {}) => c.link_ml ? `<a href="${esc(c.link_ml)}" target="_blank" rel="sponsored noopener" class="btn-ml" ${dataAttrs(nomeCr(c), c.marca, pos, local)}>${txt}</a>` : '';
const ultimaCr = creatinas.map(c => c.preco_atualizado_em).filter(Boolean).sort().pop();
function respostaRapidaCr(lista, pergunta) {
  const a = lista[0];
  const b = lista.find(c => c.marca !== a.marca);
  return blocoRR({
    data: dataBR(ultimaCr), link: a.link_ml, nome: nomeCr(a), marca: a.marca,
    texto: `<strong>${pergunta}</strong> Pelo preço por grama, hoje é a <strong>${esc(nomeCr(a))}</strong>: <strong>${brl(a.preco)}</strong> no Mercado Livre, ou ${brl(a.dose3)} por dose de 3g (~${a.doses} doses no pote).${b ? ` Se preferir outra marca, a melhor opção é a ${esc(nomeCr(b))}, por ${brl(b.preco)}.` : ''}`,
    btnTxt: `Ver ${esc(a.marca)} por ${brl(a.preco)} no Mercado Livre →`,
    nota: `Preço coletado em ${dataBR(ultimaCr)}. ${NOTA_ML.replace('potes', 'unidades')}`,
  });
}

function tabelaCr(lista) {
  return `<div class="tabela-wrap"><table class="tabela">
<thead><tr><th>#</th><th>Creatina</th><th>Pote</th><th>Por dose de 3g</th><th>R$/100g</th><th></th></tr></thead>
<tbody>
${lista.map((c, i) => `<tr><td class="pos">${i + 1}º</td><td><strong>${esc(nomeCr(c))}</strong><br><small>~${c.doses} doses de 3g · monohidratada pura</small></td><td>${brl(c.preco)}</td><td class="custo">${brl(c.dose3)}</td><td>${brl(c.porGrama * 100)}</td><td>${btnCr(c, 'Comprar →', { pos: i + 1, local: 'tabela' })}</td></tr>`).join('\n')}
</tbody></table></div>
<p class="nota-tab">Preços do Mercado Livre coletados em ${dataBR(ultimaCr)}; podem variar. Todas as creatinas da lista são 100% monohidratada, então comparamos o preço por grama.</p>`;
}
const itemListCr = (lista, nome) => ({
  '@type': 'ItemList', name: nome, itemListOrder: 'https://schema.org/ItemListOrderAscending',
  numberOfItems: Math.min(lista.length, 10),
  itemListElement: lista.slice(0, 10).map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: nomeCr(c) })),
});

// Página /creatina no MESMO padrão visual da home do whey (abas, cards, "ver mais")
const CSS_HOME = fs.readFileSync('index.html', 'utf8').match(/<style>([\s\S]*?)<\/style>/)[1];
function paginaRankingCreatina({ faqs, marcasCr }) {
  const POR_PAG = 5;
  const cards = creatinas.map((c, i) => {
    const pos = i + 1;
    const clase = pos <= 3 ? `pos-${pos}` : 'pos-other';
    const emoji = ['🥇', '🥈', '🥉'][i] || pos;
    return `<div class="card"${i >= POR_PAG ? ' hidden' : ''}><div class="card-pos ${clase}">${emoji}</div>
<div class="card-info"><div class="card-name" style="display:flex;align-items:center;gap:6px;"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(c.nome)} · ${esc(c.marca)} · ${c.peso_g}g</span>${c.nota ? `<span class="nota-ml"><svg viewBox="0 0 24 24"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>${Number(c.nota).toFixed(1)}</span>` : ''}</div>
<div class="card-pills"><span class="pill highlight">100% monohidratada</span><span class="pill">~${c.doses} doses de 3g</span>${c.creapure ? '<span class="pill highlight">Creapure</span>' : ''}</div></div>
<div class="card-bottom-row"><div class="pote-block"><div class="pote-valor">${brl(c.preco)}</div><div class="pote-sub">pote · ${c.peso_g}g</div></div>
<div class="meta-block"><div class="meta-label">por dose 3g</div><div class="meta-custo">${brl(c.dose3)}</div><div class="meta-sub">${brl(c.porGrama * 100)} / 100g</div></div>
${c.link_ml ? `<a href="${esc(c.link_ml)}" target="_blank" rel="noopener sponsored" class="btn-ml" ${dataAttrs(nomeCr(c), c.marca, pos, 'ranking')}>Mercado Livre →</a>` : ''}</div></div>`;
  }).join('\n');
  const restantes = Math.max(0, creatinas.length - POR_PAG);
  const marcasLinks = marcasCr.map(m => `<a href="/creatina/${slug(m)}" class="artigo-card"><div class="artigo-tag">Creatina</div><div class="artigo-titulo">Creatina ${esc(m)}</div><div class="artigo-desc">Preço e posição no ranking</div></a>`).join('\n    ');
  const c1 = creatinas[0];
  const titulo = `Melhor Creatina Custo-Benefício (${MesAno}): Ranking por Preço`;
  const descricao = `Ranking de ${creatinas.length} creatinas monohidratadas pelo preço por dose, com preços atualizados do Mercado Livre. Hoje lidera: ${nomeCr(c1)} a ${brl(c1.dose3)} por dose.`;
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<!-- Gerado automaticamente por gerar.mjs — não edite à mão -->
<script async src="https://www.googletagmanager.com/gtag/js?id=G-V90KSFVZ2G"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-V90KSFVZ2G');</script>
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(titulo)}</title>
<meta name="description" content="${esc(descricao)}">
<link rel="canonical" href="${SITE}/creatina">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon.png">
<meta property="og:title" content="${esc(titulo)}">
<meta property="og:description" content="${esc(descricao)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${SITE}/creatina">
<meta property="og:image" content="${SITE}/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=DM+Sans:wght@400;500;600&display=swap" rel="stylesheet">
<style>${CSS_HOME}
.card[hidden]{display:none}
details.edu-card summary{list-style:none}</style>
${ldScript([faqLD(faqs), itemListCr(creatinas, 'Ranking de creatina custo-benefício')])}
</head>
<body>
<header>
  <a class="logo" href="/"><em>WHEY</em><span>RANK</span></a>
  <div class="last-update"><span class="dot"></span><span>Preços de ${dataBR(ultimaCr)}</span></div>
</header>
<nav class="cat-tabs" aria-label="Categorias">
  <a href="/" class="cat-tab">🥛 Whey Protein</a>
  <a href="/creatina" class="cat-tab ativo" aria-current="page">⚡ Creatina</a>
</nav>
<section class="hero">
  <h1>Qual creatina sai <em>mais barata por dose?</em></h1>
  <p>Ranking por preço por grama de creatina pura — não só o preço do pote. Atualizado automaticamente.</p>
</section>
<section class="section" style="padding-bottom:0">
${respostaRapidaCr(creatinas, 'Qual a melhor creatina custo-benefício?')}
</section>
<section class="section">
  <div class="section-title">RANKING — melhor preço por dose de 3g</div>
  <div class="filtros">
    <span class="filtro-badge">✓ 100% creatina monohidratada</span>
    <span class="filtro-badge">✓ Sem carboidrato ou mistura</span>
    <span class="filtro-badge">✓ Marcas reconhecidas</span>
    <span class="filtro-badge">✓ Preço verificado</span>
  </div>
  <div id="ranking-list" style="display:flex">
${cards}
  </div>
  ${restantes ? `<button id="btn-mais" style="width:100%;padding:12px;background:transparent;border:1px solid #2e2f35;border-radius:12px;color:#7a7c84;font-size:13px;font-family:'DM Sans',sans-serif;cursor:pointer;margin-top:4px;">Ver mais ${Math.min(POR_PAG, restantes)} creatinas</button>` : ''}
</section>
<div class="nota-precos"><div class="nota-precos-inner"><div class="nota-icon">ℹ️</div><div class="nota-texto"><strong>Sobre os preços:</strong> coletados do Mercado Livre várias vezes por dia e podem variar. Como todas são creatina monohidratada pura, comparamos o preço por grama.</div></div></div>
<div class="artigos-section">
  <div class="section-title">CREATINA POR MARCA</div>
  <div class="artigos-grid">
    ${marcasLinks}
  </div>
</div>
<div class="artigos-section faq-home">
  <div class="section-title">PERGUNTAS FREQUENTES</div>
  ${faqs.map(f => `<details class="edu-card" style="margin-bottom:6px;"><summary class="edu-titulo" style="cursor:pointer;">${esc(f.q)}</summary><p class="edu-texto" style="margin-top:8px;">${f.a}</p></details>`).join('\n  ')}
</div>
<footer>
  <p>Preços coletados automaticamente do Mercado Livre.</p>
  <p>Os links são de afiliado — ao comprar, você apoia o site sem pagar nada a mais. 🤝</p>
  <p style="margin-top:6px"><a href="/">Ranking de whey protein</a></p>
</footer>
<script>
(function(){
  var b=document.getElementById('btn-mais'); if(!b) return;
  b.onmouseover=function(){b.style.borderColor='#c8f135';b.style.color='#c8f135';};
  b.onmouseout=function(){b.style.borderColor='#2e2f35';b.style.color='#7a7c84';};
  b.onclick=function(){
    var h=[].slice.call(document.querySelectorAll('#ranking-list .card[hidden]'),0,${POR_PAG});
    h.forEach(function(c){c.hidden=false;});
    if(typeof gtag==='function') gtag('event','ver_mais_creatinas',{event_category:'engajamento'});
    var r=document.querySelectorAll('#ranking-list .card[hidden]').length;
    if(!r) b.remove(); else b.textContent='Ver mais '+Math.min(${POR_PAG},r)+' creatinas';
  };
})();
</script>
${SCRIPT_GA}
</body>
</html>
`;
}

const paginasCr = [];
if (creatinas.length >= 3) {
  const [c1, c2, c3] = creatinas;
  const barata = [...creatinas].sort((a, b) => a.preco - b.preco)[0];
  const creapure = creatinas.filter(c => c.creapure);
  const comuns = creatinas.filter(c => !c.creapure);
  const marcasCr = [...new Set(creatinas.map(c => c.marca))].sort();
  const faqs = [
    { q: 'Qual a melhor creatina custo-benefício?', a: `Hoje é a <strong>${esc(nomeCr(c1))}</strong>: ${brl(c1.preco)} o pote, ou ${brl(c1.dose3)} por dose de 3g. Em seguida vêm ${esc(nomeCr(c2))} e ${esc(nomeCr(c3))}.` },
    { q: 'Qual a creatina mais barata?', a: `O pote mais barato é a ${esc(nomeCr(barata))}, por ${brl(barata.preco)}. Mas compare pelo preço por grama: potes maiores costumam sair mais em conta.` },
    { q: 'Creatina monohidratada é tudo igual?', a: 'A substância é a mesma: creatina monohidratada. O que muda é pureza, controle de qualidade e preço. Por isso comparamos só creatinas 100% monohidratada, sem mistura com carboidratos ou outros ingredientes.' },
    { q: 'Creapure vale a pena?', a: creapure.length && comuns.length ? `Creapure é uma matéria-prima alemã com controle de pureza conhecido. Hoje a creatina Creapure mais barata custa ${brl(Math.min(...creapure.map(c => c.dose3)))} por dose, contra ${brl(comuns[0].dose3)} da monohidratada comum mais barata. Vale se você prioriza a procedência; para a maioria, uma monohidratada de marca estabelecida resolve.` : 'Creapure é uma matéria-prima alemã com controle de pureza conhecido. Costuma custar bem mais por dose que a monohidratada comum.' },
    { q: 'Quanto de creatina tomar por dia?', a: 'A dose mais usada nos estudos é de 3 a 5 g por dia, todos os dias, independente de treino. Se tiver alguma condição de saúde, converse com um médico ou nutricionista antes.' },
  ];
  const url = '/creatina';
  geradas.unshift({ url, curto: 'Melhor creatina custo-benefício', tipo: 'creatina' });
  paginasCr.push(() => ({
    url, arquivo: 'creatina.html',
    html: paginaRankingCreatina({ faqs, marcasCr }),
  }));

  for (const m of marcasCr) {
    const lista = creatinas.filter(c => c.marca === m);
    const melhor = lista[0];
    const pos = creatinas.indexOf(melhor) + 1;
    const u = `/creatina/${slug(m)}`;
    const fq = [
      { q: `A creatina ${m} é boa?`, a: `A ${esc(nomeCr(melhor))} é creatina monohidratada pura, a forma mais estudada. No nosso ranking de preço por grama ela está em ${pos}º lugar entre ${creatinas.length} creatinas.` },
      { q: `Quanto custa a creatina ${m}?`, a: lista.map(c => `${esc(nomeCr(c))}: ${brl(c.preco)} (${brl(c.dose3)} por dose de 3g)`).join('; ') + `, preços de ${dataBR(ultimaCr)}.` },
      { q: `Qual creatina é mais barata que a ${m}?`, a: pos > 1 ? `Hoje a líder do ranking é a ${esc(nomeCr(creatinas[0]))}, a ${brl(creatinas[0].dose3)} por dose, contra ${brl(melhor.dose3)} da ${esc(m)}.` : `Nenhuma: a ${esc(m)} é a creatina com melhor preço por grama hoje.` },
    ];
    geradas.push({ url: u, curto: `Creatina ${m}`, tipo: 'creatina-marca' });
    paginasCr.push(() => ({
      url: u, arquivo: `creatina/${slug(m)}.html`,
      html: pagina({
        url: u, tag: 'Creatina por marca',
        titulo: `Creatina ${m}: Preço e Vale a Pena? (${MesAno})`,
        descricao: `Creatina ${m}: preço atualizado no Mercado Livre, custo por dose e posição no ranking de creatina custo-benefício (${pos}º de ${creatinas.length}).`,
        h1: `Creatina <em>${esc(m)}</em> vale a pena?`,
        corpo: `  <p>A <strong>${esc(nomeCr(melhor))}</strong> está em <strong>${pos}º lugar</strong> no ranking de creatina por preço por grama, entre ${creatinas.length} creatinas monohidratadas puras.</p>
  <div style="margin:20px 0;">${btnCr(melhor, `Ver ${esc(m)} por ${brl(melhor.preco)} no Mercado Livre →`, { pos: 1, local: 'topo' })}</div>
  ${tabelaCr(lista)}
  <h2>Comparada com as líderes</h2>
  ${tabelaCr(creatinas.slice(0, 5))}
  ${faqHTML(fq)}
  ${linksRelacionados(u)}`,
        ld: [faqLD(fq), itemListCr(lista, `Creatina ${m}`)],
      }),
    }));
  }

  // Faixa de preço da creatina
  const ate = creatinas.filter(c => c.preco <= FAIXA_CR);
  if (ate.length >= 3) {
    const u = `/creatina/ate-${FAIXA_CR}-reais`;
    const fq = [
      { q: `Qual a melhor creatina até R$${FAIXA_CR}?`, a: `Pelo preço por grama, hoje é a <strong>${esc(nomeCr(ate[0]))}</strong>: ${brl(ate[0].preco)}, ou ${brl(ate[0].dose3)} por dose de 3g.` },
      { q: `Creatina barata funciona?`, a: 'Sim, desde que seja creatina monohidratada pura de marca estabelecida. A substância é a mesma das mais caras; muda o preço, a embalagem e às vezes a matéria-prima (como a Creapure). Todas desta lista são 100% monohidratada.' },
      { q: `Quanto tempo dura um pote de creatina?`, a: ate.slice(0, 5).map(c => `${esc(nomeCr(c))}: ~${c.doses} dias tomando 3g por dia`).join('; ') + '.' },
    ];
    geradas.push({ url: u, curto: `Creatina até R$${FAIXA_CR}`, tipo: 'creatina-faixa' });
    paginasCr.push(() => ({
      url: u, arquivo: `creatina/ate-${FAIXA_CR}-reais.html`,
      html: pagina({
        url: u, tag: 'Creatina · faixa de preço',
        titulo: `Melhor creatina até R$${FAIXA_CR} (${MesAno}): ranking por preço`,
        descricao: `Hoje a melhor creatina até R$${FAIXA_CR} é a ${nomeCr(ate[0])} (${brl(ate[0].preco)}). ${ate.length} creatinas monohidratadas puras ranqueadas pelo preço por dose, preços do Mercado Livre.`,
        h1: `Melhor creatina <em>até R$${FAIXA_CR}</em>`,
        corpo: `  ${respostaRapidaCr(ate, `Qual a melhor creatina até R$${FAIXA_CR}?`)}
  <p>Só creatinas <strong>100% monohidratada</strong> de marcas conhecidas, que custam até R$${FAIXA_CR} no Mercado Livre, ordenadas pelo preço por dose de 3g.</p>
  ${tabelaCr(ate)}
  ${faqHTML(fq)}
  <p><a href="/creatina">Ver o ranking completo de creatina →</a></p>
  ${linksRelacionados(u)}`,
        ld: [faqLD(fq), itemListCr(ate, `Melhor creatina até R$${FAIXA_CR}`)],
      }),
    }));
  }
}
fs.rmSync('creatina', { recursive: true, force: true });
fs.rmSync('creatina.html', { force: true });
if (paginasCr.length) fs.mkdirSync('creatina');
for (const p of paginasCr) { const { arquivo, html } = p(); fs.writeFileSync(arquivo, html); }

// ── Home ───────────────────────────────────────────────────
{
  let html = fs.readFileSync('index.html', 'utf8');
  const top = todos.slice(0, 10);
  const cards = top.map((w, i) => {
    const pos = i + 1;
    const clase = pos <= 3 ? `pos-${pos}` : 'pos-other';
    const emoji = ['🥇', '🥈', '🥉'][i] || pos;
    return `<div class="card"><div class="card-pos ${clase}">${emoji}</div>
<div class="card-info"><div class="card-name">${esc(w.nome)} · ${esc(w.marca)}${w.sabor ? ' · ' + esc(w.sabor) : ''}</div>
<div class="card-pills">${w.perc < 50 ? `<span class="pill" style="border-color:rgba(255,92,92,.4);color:#ff5c5c;background:rgba(255,92,92,.07)">⚠ ${w.perc}% prot · muito carboidrato</span>` : `<span class="pill highlight">${w.perc}% prot</span>`}<span class="pill">${w.prot_por_dose}g / ${w.dose_g}g dose</span><span class="pill">${w.num_doses} doses</span></div></div>
<div class="card-bottom-row"><div class="pote-block"><div class="pote-valor">${brl(w.preco)}</div><div class="pote-sub">pacote · ${w.peso_g}g</div></div>
<div class="meta-block"><div class="meta-label">p/ ${META}g prot</div><div class="meta-custo">${brl(w.custo)}</div></div>
${w.link_ml ? `<a href="${esc(w.link_ml)}" target="_blank" rel="noopener sponsored" class="btn-ml" ${dataAttrs(nomeProd(w), w.marca, pos, 'ranking')}>Mercado Livre →</a>` : ''}</div></div>`;
  }).join('\n');
  html = substituir(html, 'RANKING', `<div class="skeleton-wrap" id="skeleton" style="display:none"></div>
<div id="ranking-list" style="display:flex">
${cards}
</div>`);

  if (html.includes('<!-- GERADO:RESPOSTA -->')) html = substituir(html, 'RESPOSTA', respostaRapida(frescos, 'Qual o whey com melhor custo-benefício hoje?'));

  const barato = [...frescos].sort((a, b) => a.preco - b.preco)[0];
  const faqs = [
    { q: 'Qual o whey com melhor custo-benefício hoje?', a: `Pelo custo real de proteína, hoje é o <strong>${esc(nomeProd(frescos[0]))}</strong>: ${brl(frescos[0].preco)} o pote, ${brl(frescos[0].custo)} para cada ${META}g de proteína. Em seguida vêm ${esc(nomeProd(frescos[1]))} e ${esc(nomeProd(frescos[2]))}.` },
    { q: 'Qual o whey protein mais barato?', a: `O pote mais barato do ranking é o <strong>${esc(nomeProd(barato))}</strong>, por ${brl(barato.preco)} (${barato.peso_g}g). Mas pote mais barato nem sempre é proteína mais barata: compare pelo custo por grama.` },
    { q: 'Como o ranking é calculado?', a: `Dividimos o preço do pote pelo número de doses e ajustamos pela proteína de cada dose, chegando no custo para ${META}g de proteína. Os preços vêm do Mercado Livre e são atualizados automaticamente várias vezes por dia.` },
    { q: 'Quais wheys entram no ranking?', a: 'Somente wheys 100% proteína do soro do leite, sem blend com soja, de marcas reconhecidas no mercado brasileiro.' },
  ];
  html = substituir(html, 'FAQ', `<div class="artigos-section faq-home">
  <div class="section-title">PERGUNTAS FREQUENTES</div>
  ${faqs.map(f => `<details class="edu-card" style="margin-bottom:6px;"><summary class="edu-titulo" style="cursor:pointer;">${esc(f.q)}</summary><p class="edu-texto" style="margin-top:8px;">${f.a}</p></details>`).join('\n  ')}
</div>`);

  const info = {
    marca: ['Marca', g => 'Melhor whey ' + g.curto.replace('Whey ', ''), 'Preço e custo real de cada sabor'],
    faixa: ['Faixa de preço', g => g.curto, 'Os melhores para gastar pouco'],
    kg: ['Pote grande', g => g.curto, 'Potes de 1kg pelo custo real de proteína'],
    'creatina-faixa': ['Creatina', g => g.curto, 'As melhores para gastar pouco'],
    vs: ['Comparativo', g => g.curto, 'Qual compensa mais hoje'],
    creatina: ['Novo · Creatina', g => g.curto, 'Ranking por preço por grama de creatina pura'],
    'creatina-marca': ['Creatina', g => g.curto, 'Preço e posição no ranking'],
  };
  html = substituir(html, 'LINKS', `<div class="artigos-section">
  <div class="section-title">COMPARE POR MARCA, PREÇO E MARCA VS MARCA</div>
  <div class="artigos-grid">
    ${geradas.filter(g => g.tipo !== 'creatina-marca').map(g => `<a href="${g.url}" class="artigo-card"><div class="artigo-tag">${info[g.tipo][0]}</div><div class="artigo-titulo">${esc(info[g.tipo][1](g))}</div><div class="artigo-desc">${info[g.tipo][2]}</div></a>`).join('\n    ')}
  </div>
</div>`);

  html = substituir(html, 'LDJSON', ldScript([
    { '@type': 'WebSite', name: 'WheyRank', url: SITE + '/' },
    itemListLD(frescos, 'Ranking de whey protein por custo-benefício'),
    faqLD(faqs),
  ]));
  fs.writeFileSync('index.html', html);
}

// ── Bloco dinâmico do artigo "whey importado" (consulta com mais impressões no Search Console) ──
const IMPORTADAS = ['Optimum Nutrition', 'Dymatize', 'MuscleTech'];
function dadosImportado() {
  const imp = frescos.filter(w => IMPORTADAS.includes(w.marca));
  const nac = frescos.filter(w => !IMPORTADAS.includes(w.marca));
  if (!imp.length || !nac.length) return null;
  const bi = imp[0], bn = nac[0];
  return { imp, nac, bi, bn, vezes: (bi.custo / bn.custo).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) };
}
// Título/descrição do artigo com o número do dia: no Search Console a busca "whey importado"
// tem muitas impressões e nenhum clique; um título com a resposta concreta tende a ser mais clicado.
function metaImportado(html) {
  const d = dadosImportado();
  if (!d) return html;
  const titulo = `Whey importado vale a pena? Hoje custa ${d.vezes}x mais por proteína que o nacional`;
  const desc = `Em ${dataBR(ultimaColeta)}, o importado mais em conta (${d.bi.marca}, ${brl(d.bi.preco)}) sai ${d.vezes}x mais caro por grama de proteína que o melhor nacional (${d.bn.marca}, ${brl(d.bn.preco)}). Tabela atualizada todo dia com preços do Mercado Livre.`;
  return html
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(titulo)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(desc)}">`)
    .replace(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${esc(titulo)}">`)
    .replace(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${esc(desc)}">`);
}
function blocoImportado() {
  const d = dadosImportado();
  if (!d) return '';
  const { imp, nac, bi, bn, vezes } = d;
  const faqs = [
    { q: 'Whey importado vale a pena?', a: `Pelo custo de proteína, hoje não: o importado mais em conta (${esc(nomeProd(bi))}) sai a ${brl(bi.custo)} por ${META}g de proteína, ${vezes}x o melhor nacional (${esc(nomeProd(bn))}, ${brl(bn.custo)}). Vale para quem precisa de certificação antidoping ou acha o importado em promoção.` },
    { q: 'Qual o melhor whey importado?', a: `Entre os importados que acompanhamos, o melhor custo-benefício hoje é o <strong>${esc(nomeProd(bi))}</strong>: ${brl(bi.preco)} o pote, ${bi.prot_por_dose}g de proteína por dose de ${bi.dose_g}g.` },
    { q: 'Whey importado é melhor que o nacional?', a: 'Não necessariamente. Proteína do soro do leite é a mesma; a diferença está no preço (impostos e frete) e nas certificações internacionais. Um nacional de marca estabelecida com a mesma proteína por dose entrega o mesmo resultado.' },
    { q: 'Como evitar whey importado falsificado?', a: 'Compre de lojas oficiais ou do anúncio principal do catálogo do Mercado Livre, confira lote e validade e desconfie de preço muito abaixo da média.' },
  ];
  return `<h2>Preço hoje: whey importado vs nacional</h2>
  <p>Comparação atualizada automaticamente com os preços do Mercado Livre de ${dataBR(ultimaColeta)}. Hoje o importado mais em conta custa <strong>${vezes}x mais por grama de proteína</strong> que o melhor nacional.</p>
  <h3>Importados</h3>
  ${tabela(imp)}
  <h3>Melhores nacionais</h3>
  ${tabela(nac.slice(0, 5))}
  ${faqHTML(faqs)}
  ${ldScript([faqLD(faqs), itemListLD([...imp, ...nac.slice(0, 5)], 'Whey importado vs nacional')])}`;
}
const CSS_TABELA = `<style>
.tabela-wrap{overflow-x:auto;margin:16px 0 6px}.tabela{width:100%;border-collapse:collapse;font-size:13px}
.tabela th{text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.5px;color:#7a7c84;padding:6px 8px;border-bottom:1px solid #2e2f35}
.tabela td{padding:9px 8px;border-bottom:1px solid #2e2f35;color:#7a7c84;vertical-align:middle}.tabela td strong{color:#e8e9ec}
.tabela td.pos{font-family:'Bebas Neue',sans-serif;font-size:18px;color:#c8f135}.tabela td.custo{color:#c8f135;font-weight:700;white-space:nowrap}
.tabela .btn-ml{display:inline-block;font-size:11px;font-weight:700;padding:6px 12px;border-radius:6px;text-decoration:none;background:#ffe600;color:#111;white-space:nowrap}
.nota-tab{font-size:11px}h3{font-size:15px;color:#e8e9ec;margin:18px 0 6px}
</style>`;

// ── Artigos: Top 3 ─────────────────────────────────────────
const artigos = fs.readdirSync('artigos').filter(f => f.endsWith('.html'));
for (const f of artigos) {
  const p = path.join('artigos', f);
  let html = fs.readFileSync(p, 'utf8');
  if (!html.includes('<!-- GERADO:TOP3 -->')) html = html.replace('<div class="cta-box">', '<!-- GERADO:TOP3 -->\n<!-- /GERADO:TOP3 -->\n\n  <div class="cta-box">');
  html = substituir(html, 'TOP3', top3Box(frescos));
  if (html.includes('<!-- GERADO:IMPORTADO -->')) html = metaImportado(substituir(html, 'IMPORTADO', CSS_TABELA + blocoImportado()));
  if (html.includes('<!-- GERADO:DATA -->')) html = substituir(html, 'DATA', `Atualizado em ${dataBR(ultimaColeta)} · 6 min de leitura`);
  fs.writeFileSync(p, html);
}

// ── Sitemap ────────────────────────────────────────────────
{
  const urls = [
    { loc: '/', freq: 'daily', pri: '1.0' },
    ...geradas.map(g => ({ loc: g.url, freq: 'daily', pri: '0.8' })),
    ...artigos.map(f => ({ loc: '/artigos/' + f.replace('.html', ''), freq: 'weekly', pri: '0.7' })),
  ];
  const anterior = fs.existsSync('sitemap.xml') ? fs.readFileSync('sitemap.xml', 'utf8') : '';
  fs.writeFileSync('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(u => `  <url><loc>${SITE}${u.loc}</loc><lastmod>${hojeISO}</lastmod><changefreq>${u.freq}</changefreq><priority>${u.pri}</priority></url>`).join('\n')}
</urlset>
`);

  // IndexNow (Bing, Yandex etc.; a busca do ChatGPT usa o índice do Bing): avisa uma vez por dia,
  // na primeira execução do dia no GitHub Actions, que as páginas mudaram.
  const primeiraDoDia = !anterior.includes(`<lastmod>${hojeISO}</lastmod>`);
  if (process.env.GITHUB_ACTIONS && primeiraDoDia) {
    try {
      const r = await fetch('https://api.indexnow.org/indexnow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ host: new URL(SITE).host, key: INDEXNOW_KEY, keyLocation: `${SITE}/${INDEXNOW_KEY}.txt`, urlList: urls.map(u => SITE + u.loc) }),
      });
      console.log('IndexNow HTTP', r.status);
    } catch (e) { console.log('IndexNow falhou (ignorado):', e.message); }
  }
}

// ── llms.txt: resumo do site para assistentes de IA, com as respostas do dia ──
{
  const linha = g => `- [${g.curto}](${SITE}${g.url})`;
  const porTipo = t => geradas.filter(g => g.tipo === t).map(linha).join('\n');
  const c1 = creatinas[0];
  const faixasTxt = FAIXAS.map(F => {
    const l = frescos.filter(w => w.preco <= F);
    return l.length ? `- Melhor whey até R$${F}: ${nomeProd(l[0])} (${l[0].peso_g}g), ${brl(l[0].preco)}, ${brl(l[0].custo)} por ${META}g de proteína — ${SITE}/whey/ate-${F}-reais` : '';
  }).filter(Boolean).join('\n');
  fs.writeFileSync('llms.txt', `# WheyRank

> Ranking de whey protein e creatina vendidos no Mercado Livre, ordenado pelo custo real por grama de proteína (não pelo preço do pote). Preços coletados automaticamente várias vezes por dia. Só entram wheys 100% proteína do soro do leite (sem soja), de marcas conhecidas, com ficha técnica conferida; e creatinas 100% monohidratada.

Atualizado em ${dataBR(ultimaColeta)}. Custo para ${META}g de proteína = preço do pote ÷ nº de doses × (${META}g ÷ proteína por dose).

## Respostas de hoje
- Whey com melhor custo-benefício: ${nomeProd(frescos[0])} (${frescos[0].peso_g}g), ${brl(frescos[0].preco)}, ${brl(frescos[0].custo)} por ${META}g de proteína — ${SITE}/
${faixasTxt}
${c1 ? `- Creatina com melhor custo-benefício: ${nomeCr(c1)}, ${brl(c1.preco)}, ${brl(c1.dose3)} por dose de 3g — ${SITE}/creatina` : ''}

## Rankings
- [Ranking geral de whey](${SITE}/)
${porTipo('faixa')}
${porTipo('kg')}
${porTipo('creatina')}
${porTipo('creatina-faixa')}

## Por marca
${porTipo('marca')}
${porTipo('creatina-marca')}

## Comparativos
${porTipo('vs')}

## Guias
${artigos.map(f => `- ${SITE}/artigos/${f.replace('.html', '')}`).join('\n')}
`.replace(/\n{3,}/g, '\n\n'));
}

console.log(`OK: ${todos.length} produtos (${frescos.length} com preço recente), ${paginas.length} páginas em /whey, ${artigos.length} artigos atualizados.`);
