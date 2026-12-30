# 001 — MCP público: pacote npm, login Google e tokens pessoais

- **Status:** blocked
- **Atualizado:** 2026-12-30
- **Depende de:** —

## Bloqueio

O login com Google foi adiado por decisão do responsável pelo projeto em 2026-12-30. Os tokens pessoais e o MCP público dependem de usuários autenticados, então o item fica parado até o login ser retomado.

## Objetivo

Permitir que qualquer usuário do Vizao hospedado conecte o Claude (Desktop e Code) ao seu próprio workspace com uma instalação de uma linha:

```json
{
  "mcpServers": {
    "vizao": {
      "command": "npx",
      "args": ["-y", "@vizao/mcp"],
      "env": { "VIZAO_TOKEN": "vz_..." }
    }
  }
}
```

## Contexto atual

- `POST /api/mcp` só funciona com `NODE_ENV=development` e `AUTH_DISABLED=true`. A identidade vem de `resolveDevelopmentIdentity` (`modules/auth/server/access-policy.ts`), usada por `modules/mcp/auth.ts`.
- Há um único token por instalação, configurado por variáveis de ambiente (`VIZAO_MCP_TOKEN_SHA256`, `VIZAO_MCP_EXPIRES_AT`, `VIZAO_MCP_SCOPES`).
- O app não tem login. `resolveIdentity` (`modules/auth/server/identity.ts`) só devolve a identidade de desenvolvimento.
- O rate limit fica em memória por processo e é global por instalação (`inputLimits.mcp`).
- A conexão no Claude usa o `mcp-remote` 0.19.0 com um Bearer lido de um arquivo privado.

## Escopo

### 1. Login com Google

- [ ] Escolher a biblioteca (Auth.js ou equivalente) compatível com a versão atual do Next. Ler antes `node_modules/next/dist/docs/`.
- [ ] Provider Google OIDC. `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` e o segredo de sessão ficam só no servidor.
- [ ] Coleção `users` no Mongo, com o `sub` do Google como chave estável e o e-mail apenas como atributo.
- [ ] Sessão em cookie `HttpOnly`, `Secure`, `SameSite=Lax`.
- [ ] `resolveIdentity` passa a devolver o usuário da sessão. A identidade de dev continua só com `NODE_ENV=development` e `AUTH_DISABLED=true`.
- [ ] Proteger as rotas e páginas que hoje não exigem login.
- [ ] Definir a migração dos diagramas existentes do dono de dev para uma conta real (script explícito, sem migração implícita).

### 2. Tokens pessoais (PAT)

- [ ] Coleção `personal_tokens`: `id`, `userId`, `name`, `prefix` (exibível, por exemplo `vz_ab12`), `hash`, `scopes`, `createdAt`, `expiresAt`, `lastUsedAt`, `revokedAt`.
- [ ] **Geração:** 32 bytes de `crypto.randomBytes`, codificados em base64url, com o prefixo `vz_`.
- [ ] **Armazenamento:** guardar só o hash, HMAC-SHA256 com um pepper do servidor (`VIZAO_TOKEN_PEPPER`). Nunca persistir nem logar o token em claro. Comparar com `timingSafeEqual`.
- [ ] **Visualização:** o token aparece uma única vez, logo após a criação ou o reset. Depois disso a listagem mostra só o nome, o prefixo, os scopes, a criação, o último uso e a expiração.
- [ ] **Reset (rotação):** gera um novo segredo para o mesmo registro e invalida o anterior na hora.
- [ ] **Exclusão:** revogação imediata (`revokedAt`). A remoção física pode vir depois, por uma limpeza agendada.
- [ ] **Expiração:** obrigatória. Definir as opções (por exemplo 30, 90 ou 365 dias) e o máximo em `lib/input-limits.ts`.
- [ ] **Limites:** quantidade de tokens por usuário e tamanho do nome em `lib/input-limits.ts`, usados tanto na UI quanto na API.
- [ ] **Scopes:** reaproveitar `diagrams:read` e `diagrams:write`.
- [ ] Página de configurações "Tokens de acesso" seguindo o `docs/design-system.md`: criar, copiar, resetar e excluir, com confirmação nas ações destrutivas.
- [ ] Rotas de gestão exigem uma sessão Google e proteção contra CSRF. Um PAT nunca gerencia outros PATs.

### 3. Auth do MCP

- [ ] `modules/mcp/auth.ts`: resolver o usuário pelo PAT (prefixo para busca, hash para comparação) em vez das variáveis de ambiente.
- [ ] Atualizar `lastUsedAt` com throttling, sem gravar a cada chamada.
- [ ] Respostas: 401 para token ausente, inválido, expirado ou revogado, sem distinguir o motivo para o cliente. 403 para scope insuficiente.
- [ ] Remover ou manter atrás da flag de dev o fluxo atual por variável de ambiente, e documentar a decisão.
- [ ] Isolamento: cada operação continua filtrada pelo dono do diagrama.

### 4. Rate limits

- [ ] Limites por token e por usuário (chamadas por minuto e escritas simultâneas), além do limite global pré-auth que já existe.
- [ ] Contador compartilhado entre instâncias. Avaliar uma coleção Mongo com TTL antes de adicionar Redis.
- [ ] Limitar também o login e a criação ou reset de tokens.
- [ ] Respostas 429 com `Retry-After`.
- [ ] Todos os valores em `lib/input-limits.ts`.

### 5. Pacote npm `@vizao/mcp`

- [ ] Confirmar se o nome e o escopo `@vizao` estão disponíveis no npm.
- [ ] Ponte STDIO para Streamable HTTP. Opção A: um wrapper fino sobre o `mcp-remote`. Opção B: um cliente próprio com o SDK oficial `@modelcontextprotocol/sdk`. Decidir e registrar.
- [ ] Ler `VIZAO_TOKEN` e `VIZAO_URL`, com a URL pública como padrão. Exigir HTTPS fora de `localhost`.
- [ ] Nunca imprimir o token em logs ou erros.
- [ ] Publicar com provenance (`npm publish --provenance`) a partir do CI, com 2FA na conta npm.
- [ ] Usar versionamento semântico e manter um changelog.

### 6. Deploy e documentação

- [ ] Publicar o app com HTTPS. Revisar a seção de exposição em `docs/self-hosting.md`, que hoje proíbe acesso público.
- [ ] Reescrever `docs/mcp.md` para o fluxo novo: login, criar token, colar a config.
- [ ] Atualizar `docs/architecture.md` (seção MCP decision), `.env.example`, `README.md` e `SECURITY.md`.
- [ ] Testes: unitários de hash, rotação, revogação e expiração. Protocolo MCP com PAT. Isolamento entre usuários. 429. A execução fica a cargo do responsável, conforme o `AGENTS.md`.

## Fora do escopo

- OAuth 2.1 para conectores remotos do claude.ai web e mobile. Pode virar um to-do futuro.
- Outros provedores de login além do Google.

## Riscos e pontos em aberto

- Abrir o app publicamente exige que **todas** as rotas tenham autorização, não só o MCP.
- A disponibilidade do nome no npm ainda não foi verificada.
- A estratégia do contador distribuído depende da topologia de deploy.
