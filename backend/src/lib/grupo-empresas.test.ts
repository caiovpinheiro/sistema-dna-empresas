import { test } from "node:test";
import assert from "node:assert/strict";
import { AppError } from "./errors.js";
import { emQualquerEmpresa, juntarEmpresas, ordemDoGrupo } from "./grupo-empresas.js";

const A = { id: "a", nome: "Alfa" };
const B = { id: "b", nome: "Beta" };

test("ordemDoGrupo põe a empresa ativa primeiro", () => {
  assert.deepEqual(ordemDoGrupo([A, B], "b").map((e) => e.id), ["b", "a"]);
  assert.deepEqual(ordemDoGrupo([A, B], "x").map((e) => e.id), ["a", "b"]);
});

test("juntarEmpresas com uma empresa só devolve a lista como veio, sem coluna Empresa", async () => {
  const linhas = await juntarEmpresas([A], "a", async (id) => [{ nome: "Ana", id }]);
  assert.deepEqual(linhas, [{ nome: "Ana", id: "a" }]);
});

test("juntarEmpresas com grupo junta todas e marca a empresa de cada linha", async () => {
  const linhas = await juntarEmpresas([A, B], "a", async (id) => (id === "a" ? [{ nome: "Zeca" }] : [{ nome: "Ana" }]), (x, y) => x.nome.localeCompare(y.nome));
  assert.deepEqual(linhas, [
    { nome: "Ana", empresa: "Beta", empresaId: "b" },
    { nome: "Zeca", empresa: "Alfa", empresaId: "a" },
  ]);
});

test("emQualquerEmpresa acha o registro na outra empresa do grupo quando a ativa responde 404", async () => {
  const tentadas: string[] = [];
  const achou = await emQualquerEmpresa([A, B], "a", async (id) => {
    tentadas.push(id);
    if (id === "a") throw new AppError(404, "NAO_ENCONTRADO", "x");
    return `ficha de ${id}`;
  });
  assert.equal(achou, "ficha de b");
  assert.deepEqual(tentadas, ["a", "b"]);
});

test("emQualquerEmpresa não tenta outra empresa quando o erro não é 404", async () => {
  const tentadas: string[] = [];
  await assert.rejects(emQualquerEmpresa([A, B], "a", async (id) => {
    tentadas.push(id);
    throw new AppError(422, "VALIDACAO", "dado errado");
  }), (erro: unknown) => erro instanceof AppError && erro.statusCode === 422);
  assert.deepEqual(tentadas, ["a"]);
});

test("emQualquerEmpresa devolve o 404 quando nenhuma empresa tem o registro", async () => {
  await assert.rejects(emQualquerEmpresa([A, B], "a", async () => { throw new AppError(404, "NAO_ENCONTRADO", "não achei"); }),
    (erro: unknown) => erro instanceof AppError && erro.statusCode === 404);
});

import { validarNovaEmpresa } from "./grupo-empresas.js";

const valida = {
  razao: "Padaria Teste Claude Ltda", fantasia: "Padaria Teste", cnpj: "11.222.333/0001-81", email: "contato@padaria.com",
  telefone: "(11) 3333-4444", responsavel: "Maria da Silva", cep: "01310-100", logradouro: "Avenida Paulista", numero: "1000",
  complemento: "", bairro: "Bela Vista", cidade: "São Paulo", uf: "sp",
};

test("validarNovaEmpresa aceita os dados e devolve o CNPJ só com números e a UF em maiúsculas", () => {
  const { dados, erros } = validarNovaEmpresa(valida);
  assert.deepEqual(erros, {});
  assert.equal(dados?.cnpjDigitos, "11222333000181");
  assert.equal(dados?.uf, "SP");
  assert.equal(dados?.fantasia, "Padaria Teste");
});

test("validarNovaEmpresa usa a razão social quando não há nome fantasia", () => {
  assert.equal(validarNovaEmpresa({ ...valida, fantasia: " " }).dados?.fantasia, "Padaria Teste Claude Ltda");
});

