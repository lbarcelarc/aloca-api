# Aloca API

## Contexto

Backend de uma plataforma de gestão financeira pessoal (Aloca) que une três domínios:
fluxo de caixa (receitas, despesas, parcelamento), carteira de investimentos (ações,
BDRs, renda fixa, cripto, com custódia e preço médio corretos) e inteligência
(rebalanceamento, projeção patrimonial, Monte Carlo, AI Insights). O módulo mais
sensível é o fiscal: apuração de IR conforme regras da Receita Federal brasileira.

Este é um projeto solo, hospedado em infraestrutura gratuita (Render + Neon + Upstash).

## Stack

- NestJS + TypeScript
- TypeORM + PostgreSQL (hospedado no Neon), migrations explícitas (synchronize: false)
- Redis (Upstash) via BullMQ para cache de cotações e filas com rate limit
- class-validator + class-transformer em todos os DTOs
- Decimal.js para todo valor monetário (exceção documentada: Monte Carlo usa `number`
  nativo por performance — ver nota em `projection/`, não é ledger contábil)
- Swagger (@nestjs/swagger) em `/api/docs`, obrigatório em todo endpoint novo
- Groq (openai/gpt-oss-20b) como único provedor de LLM em `ai-insights`
- Jest para testes unitários

## Estado atual do projeto (atualizado em 18/08/2026)

Fases 1 a 6e completas: fundação (auth e-mail/senha, transações, orçamento), carteira
(assets/custodians/operations/portfolio), fiscal completo (ações, cripto, renda fixa,
relatório consolidado), rebalanceamento, projeção patrimonial + Monte Carlo + AI
Insights, metas financeiras (6a), carteiras (6b), auditoria (6c), consistência de
resposta (6d), deploy (6e — serviço no Render criado e no ar em
`https://aloca-api.onrender.com`).

337 testes: 332 unitários passando + 5 de constraint de banco, estes últimos só com
`TEST_DATABASE_URL` definido (ver `wallets/wallet-constraints.spec.ts`) — sem ele, a
suíte reporta 332 passando e 5 skipped.

Schema do Neon em dia: 10 de 10 migrations aplicadas, a última sendo
`Phase6cAuditLog1787200114300`. Conferir com
`npm run typeorm -- migration:show` antes de assumir.

O banco do `DATABASE_URL` tem apenas **dado sintético de teste**: usuários descartáveis
criados pelos smoke tests e pela validação do `aloca-web` contra a API real. Nenhum dado
da carteira de verdade ainda. Duas consequências: (1) mudança estrutural que exigiria
backfill ainda custa quase zero; (2) os fluxos já foram exercitados ponta a ponta por
HTTP, mas contra valores inventados.

**Lacunas confirmadas por diagnóstico (não assumir, checar de novo se depender disso):**

- Auditoria existe apenas para as 5 entities da allow-list `AuditedEntity` (6c — ver
  roadmap); cadastro de apoio e alteração de alvo de alocação não têm histórico.
- Não existe nenhuma infraestrutura de e-mail/notificação (nem dependência, nem stub).

## Roadmap — Fase 6 (concluída no que era prioritário)

- **6a — Metas financeiras (goals): CONCLUÍDA.** Meta lê o valor acumulado de uma
  fonte (`PATRIMONIO_TOTAL`, `CLASSE_ATIVO`, `CUSTODIANTE` via `PatrimonyService`, ou
  `MANUAL` para dinheiro não modelado) — nunca por relançamento manual de aporte.
  `EM_ANDAMENTO -> ATINGIDA` é promovido na própria leitura e congela `achievedAt` +
  `achievedAmount`; meta atingida não consulta mais a fonte, então nunca "desatinge".
- **6b — Múltiplas carteiras (wallets): CONCLUÍDA.** Carteira é um pote com saldo
  exclusivo, eixo ORGANIZACIONAL ortogonal ao `Custodian`, que é eixo FACTUAL. Um par
  (`assetId`, `custodianId`) pertence a exatamente uma carteira — invariante garantido
  por unique index em `position_wallet_assignments`, não por disciplina de código. É ele
  que permite `tax` e `position-calculator` seguirem ignorando `walletId` por completo.
  Renda fixa leva `walletId` direto na linha (aplicação é indivisível). Toda conta nasce
  com a carteira "Principal", criada na mesma transação do cadastro.
