# Localização da batida de ponto — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mostrar no portal onde cada batida foi feita, sinalizar "fora do local" e "sem localização", e permitir trocar o local de trabalho da empresa toda ou de um colaborador.

**Architecture:** A regra (distância, raio, qual local valia no dia, classificação) fica numa lib pura testada com `node:test`. O local de trabalho fica numa tabela de histórico nova (`dna_work.ponto_local_trabalho`) com um serviço próprio. O relatório de ponto (`montarRelatorioPonto`) passa a carregar as coordenadas e devolve a situação de cada marcação. As telas só exibem.

**Tech Stack:** Fastify + pg + zod (backend), React + TanStack Query + Tailwind + lucide (frontend), Google Geocoding via `localizar` (`backend/src/lib/empresa-interno.ts`).

**Spec:** `docs/superpowers/specs/2026-12-17-localizacao-batida-design.md`

## Global Constraints
- O banco de produção (Easypanel) está fora do ar: as tasks 1, 3 (parte pura), 5, 6 e 7 se verificam com testes e `npm run lint`. As tasks 2 e 4 também, e o teste de ponta a ponta fica na Task 8.
- Nunca bloquear a batida por localização (Portaria 671, art. 74).
- Raio: `RAIO_BASE_M = 150`, mais a precisão do aparelho limitada a `PRECISAO_MAX_M = 100`. Sem precisão gravada: só 150 m.
- Prioridade da referência: local do colaborador → local da empresa toda → `dna_work.empresa.lat/lng`.
- Cada troca de local vale a partir de `desde` (`YYYY-MM-DD`, padrão hoje). Uma linha com `lat/lng` nulos significa "deixa de ter local próprio a partir daqui".
- Mudanças de esquema só no start do servidor (`backend/src/server.ts`, `add column if not exists` / `create table if not exists`).
- Arquivos `.ts/.tsx` do projeto têm fim de linha CRLF: manter.
- Textos para o usuário em português, no tom das telas atuais.
- Rotas novas do portal pelo `rotaDoPonto` em `backend/src/app.ts`. Empresa toda: guarda `soEmpresa`. Colaborador: `cadastroDe` + `noAlcance(r, c, ["cadastro"])`.

## Review Focus
1. Coordenada gravada como texto vazio, com vírgula ("-23,5") ou "0"/"0" pelo sistema antigo: precisa virar "sem localização", não "fora do local a 9.000 km". Teste em `lerCoordenada` (Task 1).
2. Empresa sem `lat/lng` e sem local definido: alfinete sem selo ("sem_referencia"), nunca "fora". Teste em `classificar` (Task 1).
3. Troca de local com `desde` no passado ou no futuro: a batida usa o local que valia no dia dela, e a do colaborador vence a da empresa só a partir do `desde` dela. Teste em `localDoDia` (Task 1).
4. Marcação incluída ou ajustada por pedido, sem coordenadas, não pode contar como "sem localização". Teste em `classificar` (Task 1).
5. Geocode sem chave, sem resultado ou com erro de rede: não salva nada e devolve 422 com mensagem clara. Teste de `definir` com `localizar` falso (Task 3).

---

### Task 1: Regra pura de localização

**Files:**
- Create: `backend/src/lib/local-batida.ts`
- Test: `backend/src/lib/local-batida.test.ts`
- Modify: `backend/package.json` (script `"test": "tsx --test src/**/*.test.ts"`)

**Interfaces:**
- Produces:
  - `type Coordenada = { lat: number; lng: number; precisao: number | null }`
  - `type Referencia = { lat: number; lng: number; origem: "colaborador" | "empresa" | "cadastro" }`
  - `type LinhaLocal = { idColaborador: string | null; desde: string; lat: number | null; lng: number | null }` (linha do histórico; `idColaborador` nulo = empresa toda)
  - `type SituacaoLocal = "ok" | "fora" | "sem_local" | "sem_referencia"`
  - `type LocalMarcacao = { situacao: SituacaoLocal; lat: number | null; lng: number | null; distancia: number | null }`
  - `RAIO_BASE_M = 150`, `PRECISAO_MAX_M = 100`
  - `lerCoordenada(lat: unknown, lng: unknown, precisao?: unknown): Coordenada | null`
  - `distanciaMetros(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number` (haversine, raio da Terra 6 371 000 m, arredondado para metro inteiro)
  - `localDoDia(historico: LinhaLocal[], idColaborador: string, dataIso: string, cadastro: { lat: number; lng: number } | null): Referencia | null`
  - `classificar(coord: Coordenada | null, ref: Referencia | null, incluida: boolean): LocalMarcacao`

