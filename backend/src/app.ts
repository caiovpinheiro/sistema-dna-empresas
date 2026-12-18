import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import jwt from "@fastify/jwt";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Pool } from "pg";
import { z } from "zod";
import type { EmpresaConfig } from "./config.js";
import { AppError } from "./lib/errors.js";
import { pingServico, postServico, tokenDoServico } from "./lib/servico.js";
import { ipDoPedido, registrarAcesso, registrarUsoDosTermos } from "./lib/registro-acesso.js";
import { TERMO_VERSAO } from "./lib/cadastro-texto.js";
import { PortalEmpresaService, type SessaoEmpresa } from "./services/portal-empresa.service.js";
import { PortalDadosService } from "./services/portal-dados.service.js";
import { LocalTrabalhoService, exigirLoginDaEmpresa } from "./services/local-trabalho.service.js";
import { GrupoEmpresasService } from "./services/grupo-empresas.service.js";
import { localDaBatida } from "./lib/local-batida.js";
import { emQualquerEmpresa, juntarEmpresas, ordemDoGrupo, type EmpresaDoGrupo } from "./lib/grupo-empresas.js";
import { PontoColaboradorService } from "./services/ponto-colaborador.service.js";
import { CadastroPublicoService } from "./services/cadastro-publico.service.js";
import { RepPService } from "./services/rep-p.service.js";
import { ContestacaoService } from "./services/contestacao.service.js";
import { EMPRESA, PermissoesPontoService as Perm, type Acesso, type Permissao } from "./services/permissoes-ponto.service.js";

const COOKIE = "dnawork_empresa";
const COOKIE_PONTO = "dnawork_ponto";

type EmpresaToken = {
  sub: string;
  email: string;
  role: "empresa";
  nome?: string;
  empresaId?: string;
  /** Id da sessão: o Sair grava ele como encerrado. */
  jti?: string;
  /** Marca da senha atual: trocou a senha, as sessões abertas antes param de valer. */
  sv?: string;
  exp?: number;
};

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: EmpresaToken;
    user: EmpresaToken;
  }
}

type PontoToken = {
  sub: string;
  role: "ponto";
  nome: string;
  empresaId: string;
  jti?: string;
  sv?: string;
  exp?: number;
  /** Desligado há até 48 horas: só os comprovantes. */
  leitura?: boolean;
};

declare module "fastify" {
  interface FastifyInstance {
    authenticate: (request: FastifyRequest) => Promise<void>;
  }
  interface FastifyRequest {
    pontoColaborador: PontoToken | null;
  }
}

