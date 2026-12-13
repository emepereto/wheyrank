---
name: rotina-diaria
description: Conferência diária do WheyRank — atualização de preços rodou, preços frescos, produtos indisponíveis e vendas/comissão do dia no ML Afiliados.
model: sonnet
---

# Rotina diária (rápida)

Responda em português, curto, no formato de checklist ✅/⚠️/❌. Não altere nada; só reporte e sugira.

1. **Atualização rodou?**
   - `git fetch -q && git log origin/main --since="36 hours ago" --pretty="%h %ad %s" --date=format:"%d/%m %H:%M"` — deve haver commit "atualiza páginas com preços de hoje" de hoje.
   - Se não houver, abra no Chrome `https://github.com/emepereto/wheyrank/actions` e veja o erro da última execução de `main.yml` (e se o `keep-alive.yml` está rodando).
2. **Preços frescos / indisponíveis:** `node .claude/skills/rotina-diaria/status.mjs` (rodar na raiz do projeto). Reporte produtos com preço > 30h ou indisponíveis.
3. **Vendas:** no Chrome (skill chrome-browser; abra aba nova e feche no fim), `https://www.mercadolivre.com.br/afiliados/dashboard` → leia com get_page_text: cliques, pedidos, vendas brutas, ganho estimado, vendas não efetivadas e a lista de vendas do período.
4. **Site no ar:** abra `https://www.wheyrank.com.br`, confira que o ranking carregou e leia erros do console (`read_console_messages` com onlyErrors).

5. **Medição rápida:** no GA (últimos 7 dias, Eventos) diga quantos `clique_mercado_livre` houve e cite os eventos novos (`barra_fixa`/`artigo_topo` no parâmetro local, `ver_mais_tabela`, `abrir_menu`) se já tiverem dados. Avise se algum produto saiu do site por estar esgotado no ML (inclui ômega 3 e vitamina D, que ficam em `dados/*.json` e não aparecem no status.mjs: confira `"disponivel": false` nesses arquivos).

Fecha com: o que está ok, o que precisa de ação, e o ganho estimado do período.
