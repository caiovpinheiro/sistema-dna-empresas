import { createHash, createPrivateKey, sign as assinarRsa, type KeyObject } from "node:crypto";
import fs from "node:fs";
import forge from "node-forge";
import { CADEIA_ICP_BRASIL } from "./cadeia-icp-brasil.js";

/**
 * Assinatura qualificada do REP-P (Portaria MTP 671/2021, arts. 86 a 88): CMS/CAdES-BES destacado (.p7s) com o
 * e-CNPJ ICP-Brasil da desenvolvedora. A mesma assinatura vai dentro do PDF do comprovante (PAdES, SubFilter
 * ETSI.CAdES.detached).
 *
 * O forge só lê o .pfx e monta o ASN.1: ele não sabe gravar o atributo signingCertificateV2, que o CAdES exige, então
 * o SignedData é montado aqui e a chave assina pelo node:crypto.
 */
export type Certificado = {
  /** Certificado do titular e a cadeia que veio no .pfx (DER). */
  cadeia: Buffer[];
  titular: forge.pki.Certificate;
  chave: KeyObject;
  validoAte: Date;
  nome: string;
};

const { asn1, pki } = forge;
const OID = {
  data: "1.2.840.113549.1.7.1",
  signedData: "1.2.840.113549.1.7.2",
  sha256: "2.16.840.1.101.3.4.2.1",
  rsa: "1.2.840.113549.1.1.1",
  contentType: "1.2.840.113549.1.9.3",
  messageDigest: "1.2.840.113549.1.9.4",
  signingTime: "1.2.840.113549.1.9.5",
  signingCertificateV2: "1.2.840.113549.1.9.16.2.47",
};

let carregado: Certificado | null | undefined;

/** Lê o e-CNPJ das variáveis (base64 ou caminho + senha). Sem configuração, devolve null: assinar falha com aviso. */
export function carregarCertificado(opcoes: { base64: string; arquivo: string; senha: string }): Certificado | null {
  if (carregado !== undefined) return carregado;
  const bruto = opcoes.base64 ? Buffer.from(opcoes.base64, "base64") : opcoes.arquivo ? fs.readFileSync(opcoes.arquivo) : null;
  if (!bruto) return (carregado = null);
  const p12 = forge.pkcs12.pkcs12FromAsn1(asn1.fromDer(forge.util.createBuffer(bruto.toString("binary"))), false, opcoes.senha);
  const chaves = [
    ...(p12.getBags({ bagType: pki.oids.pkcs8ShroudedKeyBag })[pki.oids.pkcs8ShroudedKeyBag] ?? []),
    ...(p12.getBags({ bagType: pki.oids.keyBag })[pki.oids.keyBag] ?? []),
  ];
  const certificados = (p12.getBags({ bagType: pki.oids.certBag })[pki.oids.certBag] ?? [])
    .map((bag) => bag.cert)
    .filter((cert): cert is forge.pki.Certificate => Boolean(cert));
  const chaveForge = chaves[0]?.key as forge.pki.rsa.PrivateKey | undefined;
  if (!chaveForge || !certificados.length) throw new Error("O .pfx não tem chave privada e certificado.");
  // O titular é o certificado cuja chave pública bate com a chave privada (o resto é a cadeia da AC).
  const titular = certificados.find((cert) => (cert.publicKey as forge.pki.rsa.PublicKey).n.equals(chaveForge.n));
  // Chave de um certificado e certificado de outro: assinaria arquivos que nenhum validador aceita.
  if (!titular) throw new Error("A chave privada do .pfx não corresponde a nenhum certificado dele.");
  const der = (cert: forge.pki.Certificate) => Buffer.from(asn1.toDer(pki.certificateToAsn1(cert)).getBytes(), "binary");
  // Completa a cadeia até a raiz com as ACs conhecidas (o .pfx costuma vir só com o titular).
  const conhecidas = CADEIA_ICP_BRASIL.map((pem) => pki.certificateFromPem(pem));
  const cadeia = [titular, ...certificados.filter((cert) => cert !== titular)];
  for (let atual = cadeia.at(-1)!; !atual.isIssuer(atual);) {
    const emissor = [...cadeia, ...conhecidas].find((cert) => cert !== atual && cert.subject.hash === atual.issuer.hash);
    if (!emissor || cadeia.includes(emissor)) break;
    cadeia.push(emissor);
    atual = emissor;
  }
  const chave = createPrivateKey(pki.privateKeyToPem(chaveForge));
  const nome = String(titular.subject.getField("CN")?.value ?? "");
  carregado = {
    cadeia: cadeia.map(der),
    titular,
    chave,
    validoAte: titular.validity.notAfter,
    nome,
  };
  return carregado;
}

