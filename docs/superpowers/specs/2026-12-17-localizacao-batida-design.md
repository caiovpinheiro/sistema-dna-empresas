# Localização da batida de ponto — desenho

Aprovado pelo usuário em 2026-12-17 ("faça do jeito que você falou"), com os ajustes da pesquisa de mercado marcados abaixo.

## Por quê
A empresa quer saber onde o colaborador estava ao bater o ponto, para ter base em conferências e contestações. O app do
ponto já pega latitude/longitude e grava em `dna_work.tabela_ponto` (`latitude_entrada/saida`, `longitude_entrada/saida`),
mas ninguém vê esse dado.

## Objetivos
- Mostrar no portal, por batida, onde ela foi feita (alfinete que abre o mapa).
- Sinalizar batida **fora do local de trabalho** e batida **sem localização**, só como aviso.
- Resumo no período (ficha do colaborador) e no relatório geral de ponto.
- Deixar claro ao colaborador, no app, que o local é registrado só no momento da batida.

## Não objetivos (agora)
- Bloquear a batida fora do local ou sem GPS (Portaria 671, art. 74: o sistema deve registrar fielmente as marcações;
  bloquear por local pode ser questionado. Mercado: Pontomais, Secullum e Senior só avisam; bloqueio é opcional e
  desligado por padrão onde existe).
- Raio configurável na tela e vários locais ao mesmo tempo para a mesma pessoa (ela tem um local de referência por vez).
- Detectar GPS falso (o navegador não informa isso).
- Localização no AFD, no comprovante ou no espelho em PDF (o leiaute do AFD não tem campo de local).
- Rastreamento contínuo (nunca).

## Anti-objetivos
- Impedir alguém de registrar a jornada por causa do GPS.
- Expor a localização fora do portal da empresa (permissão "ver" do ponto, como as batidas).

## Abordagem
Única sensata: calcular a situação no servidor, na hora de montar o relatório (sem gravar a situação), a partir das
coordenadas da batida e das coordenadas da empresa (`dna_work.empresa.lat/lng`, geradas pelo Google no cadastro).
Alternativas descartadas: gravar a situação na batida (fica errada se o endereço da empresa mudar); calcular no navegador
(espalha a regra e expõe a conta).

## Regras
- **Referência (pedido do usuário em 2026-12-17):** o local de trabalho pode ser trocado para **todos os colaboradores**
  da empresa ou para **um colaborador específico** (quem trabalha em outro endereço, no cliente, em outra loja).
  Ordem de prioridade, para cada batida: local do colaborador → local definido para a empresa toda → `lat/lng` do
  cadastro da empresa. Nenhum dos três: situação "sem referência" (mostra o alfinete, sem selo).
- **Histórico do local:** cada troca vale **a partir de uma data** (padrão: hoje), no mesmo espírito de
  `ponto_jornada_historico`. A batida é comparada com o local que valia no dia dela, então mudar o local não muda o
  passado. *(Decisão minha: sem isso, trocar o endereço apagaria ou criaria "fora do local" em batidas antigas.)*
- **Tabela nova:** `dna_work.ponto_local_trabalho` (id, id_empresa, id_colaborador nulo = empresa toda, desde, endereço
  em texto, lat, lng, criado_em, criado_por). Criada no start do servidor (`create table if not exists`).
- **Como se define o local:** a pessoa digita o endereço (ou CEP + número); o servidor geocodifica com o Google
  (`localizar` em `empresa-interno.ts`, chave `GOOGLE_MAPS_API_KEY` já existente) e a tela mostra o endereço encontrado
  com link "ver no mapa" para conferir antes de salvar. Endereço não encontrado: não salva e avisa. "Voltar ao endereço
  da empresa" remove a troca a partir de uma data.
- **Quem pode trocar:** o login da empresa e quem tem a permissão "cadastro" do ponto para aquela pessoa (mesma regra
  da configuração de jornada do colaborador). Para a empresa toda, só o login da empresa.
- **Raio:** 150 m + precisão informada pelo aparelho, com a precisão limitada a 100 m.
  *(Ajuste da pesquisa: eu tinha proposto 300 m fixos; o mercado usa 70–150 m para escritório e soma a precisão do GPS.)*
- **Precisão:** o app passa a enviar `coords.accuracy`; grava em `precisao_entrada` / `precisao_saida` (metros, inteiro,
  colunas novas criadas no start do servidor com `add column if not exists`). Batidas antigas sem precisão: usa só os 150 m.
  *(Ajuste da pesquisa: Ahgora e Factorial guardam a precisão.)*
- **Situações por marcação:** `ok` (dentro), `fora` (fora, com a distância), `sem_local` (marcação do relógio sem
  coordenadas), `sem_referencia`. Marcação incluída/ajustada por pedido aprovado e sem coordenadas não conta como
  "sem localização" (não veio do relógio).
- **Distância:** fórmula de haversine, em metros.

## O que muda na tela
- **Ficha de batidas (portal › Ponto › colaborador):** ícone de alfinete ao lado de cada horário que tem local; laranja
  quando "fora"; clicar abre o Google Maps no ponto (nova aba). Dica ao passar o mouse com a distância até a empresa.
  Dia com alguma batida fora ganha o selo "Fora do local". No cartão "No período": "N batidas fora do local" e
  "N sem localização".
- **Relatório de ponto (todos):** coluna "Local" com "Fora: N · Sem local: N" ou "OK".
- **Local de trabalho da empresa toda:** no Ponto Inteligente › Colaboradores, botão "Local de trabalho" abre uma
  janela com o local atual (de onde ele vem: cadastro da empresa ou trocado), o campo de endereço, "vale a partir de"
  e o histórico das trocas.
- **Local de um colaborador:** na ficha do colaborador, no cartão de configuração do ponto (onde ficam jornada e
  férias), item "Local de trabalho" com o local atual, de onde vem (próprio / da empresa) e a mesma janela de troca,
  com "voltar ao local da empresa".
- **App do ponto:** texto fixo curto: "Sua localização é registrada só no momento da batida, para a empresa conferir o
  local." O aviso de permissão negada continua, e a batida nunca é barrada. O app pede posição de alta precisão e, se a
  que tem estiver velha (> 2 min), tenta atualizar ao bater (sem esperar mais que alguns segundos).

## Fica para quem constrói
- Onde exatamente montar a situação (junto de `montarRelatorioPonto`) e o formato do campo por marcação.
- Ícones (lucide `MapPin`) e cores seguindo os selos já existentes.
- Testes da regra de distância/raio, da classificação e da escolha do local que valia no dia (o projeto não tem
  framework de teste: dá para usar `node:test` com `tsx`, sem dependência nova).