test("validarNovaEmpresa aponta cada campo errado", () => {
  const { dados, erros } = validarNovaEmpresa({ ...valida, cnpj: "11.222.333/0001-00", cep: "123", razao: "", uf: "XX1", email: "sem-arroba" });
  assert.equal(dados, null);
  assert.deepEqual(Object.keys(erros).sort(), ["cep", "cnpj", "email", "razao", "uf"]);
});

import { fichaDaEmpresa } from "./grupo-empresas.js";

test("fichaDaEmpresa de um cadastro antigo de filial diz o que falta e devolve o que já existe para preencher", () => {
  const ficha = fichaDaEmpresa({
    razao_social: "Seedorf Unidade Centro", nome_fantasia: "Seedorf Centro", cnpj: "11.222.333/0001-81", email: null, telefone: null,
    responsavel: null, cep: null, logradouro: null, numero: null, complemento: null, bairro: null, cidade: "São Paulo", uf: null,
  });
  assert.equal(ficha.dados.razao, "Seedorf Unidade Centro");
  assert.equal(ficha.dados.cidade, "São Paulo");
  assert.equal(ficha.dados.email, "");
  assert.deepEqual(ficha.faltando.sort(), ["bairro", "cep", "logradouro", "uf"]);
});

test("fichaDaEmpresa completa não aponta nada faltando", () => {
  assert.deepEqual(fichaDaEmpresa({ ...valida, razao_social: valida.razao, nome_fantasia: valida.fantasia }).faltando, []);
});

import { cnpjTravado } from "./grupo-empresas.js";

test("cnpjTravado: empresa já ligada ao acesso com CNPJ válido não troca de CNPJ", () => {
  assert.equal(cnpjTravado({ cnpjAtual: "11.222.333/0001-81", cnpjNovo: "92.579.097/0001-57", ligada: true }), true);
});

test("cnpjTravado: mesmo CNPJ com outra pontuação não conta como troca", () => {
  assert.equal(cnpjTravado({ cnpjAtual: "11.222.333/0001-81", cnpjNovo: "11222333000181", ligada: true }), false);
});

test("cnpjTravado: cadastro antigo (não ligado) ou com CNPJ inválido pode corrigir o CNPJ", () => {
  assert.equal(cnpjTravado({ cnpjAtual: "11.222.333/0001-81", cnpjNovo: "92.579.097/0001-57", ligada: false }), false);
  assert.equal(cnpjTravado({ cnpjAtual: "123", cnpjNovo: "92.579.097/0001-57", ligada: true }), false);
});

import { empregadorMudou } from "./grupo-empresas.js";

const antes = { razao_social: "Seedorf LTDA", nome_fantasia: "Seedorf", logradouro: "Av. Matarazzo", numero: "1850", bairro: "Água Branca", cidade: "São Paulo", uf: "SP" };

test("empregadorMudou: troca de razão social ou de endereço muda o empregador do AFD", () => {
  assert.equal(empregadorMudou(antes, { ...antes, razao_social: "Seedorf Comércio LTDA" }), true);
  assert.equal(empregadorMudou(antes, { ...antes, numero: "1900" }), true);
});

test("empregadorMudou: e-mail, telefone ou nome fantasia não mudam o registro do empregador", () => {
  assert.equal(empregadorMudou(antes, { ...antes, nome_fantasia: "Seedorf Loja", logradouro: " Av. Matarazzo " }), false);
});

// Achados do teste em massa (18/12/2026).
test("validarNovaEmpresa: texto maior que a coluna do banco vira erro do campo, não erro interno", () => {
  const { dados, erros } = validarNovaEmpresa({
    ...valida, numero: "1000 Bloco B", bairro: "B".repeat(51), complemento: "C".repeat(101), cidade: "D".repeat(101), responsavel: "E".repeat(151),
  });
  assert.equal(dados, null);
  assert.deepEqual(Object.keys(erros).sort(), ["bairro", "cidade", "complemento", "numero", "responsavel"]);
  assert.equal(erros.numero, "Use até 10 caracteres.");
});