- [ ] **Step 1: Escrever os testes que falham**

```ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { lerCoordenada, distanciaMetros, localDoDia, classificar } from "./local-batida.js";

test("lerCoordenada aceita texto com vírgula e descarta vazio e 0/0", () => {
  assert.deepEqual(lerCoordenada("-23,5505", "-46.6333", "12"), { lat: -23.5505, lng: -46.6333, precisao: 12 });
  assert.equal(lerCoordenada("", "", null), null);
  assert.equal(lerCoordenada("0", "0", null), null);
  assert.equal(lerCoordenada("91", "10", null), null);
  assert.equal(lerCoordenada("-23.5", "-46.6", "abc")?.precisao, null);
});

test("distanciaMetros: Sé até Paulista ≈ 2,6 km", () => {
  const d = distanciaMetros({ lat: -23.5505, lng: -46.6340 }, { lat: -23.5614, lng: -46.6559 });
  assert.ok(d > 2400 && d < 2700, String(d));
});

test("localDoDia respeita prioridade e a data de início", () => {
  const cadastro = { lat: -23.5, lng: -46.6 };
  const hist = [
    { idColaborador: null, desde: "2026-12-10", lat: -23.6, lng: -46.7 },
    { idColaborador: "c1", desde: "2026-12-15", lat: -23.7, lng: -46.8 },
    { idColaborador: "c1", desde: "2026-12-20", lat: null, lng: null },
  ];
  assert.equal(localDoDia(hist, "c1", "2026-12-01", cadastro)?.origem, "cadastro");
  assert.equal(localDoDia(hist, "c1", "2026-12-12", cadastro)?.origem, "empresa");
  assert.equal(localDoDia(hist, "c1", "2026-12-16", cadastro)?.origem, "colaborador");
  assert.equal(localDoDia(hist, "c1", "2026-12-21", cadastro)?.origem, "empresa");
  assert.equal(localDoDia(hist, "c2", "2026-12-16", cadastro)?.origem, "empresa");
  assert.equal(localDoDia([], "c1", "2026-12-16", null), null);
});

test("classificar: dentro, fora, sem local, sem referência e incluída", () => {
  const ref = { lat: -23.5505, lng: -46.6340, origem: "cadastro" as const };
  assert.equal(classificar({ lat: -23.5510, lng: -46.6340, precisao: 10 }, ref, false).situacao, "ok");
  const fora = classificar({ lat: -23.5614, lng: -46.6559, precisao: 10 }, ref, false);
  assert.equal(fora.situacao, "fora");
  assert.ok((fora.distancia ?? 0) > 2400);
  // 200 m de distância: fora com precisão 20, dentro com precisão 80 (150 + 80)
  const a200 = { lat: -23.5505 + 200 / 111_320, lng: -46.6340 };
  assert.equal(classificar({ ...a200, precisao: 20 }, ref, false).situacao, "fora");
  assert.equal(classificar({ ...a200, precisao: 80 }, ref, false).situacao, "ok");
  // precisão acima do teto conta só 100
  assert.equal(classificar({ lat: -23.5505 + 300 / 111_320, lng: -46.6340, precisao: 900 }, ref, false).situacao, "fora");
  assert.equal(classificar(null, ref, false).situacao, "sem_local");
  assert.equal(classificar(null, ref, true).situacao, "ok");
  assert.equal(classificar({ lat: -23.6, lng: -46.7, precisao: null }, null, false).situacao, "sem_referencia");
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `npm test -w backend`
Expected: FAIL (módulo `./local-batida.js` não existe)

- [ ] **Step 3: Implementar `backend/src/lib/local-batida.ts`** com as assinaturas do bloco Interfaces. `lerCoordenada`: troca vírgula por ponto, `Number()`, exige números finitos dentro de ±90/±180 e diferente de 0/0. Precisão: inteiro ≥ 0, senão `null`. `localDoDia`: entre as linhas com `desde <= dataIso`, pega a mais recente do colaborador; se ela tem coordenadas, origem "colaborador"; se não existe ou tem lat/lng nulos, faz o mesmo com as linhas da empresa (`idColaborador === null`, origem "empresa"); senão usa o `cadastro`. `classificar`: sem `coord` → "ok" se `incluida`, senão "sem_local" (com `distancia` nula); sem `ref` → "sem_referencia"; senão "fora" quando `distancia > RAIO_BASE_M + min(precisao ?? 0, PRECISAO_MAX_M)`.

- [ ] **Step 4: Rodar e ver passar**

Run: `npm test -w backend`
Expected: PASS (4 testes)

- [ ] **Step 5: Commit**

```bash
git add backend/src/lib/local-batida.ts backend/src/lib/local-batida.test.ts backend/package.json
git commit -m "Ponto: regra de distância, raio e local de referência da batida, com testes."
```

### Task 2: Gravar a precisão do GPS na batida

**Files:**
- Modify: `backend/src/server.ts` (colunas `precisao_entrada integer`, `precisao_saida integer` em `dna_work.tabela_ponto`; tabela `dna_work.ponto_local_trabalho`)
- Modify: `backend/src/app.ts` (rota `POST /api/v1/ponto/bater`: `precisao: z.number().finite().min(0).max(100000).optional()`)
- Modify: `backend/src/services/ponto-colaborador.service.ts` (`bater`)

**Interfaces:**
- Produces: `bater(idColaborador: string, confirmar: boolean, latitude: number | null, longitude: number | null, dispositivo: string, precisao: number | null)`. A precisão é gravada arredondada (`Math.round`) em `precisao_entrada` ou `precisao_saida`, junto das coordenadas.
- Produces (esquema):
  ```sql
  create table if not exists dna_work.ponto_local_trabalho (
    id serial primary key,
    id_empresa character varying not null,
    id_colaborador character varying,          -- nulo = empresa toda
    desde character varying(10) not null,      -- YYYY-MM-DD
    endereco text,
    lat double precision,
    lng double precision,
    criado_em timestamptz not null default now(),
    criado_por character varying
  );
  create index if not exists ponto_local_trabalho_empresa on dna_work.ponto_local_trabalho (id_empresa, desde);
  ```

- [ ] **Step 1: Fazer as mudanças acima** (sem lógica nova para testar: é passagem de campo e esquema)
- [ ] **Step 2: Verificar** — Run: `npm run lint -w backend` / Expected: sem erros. (A criação real das colunas só acontece na Task 8.)
- [ ] **Step 3: Commit** — `git commit -m "Ponto: precisão do GPS gravada na batida e tabela do local de trabalho."`

### Task 3: Serviço e rotas do local de trabalho

**Files:**
- Create: `backend/src/services/local-trabalho.service.ts`
- Test: `backend/src/services/local-trabalho.service.test.ts`
- Modify: `backend/src/app.ts` (instanciar o serviço com `config.GOOGLE_MAPS_API_KEY` e registrar as rotas)

**Interfaces:**
- Consumes: `localizar` (`empresa-interno.ts`), `LinhaLocal`, `localDoDia`, `Referencia` (Task 1).
- Produces:
  - `type EnderecoLocal = { cep: string; logradouro: string; numero: string; bairro?: string; cidade: string; uf: string }`
  - `type LocalAtual = { referencia: Referencia | null; endereco: string | null; desde: string | null; historico: Array<{ desde: string; endereco: string | null; lat: number | null; lng: number | null; criadoPor: string | null }> }`
  - `class LocalTrabalhoService { constructor(db: Pool, googleKey: string, geocode = localizar) }`
    - `historicoDaEmpresa(empresaId: string): Promise<LinhaLocal[]>` (todas as linhas, empresa e colaboradores; usado pelo relatório)
    - `atual(empresaId: string, idColaborador: string | null): Promise<LocalAtual>`
    - `conferir(endereco: EnderecoLocal): Promise<{ lat: number; lng: number; endereco: string }>` (geocode sem salvar; erro 422 `LOCAL_NAO_ENCONTRADO`)
    - `definir(empresaId: string, idColaborador: string | null, entrada: { endereco: EnderecoLocal | null; desde?: string }, autor: string): Promise<LocalAtual>` (`endereco: null` = voltar ao local da empresa a partir de `desde`; só faz sentido com colaborador, e para a empresa toda vira "voltar ao cadastro")
  - Rotas (`rotaDoPonto`): `GET /ponto/local` e `PUT /ponto/local` (soEmpresa); `POST /ponto/local/conferir` (qualquer de `["cadastro","empresa"]`); `GET /ponto/colaborador/:id/local` e `PUT /ponto/colaborador/:id/local` (cadastroDe + noAlcance). O `:id` é o `id_candidato` da ficha. O serviço resolve o `id_colaborador` da passagem atual (mesma consulta que `relatorioPontoColaborador` usa para o colaborador ativo).
  - `desde` inválido ou vazio: hoje (`dataSp(0)`). Data no formato `YYYY-MM-DD`.

- [ ] **Step 1: Teste que falha** — `definir` com `geocode` falso que devolve `{ ponto: null, motivo: "Google não localizou o endereço" }` rejeita com `AppError` código `LOCAL_NAO_ENCONTRADO` e não chama `db.query` com `insert`. Com `geocode` falso que devolve `{ ponto: { lat: -23.5, lng: -46.6 }, motivo: null }`, chama `insert into dna_work.ponto_local_trabalho` com `desde` de hoje quando `desde` não vem. Usar um `db` falso com `query` gravando as chamadas e devolvendo `{ rows: [] }`.
- [ ] **Step 2: Rodar e ver falhar** — `npm test -w backend` / FAIL
- [ ] **Step 3: Implementar o serviço e as rotas**
- [ ] **Step 4: Rodar** — `npm test -w backend` PASS e `npm run lint -w backend` sem erros
- [ ] **Step 5: Commit** — `git commit -m "Ponto: local de trabalho da empresa e do colaborador, com histórico por data."`

### Task 4: Situação da localização no relatório de ponto

**Files:**
- Modify: `backend/src/services/portal-dados.service.ts` (`montarRelatorioPonto`, `resumoDoPeriodo`, consulta de `tabela_ponto` ~linha 2257, mapa `porPonto`)
- Modify: `backend/src/app.ts` (passar o `LocalTrabalhoService` ao `PortalDadosService`, se ele não tiver acesso ao histórico de outro jeito)

**Interfaces:**
- Consumes: `lerCoordenada`, `localDoDia`, `classificar`, `LocalMarcacao` (Task 1); `historicoDaEmpresa` (Task 3).
- Produces (formato da resposta de `/ponto/colaborador/:id` e `/ponto/relatorio`):
  - cada item de `dias[].marcacoes` ganha `localEntrada: LocalMarcacao | null` e `localSaida: LocalMarcacao | null` (`null` quando não há aquele horário)
  - cada dia ganha `foraDoLocal: boolean`
  - `periodo` (de `resumoDoPeriodo`) ganha `foraDoLocal: number` (marcações fora) e `semLocal: number` (marcações "sem_local")
- A consulta das batidas passa a trazer `latitude_entrada, longitude_entrada, precisao_entrada, latitude_saida, longitude_saida, precisao_saida`, mais `tratado_entrada`/`tratado_saida` separados para saber qual horário foi incluído (`incluida` = tratado daquele horário = 1). A referência usa `lat, lng` de `dna_work.empresa` (lidos com `lerCoordenada`) e o histórico, com o `iso` do dia e o `id_colaborador` da passagem (`dono.id_colaborador`).
- Para não quebrar antes da Task 8 criar as colunas: as colunas `precisao_*` só entram na consulta depois que o start do servidor as cria (a Task 2 garante isso no mesmo deploy). Nada de fallback.

- [ ] **Step 1: Implementar** (a regra já está testada na Task 1; aqui é ligar os dados)
- [ ] **Step 2: Verificar** — `npm run lint -w backend` sem erros e `npm test -w backend` PASS
- [ ] **Step 3: Commit** — `git commit -m "Ponto: relatório mostra onde foi cada batida e conta as fora do local e sem localização."`

### Task 5: Telas do relatório (ficha e relatório geral)

**Files:**
- Modify: `frontend/src/pages/ponto.tsx` (`RelatorioPontoColaborador` e o tipo `RelatorioPessoa`)
- Modify: `frontend/src/pages/relatorio-ponto.tsx` (coluna "Local")
- Create: `frontend/src/components/local-marcacao.tsx`

**Interfaces:**
- Consumes: o formato da Task 4.
- Produces: `PinoLocal({ local }: { local: LocalMarcacao | null })`. Nada quando `null` ou situação "sem_local". Ícone `MapPin` (lucide, 14px) é um link `https://www.google.com/maps?q=${lat},${lng}` em nova aba (`rel="noreferrer"`). Laranja (`text-warning`) quando "fora". `title`: "A X m do local de trabalho" / "Dentro do local de trabalho" / "Sem local de trabalho definido para comparar".
- Ficha:
  - o pino aparece ao lado de Ent./Saí. 1 e 2 e das "Outras batidas";
  - selo "Fora do local" no dia com `foraDoLocal` (mesmo estilo do selo "Almoço perto");
  - no cartão "No período", linhas "N batidas fora do local" (`text-warning`) e "N sem localização" (`text-muted`), só quando > 0.
