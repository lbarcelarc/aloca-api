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

Fases 1 a 5 completas e commitadas em `origin/main`: fundação (auth e-mail/senha,
transações, orçamento), carteira (assets/custodians/operations/portfolio), fiscal
completo (ações, cripto, renda fixa, relatório consolidado), rebalanceamento, projeção
patrimonial + Monte Carlo + AI Insights. Fase 6a (goals) implementada, ainda não
commitada. 241 testes passando.

**Lacunas confirmadas por diagnóstico (não assumir, checar de novo se depender disso):**

- Não existe entity `Account`/carteira separada — hoje "corretora" é modelada só como
  `Custodian` (módulo `operations`). "Múltiplas contas" (Fase 6b) é conceito novo, não
  uma extensão de algo existente.
- Não existe audit log em nenhum módulo.
- Não existe nenhuma infraestrutura de e-mail/notificação (nem dependência, nem stub).

## Roadmap — Fase 6 (em andamento)

- **6a — Metas financeiras (goals):** implementada. Meta lê o valor acumulado de uma
  fonte (`PATRIMONIO_TOTAL`, `CLASSE_ATIVO`, `CUSTODIANTE` via `PatrimonyService`, ou
  `MANUAL` para dinheiro não modelado) — nunca por relançamento manual de aporte.
  `EM_ANDAMENTO -> ATINGIDA` é promovido na própria leitura e congela `achievedAt` +
  `achievedAmount`; meta atingida não consulta mais a fonte, então nunca "desatinge".
- **6b — Múltiplas contas/carteiras:** estrutural, exige desenho de entity nova.
- **6c — Auditoria:** log de edição, priorizar módulos fiscal/portfolio.
- **6d — Notificações:** fora de escopo por ora — sem infraestrutura de e-mail no
  projeto, desproporcional para o estágio atual (uso pessoal, não multiusuário).

Depois da Fase 6: iniciar o frontend (`aloca-web`, Angular), hoje sem nenhum código
ainda.

## Organização de módulos (por domínio)

```
src/
├── auth/            # JWT, refresh token, guards
├── users/           # cadastro, perfil
├── transactions/    # fluxo de caixa, parcelas, recorrências
├── budgets/         # orçamento por categoria
├── goals/           # metas financeiras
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

**Rebalanceamento**

- Soma o novo aporte ao patrimônio total atual antes de aplicar as porcentagens-alvo.
- Motor só sugere novas compras — nunca gera sugestão de venda automática (evento
  tributável exige decisão explícita do usuário).

**Infraestrutura serverless**

- Stateless: nenhuma sessão ou arquivo temporário em memória do processo Node — tudo
  em PostgreSQL ou Redis.
- CRON depende de trigger externo (cron-job.org / GitHub Actions) batendo num endpoint
  HTTP, já que o serviço pode hibernar por inatividade no free tier.

## Não fazer

- Não usar `number`/`float` para dinheiro.
- Não deixar o LLM do módulo `ai-insights` calcular números — ele só recebe dados já
  calculados pelo backend em JSON estruturado e escreve texto interpretativo.
- Não implementar venda automática no rebalanceamento.
- Não misturar apuração fiscal entre classes de ativo diferentes.
- Não commitar `.env`, chaves de API ou connection strings.
