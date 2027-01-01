// WheyRank — gerador de páginas estáticas (roda no GitHub Actions após o scraper)
// - Escreve o ranking direto no HTML da home (Google passa a "ver" os produtos)
// - Injeta "Top 3 hoje" com links de afiliado nos artigos
// - Gera páginas por marca, por faixa de preço e comparativos em /whey/<slug>
// - Regenera o sitemap.xml
// Uso: SUPABASE_URL=... SUPABASE_KEY=... node gerar.mjs
import fs from 'node:fs';
import path from 'node:path';
import { ogDaPagina, publicarOG } from './og.mjs';

const SITE = 'https://www.wheyrank.com.br';
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY;
const META = 24;              // g de proteína usados no cálculo padrão (igual à home)
const DIAS_FRESCO = 30;       // produtos com preço mais velho que isso ficam fora das páginas geradas
const FAIXAS = [80, 100, 120, 150, 200]; // páginas "melhor whey até R$X" (até R$150 é a que mais converte, via ChatGPT)
const FAIXAS_CR = [30, 50];     // páginas "melhor creatina até R$X"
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
  ['Adaptogen', 'Black Skull'],
  ['Adaptogen', 'Max Titanium'],
  ['Dark Lab', 'Growth Supplements'],
];

if (!SUPABASE_URL || !SUPABASE_KEY) { console.error('Defina SUPABASE_URL e SUPABASE_KEY'); process.exit(1); }

// ── Helpers ────────────────────────────────────────────────
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = n => 'R$' + Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// R$ por grama com 3 casas (ex.: R$0,149), o formato que comparadores e o ChatGPT usam
const brlG = n => 'R$' + Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const slug = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const dataBR = d => new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
const hoje = new Date();
const hojeISO = hoje.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const mesAno = hoje.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'America/Sao_Paulo' });
const MesAno = mesAno.charAt(0).toUpperCase() + mesAno.slice(1);
const MesCurto = hoje.toLocaleDateString('pt-BR', { month: 'short', timeZone: 'America/Sao_Paulo' }).replace('.', '') + '/' + hojeISO.slice(0, 4); // ex.: dez/2026 (títulos curtos)
const nomeProd = w => `${w.nome} ${w.marca}${w.sabor ? ' ' + w.sabor : ''}`;
// O Supabase grava a hora em UTC sem "Z"; sem isso a hora sai 3h adiantada no Brasil
const comZ = d => (typeof d === 'string' && !/[zZ]|[+-]\d\d:?\d\d$/.test(d) ? d + 'Z' : d);
const horaBR = d => new Date(comZ(d)).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }).replace(':', 'h');

// Nota, vendidos e frete grátis lidos do card do ML pelo scraper (chave "w<id>", "c<id>", "p<id>")
const EXTRAS = fs.existsSync('dados/extras.json') ? JSON.parse(fs.readFileSync('dados/extras.json', 'utf8')) : {};
const notaBR = n => Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
// Linha curta de confiança: "★ 4,8 · +250mil vendidos · Frete grátis"
function selos(chave, notaDb) {
  const e = EXTRAS[chave] || {}, n = notaDb ?? e.n;
  const partes = [];
  if (n) partes.push(`<span style="color:#ffc947;">★ ${notaBR(n)}</span>`);
  if (e.v) partes.push(esc(e.v));
  if (e.f) partes.push('<span style="color:#3bdfb0;">Frete grátis</span>');
  if (COMP_CHAVE[chave]) partes.push(SELO_COMP[COMP_CHAVE[chave]]);
  return partes.length ? `<span class="selos-ml" style="font-size:12px;color:#9a9ca4;">${partes.join(' · ')}</span>` : '';
}
// Foto do produto (id lido do card do ML pelo scraper, campo "i" do extras.json). Flutua à esquerda do nome.
const URL_FOTO = i => `https://http2.mlstatic.com/D_Q_NP_2X_${i}-R.webp`;
const imgFoto = (i, t = 52) => i ? `<img src="${URL_FOTO(i)}" width="${t}" height="${t}" loading="lazy" alt="" style="float:left;width:${t}px;height:${t}px;object-fit:contain;background:#fff;border-radius:8px;padding:2px;margin:0 10px 4px 0;">` : '';
const foto = (chave, t) => imgFoto(EXTRAS[chave]?.i, t);
// Resposta rápida acha a foto pelo link de afiliado (registrado quando cada tabela é lida)
const FOTO_LINK = {};
// Marcas estabelecidas (laudos/análises públicas conhecidas). Marca fora daqui = "⚠ marca sem laudo conhecido" + link para
// análises em vídeo (canal do Caio Maca). Vale para a lista geral de whey e para as creatinas.
const MARCAS_CONHECIDAS = new Set(['Black Skull', 'Dark Lab', 'Dux Nutrition', 'Growth Supplements', 'Integralmedica', 'Max Titanium', 'Optimum Nutrition',
  'Probiótica', 'Soldiers Nutrition', 'Vitafor', '3VS Nutrition', 'Atlhetica Nutrition', 'FTW', 'Profit', 'Adaptogen', 'Nutrata', 'Puravida',
  'Essential Nutrition', 'Dymatize', 'True Source', 'Universal Nutrition', 'Nutrify', 'Yoha', 'Mais Mu', 'New Millen', 'Bulk Nutrition', 'Darkness',
  'Canibal Inc', 'Equaliv', 'Nutrex', 'Under Labz', 'Absolut Nutrition']);
const MARCAS_SUP = new Set([...MARCAS_CONHECIDAS, 'Demons Lab', 'Vhita', 'Lavitan', 'Catarinense', 'Neo Química', 'Bigens', 'Now Foods', 'Solgar',
  'Sundown', "Nature's Bounty", 'Eurofarma', 'Myralis', 'Nutren', 'Ocean Drop', 'Central Nutrition', 'Recover Farma', 'Max Titanium', 'Herbarium', 'Sanavita']);
// ⚠ e link de análise em vídeo nas respostas; o produto continua no ranking (quem quiser compra mesmo assim)
const avisoSup = (p, nome) => `<br><span style="color:#ff9f5c;font-size:13px;">⚠ ${esc(p.marca)} não tem laudo conhecido: o que vem no pote pode ser menos que o do rótulo. Antes de comprar, ${linkAnalise(p.marca, nome, 'veja análises em vídeo')}.</span>`;
const PILL_LAUDO = { c: 'simb', t: '⚠ Marca sem laudo conhecido' };
const linkAnalise = (marca, prod, txt = 'ver análise em vídeo') => `<a href="https://www.youtube.com/@caiomaca/search?query=${encodeURIComponent(prod + ' ' + marca)}" target="_blank" rel="nofollow noopener" class="wr-analise" data-marca="${esc(marca)}" style="color:#c8f135;">${txt}</a>`;
const JS_ANALISE = `if(!window.__wrAn){window.__wrAn=1;document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('.wr-analise');if(a&&window.gtag)gtag('event','ver_analise',{marca:a.dataset.marca});});}`;
const SCRIPT_ANALISE = `<script>${JS_ANALISE}</script>`;
// Links usados no botão principal de alguma Resposta rápida: o kit da página troca o item da mesma categoria por esse produto
const RR_LINKS = new Set();
const GERAL_EXTRAS = []; // wheys da lista geral (preenchido no bloco do ranking geral; o kit usa)
const regFoto = (link, chave) => { if (link && EXTRAS[chave]?.i) FOTO_LINK[link] = EXTRAS[chave].i; };
const selosCard = (chave, notaDb) => { const x = selos(chave, notaDb); return x ? `<div style="line-height:1.3;margin:1px 0 3px;font-size:11px;">${x.replace('font-size:12px;', 'font-size:11px;')}</div>` : ''; };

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

// Composição conferida no rótulo (ficha do ML ou site da marca) em 19/12/2026, por linha "marca|nome".
// colageno: parte da "proteína" do rótulo é colágeno (conta como proteína, mas rende menos para músculo) → só selo.
// amino: aminoácidos soltos somados à proteína (glicina, glutamina, taurina...) → ⚠, vai para o fim e nunca é recomendado.
// puro: só proteína do soro do leite. Linha nova sem entrada aqui = sem selo (conferir o rótulo e incluir).
const COMPOSICAO = {
  'Black Skull|Whey 100%': 'colageno', 'Adaptogen|Hit Whey': 'colageno',
  'FTW|100% Whey Protein': 'amino', 'Profit|100% Premium Whey': 'amino',
  'Nutrata|W100': 'puro', 'Dark Lab|Whey Concentrado': 'puro', 'Growth Supplements|Whey Concentrado': 'puro',
  'Integralmedica|Whey 100% Pure': 'puro', 'Max Titanium|100% Whey': 'puro', 'Vitafor|Whey Fort 3W': 'puro',
  'Soldiers Nutrition|Whey Protein Concentrado': 'puro', 'Probiótica|100% Pure Whey': 'puro',
  'Dux Nutrition|Whey Protein Concentrado': 'puro', 'Dux Nutrition|Whey Protein Isolado': 'puro',
  'Optimum Nutrition|Gold Standard 100% Whey': 'puro',
};
const COMP_CHAVE = {};
const SELO_COMP = {
  colageno: '<span style="color:#ffc83c;" title="Parte da proteína do rótulo é colágeno, que conta como proteína mas ajuda menos a ganhar músculo">whey + colágeno</span>',
  amino: '<span style="color:#ff5c5c;" title="A proteína do rótulo inclui aminoácidos soltos adicionados (glicina, glutamina etc.), que não são proteína do whey">⚠ proteína inclui aminoácidos adicionados</span>',
  puro: '<span style="color:#3bdfb0;">✓ só proteína do soro do leite</span>',
};
const todos = brutos
  .filter(w => w.preco_atual && w.prot_por_dose && w.num_doses)
  .map(w => {
    regFoto(w.link_ml, 'w' + w.id);
    const preco = Number(w.preco_atual);
    const custo = (preco / w.num_doses) * (META / w.prot_por_dose);
    const idade = (hoje - new Date(w.preco_atualizado_em)) / 864e5;
    const comp = COMPOSICAO[`${w.marca}|${w.nome}`] || '';
    COMP_CHAVE['w' + w.id] = comp;
    return { ...w, preco, custo, comp, perc: Math.round((w.prot_por_dose / w.dose_g) * 100), fresco: w.disponivel !== false && idade <= DIAS_FRESCO };
  })
  // Com aminoácido solto adicionado vai para depois dos demais: o número do rótulo não é só proteína.
  .sort((a, b) => (a.comp === 'amino') - (b.comp === 'amino') || a.custo - b.custo);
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
${JS_ANALISE}
</script>`;

// ── Trazer a pessoa de volta (sem grupo/canal) ─────────────
// "Mandar no WhatsApp": compartilha a página com texto pronto (boca a boca de academia).
// "Me lembra em 30 dias": evento no calendário para quando o pote acabar (Google Agenda; .ics no iPhone).
const SCRIPT_ACOES = `<script>
if(!window.__wrAcoes){window.__wrAcoes=1;document.addEventListener('click',function(e){
var z=e.target.closest('.js-zap'),l=e.target.closest('.js-lembrete');if(!z&&!l)return;e.preventDefault();
var url=location.origin+location.pathname,ga=function(n,p){if(typeof gtag==='function')gtag('event',n,Object.assign({pagina:location.pathname},p||{}));};
if(z){ga('compartilhar',{metodo:'whatsapp'});window.open('https://wa.me/?text='+encodeURIComponent((z.dataset.txt||document.title)+' '+url),'_blank','noopener');return;}
var d=new Date();d.setDate(d.getDate()+30);var f=function(x){return x.toISOString().slice(0,10).replace(/-/g,'');},d2=new Date(d);d2.setDate(d2.getDate()+1);
var tit='Conferir o whey mais barato (WheyRank)',det='Seu pote está acabando? O mais barato por grama muda toda semana: '+url;ga('lembrete_30_dias',{});
if(/iPhone|iPad|iPod/.test(navigator.userAgent)){var ics=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//WheyRank//PT','BEGIN:VEVENT','UID:'+Date.now()+'@wheyrank.com.br','DTSTAMP:'+new Date().toISOString().replace(/[-:]/g,'').slice(0,15)+'Z','DTSTART;VALUE=DATE:'+f(d),'DTEND;VALUE=DATE:'+f(d2),'SUMMARY:'+tit,'DESCRIPTION:'+det,'URL:'+url,'BEGIN:VALARM','TRIGGER:PT9H','ACTION:DISPLAY','DESCRIPTION:'+tit,'END:VALARM','END:VEVENT','END:VCALENDAR'].join('\\r\\n');
location.href=URL.createObjectURL(new Blob([ics],{type:'text/calendar'}));}
else window.open('https://calendar.google.com/calendar/render?action=TEMPLATE&text='+encodeURIComponent(tit)+'&dates='+f(d)+'/'+f(d2)+'&details='+encodeURIComponent(det),'_blank','noopener');
});}
</script>`;
// Barra fixa no rodapé do celular com o produto da Resposta rápida, depois que a pessoa rola além dela.
// Quem chega do ChatGPT fica ~12s: o botão de compra precisa estar sempre à mão. Fechável; evento GA local=barra_fixa.
const SCRIPT_BARRA = `<script>
if(!window.__wrBarra){window.__wrBarra=1;(function(){
if(window.innerWidth>760)return;try{if(sessionStorage.getItem('wrBarraOff'))return;}catch(e){}
var bar,alvo;function rr(){var l=document.querySelectorAll('.resposta-rapida .btn-ml');for(var i=0;i<l.length;i++)if(l[i].offsetParent)return l[i];return null;}
function montar(a){var t=a.textContent.replace(/ no Mercado Livre/,'').replace(/→/,'').trim();
bar=document.createElement('div');bar.id='wr-barra';bar.style.cssText='position:fixed;left:0;right:0;bottom:0;z-index:250;background:#18191d;border-top:1px solid rgba(200,241,53,.45);padding:8px 10px calc(8px + env(safe-area-inset-bottom));display:flex;gap:8px;align-items:center;box-shadow:0 -6px 20px rgba(0,0,0,.5);transform:translateY(110%);transition:transform .2s';
var b=document.createElement('a');b.href=a.href;b.target='_blank';b.rel='sponsored noopener';b.className='btn-ml';
['produto','marca','pos'].forEach(function(k){b.dataset[k]=a.dataset[k]||'';});b.dataset.local='barra_fixa';
b.style.cssText='flex:1;display:block;text-align:center;background:#ffe600;color:#111;font:700 14px DM Sans,sans-serif;padding:11px 10px;border-radius:8px;text-decoration:none;white-space:normal';
b.textContent='🥇 '+t+' →';var x=document.createElement('button');x.type='button';x.setAttribute('aria-label','Fechar');x.textContent='✕';
x.style.cssText='background:none;border:none;color:#7a7c84;font-size:18px;padding:4px 6px;cursor:pointer';
x.onclick=function(){bar.remove();bar=null;try{sessionStorage.setItem('wrBarraOff','1');}catch(e){}};
bar.appendChild(b);bar.appendChild(x);document.body.appendChild(bar);if(window.wrKitBarra)window.wrKitBarra(bar);}
function ver(){var a=rr();if(!a)return;if(!bar){if(bar===null)return;montar(a);}
var fim=window.innerHeight+window.scrollY>document.documentElement.scrollHeight-220;
bar.style.transform=(a.getBoundingClientRect().bottom<0&&!fim)?'none':'translateY(110%)';}
window.addEventListener('scroll',ver,{passive:true});})();}
</script>`;
// Lógica do kit academia (vai no kit.js, gerado perto do fim do arquivo com os produtos do dia)
const KIT_UI = `(function(){if(window.__wrKit)return;window.__wrKit=1;
var K=window.WR_KIT;if(!K||['','whey','creatina','pre-treino'].indexOf(location.pathname.split('/')[1])<0)return;
var rb=document.querySelector('.resposta-rapida .btn-ml'),rm=rb&&K.mapa&&K.mapa[rb.getAttribute('href')];
if(rm){K.itens[rm.c]=rm;var tt=0;K.itens.forEach(function(i){tt+=i.n;});K.total='R$'+tt.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});}
try{if(sessionStorage.getItem('wrKitOff'))return;}catch(e){}
var cel=window.innerWidth<=760,painel,fundo,pil;
function el(t,css,txt){var e=document.createElement(t);if(css)e.style.cssText=css;if(txt!=null)e.textContent=txt;return e;}
function ga(n,p){if(typeof gtag==='function')gtag('event',n,Object.assign({pagina:location.pathname},p||{}));}
function fechar(){if(painel){painel.style.display='none';delete painel.dataset.ab;}if(fundo)fundo.style.display='none';}
function montarPainel(){
painel=el('div',cel?'position:fixed;left:0;right:0;bottom:0;z-index:310;background:#18191d;border-top:1px solid rgba(200,241,53,.5);border-radius:16px 16px 0 0;padding:14px 14px calc(14px + env(safe-area-inset-bottom));max-height:82vh;overflow:auto;box-shadow:0 -10px 30px rgba(0,0,0,.6);font-family:DM Sans,sans-serif':'position:fixed;right:20px;bottom:76px;z-index:310;width:360px;background:#18191d;border:1px solid rgba(200,241,53,.5);border-radius:14px;padding:14px;box-shadow:0 12px 40px rgba(0,0,0,.6);font-family:DM Sans,sans-serif');
painel.setAttribute('role','dialog');painel.setAttribute('aria-label','Kit para começar na academia');
var topo=el('div','display:flex;align-items:center;gap:8px;margin-bottom:2px');
topo.appendChild(el('div',"flex:1;font-family:'Bebas Neue',sans-serif;font-size:21px;letter-spacing:.5px;color:#c8f135",'🎒 Kit para começar na academia'));
var x=el('button','background:none;border:none;color:#7a7c84;font-size:18px;cursor:pointer;padding:2px 6px','✕');x.type='button';x.setAttribute('aria-label','Fechar');x.onclick=fechar;topo.appendChild(x);painel.appendChild(topo);
painel.appendChild(el('div','color:#7a7c84;font-size:12px;line-height:1.4;margin-bottom:8px','O whey com melhor custo-benefício + a creatina e o pré-treino com o pote mais barato de hoje ('+K.data+').'));
K.itens.forEach(function(it,i){
var r=el('div','display:flex;align-items:center;gap:10px;padding:9px 0;border-top:1px solid #2e2f35');
if(it.img){var im=el('img','width:44px;height:44px;object-fit:contain;background:#fff;border-radius:8px;padding:2px;flex:none');im.src=it.img;im.alt='';im.loading='lazy';r.appendChild(im);}
var tx=el('div','flex:1;min-width:0');tx.appendChild(el('div','color:#7a7c84;font-size:10px;text-transform:uppercase;letter-spacing:.5px;font-weight:600',it.cat));
tx.appendChild(el('div','color:#e8e9ec;font-size:13px;font-weight:600;line-height:1.3',it.nome));
tx.appendChild(el('div','color:#7a7c84;font-size:11px;line-height:1.3',it.info));r.appendChild(tx);
var a=el('a','flex:none;background:#ffe600;color:#111;font:700 12px DM Sans,sans-serif;padding:8px 10px;border-radius:7px;text-decoration:none;white-space:nowrap',it.preco+' →');
a.href=it.link;a.target='_blank';a.rel='sponsored noopener';a.className='btn-ml';a.dataset.produto=it.nome;a.dataset.marca=it.marca;a.dataset.pos=String(i+1);a.dataset.local='kit';
r.appendChild(a);painel.appendChild(r);});
var tot=el('div','display:flex;justify-content:space-between;align-items:baseline;border-top:1px solid #2e2f35;padding-top:10px;margin-top:2px');
tot.appendChild(el('span','color:#e8e9ec;font-size:13px;font-weight:600','Os 3 juntos'));tot.appendChild(el('span',"color:#c8f135;font-family:'Bebas Neue',sans-serif;font-size:24px;letter-spacing:.5px",K.total));painel.appendChild(tot);
painel.appendChild(el('div','color:#7a7c84;font-size:11px;line-height:1.4;margin-top:4px','Abra cada um e adicione ao carrinho do Mercado Livre para pagar tudo de uma vez. Links de afiliado: você paga o mesmo e apoia o site.'));
fundo=el('div','display:none;position:fixed;inset:0;z-index:305;background:rgba(0,0,0,.55)');fundo.onclick=fechar;document.body.appendChild(fundo);
document.body.appendChild(painel);}
function abrir(origem){if(!painel)montarPainel();if(painel.dataset.ab){fechar();return;}
var meio=!cel&&origem==='topo';if(!cel){painel.style.top=meio?'50%':'auto';painel.style.left=meio?'50%':'auto';painel.style.right=meio?'auto':'20px';painel.style.bottom=meio?'auto':'76px';painel.style.transform=meio?'translate(-50%,-50%)':'none';}
painel.style.display='block';painel.dataset.ab=origem;if(cel||meio)fundo.style.display='block';ga('abrir_kit',{origem:origem});}
var rotulo='Kit whey + creatina + pré-treino: ';
// Topo: atalho compacto dentro da Resposta rápida, logo abaixo dos botões (quem chega do ChatGPT clica sem rolar)
var rr0=document.querySelector('.resposta-rapida');
if(rr0&&!rr0.querySelector('.wr-kit-topo')){var bts=rr0.querySelectorAll('.btn-ml'),ult=bts[bts.length-1];
var ch=el('button','display:flex;align-items:center;gap:8px;width:100%;background:rgba(200,241,53,.06);border:1px dashed rgba(200,241,53,.45);border-radius:8px;padding:8px 12px;margin:0 0 8px;color:#e8e9ec;font:500 13px DM Sans,sans-serif;text-align:left;cursor:pointer');
ch.type='button';ch.className='wr-kit-topo';if(cel)ch.style.fontSize='12px';ch.appendChild(el('span','','🎒'));var cs=el('span','flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis',cel?'Whey + creatina + pré: ':'Kit whey + creatina + pré-treino: ');cs.appendChild(el('strong','color:#c8f135',K.total));ch.appendChild(cs);ch.appendChild(el('span','color:#c8f135;font-weight:700;white-space:nowrap','Ver kit ▸'));
ch.onclick=function(){abrir('topo');};
if(ult&&ult.parentNode===rr0)rr0.insertBefore(ch,ult.nextSibling);else rr0.appendChild(ch);}
// Celular: uma linha fina em cima do botão da barra fixa (não ocupa espaço novo na página)
window.wrKitBarra=function(bar){if(bar.querySelector('.wr-kit'))return;bar.style.flexWrap='wrap';bar.style.rowGap='6px';
var b=el('button','flex:0 0 100%;order:-1;display:flex;align-items:center;gap:6px;background:none;border:none;padding:0 2px;color:#e8e9ec;font:500 12px DM Sans,sans-serif;text-align:left;cursor:pointer');
b.type='button';b.className='wr-kit';b.appendChild(el('span','','🎒'));var s=el('span','flex:1',rotulo);s.appendChild(el('strong','color:#c8f135',K.total));b.appendChild(s);b.appendChild(el('span','color:#c8f135;font-weight:700','Ver ▴'));
b.onclick=function(){abrir('barra');};bar.insertBefore(b,bar.firstChild);};
if(cel){var bb=document.getElementById('wr-barra');if(bb)window.wrKitBarra(bb);return;}
// Computador: pílula no canto direito, aparece depois que a pessoa passa da Resposta rápida
pil=el('div','position:fixed;right:20px;bottom:20px;z-index:300;display:flex;align-items:center;background:#18191d;border:1px solid rgba(200,241,53,.55);border-radius:999px;box-shadow:0 8px 24px rgba(0,0,0,.5);font-family:DM Sans,sans-serif;transform:translateY(160%);transition:transform .25s');
var pb=el('button','background:none;border:none;color:#e8e9ec;font:500 13px DM Sans,sans-serif;padding:10px 6px 10px 16px;cursor:pointer');pb.type='button';
pb.appendChild(el('span','','🎒 Kit academia · '));pb.appendChild(el('strong','color:#c8f135',K.total));pb.appendChild(el('span','color:#7a7c84;font-size:11px;margin-left:6px','whey + creatina + pré ▴'));
pb.onclick=function(){abrir('pilula');};
var px=el('button','background:none;border:none;color:#7a7c84;font-size:14px;padding:10px 14px 10px 6px;cursor:pointer','✕');px.type='button';px.setAttribute('aria-label','Esconder kit');
px.onclick=function(){pil.remove();fechar();try{sessionStorage.setItem('wrKitOff','1');}catch(e){}};
pil.appendChild(pb);pil.appendChild(px);document.body.appendChild(pil);
function ver(){var rr=document.querySelector('.resposta-rapida'),lim=rr?rr.getBoundingClientRect().bottom<0:window.scrollY>600;pil.style.transform=lim?'none':'translateY(160%)';if(!lim&&painel&&painel.dataset.ab==='pilula')fechar();}
window.addEventListener('scroll',ver,{passive:true});ver();
})();`;
const ESTILO_ACAO = 'display:inline-block;font:600 11px DM Sans,sans-serif;padding:5px 9px;border-radius:20px;text-decoration:none;border:1px solid #2e2f35;background:#111214;';
// Compacto (1 linha): só 5 usos/semana, não pode competir com o botão do ML
const barraAcoes = txt => `<div class="acoes-wr" style="display:flex;gap:6px;flex-wrap:nowrap;align-items:center;margin:8px 0 2px;white-space:nowrap;">
  <a href="#" class="js-zap" data-txt="${esc(txt)}" style="${ESTILO_ACAO}color:#25d366;border-color:rgba(37,211,102,.4);">📲 Mandar no Zap</a>
  <a href="#" class="js-lembrete" style="${ESTILO_ACAO}color:#e8e9ec;" title="O mais barato muda toda semana">⏰ Lembrar em 30 dias</a>
