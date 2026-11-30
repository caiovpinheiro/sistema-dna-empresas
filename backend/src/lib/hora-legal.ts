import dgram from "node:dgram";

/**
 * Hora Legal Brasileira (Portaria MTP 671/2021, Anexo IX, item 2): o REP-P usa relógio sincronizado com a hora do
 * Observatório Nacional, com no máximo 30 segundos de diferença. Os servidores stratum 1 do NTP.br seguem a Hora Legal
 * (parceria NIC.br e Observatório Nacional).
 *
 * O relógio do servidor não é mexido: o sistema mede a diferença e, quando ela passa de 30 s em relação à correção que
 * já está em uso, passa a usar a hora corrigida (agoraOficial) e avisa quem precisa gravar o ajuste (AFD tipo 4).
 */
export const SERVIDORES_NTP = ["a.st1.ntp.br", "b.st1.ntp.br", "c.st1.ntp.br", "d.st1.ntp.br", "gps.ntp.br"];
export const LIMITE_MS = 30_000;
const NTP_EPOCA = 2_208_988_800; // segundos de 1900 a 1970

let correcaoMs = 0;
let ultimaMedicao: { quando: Date; diferencaMs: number; servidor: string } | null = null;

/** Hora oficial: o relógio do servidor com a correção em uso. */
export function agoraOficial(): Date {
  return new Date(Date.now() + correcaoMs);
}

export function estadoDaHora() {
  return { correcaoMs, ultimaMedicao };
}

/** Uma consulta SNTP (RFC 4330). Devolve quanto o relógio local está atrás (positivo) ou adiantado (negativo), em ms. */
export function consultarNtp(servidor: string, tempoLimiteMs = 3000): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket("udp4");
    const pedido = Buffer.alloc(48);
    pedido[0] = 0x23; // LI 0, versão 4, modo 3 (cliente)
    const timer = setTimeout(() => { socket.close(); reject(new Error(`sem resposta de ${servidor}`)); }, tempoLimiteMs);
    let envio = 0;
    socket.once("message", (resposta) => {
      const chegada = Date.now();
      clearTimeout(timer);
      socket.close();
      if (resposta.length < 48) return reject(new Error("resposta NTP curta"));
      const ms = (offset: number) => (resposta.readUInt32BE(offset) - NTP_EPOCA) * 1000 + (resposta.readUInt32BE(offset + 4) * 1000) / 2 ** 32;
      const recebido = ms(32); // T2: o servidor recebeu
      const enviado = ms(40); // T3: o servidor respondeu
      if (!recebido || !enviado || (resposta[1] ?? 0) === 0) return reject(new Error("servidor NTP sem sincronismo"));
      // Diferença = ((T2 - T1) + (T3 - T4)) / 2
      resolve(((recebido - envio) + (enviado - chegada)) / 2);
    });
    socket.once("error", (erro) => { clearTimeout(timer); socket.close(); reject(erro); });
    envio = Date.now();
    socket.send(pedido, 123, servidor);
  });
}

/** Mede em até 3 servidores e usa a mediana (um servidor ruim não decide sozinho). */
export async function medirDiferenca(): Promise<{ diferencaMs: number; servidor: string } | null> {
  const resultados: Array<{ diferencaMs: number; servidor: string }> = [];
  for (const servidor of SERVIDORES_NTP) {
    try {
      resultados.push({ diferencaMs: await consultarNtp(servidor), servidor });
    } catch {
      // tenta o próximo
    }
    if (resultados.length >= 3) break;
  }
  if (!resultados.length) return null;
  resultados.sort((a, b) => a.diferencaMs - b.diferencaMs);
  return resultados[Math.floor(resultados.length / 2)];
}

/**
 * Confere o relógio. Se a hora em uso estiver a mais de 30 s da oficial, troca a correção e chama aoAjustar com a hora
 * antes e depois do ajuste (para o AFD tipo 4). Sem resposta de nenhum servidor, mantém a correção e avisa.
 */
export async function sincronizar(aoAjustar: (antes: Date, depois: Date) => Promise<void>, avisar: (mensagem: string) => void) {
  const medida = await medirDiferenca();
  if (!medida) {
    avisar("Hora Legal: nenhum servidor NTP respondeu; a hora segue com a última correção.");
    return;
  }
  ultimaMedicao = { quando: new Date(), ...medida };
  const erro = medida.diferencaMs - correcaoMs;
  if (Math.abs(erro) <= LIMITE_MS) return;
  const agora = Date.now();
  const antes = new Date(agora + correcaoMs);
  correcaoMs = Math.round(medida.diferencaMs);
  const depois = new Date(agora + correcaoMs);
  avisar(`Hora Legal: relógio a ${Math.round(erro / 1000)} s da hora oficial (${medida.servidor}); hora corrigida.`);
  await aoAjustar(antes, depois);
}

/** Só para testes. */
export function definirCorrecao(ms: number) {
  correcaoMs = ms;
}