- **6c — Auditoria (audit): CONCLUÍDA.** Escopo deliberadamente estreito: registra
  mudança em dado que afeta cálculo financeiro, para responder "o que aconteceu com esse
  registro" quando um número parecer errado — não é compliance. Auditadas: `Operation`,
  `FixedIncomeApplication`, `Transaction`, `PositionWalletAssignment`, `Goal`. Fora:
  cadastros de apoio (`Asset`, `Custodian`, `Category`, `Wallet`),
  `TaxMonthlyAssessment` (cache derivado, reescrito a cada consulta do relatório) e
  `AllocationTarget` (recomendação recalculada do alvo atual). A allow-list é o enum
  `AuditedEntity`; a ressalva sobre `Asset` está em `assets/dto/update-asset.dto.ts`,
  onde quem for editá-lo vai encontrar. Dois pontos do desenho que não são detalhe: (1)
  captura por `EntitySubscriberInterface`, não por chamada em cada service — garantia
  estrutural, mesma escolha da 6b; (2) o log **não** é gravado na transação do negócio:
  o subscriber enfileira no `queryRunner` e grava em `afterTransactionCommit` por outra
  conexão, porque no Postgres um insert que falha aborta a transação inteira — engolir o
  erro dentro dela não protegeria o commit do negócio. Consequência: exclusão de
  registro auditado precisa ser `softRemove(entity)`/`remove(entity)`; `softDelete({id})`
  e `delete({id})` por critério não emitem evento de entity e passariam batido. Não tem
  `actorUserId` (exigiria contexto de request; sem sentido com usuário único).
- **6d — Consistência de resposta: CONCLUÍDA.** Duas correções que o smoke test da 6c
  fez aparecer. (1) A API respondia valor que não estava no banco: o
  `DecimalTransformer` grava `toFixed(scale)`, mas a entity em memória seguia com o
  Decimal cru, então um resgate respondia `6711.228402754947482` para uma coluna que
  guardou `6711.23`. (2) Valor monetário saía sem escala (`"500"`, não `"500.00"`),
  empurrando decisão de formato para o front. Ambas resolvidas pelo MESMO mecanismo, o
  `DecimalSerializerInterceptor` global: toda resposta sai com escala fixa, resolvida
  por `@ResponseScale` (objeto calculado) → `scale` da coluna (entity) → 2 casas
  (default de dinheiro). Como é o mesmo `toFixed(scale)` da gravação e o arredondamento
  do decimal.js é o do `numeric` do Postgres, a resposta passa a ser igual à linha
  gravada — **por construção, não por releitura** (a ressalva completa está no docblock
  do interceptor: um DEFAULT ou trigger futuro que altere valor gravado escaparia
  disso). Reload por service foi descartado: +1 SELECT por escrita, espalharia código e
  não corrigiria a auditoria; `save({ reload: true })` é no-op no Postgres, que suporta
  RETURNING. A auditoria recebeu a mesma correção na origem: `buildAuditChanges`
  quantiza pela escala da coluna antes de comparar e gravar, o que também previne UPDATE
  fantasma entre valor cru em memória e valor lido do banco.
- **6e — Preparação para deploy: CONCLUÍDA (código).** Porta por `PORT` com fallback,
  host `0.0.0.0` explícito, CORS por `CORS_ORIGIN` (lista explícita, nunca `*` com
  credenciais; sem a variável em produção não libera origem nenhuma), SSL do Neon com
  verificação de certificado ligada e centralizada, `GET /health` sem autenticação e sem
  banco, e scripts de produção que não dependem de `ts-node`. Swagger com default
  fechado em produção, aberto só por `SWAGGER_ENABLED=true` — hoje ligado por decisão
  temporária, com prazo e gatilho registrados em "DÍVIDA ABERTA" na seção Deploy.
  Validado localmente com build compilado e `NODE_ENV=production`. O serviço no Render
  foi criado e está no ar — ver Deploy.
- **6f — Notificações:** fora de escopo por ora — sem infraestrutura de e-mail no
  projeto, desproporcional para o estágio atual (uso pessoal, não multiusuário).

## Próximo passo

**Cadastrar a carteira REAL, e fechar as lacunas que o frontend for encontrando.**

O `aloca-web` (Angular) **existe e está em produção de desenvolvimento**: cobre
autenticação, carteira de investimentos (ativos, custodiantes, operações, posições),
fluxo de caixa (categorias, transações com parcelamento, orçamento), renda fixa
(aplicações, valor de hoje, simulação e registro de resgate) e carteiras (conteúdo,
transferência de posição). Faltam tax-report, rebalance, projection e goals.

