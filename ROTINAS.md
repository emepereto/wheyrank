# Rotinas do WheyRank

Comandos para digitar no Claude Code (dentro da pasta do projeto). Eles só analisam e sugerem; nada é alterado sem você pedir.

## Resumo rápido

| Quando | Comando | Tempo |
|---|---|---|
| Todo dia | `/rotina-diaria` | ~5 min |
| Toda semana | `/rotina-semanal` | ~20 min |
| Todo mês | `/rotina-mensal` | ~45 min |
| Quando quiser | `/conferir-precos` | varia |
| A cada 2–4 semanas | `/ideias-cliques` | ~15 min |

Atalho que não usa o navegador (responde na hora):
```
node .claude/skills/rotina-diaria/status.mjs          # preços atualizados? algum indisponível?
node .claude/skills/rotina-diaria/status.mjs --lista  # + lista de todos os produtos e preços
```

---

## `/rotina-diaria`
- A atualização automática de preços rodou hoje (GitHub Actions)?
- Algum preço com mais de 30h ou produto indisponível?
- Vendas, cliques e comissão no ML Afiliados
- O site está no ar e o ranking carrega sem erros?

## `/rotina-semanal`
- Tudo da rotina diária, resumido
- Google Analytics (7 dias): visitas, de onde vêm (Google, IA, direto) e páginas mais vistas
- Cliques no ML por página (evento `clique_mercado_livre`)
- Conversão: cliques no site → cliques no ML → pedidos
- Teste dos links de afiliado do topo do ranking
- Amostra de preços dos 5 primeiros

## `/conferir-precos`
- `/conferir-precos`: compara todos os produtos do site com o ML
- `/conferir-precos rapido`: só os 5 primeiros do ranking
- `/conferir-precos dark lab`: só uma marca
- Lembretes: o ML mostra às vezes o preço "no Pix" (mais baixo), e o preço oscila entre carregamentos. Diferença abaixo de ~10% é normal.

## `/rotina-mensal`
- Renda do mês: vendas, ganho aprovado, em revisão, cancelado e pago
- O que vendeu (inclusive vendas indiretas) e se está no site
- Google Search Console: buscas que trazem visitas, erros de indexação
- Sitemap e canonicals em dia
- Catálogo: incluir ou tirar marcas e tamanhos, e trocar link caro por mais barato
- Campanhas e mudanças de comissão no ML Afiliados

## `/ideias-cliques`
- Cruza GA e vendas do ML (28 dias)
- Mostra páginas com muita visita e pouco clique, e marcas que vendem
- Sugere melhorias por impacto/esforço (destacar o que converte, CTA, novos artigos, ações sazonais)

---

## Links úteis
- Site: https://www.wheyrank.com.br
- GitHub Actions: https://github.com/emepereto/wheyrank/actions
- ML Afiliados (métricas): https://www.mercadolivre.com.br/afiliados/dashboard
- Gerador de links de afiliado: https://www.mercadolivre.com.br/afiliados/linkbuilder (etiqueta "wheyrank")
- Google Analytics: https://analytics.google.com
- Search Console: https://search.google.com/search-console
