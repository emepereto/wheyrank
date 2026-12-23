window.WR_KIT={"data":"23/12/2026","total":"R$158,61","itens":[{"cat":"Whey · melhor custo-benefício","nome":"Whey 100% Black Skull Chocolate 900g","marca":"Black Skull","preco":"R$92,77","link":"https://www.mercadolivre.com.br/social/emepereto?matt_word=wheyrank&matt_tool=81215561&forceInApp=true&ref=BG04S9HkMKCFKZ0G70gH9J7AtOtPSROOfTS6ENt2RirYU%2BF6%2FTmS9YofSpxvHmLc4zxI3mtZ9KWTJQ6dzX0Nh3c4feGkCl2ScTwSKz%2BWvv%2BGOeylmHZN2omHxGam25sJ3bMwuQQe%2FSFVfyXEdA37HttOXaWCEReyaa%2BuIAIp35HTfh%2Fnhjyro9KOpyvO%2FoxIpwzBLQc%3D","img":"https://http2.mlstatic.com/D_Q_NP_2X_712831-MLA121645600014_122026-R.webp","info":"30 doses · R$3,53 por 24g de proteína"},{"cat":"Creatina · pote mais barato","nome":"Creatina Monohidratada Dux Nutrition 300g","marca":"Dux Nutrition","preco":"R$31,99","link":"https://meli.la/2xhjgZ5","img":"https://http2.mlstatic.com/D_Q_NP_2X_646740-MLA121929723333_112026-R.webp","info":"dura ~3 meses com 3g por dia"},{"cat":"Pré-treino · pote mais barato","nome":"Abduzido Nitromax Blueberry 300g","marca":"Nitromax","preco":"R$33,85","link":"https://meli.la/2PCdaZX","img":"https://http2.mlstatic.com/D_Q_NP_2X_676522-MLA116210279648_092026-R.webp","info":"20 doses · 200mg de cafeína por dose"}]};
(function(){if(window.__wrKit)return;window.__wrKit=1;
var K=window.WR_KIT;if(!K||['','whey','creatina','pre-treino'].indexOf(location.pathname.split('/')[1])<0)return;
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
})();