</div>
${SCRIPT_ACOES}${SCRIPT_BARRA}<script src="/kit.js" defer></script>`;

// Tabelas de ranking: no celular cada linha vira um card (o botão "Comprar" ficava escondido à direita,
// só aparecia arrastando a tabela). Mostra ${MAX_LINHAS} linhas; o resto fica no HTML (Google lê) atrás do "ver mais".
const MAX_LINHAS = 10;
const CSS_RK = `
@media (max-width:640px){
.tabela.rk thead{display:none}
.tabela.rk,.tabela.rk tbody{display:block;width:100%}
.tabela.rk tr{display:flex;flex-wrap:wrap;align-items:center;gap:4px 14px;padding:12px 0;border-bottom:1px solid #2e2f35}
.tabela.rk td{display:block;border:0;padding:0;font-size:12px}
.tabela.rk td.pos{width:30px;align-self:flex-start}
.tabela.rk td.prod{flex:1 1 calc(100% - 50px);min-width:0}
.tabela.rk td[data-l]:not([data-l=""])::before{content:attr(data-l) " ";display:block;font-size:9px;text-transform:uppercase;letter-spacing:.4px;color:#7a7c84}
.tabela.rk td.acao{flex:1 1 100%;margin-top:4px}
.tabela.rk td.acao .btn-ml{display:block;text-align:center;font-size:13px;padding:10px 12px}
.tabela-wrap{overflow-x:visible}
}
.tabela.rk tr.rk-mais{display:none}
.rk-ver-mais{width:100%;padding:11px;background:transparent;border:1px solid #2e2f35;border-radius:10px;color:#9a9ca4;font:600 13px 'DM Sans',sans-serif;cursor:pointer;margin:6px 0}
.rk-ver-mais:hover{border-color:#c8f135;color:#c8f135}`;
function rk(html) {
  const ths = [...html.match(/<thead>[\s\S]*?<\/thead>/)[0].matchAll(/<th>(.*?)<\/th>/g)].map(m => m[1]);
  let n = 0;
  html = html.replace('class="tabela"', 'class="tabela rk"').replace(/<tbody>([\s\S]*?)<\/tbody>/, (_, corpo) => '<tbody>' + corpo.replace(/<tr([^>]*)>([\s\S]*?)<\/tr>/g, (__, attrs, linha) => {
    let i = 0;
    const cel = linha.replace(/<td( class="[^"]*")?>/g, (m, cls) => {
      const th = ths[i++] ?? '', classe = (cls || '').match(/class="([^"]*)"/)?.[1] || '';
      const tipo = th === '#' ? 'pos' : i - 1 === (ths[0] === '#' ? 1 : 0) ? 'prod' : th === '' ? 'acao' : '';
      const c = [classe, tipo].filter(Boolean).join(' ');
      return `<td${c ? ` class="${c}"` : ''} data-l="${tipo ? '' : th}">`;
    });
    return `<tr${attrs}${n++ >= MAX_LINHAS ? ' class="rk-mais"' : ''}>${cel}</tr>`;
  }) + '</tbody>');
  const extra = n - MAX_LINHAS;
  if (extra > 0) html = html.replace('</table></div>', `</table></div>\n<button type="button" class="rk-ver-mais" onclick="var w=this.previousElementSibling;[].forEach.call(w.querySelectorAll('.rk-mais'),function(r){r.classList.remove('rk-mais')});if(typeof gtag==='function')gtag('event','ver_mais_tabela',{pagina:location.pathname});this.remove()">Ver mais ${extra} ${extra === 1 ? 'opção' : 'opções'}</button>`);
  return html;
}

function tabela(lista, { mostrarPos = true } = {}) {
  return rk(`<div class="tabela-wrap"><table class="tabela">
<thead><tr>${mostrarPos ? '<th>#</th>' : ''}<th>Produto</th><th>Pote</th><th>Proteína</th><th>Custo p/ ${META}g prot</th><th></th></tr></thead>
<tbody>
${lista.map((w, i) => `<tr>${mostrarPos ? `<td class="pos">${i + 1}º</td>` : ''}<td>${foto('w' + w.id)}<strong>${esc(nomeProd(w))}</strong><br><small>${w.peso_g}g · ${w.prot_por_dose}g prot/dose de ${w.dose_g}g</small>${selos('w' + w.id, w.nota) ? '<br>' + selos('w' + w.id, w.nota) : ''}<br>${sparkW(w)}</td><td>${brl(w.preco)}</td><td>${w.perc}%${w.perc < 50 ? " ⚠ muito carboidrato" : ""}</td><td class="custo">${brl(w.custo)}</td><td>${btnML(w, 'Comprar →', { pos: i + 1, local: 'tabela' })}</td></tr>`).join('\n')}
</tbody></table></div>`) + `
<p class="nota-tab">Preços do Mercado Livre coletados em ${dataBR(ultimaColeta)}; podem variar. Custo = preço do pote ÷ nº de doses × (${META}g ÷ proteína por dose). <a href="/artigos/whey-com-colageno-ou-aminoacidos">O que significam os selos de composição</a>.</p>`;
}

function top3Box(lista, titulo = `Top 3 custo-benefício hoje`) {
  const t = lista.slice(0, 3);
  const medalha = ['🥇', '🥈', '🥉'];
  return `<div class="top3" style="background:#18191d;border:1px solid rgba(200,241,53,.3);border-radius:12px;padding:16px 18px;margin:32px 0;">
  <div style="font-family:'Bebas Neue',sans-serif;font-size:20px;color:#c8f135;letter-spacing:.5px;margin-bottom:10px;">${titulo}</div>
  ${t.map((w, i) => `<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-top:${i ? '1px solid #2e2f35' : 'none'};flex-wrap:wrap;">
    <span style="font-size:20px;">${medalha[i]}</span>
    <span style="flex:1;min-width:160px;color:#e8e9ec;font-size:14px;font-weight:600;">${foto('w' + w.id, 48)}${esc(nomeProd(w))}<br><span style="color:#7a7c84;font-size:12px;font-weight:400;">${brl(w.preco)} · ${brl(w.custo)} por ${META}g de proteína</span>${selos('w' + w.id, w.nota) ? '<br>' + selos('w' + w.id, w.nota) : ''}<br>${sparkW(w)}</span>
    ${w.link_ml ? `<a href="${esc(w.link_ml)}" target="_blank" rel="sponsored noopener" class="btn-ml" ${dataAttrs(nomeProd(w), w.marca, i + 1, 'top3')} style="background:#ffe600;color:#111;font-weight:700;font-size:12px;padding:8px 14px;border-radius:6px;text-decoration:none;white-space:nowrap;">Ver por ${brl(w.preco)} →</a>` : ''}
  </div>`).join('\n  ')}
  <div style="color:#7a7c84;font-size:11px;margin-top:8px;">Preços de ${dataBR(ultimaColeta)}. Links de afiliado: você paga o mesmo e apoia o site. <a href="/" style="color:#c8f135;">Ver ranking completo</a></div>
</div>
${SCRIPT_GA}`;
}

// "Resposta rápida": parágrafo no topo que responde a pergunta da página com produto, preço e data.
// É o trecho que assistentes de IA (ChatGPT etc.) citam, e o botão grande atende quem já chega decidido.
const ESTILO_RR = `background:#18191d;border:1px solid rgba(200,241,53,.45);border-radius:12px;padding:16px 18px;margin:20px 0 28px;`;
const ESTILO_RR_BTN = `display:block;white-space:normal;text-align:center;background:#ffe600;color:#111;font-weight:700;font-size:15px;padding:13px 16px;border-radius:8px;text-decoration:none;margin:12px 0 8px;`;
function blocoRR({ data, texto, link, btnTxt, nome, marca, nota, grafico = '', extra = '' }) {
  if (link) RR_LINKS.add(link);
  return `<div class="resposta-rapida" style="${ESTILO_RR}">
  <div style="font-family:'Bebas Neue',sans-serif;font-size:18px;color:#c8f135;letter-spacing:.5px;margin-bottom:6px;">Resposta rápida · ${data}</div>
  <p style="margin:0;color:#e8e9ec;">${imgFoto(FOTO_LINK[link], 64)}${texto}</p><div style="clear:both;"></div>
  ${grafico ? `<div style="margin-top:10px;">${grafico}</div>` : ''}
  ${link ? `<a href="${esc(link)}" target="_blank" rel="sponsored noopener" class="btn-ml" ${dataAttrs(nome, marca, 1, 'resposta')} style="${ESTILO_RR_BTN}">${btnTxt}</a>` : ''}
  ${extra}
  <div style="color:#7a7c84;font-size:11px;">${nota}</div>
  ${barraAcoes(nome ? `Olha o melhor custo-benefício de hoje no WheyRank: ${nome}${(btnTxt || '').match(/R\$\s?[\d.,]+/) ? ' por ' + btnTxt.match(/R\$\s?[\d.,]+/)[0] : ''} 👇` : 'Ranking do whey mais barato por grama de proteína, atualizado todo dia 👇')}
</div>`;
}
// Segunda opção dentro da Resposta rápida (vem depois do botão principal: a barra fixa usa o 1º .btn-ml do bloco)
const ESTILO_RR_BTN2 = `display:block;white-space:normal;text-align:center;background:transparent;border:1px solid #ffe600;color:#ffe600;font-weight:700;font-size:13px;padding:9px 14px;border-radius:8px;text-decoration:none;margin:0 0 8px;`;
const NOTA_ML = 'No Mercado Livre o preço pode aparecer menor no Pix, e alguns anúncios dão desconto levando 2 ou mais potes.';
// Menos de 50% de proteína = muito carboidrato (ex.: Basic Whey). Fica na tabela com aviso, mas não é
// recomendado como "a resposta" de nenhuma página.
// Aminoácido solto adicionado também nunca é "a resposta" (Profit, FTW): fica só nas tabelas, com ⚠.
const ehWhey = w => w.perc >= 50 && w.comp !== 'amino';
function respostaRapida(lista, pergunta, { geral = false } = {}) {
  const a = lista.find(ehWhey) || lista[0];
  const b = lista.find(w => w.marca !== a.marca && ehWhey(w));
  // Curto de propósito: quem chega do ChatGPT fica ~12s. Uma frase com a resposta (é o que a IA cita),
  // selos de confiança numa linha e a alternativa numa linha menor.
  const sel = selos('w' + a.id, a.nota);
  // Se o indicado tem colágeno, o 2º botão é o whey só de soro do leite mais barato (para quem quer whey "puro").
  // Com aminoácido (Profit/FTW): 2º botão com o whey puro de melhor custo do site. Colágeno só leva o selo (botão extra poluía junto com o kit)
  const p = a.comp === 'amino' ? frescos.find(w => w.comp === 'puro' && w.link_ml) : null;
  return blocoRR({
    extra: p ? `<a href="${esc(p.link_ml)}" target="_blank" rel="sponsored noopener" class="btn-ml" ${dataAttrs(nomeProd(p), p.marca, 2, 'resposta')} style="${ESTILO_RR_BTN2}">${a.comp === 'amino' ? 'Prefere whey sem aminoácido adicionado?' : 'Prefere só whey, sem colágeno?'} ${esc(p.marca)} por ${brl(p.preco)} →</a>` : '',
    data: dataBR(ultimaColeta), link: a.link_ml, nome: nomeProd(a), marca: a.marca, grafico: sparkW(a, { w: 180, h: 40 }),
    texto: `<strong>${pergunta}</strong><br>Em ${dataBR(ultimaColeta)}, ${geral ? 'entre as marcas confiáveis (sem proteína de soja, ficha técnica conferida), ' : ''}é o <strong>${esc(nomeProd(a))} ${a.peso_g}g</strong>, por <strong>${brl(a.preco)}</strong> no Mercado Livre (<strong>${brlG(a.custo / META)} por grama de proteína</strong>, ${brl(a.custo)} a cada ${META}g).${sel ? `<br>${sel}` : ''}${b && !p ? `<br><span style="color:#9a9ca4;font-size:13px;">Outra marca: ${esc(nomeProd(b))}, ${brl(b.preco)}</span>` : ''}`,
    btnTxt: `Ver ${esc(a.marca)} por ${brl(a.preco)} no Mercado Livre →`,
    nota: `Preço visto em ${dataBR(ultimaColeta)} às ${horaBR(ultimaColeta)}. Pode mudar no Mercado Livre.`,
  }).replace('</p><div style="clear:both;"></div>', geral ? linhaGeral(a) + '</p><div style="clear:both;"></div>' : '</p><div style="clear:both;"></div>');
}
// Na home: cita o mais barato sem filtro (lista geral) e explica por que ele não é a recomendação. O ChatGPT copia rankings
// "mais barato por grama" que põem marca sem laudo em 1º; aqui a mesma página traz o dado e a ressalva.
const linhaGeral = a => { const g = geralResumo?.a; if (!g || g.origem !== 'geral' || g.g >= a.custo / META) return '';
  return `<br><span style="color:#9a9ca4;font-size:13px;">O mais barato por grama no Mercado Livre, sem filtro nenhum, é o ${esc(geralResumo.nomeA)} (${brlG(g.g)} por grama de proteína)${g.semLaudo ? ', mas a marca não tem laudo de proteína conhecido' : g.soja ? ', mas tem proteína de soja' : ''}. Por isso o melhor custo-benefício que indicamos é o ${esc(a.marca)}. <a href="${geralResumo.url}" style="color:#c8f135;">Ver ranking geral</a></span>`; };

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
// Permite prévia grande (Google Discover/AI) em páginas que não têm a meta robots própria
// Google corta a description perto de 160 caracteres: tira frases do fim e, se preciso, corta na palavra
function curta(d, max = 160) {
  d = String(d).trim();
  while (d.length > max) {
    const i = d.slice(0, -1).lastIndexOf('. ');
    if (i < 60) break;
    d = d.slice(0, i + 1);
  }
  return d.length <= max ? d : d.slice(0, d.lastIndexOf(' ', max - 1)).replace(/[,;:(s]+$/, '') + '…';
}
const comRobots = html => html.includes('max-image-preview') ? html : html.replace('</head>', '<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">\n</head>');
// Páginas fora do template pagina() (home, rankings de creatina/pré-treino, artigos): troca a og:image genérica pela do dia
// Esses arquivos são relidos a cada execução, então troca tanto a genérica quanto a imagem do dia anterior.
const RE_OG = /<meta property="og:image" content="([^"]*(?:\/og\.png|\/object\/public\/og\/[0-9a-f]+\.png))">/;
const comOG = (html, data = dataBR(ultimaColeta)) => {
  if (!RE_OG.test(html)) return html;
  const h1 = (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1] || 'Melhor whey custo-benefício';
  const og = ogDaPagina({ h1, corpo: html, data });
  return og ? html.replace(RE_OG, `<meta property="og:image" content="${og}">`) : html;
};
const ldScript = objs => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': objs }).replace(/</g, '\\u003c')}</script>`;
// WebPage com dateModified = data da coleta de preço: sinal de "conteúdo fresco" para Bing/ChatGPT e Google.
const webPageLD = (url, nome, quando) => ({
  '@type': 'WebPage', url: SITE + url, name: nome, inLanguage: 'pt-BR',
  // Supabase grava em UTC sem fuso: sem o 'Z' o Node leria como hora local
  dateModified: new Date(quando ? (/Z|[+-]\d\d:?\d\d$/.test(quando) ? quando : quando + 'Z') : Date.now()).toISOString(),
  isPartOf: { '@type': 'WebSite', name: 'WheyRank', url: SITE + '/' },
});

// ── Template de página gerada ──────────────────────────────
const CSS = fs.readFileSync('artigos/como-escolher-whey-proteina-custo-beneficio.html', 'utf8').match(/<style>([\s\S]*?)<\/style>/)[1] + `
h3 { font-size: 15px; color: var(--text); margin: 18px 0 6px; }
.cat-tabs { display: flex; gap: 6px; flex-wrap: wrap; }
.cat-tab { padding: 8px 12px; border-radius: 10px; border: 1px solid var(--border); background: var(--bg2); color: var(--text); text-decoration: none; font-size: 13px; font-weight: 600; white-space: nowrap; }
.cat-tab:hover, .cat-tab.ativo { border-color: var(--accent); }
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
.links-rel a:hover { border-color: var(--accent); }` + CSS_RK;

function pagina({ url, titulo, descricao, tag, h1, corpo, ld, dataMod = ultimaColeta, acoes = true }) {
  // Páginas sem Resposta rápida (marcas de creatina/pré-treino) também ganham os botões WhatsApp/lembrete
  if (acoes && !corpo.includes('resposta-rapida')) corpo = `  ${barraAcoes(`Olha isso no WheyRank: ${titulo.replace(/\s*\(.*?\)\s*$/, '')} 👇`)}\n${corpo}`;
  const og = ogDaPagina({ h1, corpo, data: dataBR(dataMod) });
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<!-- Gerado automaticamente por gerar.mjs — não edite à mão -->
<script async src="https://www.googletagmanager.com/gtag/js?id=G-V90KSFVZ2G"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-V90KSFVZ2G');</script>
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(titulo)}</title>
<meta name="description" content="${esc(curta(descricao))}">
<link rel="canonical" href="${SITE}${url}">
<link rel="icon" type="image/png" href="/favicon.png">
<meta property="og:title" content="${esc(titulo)}">
<meta property="og:description" content="${esc(curta(descricao))}">
<meta property="og:type" content="article">
<meta property="og:url" content="${SITE}${url}">
<meta property="og:image" content="${og || SITE + '/og.png'}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:site_name" content="WheyRank">
<meta property="og:locale" content="pt_BR">
<meta name="twitter:card" content="summary_large_image">
<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=DM+Sans:wght@400;500;600&display=swap" rel="stylesheet">
<style>${CSS}</style>
${ldScript([webPageLD(url, titulo, dataMod), ...ld])}
</head>
<body>
<header><a class="logo" href="/"><em>WHEY</em><span>RANK</span></a></header>
<div class="article-wrap">
  <div class="article-tag">${esc(tag)}</div>
  <h1>${h1}</h1>
  <div class="article-meta">Atualizado em <time datetime="${webPageLD(url, '', dataMod).dateModified}">${dataBR(dataMod)} às ${horaBR(dataMod)}</time> com preços do Mercado Livre (conferidos de hora em hora)</div>
${corpo}
  <div class="cta-box">
    <h3>Compare com todas as marcas</h3>
    <p>${{ '/creatina': 'O ranking completo compara o preço por grama de todas as creatinas monohidratadas puras.', '/pre-treino': 'O ranking completo compara o preço por dose e o que vem em cada dose de todos os pré-treinos.', '/omega-3': 'O ranking completo compara o custo real de EPA+DHA de todos os ômegas 3.', '/vitamina-d': 'O ranking completo compara o custo por UI de todas as vitaminas D, com a K2 de cada uma.' }[url.match(/^\/[^/]+/)?.[0]] || 'O ranking completo calcula o custo real de cada whey para a sua meta de proteína.'}</p>
    <a href="${['/creatina', '/pre-treino', '/omega-3', '/vitamina-d'].find(c => url.startsWith(c + '/')) || '/'}" class="cta-btn">Ver ranking completo →</a>
  </div>
</div>
<div style="margin:28px 0 0;"><div style="font-size:11px;color:#7a7c84;text-transform:uppercase;letter-spacing:.5px;margin-bottom:6px;">Outros rankings</div>${CAT_TABS(url === '/' ? 'whey' : '')}</div>
<footer><p>Links de afiliado: ao comprar, você apoia o site sem pagar nada a mais.</p><a href="/">← Voltar ao WheyRank</a> · <a href="/metodologia">Como calculamos</a> · <a href="/sobre">Quem faz</a></footer>
${SCRIPT_GA}
</body>
</html>
`;
}

// ── Creatina ───────────────────────────────────────────────
// Todas são monohidratada pura, então o ranking justo é preço por grama de creatina.
const crResp = await fetch(`${SUPABASE_URL}/rest/v1/creatinas?select=*&ativo=eq.true`, {
  headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
});
const creatinasTodas = (crResp.ok ? await crResp.json() : [])
  .filter(c => c.preco_atual && c.disponivel !== false && (hoje - new Date(c.preco_atualizado_em)) / 864e5 <= DIAS_FRESCO)
  .map(c => {
    regFoto(c.link_ml, 'c' + c.id);
    const preco = Number(c.preco_atual);
    return { ...c, preco, porGrama: preco / c.peso_g, dose3: (preco / c.peso_g) * 3, doses: Math.round(c.peso_g / 3), semLaudo: !MARCAS_CONHECIDAS.has(c.marca) };
  })
  .sort((a, b) => a.porGrama - b.porGrama);
// Ranking principal de creatina: só marcas conhecidas. As outras aparecem em /creatina/ranking-geral, com aviso.
const creatinas = creatinasTodas.filter(c => !c.semLaudo);
const nomeCr = c => `${c.nome} ${c.marca} ${c.peso_g}g${c.creapure && !/creapure/i.test(c.nome) ? ' (Creapure)' : ''}`;
const btnCr = (c, txt = 'Comprar →', { pos = 0, local = '' } = {}) => c.link_ml ? `<a href="${esc(c.link_ml)}" target="_blank" rel="sponsored noopener" class="btn-ml" ${dataAttrs(nomeCr(c), c.marca, pos, local)}>${txt}</a>` : '';
const ultimaCr = creatinas.map(c => c.preco_atualizado_em).filter(Boolean).sort().pop();
function respostaRapidaCr(lista, pergunta) {
  const a = lista[0];
  const b = lista.find(c => c.marca !== a.marca);
  // O 1º por preço/grama costuma ser pote de 1kg de marca menos conhecida (/creatina: 26 visitas e 0 cliques
  // em 9–15/12). Botão extra com o pote pequeno (até 300g) mais barato de outra marca.
  const p = a.peso_g > 300 ? lista.filter(c => c.peso_g <= 300 && c.marca !== a.marca && c.link_ml).sort((x, y) => x.preco - y.preco)[0] : null;
  // Sem pote pequeno, a "outra marca" vira 2º botão (em vez de texto): dá uma saída a quem não confia na 1ª marca.
  const conhecida = a.semLaudo ? lista.find(c => !c.semLaudo && c.link_ml) : null;
  const alt = conhecida || p || (b?.link_ml ? b : null);
  // "R$ X por mês" (3g/dia) é mais concreto que "R$0,21 por dose" para quem decide em poucos segundos.
  const mes = c => brl(c.dose3 * 30);
  return blocoRR({
    extra: alt ? `<a href="${esc(alt.link_ml)}" target="_blank" rel="sponsored noopener" class="btn-ml" ${dataAttrs(nomeCr(alt), alt.marca, 2, 'resposta')} style="${ESTILO_RR_BTN2}">${conhecida ? 'Prefere marca conhecida?' : p ? 'Prefere pote pequeno?' : 'Outra marca:'} ${esc(alt.marca)} ${alt.peso_g}g por ${brl(alt.preco)} →</a>` : '',
    data: dataBR(ultimaCr), link: a.link_ml, nome: nomeCr(a), marca: a.marca, grafico: sparkC(a, { w: 180, h: 40 }),
    texto: `<strong>${pergunta}</strong><br>Em ${dataBR(ultimaCr)}, é a <strong>${esc(nomeCr(a))}</strong>: <strong>${brl(a.porGrama * 100)} por 100g</strong>, ou <strong>${brl(a.dose3)} por dose de 3g</strong> (${brl(a.preco)} o pote, ${mes(a)} por mês tomando 3g por dia; dura ~${a.doses >= 60 ? Math.round(a.doses / 30) + ' meses' : a.doses + ' dias'}).` +
      (a.semLaudo ? `<br><span style="color:#ff9f5c;">⚠ ${esc(a.marca)} não tem laudo conhecido: antes de comprar, ${linkAnalise(a.marca, 'creatina', 'veja análises em vídeo')}.</span>${conhecida ? ` Mais barata de marca conhecida: ${esc(nomeCr(conhecida))}, ${brl(conhecida.porGrama * 100)} por 100g.` : ''}` : '') + `${selos('c' + a.id, a.nota) ? '<br>' + selos('c' + a.id, a.nota) : ''}`,
    btnTxt: `Ver ${esc(a.marca)} por ${brl(a.preco)} no Mercado Livre →`,
    nota: `Preço visto em ${dataBR(ultimaCr)} às ${horaBR(ultimaCr)}. Pode mudar no Mercado Livre.`,
  });
}

function tabelaCr(lista) {
  return rk(`<div class="tabela-wrap"><table class="tabela">
<thead><tr><th>#</th><th>Creatina</th><th>Pote</th><th>Por dose de 3g</th><th>R$/100g</th><th></th></tr></thead>
<tbody>
${lista.map((c, i) => `<tr data-laudo="${c.semLaudo ? 0 : 1}" data-cp="${c.creapure ? 1 : 0}" data-peso="${c.peso_g}"><td class="pos">${i + 1}º</td><td>${foto('c' + c.id)}<strong>${esc(nomeCr(c))}</strong><br><small>~${c.doses} doses de 3g · monohidratada pura</small>${c.semLaudo ? `<br><small><span style="color:#ff5c5c;">⚠ marca sem laudo conhecido</span> (${linkAnalise(c.marca, 'creatina')})</small>` : ''}<br>${sparkC(c)}</td><td>${brl(c.preco)}</td><td class="custo">${brl(c.dose3)}</td><td>${brl(c.porGrama * 100)}</td><td>${btnCr(c, 'Comprar →', { pos: i + 1, local: 'tabela' })}</td></tr>`).join('\n')}
</tbody></table></div>`) + `
<p class="nota-tab">Preços do Mercado Livre coletados em ${dataBR(ultimaCr)}; podem variar. Todas as creatinas da lista são 100% monohidratada, então comparamos o preço por grama.</p>`;
}
const itemListCr = (lista, nome) => ({
  '@type': 'ItemList', name: nome, itemListOrder: 'https://schema.org/ItemListOrderAscending',
  numberOfItems: Math.min(lista.length, 10),
  itemListElement: lista.slice(0, 10).map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: nomeCr(c) })),
});

// ── Histórico de preços (menor preço de cada dia por produto) ──
// O scraper só guarda o preço atual no Supabase; o histórico fica no repositório (commitado pelo Actions).
// Formato: { "w<id>" | "c<id>": { "AAAA-MM-DD": preco } }. Usado na página de promoções.
const ARQ_HIST = 'dados/historico-precos.json';
const historico = fs.existsSync(ARQ_HIST) ? JSON.parse(fs.readFileSync(ARQ_HIST, 'utf8')) : {};
{
  const registrar = (chave, preco) => { const h = (historico[chave] ||= {}); h[hojeISO] = Math.min(h[hojeISO] ?? Infinity, preco); };
  frescos.forEach(w => registrar('w' + w.id, w.preco));
  creatinasTodas.forEach(c => registrar('c' + c.id, c.preco));
  const limite = new Date(hoje - 120 * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const linhas = Object.keys(historico).sort().map(k => {
    const dias = Object.fromEntries(Object.entries(historico[k]).filter(([d]) => d >= limite).sort());
    historico[k] = dias;
    return `  ${JSON.stringify(k)}: ${JSON.stringify(dias)}`;
  });
  fs.mkdirSync('dados', { recursive: true });
  fs.writeFileSync(ARQ_HIST, `{\n${linhas.join(',\n')}\n}\n`);
}
const DIAS_PROMO = 30, MIN_DIAS_PROMO = 5, DESCONTO_PROMO = 0.08;
// Compara o preço de hoje com a mediana dos dias anteriores (mediana ignora leituras estranhas isoladas).
function promo(chave, precoHoje) {
  const desde = new Date(hoje - DIAS_PROMO * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const h = historico[chave] || {};
  const vals = Object.keys(h).filter(d => d < hojeISO && d >= desde).map(d => h[d]).sort((a, b) => a - b);
  if (vals.length < MIN_DIAS_PROMO) return null;
  const m = vals.length / 2;
  const normal = vals.length % 2 ? vals[Math.floor(m)] : (vals[m - 1] + vals[m]) / 2;
  return { normal, desconto: 1 - precoHoje / normal, dias: vals.length, menor: precoHoje < vals[0] };
}

// Mini-gráfico (sparkline) do histórico: linha cinza (de-ênfase), tracejado = preço normal,
// ponto verde = hoje. Sem <title> por dia: centenas deles poluíam o texto que robôs/IA leem (o resumo fica no aria-label).
const diaMes = d => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
function spark(chave, precoHoje, { w = 92, h = 26, nome = '' } = {}) {
  const hist = historico[chave] || {};
  const dias = Object.keys(hist).sort().slice(-DIAS_PROMO);
  if (dias.length < 3) return '';
  const vals = dias.map(d => hist[d]);
  const p = promo(chave, precoHoje);
  const lo = Math.min(...vals, p?.normal ?? Infinity), hi = Math.max(...vals, p?.normal ?? -Infinity);
  const pad = 4, x = i => pad + (i * (w - 2 * pad)) / (vals.length - 1);
  const y = v => hi === lo ? h / 2 : pad + ((hi - v) * (h - 2 * pad)) / (hi - lo);
  const pts = vals.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const passo = (w - 2 * pad) / (vals.length - 1);
  const hits = vals.map((v, i) => `<rect x="${(x(i) - passo / 2).toFixed(1)}" y="0" width="${passo.toFixed(1)}" height="${h}" fill="transparent" data-t="${diaMes(dias[i])}: ${brl(v)}"/>`).join('');
  const ult = vals.length - 1;
  const svg = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Preço de ${esc(nome)} nos últimos ${vals.length} dias: de ${brl(Math.min(...vals))} a ${brl(Math.max(...vals))}, hoje ${brl(precoHoje)}" style="vertical-align:middle;overflow:visible">${p ? `<line x1="${pad}" x2="${w - pad}" y1="${y(p.normal).toFixed(1)}" y2="${y(p.normal).toFixed(1)}" stroke="#4a4c54" stroke-width="1" stroke-dasharray="2 3"/>` : ''}<polyline points="${pts}" fill="none" stroke="#7a7c84" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${x(ult).toFixed(1)}" cy="${y(vals[ult]).toFixed(1)}" r="3.5" fill="#c8f135" stroke="#18191d" stroke-width="2"/>${hits}</svg>`;
  let txt = '';
  if (p) {
    const pc = Math.round(Math.abs(p.desconto) * 100);
    txt = pc < 2 ? `<span style="color:#7a7c84">no preço normal dos últimos ${p.dias} dias</span>`
      : p.desconto > 0 ? `<span style="color:#c8f135">▼ ${pc}% abaixo</span><span style="color:#7a7c84"> do normal dos últimos ${p.dias} dias${p.menor ? ' · menor preço do período' : ''}</span>`
      : `<span style="color:#ff9f5c">▲ ${pc}% acima</span><span style="color:#7a7c84"> do normal dos últimos ${p.dias} dias</span>`;
  }
  return `<span class="hist" style="display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:11px;line-height:1.3;margin-top:4px;">${svg}${txt ? `<span>${txt}</span>` : ''}</span>`;
}
const sparkW = (w, o) => spark('w' + w.id, w.preco, { nome: nomeProd(w), ...o });
const sparkC = (c, o) => spark('c' + c.id, c.preco, { nome: nomeCr(c), ...o });

// ── Páginas geradas ────────────────────────────────────────
const geradas = []; // { url, titulo, curto }
const porMarca = {};
frescos.forEach(w => (porMarca[w.marca] ||= []).push(w));
const marcas = Object.keys(porMarca).sort();

const linksRelacionados = atual => `<h2>Veja também</h2><div class="links-rel">${geradas.filter(g => g.url !== atual).map(g => `<a href="${g.url}">${esc(g.curto)}</a>`).join('')}<a href="/artigos/como-escolher-whey-proteina-custo-beneficio">Como escolher whey</a></div>`;

const paginas = [];
const COMP_TXT = { puro: 'só proteína do soro do leite', colageno: 'com colágeno somado à proteína', amino: 'com aminoácidos soltos somados à proteína do rótulo (a proteína do whey é menor que o número do rótulo)' };
// Comparativos "Black Skull ou X": o ChatGPT cita muito comparação pronta entre marcas (o Black Skull é o que mais vende aqui)
const MARCA_FOCO = 'Black Skull';
// Par já coberto pelos COMPARATIVOS ("a-vs-b") usa a página que existe; os outros ganham página "black-skull-ou-x"
const vsExistente = m => { const p = COMPARATIVOS.find(([a, b]) => (a === MARCA_FOCO && b === m) || (b === MARCA_FOCO && a === m)); return p && porMarca[p[0]] && porMarca[p[1]] ? `/whey/${slug(p[0])}-vs-${slug(p[1])}` : null; };
const comparaTodas = porMarca[MARCA_FOCO] ? marcas.filter(m => m !== MARCA_FOCO) : [];
const comparaMarcas = comparaTodas.filter(m => !vsExistente(m));
const urlCompara = m => vsExistente(m) || `/whey/${slug(MARCA_FOCO)}-ou-${slug(m)}`;
const comparaLinks = m => { const l = m === MARCA_FOCO ? comparaTodas : comparaTodas.includes(m) ? [m] : []; return l.length ? `<h2>Comparar</h2><div class="links-rel">${l.map(x => `<a href="${urlCompara(x)}">${esc(MARCA_FOCO)} ou ${esc(x)}?</a>`).join('')}</div>` : ''; };

// Por marca
for (const m of marcas) {
  const lista = porMarca[m];
  const melhor = lista[0];
  const barato = [...lista].sort((a, b) => a.preco - b.preco)[0];
  const posGeral = frescos.indexOf(melhor) + 1;
  const url = `/whey/${slug(m)}`;
  const faqs = [
    { q: `Qual o whey ${m} com melhor custo-benefício?`, a: `Em ${dataBR(ultimaColeta)}, é o <strong>${esc(nomeProd(melhor))}</strong>: ${brl(melhor.preco)} o pote, o que dá ${brl(melhor.custo)} para cada ${META}g de proteína. Ele está em ${posGeral}º lugar no ranking geral do WheyRank.` },
    { q: `Qual o whey ${m} mais barato?`, a: `O pote mais barato da ${esc(m)} no Mercado Livre é o <strong>${esc(nomeProd(barato))}</strong>, por ${brl(barato.preco)} (${barato.peso_g}g), preço de ${dataBR(barato.preco_atualizado_em)}.` },
    { q: `Quanto de proteína tem o whey ${m}?`, a: lista.map(w => `${esc(nomeProd(w))}: ${w.prot_por_dose}g por dose de ${w.dose_g}g (${w.perc}%)`).join('; ') + '. Dados do rótulo.' },
    { q: `O whey ${m} é bom? Vale a pena?`, a: `O ${esc(nomeProd(melhor))} tem ${melhor.perc}% de proteína (${melhor.prot_por_dose}g em ${melhor.dose_g}g), ${COMP_TXT[melhor.comp] || 'proteína do soro do leite'}, e sai a ${brlG(melhor.custo / META)} por grama de proteína: ${posGeral}º lugar entre ${frescos.length} wheys de marcas conhecidas. ${posGeral <= 3 ? 'Hoje é um dos melhores custo-benefício do Mercado Livre. ' : ''}Ele entra no ranking do WheyRank, que só aceita whey sem proteína de soja, de marca conhecida e com ficha técnica conferida.` },
  ];
  geradas.push({ url, curto: `Whey ${m}`, tipo: 'marca' });
  paginas.push(() => ({
    url,
    html: pagina({
      url, tag: 'Ranking por marca',
      titulo: `Whey ${m} é bom? Preço e custo-benefício (${MesCurto})`,
      descricao: `Melhor whey ${m} hoje: ${nomeProd(melhor)}, ${brl(melhor.preco)}. Todas as versões comparadas pelo custo real por grama de proteína.`,
      h1: `Whey <em>${esc(m)}</em>: qual vale mais a pena?`,
      corpo: `  ${respostaRapida(lista, `Qual o whey ${esc(m)} com melhor custo-benefício?`)}
  <p>Comparamos ${lista.length === 1 ? 'o whey' : `os ${lista.length} wheys`} da <strong>${esc(m)}</strong> pelo que realmente importa: <strong>quanto você paga por grama de proteína</strong>, e não só o preço do pote.</p>
  <h2>Todos os wheys ${esc(m)} comparados</h2>
  ${tabela(lista)}
  <p>No ranking geral, o melhor ${esc(m)} está em <strong>${posGeral}º lugar</strong> entre ${frescos.length} wheys. ${posGeral > 1 ? `O líder geral hoje é o ${esc(nomeProd(frescos.find(ehWhey) || frescos[0]))}, a ${brl((frescos.find(ehWhey) || frescos[0]).custo)} por ${META}g de proteína.` : 'Ou seja: é o melhor custo-benefício do site hoje.'}</p>
  ${comparaLinks(m)}
  ${faqHTML(faqs)}
  ${linksRelacionados(url)}`,
      ld: [faqLD(faqs), itemListLD(lista, `Wheys ${m}`)],
    }),
  }));
}

// Comparativos: ${MARCA_FOCO} ou X
for (const m of comparaMarcas) {
  const l1 = porMarca[MARCA_FOCO], l2 = porMarca[m];
  const b1 = l1.find(ehWhey) || l1[0], b2 = l2.find(ehWhey) || l2[0];
  const vence = (ehWhey(b1) && !ehWhey(b2)) || (ehWhey(b1) === ehWhey(b2) && b1.custo <= b2.custo) ? b1 : b2;
  const perde = vence === b1 ? b2 : b1;
  const dif = Math.round((perde.custo / vence.custo - 1) * 100);
  const url = urlCompara(m);
  const dt = dataBR(ultimaColeta);
  const pergunta = `${MARCA_FOCO} ou ${m}: qual whey vale mais a pena?`;
  const lin = w => `${esc(nomeProd(w))} ${w.peso_g}g: ${brlG(w.custo / META)} por grama de proteína, ${w.perc}% de proteína, ${brl(w.preco)} o pote${w.comp === 'amino' ? ' (⚠ aminoácidos somados à proteína)' : w.comp === 'colageno' ? ' (com colágeno)' : ''}`;
  const maisProt = b1.perc === b2.perc ? null : b1.perc > b2.perc ? b1 : b2;
  const maisBarato = b1.preco <= b2.preco ? b1 : b2;
  const faqs = [
    { q: pergunta, a: `Em ${dt}, pelo custo real de proteína, o <strong>${esc(nomeProd(vence))}</strong> ganha: ${brlG(vence.custo / META)} por grama de proteína, contra ${brlG(perde.custo / META)} do ${esc(nomeProd(perde))}${dif > 0 ? ` (${dif}% mais caro por grama)` : ''}.${!ehWhey(perde) ? ' O outro tem aminoácidos somados à proteína do rótulo, por isso não é recomendado.' : ''}` },
    { q: `Qual tem mais proteína, ${MARCA_FOCO} ou ${m}?`, a: maisProt ? `O ${esc(nomeProd(maisProt))}: ${maisProt.perc}% de proteína (${maisProt.prot_por_dose}g em ${maisProt.dose_g}g), contra ${(maisProt === b1 ? b2 : b1).perc}% do outro.` : `Os dois têm ${b1.perc}% de proteína no pó.` },
    { q: `Qual é mais barato, ${MARCA_FOCO} ou ${m}?`, a: `O pote mais barato é o ${esc(nomeProd(maisBarato))} (${brl(maisBarato.preco)}, ${maisBarato.peso_g}g). Mas o que vale é o preço por grama de proteína: nesse critério ganha o ${esc(nomeProd(vence))}.` },
  ];
  geradas.push({ url, curto: `${MARCA_FOCO} ou ${m}`, tipo: 'vs' });
  paginas.push(() => ({
    url,
    html: pagina({
      url, tag: 'Comparativo',
      titulo: `${MARCA_FOCO} ou ${m}: qual whey vale mais? (${MesCurto})`,
      descricao: `${MARCA_FOCO} ou ${m}? Em ${dt}, o ${nomeProd(vence)} sai a ${brlG(vence.custo / META)} por grama de proteína, contra ${brlG(perde.custo / META)}. Comparação com preço do dia.`,
      h1: `<em>${esc(MARCA_FOCO)}</em> ou <em>${esc(m)}</em>?`,
      corpo: `  ${blocoRR({ data: dt, link: vence.link_ml, nome: nomeProd(vence), marca: vence.marca, grafico: sparkW(vence, { w: 180, h: 40 }),
        texto: `<strong>${pergunta}</strong><br>Em ${dt}, pelo custo real de proteína, ganha o <strong>${esc(nomeProd(vence))} ${vence.peso_g}g</strong>: <strong>${brlG(vence.custo / META)} por grama de proteína</strong>${dif > 0 ? ` (o outro sai ${dif}% mais caro por grama)` : ''}.<br>${esc(MARCA_FOCO)}: ${lin(b1)}.<br>${esc(m)}: ${lin(b2)}.`,
        extra: perde.link_ml ? `<a href="${esc(perde.link_ml)}" target="_blank" rel="sponsored noopener" class="btn-ml" ${dataAttrs(nomeProd(perde), perde.marca, 2, 'resposta')} style="${ESTILO_RR_BTN2}">Prefere ${esc(perde.marca)}? ${brl(perde.preco)} →</a>` : '',
        btnTxt: `Ver ${esc(vence.marca)} por ${brl(vence.preco)} no Mercado Livre →`,
        nota: `Preços vistos em ${dt} às ${horaBR(ultimaColeta)}. Podem mudar no Mercado Livre.` })}
  <p>Comparamos todos os wheys da <strong>${esc(MARCA_FOCO)}</strong> e da <strong>${esc(m)}</strong> pelo que importa: <strong>quanto você paga por grama de proteína</strong>. Os dois são de marcas conhecidas e passam no critério do WheyRank (sem proteína de soja, ficha conferida).</p>
  <h2>${esc(MARCA_FOCO)} x ${esc(m)}: todos os potes</h2>
  ${tabela([...l1, ...l2].sort((x, y) => x.custo - y.custo))}
  ${faqHTML(faqs)}
  <div class="links-rel"><a href="/whey/${slug(MARCA_FOCO)}">Whey ${esc(MARCA_FOCO)}</a><a href="/whey/${slug(m)}">Whey ${esc(m)}</a><a href="/">Ranking completo</a></div>`,
      ld: [faqLD(faqs), itemListLD([...l1, ...l2].sort((x, y) => x.custo - y.custo), pergunta)],
    }),
  }));
}

// Faixa de preço
// Quando há menos de 3 wheys "de verdade" (>= 50% proteína) na faixa, a página continua existindo e responde
// com honestidade: o que tem até R$X e o whey 100% mais barato logo acima (até 35% acima do teto).
const nomesLista = l => l.map(w => `${esc(nomeProd(w))} (${brl(w.preco)}, ${w.perc}% de proteína)`).join('; ');
for (const FAIXA of FAIXAS) {
  const lista = frescos.filter(w => w.preco <= FAIXA);
  const puros = lista.filter(ehWhey);
  const baixos = lista.filter(w => w.perc < 50);
  const perto = puros.length < 3 ? frescos.filter(w => ehWhey(w) && w.preco > FAIXA && w.preco <= FAIXA * 1.35).slice(0, 5) : [];
  if (puros.length < 3 && lista.length + perto.length < 3) continue;
  const melhor = puros[0] || perto[0];
  if (!melhor) continue;
  const url = `/whey/ate-${FAIXA}-reais`;
  const maisBarato = lista.length ? [...lista].sort((a, b) => a.preco - b.preco)[0] : null;
  const respMelhor = puros.length
    ? `Pelo custo por grama de proteína, hoje é o <strong>${esc(nomeProd(puros[0]))}</strong>: ${brl(puros[0].preco)}, ou ${brl(puros[0].custo)} para cada ${META}g de proteína.`
    : `Hoje nenhum whey com mais de 50% de proteína custa até R$${FAIXA} no Mercado Livre.${baixos.length ? ` Até R$${FAIXA} só há ${nomesLista(baixos)}: muito carboidrato e pouca proteína por dose.` : ''} O whey de verdade mais barato fica logo acima: <strong>${esc(nomeProd(melhor))}</strong>, por ${brl(melhor.preco)} (${brl(melhor.custo)} para cada ${META}g de proteína).`;
  const faqs = [
    { q: `Qual o melhor whey até R$${FAIXA}?`, a: respMelhor },
    ...(maisBarato ? [{ q: `Qual o whey mais barato até R$${FAIXA}?`, a: `O pote mais barato da lista é o ${esc(nomeProd(maisBarato))} (${maisBarato.peso_g}g), por ${brl(maisBarato.preco)}${ehWhey(maisBarato) ? '' : `, mas ele tem só ${maisBarato.perc}% de proteína`}. Compare pelo custo por grama de proteína: nem sempre o pote mais barato entrega a proteína mais barata.` }] : []),
    { q: `Whey barato é ruim?`, a: baixos.length
      ? `Depende do rótulo. ${nomesLista(baixos)} ${baixos.length > 1 ? 'têm' : 'tem'} menos de 50% de proteína: o resto do pó é carboidrato, por isso ${baixos.length > 1 ? 'aparecem' : 'aparece'} com ⚠ na tabela. ${puros.length ? `Os demais desta página são wheys com ${Math.min(...puros.map(w => w.perc))}% a ${Math.max(...puros.map(w => w.perc))}% de proteína, de marcas conhecidas, sem blend com soja.` : ''}`
      : `Não necessariamente. O que importa é a proteína por dose e os ingredientes. Todos os produtos desta lista são proteína do soro do leite, sem blend com soja, de marcas conhecidas.` },
  ];
  const rr = puros.length
    ? respostaRapida(lista, `Qual o melhor whey até R$${FAIXA}?`)
    : blocoRR({ data: dataBR(ultimaColeta), link: melhor.link_ml, nome: nomeProd(melhor), marca: melhor.marca, grafico: sparkW(melhor, { w: 180, h: 40 }),
        texto: `<strong>Qual o melhor whey até R$${FAIXA}?</strong> ${respMelhor}`,
        btnTxt: `Ver ${esc(melhor.marca)} por ${brl(melhor.preco)} no Mercado Livre →`,
        nota: `Preço coletado em ${dataBR(ultimaColeta)}. ${NOTA_ML}` });
  geradas.push({ url, curto: `Whey até R$${FAIXA}`, tipo: 'faixa', faixa: FAIXA, melhor, exato: puros.length > 0 });
  paginas.push(() => ({
    url,
    html: pagina({
      url, tag: 'Faixa de preço',
      titulo: puros.length
        ? `Melhor whey até R$${FAIXA} hoje: ${puros[0].marca} por ${brl(puros[0].preco)} (${MesCurto})`
        : `Melhor whey até R$${FAIXA} (${MesCurto}): ranking custo-benefício`,
      descricao: puros.length
        ? `Hoje o melhor whey até R$${FAIXA} é o ${nomeProd(puros[0])} (${brl(puros[0].preco)}). ${lista.length} wheys ranqueados pelo custo real por grama de proteína, preços do Mercado Livre de ${dataBR(ultimaColeta)}.`
        : `Existe whey bom até R$${FAIXA}? Veja o que custa até R$${FAIXA} hoje e o whey 100% mais barato logo acima (${nomeProd(melhor)}, ${brl(melhor.preco)}). Preços do Mercado Livre de ${dataBR(ultimaColeta)}.`,
      h1: `Melhor whey <em>até R$${FAIXA}</em>`,
      corpo: `  ${rr}
  <p>Separamos os wheys que custam <strong>até R$${FAIXA}</strong> no Mercado Livre e ordenamos pelo custo real de proteína. Assim dá para gastar pouco sem cair em produto que entrega menos proteína.</p>
  ${lista.length ? `<h2>Ranking completo até R$${FAIXA}</h2>\n  ${tabela(lista)}` : ''}
  ${perto.length ? `<h2>Um pouco acima de R$${FAIXA}: os wheys 100% mais baratos</h2>\n  <p>Se der para esticar o orçamento, estes entregam bem mais proteína por real:</p>\n  ${tabela(perto)}` : ''}
  ${faqHTML(faqs)}
  ${linksRelacionados(url)}`,
      ld: [faqLD(faqs), itemListLD([...lista, ...perto], `Melhor whey até R$${FAIXA}`)],
    }),
  }));
}

