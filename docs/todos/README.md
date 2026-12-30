# To-dos

Fila ordenada de implementações planejadas do Vizao. Cada item é um arquivo `.md` nesta pasta.

## Convenções

- **Nome:** `NNN-slug-curto.md`, com `NNN` sequencial de três dígitos (`001`, `002`, ...). A ordem numérica é a ordem de execução. Números não são reaproveitados.
- **Cabeçalho obrigatório** no topo de cada arquivo:

  ```md
  # NNN — Título

  - **Status:** pending | in-progress | blocked
  - **Atualizado:** AAAA-MM-DD
  - **Depende de:** NNN, ... (ou "—")
  ```

- **Status:**
  - `pending`: ainda não iniciado.
  - `in-progress`: em implementação. Marque o checklist do arquivo conforme as etapas forem concluídas.
  - `blocked`: parado. Descreva o motivo em uma seção `## Bloqueio`.
- **Atualização:** sempre que o status ou o checklist mudar, atualize `Atualizado` e a tabela abaixo.
- **Conclusão:** quando o item for implementado, **exclua o arquivo** e remova a linha da tabela. O registro permanente fica no código, na documentação em `docs/` e no histórico do Git. Decisões que precisam sobreviver vão para `docs/architecture.md` ou para o guia correspondente antes da exclusão.

## Fila

| # | Item | Status | Depende de |
| --- | --- | --- | --- |
| 001 | [MCP público: pacote npm, login Google e tokens pessoais](001-mcp-public-npm-google-auth-tokens.md) | pending | 002 |
| 002 | [MCP local: comandos de setup, renovação e diagnóstico](002-mcp-setup-local.md) | pending | — |