- Relatório geral: coluna "Local" com "OK", "Fora: N", "Sem local: N" ou os dois juntos (`Fora: 2 · Sem local: 1`).

- [ ] **Step 1: Implementar**
- [ ] **Step 2: Verificar** — `npm run lint -w frontend` sem erros
- [ ] **Step 3: Commit** — `git commit -m "Portal: pino da localização em cada batida, selo fora do local e resumo no relatório."`

### Task 6: Telas para trocar o local de trabalho

**Files:**
- Create: `frontend/src/pages/local-trabalho.tsx`
- Modify: `frontend/src/pages/ponto.tsx` (`ColaboradoresPonto`: botão "Local de trabalho" ao lado de "Cadastrar colaborador", só com `pode("empresa")`)
- Modify: `frontend/src/pages/ponto-config.tsx` (`ConfiguracaoPonto`: item "Local de trabalho" quando `jornada` (= `pode("cadastro")`))

**Interfaces:**
- Consumes: as rotas da Task 3.
- Produces: `LocalTrabalho({ idCandidato }: { idCandidato?: string })`. Sem `idCandidato` é a empresa toda. Mostra:
  - o local atual e a origem ("Endereço do cadastro da empresa" / "Local definido para todos" / "Local próprio desta pessoa");
  - o link "ver no mapa";
  - o botão "Trocar local", que abre uma `Janela` com CEP (preenche o resto pela BrasilAPI, como em `cadastro.tsx` `buscarCep`), logradouro, número, bairro, cidade, UF e "Vale a partir de" (date, padrão hoje);
  - "Conferir endereço" chama `/ponto/local/conferir` e mostra o resultado com "ver no mapa" antes do botão "Salvar". Endereço não encontrado: `Alerta` com a mensagem da API.
  - Para a pessoa, também o botão "Voltar ao local da empresa" (PUT com `endereco: null`).
  - Abaixo, o histórico (data, endereço, quem trocou).

