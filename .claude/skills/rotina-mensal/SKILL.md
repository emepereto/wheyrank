---
name: rotina-mensal
description: Fechamento mensal do WheyRank — renda (aprovado x em revisão x pago), SEO/Search Console, sitemap/canonicals, catálogo de produtos e campanhas/comissões do ML.
model: sonnet
---

# Rotina mensal

Responda em português. Não altere nada; só reporte e sugira (com prioridade).
Use o Chrome (skill chrome-browser; aba nova, feche no fim).

1. **Renda:** ML Afiliados → Métricas (`https://www.mercadolivre.com.br/afiliados/dashboard`, mês passado e acumulado) e Receita: vendas brutas, ganho estimado, ganho aprovado, não efetivadas, o que já foi pago. Monte tabela mês a mês se houver histórico.
2. **O que vende:** produtos/marcas/categorias vendidos no mês (inclusive vendas indiretas) e quais deles estão no site.
3. **SEO:** Google Search Console (`https://search.google.com/search-console`, propriedade www.wheyrank.com.br; se não houver, avise que vale configurar): cliques, impressões, consultas principais, páginas com erro de indexação.
4. **Técnico:** `sitemap.xml` — todas as páginas existentes estão nele, `lastmod` recente; canonical `https://www.wheyrank.com.br/...` em `artigos/*.html` (grep). Links do index batem com os arquivos.
5. **Catálogo:** rodar `conferir-precos` completo; ver mais vendidos de whey/creatina no ML e sugerir marcas/tamanhos para incluir ou retirar (seguindo o critério do CLAUDE.md).
6. **Comissões:** ML Afiliados → Campanhas / Campanhas com incentivos: mudou % de Suplementos? Há campanha de marca que vale destacar?

Fecha com: renda do mês, comparação com mês anterior, e plano de 3 ações para o próximo mês.

**Token do cron-job.org:** a atualização de hora em hora é disparada pelo cron-job.org (POST em `.../actions/workflows/main.yml/dispatches`) com um token do GitHub que vence ~13/12/2027. No GitHub Actions devem aparecer execuções "workflow_dispatch" de hora em hora; se pararem, ver o histórico do job no cron-job.org (401 = token vencido: gerar outro e trocar no header Authorization).
