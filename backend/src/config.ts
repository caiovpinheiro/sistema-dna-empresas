import path from "node:path";
import { config as loadDotenv } from "dotenv";
import { z } from "zod";

loadDotenv({ path: path.resolve(process.cwd(), ".env") });
loadDotenv({ path: path.resolve(process.cwd(), "../.env") });

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(16),
  PORT: z.coerce.number().int().positive().default(3333),
  HOST: z.string().default("127.0.0.1"),
  CORS_ORIGIN: z.string().default("http://localhost:5174"),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((value) => value === "true"),
  INTERNO_API_URL: z.string().optional().default(""),
  SERVICE_TOKEN: z.string().optional().default(""),
  /**
   * Chave do n8n para mandar candidatos com entrevista agendada (POST /api/v1/integracao/candidatos). Vai no cabeçalho
   * x-api-key ou Authorization: Bearer. Vazia, a rota fica desligada (503). Mínimo de 32 caracteres.
   */
  N8N_TOKEN: z.string().optional().default("").refine((valor) => !valor || valor.length >= 32, "N8N_TOKEN curto demais"),
  /** Mesma chave do interno (Geocoding API). Só no servidor. Sem ela, empresa nova fica pendente de grupo. */
  GOOGLE_MAPS_API_KEY: z.string().optional().default(""),
  /**
   * REP-P (Portaria MTP 671/2021): e-CNPJ ICP-Brasil da DNA Work (desenvolvedora) que assina o AFD, o AEJ e o
   * comprovante. O .pfx vai em base64 numa variável (no servidor não há arquivo) ou, no computador, pelo caminho.
   * Nunca no git.
   */
  CERT_PFX_BASE64: z.string().optional().default(""),
  CERT_PFX_ARQUIVO: z.string().optional().default(""),
  CERT_PFX_SENHA: z.string().optional().default(""),
  /** Número do registro do REP-P no INPI, só os dígitos (ex.: "BR 51 2022 000123-4" → "5120220001234"). */
  REP_P_INPI: z.string().optional().default("").transform((valor) => valor.replace(/\D/g, "")),
  /** E-mail da desenvolvedora no AEJ (registro 08, obrigatório no leiaute). */
  REP_P_EMAIL: z.string().optional().default(""),
});

export type EmpresaConfig = z.infer<typeof envSchema> & {
  corsOrigins: string[];
};

export function loadEmpresaConfig(): EmpresaConfig {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`Variáveis de ambiente inválidas: ${fields}`);
  }
  return {
    ...parsed.data,
    corsOrigins: parsed.data.CORS_ORIGIN.split(",").map((item) => item.trim()).filter(Boolean),
  };
}