Construir o front contra a API real já pagou por si: apareceram três defeitos que dado
sintético não pegou — `simulate-redemption` aceitando aplicação RESGATADA (corrigido em
18/08/2026), a ausência de patrimônio por carteira em `GET /wallets`, e a
impossibilidade de reatribuir a carteira de uma aplicação de renda fixa, que deixava a
carteira impossível de esvaziar. As três estão fechadas.

O que ainda falta é o dado REAL: valores, datas e casos de borda da carteira de verdade
(evento corporativo, venda com prejuízo, mês que ultrapassa a isenção de R$ 20 mil,
aplicação com resgate parcial). Dado sintético confirma que o fluxo roda; dado real é o
que confronta as regras fiscais com a realidade.

O deploy no Render está feito e a API responde em `https://aloca-api.onrender.com` — é
contra ela que o front é validado a cada feature.

## Organização de módulos (por domínio)

```
src/
├── auth/            # JWT, refresh token, guards
├── users/           # cadastro, perfil
├── transactions/    # fluxo de caixa, parcelas, recorrências
├── budgets/         # orçamento por categoria
├── goals/           # metas financeiras
├── audit/           # log de alteração das entities que afetam cálculo
├── wallets/         # carteiras (potes) e atribuição de posições
├── assets/          # cadastro de ativos (ticker, classe, moeda)
├── operations/      # compra/venda, eventos corporativos
├── portfolio/        # preço médio, custódia, rentabilidade
├── tax/              # apuração de IR — módulo mais delicado do projeto
├── rebalance/         # motor de recomendação de compra
├── projection/        # juros compostos + Monte Carlo
├── ai-insights/       # integração com LLM (Groq — gpt-oss-20b)
├── market-data/       # CRON de cotação, integração com Redis
└── common/            # compartilhados: config/ (CORS), serialization/ (escala
                      fixa em toda resposta), database/, repositories/
```

## Convenções de código

- Todo repositório/query filtra automaticamente por `userId` (multi-tenant desde a base
  — nunca confiar em filtro manual esquecível em cada endpoint).
- Todo JWT emitido carrega `jti` único (`AuthService.issueTokenPair`). Sem ele o payload
  seria só `{ sub, email, iat, exp }`, e `iat`/`exp` têm granularidade de segundo: dois
  tokens do mesmo usuário emitidos no mesmo segundo saíam byte-idênticos, e o refresh
  batia na unique `uq_refresh_tokens_token_hash` devolvendo 500 (visto em produção em
  18/08/2026, coberto por `auth/auth.service.spec.ts`).
- Toda rota de escrita valida DTO de entrada com class-validator.
- Nenhum valor monetário como `number` puro do JS — usar `Decimal` ou inteiro em
  centavos. Erro de ponto flutuante é inaceitável em cálculo financeiro.
- Todo cálculo financeiro (preço médio, apuração de IR, rebalanceamento, projeção)
  precisa de teste unitário cobrindo os edge cases da regra de negócio correspondente.
- CRON jobs de cotação usam fila (BullMQ) com intervalo controlado entre requisições —
  nunca chamada direta em loop sem controle de rate limit.
- Front-end nunca deve poder acessar API de cotação externa diretamente — toda cotação
  passa pelo backend e é cacheada em Redis antes de ser servida.

## Regras de negócio obrigatórias

**Transações e parcelas**

- Transação/parcela já paga não muda de valor se a categoria for renomeada/excluída
  (guardar snapshot do nome da categoria no momento do lançamento).
- Parcelamento gera N registros vinculados por `parentTransactionId`, um por
  competência mensal. Edição em lote só pode afetar parcelas futuras.

**Custódia e preço médio**

- Preço médio só muda em evento de compra ou evento corporativo que altera custo por
  cota (bonificação). Venda nunca altera o preço médio das cotas remanescentes.
- Bloquear venda de ativo em quantidade superior à custódia disponível **naquela
  corretora/custodiante específico** (nunca agregado entre corretoras).
- Desdobramento, grupamento e bonificação são tipos de evento próprios, distintos de
  compra — não podem contar como aporte novo no cálculo de capacidade de aporte.

**Fiscal**

- Isenção de R$ 20 mil/mês em vendas de ações e R$ 35 mil/mês em cripto: apurada sobre
  o total de vendas do mês, nunca por operação individual.
- Prejuízo em uma classe de ativo (ex: cripto) não compensa lucro em outra (ex: ações).
- Compra e venda do mesmo ativo no mesmo dia é sinalizada automaticamente como day
  trade (tributação 20%) e tratada em saldo separado do swing trade (15%).