/** Só para os testes: esquece o certificado lido. */
export function esquecerCertificado() {
  carregado = undefined;
}

const seq = (itens: forge.asn1.Asn1[]) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, itens);
const set = (itens: forge.asn1.Asn1[]) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SET, true, itens);
const oid = (valor: string) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OID, false, asn1.oidToDer(valor).getBytes());
const inteiro = (bytes: string) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.INTEGER, false, bytes);
const octetos = (buffer: Buffer) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, buffer.toString("binary"));
const nulo = () => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.NULL, false, "");
const derDe = (valor: forge.asn1.Asn1) => Buffer.from(asn1.toDer(valor).getBytes(), "binary");
const deDer = (buffer: Buffer) => asn1.fromDer(forge.util.createBuffer(buffer.toString("binary")));

function atributo(tipo: string, valor: forge.asn1.Asn1) {
  return seq([oid(tipo), set([valor])]);
}

/** Emissor e número de série do certificado, como estão no DER (sem recodificar o nome). */
function emissorESerie(certDer: Buffer) {
  const tbs = (deDer(certDer).value as forge.asn1.Asn1[])[0].value as forge.asn1.Asn1[];
  // tbsCertificate: [0] versão (opcional), serial, algoritmo, emissor, ...
  const inicio = (tbs[0].tagClass === asn1.Class.CONTEXT_SPECIFIC) ? 1 : 0;
  return { serial: tbs[inicio], emissor: tbs[inicio + 2] };
}

/**
 * CMS SignedData destacado (o conteúdo não vai dentro), CAdES-BES. Devolve o DER do .p7s.
 * Com pades, não leva o atributo signingTime: no PAdES a hora fica no dicionário da assinatura do PDF (/M), e a
 * norma ETSI EN 319 142-1 proíbe o atributo dentro do CMS.
 */
export function assinarDestacado(conteudo: Buffer, certificado: Certificado, quando = new Date(), opcoes: { pades?: boolean } = {}): Buffer {
  const titularDer = certificado.cadeia[0];
  const { serial, emissor } = emissorESerie(titularDer);
  const digest = createHash("sha256").update(conteudo).digest();
  const sha256 = () => seq([oid(OID.sha256), nulo()]);
  // ESSCertIDv2 com SHA-256 (o algoritmo padrão fica implícito) e IssuerSerial (emissor como directoryName [4]).
  const issuerSerial = seq([
    seq([asn1.create(asn1.Class.CONTEXT_SPECIFIC, 4, true, [emissor])]),
    inteiro(serial.value as string),
  ]);
  const signingCertificateV2 = seq([seq([seq([octetos(createHash("sha256").update(titularDer).digest()), issuerSerial])])]);
  const atributos = [
    atributo(OID.contentType, oid(OID.data)),
    ...(opcoes.pades ? [] : [atributo(OID.signingTime, asn1.create(asn1.Class.UNIVERSAL, asn1.Type.UTCTIME, false, asn1.dateToUtcTime(quando)))]),
    atributo(OID.messageDigest, octetos(digest)),
    atributo(OID.signingCertificateV2, signingCertificateV2),
  ];
  // DER exige o SET ordenado pelos bytes de cada elemento.
  const ordenados = atributos.map(derDe).sort(Buffer.compare).map(deDer);
  // Assina-se o SET OF atributos (tag SET), mas no SignerInfo eles vão como [0] IMPLICIT.
  const assinatura = assinarRsa("sha256", derDe(set(ordenados)), certificado.chave);
  const signerInfo = seq([
    inteiro(String.fromCharCode(1)),
    seq([emissor, inteiro(serial.value as string)]),
    sha256(),
    asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, ordenados),
    seq([oid(OID.rsa), nulo()]),
    octetos(assinatura),
  ]);
  const signedData = seq([
    inteiro(String.fromCharCode(1)),
    set([sha256()]),
    seq([oid(OID.data)]),
    asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, certificado.cadeia.map(deDer)),
    set([signerInfo]),
  ]);
  return derDe(seq([oid(OID.signedData), asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [signedData])]));
}
