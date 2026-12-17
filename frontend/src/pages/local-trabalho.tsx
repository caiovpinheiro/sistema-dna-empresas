import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MapPin } from "lucide-react";
import { useRef, useState } from "react";
import { ApiError, api } from "../lib/api";
import { dataBr } from "../lib/formato";
import { Janela } from "../components/janela";
import { linkMapa } from "../components/local-marcacao";
import { Alerta, Button, Card, Field, Input } from "../components/ui";

type Origem = "colaborador" | "empresa" | "cadastro";
type LocalAtual = {
  referencia: { lat: number; lng: number; origem: Origem } | null;
  endereco: string | null;
  desde: string | null;
  historico: Array<{ desde: string; endereco: string | null; lat: number | null; lng: number | null; criadoPor: string | null }>;
};
type Endereco = { cep: string; logradouro: string; numero: string; bairro: string; cidade: string; uf: string };
type Conferido = { lat: number; lng: number; endereco: string };

const VAZIO: Endereco = { cep: "", logradouro: "", numero: "", bairro: "", cidade: "", uf: "" };
const hojeIso = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const ORIGEM: Record<Origem, string> = {
  colaborador: "Local próprio desta pessoa",
  empresa: "Local definido para todos os colaboradores",
  cadastro: "Endereço do cadastro da empresa",
};
const mensagem = (erro: unknown, padrao: string) => (erro instanceof ApiError ? erro.message : padrao);

/** Caminho da API: empresa toda ou uma pessoa (pelo id_candidato da ficha). */
const caminho = (idCandidato?: string) => (idCandidato ? `/api/v1/empresa/ponto/colaborador/${encodeURIComponent(idCandidato)}/local` : "/api/v1/empresa/ponto/local");

/**
 * Local de trabalho que serve de referência para a localização das batidas: o atual, de onde ele vem, a troca (vale a
 * partir de uma data) e o histórico. Sem idCandidato é o da empresa toda.
 */