**Carteiras (wallets)**

- Carteira nunca entra em cálculo fiscal nem em validação de custódia. Apuração e
  custódia são fatos; carteira é rótulo que o usuário dá ao próprio dinheiro. Há
  comentários de decisão em `wallets/entities/wallet.entity.ts`,
  `operations/utils/position-calculator.util.ts`, `tax/tax.service.ts` e
  `tax/utils/day-trade.util.ts` — **não são omissões a corrigir**.
- Preço médio jamais é segregado por carteira. Filtrar por carteira seleciona posições
  inteiras (o par pertence a uma só), nunca reparte uma posição por dentro.
- Transferir posição entre carteiras é troca de rótulo: uma linha alterada, nenhuma
  operação criada, nenhum evento tributável.
- Apagar carteira com conteúdo é recusado (nunca move patrimônio silenciosamente); a
  carteira Principal não é removível.
- `AllocationTarget` segue no nível do usuário — metas de alocação por carteira ficaram
  fora da 6b de propósito, como mudança isolada para depois.

**Auditoria (audit)**

- Auditoria nunca derruba a operação principal: falha de gravação vira log de erro, não
  exceção. Isso só é verdade porque a gravação acontece fora da transação de negócio —
  se voltar para dentro dela, o requisito deixa de ser cumprível (ver 6c no roadmap).
- Nunca registrar dado sensível, mesmo que a entity entre na allow-list: além de `User`
  e `RefreshToken` estarem fora dela, campos com `password`/`token`/`secret`/`hash`/
  `salt` no nome são barrados no diff (`audit/utils/audit-diff.util.ts`).
- `UPDATE` registra só os campos que mudaram; `CREATE` e `DELETE` registram o registro
  inteiro (estado inicial e final). Diff vazio não gera linha.
- Valor monetário no `changes` é string (`Decimal.toString()`), nunca número — jsonb com
  float perderia exatidão, que é o oposto do ponto de existir auditoria.
- Excluir registro auditado é `softRemove(entity)`/`remove(entity)`, nunca
  `softDelete({id})`/`delete({id})` — exclusão por critério não emite evento de entity.

**Rebalanceamento**

- Soma o novo aporte ao patrimônio total atual antes de aplicar as porcentagens-alvo.
- Motor só sugere novas compras — nunca gera sugestão de venda automática (evento
  tributável exige decisão explícita do usuário).

**Infraestrutura serverless**

- Stateless: nenhuma sessão ou arquivo temporário em memória do processo Node — tudo
  em PostgreSQL ou Redis.
- CRON depende de trigger externo (cron-job.org / GitHub Actions) batendo num endpoint
  HTTP, já que o serviço pode hibernar por inatividade no free tier.

## Deploy

**O serviço está no ar** em `https://aloca-api.onrender.com`, com as variáveis
definidas no painel. O free tier hiberna após ~15 minutos de inatividade: a primeira
requisição depois disso pode levar 50 segundos ou mais, e o `aloca-web` trata isso com
estado de carregamento que tolera cold start.

### Configuração do serviço no Render

Está versionada em **`render.yaml`** (Blueprint), para não depender de campo digitado no
painel. Ressalva: serviço criado à mão **não** passa a seguir o arquivo — ou se cria via
"New > Blueprint", ou se copiam os valores para os campos.

| Campo | Valor |
| --- | --- |
| Root directory | `.` (a raiz — ver o erro EUSAGE abaixo) |
| Build command | `npm ci --include=dev && npm run build` |
| Start command | `npm run start:render` |
| Health check path | `/health` |

Versão do Node fixada em duas frentes: `.node-version` (`22`, que é o que o Render lê) e
`engines.node` (`>=20`, que documenta o piso de compatibilidade sem travar o
desenvolvimento local em uma versão específica).

`--include=dev` não é detalhe: com `NODE_ENV=production` definida (e ela precisa
estar), `npm ci` pularia as devDependencies, e `nest build` é `@nestjs/cli`, que é dev.
Sem a flag, o build quebra antes de existir `dist/`.

`start:render` é `migration:run:prod && start:prod`. A migration roda no **start**, não
no build: no free tier o serviço hiberna por inatividade e volta a subir sozinho: se a
migration rodasse só no build, um restart por hibernação traria o processo de pé contra
um schema possivelmente desatualizado. `migration:run` é idempotente (TypeORM pula o que
já está na tabela `migrations`), então repetir a cada boot não custa nada além de uma
consulta.