test("validarNovaEmpresa: objeto ou lista no lugar de texto é recusado", () => {
  const { erros } = validarNovaEmpresa({ ...valida, razao: { a: 1 }, fantasia: ["a", "x"] });
  assert.deepEqual(Object.keys(erros).sort(), ["fantasia", "razao"]);
});

test("validarNovaEmpresa: UF que não existe e CEP sem sentido são recusados", () => {
  const { erros } = validarNovaEmpresa({ ...valida, uf: "ZZ", cep: "00000000" });
  assert.deepEqual(Object.keys(erros).sort(), ["cep", "uf"]);
  assert.ok(validarNovaEmpresa({ ...valida, cep: "0131O-100" }).erros.cep);
});

test("validarNovaEmpresa: CNPJ com letras é recusado; CNPJ e CEP são gravados com a máscara de sempre", () => {
  assert.ok(validarNovaEmpresa({ ...valida, cnpj: "11.222.333/0001-81X" }).erros.cnpj);
  const { dados } = validarNovaEmpresa({ ...valida, cnpj: "11222333000181", cep: "01310100" });
  assert.equal(dados?.cnpj, "11.222.333/0001-81");
  assert.equal(dados?.cep, "01310-100");
});

test("validarNovaEmpresa: CNPJ com 14 números e dígito errado explica que os números não conferem", () => {
  assert.equal(validarNovaEmpresa({ ...valida, cnpj: "12.345.678/0001-00" }).erros.cnpj, "Este CNPJ não existe: confira os números.");
});

test("validarNovaEmpresa: texto com caractere quebrado (envio fora de UTF-8) é recusado", () => {
  assert.ok(validarNovaEmpresa({ ...valida, cidade: "S\uFFFDo Paulo" }).erros.cidade);
});

test("fichaDaEmpresa devolve a mensagem de cada campo, para a tela não dizer 'falta' de um CNPJ preenchido e inválido", () => {
  const ficha = fichaDaEmpresa({ razao_social: "Seedorf Centro", cnpj: "12.345.678/0001-00" });
  assert.equal(ficha.erros.cnpj, "Este CNPJ não existe: confira os números.");
});

test("empregadorMudou: espaço duplo no meio do texto não conta como mudança", () => {
  assert.equal(empregadorMudou({ ...antes, razao_social: "Seedorf  LTDA" }, { ...antes, razao_social: "Seedorf LTDA" }), false);
});

import { resultadoDoGoogleServe } from "./empresa-interno.js";

test("resultadoDoGoogleServe: país ou estado inteiro não serve como localização da empresa", () => {
  const brasil = { types: ["country", "political"], address_components: [{ short_name: "BR", types: ["country"] }] };
  const estado = { types: ["administrative_area_level_1"], address_components: [{ short_name: "AC", types: ["administrative_area_level_1"] }] };
  assert.equal(resultadoDoGoogleServe(brasil, "SP"), false);
  assert.equal(resultadoDoGoogleServe(estado, "AC"), false);
});

test("resultadoDoGoogleServe: rua ou CEP no estado informado serve; em outro estado não", () => {
  const rua = { types: ["route"], address_components: [{ short_name: "SP", types: ["administrative_area_level_1", "political"] }] };
  assert.equal(resultadoDoGoogleServe(rua, "SP"), true);
  assert.equal(resultadoDoGoogleServe(rua, "AC"), false);
});

test("resultadoDoGoogleServe: cidade inteira (endereço que o Google não achou, só a cidade) não serve; CEP serve", () => {
  const cidade = { types: ["locality", "political"], address_components: [{ short_name: "SP", types: ["administrative_area_level_1"] }] };
  const cep = { types: ["postal_code"], address_components: [{ short_name: "SP", types: ["administrative_area_level_1"] }] };
  assert.equal(resultadoDoGoogleServe(cidade, "SP"), false);
  assert.equal(resultadoDoGoogleServe(cep, "SP"), true);
});
