---
name: ideias-cliques
description: Analisa cliques e vendas do WheyRank (GA + ML Afiliados) dos últimos 28 dias e propõe melhorias priorizadas no site baseadas no que converte.
model: sonnet
---

# Ideias baseadas em cliques

Só analisa e propõe; não implemente sem o usuário pedir. Responda em português.
Use o Chrome (skill chrome-browser; aba nova, feche no fim).

1. **GA, últimos 28 dias** (propriedade `a389921856p531254558`, troque `last7Days` por `last28Days` nos links da skill `rotina-semanal`):
   - por página: visualizações x eventos principais (`clique_mercado_livre`) → taxa de clique;
   - por canal: Organic / AI Assistant / Direct → qual traz clique.
2. **ML Afiliados, 28 dias:** produtos, marcas e categorias vendidos; vendas diretas x indiretas.
3. **Cruzar:** páginas com muita visita e pouco clique; páginas/marcas que geram venda; marcas vendidas que não estão no site.
4. **Propor (tabela: ideia | evidência | esforço | impacto esperado)**, por exemplo:
   - ampliar a marca/tamanho que vende (novas variações, página dedicada);
   - destacar na home as páginas que mais convertem;
   - melhorar CTA/posição do botão nas páginas que não convertem;
   - artigo novo para consulta que já traz visita (Search Console);
   - ação sazonal (Black Friday, Dia do Consumidor);
   - enriquecer o evento `clique_mercado_livre` com marca/posição/página se ainda não tiver (conferir em `index.html`).

Fecha com as 3 ideias de maior impacto por menor esforço.
