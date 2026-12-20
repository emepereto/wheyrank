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

6. **Medir o que foi lançado (obrigatório, compare com a semana anterior):**
   - GA → Eventos (`r=top-events`): `clique_mercado_livre` total; e, por parâmetro `local` (Explorar ou a dimensão personalizada "local"): `resposta`, `ranking`, `tabela`, `barra_fixa` (barra fixa do celular, desde 13/12), `artigo_topo` (caixa no início dos artigos, desde 13/12), `top3`.
   - Páginas novas (desde 13/12): `/omega-3` e `/vitamina-d` (+ guias e marcas). No GA → Páginas, filtre por "omega" e "vitamina": visitas e cliques no ML. No ML Afiliados, veja se já há pedidos de ômega 3/vitamina D. Se tiverem visita e nenhum clique em 2 semanas, revisar a Resposta rápida dessas páginas.
   - **Kit academia (sempre, desde 19/12/2026):** eventos `abrir_kit` (parâmetro origem: barra = celular, pilula = computador) e `clique_mercado_livre` com local `kit` por posição (1 whey, 2 creatina, 3 pré-treino). No ML Afiliados, veja se há pedidos com creatina/pré-treino junto com whey. Compare a origem (topo / barra / pilula). Se ninguém abrir em 2 semanas, rever o texto. Também: visitas em `/whey/profit` e `/whey/ftw` e cliques posicao 1 (Profit/FTW) x 2 (whey puro) ali.
   - Eventos novos: `ver_mais_tabela`, `abrir_menu`, `clique_menu`, `compartilhar`, `lembrete_30_dias`.
   - Baseline antes das mudanças (06–12/12/2026): 235 sessões, 91 cliques GA, ML 93 cliques / 13 pedidos / R$140,81.
   - Diga o que funcionou (manter), o que ninguém usa (remover/simplificar) e se a atualização de preços rodou ~de hora em hora (cron mudado para :23/:53 em 13/12; antes rodava 2–4x/dia). Liste os "Esgotados no ML" do resumo do Actions.
7. **Visibilidade no ChatGPT (toda semana; o tráfego do ChatGPT caiu de 30–40 para 2–5 sessões/dia em 16/12/2026):**
   - GA → Aquisição de tráfego, canal "AI Assistant" por dia (14 dias). Compare com "Direct": se o AI cair e o Direct subir junto, é só a origem que deixou de ser marcada, não queda real.
   - Abra o ChatGPT em **chat temporário** (`https://chatgpt.com/?temporary-chat=true`) e faça as 8 perguntas abaixo, uma por chat novo. Anote se cita o wheyrank.com.br (link ou nome) e quem é citado no lugar (lojas, sites concorrentes ou só anúncios do ML):
     1. qual o melhor whey protein custo-benefício?
     2. qual o melhor whey custo-benefício pra comprar no mercado livre hoje?
     3. qual whey tem o menor custo por grama de proteína no Brasil? quero um ranking
     4. qual whey tem a maior porcentagem de proteína?
     5. qual whey tem mais proteína por dose?
     6. melhor whey até 150 reais
     7. melhor creatina custo-benefício
     8. melhor pré-treino custo-benefício
   - Monte uma tabela pergunta × cita? (✓/✗) e compare com a semana anterior. Na 1ª medição (20/12/2026), a pergunta 2 deu ✗ (só anúncios do ML) e a 3 deu ✓.
   - Pergunta que deu ✗ e tem página nossa: reforçar a Resposta rápida (frase com data, produto, preço e R$ por 100g de proteína). Pergunta sem página: avaliar uma página-pergunta nova com dado próprio.
   - Pense como quem vive de tráfego de afiliado: toda sugestão justificada por "traz mais visita ou clique no ML?".

Fecha com: 3 números da semana (visitas, cliques ML, ganho), alertas e 1–3 sugestões.
