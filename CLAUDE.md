# WheyRank — instruções para o Claude

## Economia de tokens (REGRA PRINCIPAL)
- Use SEMPRE o modelo mais barato que dá conta da demanda. Nunca use um modelo acima do necessário.
  - **Haiku**: tarefas simples — trocar texto, corrigir link, ajustar CSS, renomear arquivo, atualizar sitemap, buscas rápidas.
  - **Sonnet**: tarefas médias — criar artigo novo, nova página, refatorar um arquivo, ajustar o scraper.
  - **Opus**: só para tarefas complexas — mudança de arquitetura, debugging difícil que envolve várias partes, estratégia geral.
- Ao delegar para subagentes, passe `model: "haiku"` ou `"sonnet"` sempre que possível.
- Não spawnar subagentes/workflows sem necessidade. Respostas curtas e diretas. Não reler arquivos já lidos.

## O projeto
Site de afiliado (Mercado Livre) que ranqueia whey protein por **custo real por grama de proteína**.
- Domínio: https://www.wheyrank.com.br (Vercel). `wheyrank.com.br` sem www redireciona para www.
- `index.html`: página única; o ranking é carregado no navegador via Supabase (view `ranking_wheys`).
- `artigos/*.html`: artigos de SEO. Rota `/artigos/<slug>` → `artigos/<slug>.html` (ver `vercel.json`).
  O nome do arquivo TEM que bater com o link usado no index, no sitemap e no canonical.
- `scraper.mjs` (+ `ml-pagina.mjs`): roda via GitHub Actions (`.github/workflows/main.yml`), lê o preço da página que o link de afiliado abre (API do ML bloqueia preços desde 23/11/2026) e grava no Supabase; depois `gerar.mjs` gera as páginas e faz commit.
  Secrets: SUPABASE_URL, SUPABASE_KEY (service_role). ML_APP_ID/ML_SECRET não são mais usados. `keep-alive.yml` evita o GitHub desativar o cron.
  Disparo de hora em hora das 7h às 22h (minuto 23, fuso de São Paulo) vem do **cron-job.org** (POST `workflow_dispatch` com token do GitHub que vence ~13/12/2027; 401 = token vencido); o `schedule` do workflow (1x/dia, 12:53 de Brasília) é só reserva.
  Esgotado: link de afiliado que cai em `/lists` marca `disponivel=false` (sai do site na hora e volta sozinho quando o link abrir o produto de novo); se muitos falharem juntos, não tira nada.
- Links de afiliado ficam na coluna `link_ml` das tabelas `wheys`, `creatinas`, `pretreinos`, `omegas` e `vitaminas_d` (formato `mercadolivre.com.br/social/emepereto?...` ou curto `meli.la/...`, gerado em mercadolivre.com.br/afiliados/linkbuilder, etiqueta "wheyrank").
- Páginas geradas (não editar à mão; são refeitas a cada execução): `/whey/<slug>` (marca, faixa de preço, comparativos), `/creatina` e `/creatina/<marca>`, blocos `<!-- GERADO:... -->` no index e nos artigos, `sitemap.xml`.
- `pretreinos` (criada por `sql/pretreinos.sql`): ranking por preço por dose (preço ÷ doses do rótulo) com cafeína, beta-alanina, creatina, citrulina etc. por dose e selos (dose dos estudos / abaixo / simbólica). Páginas `/pre-treino`, `/pre-treino/<guia|marca>`; só entram produtos com `link_ml`, preço recente e `ativo=true`. Coluna `fonte` diz de onde veio a ficha.
- **Ômega 3 e vitamina D** (desde 13/12/2026): tabelas `omegas` e `vitaminas_d` no Supabase (criadas por `sql/omega3-vitamina-d.sql`), mesmo esquema de `pretreinos` (preço gravado na linha pelo scraper). Extras com chave `o<id>`/`d<id>`. Páginas `/omega-3`, `/omega-3/<guia|marca>`, `/vitamina-d`, `/vitamina-d/<guia|marca>`, com os 3 filtros do pré-treino (custo-benefício, mais barato, mais completo; GA `ordenar_ranking`).
  - Ômega 3: ranking por custo por grama de EPA+DHA (mostrado como R$/mês com 1g/dia); o "1000mg" do rótulo não conta. Selos: mg de EPA+DHA por cápsula, TG, IFOS/MEG-3.
  - Vitamina D: custo por UI (mostrado como R$/mês com 2.000 UI/dia), K2 MK-7 em destaque (≥90mcg = dose dos estudos). Acima de 4.000 UI/dia fica fora do ranking, numa tabela "doses altas".
  - Artigos: `omega-3-1000mg-o-que-significa` e `vitamina-d-com-k2-precisa`; guias aparecem em cartões com ícone e botão de voltar ao ranking.
  - Produto novo: conferir EPA/DHA ou UI/K2 na ficha do anúncio, gerar link no linkbuilder e inserir na tabela (SQL Editor); `ativo=false` = fora do site.
  - Custo-benefício: ômega 3 com 2+ de (cápsula 500mg+ de EPA+DHA, TG, selo IFOS/MEG-3) vem primeiro; vitamina D com K2 ≥90mcg vem primeiro.
