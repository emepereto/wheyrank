-- Ampliação de ômega 3, vitamina D e pré-treino (25/12/2026). Ficha conferida na tabela/descrição do anúncio do ML.
insert into public.omegas (nome, marca, capsulas, caps_dose, epa_mg, dha_mg, tg, selo, fonte, link_ml, ml_item_id, preco_atual, preco_atualizado_em) values
  ('Ômega 3', 'Equaliv', 120, 3, 540, 360, false, null, 'Ficha do anúncio: EPA 540mg + DHA 360mg por porção, 40 porções', 'https://meli.la/11ESo42', 'MLB19549318', 49.99, now()),
  ('Ômega 3 1000mg', 'Nutren', 60, 2, 600, 400, false, null, 'Ficha do anúncio: 600mg EPA + 400mg DHA em 2 cápsulas', 'https://meli.la/2LDqrsP', 'MLB23803821', 52.22, now()),
  ('Ultra Ômega 3 DHA', 'Bigens', 60, 2, 400, 1000, false, 'IFOS', 'Título/ficha: DHA 1000mg + EPA 400mg por dose, IFOS', 'https://meli.la/1vv3ZFd', 'MLB39339783', 72.64, now()),
  ('Mega Ômega 3', 'Bigens', 60, 2, 1000, 400, false, 'IFOS', 'Descrição: 1000mg EPA + 400mg DHA por dose, IFOS', 'https://meli.la/2riTESr', 'MLB45620515', 67.00, now()),
  ('Ultimate Ômega 3 TG', 'Bigens', 60, 3, 1080, 720, true, 'IFOS', 'Descrição: 3 cápsulas = 1080mg EPA + 720mg DHA, TG, IFOS', 'https://meli.la/1N5gTFp', 'MLB56416832', 74.20, now()),
  ('Fish Oil Ômega 3', 'Dux Nutrition', 180, 2, 660, 440, false, 'IFOS e MEG-3', 'Descrição: 660mg EPA + 440mg DHA em 2 cápsulas, MEG-3 e IFOS', 'https://meli.la/34kBQus', 'MLB50526840', 133.00, now()),
  ('Fish Oil Ômega 3 Human Health', 'Dux Nutrition', 120, 2, 660, 440, false, null, 'Ficha: 660mg EPA + 440mg DHA por porção de 2,9g', 'https://meli.la/21H9phB', 'MLB61771293', 53.00, now()),
  ('Ômega 3 1000mg', 'Lavitan', 60, 2, 360, 240, false, null, 'Ficha: 2 cápsulas = EPA 360mg + DHA 240mg', 'https://meli.la/1MeXe4E', 'MLB67935772', 38.90, now());
insert into public.vitaminas_d (nome, marca, forma, doses, ui_dose, k2_mcg, fonte, link_ml, ml_item_id, preco_atual, preco_atualizado_em) values
  ('Ultra Oil Absorption D3 2.000 UI', 'Bigens', 'cápsula', 60, 2000, 0, 'Título: 2000 UI, 60 cápsulas', 'https://meli.la/2rphy8y', 'MLB19704839', 29.90, now()),
  ('Vitamina D3 + K2 MK-7 gotas', 'Uvits', 'gotas', 600, 2000, 24, 'Ficha: 1 gota = 2000 UI + 24mcg K2, 600 doses', 'https://meli.la/1Y36dJd', 'MLB19772617', 59.90, now()),
  ('Vitamina D3 2.000 UI gotas', 'Bigens', 'gotas', 400, 2000, 0, 'Descrição: 2000 UI por gota, 400 porções', 'https://meli.la/2bnor5q', 'MLB37702714', 39.00, now()),
  ('Vitamina D3 2.000 UI', 'Essencial Labs', 'cápsula', 60, 2000, 0, 'Ficha: 2000 UI, 60 cápsulas (60 doses)', 'https://meli.la/1wPQ1FZ', 'MLB50176485', 41.77, now()),
  ('Vitamina D3 2.000 UI + K2 MK-7', 'Ayeko', 'cápsula', 60, 2000, 149, 'Ficha: D3 2000 UI + K2 149mcg, 60 cápsulas', 'https://meli.la/1v573TZ', 'MLB56420257', 29.90, now()),
  ('D3 2.000 UI + K2 MK-7', 'Fortalvit', 'cápsula', 120, 2000, 149, 'Ficha: D3 2000 UI + K2 149mcg, 120 cápsulas', 'https://meli.la/2TZJJov', 'MLB61611333', 64.90, now());
insert into public.pretreinos (nome, marca, sabor, peso_g, porcao_g, doses, cafeina_mg, beta_alanina_mg, citrulina_mg, creatina_mg, arginina_mg, taurina_mg, tirosina_mg, fonte, link_ml, ml_item_id, preco_atual, preco_atualizado_em) values
  ('Hórus', 'Max Titanium', 'Frutas Vermelhas', 150, 8.4, 17, 150, 2000, 0, 0, 1000, 1000, 0, 'Anúncio: porção 8,4g, 150mg cafeína, 2g beta-alanina (mesma fórmula do pote 300g)', 'https://meli.la/2o9Gu5v', 'MLB19550146', 39.90, now()),
  ('B.O.P.E.', 'Black Skull', 'Limão', 150, 7.5, 20, 135, 750, 0, 3000, 150, 350, 0, 'Porção 7,5g; mesma fórmula do pote 300g', 'https://meli.la/2XdfBsZ', 'MLB69956959', 26.13, now()),
  ('4B', 'Nutrata', 'Frutas Tropicais', 300, 10, 30, 200, 2000, 0, 3000, 1000, 1000, 0, 'Anúncio: porção 10g, 200mg cafeína, 2g beta-alanina, 3g creatina', 'https://meli.la/2kJJqWV', 'MLB19550755', 59.94, now()),
  ('Night Train', 'Max Titanium', 'Citrus', 300, 8.4, 35, 0, 2000, 0, 0, 1000, 1000, 0, 'Anúncio: sem cafeína, porção 8,4g, 2g beta-alanina', 'https://meli.la/2BUMBsk', 'MLB53394325', 85.21, now()),
  ('Full Rage', 'Full Rage', 'Melancia', 300, 10, 30, 420, 0, 500, 3000, 1500, 0, 0, 'Anúncio: porção 10g, cafeína 420mg, creatina 3g, citrulina 500mg', 'https://meli.la/1vmKsjW', 'MLB57715140', 41.00, now());
select (select count(*) from public.omegas where ativo) omegas, (select count(*) from public.vitaminas_d where ativo) vitd, (select count(*) from public.pretreinos where ativo) pre;
