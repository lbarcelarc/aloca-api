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

Fases 1 a 6b completas e pushadas em `origin/main`: fundação (auth e-mail/senha,
transações, orçamento), carteira (assets/custodians/operations/portfolio), fiscal
completo (ações, cripto, renda fixa, relatório consolidado), rebalanceamento, projeção
patrimonial + Monte Carlo + AI Insights, metas financeiras (6a), carteiras (6b).

289 testes: 284 unitários passando + 5 de constraint de banco, estes últimos só com
`TEST_DATABASE_URL` definido (ver `wallets/wallet-constraints.spec.ts`) — sem ele, a
suíte reporta 284 passando e 5 skipped.

Schema do Neon em dia: 10 de 10 migrations aplicadas, a última sendo
`Phase6cAuditLog1787200114300`. Conferir com
`npm run typeorm -- migration:show` antes de assumir.

O banco do `DATABASE_URL` está **vazio** (0 usuários, 0 operations, 0 custodians,
0 wallets, 0 transactions) — schema completo, sem dado nenhum. Duas consequências: (1)
mudança estrutural que exigiria backfill ainda custa quase zero; (2) nenhum fluxo foi
exercitado ponta a ponta com dado real, só por teste unitário.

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
- **6d — Notificações:** fora de escopo por ora — sem infraestrutura de e-mail no
  projeto, desproporcional para o estágio atual (uso pessoal, não multiusuário).

## Próximo passo

**Cadastrar dados reais via Swagger (`/api/docs`), antes de iniciar o frontend.** O
backend inteiro foi validado por teste unitário contra repositórios mockados; nenhum
fluxo rodou ponta a ponta com dado de verdade, e o banco está vazio. Cadastrar a
carteira real (custodiantes, ativos, operações, aplicações de renda fixa, transações) é
o que exercita as regras contra a realidade — preço médio, apuração de IR, atribuição de
posição a carteira — e faz aparecer o que teste com mock não pega.

Fazer isso antes do frontend também evita construir telas contra suposições sobre o
formato das respostas: com dado real na API, o contrato do `aloca-web` se desenha a
partir do que ele de fato devolve.

Depois disso: iniciar o frontend (`aloca-web`, Angular), hoje sem nenhum código ainda.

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
└── common/            # interceptors, pipes, decorators compartilhados
```

## Convenções de código

- Todo repositório/query filtra automaticamente por `userId` (multi-tenant desde a base
  — nunca confiar em filtro manual esquecível em cada endpoint).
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

**Nada foi configurado no Render ainda** — não existe serviço criado, variável de
ambiente definida nem build/start command salvo. O que está abaixo é a configuração
pretendida, não o estado atual.

Start command no Render:

```
npm run migration:run && npm run start:prod
```

Migration no **start**, não no build. No free tier o serviço hiberna por inatividade e
volta a subir sozinho: se a migration rodasse só no build, um restart por hibernação
traria o processo de pé contra um schema possivelmente desatualizado. `migration:run` é
idempotente (TypeORM pula o que já está na tabela `migrations`), então repetir a cada
boot não custa nada além de uma consulta.

Consequência disso: uma migration que falhe derruba o start do serviço inteiro, e não
só a feature nova. É o comportamento desejado — subir a API contra um schema errado é
pior —, mas significa que migration quebrada em produção vira indisponibilidade total.

**Pendência que bloqueia esse start command como está.** `migration:run` chama o script
`typeorm`, que roda via `ts-node` contra `src/common/database/data-source.ts` — e
`ts-node`, `typescript` e `tsconfig-paths` estão em `devDependencies`. O Render instala
com as dev podadas em produção, então o comando falharia no boot e, pelo encadeamento
acima, derrubaria o serviço inteiro. Antes de configurar o Render, criar um script de
produção que use o CLI do TypeORM (que está em `dependencies`) contra o build:

```
typeorm migration:run -d dist/common/database/data-source.js
```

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
