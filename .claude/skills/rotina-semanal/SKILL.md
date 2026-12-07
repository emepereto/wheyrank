---
name: rotina-semanal
description: Revisão semanal do WheyRank — tráfego e cliques no Google Analytics, conversão (GA x ML Afiliados), links de afiliado, erros no site e keep-alive.
model: sonnet
---

# Rotina semanal

Responda em português, com tabelas curtas. Não altere nada; só reporte e sugira.
Use o Chrome (skill chrome-browser; aba nova, `browser_batch` + `get_page_text`, feche as abas no fim).

1. **Saúde básica:** rode tudo da skill `rotina-diaria` (passos 1, 2 e 4), resumido.
2. **Tráfego (GA, últimos 7 dias, propriedade `a389921856p531254558`):**
   - Aquisição: `https://analytics.google.com/analytics/web/#/a389921856p531254558/reports/explorer?params=_u..nav%3Dmaui%26_u.dateOption%3Dlast7Days&r=lifecycle-traffic-acquisition-v2`
   - Páginas: mesmo link com `&r=all-pages-and-screens`
   - Reporte usuários, sessões por canal (Organic, AI Assistant, Direct…), top páginas e a coluna **Eventos principais** (= `clique_mercado_livre`) por página e por canal. Compare com a semana anterior se der.
3. **Conversão:** ML Afiliados (`https://www.mercadolivre.com.br/afiliados/dashboard`, últimos 7 dias): cliques, pedidos, ganho. Calcule cliques GA → cliques ML → pedidos.
4. **Links de afiliado:** pegue 10 produtos do topo do ranking (`node .claude/skills/rotina-diaria/status.mjs --lista`) e confira se o `link_ml` abre um anúncio ativo, do produto certo.
5. **Preços (amostra):** para os 5 primeiros do ranking, compare com a busca no ML (ver skill `conferir-precos`, modo rápido).

Fecha com: 3 números da semana (visitas, cliques ML, ganho), alertas e 1–3 sugestões.