export async function buildEmpresaApp(config: EmpresaConfig, db: Pool): Promise<FastifyInstance> {
  const app = Fastify({
    // Um único proxy na frente (o do Easypanel): request.ip é o IP que ele recebeu, não o que o cliente diz no cabeçalho.
    trustProxy: (_endereco: string, salto: number) => salto === 0,
    logger: process.env.NODE_ENV === "test" ? false : {
      level: "info",
      redact: ["req.headers.authorization", "req.headers.cookie", "req.body.password", "req.body.pin", "req.headers.x-service-token"],
    },
  });
  const portal = new PortalEmpresaService(db);
  const dados = new PortalDadosService(db, { url: config.INTERNO_API_URL, token: config.SERVICE_TOKEN }, (mensagem, extra) => app.log.warn(extra ?? {}, mensagem));
  const ponto = new PontoColaboradorService(db);
  const grupoEmpresas = new GrupoEmpresasService(db, config.GOOGLE_MAPS_API_KEY ?? "");
  const locais = new LocalTrabalhoService(db, config.GOOGLE_MAPS_API_KEY ?? "", undefined, (mensagem, extra) => app.log.warn(extra ?? {}, mensagem));
  const permissoes = new Perm(db);
  const repP = new RepPService(db, config);
  const contestacao = new ContestacaoService(db);
  const cadastro = new CadastroPublicoService(db, {
    googleMapsKey: config.GOOGLE_MAPS_API_KEY,
    avisar: (mensagem, extra) => app.log.warn(extra ?? {}, mensagem),
    espelharVagas: async (ids) => {
      const resposta = config.INTERNO_API_URL && config.SERVICE_TOKEN
        ? await postServico(config.INTERNO_API_URL, config.SERVICE_TOKEN, "/api/v1/servico/vagas/espelhar", { ids })
        : { status: 0 };
      if (resposta.status !== 200) app.log.warn({ status: resposta.status, ids }, "cadastro: interno não gravou a vaga em public.vaga");
    },
  });

  app.setErrorHandler((error: unknown, request, reply) => {
    if (error instanceof AppError) {
      return reply.code(error.statusCode).send({
        success: false,
        error: { code: error.code, message: error.message, ...(error.campos ? { campos: error.campos } : {}) },
      });
    }
    const err = error as { message?: string; statusCode?: number };
    if (err.statusCode === 429) {
      return reply.code(429).send({
        success: false,
        error: { code: "MUITAS_REQUISICOES", message: "Muitas tentativas. Aguarde um instante." },
      });
    }
    // Erro do próprio Fastify por pedido mal formado (JSON quebrado, corpo grande demais, tipo de conteúdo errado):
    // é culpa de quem chamou, não do servidor. Não repassa a mensagem interna.
    if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
      return reply.code(err.statusCode).send({
        success: false,
        error: { code: "PEDIDO_INVALIDO", message: "Pedido inválido." },
      });
    }
    request.log.error({ message: err.message }, "erro interno");
    return reply.code(500).send({ success: false, error: { code: "ERRO_INTERNO", message: "Erro interno." } });
  });

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cors, { origin: config.corsOrigins, credentials: true });
  await app.register(rateLimit, { global: true, max: 300, timeWindow: "1 minute", keyGenerator: (request) => ipDoPedido(request) });
  await app.register(cookie);
  await app.register(jwt, {
    secret: config.JWT_SECRET,
    sign: { expiresIn: "8h" },
    cookie: { cookieName: COOKIE, signed: false },
  });

  app.decorateRequest("pontoColaborador", null);

  app.decorate("authenticate", async (request: FastifyRequest) => {
    try {
      await request.jwtVerify();
    } catch {
      throw new AppError(401, "NAO_AUTENTICADO", "Autenticação necessária.");
    }
    if (request.user.role !== "empresa" || !request.user.empresaId) {
      throw new AppError(403, "ACESSO_NEGADO", "Acesso negado.");
    }
  });

  app.addHook("onRequest", async (request, reply) => {
    // Decide pelo caminho da rota que o roteador encontrou (já decodificado): "/%61pi/..." chegava na rota sem passar
    // pela conferência do login, que olhava o texto cru do endereço.
    const crua = request.url.split("?")[0];
    let url = request.routeOptions?.url ?? crua;
    if (!request.routeOptions?.url) { try { url = decodeURIComponent(crua); } catch { url = crua; } }
    if (request.method === "OPTIONS" || url === "/health" || url === "/api/v1/empresa/login" || url === "/api/v1/ponto/login" || url === "/api/v1/servico/ping" || url === "/api/v1/servico/interno" || url.startsWith("/api/v1/publico/cadastro")) return;
    if (url.startsWith("/api/v1/ponto")) {
      await autenticarPonto(app, request);
      await conferirSessao(request.pontoColaborador!.jti);
      // Desligado há até 48 horas: só os comprovantes (e sair).
      if (request.pontoColaborador!.leitura) {
        if (!(await ponto.acessoSoComprovantes(request.pontoColaborador!.sub, request.pontoColaborador!.sv))) {
          reply.clearCookie(COOKIE_PONTO, { path: "/" });
          throw new AppError(401, "ACESSO_ENCERRADO", "Seu acesso ao ponto foi encerrado. Fale com a empresa.");
        }
        if (url !== "/api/v1/ponto/comprovantes" && url !== "/api/v1/ponto/comprovante/:nsr" && url !== "/api/v1/ponto/logout") {
          throw new AppError(403, "SOMENTE_COMPROVANTES", "Seu contrato foi encerrado. Você ainda pode baixar os comprovantes das suas marcações.");
        }
        return;
      }
      // Desligado (ou tirado do ponto) perde o acesso na hora, mesmo com o login ainda aberto no celular. Senha trocada
      // (por ele ou pela empresa) também derruba as sessões abertas antes da troca.
      if (!(await ponto.acessoAtivo(request.pontoColaborador!.sub, request.pontoColaborador!.sv))) {
        reply.clearCookie(COOKIE_PONTO, { path: "/" });
        throw new AppError(401, "ACESSO_ENCERRADO", "Seu acesso ao ponto foi encerrado. Fale com a empresa.");
      }
      return;
    }
    if (url.startsWith("/api/")) {
      await app.authenticate(request);
      await conferirSessao(request.user.jti);
      if (!(await portal.sessaoValida(request.user.sub, request.user.sv))) {
        reply.clearCookie(COOKIE, { path: "/" });
        throw new AppError(401, "SESSAO_ENCERRADA", "Sua sessão foi encerrada. Entre de novo.");
      }
      if (request.user.empresaId) {
        await portal.registrarAcesso([request.user.empresaId], request.user.sub, request.user.email, false);
        await registrarUsoDosTermos(db, request, { versao: TERMO_VERSAO, usuario: request.user.sub, empresa: request.user.empresaId });
      }
    }
  });

  const idDe = (request: FastifyRequest) => String((request.params as { id?: string }).id ?? "");

  const conferirSessao = async (jti: string | undefined) => {
    if (!jti) return;
    const revogada = await db.query("select 1 from dna_work.portal_sessao_revogada where jti = $1", [jti]);
    if (revogada.rowCount) throw new AppError(401, "SESSAO_ENCERRADA", "Sua sessão foi encerrada. Entre de novo.");
  };
  const encerrarSessao = async (jti: string | undefined, exp: number | undefined) => {
    if (!jti) return;
    await db.query(
      "insert into dna_work.portal_sessao_revogada (jti, expira) values ($1, to_timestamp($2)) on conflict (jti) do nothing",
      [jti, exp ?? Math.floor(Date.now() / 1000) + 8 * 3600],
    );
  };
  const tokenEmpresa = async (sessao: SessaoEmpresa) =>
    app.jwt.sign({ ...payloadDe(sessao), jti: randomUUID(), sv: await portal.marcaDaSenha(sessao.id) });
  const tokenPonto = async (pessoa: { id_colaborador: string; nome: string; id_empresa: string; somenteComprovantes?: boolean }) =>
    app.jwt.sign({ sub: pessoa.id_colaborador, role: "ponto", nome: pessoa.nome, empresaId: pessoa.id_empresa, jti: randomUUID(), sv: await ponto.marcaDaSenha(pessoa.id_colaborador), ...(pessoa.somenteComprovantes ? { leitura: true } : {}) } as unknown as EmpresaToken);

  app.get("/health", async () => ({ ok: true, servico: "empresas" }));

  const limiteCadastro = { config: { rateLimit: { max: 8, timeWindow: "10 minutes" } } };
  app.get("/api/v1/publico/cadastro/termos", async () => ({ success: true, data: cadastro.termos() }));
  app.get("/api/v1/publico/cadastro/cep/:cep", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request) => {
    const cep = (request.params as { cep: string }).cep;
    const endereco = await cadastro.consultarCep(cep);
    if (!endereco) throw new AppError(404, "CEP_NAO_ENCONTRADO", "Não encontramos este CEP. Preencha o endereço abaixo.");
    return { success: true, data: endereco };
  });
  app.get("/api/v1/publico/cadastro/cnpj/:cnpj", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request) => {
    const cnpj = (request.params as { cnpj: string }).cnpj;
    return { success: true, data: await cadastro.consultarCnpj(cnpj) };
  });
  app.post("/api/v1/publico/cadastro", limiteCadastro, async (request) => {
    const bruto = request.body;
    const website = bruto && typeof bruto === "object" && "website" in bruto ? String((bruto as { website?: unknown }).website ?? "") : "";
    if (website.trim()) {
      // Campo-armadilha preenchido: robô, ou preenchimento automático do navegador. Fica no log para conferir.
      request.log.warn({ ip: ipDoPedido(request), tamanho: website.length }, "cadastro público recusado: campo-armadilha preenchido");
      throw new AppError(422, "CADASTRO_RECUSADO", "Não foi possível concluir o cadastro. Se você não é um robô, recarregue a página e tente de novo; se continuar, fale com a DNA Work.");
    }
    return { success: true, data: await cadastro.concluir(bruto, ipDoPedido(request)) };
  });

  app.get("/api/v1/servico/ping", async (request, reply) => {
    if (!tokenDoServico(request.headers["x-service-token"], config.SERVICE_TOKEN)) {
      return reply.code(401).send({ success: false, error: { code: "SERVICO_NEGADO", message: "Serviço não autorizado." } });
    }
    return { success: true, data: { servico: "empresas" } };
  });

  app.get("/api/v1/servico/interno", async (request) => {
    if (!tokenDoServico(request.headers["x-service-token"], config.SERVICE_TOKEN)) {
      throw new AppError(401, "SERVICO_NEGADO", "Serviço não autorizado.");
    }
    if (!config.INTERNO_API_URL) throw new AppError(503, "SERVICO_NAO_CONFIGURADO", "INTERNO_API_URL não está definido.");
    const interno = await pingServico(config.INTERNO_API_URL, config.SERVICE_TOKEN);
    return { success: true, data: interno };
  });

  app.post("/api/v1/empresa/login", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    const body = ler(z.object({ email: z.string().trim().min(3), password: z.string().min(1).max(200) }), request.body);
    const sessao = await portal.login(body.email.trim(), body.password);
    const token = await tokenEmpresa(sessao);
    await registrarAcesso(db, request, { sistema: "portal", evento: "login", usuario: sessao.id, empresa: sessao.empresaId });
    reply.setCookie(COOKIE, token, cookieOptions(config));
    return { success: true, data: sessao };
  });

  app.post("/api/v1/empresa/logout", async (request, reply) => {
    await encerrarSessao(request.user.jti, request.user.exp);
    await registrarAcesso(db, request, { sistema: "portal", evento: "logout", usuario: request.user.sub, empresa: request.user.empresaId });
    reply.clearCookie(COOKIE, { path: "/" });
    return { success: true, data: { ok: true } };
  });

  // Grupo de empresas: o login vê tudo das empresas ligadas a ele, direto (ver lib/grupo-empresas.ts).
  const empresasDoLogin = async (request: FastifyRequest): Promise<EmpresaDoGrupo[]> => (await portal.sessao(request.user.sub, request.user.empresaId!)).empresas;
  const deTodas = async <T extends object>(request: FastifyRequest, buscar: (empresaId: string) => Promise<T[]>, ordenar?: (a: T, b: T) => number) =>
    juntarEmpresas(await empresasDoLogin(request), request.user.empresaId!, buscar, ordenar);
  const naDona = async <T>(request: FastifyRequest, fazer: (empresaId: string) => Promise<T>) =>
    emQualquerEmpresa(await empresasDoLogin(request), request.user.empresaId!, fazer);
  /** Empresa em que um cadastro novo entra: a escolhida na tela (se for do login) ou a ativa. */
  const empresaDoCadastro = async (request: FastifyRequest, escolhida: unknown) => {
    const id = typeof escolhida === "string" ? escolhida.trim() : "";
    if (!id || id === request.user.empresaId) return request.user.empresaId!;
    if (!(await empresasDoLogin(request)).some((empresa) => empresa.id === id)) throw new AppError(403, "EMPRESA_NEGADA", "Esta empresa não está vinculada ao seu acesso.");
    return id;
  };
  const porNome = (a: object, b: object) => String((a as { nome?: unknown }).nome ?? "").localeCompare(String((b as { nome?: unknown }).nome ?? ""), "pt-BR");

  // Empresas do grupo: a lista e o cadastro de uma empresa nova, que fica ligada a este login.
  app.get("/api/v1/empresa/empresas", async (request) => {
    const empresas = await empresasDoLogin(request);
    return { success: true, data: await grupoEmpresas.listar(empresas.map((empresa) => empresa.id), request.user.empresaId!) };
  });
  app.post("/api/v1/empresa/empresas", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request) => {
    const ids = (await empresasDoLogin(request)).map((empresa) => empresa.id);
    return { success: true, data: await grupoEmpresas.cadastrar(request.user.sub, request.user.empresaId!, ids, request.body) };
  });
  // Completar o cadastro (empresa do login com campo faltando ou cadastro antigo de filial): passa a valer como as outras.
  app.put("/api/v1/empresa/empresas/:id", async (request) => {
    const ids = (await empresasDoLogin(request)).map((empresa) => empresa.id);
    return { success: true, data: await grupoEmpresas.completar(request.user.sub, request.user.empresaId!, ids, idDe(request), request.body) };
  });

  app.get("/api/v1/empresa/sessao", async (request) => {
    const sessao = await portal.sessao(request.user.sub, request.user.empresaId!);
    return { success: true, data: { ...sessao, acesso: Perm.resumo(EMPRESA) } };
  });

  app.post("/api/v1/empresa/sessao/empresa", async (request, reply) => {
    const body = ler(z.object({ empresaId: z.string().trim().min(1) }), request.body);
    const sessao = await portal.trocarEmpresa(request.user.sub, body.empresaId);
    await encerrarSessao(request.user.jti, request.user.exp);
    const token = await tokenEmpresa(sessao);
    reply.setCookie(COOKIE, token, cookieOptions(config));
    return { success: true, data: sessao };
  });

  app.post("/api/v1/empresa/senha", async (request, reply) => {
    const body = ler(z.object({ password: z.string().min(6).max(200), senhaAtual: z.string().max(200).optional() }), request.body);
    await portal.trocarSenha(request.user.sub, body.password, body.senhaAtual);
    const sessao = await portal.sessao(request.user.sub, request.user.empresaId!);
    // A troca derruba as outras sessões abertas; esta continua com um token novo.
    reply.setCookie(COOKIE, await tokenEmpresa(sessao), cookieOptions(config));
    return { success: true, data: sessao };
  });

  // AFD assinado de um período (para a empresa entregar à fiscalização): .zip com o .txt e o .p7s.
  app.get("/api/v1/empresa/ponto/afd", async (request, reply) => {
    const filtro = ler(z.object({ de: z.string(), ate: z.string() }), request.query);
    const arquivo = await repP.afd(request.user.empresaId!, filtro.de, filtro.ate);
    return reply
      .header("content-type", "application/zip")
      .header("content-disposition", `attachment; filename="${arquivo.nome}"`)
      .send(arquivo.zip);
  });

  // AEJ assinado do período (art. 83): .zip com o .txt e o .p7s.
  app.get("/api/v1/empresa/ponto/aej", async (request, reply) => {
    const filtro = ler(z.object({ de: z.string(), ate: z.string() }), request.query);
    const arquivo = await repP.aej(request.user.empresaId!, filtro.de, filtro.ate, dados);
    return reply
      .header("content-type", "application/zip")
      .header("content-disposition", `attachment; filename="${arquivo.nome}"`)
      .send(arquivo.zip);
  });

  // Espelho de ponto (art. 84) de um colaborador no período, em PDF.
  app.get("/api/v1/empresa/ponto/colaborador/:id/espelho", async (request, reply) => {
    const filtro = ler(z.object({ de: z.string(), ate: z.string() }), request.query);
    const arquivo = await naDona(request, (empresaId) => repP.espelhoPdf(empresaId, idDe(request), filtro.de, filtro.ate, dados));
    return reply
      .header("content-type", "application/pdf")
      .header("content-disposition", `attachment; filename="${arquivo.nome}"`)
      .send(arquivo.pdf);
  });

  // Só o login da empresa liga o ponto (não um colaborador com permissão pelo app do ponto).
  app.post("/api/v1/empresa/ponto/ativar", async (request) => {
    const body = ler(z.object({ nomeResponsavel: z.string().max(255).optional(), cpfResponsavel: z.string().max(20).optional() }), request.body ?? {});
    return {
      success: true,
      data: await dados.ativarPonto(request.user.sub, request.user.empresaId!, {
        ip: ipDoPedido(request),
        navegador: String(request.headers["user-agent"] ?? "") || null,
      }, { nome: body.nomeResponsavel, cpf: body.cpfResponsavel }),
    };
  });
  // Empresa com o ponto já ligado e sem CPF do responsável: completa pelo início do portal.
  app.post("/api/v1/empresa/ponto/responsavel", async (request) => {
    const body = ler(z.object({ nomeResponsavel: z.string().max(255), cpfResponsavel: z.string().max(20) }), request.body);
    return { success: true, data: await dados.salvarResponsavelPonto(request.user.sub, request.user.empresaId!, { nome: body.nomeResponsavel, cpf: body.cpfResponsavel }) };
  });

  app.get("/api/v1/empresa/menu", async (request) => {
    const menu = await portal.menu(request.user.sub, request.user.empresaId!);
    return { success: true, data: menu };
  });

  // Grupo: os números somam todas as empresas; o resto (ponto ligado, responsável) é da empresa ativa.
  app.get("/api/v1/empresa/painel", async (request) => {
    const empresas = ordemDoGrupo(await empresasDoLogin(request), request.user.empresaId!);
    const paineis = await Promise.all(empresas.map((empresa) => dados.painel(request.user.sub, empresa.id)));
    const [ativa, ...outras] = paineis;
    if (!ativa) return { success: true, data: await dados.painel(request.user.sub, request.user.empresaId!) };
    return {
      success: true,
      data: {
        ...ativa,
        empresas: empresas.length,
        colaboradoresAtivos: ativa.colaboradoresAtivos + outras.reduce((t, p) => t + p.colaboradoresAtivos, 0),
        vagasAbertas: ativa.vagasAbertas + outras.reduce((t, p) => t + p.vagasAbertas, 0),
        contratos: ativa.contratos + outras.reduce((t, p) => t + p.contratos, 0),
        batidasMes: ativa.batidasMes + outras.reduce((t, p) => t + p.batidasMes, 0),
      },
    };
  });
  app.get("/api/v1/empresa/colaboradores", async (request) => {
    const query = ler(z.object({
      q: z.string().optional(),
      status: z.enum(["ativo", "inativo", "todos"]).optional(),
    }), request.query);
    return { success: true, data: await deTodas(request, (empresaId) => dados.colaboradores(request.user.sub, empresaId, query.q?.trim() ?? "", query.status ?? "todos"), porNome) };
  });
  app.get("/api/v1/empresa/vagas", async (request) => {
    const busca = ler(z.object({ q: z.string().optional() }), request.query).q?.trim() ?? "";
    return { success: true, data: await deTodas(request, (empresaId) => dados.vagas(request.user.sub, empresaId, busca)) };
  });
  app.get("/api/v1/empresa/contratados", async (request) => {
    const busca = ler(z.object({ q: z.string().optional() }), request.query).q?.trim() ?? "";
    return { success: true, data: await deTodas(request, (empresaId) => dados.contratados(request.user.sub, empresaId, busca), porNome) };
  });
  app.get("/api/v1/empresa/detalhe/:tipo/:id", async (request) => {
    const { tipo, id } = request.params as { tipo: string; id: string };
    return { success: true, data: await naDona(request, (empresaId) => dados.detalhe(request.user.sub, empresaId, tipo, id)) };
  });
  app.post("/api/v1/empresa/vagas", async (request) => {
    const body = corpo(request.body);
    return { success: true, data: await dados.salvarVaga(request.user.sub, await empresaDoCadastro(request, body.empresaId), body, request.user.email) };
  });
  app.post("/api/v1/empresa/vagas/:id/cancelar", async (request) => {
    const { id } = request.params as { id: string };
    return { success: true, data: await naDona(request, (empresaId) => dados.cancelarVaga(request.user.sub, empresaId, id, request.user.email ?? "")) };
  });
  app.get("/api/v1/empresa/empresa", async (request) => ({ success: true, data: await dados.empresa(request.user.sub, request.user.empresaId!) }));
  app.get("/api/v1/empresa/usuarios", async (request) => ({ success: true, data: await dados.usuarios(request.user.sub, request.user.empresaId!) }));
  // O acesso da empresa ao portal é um só: não se cria outro usuário. Quem ajuda no ponto recebe permissões no app do ponto.
  app.post("/api/v1/empresa/usuarios", async () => {
    throw new AppError(403, "ACESSO_UNICO", "O acesso da empresa ao portal é único. Para alguém ajudar no ponto, dê permissões ao colaborador em Ponto › Permissões.");
  });
  // Permissões que a empresa dá aos colaboradores para cuidarem do ponto de outros pelo app do ponto.
  app.get("/api/v1/empresa/ponto/permissoes", async (request) => ({ success: true, data: await deTodas(request, (empresaId) => permissoes.lista(empresaId), porNome) }));
  app.get("/api/v1/empresa/ponto/permissoes/:id", async (request) => ({ success: true, data: await naDona(request, (empresaId) => permissoes.configuracao(empresaId, idDe(request))) }));
  app.put("/api/v1/empresa/ponto/permissoes/:id", async (request) => ({ success: true, data: await naDona(request, (empresaId) => permissoes.salvar(empresaId, idDe(request), request.body)) }));

  app.get("/api/v1/empresa/encaminhamentos", async (request) => ({ success: true, data: await deTodas(request, (empresaId) => dados.encaminhamentos(request.user.sub, empresaId)) }));
  app.get("/api/v1/empresa/documentos", async (request) => ({ success: true, data: await deTodas(request, (empresaId) => dados.documentos(request.user.sub, empresaId)) }));
  app.get("/api/v1/empresa/seguro", async (request) => ({ success: true, data: await deTodas(request, (empresaId) => dados.seguro(request.user.sub, empresaId)) }));
  app.get("/api/v1/empresa/calendario", async (request) => ({ success: true, data: await deTodas(request, (empresaId) => dados.calendario(request.user.sub, empresaId)) }));
  app.get("/api/v1/empresa/holerites", async (request) => ({ success: true, data: await deTodas(request, (empresaId) => dados.holerites(request.user.sub, empresaId)) }));
  // Contestação do valor da fatura: a empresa aponta as linhas do relatório e o motivo; a DNA Work responde no interno.
  app.get("/api/v1/empresa/faturas/:id/contestacoes", async (request) => ({ success: true, data: await naDona(request, (empresaId) => contestacao.daFatura(empresaId, idDe(request))) }));
  app.post("/api/v1/empresa/faturas/:id/contestacoes", async (request) => {
    const body = ler(z.object({
      motivo: z.string().max(4000),
      valorEsperado: z.number().nonnegative().nullable().optional(),
      linhas: z.array(z.object({ indice: z.number().int().min(0).max(1000), comentario: z.string().max(1000).optional(), valorSugerido: z.number().nonnegative().max(1_000_000).nullable().optional() })).max(400).optional(),
    }), request.body);
    return { success: true, data: await naDona(request, (empresaId) => contestacao.criar(empresaId, request.user.sub, idDe(request), body)) };
  });
  // Relatório "Em conferência" aprovado pela empresa: o boleto (e a nota) sai na hora pelo interno.
  app.post("/api/v1/empresa/faturas/:id/aprovar", async (request) => ({ success: true, data: await naDona(request, (empresaId) => dados.aprovarFatura(request.user.sub, empresaId, idDe(request), request.user.email)) }));
  app.get("/api/v1/empresa/contestacoes", async (request) => ({ success: true, data: await deTodas(request, (empresaId) => contestacao.doEmpresa(empresaId)) }));
  // Nota fiscal da fatura: ?baixar=1 baixa; sem ele abre no navegador.
  app.get("/api/v1/empresa/faturas/:id/notas/:nota/pdf", async (request, reply) => {
    const { id, nota } = ler(z.object({ id: z.string().max(60), nota: z.string().max(60) }), request.params);
    const baixar = (request.query as { baixar?: string } | undefined)?.baixar === "1";
    const arquivo = await naDona(request, (empresaId) => dados.pdfDaNota(request.user.sub, empresaId, id, nota));
    return reply
      .header("content-type", "application/pdf")
      .header("content-disposition", `${baixar ? "attachment" : "inline"}; filename="${arquivo.nome}"`)
      .header("cache-control", "private, no-store")
      .send(arquivo.pdf);
  });
  app.get("/api/v1/empresa/faturas", async (request) => {
    const situacao = ler(z.object({ situacao: z.enum(["aberta", "paga", "todas"]).optional() }), request.query).situacao ?? "aberta";
    return {
      success: true,
      data: await deTodas(request, (empresaId) => dados.faturas(request.user.sub, empresaId, situacao),
        (a, b) => String(b.vencimento ?? "").localeCompare(String(a.vencimento ?? ""))),
    };
  });

  /**
   * Rotas do ponto que valem para dois públicos:
   * - /api/v1/empresa/...: a empresa (login do portal), que vê e faz tudo;
   * - /api/v1/ponto/gestao/...: o colaborador com permissões, pelo app do ponto, só no que a empresa liberou e só para os
   *   colaboradores escolhidos. Quem não está liberado para ele não aparece (404, como se não existisse).
   * As funções do portal conferem a empresa pelo login dela; quando quem age é o colaborador, ele fica gravado em id_gestor.
   */
  type Contexto = { usuarioId: string; empresaId: string; acesso: Acesso };
  const daEmpresa = async (request: FastifyRequest): Promise<Contexto> => ({ usuarioId: request.user.sub, empresaId: request.user.empresaId!, acesso: EMPRESA });
  const doGestor = async (request: FastifyRequest): Promise<Contexto> => {
    if (await ponto.precisaTrocarSenha(request.pontoColaborador!.sub)) {
      throw new AppError(403, "TROCAR_SENHA", "Troque a senha provisória antes de usar a gestão do ponto.");
    }
    const gestor = await permissoes.gestor(request.pontoColaborador!.sub);
    if (!gestor || !gestor.acesso.permissoes.size || !gestor.usuarioEmpresa) {
      throw new AppError(403, "SEM_PERMISSAO", "Você não tem permissão para cuidar do ponto de outros colaboradores.");
    }
    return { usuarioId: gestor.usuarioEmpresa, empresaId: gestor.empresaId, acesso: gestor.acesso };
  };
  type Guarda = (request: FastifyRequest, c: Contexto) => Promise<void> | void;
  /**
   * Grupo (só no login da empresa): "lista" junta as empresas do login; uma função junta respostas que não são lista;
   * caminho com ":id" procura o registro em cada empresa do login. O gestor do app do ponto fica só na empresa dele.
   */
  type Grupo = "lista" | ((partes: Array<{ empresa: EmpresaDoGrupo; dado: unknown }>) => unknown);
  const rotaDoPonto = (metodo: "GET" | "POST" | "PUT" | "DELETE", caminho: string, guarda: Guarda, executar: (request: FastifyRequest, c: Contexto) => Promise<unknown>, grupo?: Grupo) => {
    for (const [base, contexto] of [["/api/v1/empresa", daEmpresa], ["/api/v1/ponto/gestao", doGestor]] as const) {
      app.route({
        method: metodo,
        url: base + caminho,
        handler: async (request) => {
          const c = await contexto(request);
          if (c.acesso.limitado) await guarda(request, c);
          if (contexto !== daEmpresa) return { success: true, data: await executar(request, c) };
          const empresas = await empresasDoLogin(request);
          // Cadastro novo: entra na empresa escolhida na tela (empresaId no corpo), se for do login.
          const escolhida = metodo === "POST" && !caminho.includes("/:") ? (request.body as { empresaId?: unknown } | undefined)?.empresaId : undefined;
          if (escolhida) c.empresaId = await empresaDoCadastro(request, escolhida);
          const naEmpresa = (empresaId: string) => executar(request, { ...c, empresaId });
          if (grupo === "lista") return { success: true, data: await juntarEmpresas(empresas, c.empresaId, async (id) => (await naEmpresa(id)) as object[]) };
          if (grupo && empresas.length > 1) {
            const partes = await Promise.all(ordemDoGrupo(empresas, c.empresaId).map(async (empresa) => ({ empresa, dado: await naEmpresa(empresa.id) })));
            return { success: true, data: grupo(partes) };
          }
          if (caminho.includes("/:id")) return { success: true, data: await emQualquerEmpresa(empresas, c.empresaId, naEmpresa) };
          return { success: true, data: await executar(request, c) };
        },
      });
    }
  };
  const qualquer = (c: Contexto, lista: Permissao[]) => {
    if (!lista.some((permissao) => Perm.tem(c.acesso, permissao))) Perm.exigir(c.acesso, lista[0]);
  };
  const noAlcance = (request: FastifyRequest, c: Contexto, lista: Permissao[]) => {
    const alcance = Perm.alcanceDeQualquer(c.acesso, lista);
    if (alcance && !alcance.has(idDe(request))) throw new AppError(404, "COLABORADOR_NAO_ENCONTRADO", "Colaborador não encontrado.");
  };
  const cadastroDe: Guarda = (request, c) => {
    Perm.exigir(c.acesso, "cadastro", idDe(request));
    Perm.naoEhOProprio(c.acesso, idDe(request));
  };
  const gestorDe = (c: Contexto) => (c.acesso.limitado ? c.acesso.eu : null);

  app.get("/api/v1/ponto/gestao/sessao", async (request) => {
    // Com a senha provisória ainda não trocada, a gestão fica escondida (as rotas dela também recusam).
    const provisoria = await ponto.precisaTrocarSenha(request.pontoColaborador!.sub);
    const gestor = provisoria ? null : await permissoes.gestor(request.pontoColaborador!.sub);
    const acesso = gestor?.acesso ?? { limitado: true, eu: "", permissoes: new Map() };
    return { success: true, data: { acesso: Perm.resumo(acesso), abas: Perm.abas(acesso) } };
  });

  // Jornada de trabalho = dias de trabalho + horário de cada dia (escala e carga horária num cadastro só).
  const verAlgo: Guarda = (_r, c) => qualquer(c, ["ver", "cadastro", "empresa"]);
  const soEmpresa: Guarda = (_r, c) => Perm.exigir(c.acesso, "empresa");
  rotaDoPonto("GET", "/jornadas", verAlgo, (_r, c) => dados.jornadas(c.usuarioId, c.empresaId), "lista");
  rotaDoPonto("GET", "/jornadas/:id", verAlgo, (r, c) => dados.jornada(c.usuarioId, c.empresaId, idDe(r)));
  rotaDoPonto("POST", "/jornadas", soEmpresa, (r, c) => dados.salvarJornadaEmpresa(c.usuarioId, c.empresaId, corpo(r.body)));
  // Gestor com "empresa" limitada: não mexe na jornada que ele mesmo usa nem numa que vale para gente fora do alcance dele
  // (mudar a jornada muda o horário de todos que a usam).
  const jornadaDoGestor: Guarda = async (r, c) => {
    Perm.exigir(c.acesso, "empresa");
    const usam = (await db.query<{ id_candidato: string }>(`
      select distinct col.id_candidato
      from dna_work.carga_horaria ch
      join dna_work.colaborador col on col.id_colaborador = ch.id_colaborador
      where ch.escala::text = $1 and col.id_empresa = $2 and coalesce(col.status_colaborador, 1) = 1
    `, [idDe(r), c.empresaId])).rows.map((linha) => linha.id_candidato);
    if (usam.includes(c.acesso.eu)) throw new AppError(403, "PROPRIA_JORNADA", "Você não pode alterar a jornada que você mesmo usa.");
    const alcance = Perm.alcance(c.acesso, "empresa");
    if (alcance && usam.some((id) => !alcance.has(id))) {
      throw new AppError(403, "JORNADA_FORA_DO_ALCANCE", "Esta jornada também é usada por pessoas que você não gerencia. Peça à empresa para alterá-la.");
    }
  };
  rotaDoPonto("PUT", "/jornadas/:id", jornadaDoGestor, (r, c) => dados.salvarJornadaEmpresa(c.usuarioId, c.empresaId, corpo(r.body), idDe(r)));
  rotaDoPonto("DELETE", "/jornadas/:id", jornadaDoGestor, (r, c) => dados.excluirJornada(c.usuarioId, c.empresaId, idDe(r)));
  rotaDoPonto("GET", "/feriados", verAlgo, (r, c) => dados.feriados(c.usuarioId, c.empresaId, (r.query as { ano?: string }).ano), (partes) => {
    const [primeira] = partes as Array<{ empresa: EmpresaDoGrupo; dado: { cadastrados: object[] } }>;
    return { ...primeira.dado, cadastrados: (partes as typeof primeira[]).flatMap(({ empresa, dado }) => dado.cadastrados.map((feriado) => ({ ...feriado, empresa: empresa.nome, empresaId: empresa.id }))) };
  });
  rotaDoPonto("POST", "/feriados", soEmpresa, (r, c) => dados.salvarFeriado(c.usuarioId, c.empresaId, corpo(r.body)));
  rotaDoPonto("DELETE", "/feriados/:id", soEmpresa, (r, c) => dados.excluirFeriado(c.usuarioId, c.empresaId, idDe(r)));

  rotaDoPonto("GET", "/ponto/solicitacoes", (_r, c) => Perm.exigir(c.acesso, "solicitacoes"), async (r, c) => {
    const { situacao } = ler(z.object({ situacao: z.enum(["pendentes", "todas"]).optional() }), r.query);
    const lista = await dados.solicitacoesPonto(c.usuarioId, c.empresaId, situacao ?? "pendentes", Perm.alcance(c.acesso, "solicitacoes"));
    // Os pedidos do próprio colaborador não aparecem para ele aprovar: vão para a empresa.
    return c.acesso.limitado ? lista.filter((pedido) => String(pedido.id_candidato) !== c.acesso.eu) : lista;
  }, (partes) => partes
    .flatMap(({ empresa, dado }) => (dado as Array<{ situacao: string; dataIso: string }>).map((pedido) => ({ ...pedido, empresa: empresa.nome, empresaId: empresa.id })))
    .sort((a, b) => (a.situacao === "Pendente" ? 0 : 1) - (b.situacao === "Pendente" ? 0 : 1) || b.dataIso.localeCompare(a.dataIso)));
  const resposta = z.object({ aprovar: z.boolean(), resposta: z.string().max(255).optional() });
  const idNumero = z.object({ id: z.coerce.number().int().positive() });
  rotaDoPonto("POST", "/ponto/solicitacoes/:id", async (r, c) => {
    const candidato = await permissoes.candidatoDoAjuste(Number(idDe(r)), c.empresaId);
    Perm.exigir(c.acesso, "solicitacoes", candidato);
    Perm.naoEhOProprio(c.acesso, candidato);
  }, (r, c) => {
    const { id } = ler(idNumero, r.params);
    const body = ler(resposta, r.body);
    return dados.responderSolicitacao(c.usuarioId, c.empresaId, id, body.aprovar, body.resposta ?? "", gestorDe(c));
  });
  rotaDoPonto("POST", "/ponto/inclusoes/:id", async (r, c) => {
    const candidato = await permissoes.candidatoDaInclusao(Number(idDe(r)), c.empresaId);
    Perm.exigir(c.acesso, "solicitacoes", candidato);
    Perm.naoEhOProprio(c.acesso, candidato);
  }, (r, c) => {
    const { id } = ler(idNumero, r.params);
    const body = ler(resposta, r.body);
    return dados.responderInclusao(c.usuarioId, c.empresaId, id, body.aprovar, body.resposta ?? "", gestorDe(c));
  });
  rotaDoPonto("GET", "/ponto/relatorio", (_r, c) => Perm.exigir(c.acesso, "ver"), (r, c) => {
    const periodo = ler(z.object({ de: z.string().optional(), ate: z.string().optional() }), r.query);
    return dados.relatorioPonto(c.usuarioId, c.empresaId, periodo.de, periodo.ate, Perm.alcance(c.acesso, "ver"));
  }, (partes) => {
    const [primeira] = partes as Array<{ empresa: EmpresaDoGrupo; dado: { de: string; ate: string; linhas: object[] } }>;
    return {
      ...primeira.dado,
      linhas: (partes as typeof primeira[]).flatMap(({ empresa, dado }) => dado.linhas.map((linha) => ({ ...linha, empresa: empresa.nome, empresaId: empresa.id }))).sort(porNome),
    };
  });
  // Configuração do ponto de uma pessoa (:id = id_candidato, o mesmo da tela do relatório).
  rotaDoPonto("GET", "/ponto/colaborador/:id/configuracao", (r, c) => { qualquer(c, ["ver", "cadastro", "empresa"]); noAlcance(r, c, ["ver", "cadastro", "empresa"]); },
    (r, c) => dados.configuracaoPonto(c.usuarioId, c.empresaId, idDe(r)));
  rotaDoPonto("POST", "/ponto/colaborador/:id/jornada", cadastroDe, (r, c) => dados.salvarJornada(c.usuarioId, c.empresaId, idDe(r), corpo(r.body)));
  rotaDoPonto("POST", "/ponto/colaborador/:id/senha", cadastroDe, (r, c) => {
    const body = ler(z.object({ senha: z.string().max(200) }), r.body);
    return dados.redefinirSenhaColaborador(c.usuarioId, c.empresaId, idDe(r), body.senha);
  });
  // "Apagar" na tela = desligar: os registros de ponto ficam guardados (obrigação legal da empresa).
  rotaDoPonto("POST", "/ponto/colaborador/:id/desligar", cadastroDe, (r, c) => {
    const body = ler(z.object({ ultimoDia: z.string().optional() }), r.body ?? {});
    return dados.desligarColaborador(c.usuarioId, c.empresaId, idDe(r), body.ultimoDia);
  });
  const feriasDe: Guarda = (r, c) => Perm.exigir(c.acesso, "empresa", idDe(r));
  rotaDoPonto("POST", "/ponto/colaborador/:id/ferias", feriasDe, (r, c) => dados.salvarFerias(c.usuarioId, c.empresaId, idDe(r), corpo(r.body)));
  rotaDoPonto("DELETE", "/ponto/colaborador/:id/ferias/:ferias", feriasDe, (r, c) => dados.excluirFerias(c.usuarioId, c.empresaId, idDe(r), String((r.params as { ferias: string }).ferias)));
  rotaDoPonto("GET", "/ponto/colaboradores", (_r, c) => qualquer(c, ["ver", "cadastro", "empresa"]), (r, c) => {
    const query = ler(z.object({ q: z.string().optional(), status: z.enum(["ativo", "inativo", "todos"]).optional() }), r.query);
    return dados.colaboradoresPonto(c.usuarioId, c.empresaId, query.q?.trim() ?? "", query.status ?? "todos", Perm.alcanceDeQualquer(c.acesso, ["ver", "cadastro", "empresa"]));
  }, (partes) => partes
    .flatMap(({ empresa, dado }) => (dado as object[]).map((linha) => ({ ...linha, empresa: empresa.nome, empresaId: empresa.id })))
    .sort(porNome));
  rotaDoPonto("GET", "/ponto/colaborador/:id", (r, c) => { qualquer(c, ["ver", "cadastro", "empresa"]); noAlcance(r, c, ["ver", "cadastro", "empresa"]); }, async (r, c) => {
    const periodo = ler(z.object({ de: z.string().optional(), ate: z.string().optional() }), r.query);
    const id = idDe(r);
    const relatorio = await dados.relatorioPontoColaborador(c.usuarioId, c.empresaId, id, periodo.de, periodo.ate);
    // Só com "cadastro" (sem "ver"): abre a ficha para cadastrar e configurar, mas sem as batidas e o saldo.
    const alcanceVer = Perm.alcance(c.acesso, "ver");
    const podeVer = Perm.tem(c.acesso, "ver") && (!alcanceVer || alcanceVer.has(id));
    if (!podeVer) return { ...relatorio, dias: [], periodo: null, periodoAnterior: null, total: null, semPermissaoVer: true };
    return relatorio;
  });
  // Local de trabalho (referência da localização da batida): empresa toda só pelo login da empresa; a pessoa, por quem
  // cadastra o ponto dela. Cada troca vale a partir de uma data.
  const enderecoLocal = z.object({
    cep: z.string().trim().max(9),
    logradouro: z.string().trim().max(255),
    numero: z.string().trim().max(20),
    bairro: z.string().trim().max(120).optional(),
    cidade: z.string().trim().max(120),
    uf: z.string().trim().max(2),
  });
  // Grava o ponto que a tela já conferiu no mapa (POST /ponto/local/conferir): salvar não consulta o Google de novo.
  const trocaLocal = z.object({
    local: z.object({ lat: z.number().finite().min(-90).max(90), lng: z.number().finite().min(-180).max(180), endereco: z.string().trim().min(1).max(500) }).nullable(),
    desde: z.string().optional(),
  });
  const localDaPessoa: Guarda = (r, c) => { cadastroDe(r, c); noAlcance(r, c, ["cadastro"]); };
  rotaDoPonto("GET", "/ponto/local", soEmpresa, (_r, c) => locais.atual(c.empresaId, null));
  rotaDoPonto("PUT", "/ponto/local", (_r, c) => exigirLoginDaEmpresa(c.acesso), (r, c) => locais.definir(c.empresaId, null, ler(trocaLocal, r.body), c.usuarioId));
  rotaDoPonto("POST", "/ponto/local/conferir", (_r, c) => qualquer(c, ["cadastro", "empresa"]), (r) => locais.conferir(ler(enderecoLocal, r.body)));
  rotaDoPonto("GET", "/ponto/colaborador/:id/local", localDaPessoa, async (r, c) => locais.atual(c.empresaId, await locais.idColaboradorDe(c.empresaId, idDe(r))));
  rotaDoPonto("PUT", "/ponto/colaborador/:id/local", localDaPessoa, async (r, c) => {
    const idColaborador = await locais.idColaboradorDe(c.empresaId, idDe(r));
    return locais.definir(c.empresaId, idColaborador, ler(trocaLocal, r.body), c.usuarioId);
  });
  rotaDoPonto("POST", "/colaboradores", (_r, c) => Perm.exigir(c.acesso, "cadastro"), async (r, c) => {
    const salvo = await dados.salvarColaborador(c.usuarioId, c.empresaId, corpo(r.body));
    // Colaborador com permissão passa a enxergar quem ele acabou de cadastrar.
    const idCandidato = c.acesso.limitado ? await permissoes.candidatoDoColaborador(String(salvo.id)) : null;
    if (idCandidato) await permissoes.incluirNoAlcance(c.empresaId, c.acesso, idCandidato);
    return salvo;
  });

  app.post("/api/v1/ponto/login", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    const body = ler(z.object({ cpf: z.string().trim().min(11), password: z.string().min(1).max(200) }), request.body);
    const pessoa = await ponto.login(body.cpf, body.password);
    const token = await tokenPonto(pessoa);
    await registrarAcesso(db, request, { sistema: "ponto", evento: "login", usuario: pessoa.id_colaborador, empresa: pessoa.id_empresa });
    reply.setCookie(COOKIE_PONTO, token, cookieOptions(config));
    return { success: true, data: { nome: pessoa.nome, empresa: pessoa.empresa, somenteComprovantes: Boolean(pessoa.somenteComprovantes) } };
  });
  app.post("/api/v1/ponto/logout", async (request, reply) => {
    await encerrarSessao(request.pontoColaborador?.jti, request.pontoColaborador?.exp);
    const quem = request.pontoColaborador;
    if (quem) await registrarAcesso(db, request, { sistema: "ponto", evento: "logout", usuario: quem.sub, empresa: quem.empresaId });
    reply.clearCookie(COOKIE_PONTO, { path: "/" });
    return { success: true, data: { ok: true } };
  });
  // Espelho de ponto do próprio colaborador (art. 84: acesso pelo sistema, ao menos mensal).
  app.get("/api/v1/ponto/espelho", async (request, reply) => {
    const filtro = ler(z.object({ de: z.string(), ate: z.string() }), request.query);
    const quem = await repP.vinculoDoColaborador(request.pontoColaborador!.sub);
    const arquivo = await repP.espelhoPdf(quem.idEmpresa, quem.idCandidato, filtro.de, filtro.ate, dados);
    return reply
      .header("content-type", "application/pdf")
      .header("content-disposition", `attachment; filename="${arquivo.nome}"`)
      .send(arquivo.pdf);
  });
  // Comprovantes das marcações recentes (Portaria 671, art. 80: pelo menos as últimas 48 horas), só os da própria pessoa.
  app.get("/api/v1/ponto/comprovantes", async (request) => ({
    success: true,
    data: await repP.comprovantes(request.pontoColaborador!.sub),
  }));
  app.get("/api/v1/ponto/comprovante/:nsr", async (request, reply) => {
    const bruto = String((request.params as { nsr?: string }).nsr ?? "");
    const nsr = Number(bruto);
    // Só dígitos e dentro do NSR do AFD (9 posições): número enorme estourava o inteiro do banco (erro 500).
    if (!/^\d{1,9}$/.test(bruto) || nsr < 1) throw new AppError(422, "VALIDACAO", "Marcação inválida.");
    const arquivo = await repP.comprovantePdf(request.pontoColaborador!.sub, nsr);
    return reply
      .header("content-type", "application/pdf")
      .header("content-disposition", `attachment; filename="${arquivo.nome}"`)
      .send(arquivo.pdf);
  });
  app.get("/api/v1/ponto/painel", async (request) => ({
    success: true,
    data: await ponto.painel(request.pontoColaborador!.sub),
  }));
  app.post("/api/v1/ponto/bater", async (request) => {
    const body = ler(z.object({
      confirmar: z.boolean().optional(),
      // Localização nunca recusa a batida (Portaria 671, art. 74): valor estranho vira "sem localização" (localDaBatida).
      latitude: z.unknown().optional(),
      longitude: z.unknown().optional(),
      precisao: z.unknown().optional(),
    }), request.body);
    const dispositivo = String(request.headers["user-agent"] ?? "").slice(0, 100);
    const local = localDaBatida(body);
    return {
      success: true,
      data: await ponto.bater(request.pontoColaborador!.sub, body.confirmar === true, local.latitude, local.longitude, dispositivo, local.precisao),
    };
  });
  app.post("/api/v1/ponto/senha", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    const body = ler(z.object({ senhaAtual: z.string().min(1).max(200), senhaNova: z.string().min(1).max(200) }), request.body);
    const resultado = await ponto.trocarSenha(request.pontoColaborador!.sub, body.senhaAtual, body.senhaNova);
    // A troca derruba as outras sessões abertas (outro celular); esta continua com um token novo.
    const atual = request.pontoColaborador!;
    reply.setCookie(COOKIE_PONTO, await tokenPonto({ id_colaborador: atual.sub, nome: atual.nome, id_empresa: atual.empresaId }), cookieOptions(config));
    return { success: true, data: resultado };
  });
  app.get("/api/v1/ponto/solicitacoes", async (request) => ({
    success: true,
    data: await ponto.solicitacoes(request.pontoColaborador!.sub),
  }));
  app.post("/api/v1/ponto/solicitacoes", async (request) => {
    const body = ler(z.object({
      idPonto: z.number().int().positive(),
      tipo: z.enum(["entrada", "saida"]),
      hora: z.string().trim().max(5),
      motivo: z.string().max(255),
    }), request.body);
    return { success: true, data: await ponto.solicitar(request.pontoColaborador!.sub, body) };
  });
  app.post("/api/v1/ponto/inclusoes", async (request) => {
    const body = ler(z.object({
      data: z.string().trim().max(10),
      entrada: z.string().trim().max(5),
      saida: z.string().trim().max(5),
      motivo: z.string().max(255),
    }), request.body);
    return { success: true, data: await ponto.incluir(request.pontoColaborador!.sub, body) };
  });

  await servirFrontend(app);
  return app;
}