- [ ] **Step 1: Implementar**
- [ ] **Step 2: Verificar** — `npm run lint -w frontend` sem erros
- [ ] **Step 3: Commit** — `git commit -m "Portal: trocar o local de trabalho da empresa toda ou de um colaborador."`

### Task 7: App do ponto envia a precisão e explica a localização

**Files:**
- Modify: `frontend/src/pages/ponto-colaborador.tsx`

**Interfaces:**
- Consumes: `POST /api/v1/ponto/bater` com `precisao` (Task 2).
- Mudanças:
  - `getCurrentPosition(..., ..., { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 })`. O estado `local` guarda `{ latitude, longitude, precisao, em: Date.now() }`.
  - Ao bater, se `local` tem mais de 2 minutos, tenta uma posição nova com `timeout: 4000` e usa a antiga (ou nenhuma) se falhar. A batida nunca espera mais que isso e nunca é barrada.
  - Envia `precisao: Math.round(coords.accuracy)`.
  - Texto fixo perto do botão de bater: "Sua localização é registrada só no momento da batida, para a empresa conferir o local."

- [ ] **Step 1: Implementar**
- [ ] **Step 2: Verificar** — `npm run lint -w frontend` sem erros
- [ ] **Step 3: Commit** — `git commit -m "App do ponto: envia a precisão do GPS e explica o uso da localização."`

### Task 8: Ponta a ponta (quando o Easypanel voltar)

- [ ] **Step 1:** Subir com `preview_start portal-empresas`. Conferir no log que o start criou as colunas `precisao_*` e a tabela `ponto_local_trabalho`. Conferir com consulta somente leitura.
- [ ] **Step 2:** Logar como Seedorf (login no `.env`). Na ficha da Ana Ribeiro, ver os pinos nas batidas que têm local e o selo nas fora do local. Conferir uma distância no Google Maps.
- [ ] **Step 3:** Definir um local "TESTE CLAUDE" para a Ana a partir de hoje e ver a situação mudar só nas batidas de hoje em diante. Depois, "Voltar ao local da empresa".
- [ ] **Step 4:** Bater o ponto pelo app como a Ana. Conferir no banco a `precisao_entrada` gravada e o pino na ficha.
- [ ] **Step 5:** Apagar as linhas de teste de `ponto_local_trabalho` e as batidas de teste. Anotar em `dados-de-teste-no-banco` o que ficou.
