# Relatório de implementação do Vizao MCP Server

**21/12/2026 · Vizao 0.1.0 · base 6f96cdb com alterações locais**

**Implementado. GO para homologação manual local em ambiente descartável. NO-GO para release homologado.** A ponte foi exercitada com cliente SDK via STDIO. Falta comprovar o comportamento no Claude Desktop real, a qualidade das operações produzidas pelo modelo e a atualização entre releases. Não houve alteração na configuração do Claude, emissão de credencial real, commit, push ou deploy.

## Entrega e decisão arquitetural

O endpoint opt-in `POST /api/mcp` pertence ao App Router. Cada requisição recebe um servidor e um transporte SDK próprios. Respostas JSON são consumidas antes do fechamento, com no-store. Não há sessões, SSE legado, catálogo na ponte, listChanged, sampling, prompts, resources ou estado de conversa. A versão segue package.json. O caminho MCP independe de chaves de modelo.

A [decisão arquitetural](architecture.md#mcp-decision) mantém MongoDB standalone e reutiliza os serviços de domínio. Uma ponte própria duplicaria contratos. Um armazenamento separado de recibos exigiria transação ou reconciliação. Um token global para contas reais violaria o isolamento. A instalação só possui a identidade de desenvolvimento e continua sem acesso em produção. Não foram adicionados OAuth, acesso remoto, usuários, UI, exportação, exclusão de documento, publicação npm ou infraestrutura de execução.

### Inventário e matriz de reutilização

Ambiente macOS, Node 22.17.0, npm 10.9.2, TypeScript 5.9.3, Next 16.5.1, React 19.3.1, Zod 4.6.7, Mongoose 9.13.4, Playwright 1.66.0 e MongoDB 8.0.13. O Compose do projeto só publica o banco em loopback. O servidor usa Next com Node e Cache Components. O acesso é resolvido pelos handlers, sem middleware de autenticação nem proxy de confiança.

| Componente | Implementação atual | Reutilização pelo MCP | Mudança necessária | Risco |
|---|---|---|---|---|
| Identidade | modules/auth/server/access-policy.ts, resolveDevelopmentIdentity e identity.ts, resolveIdentity | local-development somente em desenvolvimento e AUTH_DISABLED=true | authenticate acrescenta digest, expiração e escopos | Todo o acervo local fica no mesmo escopo. A API web permanece sem login. |
| Rotas | app/api/diagrams e [id], duplicate e conversations, modules/diagram/server/service.ts, authorizeDiagrams | Mesmo owner resolvido no servidor e diagramScope | Novo handler com respostas de transporte sem redirecionamento | Nunca publicar o servidor dev. |
| Mongo | lib/server/mongo.ts, connectMongo, modules/diagram/server/repository.ts | loadDiagram, saveDiagram e storedFields. Dashboard mantém create, rename, duplicate e delete | Projeção paginada, insertWithReceipt, findReceipt e CAS com recibos | Índice necessário na primeira escrita e espaço limitado por documento. |
| Documento | modules/diagram/domain/schema.ts, diagramSchema, record.ts, readStoredDiagram | IDs de cards, portas e conexões, parentId, groupId, nodeOrder, coordenadas, estilos, metadados e viewport | Nenhuma troca de formato. Snapshot MCP omite viewport e miniaturas | Diagnóstico e gravação podem recusar grafos grandes. |
| Editor | app/app/persisted-editor.tsx, PersistedEditor, flush, prepareAssistant e retry | PUT com revisão compartilhada e conflito explícito | Nenhuma alteração de interface | Aba limpa precisa recarregar. Substituição consciente continua disponível em conflito. |
| Planejamento IA | modules/ai/context.ts, assistantInstructions e diagramContext, orchestrator.ts, runAssistant, openai-provider.ts e simulated-provider.ts | Somente execução determinística. Conversas, locks, cancelamento e chamadas ao modelo permanecem no Assistant | Leitor JSON compartilhado aceita sinal opcional | O provedor de Claude pode receber o conteúdo das tools. |
| Edição | modules/ai/tools.ts, aiToolDefinitions e executeTool, scope.ts, scopeViolation, domain/commands.ts, editDiagram | Mesmos schemas estritos e comandos. applyAiOperations e diagramStamp continuam conferindo o lote local da IA | batch aplica em memória com refs e valida antes de gravar | O MCP fica fora do Undo da aba. O Assistant mantém um passo. |
| Catálogo e desenho | domain/shapes.ts, searchShapes, packs locais, geometry/routes.ts, getEdgeSegments | Tipos canônicos, portas, contorno, rotas, containers e fallback explícito | Retorno sem SVG e comparação das rotas afetadas | Formas ausentes exigem decisão explícita. |
| Geometria | modules/ai/layout.ts, findFreeOrigin, tools.ts, geometryBaseline, introducedDiagnostics e repairPlacement, geometry/analysis.ts | Severidade, IDs e magnitude, tentativas limitadas e regra dos 21 pontos só em terminal comum | Erros novos ou agravados bloqueiam. Avisos são devolvidos | Custo cresce com obstáculos e ramificações. |
| Navegador | React Flow, Zustand, seleção, previews, armazenamento de preferências e medições do editor | geometry/text-layout.ts, reflowText e textBoxSize usam fallbackWidth no Node | Sem DOM artificial, canvas, worker ou React no adaptador MCP | Métricas reais de fontes podem divergir. Confirmar textos longos visualmente. |

O baseline Node executou os casos existentes de APIs, VPC, conexões e Undo antes das mudanças. A compatibilidade não dependeu de simular um navegador. O novo teste repete a colocação e compara posições. IDs de entidades novas são gerados no servidor. Um replay retorna os IDs originais.

## Persistência e recuperação

O schema do grafo continua na versão 2, com leitura normalizada de v1. Cada registro mantém _id, ownerId, slot, name, revision, timestamps e os campos gráficos. Não há ACL compartilhada nem migração em massa. O campo opcional receipts da coleção diagrams fica fora das consultas normais e do contrato web. O primeiro acesso de escrita cria um índice único parcial em ownerId e receipts.key. O usuário do Mongo precisa ter permissão de criação de índice. Sem ela a escrita falha.

O namespace create ou update e o UUID identificam a intenção do ator. O hash SHA-256 do payload validado usa ordenação canônica de chaves. O insert inclui grafo e confirmação na revisão 1. O update usa o mesmo filtro de owner, ID e revisão do editor e incrementa a revisão uma vez. O índice protege documentos distintos. CAS protege o mesmo documento. O perdedor de uma corrida de retries procura a confirmação do vencedor. Operações com mesmo ID e conteúdo diferente falham. A autorização é conferida antes de procurar o recibo. O replay da revisão 1 e da revisão 2 após chegar à 3 e reiniciar foi verificado.

Por documento, 128 recibos ativos de até 32 KiB. A limpeza ocorre na escrita MCP seguinte após 24 h. Sem novas escritas, os recibos ficam limitados e podem continuar válidos. A exclusão normal do documento elimina seus recibos. **Nunca reenvie uma criação após excluir o documento ou depois da janela garantida**, pois isso pode criar outro documento. Não há deduplicação permanente ou histórico global.

Para atualizar, faça backup do Mongo e da configuração, instale o lockfile e reinicie a instalação local. Não é preciso alterar portas ou topologia. Para rollback, desative o MCP, restaure a aplicação compatível e preserve a coleção, o índice e os volumes. A versão anterior ignora o campo adicional. Atualização real entre versões permanece em H14.

## Contrato operacional

O [guia de instalação](mcp.md#prepare-an-isolated-installation) contém a geração segura, os blocos copiáveis de ambiente e [Claude Desktop](mcp.md#claude-desktop-on-macos), comandos de rotação, recuperação, exemplos SDK e diagnóstico. Não salve o Bearer no ambiente do servidor. Use o arquivo privado com modo 0600 e um digest no servidor.

- Endpoint local em `http://127.0.0.1:3000/api/mcp`. `VIZAO_MCP_ENABLED=false` por padrão. Exige VIZAO_BASE_URL, VIZAO_MCP_TOKEN_SHA256, VIZAO_MCP_EXPIRES_AT e VIZAO_MCP_SCOPES. Host é derivado da URL canônica. VIZAO_MCP_ALLOWED_ORIGINS restringe Origin. Headers encaminhados não definem identidade ou links.
- [SDK oficial](https://github.com/modelcontextprotocol/typescript-sdk) 1.32.3 fixado no lockfile, Node >=18 e peer Zod ^3.25 ou ^4.0. A lista do SDK inclui 2025-11-25, 2025-06-18, 2025-03-26, 2024-11-05 e 2024-10-07. SDK direto e [mcp-remote](https://github.com/punkpeye/mcp-remote) 0.19.0 negociaram **2025-11-25**. Só essa revisão foi comprovada. Sem promessa de 2026-07-28. GET e DELETE autenticados retornam 405.
- diagrams:read permite list_diagrams, get_diagram, get_shape_library e validate_diagram. create_diagram e update_diagram exigem também diagrams:write. O segundo admite remoções seletivas. O catálogo publica schemas, anotações, instruções e outputs. O [contrato completo](mcp.md#contract-and-limits) descreve paginação, erros HTTP, isError, layout e exemplos.
- 1 MiB de entrada e resultado lógico, 4 MiB de envelope, 100 operações e comandos, até 40 itens por array de comando e 160 elementos combinados para edição e validação. O limite menor que a capacidade visual do editor restringe o trabalho síncrono de roteamento. Snapshot integral ou erro explícito. Não há paginação parcial do grafo.
- Janela local de 60 segundos, 240 requisições pré-auth compartilhadas e 60 POSTs autenticados por instalação, reduzíveis por VIZAO_MCP_CALLS_PER_MINUTE. Até duas escritas simultâneas por processo. Sem IP confiável no handler, a proteção é global. Não há contador distribuído. O orçamento de 15 s é cooperativo, sem preempção de um comando síncrono ou de um commit em curso.
- A auditoria registra identificador de requisição, ator local, nome de tool conhecido, resultado, duração e ID/revisão de confirmações. Não registra corpo, prompts ou Authorization. O link usa a URL fixa e não concede acesso. Não encaminhe queries com segredos ao servidor, pois camadas anteriores ao handler podem registrar a URL.

## Verificações

| Comando ou verificação | Antes | Depois |
|---|---|---|
| npm test | 165/165 | 172/172, incluindo 7 casos MCP |
| npm run lint | PASS | PASS |
| npm run typecheck | PASS | PASS |
| npm run build | Falha de bind em processamento CSS no sandbox, repetida com cache | PASS em cópia limpa e na raiz com cache novo. Rota ƒ /api/mcp |
| npm run build -- --webpack | PASS | PASS |
| npm run test:e2e | 173/183 em 11,3 min | 186/186 em 6,3 min, 62 por navegador |
| npm run test:mcp com MCP_REMOTE_BIN externo | Inexistente | PASS, um cenário integrado com 6 tools, SDK, STDIO e reinícios |
| npm audit do projeto e instalação independente da ponte | 0 no projeto | 0 vulnerabilidades reportadas nos dois lockfiles na consulta |
| git diff --check | Árvore inicial limpa | PASS |

A falha de bind persistiu com as permissões ampliadas enquanto o cache era reutilizado. Uma cópia sem cache compilou. O cache antigo foi preservado em .local e o comando padrão voltou a passar na raiz. A opção de segmento runtime foi omitida conforme a documentação local do Next para Cache Components. O runtime padrão é Node.

Nove falhas de referência correspondiam a três testes de recarga do Assistant nos três navegadores. useAssistantPreference já restaurava o painel e o clique seguinte o fechava. Os testes agora exigem aria-expanded=true após a recarga e mantêm as verificações de mensagens, Undo, conexão, persistência e rejeição. O timeout isolado do WebKit em Hide Front não reapareceu, sem mudanças nesse teste. O monitor da execução inicial viu a porta 3000 ativa no início e inativa no fim, sem causa determinada. Nenhum comando de parada foi direcionado a ela. A execução final começou e terminou com essa porta inativa.

### Evidências de isolamento e ausência de LLM

- scripts/e2e.mjs usou MongoDB 8.0.13 em containers descartáveis, banco vizao-validation e usuário restrito. Browser em 3100/27018 e protocolo em 3101/27019. A guarda rejeita porta principal, nome, usuário ou authSource impróprios. As sondagens negativas de leitura e escrita ocorreram somente no container descartável. Ambas as execuções finais informaram testUserCanAccessPrimaryDatabase=false. A limpeza final removeu 3 documentos na suíte de navegador e 2 no protocolo.
- scripts/mcp-egress.mjs foi pré-carregado no Next isolado e nos processos Node filhos com AI_ENABLED=false, provedor e chave vazios. Bloqueou TCP externo, inclusive as sete consultas de inicialização ao registro npm observadas nos sete processos. Foram registradas **zero tentativas externas fora do registro**, inclusive para provedores de IA. O rastreamento de dependências da rota compilada também não indicou OpenAI. É uma evidência delimitada ao cenário e ao processo instrumentado. O consumo do Claude é independente.
- scripts/mcp-protocol.mjs verificou capabilities somente tools, seis schemas, texto e structuredContent, chamadas inválidas, limite de corpo, headers, keyset, hierarquia VPC/subnet, conexão, leitura por API web, simulação sem efeito, lote inválido no fim, no-op, duas criações iguais, updates concorrentes iguais e distintos, alteração de payload, PUT concorrente com MCP, reinício e recuperação da confirmação. Verificou 401 sem OAuth com token inválido na ponte, 403 para replay sem escrita, rotação, configuração inválida, endpoint desligado, 429 e Mongo indisponível. A perda de resposta é representada pelo reenvio da intenção confirmada, sem injeção de falha física no instante do commit.
- tests/e2e/mcp.spec.ts abriu o link, verificou visibilidade, seleção, ordem, camadas, conexão, container e Geometry, arrastou um card, recarregou, conferiu a revisão 2 e provocou conflito com edição externa na revisão 3. Documento de outro proprietário permaneceu inacessível nas consultas. O fluxo interno do Assistant foi exercitado separadamente pelo provedor simulado e fixtures de tests/ai-assistant.test.ts.

## Homologação manual

Todos os casos estão **BLOCKED para execução pelo agente** por dependerem do cliente e da sessão do responsável. A conclusão da automação não equivale a PASS do Desktop. Use uma instalação descartável, credencial temporária, IA interna desligada e os [passos de configuração](mcp.md). Registre versão do app e commit, SDK, ponte, Desktop, sistema, modelo, data, PASS/FAIL/BLOCKED, passos, IDs e revisões sanitizados, qualidade geométrica e evidência sem segredos. Compare operações reais com o grafo persistido.

| ID | Ação e resultado esperado | Desktop | Evidência complementar |
|---|---|---|---|
| H01 | Reiniciar, habilitar e descobrir seis ferramentas | BLOCKED | STDIO passou |
| H02 | Pedir a lista e conferir acesso e paginação | BLOCKED | SDK e browser |
| H03 | Discutir Cloudflare, Nginx, Spring Boot e PostgreSQL e pedir o diagrama da conversa. Conferir ID, link e conexões | BLOCKED | Contexto real pendente |
| H04 | Abrir link, revisar legibilidade, salvar e recarregar | BLOCKED | Três navegadores |
| H05 | Adicionar Redis à API mantendo ID, rotas alheias e demais elementos | BLOCKED | Edição incremental automatizada |
| H06 | Criar VPC, duas subnets, serviços e banco. Inspecionar ícones e hierarquia | BLOCKED | Fixture automatizada com uma subnet |
| H07 | Remover somente Redis com conexões dependentes | BLOCKED | Remoção seletiva em Node |
| H08 | Consultar e validar sem mudar a revisão | BLOCKED | SDK |
| H09 | Reabrir conversa e usar lista, título e ID para continuar sem duplicar | BLOCKED | Verificar comportamento do modelo |
| H10 | Editar na UI e enviar revisão anterior pelo harness. Esperar conflito | BLOCKED | SDK e browser |
| H11 | Editar no MCP com autosave pendente. Preservar dados locais e avisar | BLOCKED | Browser e PUT concorrente |
| H12 | Tentar escrever com leitura e depois revogar. Esperar 403 e 401 | BLOCKED | Harness com reinícios |
| H13 | Conferir banco e logs sem saída para LLM durante as seis tools | BLOCKED | Zero chamadas observadas no Next de teste |
| H14 | Atualizar versão compatível e redescobrir o catálogo com a mesma configuração | BLOCKED | Requer segunda release |
| H15 | Parar e reiniciar, repetir UUID e payload pelo harness e conferir uma única gravação | BLOCKED | Reinício e replay passaram |
| H16 | Desligar MCP e verificar editor e Assistant separadamente | BLOCKED | 404 no harness, regressões separadas |

Para H10 e H15 execute `MCP_REMOTE_BIN="$HOME/.config/vizao/bridge/node_modules/.bin/mcp-remote" npm run test:mcp` conforme o guia. Para a disputa visual execute `npm run test:e2e -- tests/e2e/mcp.spec.ts`. Esses comandos usam seus próprios bancos. O release depende da aceitação real, revisão de riscos, auditoria atualizada e H14.

## Arquivos alterados

- Instalação e guias em .env.example, README.md, docs/architecture.md, docs/development.md, docs/self-hosting.md, docs/mcp.md e docs/01-vizao-mcp-server-implementation-report.md.
- Dependências e scripts em package.json e package-lock.json.
- Endpoint em app/api/mcp/route.ts e modules/mcp/{auth,batch,contracts,server,service}.ts.
- Limites, leitura e repositório em lib/input-limits.ts, modules/ai/body.ts e modules/diagram/server/repository.ts.
- Verificação em scripts/e2e.mjs, scripts/mcp-egress.mjs, scripts/mcp-protocol.mjs, tests/mcp.test.ts, tests/e2e/mcp.spec.ts e tests/e2e/assistant.spec.ts.