export function LocalTrabalho({ idCandidato }: { idCandidato?: string }) {
  const local = useQuery({ queryKey: ["local-trabalho", idCandidato ?? ""], queryFn: () => api<LocalAtual>(caminho(idCandidato)) });
  const [trocando, setTrocando] = useState(false);
  const dados = local.data?.data;
  if (local.isError) return <Alerta>{mensagem(local.error, "Não foi possível carregar o local de trabalho.")}</Alerta>;
  if (!dados) return <p className="text-sm text-muted">Carregando…</p>;
  const ref = dados.referencia;
  return (
    <div className="grid gap-3">
      {ref ? (
        <div className="rounded-[12px] bg-app px-3 py-2 text-sm">
          <p className="font-semibold text-ink">{dados.endereco || "Endereço sem descrição"}</p>
          <p className="text-xs text-muted">
            {ORIGEM[ref.origem]}{dados.desde ? `, desde ${dataBr(dados.desde)}` : ""} ·{" "}
            <a className="font-semibold text-link underline" href={linkMapa(ref.lat, ref.lng)} target="_blank" rel="noreferrer">ver no mapa</a>
          </p>
        </div>
      ) : (
        <Alerta tom="aviso">Sem local de trabalho: a empresa não tem a localização no cadastro. Defina um local para as batidas serem comparadas.</Alerta>
      )}
      {trocando ? (
        <TrocarLocal idCandidato={idCandidato} podeVoltar={ref?.origem === "colaborador" || (!idCandidato && ref?.origem === "empresa")} aoFechar={() => setTrocando(false)} />
      ) : (
        <div><Button type="button" variant="secondary" onClick={() => setTrocando(true)}><MapPin size={16} /> Trocar local</Button></div>
      )}
      {dados.historico.length ? (
        <div className="grid gap-1">
          <p className="text-xs font-semibold text-muted">Trocas anteriores</p>
          <ul className="grid gap-1 text-xs text-muted">
            {dados.historico.map((linha, i) => (
              <li key={`${linha.desde}-${i}`}>
                A partir de {dataBr(linha.desde)}: {linha.lat === null ? (idCandidato ? "voltou ao local da empresa" : "voltou ao endereço do cadastro") : linha.endereco || "endereço sem descrição"}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function TrocarLocal({ idCandidato, podeVoltar, aoFechar }: { idCandidato?: string; podeVoltar: boolean; aoFechar: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<Endereco>(VAZIO);
  const [desde, setDesde] = useState(hojeIso());
  const [conferido, setConferido] = useState<Conferido | null>(null);
  const cepAtual = useRef("");
  const definir = (campo: keyof Endereco, valor: string) => { setConferido(null); setForm((atual) => ({ ...atual, [campo]: valor })); };

  async function buscarCep(valor: string) {
    const cep = valor.replace(/\D/g, "");
    if (cep.length !== 8 || cep === cepAtual.current) return;
    cepAtual.current = cep;
    try {
      const resposta = await api<{ logradouro: string; bairro: string; cidade: string; uf: string }>(`/api/v1/publico/cadastro/cep/${cep}`);
      if (cepAtual.current !== cep) return;
      const achado = resposta.data;
      setForm((atual) => ({
        ...atual,
        logradouro: atual.logradouro || achado.logradouro || "",
        bairro: atual.bairro || achado.bairro || "",
        cidade: atual.cidade || achado.cidade || "",
        uf: atual.uf || achado.uf || "",
      }));
    } catch {
      // Sem resposta do CEP: a pessoa preenche o resto à mão.
    }
  }

  const conferir = useMutation({
    mutationFn: () => api<Conferido>("/api/v1/empresa/ponto/local/conferir", { method: "POST", body: JSON.stringify(form) }),
    onSuccess: (resposta) => setConferido(resposta.data),
  });
  const salvar = useMutation({
    // Grava o ponto já conferido no mapa: o servidor não consulta o Google de novo.
    mutationFn: (local: Conferido | null) => api<LocalAtual>(caminho(idCandidato), { method: "PUT", body: JSON.stringify({ local, desde }) }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["local-trabalho"] });
      await queryClient.invalidateQueries({ queryKey: ["ponto-colaborador"] });
      aoFechar();
    },
  });
  const erro = conferir.error ?? salvar.error;
  return (
    <form className="grid gap-3 rounded-[12px] border border-line p-3" onSubmit={(event) => { event.preventDefault(); if (conferido) salvar.mutate(conferido); else conferir.mutate(); }}>
      <div className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)_7rem]">
        <Field label="CEP"><Input inputMode="numeric" value={form.cep} onChange={(event) => { definir("cep", event.target.value); void buscarCep(event.target.value); }} /></Field>
        <Field label="Rua"><Input value={form.logradouro} onChange={(event) => definir("logradouro", event.target.value)} /></Field>
        <Field label="Número"><Input value={form.numero} onChange={(event) => definir("numero", event.target.value)} /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_5rem]">
        <Field label="Bairro"><Input value={form.bairro} onChange={(event) => definir("bairro", event.target.value)} /></Field>
        <Field label="Cidade"><Input value={form.cidade} onChange={(event) => definir("cidade", event.target.value)} /></Field>
        <Field label="UF"><Input maxLength={2} value={form.uf} onChange={(event) => definir("uf", event.target.value.toUpperCase())} /></Field>
      </div>
      <Field label="Vale a partir de" dica="As batidas de antes dessa data continuam comparadas com o local anterior." className="sm:w-56">
        <Input type="date" value={desde} onChange={(event) => setDesde(event.target.value)} />
      </Field>
      {conferido ? (
        <Alerta tom="ok">
          Encontrado: {conferido.endereco}.{" "}
          <a className="font-bold underline" href={linkMapa(conferido.lat, conferido.lng)} target="_blank" rel="noreferrer">Ver no mapa</a> e confira antes de salvar.
        </Alerta>
      ) : null}
      {erro ? <Alerta>{mensagem(erro, "Não foi possível salvar o local.")}</Alerta> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={conferir.isPending || salvar.isPending}>
          {conferir.isPending ? "Procurando…" : salvar.isPending ? "Salvando…" : conferido ? "Salvar local" : "Conferir endereço"}
        </Button>
        {podeVoltar ? (
          <Button type="button" variant="secondary" disabled={salvar.isPending} onClick={() => salvar.mutate(null)}>
            {idCandidato ? "Voltar ao local da empresa" : "Voltar ao endereço do cadastro"}
          </Button>
        ) : null}
        <Button type="button" variant="ghost" onClick={aoFechar}>Cancelar</Button>
      </div>
    </form>
  );
}

/** Cartão da ficha do colaborador (ao lado da jornada e das férias). */
export function LocalTrabalhoCartao({ idCandidato }: { idCandidato: string }) {
  return (
    <Card className="grid content-start gap-4 md:p-5">
      <div className="flex items-start gap-3">
        <span className="rounded-[12px] bg-orange-50 p-2 text-link"><MapPin size={18} /></span>
        <div>
          <h2 className="text-sm font-bold text-ink">Local de trabalho</h2>
          <p className="text-xs text-muted">Onde a pessoa trabalha. As batidas feitas longe daqui aparecem como “fora do local” (só aviso).</p>
        </div>
      </div>
      <LocalTrabalho idCandidato={idCandidato} />
    </Card>
  );
}

/** Botão da lista de colaboradores do ponto: local de trabalho de todos (só o login da empresa). */
export function LocalTrabalhoEmpresa() {
  const [aberta, setAberta] = useState(false);
  return (
    <>
      <Button type="button" variant="secondary" onClick={() => setAberta(true)}><MapPin size={16} /> Local de trabalho</Button>
      <Janela titulo="Local de trabalho" descricao="Referência para a localização das batidas de todos os colaboradores. Quem tem um local próprio continua com o dele." aberta={aberta} onFechar={() => setAberta(false)}>
        <LocalTrabalho />
      </Janela>
    </>
  );
}