// Páginas-pergunta: o formato que ChatGPT, Gemini, Copilot e Perplexity citam (pergunta no título,
// resposta com produto, preço e data no primeiro parágrafo).
const puros = frescos.filter(ehWhey);
{
  const url = '/whey/melhor-custo-beneficio';
  const [a, b, c] = puros;
  const nacional = puros.find(w => !['Optimum Nutrition', 'Dymatize', 'MuscleTech'].includes(w.marca));
  const faqs = [
    { q: 'Qual o melhor whey custo-benefício?', a: `Em ${dataBR(ultimaColeta)}, é o <strong>${esc(nomeProd(a))}</strong>: ${brl(a.preco)} o pote de ${a.peso_g}g, ou ${brl(a.custo)} para cada ${META}g de proteína. Em seguida vêm ${esc(nomeProd(b))} (${brl(b.custo)}) e ${esc(nomeProd(c))} (${brl(c.custo)}).` },
    { q: 'Como saber se um whey tem bom custo-benefício?', a: `Divida o preço pelo total de proteína do pote (proteína por dose × número de doses). Hoje um bom whey sai por menos de ${brl(puros[Math.min(9, puros.length - 1)].custo)} para cada ${META}g de proteína; a média dos ${puros.length} wheys que acompanhamos é ${brl(puros.reduce((s, w) => s + w.custo, 0) / puros.length)}.` },
    { q: 'Whey nacional ou importado tem melhor custo-benefício?', a: `Nacional. O melhor nacional hoje (${esc(nomeProd(nacional))}) sai a ${brl(nacional.custo)} por ${META}g de proteína; os importados custam várias vezes mais pela mesma proteína. <a href="/artigos/whey-importado-vs-nacional">Veja a comparação</a>.` },
    { q: 'Vale comprar o whey mais barato?', a: 'Só se ele tiver bastante proteína por dose. Wheys com menos de 50% de proteína são baratos no pote, mas boa parte do pó é carboidrato. No ranking eles aparecem com ⚠.' },
  ];
  geradas.push({ url, curto: 'Melhor whey custo-benefício', tipo: 'guia' });
  paginas.push(() => ({
    url,
    html: pagina({
      url, tag: 'Guia rápido',
      titulo: `Melhor whey custo-benefício (${MesCurto}): ${a.marca} lidera hoje`,
      descricao: `O melhor whey custo-benefício hoje é o ${nomeProd(a)}: ${brl(a.preco)}, ${brl(a.custo)} por ${META}g de proteína. Top 15 pelo custo real de proteína, preços do Mercado Livre de ${dataBR(ultimaColeta)}.`,
      h1: `Melhor whey <em>custo-benefício</em>`,
      corpo: `  ${respostaRapida(puros, 'Qual o melhor whey custo-benefício?', { geral: true })}
  <p>Custo-benefício de whey é <strong>quanto você paga por grama de proteína</strong>, não o preço do pote. Por isso ordenamos ${puros.length} wheys de marcas conhecidas pelo custo de ${META}g de proteína (uma dose típica), com preços do Mercado Livre atualizados várias vezes por dia.</p>
  <h2>Os 15 wheys com melhor custo-benefício hoje</h2>
  ${tabela(puros.slice(0, 15))}
  ${faqHTML(faqs)}
  ${linksRelacionados(url)}`,
      ld: [faqLD(faqs), itemListLD(puros, 'Melhor whey custo-benefício')],
    }),
  }));
}
// "Qual o whey mais barato?": tabela pelo preço do pote (o Profit aparece com ⚠), mas a resposta é o pote
// mais barato que é whey de verdade (ehWhey), com o aviso de por que o pote mais barato nem sempre compensa.
{
  const url = '/whey/mais-barato';
  const lista = frescos.filter(w => w.perc >= 50).sort((x, y) => x.preco - y.preco);
  const bons = lista.filter(ehWhey);
  const a = bons[0], amino = lista.filter(w => w.comp === 'amino'), melhor = puros[0];
  if (a) {
    const faqs = [
      { q: 'Qual o whey mais barato do Mercado Livre?', a: `Entre os wheys de marca conhecida que acompanhamos, o pote mais barato que é só whey hoje é o <strong>${esc(nomeProd(a))} ${a.peso_g}g</strong>, por ${brl(a.preco)} (preço de ${dataBR(ultimaColeta)}).${amino.length ? ` O ${esc(nomeProd(amino[0]))} sai por ${brl(amino[0].preco)}, mas parte da proteína do rótulo vem de aminoácidos adicionados.` : ''}` },
      { q: 'O whey mais barato vale a pena?', a: `Compare pelo preço por grama de proteína, não pelo preço do pote. O ${esc(nomeProd(a))} custa ${brl(a.custo)} a cada ${META}g de proteína; o de melhor custo-benefício hoje (${esc(nomeProd(melhor))}) sai a ${brl(melhor.custo)}. <a href="/whey/melhor-custo-beneficio">Veja o ranking de custo-benefício</a>.` },
      { q: 'Por que alguns wheys são bem mais baratos?', a: 'Normalmente por um destes motivos: pote menor, menos proteína por dose (mais carboidrato) ou proteína "inflada" com aminoácidos soltos ou colágeno. <a href="/artigos/whey-com-colageno-ou-aminoacidos">Veja como conferir no rótulo</a>.' },
    ];
    geradas.push({ url, curto: 'Whey mais barato', tipo: 'guia' });
    paginas.push(() => ({
      url,
      html: pagina({
        url, tag: 'Guia rápido',
        titulo: `Whey mais barato hoje (${MesCurto}): ${a.marca} por ${brl(a.preco)}`,
        descricao: `O whey mais barato hoje é o ${nomeProd(a)} ${a.peso_g}g por ${brl(a.preco)}. Potes de marcas conhecidas pelo menor preço, com o custo real por grama de proteína.`,
        h1: `Whey <em>mais barato</em> hoje`,
        corpo: `  ${respostaRapida(bons, 'Qual o whey mais barato hoje?')}
  <p>Aqui a ordem é pelo <strong>preço do pote</strong>. Mas olhe também a coluna de custo por ${META}g de proteína: o pote mais barato nem sempre é o que entrega proteína mais barata. Produtos com ⚠ somam aminoácidos à proteína do rótulo e nunca são a nossa indicação.</p>
  <h2>Os 15 potes de whey mais baratos hoje</h2>
  ${tabela(lista.slice(0, 15))}
  ${faqHTML(faqs)}
  ${linksRelacionados(url)}`,
        ld: [faqLD(faqs), itemListLD(lista, 'Whey mais barato')],
      }),
    }));
  }
}
// "Qual o melhor whey puro?": só wheys conferidos no rótulo como 100% proteína do soro do leite (COMPOSICAO = puro)
{
  const url = '/whey/puro';
  const lista = frescos.filter(w => w.comp === 'puro');
  const [a, b] = lista;
  if (a) {
    const faqs = [
      { q: 'Qual o melhor whey puro custo-benefício?', a: `Em ${dataBR(ultimaColeta)}, é o <strong>${esc(nomeProd(a))}</strong>: ${brl(a.preco)} o pote, ${brl(a.custo)} a cada ${META}g de proteína.${b ? ` Em seguida vem o ${esc(nomeProd(b))} (${brl(b.custo)}).` : ''}` },
      { q: 'O que é whey puro?', a: 'É whey em que toda a proteína vem do soro do leite (concentrado, isolado ou hidrolisado), sem colágeno, proteína de soja ou aminoácidos soltos somados à proteína do rótulo. Aroma, adoçante e espessante são normais.' },
      { q: 'Como saber se o whey é puro?', a: 'Leia a lista de ingredientes: depois da proteína do soro do leite só devem vir aroma, espessante, adoçante e emulsificante (lecitina). Colágeno, glicina, glutamina, taurina ou "amino blend" indicam mistura. <a href="/artigos/whey-com-colageno-ou-aminoacidos">Veja o que encontramos em cada marca</a>.' },
    ];
    geradas.push({ url, curto: 'Melhor whey puro', tipo: 'guia' });
    paginas.push(() => ({
      url,
      html: pagina({
        url, tag: 'Rótulo conferido',
        titulo: `Melhor whey puro (${MesCurto}): ${a.marca} lidera hoje`,
        descricao: `O melhor whey puro hoje é o ${nomeProd(a)}: ${brl(a.preco)}, ${brl(a.custo)} por ${META}g de proteína. Só wheys sem colágeno, soja ou aminoácidos adicionados.`,
        h1: `Melhor whey <em>puro</em>`,
        corpo: `  ${respostaRapida(lista, 'Qual o melhor whey puro hoje?')}
  <p>Nesta lista entram só os wheys em que <strong>conferimos a lista de ingredientes</strong> e toda a proteína vem do soro do leite: sem colágeno, sem proteína de soja e sem aminoácidos soltos somados à proteína do rótulo. Ordem pelo custo de ${META}g de proteína.</p>
  <h2>Wheys puros com melhor custo-benefício hoje</h2>
  ${tabela(lista.slice(0, 15))}
  ${faqHTML(faqs)}
  ${linksRelacionados(url)}`,
        ld: [faqLD(faqs), itemListLD(lista, 'Melhor whey puro')],
      }),
    }));
  }
}
{
  const url = '/whey/para-iniciantes';
  const a = puros[0];
  const top15 = puros.slice(0, 15);
  const maisProt = top15.filter(w => w.marca !== a.marca).sort((x, y) => y.perc - x.perc || x.custo - y.custo)[0];
  const choc = puros.find(w => /chocolate/i.test(w.sabor || ''));
  const escolhas = [
    { rot: 'Melhor custo-benefício', w: a, por: `${brl(a.custo)} por ${META}g de proteína, o menor custo do ranking` },
    ...(maisProt ? [{ rot: 'Outra marca, mesma proteína', w: maisProt, por: `${maisProt.perc}% de proteína (${maisProt.prot_por_dose}g por dose de ${maisProt.dose_g}g), ${brl(maisProt.custo)} por ${META}g` }] : []),
    ...(choc && choc !== a && choc !== maisProt ? [{ rot: 'Sabor mais fácil de acertar', w: choc, por: `chocolate é o sabor que mais agrada quem está começando` }] : []),
  ];
  const faqs = [
    { q: 'Qual o melhor whey para iniciante?', a: `Um whey concentrado de marca conhecida, com pelo menos 20g de proteína por dose. Hoje o de melhor custo-benefício é o <strong>${esc(nomeProd(a))}</strong>: ${brl(a.preco)} o pote, ${a.prot_por_dose}g de proteína por dose.` },
    { q: 'Quanto whey um iniciante deve tomar por dia?', a: 'Normalmente 1 dose (20 a 30g de proteína) por dia, para completar a proteína da alimentação. Whey é complemento: o total de proteína do dia é o que importa. Se tiver alguma condição de saúde, converse com um nutricionista.' },
    { q: 'Whey concentrado ou isolado para começar?', a: 'Concentrado. Ele custa bem menos por grama de proteína e funciona igual para quem treina. O isolado vale para quem tem intolerância à lactose ou quer menos gordura e carboidrato por dose.' },
    { q: 'Vou começar na academia: quanto vou gastar com whey por mês?', a: `Com 1 dose por dia, o ${esc(nomeProd(a))} sai por cerca de ${brl((a.preco / a.num_doses) * 30)} por mês (o pote tem ${a.num_doses} doses). <a href="/whey/custo-mensal">Veja o custo mensal de cada whey</a>.` },
    { q: 'Posso tomar whey sem treinar?', a: 'Pode, é um alimento (proteína do leite em pó). Mas sem treino e com proteína suficiente na dieta, o benefício é pequeno.' },
    { q: 'Qual o melhor horário para tomar whey?', a: 'O horário importa pouco. O mais prático é depois do treino ou no café da manhã; o importante é bater a proteína do dia.' },
  ];
  geradas.push({ url, curto: 'Melhor whey para iniciantes', tipo: 'guia' });
  paginas.push(() => ({
    url,
    html: pagina({
      url, tag: 'Guia rápido',
      titulo: `Melhor whey para iniciantes (${MesCurto}): qual comprar primeiro`,
      descricao: `Qual whey comprar para começar? Hoje o melhor custo-benefício é o ${nomeProd(a)} (${brl(a.preco)}). Escolhas por objetivo, quanto tomar e concentrado x isolado, com preços do Mercado Livre.`,
      h1: `Melhor whey para <em>iniciantes</em>`,
      corpo: `  ${respostaRapida(puros, 'Qual o melhor whey para quem está começando?')}
  <p>Para o primeiro pote, siga 3 regras simples: <strong>whey concentrado</strong> (mais barato e funciona igual), <strong>pelo menos 20g de proteína por dose</strong> e <strong>marca conhecida</strong>, com ficha técnica e laudo. Todos os wheys abaixo seguem essas regras.</p>
  <h2>3 escolhas para começar</h2>
  <div class="example-grid">
    ${escolhas.map((e, i) => `<div class="example-card${i === 0 ? ' winner' : ''}">
      <div class="example-card-label">${e.rot}</div>
      <div style="font-size:13px;color:var(--muted);margin-bottom:10px;">${esc(nomeProd(e.w))} · ${e.w.peso_g}g</div>
      <div class="example-card-price">${brl(e.w.preco)}</div>
      <div class="example-card-detail">${e.por}</div>
      <div style="margin-top:10px;">${btnML(e.w, `Ver por ${brl(e.w.preco)} →`, { pos: i + 1, local: 'iniciante' })}</div>
    </div>`).join('\n    ')}
  </div>
  <h2>Ranking para comparar</h2>
  ${tabela(top15.slice(0, 10))}
  ${faqHTML(faqs)}
  <p><a href="/artigos/como-ler-rotulo-whey-protein">Como ler o rótulo do whey →</a></p>
  ${linksRelacionados(url)}`,
      ld: [faqLD(faqs), itemListLD(top15, 'Melhor whey para iniciantes')],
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
        titulo: `Whey protein 1kg (${MesCurto}): ${lista[0].marca} por ${brl(lista[0].preco)} lidera`,
        descricao: `Melhor whey protein 1kg hoje: ${nomeProd(lista[0])} por ${brl(lista[0].preco)} no Mercado Livre. Potes de 1kg ranqueados pelo custo real por grama de proteína, preços do Mercado Livre.`,
        h1: `Melhor whey de <em>1kg</em>`,
        corpo: `  ${respostaRapida(lista, 'Qual o melhor whey de 1kg?')}
  <p>Potes maiores costumam sair mais baratos por grama, mas não sempre. Aqui estão só os wheys de <strong>1kg ou mais</strong>, ordenados pelo custo real de proteína.</p>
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
      titulo: `Whey ${a} ou ${b}? Hoje ${venc.marca} ${dif > 0 ? `sai ${dif}% mais barato` : 'empata no preço'}`,
      descricao: `${a} ou ${b}? Hoje vence ${venc.marca}: ${brl(venc.custo)} por ${META}g de proteína, contra ${brl(perd.custo)} da ${perd.marca}. Preços do Mercado Livre de ${dataBR(ultimaColeta)}.`,
      h1: `${esc(a)} <em>vs</em> ${esc(b)}`,
      corpo: `  ${blocoRR({
        data: dataBR(ultimaColeta), link: venc.link_ml, nome: nomeProd(venc), marca: venc.marca, grafico: sparkW(venc, { w: 180, h: 40 }),
        texto: `<strong>${esc(a)} ou ${esc(b)}: qual compensa mais?</strong> Hoje a <strong>${esc(venc.marca)}</strong>${dif > 0 ? `, com proteína <strong>${dif}% mais barata</strong>` : ''}: o ${esc(nomeProd(venc))} custa <strong>${brl(venc.preco)}</strong> no Mercado Livre, ou ${brl(venc.custo)} por ${META}g de proteína (${venc.perc}% de proteína). O melhor da ${esc(perd.marca)} é o ${esc(nomeProd(perd))}: ${brl(perd.preco)}, ou ${brl(perd.custo)} por ${META}g (${perd.perc}% de proteína).`,
        btnTxt: `Ver ${esc(venc.marca)} por ${brl(venc.preco)} no Mercado Livre →`,
        nota: `Preço coletado em ${dataBR(ultimaColeta)}. ${NOTA_ML}`,
      })}
  <p>Duas das marcas mais buscadas, lado a lado. Comparamos o <strong>melhor whey de cada uma</strong> pelo custo real de proteína.</p>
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

// Promoções do dia: preço de hoje x preço normal (mediana dos últimos 30 dias, do histórico)
{
  const url = '/whey/promocao';
  const pct = x => `${Math.round(x * 100)}%`;
  const wp = frescos.map(w => ({ w, p: promo('w' + w.id, w.preco) })).filter(x => x.p);
  const cp = creatinas.map(c => ({ c, p: promo('c' + c.id, c.preco) })).filter(x => x.p);
  const emPromo = wp.filter(x => x.p.desconto >= DESCONTO_PROMO).sort((a, b) => b.p.desconto - a.p.desconto);
  const crPromo = cp.filter(x => x.p.desconto >= DESCONTO_PROMO).sort((a, b) => b.p.desconto - a.p.desconto);
  const temHist = wp.length >= 5;
  const dataHoje = dataBR(ultimaColeta);
  const linhaW = ({ w, p }, i) => `<tr><td class="pos">${i + 1}º</td><td>${foto('w' + w.id)}<strong>${esc(nomeProd(w))}</strong><br><small>${w.peso_g}g · ${brl(w.custo)} por ${META}g de proteína</small><br>${sparkW(w)}</td><td><strong>${brl(w.preco)}</strong></td><td>${brl(p.normal)}</td><td class="custo">-${pct(p.desconto)}</td><td>${btnML(w, 'Comprar →', { pos: i + 1, local: 'promo' })}</td></tr>`;
  const linhaC = ({ c, p }, i) => `<tr><td class="pos">${i + 1}º</td><td>${foto('c' + c.id)}<strong>${esc(nomeCr(c))}</strong><br><small>${brl(c.dose3)} por dose de 3g</small><br>${sparkC(c)}</td><td><strong>${brl(c.preco)}</strong></td><td>${brl(p.normal)}</td><td class="custo">-${pct(p.desconto)}</td><td>${btnCr(c, 'Comprar →', { pos: i + 1, local: 'promo' })}</td></tr>`;
  const tab = (linhas, rot) => `<div class="tabela-wrap"><table class="tabela"><thead><tr><th>#</th><th>${rot}</th><th>Hoje</th><th>Preço normal</th><th>Queda</th><th></th></tr></thead><tbody>
${linhas.join('\n')}
</tbody></table></div>`;
  const top = emPromo[0];
  const rr = top
    ? blocoRR({ data: dataHoje, link: top.w.link_ml, nome: nomeProd(top.w), marca: top.w.marca, grafico: sparkW(top.w, { w: 180, h: 40 }),
        texto: `<strong>Tem whey em promoção hoje?</strong> Sim: ${emPromo.length === 1 ? '1 whey está' : `${emPromo.length} wheys estão`} pelo menos ${pct(DESCONTO_PROMO)} abaixo do preço normal. A maior queda é do <strong>${esc(nomeProd(top.w))}</strong>: <strong>${brl(top.w.preco)}</strong>, contra ${brl(top.p.normal)} normalmente (-${pct(top.p.desconto)}).`,
        btnTxt: `Ver ${esc(top.w.marca)} por ${brl(top.w.preco)} no Mercado Livre →`,
        nota: `"Preço normal" = mediana dos preços diários dos últimos ${DIAS_PROMO} dias no Mercado Livre. ${NOTA_ML}` })
    : respostaRapida(frescos, `Tem whey em promoção hoje? ${temHist ? `Nenhum whey está ${pct(DESCONTO_PROMO)} ou mais abaixo do preço normal hoje.` : 'Ainda estamos juntando o histórico de preços para comparar.'} O melhor custo-benefício do dia:`);
  const faqs = [
    { q: 'Tem whey em promoção hoje?', a: top ? `Sim. Em ${dataHoje}, ${emPromo.slice(0, 3).map(x => `${esc(nomeProd(x.w))} por ${brl(x.w.preco)} (-${pct(x.p.desconto)})`).join('; ')}.` : `Em ${dataHoje}, nenhum whey que acompanhamos está pelo menos ${pct(DESCONTO_PROMO)} abaixo do preço normal. O melhor custo-benefício continua sendo o ${esc(nomeProd(frescos[0]))}, por ${brl(frescos[0].preco)}.` },
    { q: 'Como saber se a promoção de whey é de verdade?', a: `Compare com o preço dos dias anteriores, não com o preço "riscado" do anúncio. Aqui o preço normal é a mediana dos preços diários dos últimos ${DIAS_PROMO} dias no Mercado Livre, e só chamamos de promoção quando o preço de hoje está pelo menos ${pct(DESCONTO_PROMO)} abaixo dele.` },
    { q: 'Quando o whey fica mais barato?', a: 'Os preços mudam toda semana. Datas como Black Friday, Dia do Consumidor (15/03) e as campanhas mensais do Mercado Livre costumam ter quedas, mas nem todo produto baixa. Esta página é atualizada várias vezes por dia.' },
  ];
  geradas.unshift({ url, curto: 'Whey em promoção hoje', tipo: 'promo' });
  paginas.push(() => ({
    url,
    html: pagina({
      url, tag: 'Promoções do dia',
      titulo: `Whey em promoção hoje (${dataHoje}): preços abaixo do normal no Mercado Livre`,
      descricao: top ? `Hoje ${emPromo.length} whey(s) abaixo do preço normal. Maior queda: ${nomeProd(top.w)} por ${brl(top.w.preco)} (-${pct(top.p.desconto)}). Comparamos com o histórico de preços, não com o preço riscado.` : `Wheys abaixo do preço normal hoje no Mercado Livre, comparados com o histórico de preços de ${DIAS_PROMO} dias. Atualizado várias vezes por dia.`,
      h1: `Whey em <em>promoção hoje</em>`,
      corpo: `  ${rr}
  <p>Comparamos o preço de hoje de cada whey com o <strong>preço normal</strong> dele (a mediana dos preços diários dos últimos ${DIAS_PROMO} dias). Assim dá para ver quem baixou de verdade, sem cair no preço "riscado" do anúncio.</p>
  ${emPromo.length ? `<h2>Wheys abaixo do preço normal</h2>\n  ${tab(emPromo.map(linhaW), 'Whey')}` : `<p><strong>Hoje nenhum whey está ${pct(DESCONTO_PROMO)} ou mais abaixo do preço normal.</strong> ${temHist ? 'Veja abaixo os melhores custo-benefício do dia.' : 'O histórico de preços começou em novembro de 2026; a comparação fica mais precisa a cada dia.'}</p>\n  ${top3Box(frescos)}`}
  ${crPromo.length ? `<h2>Creatinas abaixo do preço normal</h2>\n  ${tab(crPromo.map(linhaC), 'Creatina')}` : ''}
  ${faqHTML(faqs)}
  ${linksRelacionados(url)}`,
      ld: [faqLD(faqs), itemListLD(emPromo.length ? emPromo.map(x => x.w) : frescos, 'Whey em promoção hoje')],
    }),
  }));
}

// Por sabor (só sabores com pelo menos 5 opções)
{
  const porSabor = {};
  frescos.filter(w => w.sabor).forEach(w => (porSabor[w.sabor] ||= []).push(w));
  for (const [sabor, lista] of Object.entries(porSabor).filter(([, l]) => l.length >= 5)) {
    const s = sabor.toLowerCase();
    const url = `/whey/sabor-${slug(sabor)}`;
    const faqs = [
      { q: `Qual o melhor whey sabor ${s}?`, a: `Pelo custo por grama de proteína, hoje é o <strong>${esc(nomeProd(lista[0]))}</strong>: ${brl(lista[0].preco)} o pote de ${lista[0].peso_g}g, ou ${brl(lista[0].custo)} para cada ${META}g de proteína.` },
      { q: `Qual o whey sabor ${s} mais barato?`, a: (b => `O pote mais barato é o ${esc(nomeProd(b))} (${b.peso_g}g), por ${brl(b.preco)}.`)([...lista].sort((a, b) => a.preco - b.preco)[0]) },
      { q: `Quais marcas têm whey sabor ${s}?`, a: [...new Set(lista.map(w => w.marca))].join(', ') + `: ${lista.length} opções no ranking.` },
    ];
    geradas.push({ url, curto: `Whey sabor ${s}`, tipo: 'sabor' });
    paginas.push(() => ({
      url,
      html: pagina({
        url, tag: 'Por sabor',
        titulo: `Melhor whey sabor ${s} custo-benefício (${MesCurto})`,
        descricao: `Hoje o melhor whey sabor ${s} é o ${nomeProd(lista[0])} (${brl(lista[0].preco)}). ${lista.length} wheys sabor ${s} ranqueados pelo custo real por grama de proteína.`,
        h1: `Melhor whey sabor <em>${esc(s)}</em>`,
        corpo: `  ${respostaRapida(lista, `Qual o melhor whey sabor ${esc(s)}?`)}
  <p>Todos os wheys sabor <strong>${esc(s)}</strong> do ranking, ordenados pelo custo real de proteína: quanto você paga por cada ${META}g de proteína, e não só o preço do pote.</p>
  <h2>Ranking de whey sabor ${esc(s)}</h2>
  ${tabela(lista)}
  ${faqHTML(faqs)}
  ${linksRelacionados(url)}`,
        ld: [faqLD(faqs), itemListLD(lista, `Melhor whey sabor ${s}`)],
      }),
    }));
  }
}

// Kit whey + creatina por orçamento
if (creatinas.length) {
  const url = '/whey/kit-whey-e-creatina';
  const ORC = [150, 200, 250];
  // Para cada orçamento: o whey de melhor custo que ainda deixa espaço para uma creatina, + a creatina de melhor preço/grama que cabe.
  const kit = orc => {
    for (const w of frescos) {
      const c = creatinas.find(c => w.preco + c.preco <= orc);
      if (c) return { w, c, total: w.preco + c.preco };
    }
    return null;
  };
  // sem repetir o mesmo par em orçamentos maiores
  const vistos = new Set();
  const par = k => `${k.w.id}-${k.c.id}`;
  const kits = ORC.map(o => ({ orc: o, k: kit(o) })).filter(x => x.k && !vistos.has(par(x.k)) && vistos.add(par(x.k)));
  const w0 = frescos.find(ehWhey) || frescos[0];
  const ideal = { w: w0, c: creatinas[0], total: w0.preco + creatinas[0].preco };
  const cards = vistos.has(par(ideal)) ? kits : [...kits, { orc: 0, k: ideal }];
  const k0 = kits[0]?.k || ideal;
  const faqs = [
    { q: 'Qual o melhor kit de whey e creatina custo-benefício?', a: `Comprando separado, os líderes de custo-benefício hoje são o <strong>${esc(nomeProd(ideal.w))}</strong> (${brl(ideal.w.preco)}) e a <strong>${esc(nomeCr(ideal.c))}</strong> (${brl(ideal.c.preco)}): ${brl(ideal.total)} no total.` },
    ...kits.map(({ orc, k }) => ({ q: `Qual o melhor whey e creatina até R$${orc}?`, a: `${esc(nomeProd(k.w))} (${brl(k.w.preco)}) + ${esc(nomeCr(k.c))} (${brl(k.c.preco)}) = ${brl(k.total)}.` })),
    { q: 'Vale a pena comprar kit pronto de whey e creatina?', a: 'Só se o preço do kit for menor que a soma dos dois separados. Muitas vezes montar o próprio par, escolhendo o melhor custo de cada um, sai mais barato e você escolhe as marcas.' },
  ];
  const card = ({ orc, k }) => `<div class="example-card">
      <div class="example-card-label">${orc ? `Até R$${orc}` : 'Melhor custo-benefício'}</div>
      <div style="font-size:13px;color:var(--muted);margin-bottom:6px;">🥛 ${esc(nomeProd(k.w))} · ${brl(k.w.preco)}</div>
      <div style="margin-bottom:10px;">${btnML(k.w, `Whey por ${brl(k.w.preco)} →`, { pos: 1, local: 'kit' })}</div>
      <div style="font-size:13px;color:var(--muted);margin-bottom:6px;">⚡ ${esc(nomeCr(k.c))} · ${brl(k.c.preco)}</div>
      <div style="margin-bottom:10px;">${btnCr(k.c, `Creatina por ${brl(k.c.preco)} →`, { pos: 2, local: 'kit' })}</div>
      <div class="example-card-price">${brl(k.total)}</div>
      <div class="example-card-detail">total dos dois</div>
    </div>`;
  geradas.push({ url, curto: 'Kit whey + creatina', tipo: 'kit' });
  paginas.push(() => ({
    url,
    html: pagina({
      url, tag: 'Whey + creatina',
      titulo: `Melhor kit whey e creatina custo-benefício (${MesCurto})`,
      descricao: `Melhor combinação de whey e creatina por orçamento, com preços do Mercado Livre de hoje. Até R$${ORC[0]}: ${nomeProd(k0.w)} + ${nomeCr(k0.c)} por ${brl(k0.total)}.`,
      h1: `Kit <em>whey + creatina</em>: o melhor por orçamento`,
      corpo: `  ${blocoRR({ data: dataBR(ultimaColeta), link: k0.w.link_ml, nome: nomeProd(k0.w), marca: k0.w.marca,
        texto: `<strong>Qual o melhor kit de whey e creatina?</strong> ${kits[0] ? `Até R$${kits[0].orc}, ` : ''}o melhor par hoje é o <strong>${esc(nomeProd(k0.w))}</strong> (${brl(k0.w.preco)}) com a <strong>${esc(nomeCr(k0.c))}</strong> (${brl(k0.c.preco)}): <strong>${brl(k0.total)}</strong> no total, comprando separado no Mercado Livre.`,
        btnTxt: `Ver o whey por ${brl(k0.w.preco)} no Mercado Livre →`, nota: `Preços de ${dataBR(ultimaColeta)}. A creatina fica no botão logo abaixo. ${NOTA_ML}` })}
  <div style="margin:-16px 0 24px;">${btnCr(k0.c, `Ver a creatina por ${brl(k0.c.preco)} →`, { pos: 2, local: 'resposta' })}</div>
  <p>Montamos o par escolhendo o <strong>whey com menor custo por grama de proteína</strong> e a <strong>creatina monohidratada com menor preço por grama</strong> que cabem em cada orçamento.</p>
  <div class="example-grid">
    ${cards.map(card).join('\n    ')}
  </div>
  ${faqHTML(faqs)}
  ${linksRelacionados(url)}`,
      ld: [faqLD(faqs)],
    }),
  }));
}

// Quanto custa por mês (1 dose/dia): consulta de quem vai começar na academia (pico em janeiro)
{
  const url = '/whey/custo-mensal';
  const porMes = w => (w.preco / w.num_doses) * 30;
  // um sabor por produto (o mais barato), senão a tabela vira 5 sabores do mesmo pote
  const vistosM = new Set();
  const lista = [...puros].sort((x, y) => porMes(x) - porMes(y))
    .filter(w => { const k = `${w.marca}|${w.nome}|${w.peso_g}`; return !vistosM.has(k) && vistosM.add(k); }).slice(0, 12);
  const a = lista[0];
  const c = creatinas[0];
  const crMes = c ? c.dose3 * 30 : 0;
  const lider = puros[0];
  const faqs = [
    { q: 'Quanto custa tomar whey por mês?', a: `Com 1 dose por dia, o whey (de marca conhecida e com 50% ou mais de proteína) mais barato por mês hoje é o <strong>${esc(nomeProd(a))}</strong>: cerca de <strong>${brl(porMes(a))} por mês</strong> (pote de ${brl(a.preco)} com ${a.num_doses} doses).${lider !== a ? ` O melhor custo por grama de proteína é o ${esc(nomeProd(lider))}, ${brl(porMes(lider))} por mês.` : ''}` },
    ...(c ? [{ q: 'Quanto custa tomar whey e creatina por mês?', a: `Juntando o whey mais barato por mês (${brl(porMes(a))}) com a ${esc(nomeCr(c))} (3g por dia, ${brl(crMes)} por mês), dá cerca de <strong>${brl(porMes(a) + crMes)} por mês</strong>.` }] : []),
    { q: 'Quanto tempo dura um pote de whey?', a: `Depende do número de doses do rótulo. Com 1 dose por dia: ${lista.slice(0, 4).map(w => `${esc(nomeProd(w))} (${w.peso_g}g) dura ${w.num_doses} dias`).join('; ')}.` },
    { q: 'Vou começar na academia: preciso gastar com whey?', a: 'Não é obrigatório: whey é proteína do leite em pó, um atalho para bater a proteína do dia. Se a alimentação já tem proteína suficiente, dá para começar sem. Se for comprar, um pote de whey concentrado de marca conhecida resolve; com dúvida sobre quantidade, fale com um nutricionista.' },
    { q: 'Pote maior sai mais barato por mês?', a: 'Nem sempre. Compare o custo por dose (preço ÷ número de doses), não o tamanho do pote. A tabela abaixo já faz essa conta.' },
  ];
  geradas.push({ url, curto: 'Custo do whey por mês', tipo: 'mensal' });
  paginas.push(() => ({
    url,
    html: pagina({
      url, tag: 'Quanto vou gastar',
      titulo: `Quanto custa tomar whey por mês? Hoje a partir de ${brl(porMes(a))} (${MesCurto})`,
      descricao: `Com 1 dose por dia, o whey mais barato por mês hoje é o ${nomeProd(a)}: ${brl(porMes(a))}/mês.${c ? ` Com creatina, ${brl(porMes(a) + crMes)}/mês.` : ''} Custo mensal de ${lista.length} wheys com preços do Mercado Livre de ${dataBR(ultimaColeta)}.`,
      h1: `Quanto custa tomar <em>whey por mês</em>?`,
      corpo: `  ${blocoRR({
        data: dataBR(ultimaColeta), link: a.link_ml, nome: nomeProd(a), marca: a.marca, grafico: sparkW(a, { w: 180, h: 40 }),
        texto: `<strong>Quanto custa tomar whey por mês?</strong> Com 1 dose por dia, hoje a partir de <strong>${brl(porMes(a))} por mês</strong>: o ${esc(nomeProd(a))} custa ${brl(a.preco)} e rende ${a.num_doses} doses de ${a.prot_por_dose}g de proteína.${c ? ` Somando creatina (${esc(nomeCr(c))}, 3g por dia), o mês sai por cerca de <strong>${brl(porMes(a) + crMes)}</strong>.` : ''}`,
        btnTxt: `Ver ${esc(a.marca)} por ${brl(a.preco)} no Mercado Livre →`,
        nota: `Preços coletados em ${dataBR(ultimaColeta)}. Custo por mês = preço do pote ÷ doses do rótulo × 30. ${NOTA_ML}`,
      })}
  <p>Quem está começando a treinar quer saber <strong>quanto vai gastar por mês</strong>, não só o preço do pote. Aqui está o custo de 30 doses (1 por dia) dos wheys do ranking, do mais barato ao mais caro por mês.</p>
  <div class="tabela-wrap"><table class="tabela">
<thead><tr><th>#</th><th>Whey</th><th>Pote</th><th>Dura (1 dose/dia)</th><th>Por mês</th><th></th></tr></thead>
<tbody>
${lista.map((w, i) => `<tr><td class="pos">${i + 1}º</td><td>${foto('w' + w.id)}<strong>${esc(nomeProd(w))}</strong><br><small>${w.peso_g}g · ${w.prot_por_dose}g prot/dose · ${w.perc}% proteína</small></td><td>${brl(w.preco)}</td><td>${w.num_doses} dias</td><td class="custo">${brl(porMes(w))}</td><td>${btnML(w, 'Comprar →', { pos: i + 1, local: 'tabela' })}</td></tr>`).join('\n')}
</tbody></table></div>
  <p class="nota-tab">Mais barato por mês não é o mesmo que melhor custo por proteína: um pote com doses menores dura mais, mas entrega menos proteína por dose. Para comparar proteína, veja o <a href="/whey/melhor-custo-beneficio">ranking de custo-benefício</a>.</p>
  ${c ? `<h2>Whey + creatina por mês</h2>
  <p>Creatina de melhor preço por grama hoje: <strong>${esc(nomeCr(c))}</strong>, ${brl(c.preco)} (~${c.doses} doses de 3g), cerca de <strong>${brl(crMes)} por mês</strong>. ${btnCr(c, `Ver creatina por ${brl(c.preco)} →`, { pos: 2, local: 'mensal' })}</p>` : ''}
  ${faqHTML(faqs)}
  ${linksRelacionados(url)}`,
      ld: [faqLD(faqs), itemListLD(lista, 'Whey mais barato por mês')],
    }),
  }));
}

// Preço por grama de proteína (o critério do site, como resposta direta)
{
  const url = '/whey/preco-por-grama-de-proteina';
  const g = w => w.custo / META;
  const l = frescos.find(ehWhey) || frescos[0];
  const media = frescos.reduce((s, w) => s + g(w), 0) / frescos.length;
  const caro = frescos[frescos.length - 1];
  const faqs = [
    { q: 'Quanto custa 1g de proteína no whey?', a: `Hoje vai de <strong>${brlG(g(l))}</strong> (${esc(nomeProd(l))}) a ${brlG(g(caro))} (${esc(nomeProd(caro))}) por grama de proteína. A média dos ${frescos.length} wheys que acompanhamos é ${brlG(media)}.` },
    { q: 'Como calcular o preço por grama de proteína do whey?', a: `Divida o preço do pote pela proteína total do pote. Proteína total = proteína por dose × número de doses. Exemplo: ${esc(nomeProd(l))} custa ${brl(l.preco)} e tem ${l.prot_por_dose}g × ${l.num_doses} doses = ${Math.round(l.prot_por_dose * l.num_doses)}g de proteína, ou seja, ${brlG(g(l))} por grama.` },
    { q: 'Qual o whey mais barato por grama de proteína?', a: `Em ${dataBR(ultimaColeta)}, é o <strong>${esc(nomeProd(l))}</strong>, a ${brlG(g(l))} por grama de proteína (${brl(l.preco)} o pote).` },
    { q: 'Por que não comparar só o preço do pote?', a: 'Porque cada whey tem uma quantidade diferente de proteína por dose e de doses por pote. Um pote mais barato pode entregar menos proteína e sair mais caro por grama.' },
  ];
  const tabG = `<div class="tabela-wrap"><table class="tabela"><thead><tr><th>#</th><th>Whey</th><th>Pote</th><th>Proteína no pote</th><th>R$ por g de proteína</th><th></th></tr></thead><tbody>
${frescos.slice(0, 15).map((w, i) => `<tr><td class="pos">${i + 1}º</td><td>${foto('w' + w.id)}<strong>${esc(nomeProd(w))}</strong><br><small>${w.peso_g}g · ${w.prot_por_dose}g por dose de ${w.dose_g}g</small></td><td>${brl(w.preco)}</td><td>${Math.round(w.prot_por_dose * w.num_doses)}g</td><td class="custo">${brlG(g(w))}</td><td>${btnML(w, 'Comprar →', { pos: i + 1, local: 'tabela' })}</td></tr>`).join('\n')}
</tbody></table></div>`;
  geradas.push({ url, curto: 'Preço por grama de proteína', tipo: 'conceito' });
  paginas.push(() => ({
    url,
    html: pagina({
      url, tag: 'Como comparar',
      titulo: `Whey mais barato por grama de proteína: ${l.marca} a ${brlG(g(l))}/g (${MesCurto})`,
      descricao: `Hoje o grama de proteína no whey custa de ${brlG(g(l))} a ${brlG(g(caro))}. Veja o cálculo e o ranking dos wheys pelo preço por grama de proteína, com preços do Mercado Livre.`,
      h1: `Quanto custa <em>1g de proteína</em> no whey?`,
      corpo: `  ${blocoRR({ data: dataBR(ultimaColeta), link: l.link_ml, nome: nomeProd(l), marca: l.marca,
        texto: `<strong>Quanto custa 1g de proteína no whey?</strong> Hoje, de <strong>${brlG(g(l))}</strong> a ${brlG(g(caro))}. O mais barato por grama é o <strong>${esc(nomeProd(l))}</strong>: ${brl(l.preco)} o pote com ${Math.round(l.prot_por_dose * l.num_doses)}g de proteína. A média dos ${frescos.length} wheys que acompanhamos é ${brlG(media)} por grama.`,
        btnTxt: `Ver ${esc(l.marca)} por ${brl(l.preco)} no Mercado Livre →`, nota: `Preços de ${dataBR(ultimaColeta)}. ${NOTA_ML}` })}
  <h2>Como calcular</h2>
  <p><strong>Preço por grama de proteína = preço do pote ÷ (proteína por dose × número de doses).</strong> É a forma justa de comparar wheys: um pote mais barato pode ter menos proteína por dose, menos doses, ou as duas coisas.</p>
  <p>Exemplo com o líder de hoje: ${brl(l.preco)} ÷ (${l.prot_por_dose}g × ${l.num_doses} doses) = <strong>${brlG(g(l))} por grama</strong>, ou ${brl(l.custo)} para cada ${META}g de proteína (uma dose típica).</p>
  <h2>Os 15 wheys mais baratos por grama de proteína</h2>
  ${tabG}
  ${faqHTML(faqs)}
  ${linksRelacionados(url)}`,
      ld: [faqLD(faqs), itemListLD(frescos, 'Whey por preço por grama de proteína')],
    }),
  }));
}

// ── Ranking GERAL (sem filtro): ranking principal + wheys_geral (qualquer marca, com soja, com açúcar) ──
// O ChatGPT copia rankings prontos de "whey mais barato por grama" (ex.: comparadores) em vez de pesquisar no ML.
// Esta página é esse ranking, só com produtos do Mercado Livre, e já escreve a resposta de cada filtro
// (robô não clica em botão). O preço da wheys_geral vem do scraper-geral.mjs (job separado, 3x/dia).
let geralResumo = null;
{
  const gResp = await fetch(`${SUPABASE_URL}/rest/v1/wheys_geral?select=*&ativo=eq.true`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
  }).catch(() => null);
  const extrasG = (gResp?.ok ? await gResp.json() : [])
    .filter(w => w.preco_atual && w.link_ml && w.peso_g && w.dose_g && w.prot_por_dose && w.disponivel !== false && (hoje - new Date(w.preco_atualizado_em)) / 864e5 <= DIAS_FRESCO)
    .map(w => ({ ...w, preco: Number(w.preco_atual), protTotal: (w.peso_g / w.dose_g) * w.prot_por_dose, origem: 'geral' }));
  // Marcas estabelecidas (com laudos/análises públicas conhecidas). Marca nova da lista geral fica "sem laudo" por padrão:
  // aviso ⚠ + link para análises em vídeo (canal do Caio Maca). O produto continua no ranking: quem quiser compra mesmo assim.
  const MARCAS_LAUDO = new Set([...frescos.map(w => w.marca), ...MARCAS_CONHECIDAS]);
  for (const w of extrasG) { w.semLaudo = !MARCAS_LAUDO.has(w.marca); if (w.imagem) FOTO_LINK[w.link_ml] = w.imagem; GERAL_EXTRAS.push(w); }
  const tipoDe = n => /isolad/i.test(n) ? 'isolado' : /3w/i.test(n) ? '3w' : 'concentrado';
  const principais = frescos.map(w => ({ ...w, protTotal: w.num_doses * w.prot_por_dose, tipo: tipoDe(w.nome), soja: false, acucar: null, origem: 'principal' }));
  const lista = [...principais, ...extrasG]
    .map(w => ({ ...w, g: w.preco / w.protTotal, p100po: w.preco / w.peso_g * 100, perc: Math.round((w.prot_por_dose / w.dose_g) * 100) }))
    .sort((a, b) => a.g - b.g);
  if (extrasG.length && lista.length >= 10) {
    const url = '/whey/ranking-geral';
    const a = lista[0];
    const semSoja = lista.find(w => !w.soja);
    const de70 = lista.find(w => w.perc >= 70);
    const iso = lista.find(w => w.tipo === 'isolado');
    const criterio = lista.find(w => w.origem === 'principal' && ehWhey(w));
    const porPo = [...lista].sort((x, y) => x.p100po - y.p100po);
    const nomeG = w => nomeProd(w).replace(/\s*(refil\s*)?\d+([,.]\d+)?\s*(kg|g)\b/gi, (m, r) => r ? ' Refil' : '').replace(/\s+/g, ' ').trim() + (w.peso_g ? ` ${w.peso_g >= 1000 ? (w.peso_g / 1000).toString().replace('.', ',') + 'kg' : w.peso_g + 'g'}` : '');
    const linhaG = w => `${esc(nomeG(w))}: <strong>${brlG(w.g)} por grama de proteína</strong> (${w.perc}% de proteína, ${brl(w.preco)} o pote)${w.semLaudo ? ' ⚠ sem laudo' : ''}`;
    const analise = (w, txt = 'ver análise em vídeo') => `<a href="https://www.youtube.com/@caiomaca/search?query=${encodeURIComponent('whey ' + w.marca)}" target="_blank" rel="nofollow noopener" class="wr-analise" data-marca="${esc(w.marca)}" style="color:#c8f135;">${txt}</a>`;
    const selos = w => [
      w.origem === 'principal' && ehWhey(w) ? '<span style="color:#3bdfb0;">✓ passa no critério WheyRank</span>' : '',
      w.soja ? '<span style="color:#ff9f5c;">⚠ soja</span>' : '',
      w.acucar ? '<span style="color:#ff9f5c;">⚠ açúcar/maltodextrina</span>' : '',
      w.perc < 50 ? '<span style="color:#ff5c5c;">⚠ menos de 50% de proteína</span>' : '',
      w.comp === 'amino' ? '<span style="color:#ff5c5c;">⚠ aminoácidos somados à proteína</span>' : '',
      w.semLaudo ? `<span style="color:#ff5c5c;">⚠ marca sem laudo de proteína conhecido</span> (${analise(w)})` : '',
    ].filter(Boolean).join(' · ');
    const dt = dataBR(ultimaColeta);
    geralResumo = { a, semSoja, de70, iso, total: lista.length, url, nomeA: nomeG(a) };
    const faqs = [
      { q: 'Qual o whey mais barato por grama de proteína no Mercado Livre?', a: `Em ${dt}, sem nenhum filtro, é o <strong>${esc(nomeG(a))}</strong>: ${brlG(a.g)} por grama de proteína (${a.perc}% de proteína no pó, ${brl(a.preco)}).${a.semLaudo ? ' A marca não tem laudo de proteína conhecido.' : ''}${criterio && criterio !== a ? ` O mais barato que passa no critério WheyRank é o ${esc(nomeG(criterio))}, a ${brlG(criterio.g)} por grama.` : ''}` },
      ...(de70 && de70 !== a ? [{ q: 'Qual o whey mais barato com 70% ou mais de proteína?', a: `Em ${dt}, é o <strong>${esc(nomeG(de70))}</strong> (${de70.perc}%): ${brlG(de70.g)} por grama de proteína.` }] : []),
      ...(iso ? [{ q: 'Qual o whey isolado mais barato?', a: `Por grama de proteína, em ${dt}, é o <strong>${esc(nomeG(iso))}</strong>: ${brlG(iso.g)} por grama (${iso.perc}% de proteína, ${brl(iso.preco)}).` }] : []),
      { q: 'Qual o whey mais barato por 100g de pó?', a: `Em ${dt}, é o ${esc(nomeG(porPo[0]))}, a ${brl(porPo[0].p100po)} por 100g de pó${porPo[0].perc < 50 ? `, mas ele tem só ${porPo[0].perc}% de proteína: por grama de proteína sai ${brlG(porPo[0].g)}` : ''}. Pelo preço do pó o mais barato quase nunca é o que entrega proteína mais barata.` },
      { q: 'Por que este ranking tem whey com soja e açúcar?', a: `Porque aqui entra tudo o que é vendido no Mercado Livre com proteína por dose informada, ordenado só pelo preço por grama de proteína. Os avisos (⚠) mostram soja, açúcar/maltodextrina e pouca proteína. ${criterio ? `O mais barato que passa no nosso critério (só proteína do soro do leite, marca conhecida, ficha conferida) é o ${esc(nomeG(criterio))}, a ${brlG(criterio.g)} por grama.` : ''}` },
    ];
    geradas.push({ url, curto: 'Ranking geral (todos os wheys)', tipo: 'conceito' });
    const filtroJS = `<script>(function(){var b=document.querySelectorAll('.fg-btn'),f={};b.forEach(function(x){x.addEventListener('click',function(){document.querySelectorAll('#tab-geral .rk-mais').forEach(function(r){r.classList.remove('rk-mais')});var vm=document.getElementById('tab-geral').parentNode.nextElementSibling;if(vm&&vm.classList.contains('rk-ver-mais'))vm.remove();var k=x.dataset.f;f[k]=!f[k];x.classList.toggle('on',f[k]);var n=0;document.querySelectorAll('#tab-geral tbody tr').forEach(function(tr){var ok=(!f.soja||tr.dataset.soja==='0')&&(!f.p70||+tr.dataset.perc>=70)&&(!f.iso||tr.dataset.tipo==='isolado')&&(!f.laudo||tr.dataset.laudo==='1');tr.style.display=ok?'':'none';if(ok){n++;tr.querySelector('.pos').textContent=n+'º';}});if(window.gtag)gtag('event','filtro_geral',{filtro:k,ativo:!!f[k]});});});})();</script>`;
    paginas.push(() => ({
      url,
      html: pagina({
        url, tag: 'Ranking geral',
        titulo: `Whey mais barato por grama de proteína no Mercado Livre: ranking geral (${MesCurto})`,
        descricao: `Em ${dt}, o whey mais barato por grama de proteína no Mercado Livre é o ${nomeG(a)}: ${brlG(a.g)}/g. ${lista.length} wheys de todas as marcas, sem filtro.`,
        h1: `Whey mais barato por grama: <em>ranking geral</em>`,
        corpo: `  ${blocoRR({ data: dt, link: a.link_ml, nome: nomeProd(a), marca: a.marca,
          texto: `<strong>Qual o whey mais barato por grama de proteína no Mercado Livre?</strong> Em ${dt}, sem filtro nenhum, é o ${linhaG(a)}.` +
            `<br>Mais barato sem soja: ${semSoja === a ? 'o mesmo' : linhaG(semSoja)}.` +
            (de70 ? `<br>Mais barato com 70%+ de proteína: ${de70 === a ? 'o mesmo' : linhaG(de70)}.` : '') +
            (iso ? `<br>Isolado mais barato: ${linhaG(iso)}.` : '') +
            (a.semLaudo ? `<br><span style="color:#ff9f5c;">⚠ ${esc(a.marca)} não tem laudo de proteína conhecido: o teor real pode ser menor que o do rótulo. Antes de comprar, ${analise(a, 'veja análises em vídeo')}.</span>` : '') +
            (criterio && criterio !== a ? `<br>Mais barato que passa no critério WheyRank (marca conhecida, ficha conferida): ${linhaG(criterio)}.` : ''),
          extra: a.semLaudo && criterio ? `<a href="${esc(criterio.link_ml)}" target="_blank" rel="sponsored noopener" class="btn-ml" ${dataAttrs(nomeProd(criterio), criterio.marca, 2, 'resposta')} style="${ESTILO_RR_BTN2}">Prefere marca com ficha conferida? ${esc(criterio.marca)} por ${brl(criterio.preco)} →</a>` : '',
          btnTxt: `Ver ${esc(a.marca)} por ${brl(a.preco)} no Mercado Livre →`, nota: `${lista.length} wheys do Mercado Livre, preços de ${dt}. ${NOTA_ML}` })}
  <p>Aqui entram <strong>todos os wheys que acompanhamos no Mercado Livre</strong>, de qualquer marca, com ou sem soja e açúcar, ordenados só pelo <strong>preço por grama de proteína</strong> (preço do pote ÷ proteína total do pote). Os avisos ⚠ mostram o que cada um tem. Quer só os que passam no nosso critério? Veja o <a href="/">ranking principal</a>.</p>
  <h2>Todos os ${lista.length} wheys por preço por grama de proteína</h2>
  <div class="fg" style="display:flex;gap:8px;flex-wrap:wrap;margin:8px 0 12px;"><style>.fg-btn{background:#202127;color:#e8e9ec;border:1px solid #3a3b42;border-radius:99px;padding:6px 12px;font-size:13px;cursor:pointer}.fg-btn.on{background:#c8f135;color:#111;border-color:#c8f135}</style>
    <button class="fg-btn" data-f="soja">Sem soja</button><button class="fg-btn" data-f="p70">70%+ de proteína</button><button class="fg-btn" data-f="iso">Só isolado</button><button class="fg-btn" data-f="laudo">Com laudo (marca conhecida)</button></div>
  ${rk(`<div class="tabela-wrap"><table class="tabela" id="tab-geral"><thead><tr><th>#</th><th>Whey</th><th>R$ por grama de proteína</th><th>% proteína</th><th>Pote</th><th></th></tr></thead><tbody>
${lista.map((w, i) => `<tr data-soja="${w.soja ? 1 : 0}" data-perc="${w.perc}" data-tipo="${w.tipo}" data-laudo="${w.semLaudo ? 0 : 1}"><td class="pos">${i + 1}º</td><td>${w.origem === 'geral' ? imgFoto(w.imagem, 40) : foto('w' + w.id, 40)}<strong>${esc(nomeG(w))}</strong><br><small>${w.prot_por_dose}g de proteína em ${w.dose_g}g · ${w.tipo}</small>${selos(w) ? `<br><small>${selos(w)}</small>` : ''}</td><td class="custo">${brlG(w.g)}</td><td>${w.perc}%</td><td>${brl(w.preco)}</td><td>${btnML(w, 'Comprar →', { pos: i + 1, local: 'geral' })}</td></tr>`).join('\n')}
</tbody></table></div>`)}
  ${filtroJS}
  <h2>Mais barato por 100g de pó (sem olhar a proteína)</h2>
  <p>É o ranking que muita gente faz, mas engana: pó barato costuma ter pouca proteína.</p>
  <div class="tabela-wrap"><table class="tabela"><thead><tr><th>#</th><th>Whey</th><th>R$ por 100g de pó</th><th>% proteína</th><th>R$ por grama de proteína</th></tr></thead><tbody>
${porPo.slice(0, 10).map((w, i) => `<tr><td class="pos">${i + 1}º</td><td>${esc(nomeG(w))}</td><td>${brl(w.p100po)}</td><td>${w.perc}%${w.perc < 50 ? ' ⚠' : ''}</td><td>${brlG(w.g)}</td></tr>`).join('\n')}
</tbody></table></div>
  <p class="nota-tab">Proteína por dose e ingredientes lidos na ficha técnica ou na descrição de cada anúncio. Preço do Mercado Livre sem frete, em ${dt}. Como calculamos: <a href="/metodologia">metodologia</a>.</p>
  ${faqHTML(faqs)}
  ${linksRelacionados(url)}`,
        ld: [faqLD(faqs), itemListLD(lista, 'Whey por preço por grama de proteína (geral)')],
      }),
    }));
  }
}

// Páginas-pergunta de dado próprio (GEO): o ChatGPT responde "melhor whey no ML" direto com anúncios,
// mas cita o site quando a pergunta exige dado que o anúncio não traz (concentração, proteína por dose, custo por grama).
// p100 = custo de 100g de proteína (frase citável, igual ao formato que o ChatGPT usa).
const p100 = w => w.custo / META * 100;
{
  const url = '/whey/porcentagem-de-proteina';
  const lista = frescos.filter(w => w.comp !== 'amino').sort((x, y) => y.perc - x.perc || x.custo - y.custo);
  const a = lista[0];
  const conc80 = lista.filter(w => w.perc >= 80).sort((x, y) => x.custo - y.custo)[0];
  const bom = lista.filter(w => w.perc >= 70 && ehWhey(w)).sort((x, y) => x.custo - y.custo)[0];
  const baixo = frescos.filter(w => w.perc < 60).sort((x, y) => x.perc - y.perc);
  if (a) {
    const faqs = [
      { q: 'Qual whey tem a maior porcentagem de proteína?', a: `Entre os ${lista.length} wheys que acompanhamos, o <strong>${esc(nomeProd(a))}</strong> tem a maior concentração: ${a.prot_por_dose}g de proteína em ${a.dose_g}g de pó (${a.perc}%).` },
      ...(conc80 ? [{ q: 'Qual o whey com 80% de proteína mais barato?', a: `Em ${dataBR(ultimaColeta)}, o mais barato com 80% ou mais de proteína é o <strong>${esc(nomeProd(conc80))}</strong> (${conc80.perc}%), por ${brl(conc80.preco)}: ${brl(p100(conc80))} a cada 100g de proteína.` }] : []),
      { q: 'Qual a porcentagem de proteína de um whey bom?', a: 'Whey concentrado de boa qualidade fica entre 70% e 80% de proteína; isolado passa de 85%. Abaixo de 60% boa parte do pó é carboidrato (maltodextrina), e abaixo de 50% já não compensa como fonte de proteína.' },
      { q: 'Como calcular a porcentagem de proteína do whey?', a: 'Divida a proteína da dose pelo peso da dose e multiplique por 100. Exemplo: 24g de proteína em 30g de pó = 80%. Os dois números estão na tabela nutricional do rótulo.' },
      ...(baixo.length ? [{ q: 'Qual whey tem pouca proteína?', a: `Na nossa lista, os de menor concentração hoje são ${baixo.slice(0, 3).map(w => `${esc(nomeProd(w))} (${w.perc}%)`).join(', ')}. São baratos no pote, mas caros por grama de proteína.` }] : []),
    ];
    geradas.push({ url, curto: '% de proteína de cada whey', tipo: 'conceito' });
    paginas.push(() => ({
      url,
      html: pagina({
        url, tag: 'Dado do rótulo',
        titulo: `Porcentagem de proteína de cada whey: ${a.marca} tem ${a.perc}% (${MesCurto})`,
        descricao: `Concentração real de proteína de ${lista.length} wheys (proteína por dose ÷ peso da dose), com o preço de 100g de proteína no Mercado Livre em ${dataBR(ultimaColeta)}.`,
        h1: `Qual whey tem <em>mais proteína</em> no pó?`,
        corpo: `  ${blocoRR({ data: dataBR(ultimaColeta), link: (bom || a).link_ml, nome: nomeProd(bom || a), marca: (bom || a).marca,
          texto: `<strong>Qual whey tem a maior porcentagem de proteína?</strong> Em ${dataBR(ultimaColeta)}, entre ${lista.length} wheys de marcas conhecidas, o <strong>${esc(nomeProd(a))}</strong> tem a maior concentração: <strong>${a.perc}%</strong> (${a.prot_por_dose}g em ${a.dose_g}g de pó).${bom && bom.id !== a.id ? `<br>Melhor custo com 70%+ (padrão de whey concentrado bom): <strong>${esc(nomeProd(bom))}</strong> (${bom.perc}%), ${brl(bom.preco)}, só ${brl(p100(bom))} por 100g de proteína.` : ''}`,
          btnTxt: `Ver ${esc((bom || a).marca)} por ${brl((bom || a).preco)} no Mercado Livre →`, nota: `Proteína e dose conferidas no rótulo; preço de ${dataBR(ultimaColeta)} às ${horaBR(ultimaColeta)}. ${NOTA_ML}` })}
  <p>A porcentagem de proteína diz <strong>quanto do pó é proteína de verdade</strong>. Whey concentrado bom fica entre 70% e 80%; isolado passa de 85%; abaixo de 60% sobra muito carboidrato. A conta é simples: proteína da dose ÷ peso da dose × 100.</p>
  <h2>Concentração de proteína dos ${lista.length} wheys</h2>
  <div class="tabela-wrap"><table class="tabela"><thead><tr><th>#</th><th>Whey</th><th>% proteína</th><th>Dose</th><th>R$ por 100g de proteína</th><th></th></tr></thead><tbody>
${lista.map((w, i) => `<tr><td class="pos">${i + 1}º</td><td>${foto('w' + w.id)}<strong>${esc(nomeProd(w))}</strong><br><small>${w.peso_g}g · ${brl(w.preco)}</small></td><td class="custo">${w.perc}%${w.perc < 50 ? ' ⚠' : ''}</td><td>${w.prot_por_dose}g em ${w.dose_g}g</td><td>${brl(p100(w))}</td><td>${btnML(w, 'Comprar →', { pos: i + 1, local: 'tabela' })}</td></tr>`).join('\n')}
</tbody></table></div>
  <p class="nota-tab">Wheys com aminoácidos adicionados (Profit, FTW) ficam fora: a proteína do rótulo soma aminoácidos soltos. <a href="/artigos/whey-com-colageno-ou-aminoacidos">Entenda</a>.</p>
  ${faqHTML(faqs)}
  ${linksRelacionados(url)}`,
        ld: [faqLD(faqs), itemListLD(lista, 'Whey por porcentagem de proteína')],
      }),
    }));
  }
}
{
  const url = '/whey/mais-proteina-por-dose';
  const lista = frescos.filter(w => w.comp !== 'amino' && w.perc >= 50).sort((x, y) => y.prot_por_dose - x.prot_por_dose || x.custo - y.custo);
  const a = lista[0];
  const de25 = lista.filter(w => w.prot_por_dose >= 25).sort((x, y) => x.custo - y.custo)[0];
  if (a) {
    const faqs = [
      { q: 'Qual whey tem mais proteína por dose?', a: `Em ${dataBR(ultimaColeta)}, é o <strong>${esc(nomeProd(a))}</strong>: ${a.prot_por_dose}g de proteína por dose de ${a.dose_g}g.` },
      ...(de25 ? [{ q: 'Qual o whey mais barato com 25g de proteína por dose?', a: `Em ${dataBR(ultimaColeta)}, é o <strong>${esc(nomeProd(de25))}</strong>: ${de25.prot_por_dose}g por dose, ${brl(de25.preco)} o pote (${brl(p100(de25))} a cada 100g de proteína).` }] : []),
      { q: 'Mais proteína por dose é melhor?', a: 'Não sozinho. Uma dose maior de pó também entrega mais proteína. Compare a porcentagem de proteína (proteína ÷ peso da dose) e o preço por grama de proteína.' },
      { q: 'Quanto de proteína deve ter uma dose de whey?', a: 'Entre 20g e 30g de proteína por dose é o normal para whey concentrado. Abaixo de 20g em dose de 30g indica muito carboidrato.' },
    ];
    geradas.push({ url, curto: 'Mais proteína por dose', tipo: 'conceito' });
    paginas.push(() => ({
      url,
      html: pagina({
        url, tag: 'Dado do rótulo',
        titulo: `Whey com mais proteína por dose: ${a.marca} com ${a.prot_por_dose}g (${MesCurto})`,
        descricao: `Ranking de ${lista.length} wheys pela proteína por dose (rótulo), com % de proteína e preço de 100g de proteína no Mercado Livre em ${dataBR(ultimaColeta)}.`,
        h1: `Whey com <em>mais proteína</em> por dose`,
        corpo: `  ${blocoRR({ data: dataBR(ultimaColeta), link: (de25 || a).link_ml, nome: nomeProd(de25 || a), marca: (de25 || a).marca,
          texto: `<strong>Qual whey tem mais proteína por dose?</strong> Em ${dataBR(ultimaColeta)}, o <strong>${esc(nomeProd(a))}</strong>, com <strong>${a.prot_por_dose}g</strong> em ${a.dose_g}g de pó (${a.perc}%).${de25 && de25.id !== a.id ? ` O mais barato com 25g+ por dose é o <strong>${esc(nomeProd(de25))}</strong>, a ${brl(p100(de25))} por 100g de proteína.` : ''}`,
          btnTxt: `Ver ${esc((de25 || a).marca)} por ${brl((de25 || a).preco)} no Mercado Livre →`, nota: `Dados do rótulo; preço de ${dataBR(ultimaColeta)} às ${horaBR(ultimaColeta)}. ${NOTA_ML}` })}
  <p>Proteína por dose é o número que aparece no rótulo, mas cada marca usa um tamanho de dose. Por isso a tabela mostra também a <strong>% de proteína</strong> e o <strong>preço de 100g de proteína</strong>, que é o que pesa no bolso.</p>
  <h2>Proteína por dose de ${lista.length} wheys</h2>
  <div class="tabela-wrap"><table class="tabela"><thead><tr><th>#</th><th>Whey</th><th>Proteína/dose</th><th>% proteína</th><th>R$ por 100g de proteína</th><th></th></tr></thead><tbody>
${lista.map((w, i) => `<tr><td class="pos">${i + 1}º</td><td>${foto('w' + w.id)}<strong>${esc(nomeProd(w))}</strong><br><small>${w.peso_g}g · ${brl(w.preco)}</small></td><td class="custo">${w.prot_por_dose}g <small>em ${w.dose_g}g</small></td><td>${w.perc}%</td><td>${brl(p100(w))}</td><td>${btnML(w, 'Comprar →', { pos: i + 1, local: 'tabela' })}</td></tr>`).join('\n')}
</tbody></table></div>
  <p class="nota-tab">Veja também a <a href="/whey/porcentagem-de-proteina">porcentagem de proteína de cada whey</a> e o <a href="/whey/preco-por-grama-de-proteina">preço por grama de proteína</a>.</p>
  ${faqHTML(faqs)}
  ${linksRelacionados(url)}`,
        ld: [faqLD(faqs), itemListLD(lista, 'Whey com mais proteína por dose')],
      }),
    }));
  }
}

// Escreve páginas (limpa as antigas geradas)
fs.rmSync('whey', { recursive: true, force: true });
fs.mkdirSync('whey');
for (const p of paginas) {
  const { url, html } = p();
  fs.writeFileSync(path.join('whey', url.replace('/whey/', '') + '.html'), html);
}

// Página /creatina no MESMO padrão visual da home do whey (abas, cards, "ver mais")
const CSS_HOME = fs.readFileSync('index.html', 'utf8').match(/<style>([\s\S]*?)<\/style>/)[1];
// Atalhos por orçamento/tamanho logo abaixo da Resposta rápida (igual à home, onde as páginas "até R$X"
// são as que mais convertem). Cada chip já mostra a marca e o preço da resposta daquela página.
function chipsCr() {
  const chips = geradas.filter(g => g.tipo === 'creatina-faixa' && g.melhor).map(g => `<a href="${g.url}" data-atalho="${esc(g.chip)}" style="flex:1;min-width:130px;background:#18191d;border:1px solid #2e2f35;border-radius:10px;padding:10px 12px;text-decoration:none;"><div style="color:#c8f135;font-family:'Bebas Neue',sans-serif;font-size:17px;letter-spacing:.5px;">${esc(g.chip)}</div><div style="color:#7a7c84;font-size:11px;line-height:1.35;">${esc(g.melhor.marca)} por ${brl(g.melhor.preco)}</div></a>`).join('');
  return chips ? `<div style="margin:-12px 0 24px;"><div style="color:#7a7c84;font-size:11px;text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px;">Quanto quer gastar? Qual tamanho?</div><div style="display:flex;flex-wrap:wrap;gap:8px;">${chips}</div></div>` : '';
}
function paginaRankingCreatina({ faqs, marcasCr }) {
  const POR_PAG = 5;
  const cards = creatinas.map((c, i) => {
    const pos = i + 1;
    const clase = pos <= 3 ? `pos-${pos}` : 'pos-other';
    const emoji = ['🥇', '🥈', '🥉'][i] || pos;
    return `<div class="card"${i >= POR_PAG ? ' hidden' : ''}><div class="card-pos ${clase}">${emoji}</div>
<div class="card-info">${foto('c' + c.id, 56)}<div class="card-name" style="display:flex;align-items:center;gap:6px;"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(c.nome)} · ${esc(c.marca)} · ${c.peso_g}g</span></div>${selosCard('c' + c.id, c.nota)}
<div class="card-pills"><span class="pill highlight">100% monohidratada</span><span class="pill">~${c.doses} doses de 3g</span>${c.creapure ? '<span class="pill highlight">Creapure</span>' : ''}</div>${sparkC(c)}</div>
<div class="card-bottom-row"><div class="pote-block"><div class="pote-valor">${brl(c.preco)}</div><div class="pote-sub">pote · ${c.peso_g}g</div></div>
<div class="meta-block"><div class="meta-label">por dose 3g</div><div class="meta-custo">${brl(c.dose3)}</div><div class="meta-sub">${brl(c.porGrama * 100)} / 100g</div></div>
${c.link_ml ? `<a href="${esc(c.link_ml)}" target="_blank" rel="noopener sponsored" class="btn-ml" ${dataAttrs(nomeCr(c), c.marca, pos, 'ranking')}>Mercado Livre →</a>` : ''}</div></div>`;
  }).join('\n');
  const restantes = Math.max(0, creatinas.length - POR_PAG);
  const c1 = creatinas[0];
  const titulo = `Melhor Creatina Custo-Benefício (${MesCurto}): Ranking por Preço`;
  const descricao = `Melhor creatina custo-benefício hoje: ${nomeCr(c1)}, ${brl(c1.dose3)} por dose. ${creatinas.length} creatinas monohidratadas puras pelo preço por dose.`;
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<!-- Gerado automaticamente por gerar.mjs — não edite à mão -->
<script async src="https://www.googletagmanager.com/gtag/js?id=G-V90KSFVZ2G"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-V90KSFVZ2G');</script>
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(titulo)}</title>
<meta name="description" content="${esc(curta(descricao))}">
<link rel="canonical" href="${SITE}/creatina">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon.png">
<meta property="og:title" content="${esc(titulo)}">
<meta property="og:description" content="${esc(curta(descricao))}">
<meta property="og:type" content="website">
<meta property="og:url" content="${SITE}/creatina">
<meta property="og:image" content="${SITE}/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=DM+Sans:wght@400;500;600&display=swap" rel="stylesheet">
<style>${CSS_HOME}
.card[hidden]{display:none}
details.edu-card summary{list-style:none}</style>
${ldScript([webPageLD('/creatina', titulo, ultimaCr), faqLD(faqs), itemListCr(creatinas, 'Ranking de creatina custo-benefício')])}
</head>
<body>
<header>
  <button type="button" class="menu-btn js-menu-abrir" data-origem="topo" aria-label="Abrir menu com todas as páginas">☰</button>
  <a class="logo" href="/"><em>WHEY</em><span>RANK</span></a>
  <div class="last-update"><span class="dot"></span><span>Preços de ${dataBR(ultimaCr)}</span></div>
</header>
${CAT_TABS('creatina')}
<section class="hero">
  <h1>Qual creatina sai <em>mais barata por dose?</em></h1>
  <p>Ranking por preço por grama de creatina pura — não só o preço do pote. Atualizado automaticamente.</p>
</section>
<section class="section" style="padding-bottom:0">
${respostaRapidaCr(creatinas, 'Qual a melhor creatina custo-benefício?')}
${chipsCr()}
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
${(() => { const cps = creatinas.filter(c => c.creapure); return cps.length >= 2 ? `<section class="section">
  <div class="section-title">MELHOR CREAPURE CUSTO-BENEFÍCIO</div>
  <p style="color:#e8e9ec;margin:0 0 10px;">Creapure é a creatina monohidratada alemã com controle de pureza próprio. Em ${dataBR(ultimaCr)}, a Creapure mais barata por 100g no Mercado Livre é a <strong>${esc(nomeCr(cps[0]))}</strong>: ${brl(cps[0].porGrama * 100)} por 100g, ou ${brl(cps[0].dose3)} por dose de 3g.</p>
  ${tabelaCr(cps.slice(0, 5))}
</section>` : ''; })()}
<p style="text-align:center;margin:8px 0 20px;"><a href="/creatina/ranking-geral" style="color:#c8f135;">Ver o ranking geral com todas as marcas (${creatinasTodas.length} creatinas) →</a></p>
<div class="nota-precos"><div class="nota-precos-inner"><div class="nota-icon">ℹ️</div><div class="nota-texto"><strong>Sobre os preços:</strong> coletados do Mercado Livre várias vezes por dia e podem variar. Como todas são creatina monohidratada pura, comparamos o preço por grama.</div></div></div>
<!-- GERADO:MENU -->
<!-- /GERADO:MENU -->
<div class="artigos-section faq-home">
  <div class="section-title">PERGUNTAS FREQUENTES</div>
  ${faqs.map(f => `<details class="edu-card" style="margin-bottom:6px;"><summary class="edu-titulo" style="cursor:pointer;">${esc(f.q)}</summary><p class="edu-texto" style="margin-top:8px;">${f.a}</p></details>`).join('\n  ')}
</div>
<footer>
  <p>Preços coletados automaticamente do Mercado Livre.</p>
  <p>Os links são de afiliado — ao comprar, você apoia o site sem pagar nada a mais. 🤝</p>
  <p style="margin-top:6px"><a href="/">Ranking de whey protein</a> · <a href="/metodologia">Como calculamos</a></p>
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
        url: u, tag: 'Creatina por marca', dataMod: ultimaCr,
        titulo: `Creatina ${m}: Preço e Vale a Pena? (${MesCurto})`,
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
  for (const FAIXA_CR of FAIXAS_CR) {
  const ate = creatinas.filter(c => c.preco <= FAIXA_CR);
  if (ate.length < 3) continue;
  {
    const u = `/creatina/ate-${FAIXA_CR}-reais`;
    const fq = [
      { q: `Qual a melhor creatina até R$${FAIXA_CR}?`, a: `Pelo preço por grama, hoje é a <strong>${esc(nomeCr(ate[0]))}</strong>: ${brl(ate[0].preco)}, ou ${brl(ate[0].dose3)} por dose de 3g.` },
      { q: `Creatina barata funciona?`, a: 'Sim, desde que seja creatina monohidratada pura de marca estabelecida. A substância é a mesma das mais caras; muda o preço, a embalagem e às vezes a matéria-prima (como a Creapure). Todas desta lista são 100% monohidratada.' },
      { q: `Quanto tempo dura um pote de creatina?`, a: ate.slice(0, 5).map(c => `${esc(nomeCr(c))}: ~${c.doses} dias tomando 3g por dia`).join('; ') + '.' },
    ];
    geradas.push({ url: u, curto: `Creatina até R$${FAIXA_CR}`, tipo: 'creatina-faixa', chip: `Até R$${FAIXA_CR}`, melhor: ate[0] });
    paginasCr.push(() => ({
      url: u, arquivo: `creatina/ate-${FAIXA_CR}-reais.html`,
      html: pagina({
        url: u, tag: 'Creatina · faixa de preço', dataMod: ultimaCr,
        titulo: `Melhor creatina até R$${FAIXA_CR} (${MesCurto}): ranking por preço`,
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

  // Por tamanho do pote: "creatina 1kg" e "creatina 300g" são buscas de quem já decidiu comprar.
  // Mesmo formato das páginas que mais convertem (/whey/ate-120-reais, /whey/1kg): pergunta no título,
  // Resposta rápida com produto e preço, tabela curta.
  const TAMANHOS_CR = [
    // Só 2 potes de 1kg no catálogo (dez/2026): a página junta 500g+ e atende quem busca "creatina 1kg".
    { slug: 'pote-grande', chip: 'Pote grande', curto: 'Creatina 1kg e pote grande', titulo: 'Melhor creatina 1kg e pote grande', filtro: c => c.peso_g >= 500, h1: 'Melhor creatina <em>1kg</em> e pote grande',
      pergunta: 'Qual a melhor creatina de 1kg ou pote grande?', tag: 'Creatina · pote grande',
      intro: 'Potes de <strong>500g a 1kg</strong> de creatina monohidratada pura, de marcas conhecidas, ordenados pelo preço por dose de 3g. Pote grande quase sempre sai mais barato por dose, e a creatina dura bem: é para tomar todo dia.',
      fq: (l, outros) => [
        { q: 'Creatina de 1kg compensa?', a: outros.length ? `Hoje a melhor em pote grande (${esc(nomeCr(l[0]))}) sai a ${brl(l[0].dose3)} por dose de 3g, contra ${brl(outros[0].dose3)} da melhor em pote de até 300g (${esc(nomeCr(outros[0]))}). ${l[0].dose3 < outros[0].dose3 ? `São ${Math.round((1 - l[0].dose3 / outros[0].dose3) * 100)}% a menos por dose.` : 'Hoje o pote menor está mais em conta por dose.'}` : 'Compare pelo preço por dose de 3g, não pelo preço do pote.' },
        { q: 'Quanto tempo dura 1kg de creatina?', a: 'Tomando 3g por dia, cerca de 333 dias (uns 11 meses). Com 5g por dia, uns 200 dias. Creatina em pó, bem fechada e longe de umidade, aguenta esse tempo sem problema (confira a validade no pote).' },
      ] },
    { slug: 'pote-pequeno', chip: 'Pote pequeno', curto: 'Creatina pote pequeno (até 300g)', titulo: 'Melhor creatina 300g', filtro: c => c.peso_g <= 300, h1: 'Melhor creatina em <em>pote pequeno</em> (até 300g)',
      pergunta: 'Qual a melhor creatina de 300g?', tag: 'Creatina · pote pequeno',
      intro: 'Potes de <strong>até 300g</strong> de creatina monohidratada pura, de marcas conhecidas, ordenados pelo preço por dose de 3g. Bom para gastar menos agora ou para testar antes de comprar um pote grande.',
      fq: (l, outros) => [
        { q: 'Qual a creatina de 300g mais barata?', a: (() => { const c = [...l].sort((x, y) => x.preco - y.preco)[0]; return `O pote mais barato hoje é a <strong>${esc(nomeCr(c))}</strong>, por ${brl(c.preco)} (${brl(c.dose3)} por dose de 3g).`; })() },
        { q: 'Quanto tempo dura uma creatina de 300g?', a: 'Tomando 3g por dia, 100 dias (pouco mais de 3 meses). Com 5g por dia, 60 dias.' },
        { q: 'Vale mais comprar pote pequeno ou grande?', a: outros.length ? `Por dose, o grande costuma ganhar: a melhor creatina de 500g ou mais sai a ${brl(outros[0].dose3)} por dose, contra ${brl(l[0].dose3)} da melhor de até 300g. O pequeno vale para gastar menos agora.` : 'Por dose, potes maiores costumam sair mais baratos.' },
      ] },
  ];
  // Ranking geral de creatina: todas as monohidratadas puras que acompanhamos, inclusive marca sem laudo (com aviso e link de análise)
  if (creatinasTodas.length > creatinas.length) {
    const lista = creatinasTodas;
    const u = '/creatina/ranking-geral';
    const a = lista[0], conhecida = lista.find(c => !c.semLaudo), cp = lista.find(c => c.creapure), kg = lista.find(c => c.peso_g >= 1000);
    const dt = dataBR(ultimaCr);
    const lin = c => `${esc(nomeCr(c))}: <strong>${brl(c.porGrama * 100)} por 100g</strong> (${brl(c.dose3)} por dose de 3g, ${brl(c.preco)} o pote)${c.semLaudo ? ' ⚠ sem laudo' : ''}`;
    const fq = [
      { q: 'Qual a creatina mais barata por 100g no Mercado Livre?', a: `Em ${dt}, sem filtro de marca, é a <strong>${esc(nomeCr(a))}</strong>: ${brl(a.porGrama * 100)} por 100g (${brl(a.dose3)} por dose de 3g).${a.semLaudo ? ' A marca não tem laudo conhecido.' : ''}${conhecida && conhecida !== a ? ` A mais barata de marca conhecida é a ${esc(nomeCr(conhecida))}, a ${brl(conhecida.porGrama * 100)} por 100g.` : ''}` },
      ...(cp ? [{ q: 'Qual a creatina Creapure mais barata?', a: `Em ${dt}, é a <strong>${esc(nomeCr(cp))}</strong>: ${brl(cp.porGrama * 100)} por 100g (${brl(cp.dose3)} por dose de 3g).` }] : []),
      ...(kg ? [{ q: 'Qual a creatina de 1kg mais barata?', a: `Em ${dt}, é a <strong>${esc(nomeCr(kg))}</strong>, por ${brl(kg.preco)} (${brl(kg.porGrama * 100)} por 100g).${kg.semLaudo ? ' A marca não tem laudo conhecido.' : ''}` }] : []),
      { q: 'O que é "marca sem laudo"?', a: 'É uma marca que não está entre as que têm laudos ou análises de pureza conhecidas. A creatina pode ser boa, mas o teor real pode ser menor que o do rótulo. Antes de comprar, vale ver uma análise independente (o link ao lado de cada uma abre análises em vídeo).' },
    ];
    geradas.push({ url: u, curto: 'Ranking geral de creatina (todas as marcas)', tipo: 'creatina-faixa', chip: 'Todas as marcas', melhor: a });
    paginasCr.push(() => ({
      url: u, arquivo: 'creatina/ranking-geral.html',
      html: pagina({
        url: u, tag: 'Creatina · ranking geral', dataMod: ultimaCr,
        ld: [itemListCr(lista, 'Creatina mais barata por 100g no Mercado Livre'), faqLD(fq)],
        titulo: `Creatina mais barata por 100g no Mercado Livre: ranking geral (${MesCurto})`,
        descricao: `Em ${dt}, a creatina mais barata por 100g no Mercado Livre é a ${nomeCr(a)}: ${brl(a.porGrama * 100)}/100g. ${lista.length} creatinas monohidratadas puras de todas as marcas.`,
        h1: 'Creatina mais barata por 100g: <em>ranking geral</em>',
        corpo: `  ${blocoRR({ data: dt, link: a.link_ml, nome: nomeCr(a), marca: a.marca,
          texto: `<strong>Qual a creatina mais barata por 100g no Mercado Livre?</strong> Em ${dt}, de qualquer marca, é a ${lin(a)}.` +
            (a.semLaudo ? `<br><span style="color:#ff9f5c;">⚠ ${esc(a.marca)} não tem laudo conhecido: o teor real pode ser menor que o do rótulo. Antes de comprar, ${linkAnalise(a.marca, 'creatina', 'veja análises em vídeo')}.</span>` : '') +
            (conhecida && conhecida !== a ? `<br>Mais barata de marca conhecida: ${lin(conhecida)}.` : '') +
            (cp ? `<br>Creapure mais barata: ${lin(cp)}.` : ''),
          extra: a.semLaudo && conhecida ? `<a href="${esc(conhecida.link_ml)}" target="_blank" rel="sponsored noopener" class="btn-ml" ${dataAttrs(nomeCr(conhecida), conhecida.marca, 2, 'resposta')} style="${ESTILO_RR_BTN2}">Prefere marca conhecida? ${esc(conhecida.marca)} ${conhecida.peso_g}g por ${brl(conhecida.preco)} →</a>` : '',
          btnTxt: `Ver ${esc(a.marca)} por ${brl(a.preco)} no Mercado Livre →`, nota: `${lista.length} creatinas do Mercado Livre, preços de ${dt}. ${NOTA_ML}` })}
  <p>Aqui entram <strong>todas as creatinas monohidratadas puras em pó</strong> que acompanhamos no Mercado Livre, de qualquer marca, ordenadas pelo <strong>preço por 100g</strong>. Marca sem laudo conhecido leva o aviso ⚠ e um link para análises em vídeo. Quer só marcas conhecidas? Veja o <a href="/creatina">ranking principal</a>.</p>
  <div class="fg" style="display:flex;gap:8px;flex-wrap:wrap;margin:8px 0 12px;"><style>.fg-btn{background:#202127;color:#e8e9ec;border:1px solid #3a3b42;border-radius:99px;padding:6px 12px;font-size:13px;cursor:pointer}.fg-btn.on{background:#c8f135;color:#111;border-color:#c8f135}</style>
    <button class="fg-btn" data-f="laudo">Com laudo (marca conhecida)</button><button class="fg-btn" data-f="cp">Só Creapure</button><button class="fg-btn" data-f="kg">Pote de 1kg</button></div>
  <div id="tab-crg">${tabelaCr(lista)}</div>
  <script>(function(){var f={};document.querySelectorAll('.fg-btn').forEach(function(x){x.addEventListener('click',function(){var t=document.getElementById('tab-crg');t.querySelectorAll('.rk-mais').forEach(function(r){r.classList.remove('rk-mais')});var vm=t.querySelector('.rk-ver-mais');if(vm)vm.remove();var k=x.dataset.f;f[k]=!f[k];x.classList.toggle('on',f[k]);var n=0;t.querySelectorAll('tbody tr').forEach(function(tr){var ok=(!f.laudo||tr.dataset.laudo==='1')&&(!f.cp||tr.dataset.cp==='1')&&(!f.kg||+tr.dataset.peso>=1000);tr.style.display=ok?'':'none';if(ok){n++;tr.querySelector('.pos').textContent=n+'º';}});if(window.gtag)gtag('event','filtro_geral',{filtro:'cr_'+k,ativo:!!f[k]});});});})();</script>
  ${SCRIPT_ANALISE}
  ${faqHTML(fq)}
  <p><a href="/creatina">Ver o ranking principal de creatina →</a></p>`,
      }),
    }));
  }
  for (const T of TAMANHOS_CR) {
    const lista = creatinas.filter(T.filtro);
    if (lista.length < 3) continue;
    const outros = creatinas.filter(c => !T.filtro(c));
    const u = `/creatina/${T.slug}`;
    const fq = [
      { q: T.pergunta, a: `Pelo preço por dose, hoje é a <strong>${esc(nomeCr(lista[0]))}</strong>: ${brl(lista[0].preco)}, ou ${brl(lista[0].dose3 * 30)} por mês tomando 3g por dia.` },
      ...T.fq(lista, outros),
    ];
    geradas.push({ url: u, curto: T.curto, tipo: 'creatina-faixa', chip: T.chip, melhor: lista[0] });
    paginasCr.push(() => ({
      url: u, arquivo: `creatina/${T.slug}.html`,
      html: pagina({
        url: u, tag: T.tag, dataMod: ultimaCr,
        titulo: `${T.titulo} (${MesCurto}): ${lista[0].marca} por ${brl(lista[0].preco)}`,
        descricao: `${T.pergunta} Hoje é a ${nomeCr(lista[0])} (${brl(lista[0].preco)}). ${lista.length} creatinas monohidratadas puras pelo preço por dose.`,
        h1: T.h1,
        corpo: `  ${respostaRapidaCr(lista, T.pergunta)}
  <p>${T.intro}</p>
  ${tabelaCr(lista)}
  ${faqHTML(fq)}
  <p><a href="/creatina">Ver o ranking completo de creatina →</a></p>
  ${linksRelacionados(u)}`,
        ld: [faqLD(fq), itemListCr(lista, T.curto)],
      }),
    }));
  }
}
fs.rmSync('creatina', { recursive: true, force: true });
fs.rmSync('creatina.html', { force: true });
if (paginasCr.length) fs.mkdirSync('creatina');
for (const p of paginasCr) { const { arquivo, html } = p(); fs.writeFileSync(arquivo, comOG(comRobots(html))); }

// ── Pré-treino ─────────────────────────────────────────────
// Ranking por preço por dose, SEMPRE com os componentes da dose em destaque: dose barata e fraca
// não é custo-benefício. Selos comparam cada ativo com a dose usada nos estudos.
const ptResp = await fetch(`${SUPABASE_URL}/rest/v1/pretreinos?select=*&ativo=eq.true`, {
  headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
});
const pretreinos = (ptResp.ok ? await ptResp.json() : [])
  .filter(p => p.preco_atual && p.link_ml && p.doses > 0 && p.disponivel !== false && (hoje - new Date(p.preco_atualizado_em)) / 864e5 <= DIAS_FRESCO)
  .map(p => {
    regFoto(p.link_ml, 'p' + p.id);
    const preco = Number(p.preco_atual);
    const eficazes = [p.cafeina_mg >= 150, p.beta_alanina_mg >= 2000, p.citrulina_mg >= 6000, p.creatina_mg >= 3000].filter(Boolean).length;
    return { ...p, preco, porDose: preco / p.doses, eficazes, semLaudo: !MARCAS_SUP.has(p.marca) };
  })
  // Primeiro os que têm 2+ ativos na dose dos estudos, depois o resto; dentro de cada grupo, menor preço por dose.
  // Assim o 1º do ranking é sempre o recomendado na resposta rápida.
  .sort((a, b) => (b.eficazes >= 2) - (a.eficazes >= 2) || a.porDose - b.porDose);
const maisBaratoPt = pretreinos.reduce((m, p) => (!m || p.porDose < m.porDose ? p : m), null);
// Artigos de pré-treino (arquivos em artigos/; listados na página /pre-treino e nas subpáginas)
const ARTIGOS_PT = [
  ['melhor-pre-treino-para-iniciantes', 'Melhor pré-treino para iniciantes', 'Quanto de cafeína, o que precisa ter e como começar'],
  ['citrulina-no-pre-treino', 'Citrulina no pré-treino: por que 50mg não é citrulina', 'O truque do rótulo que aparece em vários pré-treinos'],
  ['pre-treino-com-creatina-vale-a-pena', 'Pré-treino com creatina vale a pena?', 'A conta da dose contra a creatina pura'],
  ['como-ler-rotulo-pre-treino', 'Como ler o rótulo do pré-treino', 'Porção, doses, blend e o que conferir antes de comprar'],
  ['cafeina-no-pre-treino-quanto-e-seguro', 'Quanto de cafeína tem no pré-treino', 'E quanto é seguro por dia'],
  ['pre-treino-sem-cafeina-funciona', 'Pré-treino sem cafeína funciona?', 'Para quem treina à noite ou não tolera estimulante'],
  ['beta-alanina-formigamento-dose', 'Beta-alanina: formigamento e dose', 'Por que coça e por que todo pré-treino tem 2g'],
  ['pre-treino-faz-mal', 'Pré-treino faz mal?', 'Efeitos colaterais e quem não deve tomar'],
  ['pre-treino-ou-cafe', 'Pré-treino ou café: qual compensa?', 'A conta do custo por dose de cafeína'],
].filter(([s]) => fs.existsSync(`artigos/${s}.html`));
const nomePt = p => `${p.nome} ${p.marca}${p.sabor ? ' ' + p.sabor : ''} ${p.peso_g}g`;
const btnPt = (p, txt = 'Comprar →', { pos = 0, local = '' } = {}) => p.link_ml ? `<a href="${esc(p.link_ml)}" target="_blank" rel="sponsored noopener" class="btn-ml" ${dataAttrs(nomePt(p), p.marca, pos, local)}>${txt}</a>` : '';
const ultimaPt = pretreinos.map(p => p.preco_atualizado_em).filter(Boolean).sort().pop();
const gDose = p => `${String(p.porcao_g).replace('.', ',')}g`; // tamanho da dose (porção do rótulo)
const mgTxt = mg => mg >= 1000 ? `${(mg / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}g` : `${mg}mg`;
const intensidade = mg => !mg ? 'sem cafeína' : mg < 150 ? 'leve' : mg < 300 ? 'moderada' : mg < 400 ? 'forte' : 'muito forte';
// Selos: ok = dose dos estudos · parcial = abaixo · simb = quantidade simbólica (marketing) · neutro = informativo
function selosPt(p) {
  const s = [];
  s.push(p.cafeina_mg ? { c: p.cafeina_mg >= 150 ? 'ok' : 'parcial', t: `☕ ${p.cafeina_mg}mg cafeína · ${intensidade(p.cafeina_mg)}` } : { c: 'neutro', t: '🌙 Sem cafeína' });
  if (p.beta_alanina_mg) s.push({ c: p.beta_alanina_mg >= 2000 ? 'ok' : 'parcial', t: `Beta-alanina ${mgTxt(p.beta_alanina_mg)}` });
  if (p.creatina_mg) s.push({ c: p.creatina_mg >= 3000 ? 'ok' : 'parcial', t: `Creatina ${mgTxt(p.creatina_mg)}${p.creatina_mg < 3000 ? ' (abaixo de 3g)' : ''}` });
  if (p.citrulina_mg) s.push({ c: p.citrulina_mg >= 6000 ? 'ok' : p.citrulina_mg >= 1000 ? 'parcial' : 'simb', t: p.citrulina_mg < 1000 ? `⚠ "Citrulina" ${p.citrulina_mg}mg: quantidade simbólica` : `Citrulina ${mgTxt(p.citrulina_mg)}` });
  if (p.arginina_mg) s.push({ c: 'neutro', t: `Arginina ${mgTxt(p.arginina_mg)}` });
  if (p.taurina_mg) s.push({ c: 'neutro', t: `Taurina ${mgTxt(p.taurina_mg)}` });
  if (p.tirosina_mg) s.push({ c: 'neutro', t: `Tirosina ${mgTxt(p.tirosina_mg)}` });
  if (p.blend_proprietario) s.push({ c: 'simb', t: '⚠ Blend proprietário: doses escondidas' });
  if (p.semLaudo) s.push(PILL_LAUDO);
  return s;
}
const ESTILO_SELO = {
  ok: 'border-color:rgba(200,241,53,.45);color:#c8f135;background:rgba(200,241,53,.08)',
  parcial: 'border-color:rgba(255,200,60,.45);color:#ffc83c;background:rgba(255,200,60,.07)',
  simb: 'border-color:rgba(255,92,92,.45);color:#ff5c5c;background:rgba(255,92,92,.07)',
  neutro: '',
};
const pillsPt = p => `<span class="pill" style="font-weight:700;color:#e8e9ec;border-color:#4a4b52;">⚖ Dose de ${gDose(p)}</span>` + selosPt(p).map(s => `<span class="pill" style="${ESTILO_SELO[s.c]}">${esc(s.t)}</span>`).join('');
const resumoPt = p => `${intensidade(p.cafeina_mg) === 'sem cafeína' ? 'sem cafeína' : `${p.cafeina_mg}mg de cafeína`}${p.beta_alanina_mg ? `, ${mgTxt(p.beta_alanina_mg)} de beta-alanina` : ''}${p.creatina_mg ? `, ${mgTxt(p.creatina_mg)} de creatina` : ''}${p.citrulina_mg >= 1000 ? `, ${mgTxt(p.citrulina_mg)} de citrulina` : ''}`;

function respostaRapidaPt(lista, pergunta) {
  // Recomenda o mais barato por dose entre os que têm ao menos 2 ativos em dose eficaz (ou o 1º, se nenhum tiver)
  const a = lista.find(p => p.eficazes >= 2 && !p.semLaudo) || lista.find(p => !p.semLaudo) || lista[0];
  const b = lista.find(p => p.marca !== a.marca && p.eficazes >= 2 && !p.semLaudo);
  const z = lista.find(p => p.eficazes >= 2); // mais barato dos completos, mesmo sem laudo
  const linhaZ = z && z !== a && z.semLaudo && z.porDose < a.porDose ? `<br><span style="color:#9a9ca4;font-size:13px;">Mais barato por dose: ${esc(nomePt(z))}, ${brl(z.porDose)}, mas a marca não tem laudo conhecido (${linkAnalise(z.marca, z.nome)}).</span>` : '';
  return blocoRR({
    data: dataBR(ultimaPt), link: a.link_ml, nome: nomePt(a), marca: a.marca, extra: btnOutraPt(b),
    texto: `<strong>${pergunta}</strong><br>Em ${dataBR(ultimaColeta)}, é o <strong>${esc(nomePt(a))}</strong>, por <strong>${brl(a.preco)}</strong> (<strong>${brl(a.porDose)} por dose</strong>).<br><span style="font-size:13px;">Por dose: ${resumoPt(a)}.</span>${selos('p' + a.id, a.nota) ? '<br>' + selos('p' + a.id, a.nota) : ''}${linhaZ}${a.semLaudo ? avisoSup(a, a.nome) : ''}`,
    btnTxt: `Ver ${esc(a.marca)} por ${brl(a.preco)} no Mercado Livre →`,
    nota: `Preço visto em ${dataBR(ultimaPt)} às ${horaBR(ultimaPt)}. Indicado = mais barato por dose entre os que têm 2+ ativos na dose dos estudos.`,
  });
}

// Respostas rápidas dos outros modos de ordenação da página /pre-treino
// "Outra marca" como 2º botão (antes era só texto): /pre-treino teve 29 visitas e 0 cliques em 12–18/12
// com um único botão de marca pouco conhecida.
const btnOutraPt = b => b?.link_ml ? `<a href="${esc(b.link_ml)}" target="_blank" rel="sponsored noopener" class="btn-ml" ${dataAttrs(nomePt(b), b.marca, 2, 'resposta')} style="${ESTILO_RR_BTN2}">Outra marca: ${esc(b.nome)} ${esc(b.marca)}, ${brl(b.porDose)} por dose →</a>` : '';
function rrPtModo(a, b, pergunta, extra, nota) {
  return blocoRR({
    data: dataBR(ultimaPt), link: a.link_ml, nome: nomePt(a), marca: a.marca, extra: btnOutraPt(b),
    texto: `<strong>${pergunta}</strong><br>Em ${dataBR(ultimaColeta)}, é o <strong>${esc(nomePt(a))}</strong>, por <strong>${brl(a.preco)}</strong> (<strong>${brl(a.porDose)} por dose</strong>).<br><span style="font-size:13px;">Por dose: ${resumoPt(a)}. ${extra}</span>${selos('p' + a.id, a.nota) ? '<br>' + selos('p' + a.id, a.nota) : ''}${a.semLaudo ? avisoSup(a, a.nome) : ''}`,
    btnTxt: `Ver ${esc(a.marca)} por ${brl(a.preco)} no Mercado Livre →`,
    nota: `Preço visto em ${dataBR(ultimaPt)} às ${horaBR(ultimaPt)}. ${nota}`,
  });
}
function respostasModosPt(lista) {
  const porPreco = [...lista].sort((x, y) => x.porDose - y.porDose);
  const porComp = [...lista].sort((x, y) => y.eficazes - x.eficazes || x.porDose - y.porDose);
  const outra = (l, a) => l.find(p => p.marca !== a.marca && !p.semLaudo);
  const p = porPreco[0], c = porComp.find(x => !x.semLaudo) || porComp[0];
  return {
    preco: rrPtModo(p, outra(porPreco, p), 'Qual o pré-treino mais barato por dose?',
      p.eficazes >= 2 ? `${p.eficazes} dos 4 ativos principais vêm na dose dos estudos.` : `Atenção: só ${p.eficazes} dos 4 ativos principais vem na dose dos estudos, por isso ele não é o nosso indicado de custo-benefício.`,
      'Ordenado só pelo preço de cada dose.'),
    comp: rrPtModo(c, outra(porComp, c), 'Qual o pré-treino mais completo?',
      `São ${c.eficazes} dos 4 ativos principais na dose dos estudos, o máximo da lista; entre os que empatam, é o de menor preço por dose.`,
      'Ordenado por número de ativos na dose dos estudos (cafeína 150mg+, beta-alanina 2g+, creatina 3g+, citrulina 6g+) e, no empate, pelo preço por dose.'),
  };
}

function tabelaPt(lista) {
  return rk(`<div class="tabela-wrap"><table class="tabela">
<thead><tr><th>#</th><th>Pré-treino</th><th>Pote</th><th>Por dose</th><th>Cafeína</th><th>Beta-alanina</th><th>Creatina</th><th>Citrulina</th><th></th></tr></thead>
<tbody>
${lista.map((p, i) => `<tr><td class="pos">${i + 1}º</td><td>${foto('p' + p.id)}<strong>${esc(nomePt(p))}</strong><br><small>${p.doses} doses de ${String(p.porcao_g).replace('.', ',')}g</small></td><td>${brl(p.preco)}</td><td class="custo">${brl(p.porDose)}</td><td>${p.cafeina_mg ? p.cafeina_mg + 'mg' : 'sem'}</td><td>${p.beta_alanina_mg ? mgTxt(p.beta_alanina_mg) : '—'}</td><td>${p.creatina_mg ? mgTxt(p.creatina_mg) : '—'}</td><td>${p.citrulina_mg ? (p.citrulina_mg < 1000 ? `⚠ ${p.citrulina_mg}mg` : mgTxt(p.citrulina_mg)) : '—'}</td><td>${btnPt(p, 'Comprar →', { pos: i + 1, local: 'tabela' })}</td></tr>`).join('\n')}
</tbody></table></div>`) + `
<p class="nota-tab">Preços do Mercado Livre coletados em ${dataBR(ultimaPt)}; podem variar. Por dose = preço do pote ÷ nº de doses do rótulo. Quantidades por dose, conferidas no rótulo.</p>`;
}
const itemListPt = (lista, nome) => ({
  '@type': 'ItemList', name: nome, itemListOrder: 'https://schema.org/ItemListOrderAscending',
  numberOfItems: Math.min(lista.length, 10),
  itemListElement: lista.slice(0, 10).map((p, i) => ({ '@type': 'ListItem', position: i + 1, name: nomePt(p) })),
});
const REF_PT = `<h2>Quanto de cada ingrediente funciona?</h2>
  <div class="tabela-wrap"><table class="tabela"><thead><tr><th>Ingrediente</th><th>Dose usada nos estudos</th><th>Para quê</th></tr></thead><tbody>
  <tr><td><strong>Cafeína</strong></td><td>3 a 6 mg por kg (≈200–400mg para 70kg)</td><td>Energia, foco, menos percepção de esforço</td></tr>
  <tr><td><strong>Beta-alanina</strong></td><td>3,2 a 6,4g por dia, todo dia (efeito acumulativo)</td><td>Séries longas, menos queimação. O formigamento é normal</td></tr>
  <tr><td><strong>Citrulina</strong></td><td>6g de L-citrulina ou 8g de citrulina malato</td><td>Fluxo de sangue ("pump") e resistência</td></tr>
  <tr><td><strong>Creatina</strong></td><td>3 a 5g por dia, todo dia</td><td>Força e potência (efeito acumulativo, não imediato)</td></tr>
  <tr><td><strong>Arginina</strong></td><td>—</td><td>Evidência fraca por via oral; aparece muito no rótulo, entrega pouco</td></tr>
  </tbody></table></div>
  <p>Os pré-treinos nacionais da lista trazem no máximo 2g de beta-alanina por dose. "Citrulina" com dezenas de miligramas (às vezes como L-citrulinil-arginina) é quantidade simbólica: os estudos usam milhares.</p>`;
const AVISO_PT = `<p style="font-size:12px;color:#7a7c84;border-left:3px solid #ff5c5c;padding-left:10px;">⚠ Pré-treino com cafeína não é indicado para menores de 18 anos, gestantes, lactantes, hipertensos ou cardíacos. Não some com café, energético ou termogênico, e evite à noite. Na dúvida, fale com um médico ou nutricionista.</p>`;

function paginaRankingPt({ faqs, marcasPt }) {
  const POR_PAG = 6;
  const cards = pretreinos.map((p, i) => {
    const pos = i + 1;
    const clase = pos <= 3 ? `pos-${pos}` : 'pos-other';
    const emoji = ['🥇', '🥈', '🥉'][i] || pos;
    const sep = i > 0 && p.eficazes < 2 && pretreinos[i - 1].eficazes >= 2
      ? `<div class="card-sep"${i >= POR_PAG ? ' hidden' : ''} style="color:#ffc947;font-size:12px;font-weight:600;padding:14px 4px 4px;border-top:1px dashed #2e2f35;margin-top:6px;">Menos completos: só 0 ou 1 ativo na dose dos estudos, mesmo quando a dose sai mais barata</div>
`
      : '';
    return sep + `<div class="card"${i >= POR_PAG ? ' hidden' : ''} data-i="${i}" data-pd="${p.porDose.toFixed(4)}" data-ef="${p.eficazes}"><div class="card-pos ${clase}">${emoji}</div>
<div class="card-info">${foto('p' + p.id, 56)}<div class="card-name" style="display:flex;align-items:center;gap:6px;"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(p.nome)} · ${esc(p.marca)} · ${p.peso_g}g</span></div>${selosCard('p' + p.id, p.nota)}
<div class="card-pills">${pillsPt(p)}</div></div>
<div class="card-bottom-row"><div class="pote-block"><div class="pote-valor">${brl(p.preco)}</div><div class="pote-sub">pote · ${p.doses} doses de ${gDose(p)}</div></div>
<div class="meta-block"><div class="meta-label">por dose de ${gDose(p)}</div><div class="meta-custo">${brl(p.porDose)}</div><div class="meta-sub">${p.eficazes} de 4 ativos em dose eficaz</div></div>
${btnPt(p, 'Mercado Livre →', { pos, local: 'ranking' })}</div></div>`;
  }).join('\n');
  const restantes = Math.max(0, pretreinos.length - POR_PAG);
  const p1 = pretreinos[0];
  const titulo = `Melhor Pré-Treino Custo-Benefício (${MesCurto}): Preço por Dose e Composição`;
  const descricao = `Melhor pré-treino custo-benefício hoje: ${nomePt(p1)}, ${brl(p1.porDose)} por dose. ${pretreinos.length} pré-treinos comparados pelo preço por dose e pelo que vem em cada dose.`;
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<!-- Gerado automaticamente por gerar.mjs — não edite à mão -->
<script async src="https://www.googletagmanager.com/gtag/js?id=G-V90KSFVZ2G"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-V90KSFVZ2G');</script>
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(titulo)}</title>
<meta name="description" content="${esc(curta(descricao))}">
<link rel="canonical" href="${SITE}/pre-treino">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon.png">
<meta property="og:title" content="${esc(titulo)}">
<meta property="og:description" content="${esc(curta(descricao))}">
<meta property="og:type" content="website">
<meta property="og:url" content="${SITE}/pre-treino">
<meta property="og:image" content="${SITE}/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=DM+Sans:wght@400;500;600&display=swap" rel="stylesheet">
<style>${CSS_HOME}
.card[hidden]{display:none}
.card-pills{flex-wrap:wrap}
details.edu-card summary{list-style:none}
.ref-pt{max-width:900px;margin:0 auto;padding:0 24px 8px;color:#7a7c84;font-size:13px}
.ref-pt h2{font-family:'Bebas Neue',sans-serif;color:#e8e9ec;font-size:22px;letter-spacing:.5px;margin:18px 0 8px;font-weight:400}
.ref-pt .tabela-wrap{overflow-x:auto}.ref-pt .tabela{width:100%;border-collapse:collapse;font-size:13px}
.ref-pt .tabela th{text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.5px;padding:6px 8px;border-bottom:1px solid #2e2f35}
.ref-pt .tabela td{padding:8px;border-bottom:1px solid #2e2f35}.ref-pt strong{color:#e8e9ec}</style>
${ldScript([webPageLD('/pre-treino', titulo, ultimaPt), faqLD(faqs), itemListPt(pretreinos, 'Ranking de pré-treino por preço por dose')])}
</head>
<body>
<header>
  <button type="button" class="menu-btn js-menu-abrir" data-origem="topo" aria-label="Abrir menu com todas as páginas">☰</button>
  <a class="logo" href="/"><em>WHEY</em><span>RANK</span></a>
  <div class="last-update"><span class="dot"></span><span>Preços de ${dataBR(ultimaPt)}</span></div>
</header>
${CAT_TABS('pt')}
<section class="hero">
  <h1>Qual pré-treino entrega <em>mais por dose?</em></h1>
  <p>Preço por dose, com cafeína, beta-alanina, creatina e citrulina de cada um, conferidos no rótulo. Atualizado automaticamente.</p>
</section>
<section class="section" style="padding-bottom:0">
  <div class="modos-pt" role="tablist" style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0 0;">
    <button type="button" data-modo="cb" class="modo-pt ativo">⭐ Custo-benefício</button>
    <button type="button" data-modo="preco" class="modo-pt">💰 Mais barato</button>
    <button type="button" data-modo="comp" class="modo-pt">🧪 Mais completo</button>
  </div>
  <style>.modo-pt{background:#18191d;border:1px solid #2e2f35;color:#7a7c84;font:600 12px 'DM Sans',sans-serif;padding:7px 10px;border-radius:20px;cursor:pointer}.modo-pt.ativo{background:rgba(200,241,53,.1);border-color:#c8f135;color:#c8f135}[data-rr] .resposta-rapida{margin-top:12px!important}</style>
<div data-rr="cb">${respostaRapidaPt(pretreinos, 'Qual o melhor pré-treino custo-benefício?')}</div>
${(() => { const r = respostasModosPt(pretreinos); return `<div data-rr="preco" hidden>${r.preco}</div>
<div data-rr="comp" hidden>${r.comp}</div>`; })()}
</section>
<section class="section">
  <div class="section-title">RANKING DE PRÉ-TREINO</div>
  <p id="modo-desc" style="color:#7a7c84;font-size:12px;margin:0 0 10px;">No topo, os que têm pelo menos 2 ativos na dose dos estudos, do menor para o maior preço por dose. Abaixo, os que entregam menos, mesmo quando a dose sai mais barata.</p>
  <div class="filtros">
    <span class="filtro-badge" style="${ESTILO_SELO.ok}">● dose dos estudos</span>
    <span class="filtro-badge" style="${ESTILO_SELO.parcial}">● abaixo da dose</span>
    <span class="filtro-badge" style="${ESTILO_SELO.simb}">● quantidade simbólica</span>
    <span class="filtro-badge">✓ Rótulo conferido</span>
  </div>
  <div id="ranking-list" style="display:flex">
${cards}
  </div>
  ${restantes ? `<button id="btn-mais" style="width:100%;padding:12px;background:transparent;border:1px solid #2e2f35;border-radius:12px;color:#7a7c84;font-size:13px;font-family:'DM Sans',sans-serif;cursor:pointer;margin-top:4px;">Ver mais ${Math.min(POR_PAG, restantes)} pré-treinos</button>` : ''}
</section>
<div class="ref-pt">
  ${AVISO_PT}
  ${REF_PT}
</div>
<div class="nota-precos"><div class="nota-precos-inner"><div class="nota-icon">ℹ️</div><div class="nota-texto"><strong>Sobre os preços:</strong> coletados do Mercado Livre várias vezes por dia e podem variar. Preço por dose = preço do pote ÷ número de doses do rótulo. "Ativos em dose eficaz" conta cafeína (150mg+), beta-alanina (2g+), creatina (3g+) e citrulina (6g+).</div></div></div>
<!-- GERADO:MENU -->
<!-- /GERADO:MENU -->
<div class="artigos-section faq-home">
  <div class="section-title">PERGUNTAS FREQUENTES</div>
  ${faqs.map(f => `<details class="edu-card" style="margin-bottom:6px;"><summary class="edu-titulo" style="cursor:pointer;">${esc(f.q)}</summary><p class="edu-texto" style="margin-top:8px;">${f.a}</p></details>`).join('\n  ')}
</div>
<footer>
  <p>Preços coletados automaticamente do Mercado Livre. Composição conferida no rótulo de cada produto.</p>
  <p>Os links são de afiliado — ao comprar, você apoia o site sem pagar nada a mais. 🤝</p>
  <p style="margin-top:6px"><a href="/">Ranking de whey protein</a> · <a href="/creatina">Ranking de creatina</a> · <a href="/metodologia">Como calculamos</a></p>
</footer>
<script>
(function(){
  // Três ordens para o mesmo ranking: custo-benefício (padrão, igual à resposta rápida), menor preço por dose e mais completo
  var lista=document.getElementById('ranking-list'); if(!lista) return;
  var cards=[].slice.call(lista.querySelectorAll('.card'));
  var sep=lista.querySelector('.card-sep');
  var b=document.getElementById('btn-mais');
  var POR=${POR_PAG}, mostrados=POR, modo='cb';
  var DESC={
    cb:'No topo, os que têm pelo menos 2 ativos na dose dos estudos, do menor para o maior preço por dose. Abaixo, os que entregam menos, mesmo quando a dose sai mais barata.',
    preco:'Só pelo preço de cada dose, do mais barato ao mais caro. Confira a composição: dose barata com poucos ativos na dose certa pode não compensar.',
    comp:'Quem tem mais ativos na dose dos estudos (cafeína, beta-alanina, creatina e citrulina) vem primeiro; no empate, o menor preço por dose.'
  };
  var ORD={
    cb:function(a,c){return a.dataset.i-c.dataset.i;},
    preco:function(a,c){return a.dataset.pd-c.dataset.pd;},
    comp:function(a,c){return (c.dataset.ef-a.dataset.ef)||(a.dataset.pd-c.dataset.pd);}
  };
  function render(){
    cards.sort(ORD[modo]);
    if(sep) sep.remove();
    cards.forEach(function(c,i){
      if(modo==='cb'&&sep&&i>0&&c.dataset.ef<2&&cards[i-1].dataset.ef>=2){lista.appendChild(sep);sep.hidden=i>=mostrados;}
      lista.appendChild(c);
      c.hidden=i>=mostrados;
      var p=c.querySelector('.card-pos');
      p.className='card-pos '+(i<3?'pos-'+(i+1):'pos-other');
      p.textContent=['🥇','🥈','🥉'][i]||(i+1);
    });
    if(b){var r=cards.length-mostrados; b.hidden=r<=0; b.textContent='Ver mais '+Math.min(POR,r)+' pré-treinos';}
    document.getElementById('modo-desc').textContent=DESC[modo];
  }
  [].forEach.call(document.querySelectorAll('.modo-pt'),function(btn){
    btn.onclick=function(){
      modo=btn.dataset.modo;
      [].forEach.call(document.querySelectorAll('.modo-pt'),function(x){x.classList.toggle('ativo',x===btn);});
      [].forEach.call(document.querySelectorAll('[data-rr]'),function(x){x.hidden=x.dataset.rr!==modo;});
      render();
      if(typeof gtag==='function') gtag('event','ordenar_pretreinos',{event_category:'engajamento',modo:modo});
    };
  });
  if(b) b.onclick=function(){
    mostrados+=POR; render();
    if(typeof gtag==='function') gtag('event','ver_mais_pretreinos',{event_category:'engajamento'});
  };
})();
</script>
${SCRIPT_GA}
</body>
</html>
`;
}

const paginasPt = [];
if (pretreinos.length >= 5) {
  const linksPt = u => `<p style="margin:20px 0 4px;"><a href="/pre-treino" style="display:inline-flex;align-items:center;gap:8px;background:#18191d;border:1px solid rgba(200,241,53,.35);border-radius:10px;padding:10px 16px;color:#c8f135;font-weight:600;font-size:14px;text-decoration:none;">🔥 Ver o ranking completo de pré-treino →</a></p>${ARTIGOS_PT.length ? `<h2>Guias de pré-treino</h2><div class="links-rel">${ARTIGOS_PT.map(([s, t]) => `<a href="/artigos/${s}">${esc(t)}</a>`).join('')}</div>` : ''}`;
  // Subpáginas por tipo: só publica se tiver pelo menos 2 produtos
  const GUIAS_PT = [
    { slug: 'sem-cafeina', curto: 'Pré-treino sem cafeína', filtro: p => !p.cafeina_mg, h1: 'Melhor pré-treino <em>sem cafeína</em>',
      intro: 'Para quem treina à noite ou é sensível a estimulantes: pré-treinos sem cafeína, ordenados pelo preço por dose.',
      fq: l => [{ q: 'Pré-treino sem cafeína funciona?', a: 'Funciona para resistência e "pump" se tiver os ingredientes certos na dose certa (beta-alanina, citrulina, creatina). Sem cafeína você não sente o "pico" de energia, mas pode treinar à noite sem atrapalhar o sono.' }] },
    { slug: 'com-creatina', curto: 'Pré-treino com creatina', filtro: p => p.creatina_mg >= 1000, h1: 'Pré-treino <em>com creatina</em>: vale a pena?',
      intro: 'Pré-treinos que trazem creatina na fórmula, com a quantidade por dose. A creatina funciona tomada todo dia, de 3 a 5g; abaixo disso, ainda vale tomar creatina separada.',
      fq: l => [{ q: 'Pré-treino com creatina substitui a creatina?', a: `Só se tiver 3g ou mais por dose e você tomar todo dia, inclusive sem treino. Hoje ${l.filter(p => p.creatina_mg >= 3000).length} dos ${l.length} pré-treinos com creatina da lista chegam a 3g. A creatina pura sai bem mais barata por dose: veja o <a href="/creatina">ranking de creatina</a>.` }] },
    { slug: 'mais-forte', curto: 'Pré-treino mais forte (cafeína)', filtro: p => p.cafeina_mg >= 300, h1: 'Pré-treino <em>mais forte</em>: 300mg+ de cafeína',
      intro: 'Pré-treinos com 300mg ou mais de cafeína por dose, ordenados pelo preço por dose. Comece com meia dose para testar a tolerância e não some com café ou termogênico.',
      fq: l => [{ q: 'Quanto de cafeína é seguro por dia?', a: 'Para adultos saudáveis, as referências de segurança falam em até cerca de 400mg por dia somando todas as fontes (café, energético, chá, pré-treino). Uma dose de 400mg de pré-treino já ocupa o limite do dia inteiro.' }] },
    { slug: 'barato', curto: 'Pré-treino barato (até R$80)', filtro: p => p.preco <= 80, h1: 'Pré-treino <em>barato</em>: até R$80',
      intro: 'Pré-treinos que custam até R$80 o pote no Mercado Livre, ordenados pelo preço por dose. Pote barato nem sempre é dose barata: olhe a coluna "por dose".',
      fq: l => [{ q: 'Qual o pré-treino mais barato?', a: `O pote mais barato hoje é o ${esc(nomePt([...l].sort((a, b) => a.preco - b.preco)[0]))}. Mas compare o preço por dose e o que vem em cada dose.` }] },
  ];
  for (const G of GUIAS_PT) {
    const lista = pretreinos.filter(G.filtro);
    if (lista.length < 2) continue;
    const u = `/pre-treino/${G.slug}`;
    const fq = [{ q: `Qual o melhor ${G.curto.toLowerCase().replace(' (cafeína)', '')}?`, a: `Pelo preço por dose, hoje é o <strong>${esc(nomePt(lista[0]))}</strong>: ${brl(lista[0].preco)}, ou ${brl(lista[0].porDose)} por dose, com ${resumoPt(lista[0])}.` }, ...G.fq(lista)];
    geradas.push({ url: u, curto: G.curto, tipo: 'pretreino-guia' });
    paginasPt.push(() => ({
      arquivo: `pre-treino/${G.slug}.html`,
      html: pagina({
        url: u, tag: 'Pré-treino', dataMod: ultimaPt,
        titulo: `${G.curto} (${MesCurto}): preço por dose e composição`,
        descricao: `${G.curto}: hoje lidera ${nomePt(lista[0])} (${brl(lista[0].porDose)} por dose). ${lista.length} opções pelo preço por dose e pelo que vem em cada dose.`,
        h1: G.h1,
        corpo: `  ${respostaRapidaPt(lista, `Qual o melhor ${G.curto.toLowerCase().replace(' (cafeína)', '')}?`)}
  <p>${G.intro}</p>
  ${tabelaPt(lista)}
  ${AVISO_PT}
  ${faqHTML(fq)}
  ${linksPt(u)}
  ${linksRelacionados(u)}`,
        ld: [faqLD(fq), itemListPt(lista, G.curto)],
      }),
    }));
  }
  // Por marca
  const marcasPt = [...new Set(pretreinos.map(p => p.marca))].sort();
  for (const m of marcasPt) {
    const lista = pretreinos.filter(p => p.marca === m);
    const melhor = lista[0];
    const pos = pretreinos.indexOf(melhor) + 1;
    const u = `/pre-treino/${slug(m)}`;
    const fq = [
      { q: `O pré-treino ${melhor.nome} da ${m} é bom?`, a: `Por dose, ele traz ${resumoPt(melhor)}. ${melhor.eficazes} dos 4 ativos principais estão na dose usada nos estudos. No ranking de preço por dose ele está em ${pos}º lugar no custo-benefício entre ${pretreinos.length} pré-treinos.` },
      { q: `Quanto custa o pré-treino ${melhor.nome}?`, a: lista.map(p => `${esc(nomePt(p))}: ${brl(p.preco)} (${brl(p.porDose)} por dose)`).join('; ') + `, preços de ${dataBR(ultimaPt)}.` },
      { q: `Qual pré-treino é mais barato por dose que o ${melhor.nome}?`, a: maisBaratoPt !== melhor ? `Hoje o mais barato por dose é o ${esc(nomePt(maisBaratoPt))}, a ${brl(maisBaratoPt.porDose)}, contra ${brl(melhor.porDose)} do ${esc(melhor.nome)}. Compare também a composição: dose barata com pouca coisa não compensa.` : `Nenhum: hoje o ${esc(melhor.nome)} é o pré-treino com menor preço por dose da lista.` },
    ];
    geradas.push({ url: u, curto: `Pré-treino ${m}`, tipo: 'pretreino-marca' });
    paginasPt.push(() => ({
      arquivo: `pre-treino/${slug(m)}.html`,
      html: pagina({
        url: u, tag: 'Pré-treino por marca', dataMod: ultimaPt,
        titulo: `Pré-treino ${m}: ${brl(melhor.preco)} (${brl(melhor.porDose)}/dose), vale a pena? (${MesCurto})`,
        descricao: `Pré-treino ${m} hoje por ${brl(melhor.preco)} no Mercado Livre, ${pos}º de ${pretreinos.length} no ranking por dose. Veja cafeína, beta-alanina e creatina por dose (${lista.map(p => p.nome).join(', ')}).`,
        h1: `Pré-treino <em>${esc(m)}</em> vale a pena?`,
        corpo: `  <p>O <strong>${esc(nomePt(melhor))}</strong> está em <strong>${pos}º lugar</strong> no ranking de pré-treino por preço por dose, entre ${pretreinos.length} pré-treinos com rótulo conferido. Por dose: ${resumoPt(melhor)}.</p>
  <p style="margin:12px 0;">${btnPt(melhor, `Ver por ${brl(melhor.preco)} no Mercado Livre →`, { pos: 1, local: 'marca' })}</p>
  <h2>${esc(m)}: o que vem em cada dose</h2>
  ${tabelaPt(lista)}
  <h2>Os 5 mais baratos por dose</h2>
  ${tabelaPt(pretreinos.slice(0, 5))}
  ${AVISO_PT}
  ${faqHTML(fq)}
  ${linksPt(u)}
  ${linksRelacionados(u)}`,
        ld: [faqLD(fq), itemListPt(lista, `Pré-treino ${m}`)],
      }),
    }));
  }
  // Página principal
  const semCaf = pretreinos.filter(p => !p.cafeina_mg);
  const comCre = pretreinos.filter(p => p.creatina_mg >= 3000);
  const simbolicos = pretreinos.filter(p => p.citrulina_mg > 0 && p.citrulina_mg < 1000);
  const recomendado = pretreinos.find(p => p.eficazes >= 2) || pretreinos[0];
  const faqs = [
    { q: 'Qual o melhor pré-treino custo-benefício?', a: `Em ${dataBR(ultimaColeta)}, é o <strong>${esc(nomePt(recomendado))}</strong>: ${brl(recomendado.porDose)} por dose, com ${resumoPt(recomendado)}. ${maisBaratoPt !== recomendado ? `O mais barato por dose de todos é o ${esc(nomePt(maisBaratoPt))} (${brl(maisBaratoPt.porDose)}), mas só ${maisBaratoPt.eficazes} dos 4 ativos principais vêm na dose dos estudos (${resumoPt(maisBaratoPt)}).` : ''}` },
    { q: 'Como o ranking é calculado?', a: 'Dividimos o preço do pote no Mercado Livre pelo número de doses do rótulo e comparamos o que vem em cada dose com a dose usada nos estudos: cafeína (150mg+), beta-alanina (2g+), creatina (3g+) e citrulina (6g+). No topo ficam os que têm pelo menos 2 desses ativos na dose dos estudos, do menor para o maior preço por dose; abaixo, os que têm menos, também por preço.' },
    { q: 'Pré-treino tem citrulina de verdade?', a: simbolicos.length ? `Quase nenhum dos nacionais. ${simbolicos.map(p => esc(p.nome)).join(', ')} citam citrulina, mas com ${simbolicos.map(p => p.citrulina_mg + 'mg').join(', ')} por dose. Os estudos usam 6.000mg de L-citrulina.` : 'Entre os pré-treinos da lista, nenhum traz citrulina na dose dos estudos (6g de L-citrulina ou 8g de citrulina malato).' },
    { q: 'Qual pré-treino tem creatina?', a: comCre.length ? `Com 3g ou mais por dose: ${comCre.map(p => esc(nomePt(p))).join(', ')}. Para tomar creatina todo dia, a creatina pura costuma sair bem mais barata por dose.` : 'Nenhum da lista tem 3g de creatina por dose; vale tomar creatina separada.' },
    { q: 'Existe pré-treino sem cafeína?', a: semCaf.length ? `Sim: ${semCaf.map(p => `${esc(nomePt(p))} (${brl(p.porDose)} por dose)`).join(', ')}.` : 'Sim, mas nenhum está na lista hoje.' },
    { q: 'Pré-treino faz mal?', a: 'Para adultos saudáveis, na dose do rótulo, em geral não. O cuidado principal é a cafeína: não passar de ~400mg por dia somando café e energético, evitar à noite e não usar se for hipertenso, cardíaco, gestante ou menor de 18 anos. O formigamento da beta-alanina é normal e passa.' },
  ];
  geradas.unshift({ url: '/pre-treino', curto: 'Melhor pré-treino custo-benefício', tipo: 'pretreino' });
  paginasPt.unshift(() => ({ arquivo: 'pre-treino.html', html: paginaRankingPt({ faqs, marcasPt }) }));
}
fs.rmSync('pre-treino', { recursive: true, force: true });
fs.rmSync('pre-treino.html', { force: true });
if (paginasPt.length) fs.mkdirSync('pre-treino');
for (const p of paginasPt) { const { arquivo, html } = p(); fs.writeFileSync(arquivo, comOG(comRobots(html))); }

const CSS_TABELA = `<style>
.tabela-wrap{overflow-x:auto;margin:16px 0 6px}.tabela{width:100%;border-collapse:collapse;font-size:13px}
.tabela th{text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.5px;color:#7a7c84;padding:6px 8px;border-bottom:1px solid #2e2f35}
.tabela td{padding:9px 8px;border-bottom:1px solid #2e2f35;color:#7a7c84;vertical-align:middle}.tabela td strong{color:#e8e9ec}
.tabela td.pos{font-family:'Bebas Neue',sans-serif;font-size:18px;color:#c8f135}.tabela td.custo{color:#c8f135;font-weight:700;white-space:nowrap}
.tabela .btn-ml{display:inline-block;font-size:11px;font-weight:700;padding:6px 12px;border-radius:6px;text-decoration:none;background:#ffe600;color:#111;white-space:nowrap}
.nota-tab{font-size:11px}h3{font-size:15px;color:#e8e9ec;margin:18px 0 6px}
${CSS_RK}
</style>`;

// ── Ômega 3 e vitamina D ───────────────────────────────────
// Mesmo molde de /creatina e /pre-treino: tabelas omegas e vitaminas_d no Supabase (sql/omega3-vitamina-d.sql).
// Ômega 3: custo por grama de EPA+DHA (o "1000mg" do rótulo é óleo de peixe, não ômega 3 puro).
// Vitamina D: custo por UI, mostrado como "por mês tomando 2.000 UI/dia"; K2 (MK-7) sempre em destaque.
const lerTabela = async t => {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${t}?select=*&ativo=eq.true`, { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } });
  const linhas = r.ok ? await r.json() : [];
  for (const p of linhas) regFoto(p.link_ml, (t === 'omegas' ? 'o' : 'd') + p.id);
  return linhas;
};
const frescoJs = p => p.ativo && p.link_ml && p.preco_atual && p.disponivel !== false && (hoje - new Date(comZ(p.preco_atualizado_em))) / 864e5 <= DIAS_FRESCO;
const num = (n, d = 0) => Number(n).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
const pillSelo = s => `<span class="pill" style="${ESTILO_SELO[s.c]}">${esc(s.t)}</span>`;

// Ordem padrão = custo-benefício (como no pré-treino): primeiro os "completos", depois o resto, cada grupo pelo custo.
// Ômega 3 completo = 2+ de: cápsula concentrada (500mg+ de EPA+DHA), forma TG, selo de pureza (IFOS/MEG-3).
// Vitamina D completa = K2 MK-7 na dose dos estudos (90mcg+).
const omegas = (await lerTabela('omegas')).filter(frescoJs).map(p => {
  const preco = Number(p.preco_atual), doses = p.capsulas / p.caps_dose, mgDose = p.epa_mg + p.dha_mg;
  const gTotal = doses * mgDose / 1000, porG = preco / gTotal, mgCap = Math.round(mgDose / p.caps_dose);
  return { ...p, preco, doses, mgDose, mgCap, gTotal, porG, mes: porG * 30, ef: [mgCap >= 500, p.tg, !!p.selo].filter(Boolean).length, semLaudo: !p.selo && !MARCAS_SUP.has(p.marca) };
}).sort((a, b) => (b.ef >= 2) - (a.ef >= 2) || a.porG - b.porG);
const vitds = (await lerTabela('vitaminas_d')).filter(frescoJs).map(p => {
  const preco = Number(p.preco_atual), uiTotal = p.doses * p.ui_dose;
  return { ...p, preco, uiTotal, mes: preco / uiTotal * 60000, por1000: preco / uiTotal * 1000, alta: p.ui_dose > 4000, semLaudo: !MARCAS_SUP.has(p.marca) };
}).sort((a, b) => (b.k2_mcg >= 90) - (a.k2_mcg >= 90) || a.mes - b.mes);
const vitdDia = vitds.filter(p => !p.alta);
const vitdAlta = vitds.filter(p => p.alta);

const OM = {
  chave: 'o', url: '/omega-3', dir: 'omega-3', tab: 'omega', tipo: 'omega', singular: 'ômega 3', plural: 'ômegas 3',
  lista: omegas,
  nome: p => `${p.nome} ${p.marca} ${p.capsulas} cápsulas`,
  metrica: p => brl(p.mes), metricaLabel: 'por mês (1g/dia)', metricaSub: p => `${brl(p.porG)} por g de EPA+DHA`,
  poteSub: p => `${p.capsulas} cápsulas · ${num(p.doses)} doses de ${p.caps_dose}`,
  selos: p => [
    { c: p.mgCap >= 500 ? 'ok' : p.mgCap < 350 ? 'parcial' : 'neutro', t: `💊 ${p.mgCap}mg de EPA+DHA por cápsula${p.mgCap < 350 ? ' (pouco concentrado)' : ''}` },
    ...(p.tg ? [{ c: 'ok', t: 'TG (triglicerídeo)' }] : []),
    ...(p.selo ? [{ c: 'ok', t: `Selo ${p.selo}` }] : []),
  ],
  resumo: p => `${p.caps_dose} cápsulas = ${p.epa_mg}mg de EPA + ${p.dha_mg}mg de DHA`,
};
const VD = {
  chave: 'd', url: '/vitamina-d', dir: 'vitamina-d', tab: 'vitd', tipo: 'vitd', singular: 'vitamina D', plural: 'vitaminas D',
  lista: vitdDia,
  nome: p => `${p.nome} ${p.marca}${p.forma === 'gotas' ? '' : ` ${p.doses} ${p.forma === 'comprimido' ? 'comprimidos' : 'cápsulas'}`}`,
  metrica: p => brl(p.mes), metricaLabel: 'por mês (2.000 UI/dia)', metricaSub: p => `${p.doses} doses de ${num(p.ui_dose)} UI`,
  poteSub: p => p.forma === 'gotas' ? `frasco · ${p.doses} gotas/doses` : `${p.doses} ${p.forma === 'comprimido' ? 'comprimidos' : 'cápsulas'}`,
  selos: p => [
    { c: p.alta ? 'simb' : 'neutro', t: `☀️ ${num(p.ui_dose)} UI por ${p.forma === 'gotas' ? 'gota' : 'dose'}${p.alta ? ' · dose alta' : ''}` },
    p.k2_mcg ? { c: p.k2_mcg >= 90 ? 'ok' : 'parcial', t: `+ K2 MK-7 ${p.k2_mcg}mcg${p.k2_mcg < 90 ? ' (abaixo de 90mcg)' : ''}` } : { c: 'neutro', t: 'Sem K2' },
    ...(p.forma === 'gotas' ? [{ c: 'neutro', t: '💧 Gotas' }] : []),
  ],
  resumo: p => `${num(p.ui_dose)} UI de D3${p.k2_mcg ? ` + ${p.k2_mcg}mcg de K2 MK-7` : ', sem K2'} por ${p.forma === 'gotas' ? 'gota' : 'dose'}`,
};
for (const C of [OM, VD]) {
  C.ultima = (C === OM ? omegas : vitds).map(p => comZ(p.preco_atualizado_em)).sort().pop();
  C.btn = (p, txt = 'Comprar →', { pos = 0, local = '' } = {}) => `<a href="${esc(p.link_ml)}" target="_blank" rel="sponsored noopener" class="btn-ml" ${dataAttrs(C.nome(p), p.marca, pos, local)}>${txt}</a>`;
  C.pills = p => [...C.selos(p), ...(p.semLaudo ? [PILL_LAUDO] : [])].map(pillSelo).join('');
}
OM.forca = p => p.ef; OM.tier = p => p.ef >= 2;
VD.forca = p => p.k2_mcg; VD.tier = p => p.k2_mcg >= 90;
OM.modos = {
  cb: { q: 'Qual o melhor ômega 3 custo-benefício?', desc: 'No topo, os que têm pelo menos 2 destes: cápsula concentrada (500mg+ de EPA+DHA), forma TG e selo de pureza (IFOS/MEG-3), do menor para o maior custo. Abaixo, os mais simples, mesmo quando saem mais baratos.' },
  preco: { q: 'Qual o ômega 3 mais barato?', desc: 'Só pelo custo de EPA+DHA, do mais barato ao mais caro. Confira a concentração: cápsula fraca obriga a tomar 3 ou 4 por dia.' },
  comp: { q: 'Qual o ômega 3 mais completo?', desc: 'Quem soma mais entre cápsula concentrada, forma TG e selo de pureza vem primeiro; no empate, o de menor custo.' },
};
OM.sep = 'Mais simples: menos de 2 entre cápsula concentrada, forma TG e selo de pureza';
VD.modos = {
  cb: { q: 'Qual a melhor vitamina D custo-benefício?', desc: 'No topo, as que têm K2 MK-7 na dose dos estudos (90mcg+), da mais barata para a mais cara por UI. Abaixo, as sem K2 ou com pouca K2.' },
  preco: { q: 'Qual a vitamina D mais barata?', desc: 'Só pelo custo por UI, da mais barata à mais cara, com ou sem K2.' },
  comp: { q: 'Qual a vitamina D com mais K2?', desc: 'Mais K2 MK-7 por dose primeiro; no empate, a de menor custo por UI.' },
};
VD.sep = 'Sem K2 ou com pouca K2 (menos de 90mcg), mesmo quando saem mais baratas';
const porPrecoSup = l => [...l].sort((a, b) => a.mes - b.mes);
const porCompSup = (C, l) => [...l].sort((a, b) => C.forca(b) - C.forca(a) || a.mes - b.mes);
const outraMarca = (l, a, f = () => true) => l.find(p => p !== a && p.marca !== a.marca && f(p));
const comK2 = p => p.k2_mcg >= 90;
const guiasSup = C => { const l = C === OM ? ARTIGOS_OM : ARTIGOS_VD; const ic = C === OM ? '🐟' : '☀️'; return l.length ? `<h2 style="margin-top:24px;">Guias de ${C.singular}</h2><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:8px;margin:12px 0 20px;">${l.map(([s, t, d]) => `<a href="/artigos/${s}" style="display:flex;gap:12px;align-items:center;background:#18191d;border:1px solid #2e2f35;border-radius:12px;padding:12px 14px;text-decoration:none;" onmouseover="this.style.borderColor='rgba(200,241,53,.4)'" onmouseout="this.style.borderColor='#2e2f35'"><span style="font-size:22px;line-height:1;">${ic}</span><span style="flex:1;"><span style="display:block;color:#e8e9ec;font-size:13px;font-weight:600;line-height:1.4;">${esc(t)}</span><span style="display:block;color:#7a7c84;font-size:11px;line-height:1.5;margin-top:2px;">${esc(d)}</span></span><span style="color:#c8f135;font-size:16px;">→</span></a>`).join('')}</div>` : ''; };
// Artigos de ômega 3 e vitamina D (listados nas páginas /omega-3 e /vitamina-d e no menu)
const ARTIGOS_OM = [
  ['omega-3-1000mg-o-que-significa', 'Ômega 3 1000mg: quanto de EPA+DHA vem de verdade', 'O número do rótulo que engana'],
].filter(([s]) => fs.existsSync(`artigos/${s}.html`));
const ARTIGOS_VD = [
  ['vitamina-d-com-k2-precisa', 'Vitamina D com K2: precisa tomar junto?', 'Quando a K2 faz diferença e a dose dos estudos'],
].filter(([s]) => fs.existsSync(`artigos/${s}.html`));
// Top 3 de ômega 3 / vitamina D no fim dos artigos
function top3Sup(C, lista, titulo, rodape) {
  const medalha = ['🥇', '🥈', '🥉'];
  return `<div class="top3" style="background:#18191d;border:1px solid rgba(200,241,53,.3);border-radius:12px;padding:16px 18px;margin:32px 0;">
  <div style="font-family:'Bebas Neue',sans-serif;font-size:20px;color:#c8f135;letter-spacing:.5px;margin-bottom:10px;">${titulo}</div>
  ${lista.slice(0, 3).map((p, i) => `<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-top:${i ? '1px solid #2e2f35' : 'none'};flex-wrap:wrap;">
    <span style="font-size:20px;">${medalha[i]}</span>
    <span style="flex:1;min-width:160px;color:#e8e9ec;font-size:14px;font-weight:600;">${esc(C.nome(p))}<br><span style="color:#7a7c84;font-size:12px;font-weight:400;">${brl(p.mes)} ${C.metricaLabel} · ${C.resumo(p)}</span></span>
    <a href="${esc(p.link_ml)}" target="_blank" rel="sponsored noopener" class="btn-ml" ${dataAttrs(C.nome(p), p.marca, i + 1, 'top3')} style="background:#ffe600;color:#111;font-weight:700;font-size:12px;padding:8px 14px;border-radius:6px;text-decoration:none;white-space:nowrap;">Ver por ${brl(p.preco)} →</a>
  </div>`).join('\n  ')}
  <div style="color:#7a7c84;font-size:11px;margin-top:8px;">Preços de ${dataBR(C.ultima)}, ${rodape}. Links de afiliado: você paga o mesmo e apoia o site. <a href="${C.url}" style="color:#c8f135;">Ver ranking completo</a></div>
</div>
${SCRIPT_GA}`;
}

function rrSup(C, lista, pergunta) {
  // "mais barato" mostra o mais barato de verdade (com aviso); as outras perguntas indicam a 1ª marca conhecida
  const a = /mais barat/i.test(pergunta) ? lista[0] : (lista.find(p => !p.semLaudo) || lista[0]);
  const b = C === VD && !comK2(a) ? outraMarca(lista, a, p => comK2(p) && !p.semLaudo) : outraMarca(lista, a, p => !p.semLaudo);
  const z = lista[0];
  const linhaZ = (z !== a && z.semLaudo && z.mes < a.mes ? `<br><span style="color:#9a9ca4;font-size:13px;">Mais barato: ${esc(C.nome(z))}, ${brl(z.mes)} por mês, mas a marca não tem laudo conhecido (${linkAnalise(z.marca, z.nome)}).</span>` : '') + (a.semLaudo ? avisoSup(a, a.nome) : '');
  const linhaB = !b ? '' : C === VD && comK2(b)
    ? `<br><span style="color:#9a9ca4;font-size:13px;">Com K2: ${esc(C.nome(b))}, ${brl(b.mes)} por mês (${b.k2_mcg}mcg de K2)</span>`
    : `<br><span style="color:#9a9ca4;font-size:13px;">Outra marca: ${esc(C.nome(b))}, ${brl(b.mes)} por mês</span>`;
  const conta = C === OM ? `<strong>${brl(a.mes)} por mês</strong> com 1g de EPA+DHA por dia` : `<strong>${brl(a.mes)} por mês</strong> tomando 2.000 UI por dia`;
  return blocoRR({
    data: dataBR(C.ultima), link: a.link_ml, nome: C.nome(a), marca: a.marca,
    texto: `<strong>${pergunta}</strong><br>Em ${dataBR(ultimaColeta)}, é o <strong>${esc(C.nome(a))}</strong>, por <strong>${brl(a.preco)}</strong> (${conta}).<br><span style="font-size:13px;">${C.resumo(a)}.</span>${selos(C.chave + a.id, a.nota) ? '<br>' + selos(C.chave + a.id, a.nota) : ''}${linhaB}${linhaZ}`,
    btnTxt: `Ver ${esc(a.marca)} por ${brl(a.preco)} no Mercado Livre →`,
    nota: `Preço visto em ${dataBR(C.ultima)} às ${horaBR(C.ultima)}. Pode mudar no Mercado Livre.`,
  });
}

function tabelaSup(C, lista, { local = 'tabela' } = {}) {
  const cab = C === OM
    ? '<th>#</th><th>Ômega 3</th><th>Pote</th><th>EPA+DHA por dose</th><th>Cápsulas p/ 1g</th><th>Por mês (1g/dia)</th><th></th>'
    : '<th>#</th><th>Vitamina D</th><th>Pote</th><th>UI por dose</th><th>K2 MK-7</th><th>Doses</th><th>Por mês (2.000 UI/dia)</th><th></th>';
  const linha = (p, i) => C === OM
    ? `<tr><td class="pos">${i + 1}º</td><td>${foto(C.chave + p.id)}<strong>${esc(C.nome(p))}</strong><br><small>${p.tg ? 'TG' : ''}${p.tg && p.selo ? ' · ' : ''}${p.selo ? 'Selo ' + p.selo : ''}</small></td><td>${brl(p.preco)}</td><td>${num(p.mgDose)}mg (${p.caps_dose} cáps)</td><td>${num(1000 / p.mgCap, 1)}</td><td class="custo">${brl(p.mes)}</td><td>${C.btn(p, 'Comprar →', { pos: i + 1, local })}</td></tr>`
    : `<tr><td class="pos">${i + 1}º</td><td>${foto(C.chave + p.id)}<strong>${esc(C.nome(p))}</strong><br><small>${p.forma}</small></td><td>${brl(p.preco)}</td><td>${num(p.ui_dose)} UI</td><td>${p.k2_mcg ? (p.k2_mcg < 90 ? `⚠ ${p.k2_mcg}mcg` : `✓ ${p.k2_mcg}mcg`) : '—'}</td><td>${p.doses}</td><td class="custo">${p.alta ? '—' : brl(p.mes)}</td><td>${C.btn(p, 'Comprar →', { pos: i + 1, local })}</td></tr>`;
  const nota = C === OM
    ? 'Por mês = preço ÷ gramas de EPA+DHA do pote × 30 (tomando 1g de EPA+DHA por dia). EPA e DHA conferidos na ficha de cada anúncio.'
    : 'Por mês = preço ÷ UI totais do frasco, para 2.000 UI por dia durante 30 dias. UI e K2 conferidos na ficha de cada anúncio.';
  return rk(`<div class="tabela-wrap"><table class="tabela">
<thead><tr>${cab}</tr></thead>
<tbody>
${lista.map(linha).join('\n')}
</tbody></table></div>`) + `
<p class="nota-tab">Preços do Mercado Livre coletados em ${dataBR(C.ultima)}; podem variar. ${nota}</p>`;
}
const itemListSup = (C, lista, nome) => ({
  '@type': 'ItemList', name: nome, itemListOrder: 'https://schema.org/ItemListOrderAscending',
  numberOfItems: Math.min(lista.length, 10),
  itemListElement: lista.slice(0, 10).map((p, i) => ({ '@type': 'ListItem', position: i + 1, name: C.nome(p) })),
});

const REF_OM = `<h2>O que olhar no ômega 3</h2>
  <div class="tabela-wrap"><table class="tabela"><thead><tr><th>No rótulo</th><th>O que significa</th></tr></thead><tbody>
  <tr><td><strong>"1000mg"</strong></td><td>É o peso do óleo de peixe da cápsula. O que importa é quanto disso é EPA + DHA (de 300 a 700mg por cápsula na lista).</td></tr>
  <tr><td><strong>EPA e DHA</strong></td><td>Os dois ômega 3 que os estudos usam. Para saúde em geral, as referências falam em 250–500mg por dia; doses de 1g ou mais são comuns em quem treina.</td></tr>
  <tr><td><strong>TG</strong></td><td>Forma triglicerídeo: absorve um pouco melhor que a forma etil éster, principalmente fora das refeições.</td></tr>
  <tr><td><strong>IFOS / MEG-3</strong></td><td>Certificações de pureza (metais pesados) e de baixa oxidação do óleo.</td></tr>
  </tbody></table></div>
  <p>Cápsula concentrada sai mais cara no pote, mas você toma menos cápsulas por dia. Por isso comparamos o custo do mesmo tanto de EPA+DHA.</p>`;
const AVISO_OM = `<p style="font-size:12px;color:#7a7c84;border-left:3px solid #ffc83c;padding-left:10px;">ℹ️ Quem usa anticoagulante, vai operar ou tem alergia a peixe deve falar com o médico antes de tomar ômega 3 em dose alta.</p>`;
const REF_VD = `<h2>Quanto de vitamina D e por que K2</h2>
  <div class="tabela-wrap"><table class="tabela"><thead><tr><th>Ponto</th><th>Resumo</th></tr></thead><tbody>
  <tr><td><strong>UI e mcg</strong></td><td>1 mcg de vitamina D = 40 UI. 2.000 UI = 50 mcg.</td></tr>
  <tr><td><strong>Dose do dia a dia</strong></td><td>A recomendação para adultos é de 600 a 800 UI por dia; 1.000 a 2.000 UI é a dose de suplemento mais comum. O limite seguro sem acompanhamento é 4.000 UI por dia.</td></tr>
  <tr><td><strong>Dose alta</strong></td><td>7.000, 10.000 ou 50.000 UI são doses de tratamento: só com exame de sangue e prescrição.</td></tr>
  <tr><td><strong>K2 (MK-7)</strong></td><td>Ajuda a levar o cálcio, que a vitamina D faz absorver, para os ossos. Os estudos com MK-7 usam de 90 a 180mcg por dia; abaixo disso a quantidade é pequena.</td></tr>
  </tbody></table></div>`;
const AVISO_VD = `<p style="font-size:12px;color:#7a7c84;border-left:3px solid #ff5c5c;padding-left:10px;">⚠ Quem usa anticoagulante (como varfarina) não deve tomar vitamina K2 sem falar com o médico. Doses acima de 4.000 UI por dia só com exame e orientação profissional.</p>`;
OM.ref = REF_OM; OM.aviso = AVISO_OM; VD.ref = REF_VD; VD.aviso = AVISO_VD;

function CAT_TABS(ativo) { return `<nav class="cat-tabs" aria-label="Categorias">
  <a href="/" class="cat-tab${ativo === 'whey' ? ' ativo" aria-current="page' : ''}">🥛 Whey</a>
  <a href="/creatina" class="cat-tab${ativo === 'creatina' ? ' ativo" aria-current="page' : ''}">⚡ Creatina</a>
  <a href="/pre-treino" class="cat-tab${ativo === 'pt' ? ' ativo" aria-current="page' : ''}">🔥 Pré-treino</a>
  <a href="/omega-3" class="cat-tab${ativo === 'omega' ? ' ativo" aria-current="page' : ''}">🐟 Ômega 3</a>
  <a href="/vitamina-d" class="cat-tab${ativo === 'vitd' ? ' ativo" aria-current="page' : ''}">☀️ Vitamina D</a>
</nav>
<script>(function(){var n=document.querySelector('.cat-tabs'),a=n&&n.querySelector('.ativo');if(a&&a.offsetLeft+a.offsetWidth>n.clientWidth)n.scrollLeft=a.offsetLeft-12;})();</script>`; }

function paginaRankingSup(C, { faqs, titulo, descricao, h1, hero, notaPrecos, extra = '' }) {
  const POR_PAG = 6;
  const cards = C.lista.map((p, i) => {
    const pos = i + 1;
    const sep = i > 0 && !C.tier(p) && C.tier(C.lista[i - 1])
      ? `<div class="card-sep"${i >= POR_PAG ? ' hidden' : ''} style="color:#ffc947;font-size:12px;font-weight:600;padding:14px 4px 4px;border-top:1px dashed #2e2f35;margin-top:6px;">${C.sep}</div>\n`
      : '';
    return sep + `<div class="card"${i >= POR_PAG ? ' hidden' : ''} data-i="${i}" data-pd="${p.mes.toFixed(4)}" data-ef="${C.forca(p)}" data-t="${C.tier(p) ? 1 : 0}"><div class="card-pos ${pos <= 3 ? `pos-${pos}` : 'pos-other'}">${['🥇', '🥈', '🥉'][i] || pos}</div>
<div class="card-info">${foto(C.chave + p.id, 56)}<div class="card-name" style="display:flex;align-items:center;gap:6px;"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(p.nome)} · ${esc(p.marca)}</span></div>${selosCard(C.chave + p.id, p.nota)}
<div class="card-pills">${C.pills(p)}</div></div>
<div class="card-bottom-row"><div class="pote-block"><div class="pote-valor">${brl(p.preco)}</div><div class="pote-sub">${C.poteSub(p)}</div></div>
<div class="meta-block"><div class="meta-label">${C.metricaLabel}</div><div class="meta-custo">${C.metrica(p)}</div><div class="meta-sub">${C.metricaSub(p)}</div></div>
${C.btn(p, 'Mercado Livre →', { pos, local: 'ranking' })}</div></div>`;
  }).join('\n');
  const restantes = Math.max(0, C.lista.length - POR_PAG);
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<!-- Gerado automaticamente por gerar.mjs — não edite à mão -->
<script async src="https://www.googletagmanager.com/gtag/js?id=G-V90KSFVZ2G"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-V90KSFVZ2G');</script>
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(titulo)}</title>
<meta name="description" content="${esc(curta(descricao))}">
<link rel="canonical" href="${SITE}${C.url}">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon.png">
<meta property="og:title" content="${esc(titulo)}">
<meta property="og:description" content="${esc(curta(descricao))}">
<meta property="og:type" content="website">
<meta property="og:url" content="${SITE}${C.url}">
<meta property="og:image" content="${SITE}/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=DM+Sans:wght@400;500;600&display=swap" rel="stylesheet">
<style>${CSS_HOME}
.card[hidden]{display:none}
.card-pills{flex-wrap:wrap}
details.edu-card summary{list-style:none}
.ref-pt{max-width:900px;margin:0 auto;padding:0 24px 8px;color:#7a7c84;font-size:13px}
.ref-pt h2{font-family:'Bebas Neue',sans-serif;color:#e8e9ec;font-size:22px;letter-spacing:.5px;margin:18px 0 8px;font-weight:400}
.ref-pt .tabela-wrap{overflow-x:auto}.ref-pt .tabela{width:100%;border-collapse:collapse;font-size:13px}
.ref-pt .tabela th{text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.5px;padding:6px 8px;border-bottom:1px solid #2e2f35}
.ref-pt .tabela td{padding:8px;border-bottom:1px solid #2e2f35}.ref-pt strong{color:#e8e9ec}</style>
${CSS_TABELA}
${ldScript([webPageLD(C.url, titulo, C.ultima), faqLD(faqs), itemListSup(C, C.lista, titulo)])}
</head>
<body>
<header>
  <button type="button" class="menu-btn js-menu-abrir" data-origem="topo" aria-label="Abrir menu com todas as páginas">☰</button>
  <a class="logo" href="/"><em>WHEY</em><span>RANK</span></a>
  <div class="last-update"><span class="dot"></span><span>Preços de ${dataBR(C.ultima)}</span></div>
</header>
${CAT_TABS(C.tab)}
<section class="hero">
  <h1>${h1}</h1>
  <p>${hero}</p>
</section>
<section class="section" style="padding-bottom:0">
  <div class="modos-pt" role="tablist" style="display:flex;gap:6px;flex-wrap:wrap;margin:8px 0 0;">
    <button type="button" data-modo="cb" class="modo-pt ativo">⭐ Custo-benefício</button>
    <button type="button" data-modo="preco" class="modo-pt">💰 Mais barato</button>
    <button type="button" data-modo="comp" class="modo-pt">🧪 Mais completo</button>
  </div>
  <style>.modo-pt{background:#18191d;border:1px solid #2e2f35;color:#7a7c84;font:600 12px 'DM Sans',sans-serif;padding:7px 10px;border-radius:20px;cursor:pointer}.modo-pt.ativo{background:rgba(200,241,53,.1);border-color:#c8f135;color:#c8f135}[data-rr] .resposta-rapida{margin-top:12px!important}</style>
<div data-rr="cb">${rrSup(C, C.lista, C.modos.cb.q)}</div>
<div data-rr="preco" hidden>${rrSup(C, porPrecoSup(C.lista), C.modos.preco.q)}</div>
<div data-rr="comp" hidden>${rrSup(C, porCompSup(C, C.lista), C.modos.comp.q)}</div>
</section>
<section class="section">
  <div class="section-title">RANKING DE ${C.singular.toUpperCase()}</div>
  <p id="modo-desc" style="color:#7a7c84;font-size:12px;margin:0 0 10px;">${C.modos.cb.desc}</p>
  <div class="filtros">
    <span class="filtro-badge" style="${ESTILO_SELO.ok}">● ${C === OM ? 'concentrado / TG / selo de pureza' : 'K2 na dose dos estudos'}</span>
    <span class="filtro-badge" style="${ESTILO_SELO.parcial}">● ${C === OM ? 'pouco concentrado' : 'pouca K2'}</span>
    <span class="filtro-badge">✓ Ficha conferida</span>
  </div>
  <div id="ranking-list" style="display:flex">
${cards}
  </div>
  ${restantes ? `<button id="btn-mais" style="width:100%;padding:12px;background:transparent;border:1px solid #2e2f35;border-radius:12px;color:#7a7c84;font-size:13px;font-family:'DM Sans',sans-serif;cursor:pointer;margin-top:4px;">Ver mais ${Math.min(POR_PAG, restantes)} ${C.plural}</button>` : ''}
</section>
<div class="ref-pt">
  ${extra}
  ${C.aviso}
  ${C.ref}
  ${guiasSup(C)}
</div>
<div class="nota-precos"><div class="nota-precos-inner"><div class="nota-icon">ℹ️</div><div class="nota-texto"><strong>Sobre os preços:</strong> ${notaPrecos}</div></div></div>
<!-- GERADO:MENU -->
<!-- /GERADO:MENU -->
<div class="artigos-section faq-home">
  <div class="section-title">PERGUNTAS FREQUENTES</div>
  ${faqs.map(f => `<details class="edu-card" style="margin-bottom:6px;"><summary class="edu-titulo" style="cursor:pointer;">${esc(f.q)}</summary><p class="edu-texto" style="margin-top:8px;">${f.a}</p></details>`).join('\n  ')}
</div>
<footer>
  <p>Preços coletados automaticamente do Mercado Livre. Composição conferida na ficha de cada anúncio.</p>
  <p>Os links são de afiliado — ao comprar, você apoia o site sem pagar nada a mais. 🤝</p>
  <p style="margin-top:6px"><a href="/">Whey protein</a> · <a href="/creatina">Creatina</a> · <a href="/pre-treino">Pré-treino</a> · <a href="/omega-3">Ômega 3</a> · <a href="/vitamina-d">Vitamina D</a> · <a href="/metodologia">Como calculamos</a></p>
</footer>
<script>
(function(){
  // Três ordens para o mesmo ranking (igual ao /pre-treino): custo-benefício, mais barato e mais completo
  var lista=document.getElementById('ranking-list'); if(!lista) return;
  var cards=[].slice.call(lista.querySelectorAll('.card'));
  var sep=lista.querySelector('.card-sep');
  var b=document.getElementById('btn-mais');
  var POR=${POR_PAG}, mostrados=POR, modo='cb';
  var DESC=${JSON.stringify({ cb: C.modos.cb.desc, preco: C.modos.preco.desc, comp: C.modos.comp.desc })};
  var ORD={
    cb:function(a,c){return a.dataset.i-c.dataset.i;},
    preco:function(a,c){return a.dataset.pd-c.dataset.pd;},
    comp:function(a,c){return (c.dataset.ef-a.dataset.ef)||(a.dataset.pd-c.dataset.pd);}
  };
  function render(){
    cards.sort(ORD[modo]);
    if(sep) sep.remove();
    cards.forEach(function(c,i){
      if(modo==='cb'&&sep&&i>0&&c.dataset.t==='0'&&cards[i-1].dataset.t==='1'){lista.appendChild(sep);sep.hidden=i>=mostrados;}
      lista.appendChild(c);
      c.hidden=i>=mostrados;
      var p=c.querySelector('.card-pos');
      p.className='card-pos '+(i<3?'pos-'+(i+1):'pos-other');
      p.textContent=['🥇','🥈','🥉'][i]||(i+1);
    });
    if(b){var r=cards.length-mostrados; b.hidden=r<=0; b.textContent='Ver mais '+Math.min(POR,r)+' ${C.plural}';}
    document.getElementById('modo-desc').textContent=DESC[modo];
  }
  [].forEach.call(document.querySelectorAll('.modo-pt'),function(btn){
    btn.onclick=function(){
      modo=btn.dataset.modo;
      [].forEach.call(document.querySelectorAll('.modo-pt'),function(x){x.classList.toggle('ativo',x===btn);});
      [].forEach.call(document.querySelectorAll('[data-rr]'),function(x){x.hidden=x.dataset.rr!==modo;});
      render();
      if(typeof gtag==='function') gtag('event','ordenar_ranking',{event_category:'engajamento',modo:modo,pagina:location.pathname});
    };
  });
  if(b) b.onclick=function(){
    mostrados+=POR; render();
    if(typeof gtag==='function') gtag('event','ver_mais_tabela',{event_category:'engajamento',pagina:location.pathname});
  };
})();
</script>
${SCRIPT_GA}
</body>
</html>
`;
}

// Subpáginas (guias e marcas) no molde de /pre-treino/<guia|marca>
function paginasSup(C, guias, principal) {
  const out = [];
  if (C.lista.length < 5) return out;
  const nomeCurto = C.singular.charAt(0).toUpperCase() + C.singular.slice(1);
  const voltar = `<p style="margin:20px 0 4px;"><a href="${C.url}" style="display:inline-flex;align-items:center;gap:8px;background:#18191d;border:1px solid rgba(200,241,53,.35);border-radius:10px;padding:10px 16px;color:#c8f135;font-weight:600;font-size:14px;text-decoration:none;">${C === OM ? '🐟' : '☀️'} Ver o ranking completo de ${C.singular} →</a></p>${guiasSup(C)}`;
  for (const G of guias) {
    const lista = C.lista.filter(G.filtro);
    if (lista.length < 2) continue;
    const u = `${C.url}/${G.slug}`;
    const fq = [{ q: `Qual o melhor ${G.curto.charAt(0).toLowerCase() + G.curto.slice(1)}?`, a: `Pelo custo-benefício de hoje, é o <strong>${esc(C.nome(lista[0]))}</strong>: ${brl(lista[0].preco)}, ou ${brl(lista[0].mes)} por mês (${C.resumo(lista[0])}).` }, ...(G.fq ? G.fq(lista) : [])];
    geradas.push({ url: u, curto: G.curto, tipo: C.tipo + '-guia' });
    out.push(() => ({
      arquivo: `${C.dir}/${G.slug}.html`,
      html: pagina({
        url: u, tag: nomeCurto, dataMod: C.ultima,
        titulo: `${G.curto} (${MesCurto}): ranking por custo real`,
        descricao: `${G.curto}: ${lista.length} opções do Mercado Livre pelo custo real. Hoje lidera: ${C.nome(lista[0])} (${brl(lista[0].mes)} por mês).`,
        h1: G.h1,
        corpo: `  ${rrSup(C, lista, `Qual o melhor ${G.curto.charAt(0).toLowerCase() + G.curto.slice(1)}?`)}
  <p>${G.intro}</p>
  ${tabelaSup(C, lista)}
  ${C.aviso}
  ${faqHTML(fq)}
  ${voltar}
  ${linksRelacionados(u)}`,
        ld: [faqLD(fq), itemListSup(C, lista, G.curto)],
      }),
    }));
  }
  for (const m of [...new Set(C.lista.map(p => p.marca))].sort()) {
    const lista = C.lista.filter(p => p.marca === m);
    const melhor = lista[0], pos = C.lista.indexOf(melhor) + 1, lider = porPrecoSup(C.lista)[0];
    const u = `${C.url}/${slug(m)}`;
    const fq = [
      { q: `${nomeCurto} ${m} é bom?`, a: `${C.resumo(melhor)}. No ranking de custo real ele está em ${pos}º lugar entre ${C.lista.length} opções.` },
      { q: `Quanto custa o ${C.singular} ${m}?`, a: lista.map(p => `${esc(C.nome(p))}: ${brl(p.preco)} (${brl(p.mes)} por mês)`).join('; ') + `, preços de ${dataBR(C.ultima)}.` },
      { q: `Tem ${C.singular} mais barato que o ${m}?`, a: lider !== melhor ? `Sim: hoje o ${esc(C.nome(lider))} sai a ${brl(lider.mes)} por mês, contra ${brl(melhor.mes)} do ${esc(m)}.` : `Não: hoje o ${esc(C.nome(melhor))} é o de menor custo da lista.` },
    ];
    geradas.push({ url: u, curto: `${nomeCurto} ${m}`, tipo: C.tipo + '-marca' });
    out.push(() => ({
      arquivo: `${C.dir}/${slug(m)}.html`,
      html: pagina({
        url: u, tag: `${nomeCurto} por marca`, dataMod: C.ultima,
        titulo: `${nomeCurto} ${m}: ${brl(melhor.preco)} (${brl(melhor.mes)}/mês), vale a pena? (${MesCurto})`,
        descricao: `${nomeCurto} ${m} hoje por ${brl(melhor.preco)} no Mercado Livre (${brl(melhor.mes)} por mês), ${pos}º de ${C.lista.length} no ranking de custo real. Veja todas as versões e se vale a pena.`,
        h1: `${nomeCurto} <em>${esc(m)}</em> vale a pena?`,
        corpo: `  <p>O <strong>${esc(C.nome(melhor))}</strong> está em <strong>${pos}º lugar</strong> no ranking de ${C.singular} pelo custo real, entre ${C.lista.length} opções com ficha conferida. ${C.resumo(melhor)}.</p>
  <p style="margin:12px 0;">${C.btn(melhor, `Ver por ${brl(melhor.preco)} no Mercado Livre →`, { pos: 1, local: 'marca' })}</p>
  <h2>${esc(m)}: todas as versões</h2>
  ${tabelaSup(C, lista)}
  <h2>Os 5 melhores no custo-benefício</h2>
  ${tabelaSup(C, C.lista.slice(0, 5))}
  ${C.aviso}
  ${faqHTML(fq)}
  ${voltar}
  ${linksRelacionados(u)}`,
        ld: [faqLD(fq), itemListSup(C, lista, `${nomeCurto} ${m}`)],
      }),
    }));
  }
  geradas.unshift({ url: C.url, curto: principal.curto, tipo: C.tipo });
  out.unshift(() => ({ arquivo: `${C.dir}.html`, html: paginaRankingSup(C, principal) }));
  return out;
}

const paginasSupl = [];
if (omegas.length >= 5) {
  const o1 = omegas[0];
  const tg = omegas.filter(p => p.tg), conc = [...omegas].sort((a, b) => b.mgCap - a.mgCap)[0];
  paginasSupl.push(...paginasSup(OM, [
    { slug: 'tg', curto: 'Ômega 3 TG (triglicerídeo)', filtro: p => p.tg, h1: 'Melhor ômega 3 <em>TG</em>',
      intro: 'Ômega 3 na forma triglicerídeo (TG), ordenados pelo custo do mesmo tanto de EPA+DHA.',
      fq: () => [{ q: 'Ômega 3 TG é melhor?', a: 'A forma TG absorve um pouco melhor que a etil éster, principalmente fora das refeições. Tomando junto com comida a diferença é pequena; aí o custo por grama de EPA+DHA pesa mais.' }] },
    { slug: 'concentrado', curto: 'Ômega 3 concentrado (500mg+ por cápsula)', filtro: p => p.mgCap >= 500, h1: 'Ômega 3 <em>concentrado</em>: menos cápsulas por dia',
      intro: 'Ômega 3 com 500mg ou mais de EPA+DHA em cada cápsula: 2 cápsulas por dia já passam de 1g.',
      fq: () => [{ q: 'Ômega 3 concentrado vale a pena?', a: 'Vale se você quer tomar 1g ou mais de EPA+DHA por dia sem engolir 3 ou 4 cápsulas. O pote é mais caro, mas compare o custo por mês: muitas vezes empata com o comum.' }] },
    { slug: 'barato', curto: 'Ômega 3 barato (até R$80)', filtro: p => p.preco <= 80, h1: 'Ômega 3 <em>barato</em>: até R$80',
      intro: 'Potes de ômega 3 até R$80 no Mercado Livre, ordenados pelo custo real de EPA+DHA. Pote barato nem sempre é dose barata.' },
  ], {
    curto: 'Melhor ômega 3 custo-benefício',
    titulo: `Melhor Ômega 3 Custo-Benefício (${MesCurto}): Custo por Grama de EPA+DHA`,
    descricao: `${omegas.length} ômegas 3 comparados pelo custo real de EPA+DHA, não pelo "1000mg". Melhor hoje: ${OM.nome(o1)}, ${brl(o1.mes)} por mês.`,
    h1: 'Qual ômega 3 sai <em>mais barato de verdade?</em>',
    hero: 'Comparamos o custo do que importa, EPA + DHA, e não o "1000mg" do rótulo. Preços do Mercado Livre, atualizados automaticamente.',
        notaPrecos: 'coletados do Mercado Livre várias vezes por dia e podem variar. Custo por mês = preço ÷ gramas de EPA+DHA do pote × 30.',
    faqs: [
      { q: 'Qual o melhor ômega 3 custo-benefício?', a: `Em ${dataBR(ultimaColeta)}, é o <strong>${esc(OM.nome(o1))}</strong>: ${brl(o1.preco)}, ou ${brl(o1.mes)} por mês com 1g de EPA+DHA por dia (${OM.resumo(o1)}).` },
      { q: 'Como o ranking é calculado?', a: 'Somamos o EPA e o DHA de cada dose (da ficha do anúncio), multiplicamos pelo número de doses do pote e dividimos o preço por esse total. Assim um pote barato com cápsula fraca não passa na frente de um concentrado que rende mais.' },
      { q: 'O que significa "1000mg" no ômega 3?', a: 'É o peso do óleo de peixe da cápsula, não o ômega 3. Na lista, cada cápsula de "1000mg" traz de 300 a 700mg de EPA+DHA.' },
      { q: 'Qual ômega 3 é mais concentrado?', a: `O ${esc(OM.nome(conc))}, com ${conc.mgCap}mg de EPA+DHA por cápsula.` },
      { q: 'Quanto de ômega 3 tomar por dia?', a: 'Para saúde em geral, as referências falam em 250 a 500mg de EPA+DHA por dia. Muita gente que treina toma 1g ou mais. Doses de 2g para cima são para tratamento e precisam de orientação médica.' },
      { q: 'Ômega 3 TG ou comum?', a: tg.length ? `A forma TG absorve um pouco melhor. O TG de menor custo hoje é o ${esc(OM.nome(tg[0]))} (${brl(tg[0].mes)} por mês).` : 'A forma TG absorve um pouco melhor, principalmente fora das refeições.' },
    ],
  }));
}
if (vitdDia.length >= 5) {
  const d1 = porPrecoSup(vitdDia)[0], k = vitdDia.find(comK2), gotas = vitdDia.filter(p => p.forma === 'gotas');
  const altaHTML = vitdAlta.length ? `<h2>Doses altas (só com prescrição)</h2>
  <p>Estas ficam fora do ranking: passam do limite seguro de 4.000 UI por dia e servem para corrigir deficiência, com exame e orientação médica.</p>
  ${tabelaSup(VD, vitdAlta, { local: 'tabela_alta' })}` : '';
  paginasSupl.push(...paginasSup(VD, [
    { slug: 'com-k2', curto: 'Vitamina D3 com K2', filtro: p => p.k2_mcg > 0, h1: 'Melhor vitamina D3 <em>com K2</em>',
      intro: 'Vitamina D3 que já vem com vitamina K2 (MK-7), ordenada pelo custo por mês tomando 2.000 UI por dia. Os estudos com MK-7 usam de 90 a 180mcg.',
      fq: l => [{ q: 'Precisa tomar vitamina D com K2?', a: `Não é obrigatório. A K2 ajuda a levar o cálcio para os ossos; faz mais sentido em doses maiores de vitamina D. Com 90mcg ou mais de K2 hoje: ${l.filter(comK2).map(p => esc(p.marca)).filter((v, i, a) => a.indexOf(v) === i).join(', ') || 'nenhuma'}. Quem usa anticoagulante deve falar com o médico antes.` }] },
    { slug: 'gotas', curto: 'Vitamina D em gotas', filtro: p => p.forma === 'gotas', h1: 'Vitamina D <em>em gotas</em>: qual rende mais?',
      intro: 'Vitamina D em gotas, pelo custo por mês tomando 2.000 UI por dia. Gotas costumam render centenas de doses por frasco.' },
    { slug: 'sem-k2', curto: 'Vitamina D3 pura (sem K2)', filtro: p => !p.k2_mcg, h1: 'Vitamina D3 <em>pura</em>: a mais barata',
      intro: 'Só vitamina D3, sem K2 nem outros nutrientes, ordenada pelo custo por mês tomando 2.000 UI por dia.' },
  ], {
    curto: 'Melhor vitamina D custo-benefício',
    titulo: `Melhor Vitamina D Custo-Benefício (${MesCurto}): Custo por UI e K2`,
    descricao: `${vitdDia.length} vitaminas D do Mercado Livre comparadas pelo custo por UI, com K2 em destaque. Hoje a mais barata: ${VD.nome(d1)}, ${brl(d1.mes)} por mês com 2.000 UI por dia.`,
    h1: 'Qual vitamina D sai <em>mais barata por UI?</em>',
    hero: 'Custo por mês tomando 2.000 UI por dia, com a vitamina K2 (MK-7) de cada uma. Preços do Mercado Livre, atualizados automaticamente.',
    notaPrecos: 'coletados do Mercado Livre várias vezes por dia e podem variar. Custo por mês = preço ÷ UI totais do frasco × 60.000 (2.000 UI por 30 dias).',
    extra: altaHTML,
    faqs: [
      { q: 'Qual a vitamina D mais barata?', a: `Hoje é a <strong>${esc(VD.nome(d1))}</strong>: ${brl(d1.preco)}, ou ${brl(d1.mes)} por mês tomando 2.000 UI por dia.` },
      { q: 'Qual a melhor vitamina D com K2?', a: k ? `Pelo custo, a <strong>${esc(VD.nome(k))}</strong>: ${num(k.ui_dose)} UI + ${k.k2_mcg}mcg de K2 MK-7 por dose, ${brl(k.mes)} por mês.` : 'Nenhuma da lista tem 90mcg ou mais de K2 hoje.' },
      { q: 'Como o ranking é calculado?', a: 'Multiplicamos as UI de cada dose pelo número de doses do frasco (ficha do anúncio) e dividimos o preço por esse total. Mostramos como custo por mês tomando 2.000 UI por dia, para comparar cápsula, comprimido e gota na mesma régua.' },
      { q: 'Precisa tomar vitamina D com K2?', a: 'Não é obrigatório. A vitamina D aumenta a absorção de cálcio e a K2 (MK-7) ajuda a direcionar esse cálcio para os ossos. Os estudos usam de 90 a 180mcg de MK-7. Quem usa anticoagulante (como varfarina) não deve tomar K2 sem o médico.' },
      { q: 'Quanto de vitamina D tomar por dia?', a: 'A recomendação para adultos é de 600 a 800 UI; 1.000 a 2.000 UI é a dose mais comum de suplemento. O limite seguro sem acompanhamento é 4.000 UI por dia. Doses de 7.000, 10.000 ou 50.000 UI são de tratamento, com exame e prescrição.' },
      { q: 'Vitamina D em gotas ou cápsula?', a: gotas.length ? `As duas funcionam. Gotas rendem mais doses por frasco: a mais barata hoje é a ${esc(VD.nome(gotas[0]))} (${brl(gotas[0].mes)} por mês). Confira quantas gotas dão a dose.` : 'As duas funcionam; compare o custo por mês.' },
    ],
  }));
}
for (const d of ['omega-3', 'vitamina-d']) { fs.rmSync(d, { recursive: true, force: true }); fs.rmSync(d + '.html', { force: true }); }
if (omegas.length >= 5) fs.mkdirSync('omega-3');
if (vitdDia.length >= 5) fs.mkdirSync('vitamina-d');
for (const p of paginasSupl) { const { arquivo, html } = p(); fs.writeFileSync(arquivo, comOG(comRobots(html))); }

// ── Home ───────────────────────────────────────────────────
{
  let html = fs.readFileSync('index.html', 'utf8');
  const top = todos.slice(0, 10);
  const cards = top.map((w, i) => {
    const pos = i + 1;
    const clase = pos <= 3 ? `pos-${pos}` : 'pos-other';
    const emoji = ['🥇', '🥈', '🥉'][i] || pos;
    return `<div class="card"><div class="card-pos ${clase}">${emoji}</div>
<div class="card-info">${foto('w' + w.id, 56)}<div class="card-name">${esc(w.nome)} · ${esc(w.marca)}${w.sabor ? ' · ' + esc(w.sabor) : ''}</div>
<div class="card-pills">${w.perc < 50 ? `<span class="pill" style="border-color:rgba(255,92,92,.4);color:#ff5c5c;background:rgba(255,92,92,.07)">⚠ ${w.perc}% prot · muito carboidrato</span>` : `<span class="pill highlight">${w.perc}% prot</span>`}<span class="pill">${w.prot_por_dose}g / ${w.dose_g}g dose</span><span class="pill">${w.num_doses} doses</span></div>${sparkW(w)}</div>
<div class="card-bottom-row"><div class="pote-block"><div class="pote-valor">${brl(w.preco)}</div><div class="pote-sub">pacote · ${w.peso_g}g</div></div>
<div class="meta-block"><div class="meta-label">p/ ${META}g prot</div><div class="meta-custo">${brl(w.custo)}</div></div>
${w.link_ml ? `<a href="${esc(w.link_ml)}" target="_blank" rel="noopener sponsored" class="btn-ml" ${dataAttrs(nomeProd(w), w.marca, pos, 'ranking')}>Mercado Livre →</a>` : ''}</div></div>`;
  }).join('\n');
  html = substituir(html, 'RANKING', `<div class="skeleton-wrap" id="skeleton" style="display:none"></div>
<div id="ranking-list" style="display:flex">
${cards}
</div>`);

  {
    const dados = {};
    for (const w of todos) {
      const h = historico['w' + w.id]; if (!h) continue;
      const dias = Object.keys(h).sort().slice(-DIAS_PROMO);
      const p = promo('w' + w.id, w.preco);
      const ant = dias.filter(d => d < hojeISO).map(d => h[d]);
      dados[w.id] = { p: dias.map(d => [diaMes(d), h[d]]), n: p ? +p.normal.toFixed(2) : null, k: p?.dias || 0, m: ant.length ? Math.min(...ant) : null };
    }
    if (html.includes('<!-- GERADO:HIST -->')) html = substituir(html, 'HIST', `<script>window.WR_HIST=${JSON.stringify(dados)};window.WR_EXTRA=${JSON.stringify(Object.fromEntries(todos.map(w => { const e = EXTRAS['w' + w.id] || {}; return [w.id, { n: e.n, v: e.v, f: e.f, i: e.i, c: w.comp || undefined }]; })))};</script>`);
  }
  // Atalhos por orçamento logo abaixo da resposta: as páginas "até R$X" são as que mais convertem (43% em /ate-150).
  const chips = geradas.filter(g => g.tipo === 'faixa').map(g => `<a href="${g.url}" style="flex:1;min-width:130px;background:#18191d;border:1px solid #2e2f35;border-radius:10px;padding:10px 12px;text-decoration:none;"><div style="color:#c8f135;font-family:'Bebas Neue',sans-serif;font-size:17px;letter-spacing:.5px;">Até R$${g.faixa}</div><div style="color:#7a7c84;font-size:11px;line-height:1.35;">${g.exato ? `${esc(g.melhor.marca)} por ${brl(g.melhor.preco)}` : 'Veja o que dá para comprar'}</div></a>`).join('');
  const orcamento = chips ? `<div style="margin:-12px 0 24px;"><div style="color:#7a7c84;font-size:11px;text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px;">Qual o seu orçamento?</div><div style="display:flex;flex-wrap:wrap;gap:8px;">${chips}</div></div>` : '';
  if (html.includes('<!-- GERADO:RESPOSTA -->')) html = substituir(html, 'RESPOSTA', respostaRapida(frescos, 'Qual o whey com melhor custo-benefício hoje?', { geral: true }) + '\n' + orcamento);

  const barato = [...frescos].sort((a, b) => a.preco - b.preco)[0];
  const faqs = [
    { q: 'Qual o whey com melhor custo-benefício hoje?', a: `Pelo custo real de proteína, hoje é o <strong>${esc(nomeProd(frescos[0]))}</strong>: ${brl(frescos[0].preco)} o pote, ${brl(frescos[0].custo)} para cada ${META}g de proteína. Em seguida vêm ${esc(nomeProd(frescos[1]))} e ${esc(nomeProd(frescos[2]))}.` },
    { q: 'Qual o whey protein mais barato?', a: `O pote mais barato do ranking é o <strong>${esc(nomeProd(barato))}</strong>, por ${brl(barato.preco)} (${barato.peso_g}g). Mas pote mais barato nem sempre é proteína mais barata: compare pelo custo por grama.` },
    { q: 'Como o ranking é calculado?', a: `Dividimos o preço do pote pelo número de doses e ajustamos pela proteína de cada dose, chegando no custo para ${META}g de proteína. Os preços vêm do Mercado Livre e são atualizados automaticamente várias vezes por dia.` },
    { q: 'Quais wheys entram no ranking?', a: 'Wheys de proteína do soro do leite, sem blend com soja, de marcas reconhecidas no mercado brasileiro. Os que têm menos de 50% de proteína (muito carboidrato) aparecem com ⚠ e nunca são recomendados como melhor opção.' },
  ];
  html = substituir(html, 'FAQ', `<div class="artigos-section faq-home">
  <div class="section-title">PERGUNTAS FREQUENTES</div>
  ${faqs.map(f => `<details class="edu-card" style="margin-bottom:6px;"><summary class="edu-titulo" style="cursor:pointer;">${esc(f.q)}</summary><p class="edu-texto" style="margin-top:8px;">${f.a}</p></details>`).join('\n  ')}
</div>`);

  const info = {
    marca: ['Marca', g => 'Melhor whey ' + g.curto.replace('Whey ', ''), 'Preço e custo real de cada sabor'],
    faixa: ['Faixa de preço', g => g.curto, 'Os melhores para gastar pouco'],
    kg: ['Pote grande', g => g.curto, 'Potes de 1kg pelo custo real de proteína'],
    promo: ['Hoje', g => g.curto, 'Quem está abaixo do preço normal'],
    sabor: ['Sabor', g => g.curto, 'O melhor custo de cada sabor'],
    kit: ['Combo', g => g.curto, 'O melhor par por orçamento'],
    conceito: ['Como comparar', g => g.curto, 'Quanto custa 1g de proteína hoje'],
    'creatina-faixa': ['Creatina', g => g.curto, 'As melhores para gastar pouco'],
    mensal: ['Quanto vou gastar', g => g.curto, 'Quanto custa tomar whey (e creatina) por mês'],
    vs: ['Comparativo', g => g.curto, 'Qual compensa mais hoje'],
    guia: ['Guia rápido', g => g.curto, 'A resposta direta, com preço de hoje'],
    creatina: ['Novo · Creatina', g => g.curto, 'Ranking por preço por grama de creatina pura'],
    'creatina-marca': ['Creatina', g => g.curto, 'Preço e posição no ranking'],
    pretreino: ['Novo · Pré-treino', g => g.curto, 'Preço por dose e o que vem em cada dose'],
    'pretreino-guia': ['Pré-treino', g => g.curto, 'Ranking com a composição de cada um'],
    'pretreino-marca': ['Pré-treino', g => g.curto, 'Preço e composição'],
    omega: ['Novo · Ômega 3', g => g.curto, 'Custo real por grama de EPA+DHA'],
    'omega-guia': ['Ômega 3', g => g.curto, 'Ranking pelo custo de EPA+DHA'],
    'omega-marca': ['Ômega 3', g => g.curto, 'Preço e posição no ranking'],
    vitd: ['Novo · Vitamina D', g => g.curto, 'Custo por UI, com K2 em destaque'],
    'vitd-guia': ['Vitamina D', g => g.curto, 'Ranking pelo custo por UI'],
    'vitd-marca': ['Vitamina D', g => g.curto, 'Preço e posição no ranking'],
  };
  // Menu lateral (esquerda) no lugar da grade de ~50 quadrados no fim da página. Os links continuam no HTML
  // (Google segue igual); no celular abre pelo ☰ do topo, em tela larga fica fixo à esquerda.
  // Eventos GA: abrir_menu e clique_menu (destino) para medir se o menu leva a mais páginas/cliques.
  const lnk = (url, txt) => `<a href="${url}">${esc(txt)}</a>`;
  const porTipo = (...tipos) => geradas.filter(g => tipos.includes(g.tipo)).map(g => lnk(g.url, info[g.tipo][1](g).replace(/^Melhor whey /, g.tipo === 'marca' ? '' : 'Melhor whey ')));
  const ARTIGOS_WHEY = [
    ['como-escolher-whey-proteina-custo-beneficio', 'Como escolher whey pelo custo real'],
    ['como-ler-rotulo-whey-protein', 'Como ler o rótulo do whey'],
    ['cuidado-whey-com-muito-carboidrato', 'Whey com muito carboidrato'],
    ['laudo-whey-protein-como-verificar', 'Laudo de whey: como verificar'],
    ['whey-importado-vs-nacional', 'Whey importado vs nacional'],
    ['whey-com-colageno-ou-aminoacidos', 'Whey com colágeno ou aminoácidos'],
  ].filter(([s]) => fs.existsSync(`artigos/${s}.html`));
  const grupos = [
    ['💰 Por orçamento', [...porTipo('faixa'), ...porTipo('mensal'), ...porTipo('kit')], true],
    ['⭐ Guias rápidos', [...porTipo('guia'), ...porTipo('promo'), ...porTipo('kg'), ...porTipo('conceito')], true],
    ['🏷️ Por marca', porTipo('marca')],
    ['🍫 Por sabor', porTipo('sabor')],
    ['⚖️ Marca vs marca', porTipo('vs')],
    ['⚡ Creatina', [lnk('/creatina', 'Ranking de creatina'), ...porTipo('creatina-faixa'), ...porTipo('creatina-marca')]],
    ['🔥 Pré-treino', [lnk('/pre-treino', 'Ranking de pré-treino'), ...porTipo('pretreino-guia'), ...porTipo('pretreino-marca')]],
    ['🐟 Ômega 3', omegas.length >= 5 ? [lnk('/omega-3', 'Ranking de ômega 3'), ...porTipo('omega-guia'), ...porTipo('omega-marca')] : []],
    ['☀️ Vitamina D', vitdDia.length >= 5 ? [lnk('/vitamina-d', 'Ranking de vitamina D'), ...porTipo('vitd-guia'), ...porTipo('vitd-marca')] : []],
    ['📖 Artigos', [...ARTIGOS_WHEY.map(([s, t]) => lnk(`/artigos/${s}`, t)), ...ARTIGOS_PT.map(([s, t]) => lnk(`/artigos/${s}`, t)), ...ARTIGOS_OM.map(([s, t]) => lnk(`/artigos/${s}`, t)), ...ARTIGOS_VD.map(([s, t]) => lnk(`/artigos/${s}`, t))]],
    ['ℹ️ Sobre', [lnk('/metodologia', 'Como calculamos'), lnk('/sobre', 'Quem faz o WheyRank')]],
  ].filter(([, l]) => l.length);
  const menuHTML = `<div class="artigos-section" style="text-align:center;">
  <button type="button" class="js-menu-abrir menu-rodape">☰ Ver todas as páginas: orçamento, marcas, comparativos e artigos</button>
</div>
<div class="menu-fundo" id="menu-fundo"></div>
<aside class="menu-lat" id="menu-lat" aria-label="Páginas do site">
  <div class="menu-topo"><span>Navegar</span><button type="button" class="js-menu-fechar" aria-label="Fechar menu">✕</button></div>
  ${grupos.map(([t, l, aberto]) => `<details${aberto ? ' open' : ''}><summary>${t}</summary><div class="menu-links">${l.join('')}</div></details>`).join('\n  ')}
</aside>
<style>
.menu-btn{background:none;border:1px solid var(--border);color:var(--text);border-radius:8px;width:38px;height:34px;font-size:18px;cursor:pointer;flex-shrink:0}
.menu-btn:hover,.menu-rodape:hover{border-color:var(--accent)}
.menu-rodape{background:var(--bg2);border:1px solid var(--border);color:var(--text);border-radius:10px;padding:12px 16px;font:600 13px var(--font-body);cursor:pointer;width:100%;max-width:520px}
.menu-lat{position:fixed;top:0;left:0;bottom:0;width:280px;max-width:85vw;background:var(--bg2);border-right:1px solid var(--border);z-index:300;overflow-y:auto;padding:0 0 24px;transform:translateX(-100%);transition:transform .2s ease}
.menu-lat.aberto{transform:none}
.menu-fundo{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:299;display:none}
.menu-fundo.aberto{display:block}
.menu-topo{display:flex;justify-content:space-between;align-items:center;padding:14px 16px;border-bottom:1px solid var(--border);font-family:var(--font-display);font-size:18px;letter-spacing:1px;color:var(--accent);position:sticky;top:0;background:var(--bg2)}
.menu-topo button{background:none;border:none;color:var(--muted);font-size:18px;cursor:pointer}
.menu-lat details{border-bottom:1px solid var(--border)}
.menu-lat summary{padding:11px 16px;cursor:pointer;font-weight:600;font-size:13px;color:var(--text);list-style:none}
.menu-lat summary::-webkit-details-marker{display:none}
.menu-lat summary::after{content:'+';float:right;color:var(--muted)}
.menu-lat details[open] summary::after{content:'–'}
.menu-links{display:flex;flex-direction:column;padding:0 8px 10px}
.menu-links a{color:var(--muted);text-decoration:none;font-size:13px;padding:6px 10px;border-radius:6px}
.menu-links a:hover{background:var(--bg3);color:var(--accent)}
@media (min-width:1400px){
  .menu-lat{transform:none;top:52px;width:250px;z-index:50}
  .menu-topo button,.menu-btn,.menu-fundo.aberto{display:none}
  .menu-rodape{display:none}
}
</style>
<script>
(function(){var m=document.getElementById('menu-lat'),f=document.getElementById('menu-fundo');
function ga(n,p){if(typeof gtag==='function')gtag('event',n,Object.assign({pagina:location.pathname},p||{}));}
function abrir(o){m.classList.add('aberto');f.classList.add('aberto');ga('abrir_menu',{origem:o});}
function fechar(){m.classList.remove('aberto');f.classList.remove('aberto');}
document.addEventListener('click',function(e){var a=e.target.closest('.js-menu-abrir');if(a){abrir(a.dataset.origem||'rodape');return;}
if(e.target.closest('.js-menu-fechar')||e.target===f){fechar();return;}
var l=e.target.closest('.menu-links a');if(l)ga('clique_menu',{destino:l.getAttribute('href')});});
document.addEventListener('keydown',function(e){if(e.key==='Escape')fechar();});})();
</script>`;
  html = substituir(html, 'LINKS', menuHTML);
  // creatina e pré-treino são escritos antes (sem a lista completa de páginas): o menu entra aqui
  for (const arq of ['creatina.html', 'pre-treino.html', 'omega-3.html', 'vitamina-d.html']) {
    if (fs.existsSync(arq) && fs.readFileSync(arq, 'utf8').includes('<!-- GERADO:MENU -->')) fs.writeFileSync(arq, substituir(fs.readFileSync(arq, 'utf8'), 'MENU', menuHTML));
  }

  html = substituir(html, 'LDJSON', ldScript([
    { '@type': 'WebSite', name: 'WheyRank', url: SITE + '/' },
    webPageLD('/', 'Melhor Whey Protein: Ranking Custo Benefício', ultimaColeta),
    itemListLD(frescos, 'Ranking de whey protein por custo-benefício'),
    faqLD(faqs),
  ]));
  // prévia da home com o líder de hoje (1º botão do ML da página = Resposta rápida)
  const ogHome = ogDaPagina({ h1: 'Melhor whey custo-benefício', corpo: html, data: dataBR(ultimaColeta) });
  if (ogHome) html = html.replace(/<meta property="og:image" content="[^"]*">/, `<meta property="og:image" content="${ogHome}">`);
  // ano do título acompanha a data ("melhor whey 2027")
  html = html.replace(/<title>Melhor Whey Protein d{4}:/, `<title>Melhor Whey Protein ${hojeISO.slice(0, 4)}:`);
  fs.writeFileSync('index.html', comRobots(html));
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
    .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(curta(desc))}">`)
    .replace(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${esc(titulo)}">`)
    .replace(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${esc(curta(desc))}">`);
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

// ── Blocos de pré-treino para artigos ──────────────────────
function top3Pt() {
  const t = [...pretreinos.filter(p => p.eficazes >= 2), ...pretreinos.filter(p => p.eficazes < 2)].slice(0, 3);
  const medalha = ['🥇', '🥈', '🥉'];
  return `<div class="top3" style="background:#18191d;border:1px solid rgba(200,241,53,.3);border-radius:12px;padding:16px 18px;margin:32px 0;">
  <div style="font-family:'Bebas Neue',sans-serif;font-size:20px;color:#c8f135;letter-spacing:.5px;margin-bottom:10px;">Pré-treinos com melhor preço por dose hoje</div>
  ${t.map((p, i) => `<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-top:${i ? '1px solid #2e2f35' : 'none'};flex-wrap:wrap;">
    <span style="font-size:20px;">${medalha[i]}</span>
    <span style="flex:1;min-width:160px;color:#e8e9ec;font-size:14px;font-weight:600;">${esc(nomePt(p))}<br><span style="color:#7a7c84;font-size:12px;font-weight:400;">${brl(p.porDose)} por dose de ${gDose(p)} · ${resumoPt(p)}</span></span>
    <a href="${esc(p.link_ml)}" target="_blank" rel="sponsored noopener" class="btn-ml" ${dataAttrs(nomePt(p), p.marca, i + 1, 'top3')} style="background:#ffe600;color:#111;font-weight:700;font-size:12px;padding:8px 14px;border-radius:6px;text-decoration:none;white-space:nowrap;">Ver por ${brl(p.preco)} →</a>
  </div>`).join('\n  ')}
  <div style="color:#7a7c84;font-size:11px;margin-top:8px;">Preços de ${dataBR(ultimaPt)}, entre os que têm pelo menos 2 ativos na dose dos estudos. Links de afiliado: você paga o mesmo e apoia o site. <a href="/pre-treino" style="color:#c8f135;">Ver ranking completo</a></div>
</div>
${SCRIPT_GA}`;
}
// Tabelas com dados do dia, injetadas nos artigos por marcador <!-- GERADO:NOME -->
const porCafeina = l => [...l].sort((a, b) => b.cafeina_mg - a.cafeina_mg || a.porDose - b.porDose);
const BLOCOS_PT = {
  'PT-TODOS': () => tabelaPt(pretreinos),
  'PT-CITRULINA': () => tabelaPt(pretreinos.filter(p => p.citrulina_mg > 0)),
  'PT-CREATINA': () => tabelaPt(pretreinos.filter(p => p.creatina_mg > 0)),
  'PT-CAFEINA': () => tabelaPt(porCafeina(pretreinos.filter(p => p.cafeina_mg > 0))),
  'PT-SEMCAFEINA': () => tabelaPt(pretreinos.filter(p => !p.cafeina_mg)),
  'PT-INICIANTE': () => tabelaPt(pretreinos.filter(p => p.cafeina_mg > 0 && p.cafeina_mg <= 200 && p.beta_alanina_mg >= 2000)),
  'PT-BETAALANINA': () => tabelaPt(pretreinos.filter(p => p.beta_alanina_mg > 0)),
  'PT-CREATINA-PURA': () => {
    const c = creatinas[0];
    const comCre = pretreinos.filter(p => p.creatina_mg >= 1000).map(p => ({ p, por3g: p.porDose * (3000 / p.creatina_mg) }));
    if (!c || !comCre.length) return '';
    return `<div class="tabela-wrap"><table class="tabela"><thead><tr><th>Produto</th><th>Creatina por dose</th><th>Preço da dose</th><th></th></tr></thead><tbody>
<tr><td>${foto('c' + c.id)}<strong>${esc(nomeCr(c))}</strong><br><small>creatina pura, a mais barata do ranking</small></td><td>3g</td><td class="custo">${brl(c.dose3)}</td><td>${btnCr(c, 'Comprar →', { pos: 1, local: 'artigo-creatina' })}</td></tr>
${comCre.map(({ p }, i) => `<tr><td>${foto('p' + p.id)}<strong>${esc(nomePt(p))}</strong><br><small>pré-treino · ${resumoPt(p)}</small></td><td>${mgTxt(p.creatina_mg)}</td><td>${brl(p.porDose)}</td><td>${btnPt(p, 'Comprar →', { pos: i + 2, local: 'artigo-creatina' })}</td></tr>`).join('\n')}
</tbody></table></div>
<p class="nota-tab">Preços do Mercado Livre de ${dataBR(ultimaPt)}. Hoje 3g de creatina pura custam ${brl(c.dose3)}; no pré-treino você paga também pela cafeína e pelos outros ativos.</p>`;
  },
};

// Caixa curta logo depois da introdução: antes o primeiro produto só aparecia no fim do artigo
function boxArtigo(p, { nome, preco, sub, chave, nota }) {
  if (!p?.link_ml) return '';
  const sel = selos(chave, nota);
  return `<div class="box-compra" style="background:#18191d;border:1px solid rgba(200,241,53,.35);border-radius:12px;padding:12px 14px;margin:18px 0 26px;">
  <div style="font-size:11px;color:#c8f135;text-transform:uppercase;letter-spacing:.5px;font-weight:600;margin-bottom:3px;">🏆 ${sub}</div>
  <div style="color:#e8e9ec;font-size:14px;line-height:1.4;"><strong>${esc(nome)}</strong>${sel ? '<br>' + sel : ''}</div>
  <a href="${esc(p.link_ml)}" target="_blank" rel="sponsored noopener" class="btn-ml" ${dataAttrs(nome, p.marca, 1, 'artigo_topo')} style="display:block;white-space:normal;text-align:center;background:#ffe600;color:#111;font-weight:700;font-size:14px;padding:10px 14px;border-radius:8px;text-decoration:none;margin-top:8px;">Ver por ${brl(preco)} no Mercado Livre →</a>
</div>`;
}
const inserirBox = (html, box) => {
  if (!box) return html;
  if (!html.includes('<!-- GERADO:BOX -->')) html = html.replace(/(\n\s*(?:<h2|<!-- GERADO:(?!DATA|BOX)))/, '\n  <!-- GERADO:BOX -->\n  <!-- /GERADO:BOX -->$1');
  return html.includes('<!-- GERADO:BOX -->') ? substituir(html, 'BOX', box) : html;
};

// ── Artigos: Top 3 ─────────────────────────────────────────
const artigos = fs.readdirSync('artigos').filter(f => f.endsWith('.html'));
for (const f of artigos) {
  const p = path.join('artigos', f);
  let html = fs.readFileSync(p, 'utf8');
  const supArt = html.includes('<!-- GERADO:TOP3OM -->') ? OM : html.includes('<!-- GERADO:TOP3VD -->') ? VD : null;
  if (supArt) {
    const C = supArt, L = C.lista;
    if (L.length >= 5) {
      const top = C === OM ? L : L.filter(comK2).length >= 3 ? L.filter(comK2) : L;
      html = substituir(html, C === OM ? 'TOP3OM' : 'TOP3VD', top3Sup(C, top, C === OM ? 'Ômegas 3 com melhor custo-benefício hoje' : 'Vitaminas D com K2 de melhor custo-benefício hoje', C === OM ? 'pelo custo de EPA+DHA, priorizando cápsula concentrada, TG e selo de pureza' : 'com K2 MK-7 na dose dos estudos (90mcg+)'));
      html = inserirBox(html, boxArtigo(L[0], { nome: C.nome(L[0]), preco: L[0].preco, sub: C === OM ? 'Melhor ômega 3 custo-benefício hoje' : 'Melhor vitamina D com K2 hoje', chave: C.chave + L[0].id, nota: L[0].nota }));
      const blocos = {
        'OM-TODOS': () => tabelaSup(OM, omegas, { local: 'artigo' }),
        'OM-BARATO': () => tabelaSup(OM, porPrecoSup(omegas).slice(0, 8), { local: 'artigo' }),
        'VD-K2': () => tabelaSup(VD, vitdDia.filter(p => p.k2_mcg > 0), { local: 'artigo' }),
        'VD-SEMK2': () => tabelaSup(VD, porPrecoSup(vitdDia.filter(p => !p.k2_mcg)).slice(0, 5), { local: 'artigo' }),
      };
      for (const [nome, fn] of Object.entries(blocos)) if (html.includes(`<!-- GERADO:${nome} -->`)) html = substituir(html, nome, CSS_TABELA + fn());
    }
    if (html.includes('<!-- GERADO:DATA -->')) html = substituir(html, 'DATA', `Atualizado em ${dataBR(C.ultima || ultimaColeta)} às ${horaBR(C.ultima || ultimaColeta)} · leitura de ${html.match(/data-leitura="(\d+)"/)?.[1] || 6} min`);
    fs.writeFileSync(p, comOG(comRobots(html)));
    continue;
  }
  if (html.includes('<!-- GERADO:TOP3PT -->')) {
    // Artigo de pré-treino: top 3 e tabelas de pré-treino no lugar do top 3 de whey
    if (pretreinos.length >= 5) {
      html = substituir(html, 'TOP3PT', top3Pt());
      const pr = pretreinos.find(p => p.eficazes >= 2) || pretreinos[0];
      html = inserirBox(html, boxArtigo(pr, { nome: nomePt(pr), preco: pr.preco, sub: 'Melhor pré-treino custo-benefício hoje', chave: 'p' + pr.id, nota: pr.nota }));
      for (const [nome, fn] of Object.entries(BLOCOS_PT)) {
        if (html.includes(`<!-- GERADO:${nome} -->`)) html = substituir(html, nome, CSS_TABELA + fn());
      }
    }
    if (html.includes('<!-- GERADO:DATA -->')) html = substituir(html, 'DATA', `Atualizado em ${dataBR(ultimaPt || ultimaColeta)} às ${horaBR(ultimaPt || ultimaColeta)} · leitura de ${html.match(/data-leitura="(\d+)"/)?.[1] || 6} min`);
    fs.writeFileSync(p, comOG(comRobots(html)));
    continue;
  }
  if (!html.includes('<!-- GERADO:TOP3 -->')) html = html.replace('<div class="cta-box">', '<!-- GERADO:TOP3 -->\n<!-- /GERADO:TOP3 -->\n\n  <div class="cta-box">');
  html = substituir(html, 'TOP3', top3Box(frescos.filter(ehWhey)));
  { const a = frescos.find(ehWhey) || frescos[0]; html = inserirBox(html, boxArtigo(a, { nome: nomeProd(a), preco: a.preco, sub: 'Melhor whey custo-benefício hoje', chave: 'w' + a.id, nota: a.nota })); }
  // data fixa ("abril de 2026") vira a data do preço do dia, mantendo o tempo de leitura
  html = html.replace(/<div class="article-meta">Atualizado em [^<]*?· (\d+) min de leitura<\/div>/, (_, m) => `<div class="article-meta" data-leitura="${m}"><!-- GERADO:DATA -->\n<!-- /GERADO:DATA --></div>`);
  if (html.includes('<!-- GERADO:IMPORTADO -->')) html = metaImportado(substituir(html, 'IMPORTADO', CSS_TABELA + blocoImportado()));
  if (html.includes('<!-- GERADO:DATA -->')) html = substituir(html, 'DATA', `Atualizado em ${dataBR(ultimaColeta)} às ${horaBR(ultimaColeta)} · ${html.match(/data-leitura="(\d+)"/)?.[1] || 6} min de leitura`);
  fs.writeFileSync(p, comOG(comRobots(html)));
}

// ── Metodologia (quem somos / como calculamos): sinal de confiança para Google e assistentes de IA ──
{
  const url = '/metodologia';
  const nMarcas = new Set(frescos.map(w => w.marca)).size;
  const ex = puros[0];
  const faqs = [
    { q: 'O WheyRank é ligado a alguma marca ou ao Mercado Livre?', a: 'Não. É um site independente. Ganhamos uma comissão do programa de afiliados do Mercado Livre quando alguém compra pelos nossos links, sem custo extra para você. A ordem do ranking vem só do cálculo de custo, nunca da comissão.' },
    { q: 'De onde vêm os preços?', a: 'Do Mercado Livre: lemos automaticamente o preço da página do anúncio que o nosso link abre, várias vezes por dia. Se o anúncio fica indisponível ou o preço fica velho, o produto sai do ranking até voltar.' },
    { q: 'Por que não ordenar pelo preço do pote?', a: 'Porque potes do mesmo preço entregam quantidades bem diferentes de proteína. Um whey com 38% de proteína pode parecer barato e sair mais caro por grama do que um de 70%.' },
    { q: 'Como escolhem os produtos?', a: 'Whey de proteína do soro do leite (sem blend com proteína de soja), de marcas conhecidas no Brasil, com ficha técnica conferida. Creatina: só 100% monohidratada. Pré-treino: composição conferida no rótulo.' },
  ];
  const html = pagina({
    url, tag: 'Sobre o WheyRank', acoes: false, ld: [faqLD(faqs), { '@type': 'AboutPage', url: SITE + url, name: 'Como o WheyRank calcula o ranking' }],
    titulo: 'Como calculamos o ranking de whey | WheyRank',
    descricao: `Como o WheyRank ranqueia whey, creatina, pré-treino, ômega 3 e vitamina D: preços do Mercado Livre coletados várias vezes por dia e custo real por grama de proteína. ${frescos.length} wheys de ${nMarcas} marcas.`,
    h1: 'Como <em>calculamos</em> o ranking',
    corpo: `  <p>O WheyRank responde uma pergunta só: <strong>qual suplemento entrega mais pelo seu dinheiro hoje</strong>. Para isso, comparamos o custo real do que importa (a proteína, a creatina, a dose do pré-treino), não o preço do pote.</p>
  <h2>Whey: custo por ${META}g de proteína</h2>
  <p><strong>Custo = preço do pote ÷ número de doses × (${META}g ÷ proteína por dose).</strong> ${META}g é uma dose típica de proteína. Exemplo de hoje: o ${esc(nomeProd(ex))} custa ${brl(ex.preco)}, tem ${ex.num_doses} doses de ${ex.prot_por_dose}g de proteína, então sai a <strong>${brl(ex.custo)} por ${META}g de proteína</strong>.</p>
  <p>Dados de dose e proteína vêm da tabela nutricional do rótulo. Wheys com menos de 50% de proteína (muito carboidrato) aparecem marcados com ⚠ e nunca são recomendados como melhor opção.</p>
  <h2>Creatina e pré-treino</h2>
  <p><strong>Creatina:</strong> só monohidratada pura, ordenada pelo preço por grama (e por dose de 3g). <strong>Pré-treino:</strong> preço por dose (preço ÷ doses do rótulo), com cafeína, beta-alanina, citrulina e creatina por dose conferidas no rótulo e comparadas com as doses usadas nos estudos.</p>
  <h2>Ômega 3 e vitamina D</h2>
  <p><strong>Ômega 3:</strong> custo por grama de EPA+DHA (EPA e DHA da ficha × doses do pote), mostrado como custo por mês tomando 1g por dia. O "1000mg" do rótulo é o óleo de peixe e não entra na conta. <strong>Vitamina D:</strong> custo por UI (UI por dose × doses do frasco), mostrado como custo por mês tomando 2.000 UI por dia; a vitamina K2 (MK-7) de cada uma aparece em destaque, e doses acima de 4.000 UI ficam fora do ranking.</p>
  <h2>Preços</h2>
  <p>Os preços são lidos automaticamente da página do Mercado Livre que o nosso link abre, <strong>várias vezes por dia</strong> (última coleta: ${dataBR(ultimaColeta)}). Guardamos o histórico diário, por isso cada produto mostra um gráfico de preço e se está abaixo do normal. O Mercado Livre às vezes mostra um preço menor no Pix ou levando mais de uma unidade; usamos o preço principal do anúncio.</p>
  <h2>Hoje no ranking</h2>
  <p>${frescos.length} wheys de ${nMarcas} marcas, ${creatinas.length} creatinas, ${pretreinos.length} pré-treinos, ${omegas.length} ômegas 3 e ${vitds.length} vitaminas D com preço atualizado.</p>
  <h2>Como o site ganha dinheiro</h2>
  <p>Os botões levam ao Mercado Livre com o nosso link de afiliado. Se você comprar, recebemos uma comissão do Mercado Livre, e você paga o mesmo preço. Nenhuma marca paga para aparecer ou subir no ranking.</p>
  ${faqHTML(faqs)}
  <div class="links-rel"><a href="/">Ranking de whey</a><a href="/creatina">Ranking de creatina</a><a href="/pre-treino">Ranking de pré-treino</a><a href="/omega-3">Ranking de ômega 3</a><a href="/vitamina-d">Ranking de vitamina D</a><a href="/whey/custo-mensal">Custo do whey por mês</a></div>`,
  });
  fs.writeFileSync('metodologia.html', html);
}

// ── Sobre (quem faz o site): autor real, motivo e método, para Google e assistentes de IA confiarem na fonte ──
{
  const url = '/sobre';
  const nMarcas = new Set(frescos.map(w => w.marca)).size;
  const autor = { '@type': 'Person', name: 'Mauricio Pereto', jobTitle: 'Engenheiro de dados', url: SITE + url };
  const faqs = [
    { q: 'Quem faz o WheyRank?', a: 'O WheyRank é feito por Mauricio Pereto, engenheiro de dados. O site é independente: nenhuma marca de suplemento paga para aparecer ou subir no ranking.' },
    { q: 'Por que o site foi criado?', a: 'Porque faltava uma busca mais refinada sobre o preço do whey. O preço do pote não diz quanto você paga pela proteína, e comparar isso à mão, anúncio por anúncio, toma tempo e fica velho no dia seguinte.' },
    { q: 'Com que frequência os dados mudam?', a: 'Os preços são coletados automaticamente várias vezes por dia, e as páginas são refeitas a cada coleta com a data e a hora da última atualização.' },
  ];
  const html = pagina({
    url, tag: 'Quem faz o WheyRank', acoes: false,
    ld: [faqLD(faqs), { '@type': 'AboutPage', url: SITE + url, name: 'Quem faz o WheyRank', mainEntity: autor, author: autor }],
    titulo: 'Quem faz o WheyRank: Mauricio Pereto, engenheiro de dados',
    descricao: 'O WheyRank é feito por Mauricio Pereto, engenheiro de dados que sentia falta de uma busca mais refinada sobre o preço do whey. Veja como os dados são coletados.',
    h1: 'Quem faz o <em>WheyRank</em>',
    corpo: `  <p>Eu sou o <strong>Mauricio Pereto</strong>, engenheiro de dados. Criei o WheyRank porque <strong>sentia falta de uma busca mais refinada sobre o preço do whey</strong>.</p>
  <p>Toda vez que ia comprar, a conta era a mesma: abrir dezenas de anúncios, olhar o tamanho do pote, achar a tabela nutricional, ver quantos gramas de proteína vinham em cada dose e fazer a divisão na mão. O preço do pote engana. Um whey "barato" com pouca proteína por dose sai mais caro do que um pote mais caro e mais concentrado. E quando eu terminava a planilha, os preços já tinham mudado.</p>
  <h2>O que a engenharia de dados tem a ver com whey</h2>
  <p>No trabalho, meu dia a dia é montar pipelines: coletar dados de várias fontes, limpar, padronizar, guardar o histórico e entregar uma informação confiável para alguém decidir. O WheyRank é exatamente isso, aplicado ao suplemento:</p>
  <ul>
    <li><strong>Coleta automática:</strong> um robô lê o preço de cada anúncio no Mercado Livre várias vezes por dia (última coleta: ${dataBR(ultimaColeta)} às ${horaBR(ultimaColeta)}).</li>
    <li><strong>Dado padronizado:</strong> cada produto tem peso do pote, tamanho da dose e proteína por dose conferidos na ficha técnica ou no rótulo, para todos serem comparados na mesma unidade.</li>
    <li><strong>Uma métrica que importa:</strong> o ranking é ordenado pelo <strong>custo real por grama de proteína</strong>, não pelo preço do pote.</li>
    <li><strong>Histórico:</strong> guardo o preço de cada dia, por isso o site mostra se o preço de hoje está abaixo ou acima do normal.</li>
    <li><strong>Qualidade dos dados:</strong> preço que muda demais de uma vez não é gravado sem conferência, e anúncio esgotado sai do ranking sozinho até voltar.</li>
  </ul>
  <p>Hoje são ${frescos.length} wheys de ${nMarcas} marcas no ranking principal, além de creatina, pré-treino, ômega 3 e vitamina D com a mesma lógica. Para quem quer ver tudo, o <a href="/whey/ranking-geral">ranking geral</a> inclui também wheys com soja e açúcar, sinalizados.</p>
  <h2>Independência</h2>
  <p>O site se mantém pelo programa de afiliados do Mercado Livre: se você compra por um link daqui, recebo uma comissão e você paga o mesmo preço. A ordem do ranking vem só da conta, nunca da comissão, e nenhuma marca paga para aparecer. Os detalhes do cálculo estão em <a href="/metodologia">como calculamos</a>.</p>
  ${faqHTML(faqs)}
  <div class="links-rel"><a href="/">Ranking de whey</a><a href="/whey/ranking-geral">Ranking geral de whey</a><a href="/metodologia">Como calculamos</a><a href="/creatina">Ranking de creatina</a></div>`,
  });
  fs.writeFileSync('sobre.html', html);
}

// ── Kit academia (kit.js) ──────────────────────────────
// Whey da Resposta rápida + creatina e pré-treino com o pote mais barato. Aparece em /, /whey, /creatina e /pre-treino:
// no celular como uma linha em cima do botão da barra fixa; no computador como pílula no canto. GA: abrir_kit e local=kit.
{
  const fotoK = ch => EXTRAS[ch]?.i ? URL_FOTO(EXTRAS[ch].i) : '';
  const porPreco = l => [...l].sort((a, b) => a.preco - b.preco);
  const kw = frescos.find(w => ehWhey(w) && w.link_ml);
  const kc = porPreco(creatinas.filter(c => c.link_ml && c.peso_g >= 250))[0];
  // pré-treino: o pote mais barato com cafeína na dose que funciona (150mg+); se não houver, o mais barato
  const kp = porPreco(pretreinos).find(p => p.cafeina_mg >= 150 && !p.semLaudo) || porPreco(pretreinos).find(p => p.cafeina_mg >= 150) || porPreco(pretreinos)[0];
  if (kw && kc && kp) {
    const itW = w => ({ c: 0, n: w.preco, cat: 'Whey · melhor custo-benefício', nome: `${nomeProd(w)} ${w.peso_g}g`, marca: w.marca, preco: brl(w.preco), link: w.link_ml, img: fotoK('w' + w.id), info: `${w.num_doses} doses · ${brl(w.custo)} por ${META}g de proteína` });
    const itG = w => ({ c: 0, n: w.preco, cat: 'Whey · mais barato por grama', nome: `${nomeProd(w).replace(/\s*(refil\s*)?\d+([,.]\d+)?\s*(kg|g)\b/gi, (m, r) => r ? ' Refil' : '').replace(/\s+/g, ' ').trim()} ${w.peso_g >= 1000 ? (w.peso_g / 1000).toString().replace('.', ',') + 'kg' : w.peso_g + 'g'}`, marca: w.marca, preco: brl(w.preco), link: w.link_ml, img: w.imagem ? URL_FOTO(w.imagem) : '', info: `${w.semLaudo ? '⚠ marca sem laudo de proteína conhecido · ' : ''}${Math.round(w.prot_por_dose / w.dose_g * 100)}% de proteína · ${brlG(w.preco / w.protTotal)} por grama de proteína` });
    const itC = (c, cat) => { const m = Math.max(1, Math.round(c.doses / 30)); return { c: 1, n: c.preco, cat, nome: nomeCr(c), marca: c.marca, preco: brl(c.preco), link: c.link_ml, img: fotoK('c' + c.id), info: `dura ~${m} ${m > 1 ? 'meses' : 'mês'} com 3g por dia` }; };
    const itP = (p, cat) => ({ c: 2, n: p.preco, cat, nome: nomePt(p), marca: p.marca, preco: brl(p.preco), link: p.link_ml, img: fotoK('p' + p.id), info: `${p.doses} doses${p.cafeina_mg ? ` · ${p.cafeina_mg}mg de cafeína por dose` : ''}` });
    const itens = [
      itW(kw), itC(kc, 'Creatina · pote mais barato'), itP(kp, 'Pré-treino · pote mais barato'),
    ];
    // Kit de cada página = produto da Resposta rápida dela (o kit.js troca o item da mesma categoria pelo link do 1º botão)
    const mapa = {};
    for (const link of RR_LINKS) {
      const w = frescos.find(x => x.link_ml === link), g = GERAL_EXTRAS.find(x => x.link_ml === link);
      const c = creatinas.find(x => x.link_ml === link), p = pretreinos.find(x => x.link_ml === link);
      const it = w ? itW(w) : g ? itG(g) : c ? itC(c, 'Creatina · da resposta rápida') : p ? itP(p, 'Pré-treino · da resposta rápida') : null;
      if (it) mapa[link] = it;
    }
    const total = kw.preco + kc.preco + kp.preco;
    fs.writeFileSync('kit.js', `window.WR_KIT=${JSON.stringify({ data: dataBR(ultimaColeta), total: brl(total), itens, mapa })};\n${KIT_UI}\n`);
    console.log(`Kit: ${itens.map(i => i.nome + ' ' + i.preco).join(' + ')} = ${brl(total)}`);
  }
}

// ── Sitemap ────────────────────────────────────────────────
{
  const urls = [
    { loc: '/', freq: 'daily', pri: '1.0' },
    ...geradas.map(g => ({ loc: g.url, freq: 'daily', pri: '0.8' })),
    ...artigos.map(f => ({ loc: '/artigos/' + f.replace('.html', ''), freq: 'weekly', pri: '0.7' })),
    { loc: '/metodologia', freq: 'weekly', pri: '0.5' },
    { loc: '/sobre', freq: 'monthly', pri: '0.4' },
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
  const p1 = puros[0];
  const faixasTxt = geradas.filter(g => g.tipo === 'faixa').map(g => g.exato
    ? `- Melhor whey até R$${g.faixa}: ${nomeProd(g.melhor)} (${g.melhor.peso_g}g), ${brl(g.melhor.preco)}, ${brl(g.melhor.custo)} por ${META}g de proteína — ${SITE}${g.url}`
    : `- Melhor whey até R$${g.faixa}: nenhum whey com mais de 50% de proteína custa até R$${g.faixa} hoje; o mais barato logo acima é ${nomeProd(g.melhor)}, ${brl(g.melhor.preco)} — ${SITE}${g.url}`).join('\n');
  fs.writeFileSync('llms.txt', `# WheyRank

> Ranking de whey protein, creatina, pré-treino, ômega 3 e vitamina D vendidos no Mercado Livre, ordenado pelo custo real por grama de proteína (não pelo preço do pote). Preços coletados automaticamente várias vezes por dia. Entram wheys de proteína do soro do leite (sem soja), de marcas conhecidas, com ficha técnica conferida; os com menos de 50% de proteína são marcados como "muito carboidrato" e nunca recomendados. Creatinas: só 100% monohidratada. Pré-treinos: ranking por preço por dose, com cafeína, beta-alanina, creatina e citrulina por dose conferidas no rótulo; citrulina em quantidade simbólica é sinalizada. Ômega 3: custo por grama de EPA+DHA (não o "1000mg" de óleo de peixe do rótulo), com concentração por cápsula, forma TG e selos IFOS/MEG-3. Vitamina D: custo por UI (como custo por mês com 2.000 UI/dia), com a vitamina K2 MK-7 de cada uma; doses acima de 4.000 UI ficam fora do ranking.

Atualizado em ${dataBR(ultimaColeta)}. Custo para ${META}g de proteína = preço do pote ÷ nº de doses × (${META}g ÷ proteína por dose).

## Respostas de hoje
- Whey com melhor custo-benefício de marca confiável (sem proteína de soja, ficha técnica conferida): ${nomeProd(p1)} (${p1.peso_g}g), ${brl(p1.preco)}, ${brlG(p1.custo / META)} por grama de proteína${geralResumo?.a?.semLaudo ? ` (o mais barato sem filtro, ${geralResumo.nomeA}, é de marca sem laudo de proteína conhecido)` : ''} — ${SITE}/whey/melhor-custo-beneficio
- Melhor whey para iniciantes: ${nomeProd(p1)}, whey concentrado com ${p1.prot_por_dose}g de proteína por dose — ${SITE}/whey/para-iniciantes
${geralResumo ? `- Whey mais barato por grama de proteína no Mercado Livre, sem filtro (qualquer marca, com soja ou açúcar): ${nomeProd(geralResumo.a)} ${geralResumo.a.peso_g}g, ${brlG(geralResumo.a.g)} por grama de proteína (${geralResumo.a.perc}% de proteína). Sem soja: ${nomeProd(geralResumo.semSoja)}, ${brlG(geralResumo.semSoja.g)}/g. Ranking de ${geralResumo.total} wheys — ${SITE}${geralResumo.url}
` : ''}- Whey mais barato por grama de proteína: ${nomeProd(p1)}, ${brlG(p1.custo / META)} por grama de proteína (${brl(p1.custo / META * 100)} por 100g) — ${SITE}/whey/preco-por-grama-de-proteina
${(() => { const l = frescos.filter(w => w.comp !== 'amino').sort((x, y) => y.perc - x.perc)[0]; const d = frescos.filter(w => w.comp !== 'amino' && w.perc >= 50).sort((x, y) => y.prot_por_dose - x.prot_por_dose)[0]; return [l && `- Whey com maior porcentagem de proteína: ${nomeProd(l)}, ${l.perc}% (${l.prot_por_dose}g em ${l.dose_g}g) — ${SITE}/whey/porcentagem-de-proteina`, d && `- Whey com mais proteína por dose: ${nomeProd(d)}, ${d.prot_por_dose}g por dose — ${SITE}/whey/mais-proteina-por-dose`].filter(Boolean).join('\n'); })()}
${faixasTxt}
${c1 ? `- Creatina com melhor custo-benefício: ${nomeCr(c1)}, ${brl(c1.preco)}, ${brl(c1.dose3)} por dose de 3g — ${SITE}/creatina` : ''}
${pretreinos.length >= 5 ? (() => { const r = pretreinos.find(p => p.eficazes >= 2) || pretreinos[0]; return `- Pré-treino com melhor custo-benefício: ${nomePt(r)}, ${brl(r.preco)}, ${brl(r.porDose)} por dose (${resumoPt(r)}) — ${SITE}/pre-treino`; })() : ''}
${omegas.length >= 5 ? `- Ômega 3 com melhor custo-benefício: ${OM.nome(omegas[0])}, ${brl(omegas[0].preco)}, ${brl(omegas[0].mes)} por mês com 1g de EPA+DHA por dia (${OM.resumo(omegas[0])}) — ${SITE}/omega-3
- Ômega 3 mais barato por grama de EPA+DHA: ${OM.nome(porPrecoSup(omegas)[0])}, ${brl(porPrecoSup(omegas)[0].mes)} por mês — ${SITE}/omega-3` : ''}
${vitdDia.length >= 5 ? `- Vitamina D mais barata por UI: ${VD.nome(porPrecoSup(vitdDia)[0])}, ${brl(porPrecoSup(vitdDia)[0].mes)} por mês com 2.000 UI/dia — ${SITE}/vitamina-d
- Vitamina D com K2 de melhor custo-benefício: ${VD.nome(vitdDia[0])}, ${brl(vitdDia[0].preco)}, ${brl(vitdDia[0].mes)} por mês (${VD.resumo(vitdDia[0])}) — ${SITE}/vitamina-d/com-k2` : ''}

## Rankings
- [Ranking geral de whey](${SITE}/)
${porTipo('guia')}
${porTipo('promo')}
${porTipo('faixa')}
${porTipo('sabor')}
${porTipo('kit')}
${porTipo('conceito')}
${porTipo('kg')}
${porTipo('creatina')}
${porTipo('creatina-faixa')}
${porTipo('pretreino')}
${porTipo('pretreino-guia')}
${porTipo('omega')}
${porTipo('omega-guia')}
${porTipo('vitd')}
${porTipo('vitd-guia')}

## Por marca
${porTipo('marca')}
${porTipo('creatina-marca')}
${porTipo('pretreino-marca')}
${porTipo('omega-marca')}
${porTipo('vitd-marca')}

## Comparativos
${porTipo('vs')}

## Guias
${artigos.map(f => `- ${SITE}/artigos/${f.replace('.html', '')}`).join('\n')}
`.replace(/\n{3,}/g, '\n\n'));
}

await publicarOG();
console.log(`OK: ${todos.length} produtos (${frescos.length} com preço recente), ${paginas.length} páginas em /whey, ${artigos.length} artigos atualizados.`);
