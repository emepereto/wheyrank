---
name: conferir-precos
description: Compara os preços do WheyRank (Supabase) com o que está à venda no Mercado Livre agora, por modelo de whey/creatina. Aceita "rapido" (só top 5) ou uma marca.
model: sonnet
---

# Conferir preços site x Mercado Livre

Só analisa; não altere links nem banco. Responda em português com tabela: produto | site | ML hoje | diferença | observação.

1. Lista do site: `node .claude/skills/rotina-diaria/status.mjs --lista` (preço por marca/sabor/peso).
   Argumento `rapido` → só os 5 primeiros do ranking; nome de marca → só ela; sem argumento → um sabor por modelo de todos.
2. No Chrome (skill chrome-browser, aba nova), para cada modelo abra `https://lista.mercadolivre.com.br/<termos-com-hifen>` (ex.: `whey-black-skull-900g`), espere os cards (`.poly-card`) e extraia com `javascript_tool` título + `.poly-price__current` (texto completo, para ver se é "no Pix"). `fetch` direto das buscas NÃO funciona; tem que navegar. Use `browser_batch` com vários navigate+js por chamada.
3. Cuidados (aprendidos em 26/11/2026):
   - O ML mostra às vezes o preço **"no Pix"** no card — não comparar Pix com preço normal sem dizer.
   - O preço da página de catálogo (`/p/MLB...`) oscila entre carregamentos (vendedor do buy box muda). Diferença < ~10% = ok, não reportar como problema.
   - Só comparar mesmo produto, mesmo peso (ex.: Dark Lab "One Whey" ≠ "Whey Concentrado"; Adaptogen "Hit" ≠ "Tasty"; Soldiers "Primal" ≠ concentrado).
   - Ignorar marcas fora do critério (ver CLAUDE.md) e kits.
4. Destacar: (a) site mais caro > 15% que o ML, (b) site mais barato que o ML (preço velho), (c) tamanhos mais baratos por grama que não estão no site.
