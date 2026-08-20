# Aloca API

Backend de uma plataforma de gestão financeira pessoal. Une três domínios que
normalmente vivem em ferramentas separadas:

- **Fluxo de caixa** — receitas, despesas, parcelamento, orçamento por categoria.
- **Carteira de investimentos** — ações, BDRs, cripto e renda fixa, com custódia
  por corretora, preço médio correto e eventos corporativos.
- **Projeção** — patrimônio futuro por juros compostos, com a premissa de retorno
  informada pelo usuário e sempre visível ao lado do resultado.

O módulo mais sensível é o **fiscal**: apuração de IR conforme as regras da Receita
Federal brasileira (isenção mensal, day trade x swing trade, tabela regressiva de
renda fixa, DARF).

Projeto solo, hospedado em infraestrutura gratuita (Render + Neon).

O consumidor é o **[`aloca-web`](https://github.com/lbarcelarc/aloca-web)** (Angular),
que hoje cobre as áreas do produto: fluxo de caixa, carteira, renda fixa, projeção,
IR e configurações. O Swagger é a documentação viva da superfície e a fonte de
verdade dos contratos — em desenvolvimento; em produção ele está fechado (ver
Deploy).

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
| Testes | Jest | 351 testes (5 dependem de banco de teste) |

Não há exceção ao decimal.js: **nenhum cálculo usa ponto flutuante**. A única que
existia era o Monte Carlo, que usava `number` nativo por performance, e saiu com a
remoção da feature.

---

## Como rodar

### Pré-requisitos

- Node.js **22** (o deploy fixa 22 via `.node-version`; `engines.node` aceita `>=20`)
- Um PostgreSQL acessível (local ou uma branch do Neon)

### Passo a passo

```bash
git clone <repo> && cd aloca-api
npm ci

cp .env.example .env
# preencha DATABASE_URL e os dois segredos de JWT

npm run migration:run     # aplica as migrations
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
| `PORT` | não | Default `3000`. Em produção é injetada pela plataforma |
| `NODE_ENV` | não | `production` desliga o `logging` do TypeORM e ativa o modo restrito de CORS/Swagger |
| `CORS_ORIGIN` | não | Origens do front separadas por vírgula. **Ausente em produção = nenhuma origem cross-site aceita** (`origin: false`), nunca `*` |
| `SWAGGER_ENABLED` | não | Em produção o default é FECHADO; só a string exata `true` abre (`1`/`yes`/`TRUE` não abrem). **Não está definida no Render** — ver Deploy |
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
| `npm run lock:regen` / `lock:verify` | Regenera/valida o `package-lock.json` com npm 10 — depois de instalar **ou desinstalar** dependência (ver [Deploy](#deploy)) |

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
├── assets/          # cadastro de ativos (ticker, classe, moeda)
├── custodians/      # corretoras/custodiantes
├── operations/      # compra/venda, eventos corporativos
├── portfolio/       # preço médio, custódia
├── patrimony/       # leitura consolidada do patrimônio (serviço interno)
├── fixed-income/    # CDB/LCI/LCA, IOF, IR regressivo, resgate
├── tax/             # apuração de IR — módulo mais delicado do projeto
├── projection/      # juros compostos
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

### Carteira — `assets`, `custodians`, `operations`, `portfolio`

| Método | Rota | O que faz |
| --- | --- | --- |
| `POST` `GET` `PATCH` `DELETE` | `/assets` | Ativos: `ACAO`, `BDR`, `CRIPTO`, `RENDA_FIXA`. `ticker` e `class` são imutáveis; o `PATCH` só altera nome e moeda |
| `POST` `GET` `PATCH` `DELETE` | `/custodians` | Corretoras/custodiantes |
| `POST` | `/operations` | Registra `BUY`, `SELL`, `SPLIT`, `REVERSE_SPLIT`, `BONUS`, `DIVIDEND`, `JCP` |
| `GET` | `/operations` | Lista com filtros `assetId`, `custodianId`, `type` |
| `GET` `DELETE` | `/operations/:id` | Busca / soft delete |
| `GET` | `/portfolio/positions` | Posições consolidadas (quantidade + preço médio). `includeZero` traz as zeradas |
| `GET` | `/portfolio/positions/:assetId/:custodianId` | Posição de um ativo numa corretora específica |

### Renda fixa — `fixed-income`

| Método | Rota | O que faz |
| --- | --- | --- |
| `POST` | `/fixed-income/applications` | Cadastra CDB/LCI/LCA, indexado a `CDI`, `IPCA` ou `PREFIXADO` |
| `GET` | `/fixed-income/applications` · `/:id` | Lista / busca |
| `POST` | `/fixed-income/applications/:id/simulate-redemption` | Simula o resgate numa data — **não persiste nada** |
| `POST` | `/fixed-income/applications/:id/redeem` | Resgata (total ou parcial), calculando IOF e IR |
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
definido em relação a uma meta de alocação; o módulo de rebalanceamento foi removido e
não há mais metas contra as quais comparar. Uma versão sem alvo ("classe acima de X% do
patrimônio") é possível, mas escolher o threshold é decisão de produto e fica para
quando o uso com dado real disser qual é o número.

### Planejamento — `projection`

| Método | Rota | O que faz |
| --- | --- | --- |
| `GET` | `/projection/simulate` | Juros compostos: `monthlyContribution`, `annualReturnRate`, `months` |

A taxa de retorno é **input manual** — o sistema não estima retorno a partir de
histórico, e não finge estimar. A projeção devolve a premissa junto da série, para
que ela não fique escondida atrás do gráfico.

**Removidos no Bloco 1, primeiro grupo** (`/rebalance/*`, `/projection/monte-carlo`,
`/ai-insights/summary`, `/audit-logs`): o rebalanceamento aplicava percentuais-alvo
sobre custo de aquisição, sem cotação no sistema, e recomendava compra na direção
errada; o Monte Carlo pedia volatilidade e retorno esperado, que ninguém fora do
mercado sabe informar, e devolvia um funil de aparência precisa; o resumo por LLM
reescrevia em prosa números que a tela já mostrava; e o log de auditoria, em uso
individual, auditava o próprio dono. Os números da tela Início saem por
`GET /dashboard/summary`.

**Removidos no segundo grupo** (`/wallets/*`, `/goals/*`,
`/fixed-income/applications/:id/transfer-wallet`, e o filtro `?walletId=` de
`GET /operations`): earmarking é problema de quem tem patrimônio grande e disperso,
e com poucas posições o pote competia mentalmente com a corretora, que soa parecido
e significa o oposto; meta é motivação, não controle, e a mecânica de fonte
dinâmica, imutabilidade e congelamento existia para resolver problemas que a
própria feature criou. As duas saíram juntas porque `Goal.sourceWalletId` era o
que impedia que duas metas contra o patrimônio total contassem o mesmo real duas
vezes — metas sem carteiras devolveriam o problema de earmarking.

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

### Escrita pela entity carregada

Excluir ou atualizar registro usa `softRemove(entity)` / `remove(entity)` /
`save(entity)`, e não `softDelete({ id })` / `delete({ id })` / `update({ id })`.
Gravar pela entity carregada passa pela validação e pelos hooks de entidade do
TypeORM; a query por critério passa por fora dos dois.

Essa escolha nasceu por causa do log de auditoria, que dependia do evento de
entity para existir. A auditoria foi removida; a escolha ficou, com a razão acima
— não é resíduo a "simplificar" para `update({ id })`.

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
`src/common/database/migrations/`. São 15 hoje, da fundação aos drops do Bloco 1:

```
InitialSchema · Phase2Portfolio · Phase3aTax · Phase3bCrypto · Phase3cFixedIncome
Phase4Rebalance · Phase6aGoals · Phase6bWallets · Phase6bGoalsWalletSource
Phase6cAuditLog · Phase6iCategoriesSeedAndArchive · DropAuditLogs
DropAllocationTargets · DropGoals · DropWallets
```

As migrations que criaram as tabelas removidas continuam no histórico — migration
aplicada não se reescreve. Quem derruba são as quatro do fim, e a ordem entre elas
é obrigatória, não estética:

- `DropAuditLogs` antes de `DropAllocationTargets`: o log auditava
  `AllocationTarget`, e apagar a tabela auditada antes deixaria linhas de log
  apontando para o vazio.
- `DropGoals` antes de `DropWallets`: `goals.sourceWalletId` referencia
  `wallets(id)` com FK RESTRICT.

Dentro de `DropWallets`, a ordem é a mesma lógica uma camada abaixo: primeiro sai
`fixed_income_applications.walletId` (NOT NULL, FK RESTRICT), depois
`position_wallet_assignments`, e só então `wallets`.

Conferir o estado real antes de assumir qualquer coisa:

```bash
npm run typeorm -- migration:show
```

Entities principais: `User`, `RefreshToken`, `Category`, `Transaction`, `Budget`,
`Asset`, `Custodian`, `Operation`, `FixedIncomeApplication`,
`TaxMonthlyAssessment`.

Boa parte dos invariantes está no **banco**, não no código: unique parcial de
categoria por usuário, unique de ativo por (usuário, ticker, classe), unique de
apuração por (usuário, mês, classe, modalidade).

---

## Testes

```bash
npm test          # 273 passando
npm run test:cov  # com cobertura
```

Não há mais teste dependente de banco: os 5 skipped eram as constraints de carteira
(`wallets/wallet-constraints.spec.ts`), que só rodavam com `TEST_DATABASE_URL` e
saíram com a feature. Se voltar a existir invariante garantido só pelo Postgres, o
padrão daquele arquivo é o que se repete.

Regra do projeto: **todo cálculo financeiro** (preço médio, apuração de IR, resgate,
projeção) precisa de teste unitário cobrindo os edge cases da regra de negócio
correspondente.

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

**Regra: qualquer mexida no `package.json` — instalar, desinstalar, subir ou baixar
versão — pede `lock:regen` e `lock:verify` com a major do deploy.** Desinstalar conta:
foi um `npm uninstall groq-sdk` que quebrou o deploy em 20/08/2026, porque remover um
pacote também faz o npm 11 reescrever a árvore inteira do lock, inclusive as
dependências opcionais aninhadas que nada tinham a ver com o pacote removido.

A leitura de que a regra valia só para adição é o que fez ela passar batido. Não
vale: o gatilho é o lock mudar, e ele muda nos dois sentidos.

```bash
npm run lock:regen    # npx npm@10 install --package-lock-only
npm run lock:verify   # npx npm@10 ci --dry-run --os=linux --cpu=x64
```

`lock:verify` reproduz o ambiente do Render e falha localmente em segundos, em vez
de falhar no deploy. O lock gerado pelo npm 10 funciona nas quatro combinações
(npm 10 e 11, macOS e Linux); o contrário não é verdade.

---

## Estado atual e limitações

Fases 1 a 6g concluídas: fundação, carteira, fiscal completo, projeção,
consistência de resposta, deploy, edição de perfil e troca de senha. O
rebalanceamento, o Monte Carlo, a leitura por IA, a auditoria, as carteiras e as
metas nasceram nessas fases e saíram no Bloco 1 de remoções.

O `aloca-web` consome a API inteira e está publicado. A API deixou de ser um
serviço sem cliente.

O que **não** existe ainda, e é bom saber antes de procurar:

- **`market-data` é um módulo vazio.** O CRON de cotação com fila (BullMQ) e o cache
  em Redis estão desenhados nas convenções, mas ainda não implementados — não há
  dependência de Redis/BullMQ no `package.json`. Preço de mercado hoje não é buscado
  automaticamente.
- **Nenhuma infraestrutura de e-mail ou notificação** (nem dependência, nem stub).
  Notificações (6f) estão fora de escopo por ora: desproporcional para uso pessoal.
- **Não há histórico de alterações.** O log de auditoria foi removido no Bloco 1: em
  uso individual, ele auditava o próprio dono. Investigar "o que aconteceu com este
  registro" volta a depender de leitura de código e do estado atual.
- **Excluir a conta não existe.** Com a auditoria fora, caiu o impedimento de FK,
  mas o endpoint continua não existindo e o destino do ledger segue em aberto. Encerrar todas as sessões a partir da interface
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

### Swagger em produção: fechado (dívida encerrada em 19/08/2026)

`SWAGGER_ENABLED=true` ficou definida no Render em caráter temporário, enquanto a
documentação interativa era a única forma de cadastrar dado — não havia front-end.
O gatilho registrado era "quando o `aloca-web` estiver completo", e foi ele que
encerrou a dívida: a variável foi apagada do painel, o default fechado voltou a
valer sozinho e `/api/docs` responde 404 em produção. Conferido no dia e de novo em
20/08/2026.

Fica registrado porque a pergunta volta: **em produção o Swagger só abre se alguém
recriar a variável**, e o default é fechado justamente para que expor a superfície
seja ato deliberado.

---

## Convenções para quem for mexer

**Faça:**

- Documente todo endpoint novo no Swagger (`@ApiOperation`, `@ApiOkResponse`).
- Valide toda rota de escrita com DTO + class-validator.
- Use `Decimal` (ou inteiro em centavos) para qualquer valor monetário.
- Escreva teste unitário para todo cálculo financeiro novo, cobrindo os edge cases
  da regra.
- Ao excluir ou atualizar registro, use `softRemove(entity)` / `remove(entity)` /
  `save(entity)` — validação e hooks de entidade, que a query por critério pula.
- Regenere o lock com `npm run lock:regen` e confira com `npm run lock:verify` a cada
  mexida em dependência — **instalar e desinstalar**, subir e baixar versão.

**Não faça:**

- Não use `number`/`float` para dinheiro.
- Não introduza LLM em caminho de número. O `ai-insights` foi removido; se um dia
  voltar, texto é texto e cálculo é do backend.
- Não misture apuração fiscal entre classes de ativo diferentes.
- Não acrescente eixo nenhum à chave de apuração fiscal ou de preço médio: ela é
  (ativo, custodiante), e rótulo organizacional não entra ali.
- Não formate valor monetário no service (`toFixed` na borda) nem devolva `Decimal`
  cru esperando que o front formate.
- Não commite `.env`, chaves de API ou connection strings.