function payloadDe(sessao: SessaoEmpresa): EmpresaToken {
  return { sub: sessao.id, email: sessao.email, role: "empresa", nome: sessao.nome, empresaId: sessao.empresaId };
}

async function autenticarPonto(app: FastifyInstance, request: FastifyRequest) {
  const token = request.cookies[COOKIE_PONTO];
  if (!token) throw new AppError(401, "NAO_AUTENTICADO", "Autenticação necessária.");
  try {
    const dados = app.jwt.verify<PontoToken>(token);
    if (dados.role !== "ponto" || !dados.sub) throw new Error("papel");
    request.pontoColaborador = dados;
  } catch {
    throw new AppError(401, "NAO_AUTENTICADO", "Autenticação necessária.");
  }
}

function ler<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new AppError(422, "VALIDACAO", "Dados inválidos.");
  return parsed.data;
}

function corpo(body: unknown): Record<string, string> {
  const parsed = z.record(z.string(), z.union([z.string(), z.number()])).safeParse(body);
  if (!parsed.success) throw new AppError(422, "VALIDACAO", "Dados inválidos.");
  return Object.fromEntries(Object.entries(parsed.data).map(([chave, valor]) => [chave, String(valor)]));
}

function cookieOptions(config: EmpresaConfig) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: config.COOKIE_SECURE,
    maxAge: 60 * 60 * 8,
  };
}

async function servirFrontend(app: FastifyInstance): Promise<void> {
  const dist = process.env.FRONTEND_DIST;
  if (!dist || !fs.existsSync(dist)) return;
  await app.register(fastifyStatic, { root: path.resolve(dist) });
  app.setNotFoundHandler((request, reply) => {
    const url = request.url.split("?")[0];
    if (request.method === "GET" && !url.startsWith("/api")) return reply.sendFile("index.html");
    return reply.code(404).send({ success: false, error: { code: "NAO_ENCONTRADO", message: "Rota não encontrada." } });
  });
}
