# Aloca API

Backend de uma plataforma de gestão financeira pessoal. Une três domínios que
normalmente vivem em ferramentas separadas:

- **Fluxo de caixa** — receitas, despesas, parcelamento, orçamento por categoria.
- **Carteira de investimentos** — ações, BDRs, cripto e renda fixa, com custódia
  por corretora, preço médio correto e eventos corporativos.
- **Inteligência** — rebalanceamento por aporte, projeção patrimonial, Monte Carlo
  e um resumo interpretativo gerado por LLM.

O módulo mais sensível é o **fiscal**: apuração de IR conforme as regras da Receita
Federal brasileira (isenção mensal, day trade x swing trade, tabela regressiva de
renda fixa, DARF).

Projeto solo, hospedado em infraestrutura gratuita (Render + Neon).

O consumidor é o **[`aloca-web`](https://github.com/lbarcelarc/aloca-web)** (Angular),
que hoje cobre as dez áreas do produto: fluxo de caixa, carteira, renda fixa,
carteiras, metas, rebalanceamento, projeção, IR e configurações. O Swagger continua
sendo a documentação viva da superfície e a fonte de verdade dos contratos para quem
for integrar.

---

## Sumário

- [Stack](#stack)
- [Como rodar](#como-rodar)
- [Autenticação](#autenticação)
- [Formato das respostas](#formato-das-respostas)
- [Módulos e endpoints](#módulos-e-endpoints)
- [Regras de negócio](#regras-de-negócio)
- [Banco de dados e migrations](#banco-de-dados-e-migrations)
- [Testes](#testes)
- [Deploy](#deploy)
- [Estado atual e limitações](#estado-atual-e-limitações)
- [Convenções para quem for mexer](#convenções-para-quem-for-mexer)

---

## Stack

| Peça | Escolha | Observação |
| --- | --- | --- |
| Framework | NestJS 11 + TypeScript | módulos por domínio |
| ORM / banco | TypeORM + PostgreSQL (Neon) | `synchronize: false`, migrations explícitas |
| Validação | class-validator + class-transformer | `ValidationPipe` global com `whitelist` e `forbidNonWhitelisted` |
| Dinheiro | **decimal.js** | nunca `number`/`float` |
| Auth | JWT (access + refresh) via `@nestjs/jwt` + Passport, hash com bcrypt | |
| Docs | Swagger em `/api/docs` | obrigatório em todo endpoint novo |
| LLM | Groq (`openai/gpt-oss-20b`) | único provedor, só em `ai-insights` |
| Testes | Jest | 381 testes (5 dependem de banco de teste) |

Exceção documentada ao decimal.js: o Monte Carlo usa `number` nativo por
performance (milhares de trajetórias × centenas de meses). Não é ledger contábil,
é distribuição estatística — a nota está em `projection/`.

---

## Como rodar

### Pré-requisitos

- Node.js **22** (o deploy fixa 22 via `.node-version`; `engines.node` aceita `>=20`)
- Um PostgreSQL acessível (local ou uma branch do Neon)
- Uma chave da Groq (`GROQ_API_KEY`) — sem ela **o serviço não sobe**, é `getOrThrow`
  no boot

### Passo a passo

```bash
git clone <repo> && cd aloca-api
npm ci

cp .env.example .env
# preencha DATABASE_URL, os dois segredos de JWT e GROQ_API_KEY

npm run migration:run     # aplica as 10 migrations
npm run start:dev         # http://localhost:3000
```

Documentação interativa: **http://localhost:3000/api/docs**
(fora de produção o Swagger é aberto por default).

### Variáveis de ambiente

| Variável | Obrigatória | Para quê |
| --- | --- | --- |
| `DATABASE_URL` | sim | Conexão com o Postgres. Em Neon, com `sslmode=require`. Ausente = boot morre com erro explícito |
| `JWT_ACCESS_SECRET` | sim | Assina o access token |
| `JWT_REFRESH_SECRET` | sim | Assina o refresh token — **precisa ser diferente** do de access |
| `JWT_ACCESS_EXPIRES_IN` | sim | Ex.: `15m`. Lido dentro do método: esquecer não quebra o boot, quebra o **primeiro login** com 500 |
| `JWT_REFRESH_EXPIRES_IN` | sim | Ex.: `30d`. Mesma armadilha |
| `GROQ_API_KEY` | sim | LLM do `ai-insights`. `getOrThrow` no boot |
| `PORT` | não | Default `3000`. Em produção é injetada pela plataforma |
| `NODE_ENV` | não | `production` desliga o `logging` do TypeORM e ativa o modo restrito de CORS/Swagger |
| `CORS_ORIGIN` | não | Origens do front separadas por vírgula. **Ausente em produção = nenhuma origem cross-site aceita** (`origin: false`), nunca `*` |
| `SWAGGER_ENABLED` | não | Em produção o default é FECHADO; só a string exata `true` abre (`1`/`yes`/`TRUE` não abrem) |
| `TEST_DATABASE_URL` | não | Habilita os 5 testes de constraint de banco (ver [Testes](#testes)) |
| `DATABASE_SSL_REJECT_UNAUTHORIZED` | não | Escotilha de emergência, **não definir** — ver `common/database/postgres-ssl.ts` |

Nunca commitar `.env`, chaves ou connection string.

### Scripts

| Script | O que faz |
| --- | --- |
| `npm run start:dev` | Nest em watch mode |
| `npm run build` | Compila para `dist/` |
| `npm run start:prod` | `node dist/main` |
| `npm test` | Suíte unitária |
| `npm run test:cov` | Cobertura |
| `npm run lint` / `npm run format` | ESLint (com `--fix`) / Prettier |
| `npm run migration:run` | Aplica migrations (dev, via `ts-node` contra `src/`) |
| `npm run migration:generate -- src/common/database/migrations/NomeDaMigration` | Gera migration a partir do diff das entities |
| `npm run migration:revert` | Reverte a última |
| `npm run migration:run:prod` / `migration:show:prod` | Mesmas operações a partir de `dist/`, sem `ts-node` |
| `npm run start:render` | `migration:run:prod && start:prod` — o start de produção |
| `npm run lock:regen` / `lock:verify` | Regenera/valida o `package-lock.json` com npm 10 (ver [Deploy](#deploy)) |

---

## Autenticação

E-mail e senha, com par de tokens JWT. Todas as rotas exigem
`Authorization: Bearer <accessToken>`, exceto `GET /`, `GET /health` e as rotas
públicas de `/auth` (register, login, refresh, logout).

| Método | Rota | O que faz |
| --- | --- | --- |
| `POST` | `/auth/register` | Cadastra e já devolve o par de tokens |
| `POST` | `/auth/login` | Autentica e devolve o par |
| `POST` | `/auth/refresh` | Rotaciona o par a partir de um refresh token válido |
| `POST` | `/auth/logout` | Revoga um refresh token |
| `POST` | `/auth/change-password` | Troca a senha do usuário autenticado |
| `GET` | `/users/me` | Perfil do usuário autenticado |
| `PATCH` | `/users/me` | Edita nome e fuso horário |

**A troca de senha exige a senha atual**, mesmo com o usuário já autenticado:
access token roubado não pode virar troca de senha. Ela **revoga todos os refresh
tokens** do usuário e devolve um par novo — quem trocou a senha continua logado
neste dispositivo, e as outras sessões caem no próximo refresh. A revogação
acontece antes da emissão, senão o par recém-criado nasceria revogado junto.

`PATCH /users/me` aceita `name` e `timezone` (IANA, validado contra a lista do
runtime). **`baseCurrency` está fora de propósito**: não é campo de formatação, é
a moeda em que o ledger inteiro está denominado — mudá-la sem tabela de câmbio
reinterpretaria todo o histórico.

**Todo JWT emitido carrega um `jti` único** (`AuthService.issueTokenPair`). Sem ele
o payload seria só `{ sub, email, iat, exp }`, e `iat`/`exp` têm granularidade de
segundo: dois tokens do mesmo usuário emitidos no mesmo segundo saíam
byte-idênticos e o refresh batia na unique `uq_refresh_tokens_token_hash`,
devolvendo 500. Aconteceu em produção; está coberto por
`auth/auth.service.spec.ts`. O campo é opcional no payload lido
(`strategies/jwt.strategy.ts`), então tokens antigos seguem válidos até expirar.

O refresh token é guardado **em hash**, nunca em claro.

---

## Formato das respostas

Todo valor numérico monetário sai como **string com escala fixa**, resolvida pelo
`DecimalSerializerInterceptor` global:

| Tipo de valor | Casas | Exemplo |
| --- | --- | --- |
| Dinheiro | 2 | `"1500.00"` |
| Quantidade e preço unitário | 8 | `"12.34567890"` |
| Taxa / percentual | 4 | `"110.5000"` |

A escala é resolvida nesta ordem: decorator `@ResponseScale` (para objeto
calculado) → `scale` da coluna da entity → 2 casas (default de dinheiro).

Isso não é cosmético. Como é o mesmo `toFixed(scale)` usado na gravação, e o
arredondamento do decimal.js é o do `numeric` do Postgres, **a resposta é igual à
linha gravada por construção** — antes disso um resgate podia responder
`6711.228402754947482` para uma coluna que guardou `6711.23`. A ressalva completa
(um `DEFAULT` ou trigger futuro que altere valor gravado escaparia disso) está no
docblock do interceptor.

Consequência prática para quem escreve código novo: **não formatar dinheiro no
service** (`toFixed` na borda) e não devolver `Decimal` cru esperando que o front
formate. Objeto calculado que devolva `Decimal` precisa ser **classe** com
`@ResponseScale` — objeto literal perde a declaração.

Erros seguem o padrão do Nest: `400` de validação (com a lista de mensagens do
class-validator), `401`, `404`, `409` para conflito de invariante.

---

## Módulos e endpoints

```
src/
├── auth/            # JWT, refresh token, guards
├── users/           # cadastro, perfil
├── transactions/    # fluxo de caixa, parcelas, categorias
├── budgets/         # orçamento por categoria
├── goals/           # metas financeiras
├── audit/           # log de alteração das entities que afetam cálculo
├── wallets/         # carteiras (potes) e atribuição de posições
├── assets/          # cadastro de ativos (ticker, classe, moeda)
├── custodians/      # corretoras/custodiantes
├── operations/      # compra/venda, eventos corporativos
├── portfolio/       # preço médio, custódia
├── patrimony/       # leitura consolidada do patrimônio (serviço interno)
├── fixed-income/    # CDB/LCI/LCA, IOF, IR regressivo, resgate
├── tax/             # apuração de IR — módulo mais delicado do projeto
├── rebalance/       # motor de recomendação de compra
├── projection/      # juros compostos + Monte Carlo
├── ai-insights/     # integração com LLM (Groq)
├── dashboard/       # agregador da tela Início (único módulo por tela, não por domínio)
├── market-data/     # cotações (placeholder — ver Limitações)
└── common/          # config/ (CORS, Swagger), serialization/ (escala fixa),
                     # database/ (SSL, data-source, migrations), repositories/
```

### Serviço

| Método | Rota | O que faz |
| --- | --- | --- |
| `GET` | `/` | Identificação do serviço e caminho da documentação |
| `GET` | `/health` | Health check — **não consulta o banco**, de propósito |

### Fluxo de caixa — `transactions`, `budgets`

| Método | Rota | O que faz |
| --- | --- | --- |
| `POST` | `/categories` | Cria categoria de receita (`INCOME`) ou despesa (`EXPENSE`) |
| `GET` | `/categories` · `/categories/:id` | Lista / busca |
| `PATCH` | `/categories/:id` | Atualiza nome, cor ou ícone |
| `DELETE` | `/categories/:id` | Soft delete |
| `POST` | `/transactions` | Cria transação, opcionalmente parcelada |
| `GET` | `/transactions` | Lista com filtros `month`, `status`, `type`, `categoryId` |
| `GET` | `/transactions/summary?month=` | Totais do mês por tipo e status, mais o saldo, **agregados no banco** |
| `GET` | `/transactions/:id` | Busca |
| `PATCH` | `/transactions/:id` | Edita uma única transação/parcela |
| `PATCH` | `/transactions/:id/series` | Edita em lote a parcela indicada **e as futuras** da mesma série |
| `PATCH` | `/transactions/:id/pay` | Marca `PENDING` como `PAID` |
| `PATCH` | `/transactions/:id/cancel` | Cancela |
| `DELETE` | `/transactions/:id` | Soft delete |
| `POST` | `/budgets` | Cria ou atualiza o orçamento de uma categoria num mês |
| `GET` | `/budgets?month=YYYY-MM` | Lista os orçamentos do mês **com o gasto real já agregado** |
| `DELETE` | `/budgets/:id` | Remove |

### Carteira — `assets`, `custodians`, `operations`, `portfolio`, `wallets`

| Método | Rota | O que faz |
| --- | --- | --- |
| `POST` `GET` `PATCH` `DELETE` | `/assets` | Ativos: `ACAO`, `BDR`, `CRIPTO`, `RENDA_FIXA`. `ticker` e `class` são imutáveis; o `PATCH` só altera nome e moeda |
| `POST` `GET` `PATCH` `DELETE` | `/custodians` | Corretoras/custodiantes |
| `POST` | `/operations` | Registra `BUY`, `SELL`, `SPLIT`, `REVERSE_SPLIT`, `BONUS`, `DIVIDEND`, `JCP` |
| `GET` | `/operations` | Lista com filtros `assetId`, `custodianId`, `walletId`, `type` |
| `GET` `DELETE` | `/operations/:id` | Busca / soft delete |
| `GET` | `/portfolio/positions` | Posições consolidadas (quantidade + preço médio). `includeZero` traz as zeradas |
| `GET` | `/portfolio/positions/:assetId/:custodianId` | Posição de um ativo numa corretora específica |
| `POST` `GET` `PATCH` `DELETE` | `/wallets` | Carteiras (potes) |
| `GET` | `/wallets/assignments?walletId=` | Posições (ativo + custodiante) atribuídas a carteiras |
| `POST` | `/wallets/transfer-position` | Transfere uma posição **inteira** para outra carteira |

### Renda fixa — `fixed-income`

| Método | Rota | O que faz |
| --- | --- | --- |
| `POST` | `/fixed-income/applications` | Cadastra CDB/LCI/LCA, indexado a `CDI`, `IPCA` ou `PREFIXADO` |
| `GET` | `/fixed-income/applications` · `/:id` | Lista / busca |
| `POST` | `/fixed-income/applications/:id/simulate-redemption` | Simula o resgate numa data — **não persiste nada** |
| `POST` | `/fixed-income/applications/:id/redeem` | Resgata (total ou parcial), calculando IOF e IR |
| `POST` | `/fixed-income/applications/:id/transfer-wallet` | Move a aplicação para outra carteira |
| `DELETE` | `/fixed-income/applications/:id` | Soft delete de aplicação ainda não resgatada |

O cálculo do resgate encadeia: rendimento bruto → IOF (tabela regressiva dos
primeiros 30 dias) → base do IR (rendimento já líquido de IOF) → IR pela tabela
regressiva → valor líquido. **LCI e LCA são isentas de IOF e IR.**

Tabela regressiva de IR por dias corridos entre aplicação e resgate:
`≤180` → 22,5% · `≤360` → 20% · `≤720` → 17,5% · `>720` → 15%.

### Fiscal — `tax`

| Método | Rota | O que faz |
| --- | --- | --- |
| `GET` | `/tax/assessments/:year/:month` | Apuração (ações/BDR e cripto) de um mês |
| `GET` | `/tax/assessments/:year` | Apuração de todos os meses do ano |
| `GET` | `/tax/report/monthly?year=&month=` | Relatório consolidado do mês: ações + cripto + resgates de renda fixa, com a data-limite do DARF |
| `GET` | `/tax/report/annual?year=` | Totais anuais por classe fiscal (inclusive prejuízo remanescente) + os 12 meses detalhados |
| `GET` | `/tax/report/annual/csv?year=` | Exporta o anual em CSV, uma linha por evento tributável |

### Tela Início — `dashboard`

| Método | Rota | O que faz |
| --- | --- | --- |
| `GET` | `/dashboard/summary` | Patrimônio total, composição por classe e o fiscal do mês anterior. Sem LLM, sem token gasto |

Este é o **único módulo organizado por tela, e não por domínio** — e é exceção
deliberada, não desorganização a corrigir: ele existe para dar ao dashboard do
`aloca-web` uma fonte única, no lugar de fazer o front juntar três chamadas e somar
dinheiro. A regra que mantém isso saudável: aqui **não se calcula nada**; o módulo só
compõe resultados prontos de `patrimony` e `tax`. Cálculo novo pertence ao módulo do
domínio.

A resposta é **plana** — o invólucro `data` de `GET /ai-insights/summary` existia só
para separar os números do irmão `insight`, e aqui não há irmão. `taxLastMonth` volta
`null` quando a apuração do mês anterior falha: a primeira tela do app não pode ficar
em branco porque o relatório fiscal explodiu.

**Não traz alerta de concentração.** O alerta era `percentualAtual − targetPercentage`,
definido em relação a uma meta de alocação — sem metas não há o que calcular, então o
endpoint nasceu sem ele em vez de nascer acoplado ao `rebalance`. Uma versão sem alvo
("classe acima de X% do patrimônio") é possível, mas escolher o threshold é decisão de
produto e fica para quando o uso com dado real disser qual é o número.

### Inteligência — `rebalance`, `projection`, `ai-insights`, `goals`

| Método | Rota | O que faz |
| --- | --- | --- |
| `POST` `GET` `PATCH` `DELETE` | `/rebalance/targets` | Metas de alocação, por ativo específico **ou** por classe |
| `POST` | `/rebalance/simulate` | Simula um novo aporte contra as metas e devolve as compras recomendadas |
| `GET` | `/projection/simulate` | Juros compostos: `monthlyContribution`, `annualReturnRate`, `months` |
| `GET` | `/projection/monte-carlo` | Percentis 10/50/90: `monthlyContribution`, `expectedReturnRate`, `volatility`, `months`, `scenarios` (100–5000, default 1000) |
| `GET` | `/ai-insights/summary` | Resumo numérico de patrimônio, rebalanceamento e fiscal. `includeInsight=true` acrescenta o texto do LLM. Os números saem agora por `GET /dashboard/summary` |
| `POST` `GET` `PATCH` `DELETE` | `/goals` | Metas financeiras, com progresso calculado na leitura |
| `PATCH` | `/goals/:id/cancel` · `/goals/:id/reopen` | Cancela / reabre |

Retorno esperado e volatilidade do Monte Carlo são **input manual** nesta fase —
não há histórico suficiente no banco para estimá-los.

**O texto do LLM é opcional e não sai por default.** `GET /ai-insights/summary`
devolve só os números (~200 ms, zero token); com `includeInsight=true` a resposta
ganha a chave `insight` e custa uma chamada ao Groq. Quem abre um dashboard não
necessariamente quer ler interpretação — e a mesma resposta traz os números que o
texto comenta, para que a frase "isto resume o que você já viu" continue verdadeira.
Se a geração falhar, a resposta volta sem a chave: os números não dependem dela.

### Auditoria — `audit`

| Método | Rota | O que faz |
| --- | --- | --- |
| `GET` | `/audit-logs?entityName=&entityId=&page=&limit=` | Histórico de alterações de um registro |

`entityName` só aceita entity auditada: `Operation`, `FixedIncomeApplication`,
`Transaction`, `PositionWalletAssignment`, `Goal`.

---

## Regras de negócio

Esta seção é o núcleo do projeto. Boa parte do que está aqui parece detalhe e não
é — mudar qualquer item destes muda um número que alguém vai declarar à Receita.

### Multi-tenant

Todo repositório/query filtra automaticamente por `userId`. Multi-tenant desde a
base, não por filtro manual esquecível em cada endpoint.

### Transações e parcelas

- Transação/parcela já paga **não muda de valor** se a categoria for renomeada ou
  excluída — o nome da categoria é guardado como snapshot no momento do lançamento.
- Parcelamento gera N registros vinculados por `parentTransactionId`, um por
  competência mensal. Edição em lote (`PATCH /transactions/:id/series`) só afeta
  parcelas **futuras**.

### Custódia e preço médio

- Preço médio só muda em **compra** ou em **evento corporativo que altera custo por
  cota** (bonificação). **Venda nunca altera o preço médio** das cotas remanescentes.
- Venda acima da custódia disponível **naquela corretora específica** é bloqueada —
  nunca no agregado entre corretoras.
- Desdobramento, grupamento e bonificação são tipos de evento próprios, distintos de
  compra: **não contam como aporte novo** no cálculo de capacidade de aporte.

### Fiscal

- **Isenção de R$ 20 mil/mês** em vendas de ações e **R$ 35 mil/mês** em cripto,
  apurada sobre o **total de vendas do mês**, nunca por operação individual.
- Prejuízo em uma classe de ativo **não compensa** lucro em outra: cripto e
  ações/BDR são classes fiscais separadas. Prejuízo remanescente é carregado para o
  mês seguinte dentro da mesma classe.
- Compra e venda do mesmo ativo no mesmo dia é sinalizada automaticamente como
  **day trade** (20%) e tratada em saldo separado do **swing trade** (15%). Cripto
  não distingue day/swing (modalidade `UNIFIED`, 15%).
- Ações e BDRs são a mesma classe fiscal.

### Carteiras (wallets)

Carteira é o eixo **organizacional**; custodiante é o eixo **factual**. São
ortogonais.

- Carteira **nunca** entra em cálculo fiscal nem em validação de custódia. Há
  comentários explicando isso em `wallets/entities/wallet.entity.ts`,
  `operations/utils/position-calculator.util.ts`, `tax/tax.service.ts` e
  `tax/utils/day-trade.util.ts` — **não são omissões a corrigir**.
- Um par (`assetId`, `custodianId`) pertence a **exatamente uma** carteira —
  garantido por unique index em `position_wallet_assignments`, não por disciplina de
  código. É esse invariante que permite `tax` e `position-calculator` ignorarem
  `walletId` por completo.
- Preço médio jamais é segregado por carteira. Filtrar por carteira seleciona
  posições inteiras, nunca reparte uma posição por dentro.
- Transferir posição entre carteiras é troca de rótulo: uma linha alterada, nenhuma
  operação criada, **nenhum evento tributável**.
- Apagar carteira com conteúdo é recusado (nunca move patrimônio silenciosamente);
  a carteira **Principal** não é removível e nasce junto com a conta, na mesma
  transação do cadastro.
- Renda fixa leva `walletId` direto na linha, porque a aplicação é indivisível.
- `AllocationTarget` segue no nível do usuário — meta de alocação por carteira ficou
  de fora de propósito.

### Metas (goals)

- A meta **lê** o valor acumulado de uma fonte (`PATRIMONIO_TOTAL`, `CLASSE_ATIVO`,
  `CUSTODIANTE`, `CARTEIRA` via `PatrimonyService`, ou `MANUAL` para dinheiro não
  modelado) — nunca por relançamento manual de aporte.
- `EM_ANDAMENTO → ATINGIDA` é promovido na própria leitura e **congela**
  `achievedAt` e `achievedAmount`. Meta atingida não consulta mais a fonte, então
  nunca "desatinge" por oscilação de mercado.

### Auditoria (audit)

Escopo deliberadamente estreito: registrar mudança em dado que afeta cálculo
financeiro, para responder "o que aconteceu com esse registro" quando um número
parecer errado. **Não é compliance.**

- Captura por `EntitySubscriberInterface`, não por chamada em cada service —
  garantia estrutural.
- O log **não** é gravado na transação de negócio: o subscriber enfileira no
  `queryRunner` e grava em `afterTransactionCommit`, por outra conexão. No Postgres
  um insert que falha aborta a transação inteira, então engolir o erro dentro dela
  não protegeria o commit do negócio. É isso que torna cumprível o requisito
  "auditoria nunca derruba a operação principal".
- **Consequência direta:** excluir registro auditado tem que ser
  `softRemove(entity)` / `remove(entity)`. `softDelete({ id })` e `delete({ id })`
  por critério **não emitem evento de entity** e passariam batido.
- `UPDATE` registra só os campos que mudaram; `CREATE` e `DELETE` registram o
  registro inteiro. Diff vazio não gera linha.
- Valor monetário no `changes` é string (`Decimal.toString()`), nunca número — jsonb
  com float perderia exatidão, o oposto do ponto de existir auditoria.
- Nunca registra dado sensível: além de `User` e `RefreshToken` estarem fora da
  allow-list, campos com `password`/`token`/`secret`/`hash`/`salt` no nome são
  barrados no diff (`audit/utils/audit-diff.util.ts`).
- Não existe `actorUserId` — exigiria contexto de request e não faz sentido com
  usuário único.

Fora da allow-list, de propósito: cadastros de apoio (`Asset`, `Custodian`,
`Category`, `Wallet`), `TaxMonthlyAssessment` (cache derivado, reescrito a cada
consulta do relatório) e `AllocationTarget` (recomendação recalculada do alvo
atual).

### Rebalanceamento

- Soma o novo aporte ao patrimônio total atual **antes** de aplicar as
  porcentagens-alvo.
- O motor só sugere **compras** — nunca gera sugestão de venda automática. Venda é
  evento tributável e exige decisão explícita do usuário.
- Meta de alocação duplicada (mesma classe, ou mesmo ativo) responde **409 com a
  mensagem dizendo qual meta já existe**. Antes vazava como 500: a violação da
  unique subia como erro genérico, e quem chamava a API direto via "erro de
  servidor" onde havia conflito de invariante. A checagem explícita cobre o caso
  comum, e o handler de unique cobre a corrida entre duas requisições.

### Infraestrutura

- **Stateless**: nenhuma sessão ou arquivo temporário na memória do processo Node —
  tudo em PostgreSQL (ou Redis, quando existir).
- CRON depende de trigger externo batendo num endpoint HTTP, já que o serviço pode
  hibernar por inatividade no free tier.
- O front-end nunca deve acessar API de cotação externa diretamente: toda cotação
  passa pelo backend e é cacheada antes de ser servida.

---

## Banco de dados e migrations

`synchronize: false` — o schema só muda por migration, que fica em
`src/common/database/migrations/`. São 10 hoje, da fundação à auditoria:

```
InitialSchema · Phase2Portfolio · Phase3aTax · Phase3bCrypto · Phase3cFixedIncome
Phase4Rebalance · Phase6aGoals · Phase6bWallets · Phase6bGoalsWalletSource
Phase6cAuditLog
```

Conferir o estado real antes de assumir qualquer coisa:

```bash
npm run typeorm -- migration:show
```

Entities principais: `User`, `RefreshToken`, `Category`, `Transaction`, `Budget`,
`Goal`, `Wallet`, `PositionWalletAssignment`, `Asset`, `Custodian`, `Operation`,
`FixedIncomeApplication`, `AllocationTarget`, `TaxMonthlyAssessment`, `AuditLog`.

Boa parte dos invariantes está no **banco**, não no código: unique parcial de
categoria por usuário, unique de ativo por (usuário, ticker, classe), unique de
apuração por (usuário, mês, classe, modalidade) e a unique que garante uma carteira
por par (ativo, custodiante).

---

## Testes

```bash
npm test          # 376 passando + 5 skipped
npm run test:cov  # com cobertura
```

Os 5 skipped são testes de **constraint de banco**
(`wallets/wallet-constraints.spec.ts`): eles só rodam com `TEST_DATABASE_URL`
definido, porque exercitam o índice único direto no Postgres — o invariante que o
código depende que exista. Sem a variável a suíte reporta 376 passando e 5 skipped;
com ela, 381 passando.

Regra do projeto: **todo cálculo financeiro** (preço médio, apuração de IR,
rebalanceamento, resgate, projeção) precisa de teste unitário cobrindo os edge cases
da regra de negócio correspondente.

---

## Deploy

Render (web service, free tier) + Neon (Postgres). A configuração está versionada em
**`render.yaml`** (Blueprint) para não depender de campo digitado no painel.

> Ressalva: serviço criado à mão **não** passa a seguir o arquivo. Ou se cria via
> "New > Blueprint", ou se copiam os valores para os campos.

| Campo | Valor |
| --- | --- |
| Root directory | `.` |
| Build command | `npm ci --include=dev && npm run build` |
| Start command | `npm run start:render` |
| Health check path | `/health` |

Node fixado em duas frentes: `.node-version` (`22`, que é o que o Render lê) e
`engines.node` (`>=20`, que documenta o piso sem travar o desenvolvimento local).

**`--include=dev` não é detalhe.** Com `NODE_ENV=production` definida — e ela precisa
estar —, `npm ci` pularia as devDependencies, e `nest build` é `@nestjs/cli`, que é
dev. Sem a flag o build quebra antes de existir `dist/`.

**A migration roda no start, não no build.** No free tier o serviço hiberna por
inatividade e sobe sozinho de novo; se a migration rodasse só no build, um restart
por hibernação traria o processo de pé contra um schema possivelmente desatualizado.
`migration:run` é idempotente, então repetir a cada boot custa uma consulta.
Contrapartida assumida: migration quebrada em produção derruba o serviço inteiro —
o que é preferível a servir a API contra um schema errado.

### Decisões do código de deploy

- **Host `0.0.0.0` explícito** no `listen`. O default do Express já faz isso, mas
  ligado só no loopback o roteador do Render veria a porta fechada — deploy não deve
  depender de default implícito.
- **SSL com verificação de certificado ligada** (era `rejectUnauthorized: false`).
  A cadeia do Neon valida contra o CA store do Node, sem certificado extra. A
  configuração vive num lugar só (`postgresSslOptions`), usada pela aplicação e pelo
  CLI de migration.
- **`/health` não consulta o banco**, de propósito: health check dependente do
  Postgres transforma indisponibilidade momentânea do Neon em reinício em loop.
  Serve também de alvo para o wake-up externo que vai tirar o serviço da hibernação.
- **Swagger fechado por default em produção** — expor a superfície da API tem que ser
  ato deliberado, não omissão.

### Quando o build falha com `npm error code EUSAGE`

O `npm ci` imprime o texto de ajuda **inteiro** depois de qualquer erro de uso, e
esse rodapé é idêntico para todas as causas. Ler o fim do log não diagnostica nada:
**a causa está nas 4 primeiras linhas**, logo após `npm error code EUSAGE`.

| Primeira linha | Causa real |
| --- | --- |
| `The npm ci command can only install with an existing package-lock.json…` | O npm rodou onde o lock não está — quase sempre Root Directory apontando para subpasta |
| `…are in sync` + `Missing: X from lock file` | Lock dessincronizado: `npm install` e commitar o lock |
| A mesma da primeira, com `--include dev` no comando | Espaço em vez de `=`: o npm lê `dev` como nome de pacote |
| `Missing: @emnapi/... from lock file` | Lock gerado por major de npm diferente da do deploy — ver abaixo |

### O lock precisa ser gerado com npm 10

O `.node-version` fixa Node 22, que traz **npm 10**; máquinas de desenvolvimento em
Node 25 usam **npm 11**. As duas majors montam árvores diferentes para dependências
opcionais aninhadas: o npm 11 deixa `@emnapi/*` aninhado sob
`@unrs/resolver-binding-wasm32-wasi`, enquanto o npm 10 também espera as entradas
içadas na raiz. Lock gerado pelo npm 11 não tem essas entradas; o npm 10 pede e
falha. A cadeia é toda de desenvolvimento
(`jest → jest-resolve → unrs-resolver → @unrs/... → @emnapi/*`), e resolvê-la na
origem exigiria trocar o Jest.

**Regra: mexeu em dependência, regenere e verifique o lock com a major do deploy.**

```bash
npm run lock:regen    # npx npm@10 install --package-lock-only
npm run lock:verify   # npx npm@10 ci --dry-run --os=linux --cpu=x64
```

`lock:verify` reproduz o ambiente do Render e falha localmente em segundos, em vez
de falhar no deploy. O lock gerado pelo npm 10 funciona nas quatro combinações
(npm 10 e 11, macOS e Linux); o contrário não é verdade.

---

## Estado atual e limitações

Fases 1 a 6g concluídas: fundação, carteira, fiscal completo, rebalanceamento,
projeção + Monte Carlo + AI Insights, metas, carteiras, auditoria, consistência de
resposta, deploy, edição de perfil e troca de senha.

O `aloca-web` consome a API inteira e está publicado. A API deixou de ser um
serviço sem cliente.

O que **não** existe ainda, e é bom saber antes de procurar:

- **`market-data` é um módulo vazio.** O CRON de cotação com fila (BullMQ) e o cache
  em Redis estão desenhados nas convenções, mas ainda não implementados — não há
  dependência de Redis/BullMQ no `package.json`. Preço de mercado hoje não é buscado
  automaticamente.
- **Nenhuma infraestrutura de e-mail ou notificação** (nem dependência, nem stub).
  Notificações (6f) estão fora de escopo por ora: desproporcional para uso pessoal.
- **Auditoria cobre só as 5 entities da allow-list.** Cadastro de apoio e alteração
  de alvo de alocação não têm histórico.
- **Excluir a conta não existe.** Não é só um endpoint: envolve decidir o destino
  do ledger e do log de auditoria. Encerrar todas as sessões a partir da interface
  também não existe — `logout` revoga um refresh token, e o access token segue
  válido até expirar, que é o comportamento normal de JWT stateless.
- **Recuperação de senha por e-mail não existe**, e depende da infraestrutura de
  e-mail que também não existe. Trocar a senha estando logado, sim
  (`POST /auth/change-password`).
- **A API rodou ponta a ponta apenas com dado sintético** (dois smoke tests HTTP
  contra o Neon, ao fim das fases 6c e 6d, cobrindo o fluxo inteiro com limpeza ao
  final). Foi isso que revelou os defeitos de serialização corrigidos na 6d. O banco
  de produção segue vazio; o confronto das regras fiscais com dado real (evento
  corporativo, venda com prejuízo, mês acima da isenção, resgate parcial) é o
  próximo passo.

### DÍVIDA ABERTA — fechar o Swagger em produção

`SWAGGER_ENABLED=true` está definida no Render **de propósito e em caráter
temporário**: enquanto não havia front-end, a documentação interativa era a única
forma de cadastrar a carteira real. Os endpoints seguem protegidos por JWT, mas a
superfície da API está pública. Cada boot em produção emite um aviso no log
lembrando disso.

**O gatilho já foi atingido.** O `aloca-web` cobre o cadastro de transações,
operações e aplicações de renda fixa, então a justificativa temporária caiu: o
Swagger em produção agora é só superfície exposta sem contrapartida. A ação é
apagar `SWAGGER_ENABLED` no painel do Render — o default fechado volta a valer
sozinho, sem deploy de código.

---

## Convenções para quem for mexer

**Faça:**

- Documente todo endpoint novo no Swagger (`@ApiOperation`, `@ApiOkResponse`).
- Valide toda rota de escrita com DTO + class-validator.
- Use `Decimal` (ou inteiro em centavos) para qualquer valor monetário.
- Escreva teste unitário para todo cálculo financeiro novo, cobrindo os edge cases
  da regra.
- Ao excluir registro auditado, use `softRemove(entity)` / `remove(entity)`.
- Regenere o lock com `npm run lock:regen` sempre que mexer em dependência.

**Não faça:**

- Não use `number`/`float` para dinheiro.
- Não deixe o LLM do `ai-insights` calcular números — ele recebe dados já calculados
  pelo backend em JSON estruturado e escreve apenas texto interpretativo.
- Não implemente venda automática no rebalanceamento.
- Não misture apuração fiscal entre classes de ativo diferentes.
- Não faça carteira entrar em cálculo fiscal ou em validação de custódia.
- Não grave log de auditoria dentro da transação de negócio.
- Não formate valor monetário no service (`toFixed` na borda) nem devolva `Decimal`
  cru esperando que o front formate.
- Não commite `.env`, chaves de API ou connection strings.
