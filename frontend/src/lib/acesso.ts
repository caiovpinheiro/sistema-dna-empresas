import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

export type PermissaoPonto = "ver" | "solicitacoes" | "cadastro" | "empresa";
export type AcessoSessao = { limitado: boolean; permissoes: PermissaoPonto[] };

/**
 * O que o usuário do portal pode fazer no ponto (vem da sessão). Serve só para esconder botões: quem decide de verdade é
 * o servidor, que recusa o que a pessoa não pode.
 */
export function useAcesso() {
  const sessao = useQuery({
    queryKey: ["sessao-empresa"],
    queryFn: () => api<{ acesso?: AcessoSessao }>("/api/v1/empresa/sessao"),
  });
  const acesso = sessao.data?.data.acesso;
  return {
    limitado: Boolean(acesso?.limitado),
    pode: (permissao: PermissaoPonto) => !acesso?.limitado || acesso.permissoes.includes(permissao),
  };
}

export type EmpresaDoLogin = { id: string; nome: string };

/**
 * Empresas do login (grupo de empresas). `grupo` é true quando há mais de uma: aí as listas mostram todas juntas e os
 * cadastros perguntam em qual empresa entra. O colaborador com permissões (app do ponto) fica só na empresa dele.
 */
export function useEmpresasDoLogin() {
  const sessao = useQuery({
    queryKey: ["sessao-empresa"],
    queryFn: () => api<{ acesso?: AcessoSessao; empresaId?: string; empresas?: EmpresaDoLogin[] }>("/api/v1/empresa/sessao"),
  });
  const dados = sessao.data?.data;
  const empresas = dados?.acesso?.limitado ? [] : dados?.empresas ?? [];
  return { empresas, ativa: dados?.empresaId ?? "", grupo: empresas.length > 1 };
}