- `creatinas`: só monohidratada pura; ranking por preço por grama (resposta em R$/100g + R$/dose de 3g). Desde 25/12: 67 creatinas; marca fora de `MARCAS_CONHECIDAS` (gerar.mjs) fica só em `/creatina/ranking-geral` (todas as marcas, ⚠ sem laudo + link de análise, filtros com laudo/Creapure/1kg); `/creatina` tem seção Creapure. Scraper lê creatinas 3 por vez. Supabase: chave pública (anon) só lê; escrita só com service_role.
- Critério de produto: whey sem proteína de soja (lecitina de soja ok), marca conhecida, ficha técnica conferida. Composição por linha em `COMPOSICAO` no gerar.mjs (desde 19/12/2026): `colageno` (Black Skull HD, Adaptogen Hit) = selo, pode ser a Resposta rápida (só o selo, sem botão extra); `amino` (Profit, FTW: aminoácidos soltos somados à proteína) = ⚠, vai para o fim de todas as listas e nunca é indicado; `puro` = selo ✓. Linha nova de whey: conferir ingredientes e incluir em `COMPOSICAO`. Artigo: `whey-com-colageno-ou-aminoacidos`.
- `og.mjs`: imagem de prévia (og:image) por página com produto+preço do dia. Gerada só no GitHub Actions (resvg instalado em `$RUNNER_TEMP`, nunca no repo) e enviada ao Supabase Storage (bucket público `og`, nome = hash do conteúdo). Rodando local, as páginas ficam com `/og.png`; se rodar com `OG_TESTE=1`, restaure `/og.png` no index e nos artigos (são relidos como modelo).
- `dados/extras.json` (escrito pelo scraper): nota, "+X vendidos", frete grátis e foto (`i` = id da imagem, URL `https://http2.mlstatic.com/D_Q_NP_2X_<i>-R.webp`) lidos do card do ML (`review_compacted`/`shipping_v2`), chave `w<id>`/`c<id>`/`p<id>`. O gerar.mjs mostra como selos e embute em `window.WR_EXTRA` no index. A nota também vai para a coluna `nota` do Supabase.
- Menu lateral (☰ no topo; fixo à esquerda em tela ≥1400px) é gerado no bloco `GERADO:LINKS` do index e `GERADO:MENU` de /creatina e /pre-treino; eventos GA `abrir_menu` e `clique_menu`.
- Conversão no celular (82% do tráfego vem do app do ChatGPT): barra fixa no rodapé com o produto da Resposta rápida (GA local `barra_fixa`), tabelas de ranking viram cards < 640px com "Ver mais" (`ver_mais_tabela`), caixa de compra no início dos artigos (local `artigo_topo`).
- Em `/creatina` (desde 16/12/2026), se o 1º for pote > 300g, a Resposta rápida ganha 2º botão com o pote pequeno mais barato de outra marca (senão, 2º botão "Outra marca"); texto em R$/mês (3g/dia). Desde 19/12: atalhos (chips) abaixo da resposta e páginas `/creatina/pote-grande` (500g+, para "creatina 1kg") e `/creatina/pote-pequeno` (até 300g). No pré-treino, "Outra marca" também virou 2º botão.
- **Kit academia** (desde 19/12/2026): `kit.js` (gerado pelo gerar.mjs, lógica em `KIT_UI`) com o whey da Resposta rápida + creatina (pote ≥250g) e pré-treino (cafeína ≥150mg) com o pote mais barato. Em `/`, `/whey`, `/creatina`, `/pre-treino`: atalho "Ver kit" dentro da Resposta rápida (logo abaixo dos botões), linha fina em cima da barra fixa no celular e pílula no canto direito no computador; GA `abrir_kit` com origem topo/barra/pilula. Whey com `amino` (Profit, FTW) na página da marca ganha 2º botão com o whey puro de melhor custo. GA: `abrir_kit` e `clique_mercado_livre` com local `kit`.
- **GEO / ChatGPT** (desde 20/12/2026, após queda do tráfego do ChatGPT em 16/12): ChatGPT responde "melhor whey no ML" direto com anúncios, mas cita o site em perguntas de dado próprio. Páginas-pergunta `/whey/porcentagem-de-proteina` e `/whey/mais-proteina-por-dose`; respostas no formato "Em DD/MM/AAAA, é o X... R$ por 100g de proteína"; "Atualizado em ... às HHhMM" com `<time>`; `llms.txt` gerado. Teste de 8 perguntas no ChatGPT no passo 7 da `/rotina-semanal`.
- **Ranking geral sem filtro** (desde 25/12/2026): `/whey/ranking-geral` = ranking principal + tabela `wheys_geral` (qualquer marca, com soja/açúcar; criada por `sql/wheys-geral.sql`), ordenado por R$ por grama de proteína (`brlG`, 3 casas), com avisos ⚠, filtros sem soja / 70%+ / isolado (GA `filtro_geral`) e as respostas de cada filtro escritas no HTML (o ChatGPT copia rankings prontos, ex.: dosejusta.com.br). Preço da `wheys_geral` vem do `scraper-geral.mjs` (workflow `geral.yml`, 3x/dia, 3 leituras em paralelo, sem commit); a página só aparece se a tabela tiver produtos. Produto novo: buscar no ML pelo Chrome, ler proteína/dose/ingredientes na ficha, gerar links em lote no linkbuilder (aceita várias URLs, uma por linha) e inserir via SQL Editor. Anúncio sem proteína por dose fica de fora. Coluna `imagem` (id da foto do ML) é preenchida pelo scraper-geral; a ficha pode ser lida em lote com `fetch("/p/MLB...")` numa aba do ML (Chrome). 43 produtos em 25/12. Marca fora do ranking principal e fora de `MARCAS_LAUDO` (gerar.mjs) = "⚠ marca sem laudo de proteína conhecido" + link de análise em vídeo (busca no canal youtube.com/@caiomaca; GA `ver_analise`); se ela for a 1ª, a Resposta rápida ganha 2º botão com o mais barato que passa no critério.
- **Marca sem laudo em pré-treino/ômega 3/vitamina D** (desde 25/12/2026): `MARCAS_SUP` (gerar.mjs) = marcas conhecidas; fora dela = pill "⚠ Marca sem laudo conhecido" (ômega com selo IFOS/MEG-3 não leva). Resposta rápida e kit indicam a 1ª marca conhecida e citam o mais barato sem laudo com link de análise (só a pergunta "mais barato" mostra o sem laudo em 1º). Comparativos `/whey/black-skull-ou-<marca>` (marcas sem página `-vs-`) e home citando o mais barato sem filtro. Ampliação: `sql/suplementos-ampliacao.sql`.
- `/sobre` (gerada pelo gerar.mjs): quem faz o site, Mauricio Pereto, engenheiro de dados (AboutPage + Person no JSON-LD). Não inventar outras credenciais.
- Toda Resposta rápida tem os botões "Mandar no WhatsApp" e "Me lembra em 30 dias" (eventos GA `compartilhar` e `lembrete_30_dias`). `/metodologia` é gerada pelo `gerar.mjs`.
- Railway/Procfile/nixpacks/runtime.txt são legado (não usados).

## Rotinas de conferência (sob demanda)
Skills em `.claude/skills/`: `/rotina-diaria`, `/rotina-semanal`, `/rotina-mensal`, `/conferir-precos [rapido|marca]`, `/ideias-cliques`.
Status rápido dos preços: `node .claude/skills/rotina-diaria/status.mjs [--lista]`.

## Checklist ao criar/alterar páginas
- Atualizar `sitemap.xml` (lastmod) e o card no `index.html`.
- Meta description com até 160 caracteres.
- Canonical com `https://www.wheyrank.com.br/...`.
- Todo artigo deve ter links de afiliado (rel="sponsored noopener") e o evento GA `clique_mercado_livre`.