Consequência disso: uma migration que falhe derruba o start do serviço inteiro, e não
só a feature nova. É o comportamento desejado — subir a API contra um schema errado é
pior —, mas significa que migration quebrada em produção vira indisponibilidade total.

**A pendência do ts-node foi resolvida.** `migration:run` (dev) segue via `ts-node`
contra `src/`, mas produção usa `migration:run:prod` → `typeorm -d
dist/common/database/data-source.js`, que depende só de `typeorm`, `pg`, `dotenv` e
`reflect-metadata` — todos em `dependencies`. Validado: `npm run migration:show:prod`
lista as 10 migrations aplicadas a partir do build.

### Variáveis de ambiente (todas obrigatórias, salvo indicação)

| Variável | Para quê | Observação |
| --- | --- | --- |
| `DATABASE_URL` | Conexão com o Neon | Com `sslmode=require`. Sem ela o boot morre com erro explícito (`getOrThrow`) |
| `JWT_ACCESS_SECRET` | Assina o access token | |
| `JWT_REFRESH_SECRET` | Assina o refresh token | Precisa ser diferente do de access |
| `JWT_ACCESS_EXPIRES_IN` | Validade do access token (ex: `15m`) | **Falha só no primeiro login, não no boot** — `getOrThrow` dentro do método. Esquecer significa serviço "saudável" que dá 500 em `/auth/login` |
| `JWT_REFRESH_EXPIRES_IN` | Validade do refresh token (ex: `7d`) | Mesma armadilha da anterior |
| `GROQ_API_KEY` | LLM do `ai-insights` | `getOrThrow` no boot: sem ela o serviço não sobe |
| `CORS_ORIGIN` | Origens do front, separadas por vírgula (ex: `https://aloca.vercel.app`) | Opcional tecnicamente. **Ausente em produção = nenhuma origem cross-site aceita** (`origin: false`, com aviso no log), nunca `*`. Definir quando o `aloca-web` existir |
| `NODE_ENV` | `production` | Desliga o `logging` do TypeORM (senão cada query vai para o log do Render) e ativa o modo restrito do CORS |
| `PORT` | Injetada pelo Render | Não definir manualmente |
| `SWAGGER_ENABLED` | Expõe `/api/docs` | **Default fechado em produção.** Só a string exata `true` abre (`1`/`yes`/`TRUE` não abrem). Hoje está `true` no Render — ver a dívida logo abaixo |
| `DATABASE_SSL_REJECT_UNAUTHORIZED` | Escotilha, **não definir** | Só para destravar sem redeploy se o Neon mudar a cadeia de certificados — ver `common/database/postgres-ssl.ts` |

### Decisões do código de deploy

- **Host `0.0.0.0`** explícito no `listen`. O default do Express já liga em todas as
  interfaces, mas deploy não deve depender de default implícito: ligado só no loopback,
  o roteador do Render veria a porta fechada.
- **SSL com verificação ligada.** Era `rejectUnauthorized: false`, que aceita qualquer
  certificado. Testado contra o endpoint real do Neon: a cadeia valida contra o CA store
  do Node, sem certificado extra e sem nada do ambiente local. A configuração vive em um
  só lugar (`postgresSslOptions`), usada pela aplicação e pelo CLI de migration.
- **`/health` não consulta o banco**, de propósito: health check dependente do Postgres
  transforma indisponibilidade momentânea do Neon em reinício em loop. Serve também de
  alvo para o wake-up externo que vai tirar o serviço da hibernação quando o CRON de
  cotação existir.
- **Swagger fica FECHADO por default em produção**, e só abre com
  `SWAGGER_ENABLED=true` — expor a superfície da API tem que ser ato deliberado, não
  omissão. Fora de produção o default é aberto.

### Quando o build falha com `npm error code EUSAGE`

O `npm ci` imprime o **texto de ajuda inteiro** depois de qualquer erro de uso, e esse
rodapé (`aliases: clean-install…` / `Run "npm help ci"`) é idêntico para todas as
causas. Ler o fim do log não diagnostica nada: **a causa está nas 4 primeiras linhas**,
logo após `npm error code EUSAGE`.

| Primeira linha | Causa real |
| --- | --- |
| `The npm ci command can only install with an existing package-lock.json…` | O npm rodou **onde o lock não está** — quase sempre Root Directory apontando para subpasta |
| `…package.json and package-lock.json… are in sync` + `Missing: X from lock file` | Lock dessincronizado: rodar `npm install` e commitar o lock |
| A mesma da primeira, mas o comando tinha `--include dev` | Espaço em vez de `=`: o npm lê `dev` como nome de pacote |
| `Missing: @emnapi/... from lock file` (ou outro pacote transitivo) | **Lock gerado por npm de major diferente da do deploy** — ver abaixo |

