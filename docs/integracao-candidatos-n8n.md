# Integração: candidatos do CRM (n8n) → portal das empresas

Quando o fluxo do CRM agenda uma entrevista, o n8n manda o candidato para o portal. A empresa vê o candidato em
**Relatórios › Candidatos encaminhados** (`/relatorios/encaminhamentos`), junto com os encaminhamentos do interno, e
abre a ficha com dados, resumo do currículo, experiências, formação, habilidades e link do currículo.

## Configuração

1. Gere uma chave: `openssl rand -hex 32`.
2. Coloque em `N8N_TOKEN` no ambiente do portal das empresas (Easypanel) e reinicie. Sem ela, a rota responde 503.
3. No n8n, crie uma credencial **Header Auth** com nome `x-api-key` e o valor da chave.

A tabela `dna_work.encaminhamento_crm` é criada sozinha quando o serviço sobe.

## Nó HTTP Request

- Method: `POST`
- URL: `https://<endereço do portal das empresas>/api/v1/integracao/candidatos`
- Authentication: Generic Credential Type › Header Auth (a credencial acima). Também aceita `Authorization: Bearer <chave>`.
- Body: JSON

```json
{
  "id_externo": "{{ $json.atendimento_id }}",
  "empresa": { "cnpj": "11.222.333/0001-81" },
  "vaga": { "codigo": "1050", "cargo": "Auxiliar Administrativo" },
  "candidato": {
    "nome": "Maria da Silva",
    "cpf": "529.982.247-25",
    "email": "maria@exemplo.com",
    "celular": "(11) 98888-7777",
    "data_nascimento": "15/03/2002",
    "cidade": "São Paulo",
    "uf": "SP",
    "resumo": "Estudante de Administração com 2 anos de experiência em atendimento.",
    "curriculo_url": "https://.../curriculo.pdf",
    "experiencias": [
      { "empresa": "Loja X", "cargo": "Atendente", "inicio": "2023-01", "fim": null, "atual": true, "descricao": "Atendimento e caixa." }
    ],
    "formacao": [
      { "instituicao": "Faculdade Y", "curso": "Administração", "nivel": "Superior", "situacao": "Cursando", "conclusao": "2027" }
    ],
    "habilidades": ["Excel", "Comunicação"]
  },
  "entrevista": {
    "data": "2026-12-05",
    "hora": "14:30",
    "local": "Av. Paulista, 1000",
    "link": "https://meet.google.com/...",
    "observacoes": "Levar documento com foto."
  },
  "situacao": "agendada"
}
```

### Campos

| Campo | Obrigatório | Observação |
|---|---|---|
| `id_externo` | sim | Id do atendimento/entrevista no CRM (texto ou número, até 120). **Mesma chave atualiza o registro** em vez de duplicar. |
| `empresa.id` ou `empresa.cnpj` | um dos dois | `id_empresa` do sistema ou CNPJ (com ou sem máscara). CNPJ repetido em mais de uma empresa → 409, mande `empresa.id`. |
| `vaga.id` / `vaga.codigo` | não | Liga à vaga da empresa (id, código ou comparador). Vaga de outra empresa → 404. |
| `vaga.cargo` | não | Usado quando não há vaga ligada. |
| `candidato.nome` | sim | |
| `candidato.cpf` | não | Validado (dígitos verificadores). |
| `candidato.data_nascimento` | não | `AAAA-MM-DD` ou `DD/MM/AAAA`. A ficha mostra a idade. |
| `candidato.experiencias`, `formacao`, `habilidades` | não | Lista (formato acima) **ou** um texto livre (útil quando vem de um resumo feito por IA). |
| `candidato.curriculo_url` | não | `http(s)`. Vira botão "Abrir" na ficha. |
| `entrevista.data` / `hora` | não | Data `AAAA-MM-DD` ou `DD/MM/AAAA`; hora `HH:MM`. |
| `situacao` | não | `agendada` (padrão), `remarcada`, `cancelada`, `compareceu`, `faltou`, `aprovado`, `reprovado`. |

Cada envio **substitui** todos os campos do registro: para remarcar ou cancelar, mande o corpo completo de novo com o
mesmo `id_externo` e a nova data/situação.

### Respostas

- `201` criado / `200` atualizado:
  `{ "success": true, "data": { "id": "crm-…", "id_externo": "…", "id_empresa": "…", "id_vaga": "…", "situacao": "Agendada", "novo": true, "caminho": "/relatorios/encaminhamentos/crm-…" } }`
- `401` chave errada ou ausente · `503` `N8N_TOKEN` não configurado.
- `422` dados inválidos, com o erro de cada campo em `error.campos` (ex.: `{ "candidato.cpf": "CPF inválido." }`).
- `404` empresa ou vaga não encontrada · `409` CNPJ em mais de uma empresa.
- Limite: 120 pedidos por minuto por IP.

## Teste rápido

```bash
curl -X POST "$URL/api/v1/integracao/candidatos" \
  -H "x-api-key: $N8N_TOKEN" -H "content-type: application/json" \
  -d '{"id_externo":"teste-1","empresa":{"cnpj":"11222333000181"},"candidato":{"nome":"Teste"},"entrevista":{"data":"2026-12-05","hora":"14:30"}}'
```

## Arquivos

- `backend/src/services/candidatos-crm.service.ts`: validação, gravação (upsert por `id_externo`), lista e ficha.
- `backend/src/app.ts`: rota `POST /api/v1/integracao/candidatos` (fora do login do portal, protegida por `N8N_TOKEN`).
- `backend/src/services/portal-dados.service.ts`: `encaminhamentos` junta CRM + interno; ficha `encaminhamento` com id `crm-…`.
- `frontend/src/pages/consultas.tsx`: na ficha, campo com URL vira link "Abrir".

Dados pessoais (CPF, e-mail, celular) ficam só no banco e na ficha da própria empresa; o corpo do pedido não vai para o log.
