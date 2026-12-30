# 002 — MCP local: comandos de setup, renovação e diagnóstico

- **Status:** pending
- **Atualizado:** 2026-12-30
- **Depende de:** —

## Objetivo

Configurar e manter o MCP local com um comando, sem copiar digest nem editar o arquivo de ambiente à mão, e sem precisar renovar o acesso todo dia.

| Comando | Efeito |
| --- | --- |
| `npm run mcp:setup` | Gera o token, configura o servidor, grava o arquivo de header e mostra a config do Claude |
| `npm run mcp:renew` | Estende a validade e mantém o token |
| `npm run mcp:rotate` | Troca o token e invalida o anterior |
| `npm run mcp:doctor` | Diagnostica a configuração sem alterar nada |

## Contexto atual

- `docs/mcp.md` pede para colar um script Node, copiar duas linhas para o arquivo de ambiente e repetir o processo quando a validade acaba. O exemplo usa 24 horas.
- `modules/mcp/auth.ts` lê `VIZAO_MCP_TOKEN_SHA256` e `VIZAO_MCP_EXPIRES_AT`. Token ausente, incorreto ou expirado devolve o mesmo 401, e nada no log do servidor indica o motivo.
- O token em claro fica só em `~/.config/vizao/claude.headers`, em uma linha `Authorization: Bearer <43 caracteres base64url>`. O servidor guarda apenas o SHA-256.
- O endpoint só atende a identidade de desenvolvimento, com `VIZAO_BASE_URL` em `http://127.0.0.1`.

## Escopo

### 1. Script `scripts/mcp-token.mjs`

- [ ] Um único script com os subcomandos `setup`, `renew`, `rotate` e `doctor`, exposto pelos quatro scripts no `package.json`. Usar só módulos nativos do Node, sem dependência nova.
- [ ] Opção `--days <n>`: inteiro, padrão 90, mínimo 1, máximo 365. Vale para `setup`, `renew` e `rotate`. Os limites ficam em `lib/input-limits.ts`. Se o script `.mjs` não puder importar o arquivo TypeScript diretamente, executá-lo com `tsx`, como já fazem os testes, em vez de duplicar os valores.
- [ ] Opção `--read-only` no `setup`: grava apenas `diagrams:read`. Sem ela, grava `diagrams:read,diagrams:write`.
- [ ] Opção `--env-file <caminho>`: escolhe o arquivo de ambiente. Sem ela, usar o arquivo que define hoje as variáveis `VIZAO_MCP_*`, respeitando a precedência do Next em desenvolvimento, na qual `.env.local` vence `.env`. Se nenhum as definir, usar `.env.local`.
- [ ] Argumento desconhecido ou inválido: mensagem curta, código de saída diferente de zero e nenhum arquivo alterado.

### 2. Comportamento dos comandos

- [ ] **`setup`:** gerar 32 bytes com `crypto.randomBytes` em base64url. Gravar `VIZAO_MCP_ENABLED=true`, o digest, a validade e os scopes. Gravar `VIZAO_BASE_URL=http://127.0.0.1:3000` só quando ela não existir. Mostrar a config do Claude com caminhos absolutos, sem o token. Se já houver configuração ou arquivo de header, parar e indicar `renew` ou `rotate`.
- [ ] **`renew`:** alterar somente `VIZAO_MCP_EXPIRES_AT`. Antes, conferir que o digest configurado corresponde ao token do arquivo de header. Se não corresponder, parar e indicar `rotate`.
- [ ] **`rotate`:** gerar outro token e substituir o digest, a validade e o arquivo de header. Avisar que o Claude precisa ser reaberto, porque a ponte lê o header ao iniciar.
- [ ] **`doctor`:** somente leitura. Conferir as variáveis obrigatórias, o formato da URL base, os scopes, a correspondência entre token e digest, a validade restante, a permissão do arquivo de header e a resposta do app. Testar a conexão com um `initialize` autenticado, enviado apenas à URL base validada em `127.0.0.1`. Cada falha mostra a causa e o comando que a corrige. Sair com código diferente de zero se houver falha.

### 3. Segurança e escrita dos arquivos

- [ ] Nunca imprimir o token nem incluí-lo em erros, argumentos de processo ou logs.
- [ ] Criar `~/.config/vizao` com modo `0700` e o arquivo de header com `0600`. No Windows, avisar que as ACLs precisam ser conferidas à parte.
- [ ] Escrever em arquivo temporário no mesmo diretório e depois usar `rename`, para não deixar arquivo pela metade. O temporário do ambiente deve ser coberto pela regra `.env*` do `.gitignore`.
- [ ] No arquivo de ambiente, alterar só as chaves necessárias e preservar comentários, ordem, demais valores e permissões.
- [ ] Se a segunda escrita do `setup` ou do `rotate` falhar, restaurar a primeira, para que o token e o digest não fiquem divergentes.
- [ ] Recusar a execução com `NODE_ENV=production`.

### 4. Aviso no servidor

- [ ] Registrar no log do servidor quando o token recebido estiver correto, mas expirado, com a data da expiração e a indicação de `npm run mcp:renew`.
- [ ] Registrar quando faltarem menos de 7 dias para expirar.
- [ ] Emitir cada aviso no máximo uma vez por hora por processo.
- [ ] Manter a resposta 401 idêntica em todos os casos, sem corpo e sem o motivo. O aviso nunca inclui token, digest ou header.
- [ ] Manter `authenticate` sem efeitos colaterais, para que os testes atuais continuem válidos. O log fica em `modules/mcp/server.ts`.

### 5. Documentação e testes

- [ ] `docs/mcp.md`: trocar o script colado à mão por `npm run mcp:setup`, documentar os quatro comandos e apontar o `mcp:doctor` na parte de solução de problemas. Remover a validade de 24 horas como padrão.
- [ ] Verificar em `node_modules/next/dist/docs/` se o `next dev` recarrega o arquivo de ambiente sozinho e documentar se é preciso reiniciar o servidor.
- [ ] Atualizar o comentário do MCP em `.env.example` e a seção `Unreleased` do `CHANGELOG.md`.
- [ ] Testes em `tests/mcp-token.test.ts`, sempre com diretório temporário e nunca com o `HOME` ou o `.env` reais: preservação do arquivo de ambiente, precedência entre `.env.local` e `.env`, limites de `--days`, renovação sem troca de token, rotação, recusa de sobrescrita, digest divergente e ausência do token na saída.
- [ ] Teste do aviso de expiração e da resposta 401 inalterada. A execução dos testes fica a cargo do responsável, conforme o `AGENTS.md`.

## Critérios de aceite

- Em uma instalação sem MCP, `npm run mcp:setup` seguido da config do Claude basta para conectar, sem edição manual do arquivo de ambiente.
- Com o token expirado, `npm run mcp:renew` restaura o acesso sem mudar a config do Claude nem o arquivo de header.
- Depois de `npm run mcp:rotate`, o token anterior recebe 401.
- `npm run mcp:doctor` diferencia app fora do ar, MCP desabilitado, token divergente e token expirado.
- O token não aparece em nenhuma saída, log ou arquivo versionado.

## Fora do escopo

- Tokens pessoais no banco, login e pacote npm, tratados no [001](001-mcp-public-npm-google-auth-tokens.md).
- Editar automaticamente a config do Claude Desktop ou do Claude Code.
- Remover a expiração ou a autenticação em localhost.
- Renovação automática sem ação do usuário.