### O lock precisa ser gerado com npm 10, não com o npm da máquina

Aconteceu em 18/08/2026 e custou várias tentativas de deploy: o build falhava com
`Missing: @emnapi/core@1.11.3 from lock file`. A aparência era de problema de
plataforma (lock feito no macOS, deploy no Linux), mas **não era**: com npm 10 o mesmo
lock falha no macOS também, e com npm 11 ele passa até simulando Linux
(`npm ci --dry-run --os=linux --cpu=x64`). A variável era a **major do npm**.

O `.node-version` fixa Node 22, que traz npm 10; a máquina de desenvolvimento está em
Node 25 / npm 11. As duas majors montam árvores diferentes para dependências opcionais
aninhadas: o npm 11 deixa `@emnapi/*` aninhado sob
`@unrs/resolver-binding-wasm32-wasi`, enquanto o npm 10 também espera as entradas
içadas na raiz. Lock gerado pelo npm 11 não tem essas entradas; o npm 10 pede e falha.

A cadeia é toda de desenvolvimento: `jest` → `jest-resolve` → `unrs-resolver` →
`@unrs/resolver-binding-wasm32-wasi` → `@emnapi/*`. Não dá para resolver na origem sem
trocar o Jest, e o custo disso é desproporcional.

**Regra:** mexeu em dependência, regenere e verifique o lock com a major do deploy:

```
npm run lock:regen    # npx npm@10 install --package-lock-only
npm run lock:verify   # npx npm@10 ci --dry-run --os=linux --cpu=x64
```

`lock:verify` reproduz exatamente o ambiente do Render e é o teste que faltava: falha
localmente em segundos, em vez de falhar no deploy. O lock gerado pelo npm 10 funciona
nas quatro combinações (npm 10 e 11, macOS e Linux) — o contrário não é verdade, e é por
isso que a geração é fixada na major mais antiga.

Alternativa durável, se um dia incomodar: usar Node 22 também no desenvolvimento, o que
elimina a divergência na raiz.

Verificado em 18/08/2026: o lock está commitado em `origin/main`, em sincronia nas
quatro combinações, e `npm ci` + `npm run build` + suíte completa passam em clone limpo
no macOS.

### DÍVIDA ABERTA — fechar o Swagger em produção

`SWAGGER_ENABLED=true` está definida no Render **de propósito e em caráter
temporário**. Os endpoints seguem protegidos por JWT, mas a superfície da API está
pública.

O gatilho original — "quando o `aloca-web` cobrir o cadastro de dados" — foi atingido em
18/08/2026 e **não** é mais o critério: o front cadastra transações, operações e
aplicações, mas ainda não cobre todos os fluxos de cadastro de apoio (custodiante e
ativo em todas as telas), e a documentação interativa segue sendo a forma de sondar os
contratos ao construir as features que faltam.

**Gatilho revisado: quando o `aloca-web` estiver completo** — hoje faltam tax-report,
rebalance, projection e goals. A ação é apagar a variável `SWAGGER_ENABLED` no painel do
Render; o default fechado volta a valer sozinho, sem deploy de código.

Enquanto estiver ligada, cada boot em produção emite um aviso no log dizendo que é
medida temporária.

Estado do schema em produção (Neon): 10 migrations aplicadas, a última sendo
`Phase6cAuditLog1787200114300`. Conferir com
`npm run typeorm -- migration:show` antes de assumir.

## Não fazer

- Não usar `number`/`float` para dinheiro.
- Não deixar o LLM do módulo `ai-insights` calcular números — ele só recebe dados já
  calculados pelo backend em JSON estruturado e escreve texto interpretativo.
- Não implementar venda automática no rebalanceamento.
- Não misturar apuração fiscal entre classes de ativo diferentes.
- Não commitar `.env`, chaves de API ou connection strings.
- Não gravar log de auditoria dentro da transação de negócio, e não excluir registro
  auditado com `softDelete`/`delete` por critério.
- Não formatar valor monetário no service novo (`toFixed` na borda) nem devolver
  `Decimal` cru esperando que o front formate: a escala sai do
  `DecimalSerializerInterceptor`. Objeto calculado que devolva `Decimal` precisa ser
  CLASSE com `@ResponseScale` — espalhar em objeto literal perde a declaração.
