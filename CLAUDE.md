# Aloca API

## Contexto

Backend de uma plataforma de gestão financeira pessoal (Aloca) que une três domínios:
fluxo de caixa (receitas, despesas, parcelamento), carteira de investimentos (ações,
BDRs, renda fixa, cripto, com custódia e preço médio corretos) e inteligência
e projeção patrimonial por juros compostos. O módulo mais sensível é o fiscal:
apuração de IR conforme regras da Receita Federal brasileira.

**Bloco 1 de remoções, primeiro grupo (20/08/2026): rebalanceamento, Monte Carlo,
AI Insights e auditoria saíram do produto.** As razões estão em "Remoções" mais
abaixo. O histórico de fases continua registrando que foram construídos — fase
concluída não vira fase que nunca existiu —, mas nenhum deles está no código.

Este é um projeto solo, hospedado em infraestrutura gratuita (Render + Neon + Upstash).

## Stack

- NestJS + TypeScript
- TypeORM + PostgreSQL (hospedado no Neon), migrations explícitas (synchronize: false)
- Redis (Upstash) via BullMQ para cache de cotações e filas com rate limit
- class-validator + class-transformer em todos os DTOs
- Decimal.js para todo valor monetário. Com a saída do Monte Carlo, **nenhum cálculo
  usa ponto flutuante** — o `number` que restou é geometria adimensional na tela
  (largura de barra, coordenada de SVG), nunca dinheiro
- Swagger (@nestjs/swagger) em `/api/docs`, obrigatório em todo endpoint novo
- Jest para testes unitários

## Estado atual do projeto (atualizado em 20/08/2026)

Fases 1 a 6e completas: fundação (auth e-mail/senha, transações, orçamento), carteira
(assets/custodians/operations/portfolio), fiscal completo (ações, cripto, renda fixa,
relatório consolidado), rebalanceamento (removido), projeção patrimonial + Monte
Carlo (removido) + AI Insights (removido), metas financeiras (6a, removidas),
carteiras (6b, removidas), auditoria (6c, removida), consistência de
resposta (6d), deploy (6e — serviço no Render criado e no ar em
`https://aloca-api.onrender.com`).

**Bloco 4b (08/09/2026): provento como entrada de caixa** — dividendo e JCP creditam a
conta por uma `INCOME` vinculada à operação, e entram no ganho do mês pela DATA-EX. Fecha
a maior lacuna que o app admitia ter; a ressalva do `doesNotAnswer` mudou de texto em vez
de sair, porque provento NÃO lançado continua vazando.
**Bloco 3e (23/08/2026): snapshot mensal de patrimônio, com `basis` desde a primeira
linha.** **Bloco 3d (22/08/2026): importação do CSV de negociação da B3.**
**Bloco 3c (21/08/2026): a ponte entre caixa e investimento** — compra debita a conta,
venda credita, por uma TRANSFER vinculada à operação. **Bloco 3 (20/08/2026): contas de
caixa com saldo.** O fluxo passou a ter onde o
dinheiro está — ver "Contas de caixa" mais abaixo. **Bloco 3b (21/08/2026):
transferência entre contas e `unpay`**, as duas consequências de o saldo ter virado
número derivado.

1049 testes unitários, todos passando (medido em 10/09/2026; este registro dizia 945 e
estava desatualizado desde o yield on cost e o congelamento do relógio) (eram 273 antes do Bloco 3, que trouxe 23; 296
antes do 3b, que trouxe 21; 317 antes do 3c, que trouxe 26; 346 antes do 3d, que trouxe 36; e 382 antes das taxas por nota e dos limites de
tamanho, que trouxeram 20; 402 antes da correção das despesas de venda na apuração, que trouxe 6;
408 antes do snapshot mensal, que trouxe 18; 426 antes das guardas de exclusão de
cadastro, que trouxeram 13; e 439 antes do cartão de crédito, que trouxe 70 — 38 deles
só da regra de fechamento, quase todos de propriedade; 509 antes da edição de
operação, que trouxe 35; 544 antes do CDI indexado, que trouxe 117 — 66 deles só do
produtório, quase todos de propriedade; e 661 antes dos testes de isolamento por
usuário, que trouxeram 8 unitários; e 669 antes da correção da corrida do relatório
anual, que trouxe 3; 672 antes da cotação de ação, que trouxe 26; 698 antes da varredura de texto de
usuário, que trouxe 5; 703 antes da suspeita de evento corporativo, que trouxe 19; e
741 antes da série histórica de fechamentos e da detecção de split, que trouxeram 23; e
764 antes da procedência do preço no ponto da série, que trouxe 1; e 823 antes da
decomposição do gasto por categoria, que trouxe 13 — o registro anterior dizia 805 e
estava 18 atrasado, conferido em 02/09/2026; e 836 antes do limite do cartão, que trouxe
15; e 851 antes do ganho do mês na Início, que trouxe 14; e 865 antes do provento como
entrada de caixa, que trouxe 59 — 6 deles só do formato de dinheiro em texto; e 926 antes
da rentabilidade em porcentagem, que trouxe 19 — 12 deles do critério da quinta recusa,
que é o que torna o limiar recalibrável sem reescrever teste),
**mais 37 testes de
constraint de banco, 70 de isolamento por usuário, 5 da concordância entre o gasto do
orçamento e o do resumo, e 3 do relatório anual com a apuração fria**, que só rodam com `TEST_DATABASE_URL` — sem ela a suíte reporta
1049 passando e 115 skipped (25 de constraint, 63 de isolamento e 3 do relatório anual com
a apuração fria — os 8 novos de constraint são a forma do provento vinculado, do Bloco
4b; antes eram 17/83, e o 83º tinha aparecido com a composição do ponto da série; este
registro chegou a dizer 722/82 e estava 19 testes atrasado, medido em 29/08/2026). Ver "Testes de constraint" logo abaixo.

### Isolamento por usuário (`src/common/testing/tenant-isolation.spec.ts`)

**70 testes contra Postgres real** (medido em 10/09/2026, depois das quatro rotas de
recorrência) (medido em 29/08/2026; este registro dizia 62), gated
por `TEST_DATABASE_URL` como os de
constraint. Pedem TODAS as 37 rotas de recurso (`:id`) com o token de OUTRO usuário e
exigem 404 — e depois exigem que o DONO consiga usar as mesmas rotas, porque um service
que respondesse 404 para todo mundo passaria na primeira metade.

```
TEST_DATABASE_URL="$TESTURL" npm run test:isolation
```

**Por que não podia ser unitário:** o teste unitário prova que o service PEDE o filtro;
só o banco prova que a linha não volta, e só o app inteiro de pé prova que guard, pipe,
controller e service estão encadeados. Um guard desligado por engano numa rota não
aparece em mock nenhum.

**Por que existe AGORA, antes da troca de ids:** enquanto o id é uuid, pedir recurso
alheio exige adivinhar `9f3b1c2e-…`. Com inteiro sequencial, `/accounts/43` é uma
tentativa, e o isolamento deixa de ser dívida teórica para virar a única defesa. Teste
que passa no uuid e continua passando no int é evidência de que a troca não afrouxou
nada — escrito já no int, não teria com o que comparar.

Três decisões do arquivo que não são detalhe:

- **O corpo de cada rota é o mínimo VÁLIDO.** O `ValidationPipe` roda ANTES do
  controller: com corpo inválido a resposta seria 400 e o teste afirmaria "não vazou"
  sem nunca ter chegado ao service.
- **Meta-teste que lê os controllers.** Uma rota `:id` nova que não entre na tabela
  derruba a suíte. Sem ele, rota nova nasceria descoberta em silêncio — que é o estado
  do qual este arquivo existe para sair. Ele já pagou por si: pegou
  `GET /portfolio/positions/:assetId/:custodianId` e `DELETE /imports/:id`, que eu tinha
  deixado de fora.
- **`DATABASE_URL` é apontada para o banco de teste por um import que vem PRIMEIRO**
  (`isolation-env.fake.ts`), porque o `ConfigModule` lê o `.env` no momento em que
  `app.module` é avaliado e o dotenv não sobrescreve variável já definida. A ordem dos
  imports é a garantia, e por isso não fica sozinha: o spec confere em runtime que a
  `DataSource` que subiu é a de teste e aborta antes de escrever qualquer linha. Este
  arquivo CRIA usuários e dados — ao contrário do de constraints, que faz ROLLBACK.

Verificado em 26/08/2026 que não é vazio: tirar `userId` do `where` de
`AccountsService.findOne` e do lookup de categoria do `TransactionsService` derruba
**11 dos 62**.

### Testes de isolamento unitários, e o teste que MENTIA

Havia em `accounts.service.spec.ts` um teste chamado **"404 quando a conta não é do
usuário"** que mandava `findOne.mockResolvedValueOnce(null)` e depois verificava que deu
404. O resultado era do mock: **ele passaria igual se o service nunca tivesse filtrado
por `userId`**. Medido em 26/08/2026 — com o filtro removido do service, o teste antigo
PASSA e os três novos falham.

É a **quinta** aparição desta forma de teste vazio no projeto (as anteriores: o
`MoreThan`/`MoreThanOrEqual` do `ledgerChangeWarning`, o `FILTER` do saldo que o mock
não exercita, o operador do `Between` da série de CDI, e o preço médio conferido no
preview de importação). O que a torna perigosa aqui é o NOME: teste com nome de
garantia faz quem lê parar de verificar, igual à linha errada de convenção.

`common/testing/in-memory-repository.fake.ts` é a saída: repositório em memória que
APLICA o `where`, com as linhas dos dois usuários dentro, e que **estoura em operador
não suportado em vez de casar tudo** — um fake que ignora `Between` em silêncio devolve
linha demais e recria o problema que veio resolver.

Reescritos com ele, e cada um com a mutação que prova: `accounts` (3 testes),
`portfolio` (3) e `transactions` (3). Os testes de RAMO que restaram — "usuário
inexistente vira 404" no `auth`, "404 em operação inexistente" no `operations` — ficam
como estão: o mock decide, mas o nome deles afirma só o ramo `if (!x) throw`, que é
comportamento real do service. Nome honesto, teste honesto.

### Texto de usuário não cita rota (`src/common/testing/user-facing-text.spec.ts`)

As mensagens desta API chegam à TELA: o `aloca-web` renderiza `message`,
`staleMonthsWarning`, `answers`, `doesNotAnswer` e companhia **como vieram** — é a regra
do rótulo que viaja com o dado. A consequência é direta: "Rode POST
`/patrimony/snapshots/backfill`" aparecia para quem não tem terminal, ao lado de um botão
que faz exatamente isso.

**A varredura cobre CINCO famílias**: rota citada, nome de campo do contrato, jargão de
manutenção, plural entre parênteses, data ISO — e, desde 08/09/2026, **decimal com
ponto**. As cinco são a mesma doença: o formato do CONTRATO interpolado dentro de frase,
e a frase chegando à tela como veio.

**A varredura achou 15 ocorrências, não as duas que se conheciam** — em 8 arquivos, e a
mais surpreendente não estava em service nenhum: `REASON_IDENTITY`, em
`operations/dto/update-operation.dto.ts`, alimenta **o Swagger E o `@Validate` do
class-validator**, então chegava ao usuário como 400 dizendo "se corrige excluindo
(DELETE /operations/:id)".

**O que a varredura NÃO cobre, e por quê:**

- **Decoradores `@Api*`**: ali o leitor é quem INTEGRA com a API, e "use POST
  /transactions" é a informação certa. O conteúdo é removido contando PARÊNTESES, não por
  heurística de linha — descrição de Swagger é multilinha e concatena com `+`.
- **Decoradores que declaram rota** (`@Post('card-purchase')`): é o roteamento. Sem essa
  exclusão, o único jeito de "corrigir" seria mudar a URL — o oposto do que o teste
  protege.
- **`src/main.ts`**: monta o Swagger e não produz mensagem de usuário nenhuma.

**`backfill` sozinho NÃO é violação**, e a distinção não é preciosismo: é o nome de uma
AÇÃO. O proibido é o CAMINHO (`POST /patrimony/snapshots/backfill`).

A justificativa original desta exceção era outra, e **ela morreu em 30/08/2026**: o
`aloca-web` casava `/backfill de MARKET/` na mensagem para classificar a recusa do
snapshot a mercado, e este arquivo registrava que as duas pontas teriam que mudar
juntas. A recusa deixou de existir com a reconstrução, o front passou a classificar por
STATUS (409/400) em vez de por texto, e o acoplamento acabou. A exceção fica de pé pela
razão que sobra — `backfill` é ação, não rota.

**A lição que a varredura carrega**, e por isso ela lê o código inteiro em vez de uma
lista: uma varredura equivalente no `aloca-web` deixou oito ocorrências passarem porque
só lia templates. Mensagem de usuário nasce em service, em util, em constante exportada e
em DTO.

Verificado por mutação em 28/08/2026: devolver uma citação de rota a uma mensagem derruba
o teste, com arquivo e linha na saída.

#### A quinta família: decimal com ponto (08/09/2026)

`toFixed(2)` devolve `300.00`. Está CERTO no payload — é como o
`DecimalSerializerInterceptor` serializa todo valor, e `1234.50` não tem ambiguidade entre
máquinas. O erro é o de sempre: pôr isso dentro de frase. O caso que trouxe a família saía
*"somando R$ 300.00"* ao lado de uma barra escrita "R$ 300,00" pelo `aloca-web`.

**Dois sinais, no mesmo desenho da data**, porque o número quase nunca está escrito no
literal — ele é INTERPOLADO: o literal (`\d\.\d{2}`) e a EXPRESSÃO (`.toFixed(`).
Com só o primeiro, o caso real escaparia — medido por mutação.

**A varredura achou UMA ocorrência que eu não conhecia**: a razão do preço médio no
`corporateEventHint`, que saía "2.00x". Ela é o motivo de `decimalBr(valor, casas)` existir
ao lado de `dinheiroBr`: **nem todo decimal em frase é dinheiro**, e chamar um
multiplicador de "dinheiro" no ponto de uso seria mentira. `dinheiroBr` fica como o nome
que declara intenção onde É dinheiro.

**Três exclusões deliberadas:** `ex: "123.45"` das mensagens de DTO (a frase ensina o que
DIGITAR, e o campo aceita ponto — já saíam por `CAMPO_PREFIXO`, e a coincidência não é
sorte: as duas exclusões existem porque a frase fala do formato de ENTRADA); inteiro, que
não tem separador decimal; e milhar pt-BR (`1.234,56`), que o `(?!\d)` deixa passar
porque ali o ponto já é o separador certo.

**O ramo do decimal NÃO consulta `FORMATADO`, ao contrário do da data, e a diferença está
escrita no código**: `NUMERO_CRU` casa `.toFixed(`, que nenhum formatador contém — a
condição seria sempre verdadeira. Condição morta com cara de garantia é a família de teste
vazio que este arquivo já catalogou sete vezes, e ela foi PEGA por mutação: tirar
`!FORMATADO` do ramo não derrubava nada. `dinheiroBr` continua em `FORMATADO`, e agora
pela razão real — é a família da DATA que precisa dele, porque `dinheiroBr(monthlyTotal)`
carrega o radical "month" e seria acusado de data ISO.

Verificado por mutação em 08/09/2026 (5 mutações, 5 quebras): desligar a família derruba
1; deixar só o sinal do literal derruba 1; tirar `dinheiroBr` de `FORMATADO` derruba 1;
tirar o lookahead do milhar derruba 1; e devolver o `toFixed` ao `corporateEventHint`
derruba 1.

### Testes de constraint (`src/transactions/transaction-constraints.spec.ts`)

Voltaram no padrão que existia para as carteiras, e pela razão que a ausência deles
tornou visível: as garantias estruturais desta fase — o CHECK
`chk_transactions_transfer_shape` e o índice `uq_transactions_operation` — tinham sido
verificadas **só pelo caminho feliz**, contra produção. Os specs unitários provam que o
service não TENTA gravar linha malformada; estes provam que o **Postgres a RECUSA**, que
é a diferença entre a garantia existir e a gente acreditar que existe.

Cobrem os três grupos de regra do CHECK (forma da transferência entre contas, forma do
movimento vinculado a operação, e a exclusão mútua entre transferência e categoria),
mais o índice parcial que impede uma operação de acumular dois movimentos de caixa.

Rodam dentro de uma transação com ROLLBACK — nada é persistido, nem quando falham — e
**não reaproveitam `DATABASE_URL`** de propósito: escrever no banco da aplicação por
acidente é justamente o que não pode acontecer.

```
docker run -d --name aloca-test-pg -e POSTGRES_PASSWORD=test \
  -e POSTGRES_DB=aloca_test -p 55432:5432 postgres:16-alpine

export TESTURL='postgres://postgres:test@localhost:55432/aloca_test'
DATABASE_URL="$TESTURL" npm run migration:run     # cria o schema no banco de teste
TEST_DATABASE_URL="$TESTURL" npm run test:constraints
```

Verificado em 21/08/2026 que **não são vazios**: com o CHECK derrubado, 11 dos 17
falham; derrubando também o índice único, 12. Um spec de constraint que passa com a
constraint ausente não estaria testando nada.

`postgresSslOptions` ganhou uma exceção para `localhost`/loopback, porque Postgres local
não fala TLS e sem isso o banco de teste não recebia nem as migrations. O comportamento
contra o Neon (host remoto) é exatamente o de antes, com verificação de certificado
ligada — a decisão de host local não usa heurística de nome, só o pacote não sair da
máquina. Eram 418 antes do Bloco 1: os
5 skipped eram as constraints de carteira, que só rodavam com `TEST_DATABASE_URL` e
saíram com a feature; o resto eram testes de rebalanceamento, Monte Carlo, AI
Insights, auditoria, carteiras e metas, que saíram junto com o código que
exercitavam.

Schema: **30 migrations no repositório** (contado com `ls` em 10/09/2026), a última sendo
`Phase16RecurrenceRules1787410000000` (lançamento recorrente, 10/09/2026) e as anteriores
`Phase15ProventoCashBridge1787400000000` (provento como entrada de caixa, 08/09/2026), `Phase14IndexRefreshTokenCleanup1787390000000`,
`Phase13CreditCardLimit1787380000000` (limite do cartão, 02/09/2026),
`Phase12SnapshotPriceSource1787370000000` (procedência do preço no ponto da série,
29/08/2026), `Phase11SnapshotComposition1787360000000`,
`Phase10AssetQuotes1787350000000`, `Phase9IntegerIds1787340000000` e
`Phase8bCdiIndexedRates1787330000000` (CDI indexado, 26/08/2026), com
`Phase8aCreditCards1787320000000` (Bloco 4a) antes delas. (Este registro dizia 22 e parou
no CDI indexado; corrigido para 26 em 29/08/2026, para 27 em 04/09/2026 — a
`Phase13CreditCardLimit` tinha ficado de fora — e para **29 em 08/09/2026**: a
`Phase14IndexRefreshTokenCleanup` também nunca foi contada, e a `Phase15` é nova. **Esta
contagem já errou três vezes seguidas, sempre para MENOS, sempre por não ter sido
recontada quando o bloco entrou.** Contar com `ls`, não de cabeça.) **Quantas dessas o Neon já tem é para
CONFERIR, não para assumir** — este registro dizia 20 aplicadas com a última sendo a do
Bloco 3e, e as duas seguintes foram validadas contra Postgres em container, não contra
produção. O sentido da janela é o seguro (código à frente do schema) e o `start:render`
a fecha no boot. Antes delas, `Phase7ePatrimonySnapshots1787310000000` (Bloco 3e),
`Phase7dImports1787300000000` (Bloco 3d) e as três anteriores sendo
`Phase7aAccounts1787270000000` (Bloco 3), `Phase7bTransfers1787280000000` (Bloco 3b) e
`Phase7cInvestmentCashBridge1787290000000` (Bloco 3c), e antes delas os quatro drops do
Bloco 1 —
`DropAuditLogs1787260000000`, `DropAllocationTargets1787260000100`,
`DropGoals1787260000200` e `DropWallets1787260000300`. Conferir com
`npm run typeorm -- migration:show` antes de assumir.

Conferido no banco em 20/08/2026, depois do segundo grupo: `goals`, `wallets` e
`position_wallet_assignments` não existem mais, `fixed_income_applications` não tem
mais `walletId`, e não sobrou enum, índice, constraint ou sequence com `wallet` ou
`goal` no nome. As 12 tabelas são `users`, `refresh_tokens`, `categories`,
`transactions`, `accounts` (Bloco 3), `budgets`, `assets`, `custodians`, `operations`,
`fixed_income_applications`, `tax_monthly_assessments` e `migrations`.

**O banco está VAZIO desde 20/08/2026**: zero linha em todas as tabelas de dado, com a
única exceção de 1 usuário cadastrado depois (conferido no Neon em 24/08/2026: zero
`operations`, zero `transactions`, zero `assets`, zero `custodians`, zero renda fixa). O
dono limpou antes do Bloco 3, e o smoke test daquele bloco foi apagado junto com o
usuário descartável que o criou. Não há nem o dado sintético que havia antes, nem dado real.
Duas consequências: (1) mudança estrutural que exigiria backfill custa zero, e foi
exatamente isso que permitiu ao Bloco 3 tornar `transactions.accountId` obrigatório sem
conta padrão retroativa; (2) os fluxos já foram exercitados ponta a ponta por HTTP, mas
contra valores inventados que não estão mais lá.

**Lacunas confirmadas por diagnóstico (não assumir, checar de novo se depender disso):**

- Não existe nenhuma infraestrutura de e-mail/notificação (nem dependência, nem stub).
  Consequência prática: **não há recuperação de senha**. Quem esquecer a senha só sai
  disso por intervenção manual no banco — a troca autenticada (6g) exige a senha atual.
- **Não existe exclusão de conta** (`DELETE /users/me`). Ver 6h no roadmap: a análise
  está feita, a decisão não foi tomada e nada foi implementado.
- O access token não é revogável: revogar refresh token não invalida o access token já
  emitido, que vale até expirar. Fechar isso exigiria denylist de `jti` em Redis.

## Roadmap — Fase 6 (concluída no que era prioritário)

- **6a — Metas financeiras (goals): CONCLUÍDA e depois REMOVIDA (Bloco 1, segundo
  grupo).** Meta lia o valor acumulado de uma fonte, e a promoção para ATINGIDA
  congelava o valor para nunca "desatingir". Saiu porque meta é motivação, não
  controle: toda a mecânica de fonte dinâmica, imutabilidade e congelamento existia
  para resolver problemas que a própria feature criou.
- **6b — Múltiplas carteiras (wallets): CONCLUÍDA e depois REMOVIDA (Bloco 1, segundo
  grupo).** Carteira era um pote com saldo exclusivo, eixo ORGANIZACIONAL ortogonal ao
  `Custodian`, que é eixo FACTUAL. Saiu porque earmarking é problema de quem tem
  patrimônio grande e disperso, e com poucas posições o pote competia mentalmente com
  a corretora — soam parecido e significam o oposto. Saiu junto com as metas por
  necessidade: `Goal.sourceWalletId` era o que impedia duas metas contra o patrimônio
  total de contarem o mesmo real duas vezes.
- **6c — Auditoria (audit): CONCLUÍDA e depois REMOVIDA (Bloco 1).** Escopo deliberadamente estreito: registra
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
  fechado em produção, aberto só por `SWAGGER_ENABLED=true` — esteve ligado por
  decisão temporária e foi fechado em 19/08/2026, quando o gatilho previsto
  (`aloca-web` completo) chegou.
  Validado localmente com build compilado e `NODE_ENV=production`. O serviço no Render
  foi criado e está no ar — ver Deploy.
- **6f — Notificações:** fora de escopo por ora — sem infraestrutura de e-mail no
  projeto, desproporcional para o estágio atual (uso pessoal, não multiusuário).
- **6g — Pendências levantadas pelo frontend: CONCLUÍDA.** Cinco lacunas que só
  apareceram ao construir o `aloca-web`, cada uma com decisão que não é detalhe:
  - **Texto do LLM opcional.** `GET /ai-insights/summary` gerava texto em todo
    carregamento do dashboard, que só usa os números. Agora exige
    `?includeInsight=true`, e o **default é não gerar** — esquecer o parâmetro cai no
    caminho barato, nunca no caro (mesma lógica do `SWAGGER_ENABLED`). Só a string
    exata `true` liga. A chave `insight` é **omitida** quando não pedida; `null` segue
    significando "pedi e o LLM falhou". A distinção é o contrato: ausente ≠ null.
  - **`GET /transactions/summary?month=`.** Agregado no banco (`GROUP BY type, status`,
    `SUM` entrando direto em `Decimal`) porque o front não pode somar dinheiro. Duas
    regras embutidas: `total` = PENDING + PAID, com **CANCELED no payload mas nunca
    somado**; e cada parcela conta como uma linha, na competência dela. A rota é
    declarada **antes** de `@Get(':id')` — depois dele, "summary" cairia no
    `ParseUUIDPipe` e responderia 400.
  - **409 em unique violada.** Meta de alocação duplicada vazava 500 genérico. Além da
    checagem no `RebalanceService.create` (que existe pela mensagem), entrou o
    `UniqueViolationFilter` global traduzindo `23505` em 409: fecha a janela TOCTOU e
    garante que **unique nova não volte a vazar 500** sem ninguém lembrar de tratá-la.
    Só `23505` é interceptado — outro erro de banco segue 500, porque defeito nosso não
    deve virar 4xx. O `detail` do Postgres nunca entra na resposta (traz os valores da
    linha). Varredura das 10 uniques: `allocation_targets` era a única desprotegida.
  - **`PATCH /users/me`** com `name` e `timezone` (validado contra
    `Intl.supportedValuesOf('timeZone')`). **`baseCurrency` ficou de fora de
    propósito** — ver "Não fazer".
  - **`POST /auth/change-password`** exigindo a senha atual mesmo com o token válido
    (sem isso, access token vazado vira tomada de conta permanente). **Todos** os
    refresh tokens são revogados, e um par novo é emitido **depois** da revogação e
    devolvido na resposta: as outras sessões caem, quem trocou não é deslogado. Emitir
    antes faria o par novo nascer revogado junto.
- **6h — Exclusão de conta (`DELETE /users/me`): CONCLUÍDA em 04/09/2026.** A seção
  "Exclusão de conta" mais abaixo tem o desenho; abaixo ficam os dois achados da análise
  que o motivaram, porque eles explicam por que a rota é como é:
  1. **`JwtStrategy.validate` não toca no banco.** Soft delete, portanto, não desloga
     ninguém: um usuário "excluído" segue com acesso total até o token expirar, e
     nenhum repositório filtra `deletedAt` do usuário. Qualquer opção baseada em marcar
     exige corrigir isso primeiro.
  2. **As FKs para `users` são CASCADE** (eram 14; `audit_logs` e `allocation_targets`
     saíram com o Bloco 1),
     mas há **11 FKs `RESTRICT` entre tabelas irmãs**. `RESTRICT` no Postgres é checado
     imediatamente, não no fim do statement: o cascade pode tentar apagar um
     `Custodian` antes da `Operation` que o referencia e derrubar o delete inteiro.
     **Testar contra o banco antes de assumir que é uma linha de código.**

  Recomendação registrada, e **implementada exatamente assim**: hard delete imediato,
  exigindo a senha atual, em transação. Soft delete + purga foi descartado porque a purga
  dependeria de CRON externo que não existe — viraria "nunca apagado" com aparência de
  apagado. O achado (1) deixou de ser bloqueio pelo mesmo motivo: com hard delete não há
  linha marcada para o `JwtStrategy` deixar de checar — a linha some, e a ressalva do
  token que sobrevive até expirar viaja no `doesNotAnswer` do recibo.
- **6i — Categorias semeadas e arquivamento: CONCLUÍDA.** Usuário novo caía numa tela de
  categorias vazia e tinha que inventar a própria taxonomia antes de lançar a primeira
  despesa.
  - **Semeadura de 17 categorias** (12 despesa, 5 receita — a lista vive em
    `transactions/default-categories.ts`) dentro da MESMA transação do `register`. O
    `manager` compartilhado é a garantia: se a semeadura falhar, o rollback leva o
    usuário junto. Usuário sem categoria é estado quebrado. (A transação também criava
    a carteira Principal, até as carteiras saírem no segundo grupo do Bloco 1.)
  - **`archivedAt` (timestamptz nullable)** guarda QUANDO parou de ser usada, não só o
    fato. `POST /categories/:id/archive` e `/unarchive` (padrão de `/pay` e `/cancel`),
    ambos idempotentes. `GET /categories?includeArchived=true`, **default false** —
    quem chama sem parâmetro é o formulário de lançamento, que nunca pode oferecer
    arquivada.
  - **Arquivar NÃO libera o nome.** A unique é parcial em `deletedAt IS NULL` e
    arquivada tem `deletedAt` nulo, então o banco já garante sem código. Se liberasse,
    **desarquivar** viraria operação capaz de falhar por colisão, sem saída limpa; com o
    nome reservado, desarquivar nunca falha. O 409 do create detecta que a conflitante
    está arquivada e manda desarquivar em vez de dar mensagem genérica.
  - **`isDefault`** bloqueia SÓ a exclusão. Renomear, recolorir e arquivar seguem
    liberados — uma "Mercado" semeada que o usuário renomeie continua sendo dele.
  - **`DELETE` com três recusas em 409**, todas sugerindo arquivar: `isDefault`;
    existência de transação de QUALQUER status (inclusive CANCELED — é predicado de
    existência, sem filtro, que não precisa ser revisitado a cada status novo); e
    existência de orçamento (a FK `budgets.categoryId` é RESTRICT, mas o `softDelete`
    não a dispara — o budget ficaria apontando para categoria que o TypeORM não devolve
    mais, e a linha do orçamento perderia o nome na tela). `204` quando passa.
  - **Categoria arquivada não recebe lançamento novo** (`POST`/`PATCH` de transação, só
    quando o `categoryId` arquivado vem explicitamente no corpo): "some da seleção" é
    regra de servidor, não só de tela. Transação existente cuja categoria foi arquivada
    depois continua editável em valor, descrição e datas — arquivar não congela o
    passado.
  - **SEM BACKFILL, decisão consciente** (registrada na migration): as contas que já
    existiam são sintéticas e serão apagadas antes do primeiro uso real. Usuário criado
    ANTES da migration segue com a tela vazia e `isDefault` false em tudo. Não é bug.

## Remoções — Bloco 1, primeiro grupo (20/08/2026)

Quatro módulos saíram do produto. Não foram desativados nem escondidos atrás de flag:
saíram do código, e as tabelas saíram do banco por migration.

- **Auditoria.** Em uso individual, o log audita o próprio dono. Serve para investigar
  bug, não para consulta rotineira — e era o que travava `DELETE /users/me`, porque os
  logs morrem por FK CASCADE junto com o usuário.
- **Rebalanceamento.** Aplicava percentuais-alvo sobre CUSTO DE AQUISIÇÃO, porque não
  existe cotação no sistema. Um ativo que subiu 60% e outro que caiu 20% já divergiram
  da alocação real: a lista de compras apontava na direção errada, com cara de
  precisão. Feature que devolve número errado é pior que feature ausente.
- **Monte Carlo.** Pedia retorno esperado e volatilidade, dois números que ninguém fora
  do mercado sabe informar, e devolvia um funil de percentis de aparência precisa sobre
  conteúdo arbitrário. Os juros compostos ficam, e respondem à mesma pergunta com uma
  premissa só.
- **AI Insights.** Maior razão entre superfície e utilidade do sistema: reescrevia em
  prosa os números que a tela já mostrava. Os números da tela Início passaram antes
  para `GET /dashboard/summary` — a extração existiu exatamente para que esta remoção
  não derrubasse o dashboard.

O que ficou de pé por ter vida própria: `PatrimonyService` (nasceu dentro do
rebalanceamento, hoje serve projection e dashboard), o `UniqueViolationFilter` (nasceu
do 500 em meta duplicada, hoje cobre custodiantes, categorias, ativos e
orçamentos) e a escrita pela entity carregada (nasceu da auditoria, hoje vale pela
validação e pelos hooks de entidade).

**Segundo grupo (20/08/2026): carteiras e metas.** As duas juntas, e nessa ordem de
dependência: `Goal.sourceWalletId` existia porque meta contra patrimônio total conta
o mesmo dinheiro duas vezes, então metas sem carteiras devolveriam o earmarking. Com
elas saíram a criação da carteira Principal no cadastro, o `ensureAssignment` das
operações, o `walletId` da renda fixa com o endpoint `transfer-wallet` que existia só
para esvaziar carteira, e `getTotalByWallet`/`getTotalsByWallet`/`getTotalByCustodian`
do `PatrimonyService`, que sem os dois consumidores viraram código morto.

## Contas de caixa — Bloco 3 (20/08/2026)

O fluxo de caixa não tinha onde o dinheiro estava: transações eram receita e despesa
com categoria, soltas. O Aloca respondia "quanto entrou e quanto saiu", que é outra
pergunta — e sem saldo não há projeção de caixa nem número herói na tela Início.

- **`Account`**: `name`, `type` (`CHECKING | SAVINGS | CASH`), `initialBalance`,
  `initialDate`, `archivedAt`. Eixo diferente do `Custodian`, que ficou nos
  investimentos: custodiante guarda ATIVO e o saldo dele é patrimônio calculado por
  preço médio; conta guarda DINHEIRO e o saldo dela é soma de lançamentos.
  `initialBalance` **aceita negativo** — cheque especial é fato, e proibir o sinal só
  faria a pessoa mentir no cadastro.
- **`transactions.accountId` é OBRIGATÓRIO.** Lançamento sem conta não move saldo
  nenhum. Num parcelamento, as N parcelas nascem na mesma conta. A FK é
  `ON DELETE CASCADE` de propósito: quem protege o histórico é o 409 do service, e a
  ação da FK só decide o cascade de `DELETE /users/me`, onde apagar junto é o certo —
  um RESTRICT ali seria mais uma FK entre tabelas irmãs capaz de derrubar aquele
  delete (ver 6h).
- **Saldo DERIVADO, nunca materializado**, mesma escolha do replay cronológico do
  portfólio: `initialBalance + Σ receitas PAGAS − Σ despesas PAGAS`, com
  `paidAt::date >= initialDate`. Editar um lançamento antigo corrige o saldo sozinho;
  não existe "recalcular saldo" para alguém esquecer de rodar. Só **PAID** entra
  (PENDING é dinheiro que não se moveu, CANCELED nunca é dinheiro) e a data é
  **`paidAt`**, não competência — caixa é quando o dinheiro andou. A agregação é uma
  query com `GROUP BY` e `FILTER`, com o `SUM` entrando direto em `Decimal`.
- **NÃO há conta semeada no `register`**, ao contrário das categorias. A diferença é o
  que cada uma teria que inventar: categoria semeada é palpite sobre taxonomia; conta
  semeada seria palpite sobre DINHEIRO — nasceria com saldo zero e data de hoje, e o
  número herói mostraria R$ 0,00 com cara de verdade. `GET /accounts` vazio é estado de
  onboarding, não estado quebrado.
- **`archivedAt` segue o padrão de categorias**: `/archive` e `/unarchive`
  idempotentes, `?includeArchived=true` com default false, conta arquivada não recebe
  lançamento novo (regra de servidor, não de tela), `DELETE` recusado com 409 quando há
  lançamento de qualquer status. Arquivar não libera o nome (a unique é parcial em
  `deletedAt IS NULL`), então desarquivar nunca falha. Arquivada também sai do
  consolidado: "quanto eu tenho agora" é das contas em uso.
- **`initialBalance`/`initialDate` só são reescritos enquanto a conta não tem
  lançamento.** É o que dá dente à regra abaixo: com histórico, reescrever o ponto de
  partida move o saldo inteiro em silêncio e é indistinguível de corrigir um erro de
  digitação.
- **A diferença nunca é silenciosa.** Lançamento pago ANTES do saldo inicial não entra
  na conta, mas sai na resposta em `disregardedBeforeInitialDate` (`count` + `net`).
  Hoje é sempre zero — passa a valer se um dia entrar extrato retroativo.

Migration `Phase7aAccounts1787270000000`, **sem backfill**: o banco estava vazio, então
não houve histórico legado para reconciliar. Como `ADD COLUMN NOT NULL` quebraria com
qualquer linha em `transactions` — e `start:render` roda migration no boot, então isso
seria indisponibilidade total —, a migration **checa antes e falha com a razão escrita
por extenso**. O dilema que a limpeza dissolveu está registrado lá: conta padrão
retroativa teria que escolher entre nascer com a data de hoje (e deixar o histórico
fora do saldo) ou com a data do primeiro lançamento e saldo zero (e mentir para quem já
tinha dinheiro em conta).

Validado contra o Postgres real em 20/08/2026 (o mock de repositório não exercita o
`FILTER`): saldo derivado batendo, retroativo reportado, arquivamento, 409 de exclusão
e de reescrita do saldo inicial, e o cascade de usuário levando conta e lançamentos
junto. O dado do smoke test foi apagado e o banco voltou a zero linhas.

## Transferência entre contas e correção de pago — Bloco 3b (21/08/2026)

Duas features com a mesma origem: **o saldo passou a ser derivado das transações**, e
com isso dois defeitos que antes eram tolerávis viraram números errados na tela.

### Transferência é um tipo próprio, não convenção

Mover dinheiro da corrente para a poupança só saía como despesa numa conta e receita
noutra, o que inflava receitas e despesas do mês com dinheiro que nunca entrou nem saiu
do patrimônio e tornava o gasto por categoria inutilizável em qualquer mês com
transferência.

- **UM registro, não dois.** `type = TRANSFER` com `accountId` (origem) e
  `destinationAccountId` (destino). Duas linhas ligadas por um id de grupo deixariam o
  cálculo de saldo intocado — única vantagem — mas fariam o invariante "mover dinheiro
  não cria nem destrói dinheiro" depender de o código manter o par em sincronia: pagar
  uma perna e não a outra faz dinheiro sumir; cancelar uma só faz dinheiro nascer. Com
  uma linha, o invariante É a linha.
- **A forma da linha é garantida pelo banco**, não pelo service: o CHECK
  `chk_transactions_transfer_shape` exige, em transferência, destino não nulo, destino
  diferente da origem e categoria nula; e, em não-transferência, destino nulo e snapshot
  de categoria preenchido. Transferência para si mesma e despesa com destino são
  impossíveis, não apenas improváveis.
- **Sem categoria** — categoria classifica gasto, e transferência não é gasto.
  `categoryId` já era nullable (por causa do `ON DELETE SET NULL`); o que a migration
  afrouxou foi `categoryNameSnapshot`, que não tem nome de categoria para congelar.
- **Fica fora dos agregados por CONSTRUÇÃO, não por filtro.** `income` e `expense` do
  `GET /transactions/summary` são montados selecionando o próprio tipo, então quem não é
  nenhum dos dois nunca entra; o `spent` do orçamento agrupa por `categoryId`, e
  transferência cai num grupo nulo que nenhum orçamento consulta. Não existe filtro para
  alguém esquecer de manter ao mexer nessas queries — e há teste nos dois lugares.
  Um bloco `transfers` novo aparece no summary, informativo e fora de `balance`, com o
  mesmo tratamento que `canceled` já tinha, quebrado em `transfersIn`/`transfersOut`
  (ver a correção de 21/08 logo abaixo).
- **O saldo por conta junta contra uma relação derivada** (`MOVEMENTS`, um `UNION ALL`
  que espelha a transferência no destino como `TRANSFER_IN`). Dois `leftJoin` sobre
  `transactions` — um por origem, outro por destino — fariam produto cartesiano e
  multiplicariam todo `SUM`, com o agravante de só errar em conta que tem
  transferência: correto na maioria dos casos, que é o pior tipo de bug de dinheiro.
- **Endpoint próprio, `POST /transactions/transfer`.** Não é organização, é forma: as
  duas operações pedem campos incompatíveis (lançamento exige categoria e aceita
  parcelamento; transferência exige destino, recusa categoria e não parcela), e num DTO
  só a obrigatoriedade deixaria de ser verificável pelo class-validator. Efeito que
  decidiu o desenho: **nenhum campo novo obrigatório em endpoint existente**, então o
  app em produção não quebrou ao subir esta feature.
- **Não é parcelável.** Parcelar uma compra é um compromisso único quebrado em
  competências; "parcelar" uma transferência seria agendar N transferências
  independentes, que já se faz criando N. E o `splitInstallments` joga o resíduo de
  arredondamento na última parcela, o que não faz sentido em dinheiro que precisa chegar
  inteiro.
- **Contas arquivadas**: criar exige as duas ativas; transferência já existente continua
  valendo (arquivar não congela o passado). E **arquivar conta com saldo diferente de
  zero passou a ser recusado com 409**, mandando transferir antes: conta arquivada sai
  do consolidado, então arquivar com dinheiro dentro fazia o número herói encolher sem
  nada ter sido gasto. A regra só passou a ter saída com a transferência — antes não
  havia como esvaziar uma conta, e recusar seria prender o usuário. Saldo negativo
  também recusa: esconder dívida do consolidado deixaria o total otimista.

### `PATCH /transactions/:id/unpay` — corrigir o que já foi pago

`assertEditable` bloqueia edição de PAID desde a Fase 1. Era aceitável quando lançamento
errado era só uma linha errada numa lista; com saldo derivado, um valor errado já pago
mente no número herói **sem nenhum caminho de correção** — e o mesmo valia para
exclusão.

A saída é desfazer o pagamento: PAID volta a PENDING, `paidAt` volta a null, o
lançamento volta à faixa editável pela regra que já existe, corrige-se e paga-se de
novo. Excluir é o mesmo caminho, seguido de `DELETE`.

**`assertEditable` NÃO foi afrouxada**: PAID continua imutável. O que passou a existir é
uma transição de estado com nome, no formato de `/pay`, `/cancel`, `/archive` e
`/unarchive` — a API já era uma máquina de estados com pares, e faltava o par de `/pay`.

As três alternativas e por que foram descartadas:

- **Editar PAID direto**: dissolve a imutabilidade sem um ato nomeado, e o saldo pula do
  valor errado para o certo sem passar por um estado honesto.
- **Lançamento de ajuste** (o padrão do saldo inicial da conta): consertaria o saldo
  estragando o relatório de categoria. Como `amount` é sempre positivo e o sinal vem do
  `type`, corrigir uma despesa de 150 para 120 exigiria uma RECEITA de 30, e o mês
  passaria a mostrar 150 de gasto naquela categoria — o mesmo defeito que a
  transferência acabou de resolver.
- **Estorno + relançamento**: piora a distorção e gasta três linhas para representar um
  evento só.

**A distinção que decide qual usar**, e que vale para qualquer correção futura: `unpay` é
para erro de REGISTRO (anotou errado o que aconteceu uma vez). Diferença REAL — o banco
cobrou e estornou depois — são dois eventos no mundo, e o segundo é um lançamento novo
comum, que sempre foi possível. Isso NÃO contradiz a regra do saldo inicial da conta: lá
a diferença é sempre do segundo tipo, e `initialBalance` é um campo único cuja mudança
move o saldo inteiro, sem linha para apontar.

Custo assumido: não fica rastro de que houve correção. A auditoria saiu no Bloco 1
porque em uso individual o log audita o próprio dono, e ressuscitá-la para isso seria
desproporcional. Se o rastro fizer falta, o lugar barato é uma coluna na própria linha
(`lastUnpaidAt`), não o módulo de volta.

## Ponte entre caixa e investimento — Bloco 3c (21/08/2026)

**O furo conceitual central do produto.** Comprar uma ação por R$ 5.000 registrava a
operação no portfólio e não debitava nada do caixa: o mesmo dinheiro aparecia parado na
conta e aplicado ao mesmo tempo. Para um app que promete unir fluxo de caixa e carteira,
os dois lados não podiam seguir sem se falar.

- **`cashAccountId` OPCIONAL em `POST /operations`** (só BUY/SELL). Informado, nasce uma
  `TRANSFER` vinculada por `transactions.operationId`. Opcional porque quem usa só a
  carteira não pode ser obrigado a modelar o caixa — e porque nada novo podia virar
  obrigatório em rota existente sem quebrar a produção.
- **O nome é `cashAccountId`, não `sourceAccountId`**: numa VENDA a conta é o DESTINO do
  dinheiro, e "source" seria mentira em metade dos casos.
- **O destino que não é conta.** O investimento não é uma conta, e inventar uma
  ("Investimentos") faria aparecer no consolidado um saldo que não é dinheiro
  disponível. O lado de fora do caixa é a AUSÊNCIA de conta mais o `operationId` que diz
  para onde o dinheiro foi:

      compra:  accountId = conta,  destinationAccountId = null
      venda:   accountId = null,   destinationAccountId = conta

  O CHECK não foi afrouxado, foi **generalizado de "os dois lados" para "exatamente um
  destino"**: transferência entre contas segue exigindo as duas, diferentes e sem
  operação; transferência com operação exige exatamente um lado em conta
  (`(accountId IS NULL) <> (destinationAccountId IS NULL)`). Um `UNIQUE` parcial em
  `operationId` impede uma operação de acumular dois movimentos.
  **`AccountBalanceService` não mudou uma linha**: o `UNION ALL` já casava a perna de
  saída pelo `accountId` e a de entrada pelo `destinationAccountId`, e um lado nulo
  simplesmente não casa com conta nenhuma.
- **`accountId` deixou de ser `NOT NULL` na coluna, e o invariante não se perdeu** —
  mudou de lugar. Receita e despesa seguem exigindo conta; transferência exige pelo menos
  um lado. Quem garante é o CHECK. Trocar uma garantia estrutural por outra do mesmo
  nível não é o mesmo que abrir mão dela.
- **O valor é o financeiro EFETIVO**: `quantidade × preço + taxas` na compra, `− taxas`
  na venda. **Não é a base de custo da posição, e está certo assim.** O preço médio
  incorpora as taxas rateadas por cota (100 ações a 34,90 com 9,90 de corretagem dão PM
  34,999); o caixa registra o desembolso de 3.499,90. Debitar `quantidade × preço`
  tiraria menos do que saiu, com erro pequeno, silencioso e cumulativo. Venda cujas
  taxas superem o produto responde 400 — valor negativo inverteria o sinal do movimento
  no saldo.
- **É `TRANSFER` e nunca `EXPENSE`: aportar não é gastar.** Como despesa, o relatório de
  gasto por categoria ficaria inutilizável em qualquer mês com aporte.
- **Nasce PAID na data da operação**: operação é fato consumado, e transferência PENDING
  não moveria saldo nenhum — o débito não apareceria, que é justamente o estado do qual
  se quer sair.
- **Ciclo de vida: a linha pertence à OPERAÇÃO, não ao usuário.** Nasce e morre na MESMA
  transação de banco da operação, dentro do `OperationsService` (dois commits deixariam
  a compra no portfólio sem o débito na conta — o mesmo furo, agora intermitente). E é
  imutável a partir de Lançamentos: `update`, `updateSeries`, `pay`, `unpay`, `cancel` e
  `remove` respondem 409 apontando `/operations/:id`. O payload carrega `operationId`
  para o front marcar a origem e linkar.
- **A FK é CASCADE mas não resolve a exclusão**: `softRemove` não dispara FK nenhuma, e
  por isso a remoção do par é explícita no service.
- **Sem `operations.sourceAccountId`.** O vínculo mora só em `transactions.operationId`:
  guardar a conta nos dois lugares criaria dois estados capazes de discordar sobre onde
  o dinheiro saiu, que é o erro que este bloco existe para eliminar. `operationId` é uuid
  simples, SEM relação do TypeORM — uma `ManyToOne` faria `Transaction` importar
  `Operation`, que já importa `Transaction`, e import circular entre entidades quebra de
  formas difíceis de diagnosticar. O join vive no `OperationsService`, numa direção só.

**Dividendo e JCP ficaram de fora deste bloco, e a recusa era explícita (400) — até o
Bloco 4b (08/09/2026), que a substituiu pela ponte.** A análise de 3c estava certa no
diagnóstico: compra e venda são o mesmo dinheiro mudando de lugar (`TRANSFER`, patrimônio
inalterado), enquanto provento é dinheiro NOVO para o caixa, então o tipo certo seria
`INCOME` — e é exatamente esse o tipo que o 4b usa. Ver "Provento como entrada de caixa".

**⚠️ Uma das três razões da recusa estava ESCRITA MAIS FORTE DO QUE É, e a correção fica
registrada porque ela sustentava uma decisão.** Esta seção dizia que "o `tax` apura
`totalIrWithheldAtSource` a partir desse mesmo campo", dando a entender que mexer em
`operations.totalAmount` mexeria na apuração fiscal. **É falso, e foi conferido no código
em 08/09/2026**: `TaxReportService` monta `totalIrWithheldAtSource` somando `irWithheld`
**apenas dos resgates de renda fixa** (`tax-report.service.ts:80`), e uma varredura por
`DIVIDEND|JCP` não acha uma única ocorrência em `src/tax/`. Provento não toca a apuração
em lugar nenhum, e não passou a tocar com o 4b.

O que continua verdade da ressalva fiscal: **JCP tem 15% retido na fonte**, então o valor
creditado é líquido e `operations.totalAmount` não declara se é bruto ou líquido. O 4b
resolveu isso DEFININDO o campo como o líquido e declarando o resto como vazamento —
não gravando um número no escuro. Registrar bruto e retido separadamente segue de fora,
e é bloco próprio.

**`PATCH /operations/:id` existe desde 24/08/2026** e sincroniza o movimento nos quatro
casos (valor, data, ganhou conta, perdeu conta) — ver "Edição de operação" mais abaixo.
`cash-movement.util.ts` continua sendo a ÚNICA fonte do cálculo, em `create` e em
`update`: edição que não sincronize deixa o saldo errado EM SILÊNCIO.

**Correção de 21/08/2026 — `GET /transactions/summary?accountId=` via um lado só.** O
filtro por conta era `t.accountId = :accountId`, então o resumo contava apenas a perna de
DÉBITO: transferência recebida sumia, e o crédito de uma venda de ativo — que tem
`accountId` nulo e a conta no destino — sumia por inteiro. O saldo em `GET /accounts`
sempre contou as duas pernas, então os dois endpoints discordavam sobre a mesma conta.

**Não era o problema que o UNION ALL resolveu no saldo**, e a distinção importa para
quem for mexer nisso: lá havia dois `leftJoin` capazes de multiplicar linhas por produto
cartesiano; aqui não há join nenhum, e o filtro simplesmente olhava um lado de uma coisa
que tem dois. Mesma família de erro, causas diferentes — a correção é o `OR` no filtro,
não um UNION.

Junto veio a quebra por direção (`transfersIn`/`transfersOut`), porque um total que
mistura entrada e saída não significa nada: R$ 0 tanto pode ser "não houve movimento"
quanto "entrou e saiu o mesmo valor". Filtrando por conta,
`transfersIn + transfersOut = transfers` (o CHECK impede a mesma conta nos dois lados);
SEM filtro, a soma das duas é MAIOR que `transfers`, porque uma transferência entre
contas aparece nas duas pontas — que é o que se quer ver num resumo geral.

**Bug latente corrigido junto**, do Bloco 3b: `AccountsService` contava lançamentos só
por `accountId`, então uma conta que fosse apenas DESTINO de transferências passava
como "sem movimento" e podia ser excluída, deixando a linha apontando para uma conta que
o TypeORM não devolve mais. Agora conta os dois lados (`countMovements`).

## Importação de operações — Bloco 3d (22/08/2026)

Cadastrar um ano de operações à mão é o momento em que projetos pessoais de finanças
morrem, e era o único obstáculo até o primeiro uso real. Sem histórico COMPLETO o preço
médio sai errado, o replay do ledger fica truncado e a apuração do ano não serve para
declarar nada — não há meio-termo.

Escopo estreito de propósito: **só o CSV do relatório de negociação da B3**. Nota de
corretagem é PDF com layout por corretora, e vira um projeto próprio de parsing.

- **O formato NÃO é assumido.** A B3 publica mais de um relatório (Negociação e
  Movimentação têm colunas diferentes), o export às vezes vem em xlsx e o layout muda
  sem aviso. A detecção por apelidos de cabeçalho apenas PROPÕE um mapeamento; o preview
  mostra qual foi e aceita `columnMapping` sobrescrevendo coluna a coluna. Quando não
  identifica o essencial, responde 400 **devolvendo os cabeçalhos do arquivo** em vez de
  adivinhar — mapeamento chutado produziria um ledger inteiro errado com aparência de
  correto.
- **Parser de CSV escrito à mão** (~50 linhas, com testes): trata `;` ou `,`, BOM do
  Excel, aspas escapadas, CRLF, número pt-BR (`1.234,56`, que `Number()` leria como
  1.234) e data `DD/MM/AAAA`. Zero dependência nova — com o histórico de deploys
  derrubados pelo lock, um `npm install` para ler CSV não se paga.
- **TAXAS: informadas por NOTA, rateadas proporcionalmente** (`noteCosts`, um item por
  dia + corretora). A corretagem não está no CSV porque **está na nota**, e a nota é por
  pregão, com um total só cobrindo todos os negócios do dia: **a taxa individual de cada
  negócio não existe em lugar nenhum, nem na nota**. Distribuir é a única forma possível,
  inclusive para quem faz à mão. O rateio é proporcional ao VALOR FINANCEIRO (a maior
  parte do custo já é proporcional ao volume por natureza — emolumentos e liquidação são
  percentuais; dividir igualmente cobraria o mesmo de um negócio de R$ 100 e de um de
  R$ 10.000), com o RESÍDUO no último, mesmo desenho de `splitInstallments`: a soma das
  partes tem que ser exatamente o total da nota, senão sobra ou falta centavo na base de
  cálculo do IR. A parte de cada negócio aparece no preview em `trades[].fees` **e já
  está dentro do preço médio conferido** — se a conferência ignorasse as taxas, o número
  conferido não seria o número gravado. Existe também uma coluna `fees` mapeável, para
  quando a fonte trouxer taxa por linha; as duas juntas são RECUSADAS, porque somariam a
  taxa duas vezes. Nota que não casa com negócio nenhum é ERRO, não aviso: é quase sempre
  data ou corretora digitada errado, e passar batido deixaria o custo daquele pregão de
  fora sem ninguém notar.
- **DUAS ausências no arquivo viram aviso obrigatório**, e o `confirm` exige
  `acknowledgedWarnings: true` (aviso que não bloqueia é decoração): (1) **eventos
  corporativos** não vêm, e desdobramento, grupamento e bonificação MUDAM o preço médio;
  (2) **corretagem também não vem** — está na nota. O segundo aviso é CONDICIONAL desde
  que `noteCosts` existe: só aparece quando sobra negócio sem taxa, e diz quantos são.
  Repetir "as taxas não vêm no arquivo" para quem acabou de informar as notas treinaria a
  ignorar o aviso.
- **Conferência de posição no preview**: quantidade e preço médio resultantes por par,
  pelo MESMO `calculatePosition` do portfólio (não uma soma paralela que poderia
  divergir da que vale), para comparar com o extrato da corretora antes de confirmar.
  **Divergência ali é o sinal de que falta um evento corporativo.** Verificado no
  ambiente local: a posição do portfólio depois do import bate dígito a dígito com a
  prévia (PETR4 57 @ 34,91308411).
- **Mercado fracionário unificado**: `PETR4F` vira `PETR4`, porque é o mesmo ativo para
  custódia e preço médio e separá-los partiria a posição. Só acontece quando a coluna
  `Mercado` diz "Fracionário" — cortar a última letra por conta própria transformaria um
  ticker legítimo em outro. Sem essa coluna mapeada, não mexe e AVISA.
- **Ativos e corretoras são criados automaticamente, mas nunca em silêncio**: o preview
  lista o que será criado. A **classe do ativo é PROPOSTA** por heurístico de ticker
  (final 32–35 → BDR) e vem editável, porque **classe dirige regra fiscal** (BDR não tem
  a isenção de R$ 20 mil) e chutá-la em silêncio invalidaria a apuração do ano.
  Corretora casa por nome ignorando caixa, e `custodianIds` mapeia o nome do arquivo
  para uma já cadastrada.
- **Importação NÃO movimenta caixa**, e `cashAccountId` é recusado com 400. A razão é
  mais forte que "o histórico é anterior ao saldo inicial": o `initialBalance` da conta
  **já embute** o efeito dessas compras e vendas, então debitá-las de novo tiraria o
  mesmo dinheiro duas vezes.
- **O mesmo arquivo duas vezes tem duas defesas, porque uma não basta**: `fileHash`
  (sha256) unique entre lotes ativos recusa o arquivo idêntico; e o **dedup por linha**,
  que é o que importa na prática, casa por (par, tipo, data, quantidade, preço)
  **contando multiplicidade** — dois exports com período sobreposto são arquivos
  diferentes com negócios repetidos, e dois negócios idênticos no mesmo dia são dois
  negócios de verdade, que colapsar perderia.
- **`importBatchId` em operações, ativos E corretoras.** Não é só nas operações porque
  mapeamento errado inventa cadastro (o valor "34,90" virando ticker), e desfazer
  precisa limpar isso — senão a primeira tentativa errada deixaria lixo permanente no
  catálogo. `DELETE /imports/:id` remove tudo numa transação, preserva o cadastro que
  passou a ser usado à mão, e **libera o arquivo** para nova tentativa (a unique é
  parcial em `undoneAt IS NULL`).
- **Desfazer RECUSA com 409 se deixar venda sem custódia** — o caso real de importar o
  histórico, lançar uma venda à mão em cima dele e depois desfazer o lote. Sem a
  checagem, `calculatePosition` passaria a estourar em TODA leitura de portfólio e de
  apuração, com a causa três passos atrás.
- **LIMITES DE TAMANHO** (o multer bufferiza o arquivo inteiro em memória e o parser
  materializa todas as linhas; sem teto, um arquivo grande derruba o serviço no free
  tier, e não só a importação): **2 MB** por arquivo (~20 mil negócios da B3, mais que
  uma década de investidor pessoal, e ~20 MB de string e objetos depois do parse),
  **10.000 linhas** (o teto de bytes não protege de um arquivo patológico com linhas
  minúsculas), **500 negócios e 100 rejeições ecoados na resposta** — quem chamou já tem
  o arquivo, e o pior caso é justamente o mapeamento errado, em que TODA linha é
  rejeitada. Os dois últimos vêm com a contagem total e um sinalizador de truncado:
  número escondido é pior que número grande. O estouro vira **413 com a mensagem que diz
  o limite e a saída** — o `@nestjs/platform-express` já traduz o `LIMIT_FILE_SIZE` do
  multer, mas com "File too large", que está certo e não ajuda ninguém.
- Fluxo em duas fases **stateless**: o arquivo é reenviado no `confirm` com o `fileHash`
  do preview, que é o que amarra o lote confirmado ao que foi conferido na tela. Sem
  rascunho no banco e sem estado no processo.

## Snapshot mensal de patrimônio — Bloco 3e (23/08/2026)

O app tinha FOTO, não filme: toda tela mostra o estado de agora, e a pergunta que se faz
todo mês é "estou melhorando". Guardar é barato.

- **`basis` (COST | MARKET) nasce com os dois valores**, mesmo sem cotação no sistema, e
  `MARKET` é recusado com 400 explicando por quê. A razão é que não há conserto
  retroativo: no dia em que o market-data existir, uma série sem esse campo passaria a
  misturar "quanto custou" com "quanto vale" e ninguém saberia dizer qual ponto é qual.
- **O rótulo VIAJA COM O DADO.** Todo ponto sai com `answers` ("Quanto eu aportei ao
  longo do tempo") e `doesNotAnswer` ("Quanto meu patrimônio rendeu — isso exige preço de
  mercado"). No payload, não na documentação: assim não dá para desenhar o gráfico sem
  ter em mãos a pergunta que ele responde. Patrimônio a custo e patrimônio a mercado são
  perguntas diferentes, as duas úteis.
- **DATA DE CORTE, não "estado de agora".** O valor é calculado até o ÚLTIMO DIA do mês
  de referência. Sem isso, rodar o disparo no dia 5 gravaria o mês anterior com as
  operações dos dias 1 a 5 dentro — e como o serviço hiberna no free tier, não existe a
  opção de capturar à meia-noite da virada. Verificado com dado real: julho fechou em
  3.600 com uma compra de 99.000 lançada em agosto, que ficou de fora.
- **`getCostCompositionAt` NÃO é `getCompositionByClass`.** Além do corte, a renda fixa
  entra pelo **principal**, não pelo valor com juros: `COST` responde "quanto aportei", e
  juros acumulados são rendimento, não aporte. **Achado incômodo registrado**: o
  `getCurrentTotal` de hoje (e portanto o dashboard) soma posições a custo COM renda fixa
  a valor corrente — um número MISTO, que não é nem uma coisa nem outra. A série a custo
  vai divergir do dashboard, e a divergência é do dashboard. Não foi mexido aqui porque
  mudaria contrato de rota existente.
- **As quatro classes todo mês, zeros inclusive.** Classe zerada é uma linha com `0`, não
  ausência de linha: num gráfico, ausência vira lacuna interpolada e esconde justamente a
  queda que se quer ver. Série sem buraco por construção.
- **A série a custo é RECONSTRUÍVEL, e isso derruba o problema do gatilho.** O ledger tem
  todas as datas, então o patrimônio a custo numa data passada é função dele — o que é
  irreconstruível é o MARKET. Consequências: `POST /patrimony/snapshots/backfill` gera a
  série inteira desde a primeira movimentação (serve para ter o histórico logo depois de
  importar), e **o disparo mensal NÃO precisa ser confiável** — se o cron externo falhar
  três meses, o backfill recompõe. O gatilho é conveniência, não integridade.
- **Idempotência com comportamento por NATUREZA do dado**: gravar duas vezes nunca
  duplica o ponto (unique em `userId, referenceMonth, basis, assetClass`). Em `COST` o
  valor é RECALCULADO a partir do ledger, porque o passado muda (import retroativo,
  evento corporativo lançado depois) e um snapshot congelado passaria a discordar do
  próprio sistema; a resposta diz `recalculated` e o `previousTotal`. `MARKET`, quando
  existir, será imutável: preço de uma data passada não é reproduzível, e recalcular
  seria inventar número com cara de histórico.
- **Mês corrente é recusado**: mês em aberto muda a cada operação, e a série existe para
  ter pontos estáveis.
- **Aviso de meses obsoletos.** Uma operação retroativa entra na base de custo de TODOS
  os meses seguintes, não só do dela. Regravar só o mês alvo conserta um ponto e deixa os
  posteriores mentindo, com o gráfico desenhando normalmente — divergência silenciosa
  entre pontos da mesma série. Quando isso acontece, a resposta traz
  `staleMonthsWarning` apontando o backfill. Não regrava sozinho porque o backfill
  percorre todos os meses e é decisão de quem chama.

## Edição de operação — `PATCH /operations/:id` (24/08/2026)

Só havia POST, GET e DELETE. Corrigir uma quantidade digitada errada exigia excluir e
recadastrar, e com a ponte do Bloco 3c isso passou a significar refazer o movimento de
caixa junto — trabalho manual num caminho que o sistema podia fechar. **Sem migration:
nenhuma coluna nova; o escopo inteiro cabe nos campos que já existiam.**

- **ESCOPO ESTREITO, e o estreitamento é a decisão.** Editável é erro de REGISTRO sobre
  um fato que aconteceu uma vez: `quantity`, `unitPrice`, `fees`, `operationDate`,
  `notes` e `cashAccountId`. Mesma distinção do `unpay` do Bloco 3b — corrigir o que se
  anotou errado, não representar um evento novo.
- **Ativo, corretora e tipo são RECUSADOS com 400 e a razão escrita**, no padrão do
  `UpdateTransactionDto`: campo recusado, nunca ignorado em silêncio. O
  `forbidNonWhitelisted` global já barraria `assetId`, mas com "property assetId should
  not exist", que diz que não passa e não diz o que fazer. Trocar o par (ativo,
  corretora) reescreveria DOIS ledgers de uma vez — o que perdeu a operação e o que a
  ganhou —, e cada um alimenta custódia, preço médio e apuração de IR. Corretora errada
  se corrige com DELETE + POST.
- **`null` é significativo** em `fees`, `notes` e `cashAccountId`: é LIMPAR. Ausente é
  "não mexe". Sem a distinção não haveria como desfazer a ponte com o caixa de uma
  operação que não devia tê-la.
- **A custódia é revalidada sobre a SÉRIE INTEIRA com a operação já SUBSTITUÍDA**, nunca
  sobre o candidato isolado. Não é rigor, é resultado: na criação a operação nova é a
  última e basta perguntar se a posição comporta; na edição o que se mexe está no MEIO
  da série, e reduzir uma compra de janeiro de 100 para 50 não quebra janeiro — deixa
  sem lastro uma venda de agosto. Validar o candidato aprovaria a edição e faria
  `calculatePosition` estourar em TODA leitura de portfólio e de apuração, com a causa
  três passos atrás. Mesmo cuidado do `assertRemovalKeepsLedgerValid` do desfazer de
  importação.
- **A recusa NOMEIA a venda que quebrou** (quantidade, ticker, data e id), porque "não
  pode" sem dizer qual linha conflita não tem saída: o usuário não tem como descobrir
  sozinho qual das vendas do ano depende daquela compra. Para isso o
  `InsufficientCustodyError` passou a carregar `available`/`requested` como campos, e
  `findCustodyBreach` percorre a série pelo MESMO `applyOperation` — reparsear a
  mensagem seria transformar texto em contrato, e recalcular custódia ali seria uma
  segunda implementação da regra.
- **Os quatro casos do movimento de caixa, na MESMA transação de banco**, e o resultado
  sai em `cashMovementChange` (`CREATED` / `UPDATED` / `REMOVED` / `UNCHANGED` /
  `NONE`). Os campos que dependem da operação — valor, direção, conta e as TRÊS datas —
  saíram para `cashMovementFields`, usado pela criação e pela edição: em duas listas,
  seria a forma mais fácil de a edição esquecer de mexer numa data. (Verificado: apagar
  as datas de lá não compila.)
- **A conta só é revalidada quando MUDA.** Manter a que já estava, numa operação cuja
  data ou valor foi corrigido, não é lançamento novo — recusar por arquivamento
  posterior prenderia justamente a correção de registro antigo para a qual a edição
  existe. Vincular uma conta arquivada segue 409.

### As três consequências que o aviso de `writeCashMovement` não mencionava

- **Apuração fiscal: NÃO há cache para invalidar, e isso foi conferido.**
  `tax_monthly_assessments` é reescrita a cada consulta (`TaxService.recalculate` replica
  o ledger inteiro e remove os meses que deixaram de ter venda), então apagar linha aqui
  seria escrever no banco para reescrever o mesmo valor no próximo GET. O que NÃO é
  automático é a PESSOA: uma edição retroativa muda o ganho do mês e, pelo prejuízo
  compensável, o de todos os meses seguintes — se o DARF já foi pago, o número mudou
  depois do pagamento e nada diria. Por isso a resposta traz `taxAssessmentWarning`
  apontando `GET /tax/report/annual`. **Se um dia a apuração deixar de ser recalculada a
  cada leitura, este aviso vira invalidação de verdade.**
- **Snapshot de patrimônio: avisa e NÃO regrava**, no formato do `staleMonthsWarning`.
  `PatrimonySnapshotService.ledgerChangeWarning` usa `MoreThanOrEqual`, não `MoreThan`:
  lá o mês alvo acabou de ser regravado e só os posteriores ficaram velhos; aqui nada
  foi regravado, então o mês da própria operação também está velho — um `MoreThan`
  copiado sem pensar deixaria de fora justamente o ponto mais óbvio. Quando a data muda,
  o mês de corte é o MAIS ANTIGO entre o de antes e o de depois. Rodar o backfill é
  decisão de quem chama. **O teste do operador não é vazio, e o mock que havia era**:
  um `repo.find` que devolve linhas prontas ignora o `where` e passa igual com os dois
  operadores. O fake do spec agora APLICA o operador recebido — verificado em
  25/08/2026 que trocar por `MoreThan` derruba 2 dos 3 testes do bloco.
- **Operação editada é DESVINCULADA do lote de importação** (`importBatchId` vai a
  null), em vez de o desfazer passar a recusar lote com operação editada. Recusar
  tiraria a saída do lote INTEIRO por causa de uma linha, e a mensagem não teria o que
  sugerir — "edite de volta ao valor original" é pedir para desfazer uma correção feita
  porque o arquivo estava errado. Desvincular é local e diz a verdade sobre o dado: o
  valor gravado deixou de ser o que o arquivo dizia. **Consequência assumida, e por isso
  ela sai na resposta em `detachedFromImportBatch`**: reimportar o mesmo arquivo depois
  de desfazer traz a linha original de volta, e o dedup por (par, tipo, data,
  quantidade, preço) NÃO vai casá-la com a editada — justamente porque os valores
  mudaram —, então o par vira duas linhas. Desvincula também quando só o movimento de
  caixa muda: o desfazer apaga a operação e não sabe de TRANSFER vinculada (a importação
  nunca cria uma), e uma operação do lote que ganhasse caixa por edição deixaria o
  movimento órfão. Edição só de `notes` não desvincula — não contradiz o arquivo. Edição
  que não muda valor nenhum também não, porque a comparação é de valor antes/depois, não
  de campo presente no corpo.

Validado contra Postgres 16 real em 24/08/2026, por HTTP: os quatro casos do movimento
com o saldo batendo a cada passo (compra 100 @34,90 + 9,90 debitando 3.499,90; reduzir
para 50 movendo o saldo para 98.245,10; a data levando `competenceDate`, `dueDate` e
`paidAt` junto; `cashAccountId: null` devolvendo 1.754,90 à conta e a conta de volta
tirando de novo), a recusa nomeando a venda de agosto, o limite exato passando, o 409 de
conta arquivada, o 400 de taxa maior que o produto da venda **sem deixar rastro no banco**
(a validação acontece antes da transação), o desfazer de lote apagando a linha não
editada e preservando a editada, e o portfólio conferindo com o caixa ao final
(20 cotas, PM 35,33333333).

Remedido de ponta a ponta em 25/08/2026, contra Postgres 16 em container e com a app
subida com o cwd FORA do projeto (para que o `.env` de produção não fosse sequer lido —
`DATABASE_URL` aponta para o Neon, e a medição não pode escrever lá). O que a segunda
medição acrescentou:

- **Os cinco estados de `cashMovementChange` num mesmo par**, com o saldo conferido a
  cada passo: `NONE` → `CREATED` (2.009,90 debitados) → `UPDATED` por valor (1.009,90)
  → `UPDATED` por data (as três datas indo de 03 para 05/2026 juntas) → `UNCHANGED` (só
  `notes`) → `REMOVED` (saldo de volta a 100.000,00) → `CREATED` de novo.
- **A apuração não é servida velha, e a razão é que não há o que invalidar.** Medido: a
  edição NÃO regrava `tax_monthly_assessments` (a linha segue com o valor antigo logo
  depois do PATCH), e o `GET /tax/report/annual` seguinte a reescreve a partir do
  ledger. Com uma compra de janeiro editada de 40,00 para 100,00, agosto foi de
  20.800/3.120 para 16.000/2.400 e **setembro de 29.200/4.380 para 28.000/4.200** — a
  parte "e dos meses posteriores" do aviso, medida e não deduzida.
- **O desfazer de lote preserva também o CADASTRO que a linha editada ainda usa**: o
  ativo ITUB4, criado pela importação, sobreviveu ao `DELETE /imports/:id` porque a
  operação editada continua apontando para ele; o BBDC4, sem operação sobrevivente,
  foi apagado. `GET /portfolio/positions` e `GET /dashboard/summary` seguiram em 200 —
  o par de rotas que a exclusão de cadastro derrubava antes da guarda de 24/08.
- **Edição que não muda valor nenhum não emite aviso**: um PATCH de `quantity` para o
  valor que já estava sai sem `taxAssessmentWarning` e sem desvincular do lote, porque
  a comparação é de valor antes/depois. Confirmado que `before` guarda os valores (não
  a referência da entity), que é o que faz `ledgerChanged` funcionar.


## Ids inteiros — a troca de uuid por sequencial (27/08/2026)

15 tabelas, 40 colunas, 33 rotas. `GET /accounts/9f3b1c2e-…` virou
`GET /accounts/42`, e todo id no payload virou NÚMERO.

- **`int`, não `bigint`, e a razão é o driver.** O `pg` devolve `bigint` como STRING em
  JS (porque estoura `Number.MAX_SAFE_INTEGER`), então o id continuaria `string` no
  TypeScript — exatamente o que a troca existia para deixar de ter. `int` vai a 2,1
  bilhões de linhas por tabela e chega como `number`.
- **O schema foi RECRIADO, não convertido.** Com o banco zerado por decisão do dono,
  mapear uuid→int em ordem topológica mantendo FK coerente não se pagava. **A migration
  APAGA todas as tabelas de dado**, e isso é o que foi decidido — ela roda no boot.
- **O corpo veio de `pg_dump` sobre um banco criado pelo `synchronize`** a partir das
  entities, não de transcrição à mão.
- **Os quatro pontos que o compilador não pega**, verificados um a um:
  1. **`patrimony.getCostCompositionAt` remontava a chave** (`key.split('|')[0]`) e
     consultava um `Map` de ativos com o pedaço. Com id inteiro isso NUNCA casaria e
     **toda posição sumiria do snapshot**, em silêncio. Corrigido na raiz: o
     agrupamento passa a carregar o `assetId` junto, e não há mais texto para
     reinterpretar. (O TypeScript pegou este por causa do `Map<number, …>`.)
  2. **`day-trade.util` monta a chave em DOIS lugares** e continuou funcionando — o
     template literal converte número igual nos dois lados. Justamente por isso foi
     fechado: `dayTradeKey()` virou a única fonte. Se um dos lados passasse a formatar
     diferente, day trade deixaria de ser detectado e a alíquota cairia de 20% para 15%
     sem nenhum teste falhar.
  3. **`imports` é seguro por construção**: o `tradeKey` do dedup é
     (ticker, instituição, tipo, data, quantidade, preço) — não tem id nenhum. O mapa de
     pares já carregava `{assetId, custodianId}` como VALOR, sem `split`.
  4. **O `sub` do JWT virou número.** Todo token emitido antes disso deixa de valer: o
     `sub` antigo é um uuid que não casa com linha nenhuma. Não há migração possível, e o
     banco foi zerado junto.
- **Os 6 campos de query DTO ganharam `@Type(() => Number)`.** O `transform: true` do
  `ValidationPipe` não converte primitivo sozinho: sem isso, `?accountId=42` passaria a
  falhar no `@IsInt`. Os `@IsInt` que ficaram sem `@Type` são de corpo JSON
  (`closingDay`, `installmentTotal`, `splitRatio`), onde o número já chega número.
- **`custodianIds` do import mudou de forma**: `{"XP": "<uuid>"}` virou `{"XP": 42}`. A
  chave continua sendo o nome no arquivo; o valor é o id numérico.

### O que quase sumiu em silêncio, e como foi pego

Recriar o schema a partir das entities **perde tudo que só existia em SQL cru nas
migrations**. Duas famílias inteiras quase se foram:

- **Os três CHECK** (`chk_transactions_transfer_shape`, `chk_accounts_credit_card_shape`,
  `chk_fixed_income_rate_shape`). O `synchronize` só conhece o que a entity declara, e
  nenhum deles era decorator. O primeiro dump veio sem os três.
- **As FKs e índices de importação** (`importBatchId` em `assets`, `custodians` e
  `operations`, com `ON DELETE SET NULL`), nascidos no Bloco 3d.

**Quem pegou foi o DIFF DE INVENTÁRIO**, não o dump nem os testes: comparar índice a
índice e FK a FK entre o schema antigo e o novo (`pg_indexes` + `pg_get_constraintdef`).
Os 17 testes de constraint teriam pegado os CHECK depois; as FKs de importação não
teriam sido pegas por teste nenhum.

**A correção foi na ORIGEM**: as três entities ganharam `@Check` (nome e expressão
copiados de `pg_get_constraintdef`, não reescritos de memória) e as três de importação
ganharam `@ManyToOne` + `@Index`. Agora a garantia viaja com o modelo, e qualquer
recriação futura a leva junto. **Regra que fica: schema recriado a partir de entities
exige diff de inventário contra o schema anterior — o dump não sabe o que ele não sabe.**

### `migration:generate` e o único desvio que sobrou

Depois da migration, `migration:generate` produz **1 mudança**: dropar
`fk_transactions_operation`. É a FK de `transactions.operationId` → `operations`, que
existe desde o Bloco 3c e **não pode ser declarada sem dar uma `@ManyToOne` a
`Transaction`** — exatamente o que aquele bloco recusou. Está criada em SQL na migration,
com a razão escrita ao lado.

Vale o registro de que **a premissa daquela recusa não se sustenta hoje**: o motivo
declarado era import circular, e `Operation` NÃO importa `Transaction`. Fechar o desvio
é uma linha; é decisão de desenho, e ficou de fora desta migração de propósito.

Para dimensionar: o mesmo `migration:generate` contra o schema ANTIGO propunha **380
statements** — as migrations escritas à mão tinham divergido bastante das entities. O
schema novo é o mais próximo delas que este projeto já teve.

### Medição (27/08/2026, Postgres 16 em container)

- **up / down / up**: `integer` → `uuid` → `integer`, com 3 CHECKs e 24 FKs nos dois
  sentidos. O `down` é o espelho, gerado do mesmo jeito a partir do banco com as 22
  migrations aplicadas — e também apaga tudo.
- **Os 62 testes de isolamento por usuário passam no schema int**, e é o que eles existem
  para provar: passavam no uuid, continuam passando no int. Nenhum caiu, então não houve
  regressão de isolamento — que era o risco real, já que `/accounts/43` agora é uma
  tentativa trivial.
- **Os 17 testes de constraint passam**, o que prova que os CHECKs e o unique parcial
  sobreviveram à recriação.
- 669 testes unitários, lint limpo, build ok, `package-lock.json` intocado.

### Smoke test do schema int, e os dois achados (27/08/2026)

App compilada e subida contra um Postgres 16 novo com as 23 migrations, `NODE_ENV=production`,
~70 verificações por HTTP. O caminho feliz inteiro passou: conta e cartão, lançamento e
`pay`, compra de cartão 3x caindo em outubro/novembro/dezembro (compra em 26/08 com
fechamento 25 fecha em 25/09 e vence em 05/10), pagamento de fatura com `totalBalance` e
`creditCardDebt` separados, operação com `cashAccountId` debitando 3.009,90 e PM
30,09900000, `PATCH /operations/:id` devolvendo 1.500,00 ao caixa, importação da B3,
transferência entre contas, `unpay` → editar → pagar, as quatro guardas de exclusão em
409, backfill do snapshot, dashboard, e o **CDB a 115% do CDI apurado contra a série real
do Banco Central** (145 dias úteis, R$ 10.941,86, cobertura completa).

Conferido de propósito que as três relações `@ManyToOne(ImportBatch)` acrescentadas na
troca de ids **não vazam** `importBatch` no payload — relação não-eager não é carregada, e
o formato da resposta é idêntico ao de antes.

#### CORRIGIDO: `GET /tax/report/annual` respondia 409 na PRIMEIRA chamada

**Achado pelo smoke test, e NÃO era regressão da troca de ids** — reproduzido idêntico no
commit anterior contra um banco uuid limpo. Corrigido em 27/08/2026, antes de o front
encostar no banco zerado, porque com a base vazia a primeira consulta ao Fiscal É a
chamada fria.

`getAnnualReport` disparava os 12 meses em `Promise.all`, e **cada `getMonthlyReport`
chamava `taxService.recalculate`**. Com `tax_monthly_assessments` FRIA, várias das 12
execuções faziam `findOne` (não achavam), `create` e `INSERT` da MESMA linha ao mesmo
tempo: o Postgres recusava com `23505` e o `UniqueViolationFilter` traduzia para 409. Da
segunda chamada em diante a linha existia, todas caíam no UPDATE e o defeito sumia — o
que o fazia parecer intermitente. Latente desde que o filtro de unique existe (6g); antes
dele teria sido um 500.

**A correção tem duas metades, e a medição desmentiu qual delas sustenta o quê:**

1. **`syncAssessments` grava com `upsert` (`INSERT ... ON CONFLICT DO UPDATE`)**, e não
   mais `findOne` → `create` → `save`. O par ler-depois-gravar não é atômico; com `ON
   CONFLICT`, a decisão de inserir ou atualizar é do BANCO, dentro da mesma instrução, e
   não há janela entre ler e gravar. **É esta metade que fecha a corrida.**
2. **O anual recalcula UMA vez e depois só lê** (`TaxService.readMonth`,
   `TaxReportService.buildMonthlyReport`). O recálculo é do USUÁRIO INTEIRO, não do mês:
   chamá-lo doze vezes nunca acrescentou informação. **Isso sozinho NÃO fechava a
   corrida** — o front pode pedir o dashboard e o Fiscal ao mesmo tempo, e aí a
   concorrência não passa pelo anual. O que essa metade resolve é custo: **doze replays
   completos do ledger (48 consultas) viraram um.**

Medido com mutação em `tax-annual-cold.spec.ts` (Postgres real, gated por
`TEST_DATABASE_URL`, `npm run test:tax-cold`): com o código original inteiro, **2 dos 3
falham**; revertendo só o `upsert`, **1 falha**; revertendo só o anual, **passam os
três**. A prova da segunda metade é unitária (contagem de chamadas a `recalculate`),
porque o banco não mostra quantas vezes foi chamado.

**A lição que fica além deste caso:** ler-depois-gravar em rota de LEITURA é corrida
esperando acontecer, e ela só aparece com a tabela fria — que é o estado de todo banco
novo e de nenhum ambiente já usado.

#### PENDÊNCIA: o TTL do CDI suprime lacuna grande, não só a do dia

O `TAIL_REFRESH_TTL_MS` de 3 horas do `CdiSeriesService` foi desenhado para UMA lacuna: a
taxa de hoje nunca está publicada, e sem TTL toda leitura de dashboard bateria no Banco
Central para descobrir o mesmo. **Ele não distingue tamanho de lacuna.**

Visto no smoke: uma simulação de resgate pediu a série até 31/07 e gravou
`coveredThrough` ali; o dashboard, que pede até ontem, encontrou o TTL ainda válido, NÃO
rebuscou e declarou a cobertura incompleta — subvalorizando o CDB em quase um mês por até
três horas.

**O comportamento é honesto** (nada foi extrapolado, e o aviso saiu no
`fixedIncomeCoverageWarning`), mas é conservador demais: uma lacuna de um mês merece uma
busca, uma lacuna de um dia não. A saída provável é o TTL valer só abaixo de um limiar de
dias. **Não corrigido de propósito** — é decisão própria, e mexer no TTL junto com outra
coisa esconderia qual das duas mudou o comportamento. **Segue pendente.**

## Cotação de ação — market-data, bloco B (27/08/2026)

Preço de mercado para ação brasileira. **Cripto continua fora**, e a razão não mudou:
a cotação vem em dólar e não há câmbio em lugar nenhum deste código. Exige PTAX antes,
e isso é bloco próprio.

### A fonte, e o que acontece quando ela cai

- **`brapi.dev` foi TESTADO E REPROVADO.** Sem token responde a uma lista curta de
  papéis populares e devolve `MISSING_TOKEN` (401) para o resto — inclusive para **BDR**
  (`AAPL34`). Fonte que atende PETR4 e recusa metade da carteira é pior que fonte que
  recusa tudo: o buraco só aparece quando se compra o papel errado.
- **Yahoo (`chart`)** respondeu a todos os casos testados: ação, BDR e ticker inexistente
  (404 explícito). Sem chave, sem cota publicada, e declara `currency` e o instante do
  pregão. **Custo assumido: é endpoint NÃO OFICIAL**, sem contrato — e o desenho inteiro
  do módulo parte disso.
- **O sufixo `.SA` é CONFERIDO, não assumido.** Anexá-lo é palpite; um ticker que exista
  nos dois mercados resolveria para o papel americano e o preço viria em dólar. A moeda é
  verificada e o que não for BRL é RECUSADO — somar dólar a real seria erro grande,
  silencioso e na direção otimista.
- **A cascata de falha**: 404 devolve `null` (é resposta, não falha, e não adianta
  insistir); erro de consulta (5xx, timeout, resposta malformada, moeda errada) ESTOURA e
  o serviço **mantém a cotação anterior com a data dela** — preço de ontem declarado como
  de ontem é melhor que nenhum, e muito melhor que inventado; um ticker que falha **não
  derruba os outros**.

### Preço ausente NUNCA vira zero e NUNCA some com a linha

A posição é FATO DO LEDGER: existe porque houve compra, e continua existindo com o
provedor fora do ar. O que falta é o PREÇO, não a posição. A linha sai com
`marketValue: null`, `priceAsOf: null`, `valuation: COST` e `valuationReason` em texto — e
o `totalCost` intacto. Zero seria o pior desfecho: número plausível numa tela, patrimônio
encolhendo sem nada vendido, e nenhum total denunciando.

### O conserto dos quatro consumidores entrou JUNTO, não depois

`getCurrentTotal` somava custo de posição com renda fixa a modelo e devolvia um `Decimal`
seco — número misto sem nada dizendo, já registrado como "achado incômodo" no Bloco 3e.
**Enquanto não havia cotação o misto era o único número possível; com cotação ele vira
ESCOLHA**, e escolha indefensável. Por isso `getCurrentTotal`, `getCompositionByClass`,
`/dashboard/summary` e `/projection` foram consertados nesta mesma rodada: descobrir isso
depois é o que transformaria a cotação numa refatoração surpresa.

O total **continua misto e continuará** — renda fixa não tem preço de mercado, e ação sem
cotação entra a custo. O que deixou de ser misto é o SILÊNCIO.

### A composição do total viaja no payload

No padrão do `answers` do snapshot: `pricedPositions`, `positionsAtCost`,
`fixedIncome: 'MODEL'`, `oldestPriceAsOf`, `answers` e `doesNotAnswer`. Por classe, o
rótulo pode ser **`MISTA`** — o caso que um rótulo único no total não consegue expressar.

`oldestPriceAsOf` é a cotação **mais VELHA**, não a mais nova: a mais nova diria que o
número é fresco quando metade dele não é.

### A série MARKET começa, e nasce mais pobre

`POST /patrimony/snapshots` com `basis: MARKET` passou a funcionar, com três regras:

- **só o mês recém-fechado** (400 para mês mais antigo): o preço disponível é o de HOJE, e
  aplicá-lo a um mês distante gravaria número que nunca existiu naquela data;
- **IMUTÁVEL** (409 ao recapturar), assimetria deliberada com COST, que recalcula porque o
  passado muda. Aqui não há o que recalcular, e regravar poria a foto de hoje no lugar do
  histórico;
- **backfill RECUSADO**, e a mensagem diz que não é limitação temporária. **A premissa
  desta recusa caiu em 29/08/2026** — ver "MARKET deixa de ser capturável e passa a ser
  RECONSTRUÍVEL" logo abaixo. O código ainda recusa; o que mudou é que a razão deixou de
  valer, e a frase "não é limitação temporária" estava errada sobre o próprio motivo.

Dentro do snapshot MARKET, **quantidade é do corte** (exata) e **renda fixa é a modelo na
data do corte** (exata, juros compostos são reproduzíveis). Só o preço da ação é de hoje —
e é por isso que só o mês recém-fechado é aceito.

**A série MARKET será mais curta que a COST por meses, e isso é esperado, não defeito**:
COST é reconstruível do ledger, MARKET só é capturável. Medido: 7 pontos COST contra 1
MARKET no primeiro dia. O `doesNotAnswer` de cada ponto MARKET diz isso.

### `asset_quotes`: a segunda tabela global do projeto

Sem `userId` (o preço da PETR4 não é de ninguém) e **sem FK para `assets`**, que é por
usuário — amarrar cotação global a linha de usuário devolveria o problema pela porta dos
fundos. A ligação é o TICKER, com unique sobre ele.

**Uma linha por ticker, não uma série.** Histórico de preço só serviria para reconstruir
patrimônio a mercado em data passada, que foi explicitamente recusado. Tabela que cresce
todo dia sem consumidor é custo sem retorno no free tier.

**As duas datas não são a mesma**: `quotedAt` é quando o pregão negociou, `fetchedAt` é
quando nós perguntamos. Numa segunda de manhã, `quotedAt` é de sexta — e é ele que a tela
mostra. Guardar só um faria "cotação de sexta" e "consulta falhando desde sexta"
parecerem a mesma coisa.

TTL de 15 minutos, preenchimento preguiçoso, sem CRON. Zero dependência nova (`fetch`
nativo).

Migration `Phase10AssetQuotes1787350000000`, **aditiva**, sem enum novo (conferido — a
armadilha do Bloco 4a não se aplica). Faz `DROP TABLE IF EXISTS` antes de criar, e aqui
isso é seguro porque a tabela é CACHE: derrubá-la custa uma chamada HTTP, e protege o boot
num banco onde alguém rodou `synchronize` local. Medido contra Postgres 16: **up/down/up**,
`migration:generate` sem nenhuma diferença de `asset_quotes` (só o desvio já conhecido da
FK de `operationId`), e o fluxo por HTTP com **cotação real do provedor**: PETR4 a 42,70 a
mercado e ZZZZ99 a custo, total 4.770,00, classe AÇÃO `MISTA`, e as 82 suítes gated
passando.

### Suspeita de evento corporativo (28/08/2026)

A importação da B3 **não traz evento corporativo**, e isso é aviso obrigatório desde o
Bloco 3d. Um desdobramento 1:2 não lançado deixa a quantidade pela metade e o preço médio
no dobro — em silêncio, com aparência de correto. Com a cotação, isso virou detectável:
`avgPrice / marketPrice` fica perto de um inteiro exatamente quando o ledger está uma
proporção inteira defasado.

**Sem migration**: é comparação derivada na leitura, entre dois valores que já existiam.

- **Tolerância de ±2%**, e ela é o que decide a taxa de falso positivo — que é o risco
  central. Com ±10% a suspeita apareceria em qualquer queda perto da metade e o aviso
  viraria ruído que se aprende a ignorar.
- **Só razões inteiras** (2, 3, 4, 5, 10), que cobrem quase todo desdobramento da B3.
- **O texto é PERGUNTA**: diz com o que a diferença é COMPATÍVEL, oferece a explicação
  alternativa ("também pode ser apenas queda do papel: os dois casos dão o mesmo número")
  e manda CONFERIR. Nunca "falta um desdobramento" — sendo indistinguíveis pelo número, o
  diagnóstico estaria errado metade das vezes.

**O GRUPAMENTO FICOU DE FORA, e a razão não é a matemática — é a assimetria do falso
positivo.** O sentido inverso é simétrico (`marketPrice / avgPrice ≈ 2` seria um
grupamento 2:1 não importado), mas:

- `avgPrice / marketPrice = 2` significa que o papel caiu 50%;
- `marketPrice / avgPrice = 2` significa que o papel **DOBROU**.

Posição que dobrou é o caso comum de quem investe bem. Ligar o sentido inverso poria "confira
se falta um grupamento" justamente na melhor posição da carteira, repetidamente. Grupamento
não importado segue passando batido, e isso é escolha declarada: errar pouco em vez de
errar no lugar mais visível.

**OS DOIS SILÊNCIOS, os dois deliberados:**

- **Sem cotação, `null`.** Não há o que comparar, e a linha já sai marcada como valorizada
  a custo com a razão declarada. Inventar suspeita a partir de um lado só seria pior que
  nada.
- **Perto de inteira mas fora da tolerância, `null` — não "quase".** 1,9 não é 2, e um
  aviso de "quase compatível" espalharia dúvida sem oferecer conclusão nenhuma.

Verificado por mutação: afrouxar a tolerância para ±10% derruba um teste, aceitar o
sentido inverso derruba outro, e transformar a frase em afirmação derruba dois. Medido
contra Postgres 16 com cotação real do provedor: PETR4 comprada ao dobro do preço levanta
a pergunta (1:2), VALE3 a 1,90x fica em silêncio, papel sem cotação fica em silêncio e a
linha sai a custo.

**Erro de medição corrigido no caminho**: a primeira sonda montava o custo da VALE3 a
partir do preço da PETR4, então a razão real era 1,05 e o silêncio acontecia por motivo
errado. Cada papel passou a usar o preço DELE.

### Série histórica de fechamentos e detecção de split (29/08/2026)

**Só parsing, e é o que está pronto**: `QuoteProviderClient.fetchDailyCloses` e
`market-data/utils/split-match.util.ts`. A reconstrução de MARKET que isso viabiliza
NÃO está implementada — a decisão de conceito está tomada e registrada logo abaixo, o
código dela não existe ainda. Ler esta seção como "o que passou a ser possível", não
como "o que a API faz hoje".

- **Os fechamentos do provedor vêm AJUSTADOS por desdobramento**, e isso não é detalhe
  de formato: é o que decide se o patrimônio histórico sai certo. Medido em 29/08/2026
  no 2:1 da WEGE3 (28/04/2021): o fechamento de 27/04 sai 37,01, sem o degrau de metade
  que o pregão real teve (74,02). A quantidade do ledger numa data passada está nas
  ações DAQUELA data; o preço viria nas ações de hoje. Multiplicar os dois vale a
  posição pela metade — errado, plausível na tela, e no sentido de MENOS. Quem usar
  `closes` antes de um split precisa de `cumulativeSplitFactorAfter`, que multiplica as
  razões dos splits ESTRITAMENTE posteriores à data (incluir o do próprio dia aplicaria
  o ajuste duas vezes, 100% de erro num ponto).
- **`adjclose` não serve**, e a recusa é conceitual: ele ajusta também por DIVIDENDO, e
  patrimônio a mercado é quantidade × preço negociado, não retorno total.
- **O split é LIDO de `events.splits`, nunca inferido da série.** Inferir por degrau no
  preço seria recriar a ambiguidade que o `corporateEventHint` já declara — papel que
  caiu 50% num dia produz o mesmo degrau. Verificado contra o provedor real: WEGE3
  `2:1` (2021) e `13:10` (2018), MGLU3 `8:1`/`8:1`/`4:1`/`1:10`/`21:20`, PETR4 lista
  vazia, ZZZZ99 → `null` (404). O grupamento da MGLU3 (`1:10`, 27/05/2024) chega igual.
- **A notação é invertida uma vez, no parse.** O Yahoo publica `numerator:denominator`
  ("quantas ações passo a ter"); a B3 e o `Operation` escrevem `from:to`. Um `2:1` do
  provedor é o `1:2` do ledger. Inverter isso no consumidor trocaria desdobramento por
  grupamento; a conversão mora num lugar só.
- **`gmtoffset` é EXIGIDO, não adotado.** Adotar `-10800` acertaria hoje e erraria calado
  num horário de verão futuro, com o pregão caindo no dia — e no MÊS — errado. Fechamento
  de mês é exatamente onde um dia a menos muda o número.
- **Dia sem fechamento é OMITIDO**, nunca repetido, zerado ou tirado por média: a mesma
  regra do CDI. Já período inteiro sem pregão é série VAZIA sem estouro, e arrays de
  tamanhos diferentes ESTOURAM — `timestamp` e `close` são posicionais, e desalinhados
  dariam o preço de um dia com a data de outro.

**A conferência de split é de FATO, não é heurística.** O provedor DECLARA o evento; o
ledger tem ou não tem o lançamento. Duas diferenças em relação ao `corporateEventHint`:
o **grupamento entra** (lá ficou de fora porque o falso positivo cairia na melhor posição
da carteira; aqui não existe falso positivo desse tipo, porque a existência do evento não
é inferida do preço), e a resposta é uma lista, não uma pergunta. **Bonificação continua
fora**: `events.splits` não a traz, e ela também mexe no preço médio.

**A janela de ±5 dias corridos (`SPLIT_DATE_TOLERANCE_DAYS`) existe porque as duas datas
não são a mesma coisa e nunca serão**: o provedor marca o pregão EX, e quem lança à mão
usa o que tem no extrato — deliberação, anúncio, ou o dia em que a corretora atualizou a
posição. As duas condições do casamento são conjuntas, e **nenhuma sozinha basta**:

- **razão sempre exata, mesmo dentro da janela.** Um 1:3 lançado não explica um 1:2 do
  provedor — são dois eventos, e casá-los faria o que falta sumir do relatório. A
  comparação é por multiplicação cruzada em `Decimal`, não campo a campo, porque
  `110:100` e `11:10` são o mesmo evento escrito de dois jeitos e o provedor usa os dois
  (medido: ITUB4 publica as duas formas).
- **data sempre dentro da janela, mesmo com a razão idêntica.** Papel que desdobra
  costuma desdobrar de novo com a MESMA razão anos depois — MGLU3 tem dois `8:1`, 2017 e
  2019. Casar só por razão daria o de 2017 como explicação do de 2019, e o de 2019 nunca
  apareceria como faltando.

Verificado por mutação em 29/08/2026: afrouxar a tolerância para 10 dias derruba 2
testes, apertar para 2 derruba 3, ignorar a razão derruba 2, trocar `>` por `>=` no fator
acumulado derruba 1, fazer dia sem fechamento virar zero derruba 1, e ler o split sem
inverter a notação derruba 1.

### MARKET deixa de ser capturável e passa a ser RECONSTRUÍVEL

**É a mudança mais profunda desta sequência, e ela reverte uma premissa escrita neste
arquivo.** O Bloco 3e e o bloco B da cotação partiam de uma assimetria declarada:

> COST é reconstruível do ledger, MARKET só é capturável.

Essa frase era verdadeira enquanto o único preço acessível era o de HOJE. Com a série
histórica de fechamentos, **o preço de uma data passada passa a ser obtível** — e as três
regras que existiam por causa da premissa perdem a base ao mesmo tempo. Não é
flexibilização de regra: é a razão delas que deixou de valer.

**O que muda, e o que continua valendo:**

- **O backfill de MARKET deixa de ser impossível.** A recusa dizia, com todas as letras,
  que não era limitação temporária — e era, porque a limitação não estava no conceito e
  sim na fonte. Quantidade sempre veio do ledger (exata na data de corte), renda fixa
  sempre foi a modelo (exata, juros compostos são reproduzíveis): **o preço da ação era o
  único ingrediente irreproduzível, e deixou de ser.**
- **O CRON vira conveniência, não integridade** — exatamente o que já valia para COST
  desde o Bloco 3e. Se o disparo mensal falhar três meses, o backfill recompõe. Isso
  derruba o argumento que sustentava a captura mensal como obrigação: um ponto perdido
  deixa de ser buraco permanente na série.
- **A imutabilidade fica ASSIMÉTRICA, e a assimetria é a regra nova.** COST recalcula
  porque o passado muda (importação retroativa, evento corporativo lançado depois).
  MARKET era imutável porque regravar poria a foto de HOJE no lugar do histórico. Com
  fechamento histórico, regravar reaplica o preço DAQUELA data — e o valor pode mudar
  legitimamente, porque a QUANTIDADE mudou (o ledger corrigiu) ou porque um split
  faltante entrou. Então: **MARKET passa a ser recapturável a partir da série histórica,
  e continua imutável contra a captura a preço de hoje.** O que é recusado não é
  "regravar": é regravar com a foto errada.
- **O que NÃO muda: o preço de hoje continua não valendo para mês antigo.** A regra do
  "só o mês recém-fechado" existia para a captura a preço corrente, e para ela continua
  valendo integralmente.

**A dependência que isso cria, e que precisa estar clara para quem ler daqui a três
meses:** a série MARKET reconstruída depende do provedor estar íntegro no momento da
reconstrução, e o provedor é endpoint NÃO OFICIAL, sem contrato. COST depende só do banco
próprio. As duas séries deixaram de diferir em "uma é reconstruível e a outra não", e
passaram a diferir em **de quem** cada uma depende — o que é uma diferença menor, mas não
é nenhuma.

**E a dependência que o split cria:** reconstruir MARKET sem desfazer o ajuste do
provedor produz série silenciosamente ERRADA em todo ponto anterior a um desdobramento,
sempre para menos. Por isso a detecção de split não é feature vizinha desta: é
pré-requisito dela.

#### A reconstrução, implementada em 29/08/2026

**Sem migration nova**: o esquema já tinha o que faltava (`priceSource`, do Phase12). Tudo
abaixo é leitura, cálculo e payload.

- **`getMarketCompositionAt(userId, date, history?)`.** Com histórico, o preço de cada
  papel é o FECHAMENTO do corte; sem ele, é a cotação de hoje. São dois números
  diferentes para o mesmo mês, e é por isso que a linha declara qual dos dois a
  produziu.
- **`PriceHistoryService` baixa UMA série por papel, do primeiro negócio até HOJE.** Até
  hoje, não até o corte: um desdobramento POSTERIOR ao corte também ajusta os fechamentos
  anteriores a ele, e buscar só até o corte esconderia justamente o split que precisa ser
  desfeito. E uma vez por reconstrução, não uma por mês — o backfill percorre dezenas de
  meses sobre os mesmos papéis, e uma consulta por (papel × mês) contra um provedor não
  oficial é a forma mais rápida de ser bloqueado.
- **O preço do corte é o do ÚLTIMO PREGÃO ATÉ ELE**, não o do dia exato: 31 de julho pode
  ser sábado, e exigir a data exata faria o mês cair a custo por causa do calendário.
  `priceAsOf` diz qual pregão foi usado, então a aproximação nunca é silenciosa.
- **Toda linha MARKET nova nasce `HISTORICAL_SERIES`.** `CAPTURE` sobrevive só no que foi
  gravado antes disso — nada mais o escreve. É o que faz "reconstruído vence capturado"
  ser regra sobre o passado, e não uma escolha a cada gravação.
- **Reconstruir REGRAVA, com `recalculated` e `previousTotal`, no formato que COST já
  usava.** A assimetria mudou de lugar: não é mais "COST recalcula, MARKET congela", é
  "reconstrução regrava, captura a preço de hoje não". O que era proibido continua
  proibido — pôr a foto de hoje no lugar do histórico.
- **A ressalva do preço no `doesNotAnswer` depende da PROCEDÊNCIA.** Dizia sempre "o
  preço mais antigo usado é de X, que pode não ser o do fechamento do mês" — verdade na
  captura, falsa na reconstrução, onde o preço É o do último pregão até o fechamento.
  Manter a frase semearia dúvida justamente sobre o número certo. Em ponto `CAPTURE` ela
  continua inteira.
- **`staleMonthsWarning` deixou de afirmar a causa.** Dizia "o ledger deste mês mudou";
  com a reconstrução o valor também muda quando o ponto antigo era captura, e o
  diagnóstico estaria errado. Agora diz que o VALOR mudou.
- **Remover MARKET deixou de ser perda definitiva**, e o payload mudou junto: `recapturable`
  é `true` nas duas séries, e a `consequence` passou a separar DE QUEM cada uma depende —
  COST volta do ledger (banco próprio), MARKET volta do provedor, que pode não ter mais o
  papel.
- **`POST /patrimony/snapshots/backfill` passou a aceitar `basis` no corpo**, opcional com
  default COST: a rota não tinha corpo nenhum, e campo novo obrigatório em rota existente
  quebraria o `aloca-web` no ar.
- **Cripto fica fora da busca de histórico** (a cotação viria em dólar, e não há câmbio) e
  renda fixa não tem ticker. Pedir histórico delas geraria lacuna para papel que nunca teve
  preço a buscar, e lacuna que não pede providência é ruído.

**As três lacunas NÃO são intercambiáveis, e é o que o item do pré-IPO existe para
garantir:** `NOT_LISTED_YET` (o papel não era negociado naquele mês) não pede providência
nenhuma; `NO_HISTORY` e `UNKNOWN_TICKER` pedem conferir o ticker; `PROVIDER_UNAVAILABLE` só
pede tentar de novo. As duas primeiras produzem a MESMA lista vazia de fechamentos —
`firstTradeDate` é o que as separa, e sem ele a razão devolvida estaria errada em metade
dos casos, com cara de diagnóstico. O texto do pré-IPO diz também que, se o papel trocou de
ticker, o histórico anterior está sob o ticker antigo — porque é aí que o "papel novo" do
provedor costuma ser papel velho do usuário.

**O histórico é OPORTUNISTA, e nada é persistido.** Papel deslistado, ticker trocado ou
provedor fora do ar somem do preço, a posição entra pelo CUSTO e a lacuna sai no payload
(`historyGaps`), deduplicada por papel e razão — um papel deslistado aparece em todos os
meses, e repetir a lacuna cinquenta vezes esconderia as outras. **A tabela de fechamentos
diários foi recusada por ora**: sem ela, o pior caso é uma reconstrução mais pobre num dia
ruim, e reconstruir de novo conserta; com ela, o pior caso é uma tabela crescendo todo dia
para todo papel no free tier. Se o histórico do provedor encurtar de verdade, a decisão se
inverte — e aí é migration.

##### Medido contra Postgres 16 e o provedor real (29/08/2026)

App compilada, `NODE_ENV=production`, banco em container, por HTTP. Carteira: WEGE3
comprada em 02/2021 (antes do desdobramento 2:1 de 28/04/2021), ASAI3 comprada em 11/2020
(a primeira negociação do papel é 01/03/2021) e ZZZZ99, que não existe.

- **A recusa nomeou os dois eventos** — `WEGE3 em 2021-04-28 (1:2); ASAI3 em 2021-08-12
  (1:5)` — e **zero linha foi gravada**. O 1:5 da ASAI3 não estava no plano: apareceu do
  dado real, que é o que este tipo de medição serve para trazer.
- **A janela de ±5 dias, ponta a ponta**: o mesmo desdobramento lançado com 7 dias de
  defasagem seguiu recusado; corrigido para 3 dias, o backfill passou. Os 69 meses foram
  gravados.
- **Os valores batem com uma conta independente feita direto do provedor**: fev/2021
  10.855,00, mar/2021 11.198,00 e abr/2021 11.096,50. Os três exercitam coisas diferentes —
  fevereiro usa o fator 2 de um split que só aconteceu em abril; março usa o fator 5 de um
  split de agosto, cinco meses DEPOIS do corte; abril já está com a quantidade dobrada e
  fator 1, porque o split é anterior ao corte.
- **`previousTotal`**: um ponto de 2021-03 forjado como `CAPTURE` (9.999,00, `priceAsOf`
  de 2026-08-29) foi regravado pela reconstrução para 11.198,00, com `recalculated: true`,
  `previousTotal: 9999.00` e o `priceAsOf` indo para 2021-03-31 — que é a melhora inteira
  resumida num campo.
- **As lacunas saíram nomeadas**: `ASAI3 NOT_LISTED_YET` e `ZZZZ99 UNKNOWN_TICKER`, as
  duas com a posição dentro do total, a custo.
- COST inalterado (69 meses, sem `historyGaps`), 787 testes unitários, e as 83 suítes
  gated (17 de constraint, 63 de isolamento, 3 do anual frio) passando no mesmo banco.

**Verificado por mutação:** trocar `>` por `>=` no fator acumulado derruba 2 testes; tirar
a distinção de pré-IPO derruba 1; exigir fechamento na data exata do corte derruba 1; e
fazer um papel que falha derrubar os outros derruba 1.

#### A decomposição do mês: `G = V_fim − V_início − F` (30/08/2026)

**Sem migration, derivada na leitura, mensal.** A granularidade diária ficou fora: exigiria
preço de todo dia para todo papel, e o ganho diário não responde nenhuma pergunta que a
pessoa faça.

A série a mercado sobe por dois motivos que não se parecem em nada — o dono aportou, ou o
patrimônio rendeu — e a curva mostra os dois somados. `netFlow` é o dinheiro que atravessou
a fronteira da carteira no mês; o que sobra da variação é ganho.

- **O fluxo é o financeiro EFETIVO**: compra entra com as taxas somadas, venda sai com elas
  subtraídas — o mesmo número do movimento de caixa do Bloco 3c. **Usar `ΔCUSTO` no lugar
  estaria errado, e em silêncio**: a venda reduz o custo pelo PREÇO MÉDIO das cotas
  vendidas, não pelo valor recebido, então num mês com venda lucrativa a diferença
  apareceria como ganho — ganho que já tinha sido contado quando o papel valorizou.
- **Uma consulta por fonte para a série INTEIRA**, não uma por mês: 69 pontos × 3 consultas
  contra o Neon no free tier é a diferença entre a tela abrir e a tela demorar.
- **Evento corporativo não é fluxo** (muda quantidade, não valor a mercado). **Dividendo e
  JCP também não** — e é aí que mora o vazamento, abaixo.
- **Resgate de renda fixa sai pelo valor BRUTO**, que é como a aplicação estava dentro de
  `V`. Resgate sem valor gravado é IGNORADO, não subtraído como zero: zero faria o ganho do
  mês absorver o resgate inteiro como prejuízo.

**AS QUATRO RECUSAS, e por que recusar é melhor que estimar.** Número errado com cara de
rendimento é o pior desfecho possível numa tela de patrimônio — pior que campo vazio, que
ao menos se percebe. `value` vem `null` com a razão escrita quando:

1. **a composição mudou** (rótulo `valuation` diferente entre os dois meses);
2. **o contador de posições sem cotação saiu do zero** (ou entrou nele) — é o caso que o
   rótulo sozinho não pega: a PETR4 a custo em julho e cotada em agosto faz a chegada da
   COTAÇÃO virar valorização fabricada;
3. **um mês é CAPTURA e o outro é reconstrução** — os dois preços são de dias diferentes
   por natureza, e a distância entre eles entraria no ganho;
4. **o mês anterior falta na série** (ou é o primeiro ponto): a diferença cobriria mais de
   um mês, e o campo promete o ganho DO mês.

**O limite da checagem de composição está declarado, e não é pequeno**: o ponto guarda
QUANTAS posições entraram a preço e a custo, não QUAIS. Uma troca — PETR4 sai do custo e
VALE3 entra — mantém os contadores e passa. O que a checagem pega é a mudança de base
visível no ponto, que é o caso comum.

**O VAZAMENTO DO PROVENTO SAIU NO `doesNotAnswer` DESDE O PRIMEIRO DIA**, inclusive nos
pontos que TÊM ganho. Provento não era modelado como saída de caixa: na data-ex o preço
cai, a posição não muda, e `G` saía menor exatamente pelo valor do dividendo. **No Brasil
isso é quase toda carteira** — sem a frase, a carteira de dividendos pareceria a que menos
rende, que é a conclusão oposta à verdade. O IR e o IOF retidos num resgate de renda fixa
vazam do mesmo jeito e entram na mesma frase.

⚠️ **Fechado pelo Bloco 4b (08/09/2026), e a frase MUDOU em vez de sair.** Provento
lançado agora entra em `F`, na DATA-EX. O que continua vazando é o provento NÃO lançado —
o vazamento deixou de ser estrutural e virou condicional ao lançamento, e é por isso que a
ressalva permanece, dizendo quantos entraram no mês e admitindo o que falta. A razão de
não tratá-los como fluxo estava escrita aqui como "`totalAmount` não declara se é bruto ou
líquido, e o JCP tem 15% retido — o número seria inventado": o 4b resolveu isso DEFININDO
o campo como o líquido creditado e declarando os 15% do JCP como vazamento da mesma
família do IR de renda fixa, em vez de gravar um número no escuro. Ver "Provento como
entrada de caixa".

Quando a parte a custo é ESTÁVEL nos dois meses (não há troca de base), o ganho é
calculado e a ressalva sai junto: essa parte não varia, e o ganho vale só para o resto.

**A PORCENTAGEM DEIXOU DE ESTAR FORA em 09/09/2026** — ver "Rentabilidade do mês" logo
abaixo. O que caiu foi o primeiro dos três argumentos deste parágrafo ("uma porcentagem
esconde o viés pior que um valor absoluto"), e caiu porque o provento entrou no ganho:
o vazamento que mais contaminava a razão passou a ser descontado. Os outros dois — a
recusa grosseira e a política de convergência — eram sobre XIRR, e o XIRR continua fora.

**XIRR ficou de fora, e a recomendação é que continue.** Não é o custo do solver (é
Newton sobre uma NPV, e o `decimal.js` faz expoente fracionário). São três coisas: os
mesmos vazamentos o contaminam, e uma PORCENTAGEM esconde o viés pior que um valor
absoluto — R$ 927,90 se compara com os dividendos recebidos, "8,4% a.a." não; a recusa
ficaria grosseira, porque uma única troca de base no período derrubaria o número do
período INTEIRO, e numa série jovem isso é o caso comum; e falta política de convergência
e de múltiplas trocas de sinal, que nunca pode devolver número plausível em silêncio. O
passo intermediário barato, se a pergunta apertar, é o ganho ACUMULADO num intervalo —
soma dos meses calculáveis, recusando o intervalo se algum mês foi recusado. Aditivo, sem
solver, e com a mesma honestidade de recusa.

##### Medido contra Postgres 16, com cotação real (30/08/2026)

Carteira: PETR4 comprada em 05/2026 (100 @ 30,00 + 9,90), reforço em 07/2026 (50 @ 36,00 +
5,10), **dividendo de R$ 180,00 lançado em 20/07** e um papel sem cotação comprado em
06/2026.

- **Julho**: `V_ini` 3.780,00, `V_fim` 6.513,00, `F` 1.805,10, **`G` 927,90** — conferido à
  mão. **O dividendo NÃO entrou em `F`**, e é exatamente o vazamento: com ele como saída,
  `G` seria 1.107,90. A diferença é o valor do provento, como a frase diz.
- **Junho recusado** por troca de base (maio `MARKET`, junho `MISTA`, depois da compra do
  papel sem cotação), com os dois rótulos na mensagem.
- **Julho contra junho, ambos `MISTA` com a mesma posição a custo**: ganho calculado, com a
  ressalva de que essa parte não varia.
- **Recusa por adjacência** medida apagando o ponto de junho: julho passou a apontar o
  anterior como 2026-05 e recusou.
- **Recusa por procedência** medida forçando junho a `CAPTURE`: julho reconstruído contra
  junho capturado recusou com "não foram apurados do mesmo jeito".
- **O recorte não tira o ganho do primeiro ponto**: pedindo só julho, o ponto anterior veio
  do banco (junho) e `G` saiu 927,90 igual.

**Verificado por mutação:** não descontar o fluxo derruba 4 testes; tirar a checagem de
troca de base derruba 3; tirar a de adjacência derruba 1; tirar o vazamento do provento da
frase derruba 1; somar as taxas na venda em vez de subtrair derruba 1; e fazer resgate sem
valor gravado virar zero subtraído derruba 1.

## Provento como entrada de caixa — Bloco 4b (08/09/2026)

**A maior lacuna que o app admitia ter.** Dividendo e JCP existiam no ledger desde a
Fase 2 (`OperationType.DIVIDEND`, `JCP`, `operations.totalAmount`), mas não tocavam o
caixa: `POST /operations` recusava `cashAccountId` com 400. O dinheiro chegava no banco e
o app não sabia — e, pior, o `doesNotAnswer` do ganho declarava o vazamento em toda tela
sem ter como fechá-lo: na data-ex o preço cai, a posição não muda, e o ganho saía menor
exatamente pelo valor do provento. Numa carteira brasileira isso é quase todo mês.

Migration `Phase15ProventoCashBridge1787400000000` — **uma só, e não é a que se
esperava**.

### A sondagem que mudou o desenho, antes de qualquer código

Quatro achados, medidos contra Postgres 16 com as 29 migrations:

1. **O ledger já tinha tudo.** O enum e o `totalAmount` existem desde a Phase2. O 400 era
   uma linha de guarda em `resolveCashAccount`, não falta de modelo.
2. **O CHECK proibia `operationId` em qualquer linha que não fosse `TRANSFER`.** Medido:
   `INCOME` com `operationId` era RECUSADA pelo banco, com e sem categoria. Provento
   vinculado era **impossível**, não improvável.
3. **A razão fiscal da recusa do 3c estava errada** — ver a correção registrada lá.
4. **Caixa não é patrimônio.** `getCurrentTotal` soma posições e renda fixa e **nunca**
   `accounts`. É o achado que decidiu tudo o que vem abaixo.

### Onde o provento mora: nos DOIS, e a operação é a dona

Mesma forma do Bloco 3c. A operação é o FATO (ativo, custódia, data-ex, valor); a
transação é a CONSEQUÊNCIA de caixa, que nasce e morre dentro do `OperationsService`, na
MESMA transação de banco, vinculada por `transactions.operationId`. `cashAccountId`
segue OPCIONAL — quem usa só a carteira registra o provento sem conta nenhuma.

- **Só transação** perderia ativo e custódia, então `getNetFlowsByMonth` nunca poderia
  atribuir o valor à carteira e o vazamento continuaria inteiro, só mudando de lugar. E
  exigiria categoria, o que bate de frente com o "Não fazer" que proíbe semear
  "Dividendos"/"JCP".
- **Só operação** (contar em `F` sem tocar o caixa) fecharia o ganho e deixaria o SALDO
  errado — o mesmo furo que o 3c fechou para compras.

### `INCOME`, e não `TRANSFER` — a decisão que custou a migration

**A forma `TRANSFER` + `operationId` já era aceita pelo CHECK: este bloco caberia sem
migration nenhuma.** Foi recusada de propósito, e o registro existe para ninguém
"simplificar" isso depois.

`TRANSFER` significa, neste projeto, o mesmo dinheiro mudando de lugar DENTRO do
patrimônio — e é por isso que ela fica fora de todo total de receita e despesa. O caixa
está FORA do patrimônio (achado 4), então o provento atravessa a fronteira da carteira
para dentro dele. Dinheiro que atravessa para dentro do caixa é receita.

Como `TRANSFER`, o número do saldo sairia certo e o SIGNIFICADO errado: o provento nunca
apareceria em `income` do resumo do mês nem na tela Início. Significado é o que a próxima
feature lê.

**Não há contagem dupla justamente porque o caixa não está em `V`**: o provento sai do
patrimônio (entra em `netFlow`, na data-ex) e entra na receita do mês (na data de
pagamento). Dois lados de um evento.

A migration afrouxa o ramo `ELSE` do `chk_transactions_transfer_shape` para admitir duas
formas: receita/despesa comum (sem operação, com snapshot de categoria — literalmente o
predicado de antes) e provento vinculado (`INCOME`, com operação, sem categoria).
**`EXPENSE` com `operationId` segue impossível**: não há evento de ledger que tire
dinheiro do caixa e não seja compra, e compra é `TRANSFER`.

### ⚠️ CONTRATO PARA O FRONT: `operationDate` MUDA DE SIGNIFICADO SEM MUDAR DE FORMA

**É o item mais fácil de esquecer deste bloco inteiro, e o único que não quebra nada ao
ser esquecido.**

Em `DIVIDEND` e `JCP`, `operationDate` passa a ser a **DATA-EX** — o dia em que o direito
nasceu e o preço caiu —, e **não** o dia em que o dinheiro entrou na conta. A forma do
campo não mudou: mesma string de data, mesmo lugar, mesmo validador. Nada falha, nada
avisa, e nenhum teste do front quebra.

**O rótulo da TELA é a única coisa que separa quem informa a data certa de quem informa a
errada.** Um formulário que continue dizendo "Data" ou "Data do recebimento" vai colher
data de pagamento no campo da data-ex — e o efeito não é um campo errado numa lista: é o
ganho do mês saindo maior do que foi, porque `F` desconta o provento num mês em que a
queda de preço não aconteceu.

A data em que o dinheiro entrou é o campo NOVO, `paymentDate`, opcional, com default =
`operationDate`.

### As duas datas, e por que `F` usa a data-ex

- **`operationDate` (data-ex)** é o que `getNetFlowsByMonth` atribui, porque é nela que o
  preço cai — e é essa queda que `V_fim` e `V_início` já enxergam pelo fechamento.
- **`paymentDate`** é o que vai nas TRÊS datas da linha de caixa (competência, vencimento
  e pagamento), porque o saldo só pode mudar quando o dinheiro existe.

Atribuir `F` na data de pagamento apenas MOVERIA o vazamento, e o DOBRARIA quando as duas
cruzam a virada do mês (ex em 28/07, pagamento em 15/08 — o caso comum): julho
subestimado pelo valor cheio, agosto superestimado pelo mesmo valor.

**Consequência assumida, e ela sai no payload:** um provento com ex em julho e pagamento
em agosto aparece na receita de AGOSTO e no ganho de JULHO. Os dois estão certos.

`paymentDate` é RECUSADO com 400 em compra e venda, na criação e na edição: ali a
liquidação (D+2) não é modelada, e aceitar o campo para ignorá-lo faria o usuário
acreditar que informou o dia em que o dinheiro andou.

**A edição tem regras OPOSTAS nos dois casos, e trocá-las quebra um lado em silêncio:**
em compra, mover `operationDate` MOVE o crédito (caso 2 do aviso de `writeCashMovement`);
em provento, corrigir a data-ex NÃO move o crédito — o dinheiro entrou no dia em que
entrou, e movê-lo junto reescreveria o saldo de um mês por causa de uma correção que não
é sobre ele. Para mover o crédito, informa-se `paymentDate`.

### Dividendo × JCP: o modelo distingue pelo tipo, e mais nada

`totalAmount` passa a ser definido como o **valor LÍQUIDO CREDITADO** — o que aparece no
extrato e o que de fato atravessou para o caixa. Os 15% retidos do JCP viram vazamento
DECLARADO, da mesma família do IR e do IOF retidos num resgate de renda fixa, que a série
já declarava e com que já convivia.

**A apuração fiscal não muda em NADA, e isso foi conferido no código, não deduzido:**
provento não aparece em nenhum arquivo de `src/tax/`, e `totalIrWithheldAtSource` sai dos
resgates de renda fixa.

**Bruto × líquido para o informe de rendimentos ficou para bloco próprio, e a razão é o
método:** exigiria `totalAmount` bruto mais uma coluna `irWithheldAtSource`, ou seja uma
SEGUNDA migration e mudança no relatório anual. Decidir junto com a ponte de caixa
esconderia qual das duas mudou o número — e este projeto mede uma coisa de cada vez
exatamente para não ficar sem saber.

### ⚠️ A RESSALVA DO GANHO MUDOU DE TEXTO EM VEZ DE SAIR

**O ponto mais delicado do bloco.** Antes dele o vazamento era ESTRUTURAL, e a frase dizia
isso. Agora o provento LANÇADO entra em `netFlow`, e o vazamento passou a ser
**condicional ao lançamento**.

Apagar a frase teria sido o erro: quem não lança o provento continua com o ganho
subestimado, do mesmo jeito e pelo mesmo valor, e passaria a não ter nada na tela dizendo
isso — **um vazamento declarado viraria um não declarado, que é pior do que estava**.

Então a frase passa a dizer o ESTADO: quantos proventos entraram no mês, quanto somam, e
que o não lançado continua fora. Mês sem provento lançado recebe a frase inteira de
antes — é indistinguível de um mês sem provento nenhum, e é isso que ela precisa admitir.

O texto **varia mês a mês**: o front renderiza como veio e nunca compara com constante.

`PatrimonyService.getProventoCountsByMonth` é uma consulta agregada para a série INTEIRA,
no mesmo desenho do `getNetFlowsByMonth` — uma por ponto seriam dezenas contra o Neon a
cada abertura do gráfico.

**As quatro recusas do ganho não mudaram uma linha**, e foi conferido: elas olham
composição, contagem de posições sem cotação, procedência do preço e adjacência, e
nenhuma toca `F`.

### Provento sobre posição zerada: PERGUNTA, nunca recusa

Acontece direto, e por dois motivos legítimos: a data-ex pode ser anterior à venda
(passou a ex, vendeu, recebeu semanas depois), e a posição pode ter estado em OUTRA
corretora na data-ex — transferência de custódia zera o par de um lado sem zerar o fato.
Recusar erraria os dois.

Mas o silêncio total também não serve, e **o risco é assimétrico**: uma data-ex errada,
num mês em que a posição já não existia, FABRICA ganho — `F` desconta o provento e a
queda de preço correspondente nunca entrou em `V`.

Por isso a forma do `corporateEventHint`: `custodyHint` oferece as duas leituras e manda
conferir, sem afirmar qual é. A chave é **OMITIDA** quando não há o que perguntar — um
`null` fixo treinaria a ignorar o campo. A posição consultada é a da DATA-EX, nunca a de
hoje: vender depois da data-ex é o caso legítimo mais comum, e usar a posição atual
perguntaria justamente nele.

Nada mudou no `position-calculator`: provento já era no-op para quantidade e custo, e
`listPositions` já filtrava par com quantidade zero. Não nasce linha fantasma.

### `dinheiroBr`, e por que ela mora em `common/text/pt-br.ts`

A ressalva nova interpolava `toFixed(2)` e saía *"somando R$ 300.00"* num app inteiro em
português, ao lado de uma barra que o `aloca-web` escreve "R$ 300,00". **É a mesma doença
que a data ISO que aquele módulo já documenta**: o formato do CONTRATO está certo
(`1234.50` não tem ambiguidade entre máquinas, e é como o `DecimalSerializerInterceptor`
serializa todo valor); o erro é interpolá-lo dentro de frase.

`dinheiroBr` não devolve o "R$": o símbolo é da frase, não do número. O `accounts.service`
tinha a mesma ocorrência e foi corrigido junto — era a única outra fora de `@Api*`.

### Medido contra Postgres 16 (08/09/2026)

Container, app compilada, `NODE_ENV=production`, por HTTP, com o processo subido de um cwd
FORA do projeto para que o `.env` (que aponta para o Neon) não fosse lido.

- **up / down / up**, com as CINCO formas de linha pré-4b gravadas no schema ANTIGO e
  presentes durante o `up`: as 5 sobreviveram, e **nenhuma viola o CHECK novo** — provado
  duas vezes, pelo predicado rodado linha a linha e pelo próprio `ADD CONSTRAINT`, que
  valida a tabela inteira e passou.
- **O `down` RECUSA com provento vinculado presente**, sem deixar a migration meio
  revertida (constraint intacta, `migrations` intacta, 6 linhas preservadas) — apagar a
  linha faria o saldo encolher sem nada ter sido gasto. Desfeita a ponte, o `down` passa e
  `operations.totalAmount` continua lá.
- **A guarda do `up` para com a razão por extenso** quando existe linha malformada:
  medido desligando o CHECK e inserindo uma receita sem snapshot de categoria.
- **`DROP CONSTRAINT IF EXISTS`**, pela mesma razão do `DROP TABLE IF EXISTS` da
  Phase10: isto roda no BOOT, e derrubar o serviço por não achar uma constraint que a
  própria migration recria duas linhas abaixo seria indisponibilidade total.
- **Fluxo por HTTP**: compra debitando 3.009,90 (`TRANSFER`/`DEBIT`), provento de 180,00
  creditando (`INCOME`/`CREDIT`) com saldo indo a 7.170,10, a linha em Lançamentos saindo
  `INCOME` com `categoryId` e snapshot NULOS, competência 08/2026 e vencimento 14/08 para
  uma data-ex de 20/07, o 409 ao tentar editá-la em Lançamentos, `income` de julho em 0,00
  contra 180,00 em agosto, JCP sem `paymentDate` caindo na própria data-ex, os dois 400 e
  a pergunta da custódia zerada.
- **O GANHO, que é o ponto do bloco**: com `V_ini` 10.000,00, `V_fim` 10.500,00 e nenhum
  aporte, `G` saiu **500,00 sem o provento e 800,00 com ele** — a diferença é exatamente
  os R$ 300,00, que é o vazamento fechando. O mês do PAGAMENTO (agosto) não recebeu fluxo
  nenhum. O `monthlyGain` do dashboard saiu igual, 800,00.
- 924 testes unitários, mais 25 de constraint (eram 17; os 8 novos são a forma do
  provento), 63 de isolamento e 3 do anual frio, todos no mesmo banco. Lint sem erro novo
  (os `ConflictException` não usados são anteriores a este bloco).
- `migration:generate` contra o schema medido propõe **só o desvio conhecido** da FK
  `fk_transactions_operation` — o `@Check` da entity casa com a migration.

**Verificado por mutação (11 delas, 11 quebras):** somar o provento em vez de subtrair
derruba 3 testes; fazê-lo nascer `TRANSFER` derruba 4; atribuir o caixa na data-ex em vez
da de pagamento derruba 1; a ressalva sumir quando há provento lançado derruba 2; a
ressalva perder a metade do "não lançado" derruba 1; pôr a conta no destino como na venda
derruba 3; tirar a direção do tipo e voltar a deduzi-la da coluna derruba 1; transformar a
pergunta da custódia em recusa derruba 1; usar a posição de hoje em vez da da data-ex
derruba 1; a data de pagamento passar a seguir a data-ex na edição derruba 2; e a compra
passar a preservar a data antiga do crédito derruba 2.

## Rentabilidade do mês — Modified Dietz (09/09/2026)

**SEM MIGRATION, e foi conferido**: `migration:generate` contra o banco medido propõe só
o desvio conhecido da FK de `operationId`. Tudo aqui é leitura sobre colunas que já
existiam — `V_ini`/`V_fim` estão em `patrimony_snapshots`, e os fluxos saem de
`operations`/`fixed_income_applications`.

### ⚠️ A RECUSA ANTERIOR CAIU, E NÃO FOI AFROUXAMENTO

Havia um teste explícito — *"NÃO devolve porcentagem: rentabilidade é outra conta"* — que
falhava se qualquer campo com `percent` aparecesse em `monthlyGain`. Ele era a decisão
escrita, não descuido, e a razão dele era: **a razão herdava os vazamentos do ganho,
escondidos atrás de um número que parece exato**, sendo o provento o pior deles porque
sai todo mês numa carteira brasileira.

**A premissa caiu com o Bloco 4b**: o provento lançado passou a ser descontado do
`netFlow`, então o viés que contaminava a razão diminuiu. **Não sumiu** — provento NÃO
lançado continua vazando —, e é por isso que o `doesNotAnswer` continua saindo em todo
ponto, inclusive nos que têm porcentagem. O que substituiu a recusa geral foi uma recusa
ESPECÍFICA (a quinta, abaixo) mais a ressalva que declara o que a taxa ainda não vê.

### Qual razão, e por que as simples caem

`G / (V_ini + Σ Fᵢ × pesoᵢ)`, com `pesoᵢ = (dias do mês − dia do fluxo) / dias do mês`.

Medido em 09/09/2026 sobre os mesmos cenários (V_ini 10.000, ganho real de 100):

| cenário | `G/V_ini` | `G/(V_ini+F)` | média das pontas | **Dietz** |
| --- | --- | --- | --- | --- |
| aporte de 5.000 no dia 25 | 1,00% | 0,67% | 0,80% | **0,92%** |
| aporte de 5.000 no dia 1 | 1,00% | 0,67% | 0,80% | **0,67%** |
| mês sem fluxo (ganho 300) | 3,00% | 3,00% | **2,96%** | 3,00% |

- **A média das pontas erra o caso mais fácil**: num mês sem aporte nenhum ela dá 2,96%
  onde a resposta é 3,00%, porque `V_fim` já contém o ganho que se quer medir. Um
  denominador que erra quando nada acontece não merece os casos difíceis.
- **`G/V_ini` e `G/(V_ini+F)` são CEGAS AO DIA**: dão o mesmo número nas duas primeiras
  linhas, que são meses diferentes. Cada uma acerta uma e erra a outra.
- **Dietz é a única que se move**, e para o lado certo nas duas.

**Capital investido (base de custo) ficou de fora por SIGNIFICADO**: responde uma pergunta
acumulada, e como denominador de um mês o capital de anos atrás não é o capital em risco
naquele mês. É métrica legítima, de outro bloco.

**O peso é por dia CORRIDO**, e a diferença para o CDI é deliberada: a base 252 conta dia
útil porque lá o rendimento só acresce em pregão; aqui o denominador mede EXPOSIÇÃO DE
CAPITAL, e o dinheiro fica exposto no fim de semana. É a mesma disciplina da regra das
duas contagens de dias na renda fixa — convenção certa no lugar certo.

### Os fluxos datados são a MESMA fonte de `F`

O dia já existia e era jogado fora: o laço recebia `add(op.operationDate, …)` e truncava
para o mês na linha seguinte. `getDatedFlowsByMonth` passou a ser a fonte, e
`getNetFlowsByMonth` a somar dela. **Duas agregações independentes sobre as mesmas linhas
dariam a chance de o ganho e o denominador discordarem** — e a divergência apareceria como
uma porcentagem que não bate com o valor ao lado dela. Zero consulta nova.

### ⚠️ A QUINTA RECUSA, com LIMIAR PROVISÓRIO

As quatro recusas do ganho são herdadas sem exceção: se `value` é nulo, `percent` é nulo —
garantido por construção, porque `attachPercent` só é chamado no fim do caminho feliz.

A quinta é própria da divisão, e foi medida:

    vendeu tudo no dia 5   → G 100 / denominador 1.666,67 = 6,00%
    vendeu tudo no dia 28  → G 100 / denominador 9.333,33 = 1,07%

O mesmo R$ 100 vira 6,00% ou 1,07% conforme o tempo de exposição. A aritmética está certa
nos dois; chamar o primeiro de "rentabilidade do mês" é que não está.

**O CRITÉRIO**: `denominador / max(V_ini, V_fim)` ≥ `MIN_EXPOSURE_RATIO`. A razão tem
leitura direta — para um capital único presente por `d` dias de um mês de `D`, o
denominador é `V × d/D` e o pico é `V`, então **a razão É a fração do mês em que o capital
ficou exposto**.

**O VALOR É PROVISÓRIO: `0,25`** (um quarto do mês ≈ uma semana). Foi escolhido pelo
critério, não por ser redondo — mas **não foi calibrado com carteira real, porque não
existe uma**: o banco está vazio desde 20/08/2026.

**O teste fixa o CRITÉRIO, não o número**, e isso é o que torna a calibração barata:
`dietz.util.spec.ts` prova a propriedade (a razão é a fração exposta) e deriva a fronteira
DA PRÓPRIA CONSTANTE. Medido em 09/09/2026: com o limiar em **0,25 / 0,40 / 0,60 os 12
testes passam**; em **0,10 um falha** — o que limita a calibração por baixo, porque abaixo
de ~0,17 o caso dos 6,00% voltaria a ser aceito. Recalibrar é trocar o número em
`dietz.util.ts`; para descer abaixo do piso é preciso argumentar contra a medição.

Sentido do erro, para quem calibrar: subir recusa mais meses (mais silêncio, menos número
duvidoso); descer aceita mais (mais número, mais chance de um 6,00% que ninguém sabe ler).

### `percent` nulo com `value` presente é um ESTADO NOVO

E é por isso que a taxa tem recusa própria em vez de zerar o ganho junto: **o valor
absoluto continua verdadeiro num mês de exposição curta** — foram R$ 100 mesmo. O que não
dá para afirmar é a taxa. Quando quem recusou foi o GANHO, `percentRefusedBecause` fica
NULO: a razão está em `refusedBecause`, e duplicá-la faria a tela mostrar a mesma frase
duas vezes.

### Achado anterior a este bloco, registrado e NÃO corrigido aqui

**O mês que sai do ZERO é recusado pela troca de base**, antes de a taxa ser cogitada.
`compositionOf` ignora linha zerada ao montar o rótulo — decisão certa e documentada, para
que uma carteira só de ações não saia MISTA por causa das classes em zero. Mas um ponto
INTEIRAMENTE zerado fica sem rótulo e cai no default COST, então "vazio → com dinheiro"
vira COST → MARKET e bate na primeira recusa.

A recusa é defensável; a RAZÃO exibida fala de troca de base quando o que houve foi
carteira vazia. Não foi corrigido aqui porque é comportamento do GANHO, não da taxa, e
mexer nele de carona misturaria dois blocos. Está com teste que fixa o comportamento atual.

(A propriedade que isso esconde — Dietz não divide por `V_ini`, então sobrevive ao início
do zero — está provada onde mora, no teste do util.)

### CDI ficou para bloco próprio

Cabe tecnicamente: `CdiSeriesService.window()` + `compoundFactor(rates, 100)` já existem,
testados, com a propriedade de composição garantida. Ficou de fora por três razões, em
ordem de peso:

1. **A cobertura é uma família de recusa inteira e independente.** A regra da casa é nunca
   extrapolar taxa ausente e declarar até onde a série vai. Um mês cujo CDI está incompleto
   não pode virar "rendeu X% do CDI" — precisa da própria recusa, sem relação nenhuma com
   as cinco acima. Empilhar as duas famílias num bloco só dobra a superfície sem que
   nenhuma fique melhor.
2. **A comparação é parcialmente circular**: `V` inclui renda fixa, e um CDB a 110% do CDI
   vai reportar ~110% do CDI. Não é erro, mas exige decidir o RECORTE (carteira toda? só
   variável?), que é decisão própria.
3. **Ordem**: comparar um número a um benchmark antes de o número ser confiável inverte a
   sequência.

### Medido contra Postgres 16, por HTTP (09/09/2026)

App compilada, `NODE_ENV=production`, banco em container, com o processo subido de um cwd
FORA do projeto. **Julho de 2026 tem 31 dias**, e é por isso que os números batem com a
tabela do desenho com um centavo de diferença — o cálculo usa o mês real, não 30 fixo:

| cenário | ganho | rentabilidade |
| --- | --- | --- |
| aporte de 5.000 no dia 25 | 100,00 | **0,91%** |
| mesmo aporte, no dia 1 | 100,00 | **0,67%** |
| mês sem fluxo | 300,00 | **3,00%** |
| vendeu tudo no dia 5 | 100,00 | **RECUSADA** |
| vendeu tudo no dia 28 | 100,00 | **1,11%** |

A recusa saiu com a frase: *"O dinheiro ficou investido só cerca de 16% do mês, e uma taxa
apurada sobre tão pouco tempo não é comparável com a de um mês inteiro… O ganho em reais
continua valendo."*

E o `GET /dashboard/summary` devolveu **0,91% — dígito a dígito o mesmo da série**, que é
o que a existência de `getLatestMarketGain` garante.

945 testes unitários, mais 25 de constraint, 63 de isolamento e 3 do anual frio no mesmo
banco.

**Verificado por mutação (6 delas, 6 quebras):** peso constante 1 (Dietz vira o
denominador cego ao dia) derruba 11 testes; mês fixo em 30 dias derruba 2; desligar a
quinta recusa derruba 1; o pico virar só `V_ini` derruba 3; a taxa sobreviver à recusa do
ganho derruba 13; e `F` deixar de sair dos fluxos datados derruba 6.

## Lançamento recorrente — Bloco 5 (10/09/2026)

Salário, aluguel e assinatura eram digitados todo mês. A regra que os gera passa a
existir, e as ocorrências são lançamentos comuns em tudo — pagam, editam, cancelam e
excluem pelas rotas de sempre.

Migration `Phase16RecurrenceRules1787410000000`. **Semanal e quinzenal ficam FORA da v1**,
e não por esquecimento: o passo delas não é mês nenhum, e a competência é mensal em todo o
resto do app (fatura, orçamento, resumo). `intervalMonths` cobre mensal (1) e anual (12).

### ⚠️ DUAS MUDANÇAS DE CONTRATO QUE ASSUSTAM SEM SER BUG

**São as duas coisas para levar ao front antes de qualquer tela.** Nenhuma é defeito, e
as duas mudam número que já estava na tela.

1. **`GET /transactions/summary` SEM `month` passa a somar o futuro.** Medido em
   10/09/2026 com uma regra de R$ 1.500: o resumo sem mês devolveu **19.500,00** (as 13
   competências materializadas) contra **1.500,00** do mês corrente. Até aqui o "sem mês"
   somava quase só passado, porque o único futuro eram parcelamentos.
2. **`GET /budgets` de um mês FUTURO passa a ter `spent`.** Medido: orçamento de 03/2027
   criado hoje já nasce com `spent` de 1.500,00. É gasto PREVISTO, e o orçamento não tem
   como dizer isso — ele soma o que está lá.

Nos dois casos o número está certo e a PERGUNTA é outra. A ressalva viaja no
`doesNotAnswer` da regra, mas quem renderiza o resumo e o orçamento não lê aquele payload:
**decidir se a tela diz algo é decisão do front, e está em aberto.**

### O que a recorrência É: regra em tabela, ocorrências materializadas

Sondado antes de desenhar, contra Postgres 16 com as 29 migrations. Reusar
`parentTransactionId` (o caminho do parcelamento) foi **medido e descartado**:

- a FK auto-referente de `transactions` é `ON DELETE CASCADE`: apagar o "pai" levou junto
  as ocorrências **JÁ PAGAS** — sobraram zero linhas. Apagar a regra passaria a apagar
  histórico, sem desfazer;
- soft-deletar o pai deixou **3 filhos VIVOS** apontando para uma linha invisível;
- `installmentNumber`/`installmentTotal` são `NOT NULL default 1`: série SEM FIM não tem
  total que caiba ali, e `updateSeries` ancora por `installmentNumber`.

**Derivar na leitura também foi descartado**, e a razão não é performance: o app inteiro é
SQL sobre `transactions` — o saldo lê `PAID`, a fatura agrupa por (`accountId`,
`competenceDate`), o `spent` agrupa por `categoryId`. Ocorrência virtual não pode ser paga
(`/pay` grava numa LINHA), não entra em fatura e não se edita sozinha. A regra da casa
("saldo é derivado, nunca materializado") **não se aplica**: lá o número é função de linhas
que já existem; aqui a linha É o fato.

### ⚠️ O HORIZONTE É PROVISÓRIO, COM O CRITÉRIO ESCRITO

**O CRITÉRIO: materializa até onde alguma TELA EXISTENTE consegue pedir** — orçamento e
fatura são mensais, o relatório fiscal é anual. **O VALOR — 12 meses — é palpite**, na
mesma forma de `MIN_EXPOSURE_RATIO` (0,25) e do limiar do yield on cost (0,8), e **o teste
deriva a fronteira DA CONSTANTE, nunca escrevendo `12`**. Medido: com o horizonte em 12,
18 ou 6 o teste passa, que é o desenho.

Sentido do erro, para quem calibrar: subir materializa mais futuro (mais linha para quem
só quer ver o mês, e os dois números acima ficam maiores); descer encurta a série e faz o
top-up rodar mais vezes.

**Em CARTÃO o horizonte é 2, e não é economia — é a regra de congelamento do Bloco 4a.** A
atribuição de fatura roda uma vez, no nascimento, e fica congelada em `competenceDate`.
Doze meses à frente congelariam doze atribuições com a regra de HOJE, e trocar o
fechamento no mês 4 deixaria oito ocorrências presas a uma regra que não vale mais. Dois
meses é a janela em que esse erro cabe — e o `closingRuleChangeWarning` passou a **CONTAR
as ocorrências futuras já geradas**, então o estrago fica dito em vez de deduzido.

### O top-up: preenchimento preguiçoso, sem CRON

Não há CRON neste projeto. A série avança quando a regra é lida e quando alguém pede um
mês além do horizonte (`GET /transactions?month=` e `?month=` do resumo). Medido: pedir
2028-03 devolveu a linha, com o valor corrente da regra.

**Gravar em rota de LEITURA já custou dois 409 aqui** — o relatório anual frio e a
cobertura do CDI —, e os dois eram ler-depois-gravar sem atomicidade. A defesa é a mesma
que consertou os dois, **aplicada no primeiro dia**: `ON CONFLICT DO NOTHING` sobre a
unique. Medido: a segunda geração idêntica de doze meses insere **zero** linhas.

`materializedThrough` é o `coveredThrough` deste bloco, e existe pela mesma razão: ausência
de linha num mês significa duas coisas incompatíveis — a regra acabou, ou nunca foi gerada
até ali. A concorrência é segura POR DIREÇÃO: dois top-ups gravam cada um o seu, e o
último pode registrar janela mais ESTREITA (custa um top-up a mais, que não insere nada);
mais LARGA nunca, porque só é gravada depois do insert.

### ⚠️ A UNIQUE NÃO FILTRA `deletedAt` — e a diferença foi MEDIDA

`uq_transactions_recurrence_competence` é (`recurrenceId`, `competenceDate`) **sem** o
filtro que toda outra unique deste schema tem. As duas formas foram medidas no mesmo dia:

- **COM `WHERE deletedAt IS NULL`**: excluir a ocorrência de janeiro e rodar o top-up
  **RESSUSCITA janeiro** — a linha apagada deixa de ocupar a chave;
- **SEM o filtro**: a linha apagada vira **LÁPIDE**. O top-up inseriu 0 e janeiro ficou com
  1 linha e 0 vivas.

"Excluí e reapareceu" é defeito de app de calendário. **Preço assumido**: o mês excluído
não volta nem a pedido — a saída é lançá-lo à mão, que é um lançamento comum.

### ⚠️ AS DUAS METADES DE "TODAS AS FUTURAS"

**É o ponto em que este bloco erra, se errar.** Uma série materializada tem DUAS metades:
as linhas que já existem e a REGRA, que fabrica as que ainda não existem.

- mexer só nas linhas: o valor novo vale até o horizonte e **o antigo VOLTA sozinho** no
  mês seguinte a ele — o defeito aparece meses depois, com a causa fora de vista;
- mexer só na regra: a tela mostra o valor antigo por doze meses e quem editou conclui que
  a edição não pegou.

As duas na MESMA transação de banco, sempre, por um caminho só
(`aplicarNaRegraENasFuturas`), usado por `PATCH /recurrences/:id` e por
`PATCH /transactions/:id/series`.

**O teste avança o relógio ALÉM do horizonte e confere o mês novo**: ver as doze linhas
mudarem não prova nada sobre a metade que fabrica a décima terceira. Medido por HTTP contra
Postgres real: com a regra editada de 1.500 para 1.700 em outubro, o mês 14 (10/2027) e o
mês 20 (05/2028) **nasceram a 1.700**.

**Ocorrência PAGA nunca é tocada** — medido: setembro pago continuou em 1.500 enquanto
outubro em diante foi para 1.700. Corrigir uma paga segue sendo `unpay` → editar → pagar.

`PATCH /transactions/:id/series` **ganhou `amount`, e só em recorrência**: em parcelamento
ele é recusado com 400 e a razão escrita (o valor da parcela vem da divisão do total do
plano). A âncora é a COMPETÊNCIA, não `installmentNumber` — série sem fim não tem
numeração.

### Exclusão: as futuras somem, as passadas ficam COM o vínculo

Medido: 20 removidas, 1 mantida (a paga), e o `recurrenceId` dela **preservado**. Nulá-lo
perderia "esta despesa era o aluguel" e tornaria uma regra recriada depois indistinguível
da antiga. "Futura" é do MÊS CORRENTE em diante: pendente de mês passado é conta que ficou
sem pagar, e sumir com ela da tela não a pagaria.

Responde **200 com recibo**, não 204, pela razão do `DELETE /users/me`: sem lixeira e sem
desfazer, o que a resposta não disser ninguém pergunta depois.

### ⚠️ O `withDeleted: true` NAS LEITURAS QUE JUNTAM A REGRA

**Regra apagada com lançamento vivo é o estado NORMAL, não a exceção** — é o desenho acima.
`GET /transactions` carrega a regra **à parte, em lote, com `withDeleted: true`**, no molde
do `listPositions`:

- `relations: ['recurrence']` num `find` não serve: `withDeleted` ali vale para a consulta
  INTEIRA e traria de volta os lançamentos soft-deletados junto;
- sem ele, a linha perderia a origem — ou, num `innerJoin`, **sumiria da lista**. É o
  defeito da corretora apagada derrubando `listPositions` e o dashboard junto;
- em lote, e não uma consulta por linha.

O `deletedAt` da regra viaja no payload, como o do ativo e o da corretora. Medido: a
ocorrência paga de setembro voltou na lista com `recurrence.deletedAt` preenchido.

### ⚠️ A REGRA SE SUSPENDE, E DIZ POR QUÊ

Conta e categoria arquivadas não recebem lançamento novo, e isso é regra de SERVIDOR —
existe justamente para o caminho que não passa por formulário. **O gerador roda sem ninguém
olhando, então ele é o caminho.** Das três saídas, duas não servem: gerar assim mesmo fura
a guarda por uma porta que nenhuma tela abre; estourar derrubaria a lista de lançamentos
inteira por causa de uma regra (o defeito do `listPositions`, de novo).

**A suspensão acontece NA HORA DO ARQUIVAMENTO, não no próximo top-up** — e isso foi
corrigido em 10/09/2026, depois de ser visto MEDINDO A TELA do `aloca-web`: a resposta do
arquivamento já dizia "1 regra desta conta PARA de gerar lançamento", no presente, e a
regra continuava marcada como ativa, com a tela mostrando o horizonte normalmente. Ela só
se suspenderia quando o horizonte precisasse avançar, o que pode levar até um mês. Não era
mentira sobre o passado — nada deixou de ser gerado ainda —, mas era mentira sobre o
ESTADO, e "some sem avisar, um mês depois" é exatamente o pior caso que a suspensão existe
para não ter. O gerador continua suspendendo pelo seu lado, para o caso do cadastro que já
estava arquivado.

⚠️ **As duas razões saem de uma FUNÇÃO só** (`motivoDaConta`/`motivoDaCategoria`): a frase
é escrita por dois caminhos e chega à TELA como veio; duas cópias divergiriam na primeira
reescrita, e a pessoa veria motivos diferentes para a mesma coisa conforme por onde passou.
Há teste que compara as duas.

Ela para, grava `suspendedAt`/`suspendedReason` e o motivo sai no payload. **Voltar é ato
explícito (`POST /recurrences/:id/resume`)**: se voltasse sozinha ao desarquivar, meses de
ocorrências apareceriam de uma vez sem ninguém ter pedido, e o dono descobriria pelo total
do mês. Arquivar a conta ou a categoria responde com `recurrenceSuspensionWarning` dizendo
quantas regras param — silêncio ali seria a pior forma de descobrir, porque a ausência de
um lançamento não chama atenção.

### Valor variável: a v1 é de valor FIXO, e a conta de luz é estimativa

Medido: `transactions.amount` é **NOT NULL**. Torná-lo nulável atravessaria todo `SUM` do
projeto — saldo, fatura, `spent`, `byCategory` e a conferência `closes` —, com o agravante
de que `SUM` ignora NULL em silêncio.

A conta de luz nasce PENDENTE com o valor da regra, e o dono corrige antes de pagar. **O
número nunca é inventado pelo app — é o que o dono digitou.** O que fica de fora, declarado:
não há "repete o valor do mês passado", não há ocorrência sem valor, e o mês não conferido
entra em `expense.total` e no `spent` com um palpite.

### ⚠️ CARTÃO: A PROPRIEDADE ACHOU UM CASO QUE VIROU REGRA DE CRIAÇÃO

O teste de propriedade varreu seis configurações de cartão dia a dia e achou a colisão:
**fechamento no dia 28 com início no dia 29**. A cobrança de 29/01 passa do fechamento e
cai na fatura que fecha em 28/02; a de fevereiro, clampada para 28/02, cai **na mesma**.

Duas compras numa fatura é o comportamento certo de um cartão de verdade — o que não cabe é
no MODELO, onde a ocorrência é uma por (regra, competência). **Regra de cartão com início
depois do dia 28 é recusada com 400**, na criação e não na geração: falhar no top-up
quebraria uma LEITURA meses depois.

### Início num mês que já passou é recusado

Uma regra que começasse há dois anos nasceria com vinte e quatro ocorrências PENDENTES que
ninguém deixou de pagar — elas nunca existiram. Lançamento do passado se registra à mão.

### As guardas de cadastro ganharam a quinta contagem

`DELETE /categories/:id` e `DELETE /accounts/:id` passam a contar regras. **A FK RESTRICT
não protege nada aqui** — `softDelete` é UPDATE de `deletedAt` e não dispara FK —; quem
protege é a contagem no service, e o RESTRICT só decide o hard delete de
`DELETE /users/me`. Por isso `recurrence_rules` entra em `DELETION_ORDER` **antes** de
`categories` e `accounts`, e o meta-teste que lê as entities do disco cobraria a ausência.

### Medido contra Postgres 16 (10/09/2026)

Container, as 30 migrations, app compilada em `NODE_ENV=production`, por HTTP, com o
processo subido de um cwd FORA do projeto (o `.env` aponta para o Neon).

- **up / down / up**, com as SEIS formas de linha pré-Bloco 5 gravadas antes (despesa,
  receita, transferência entre contas, compra de ativo, provento vinculado e parcelamento
  no cartão): **as 8 linhas sobreviveram ao ciclo inteiro**, e nenhuma viola os CHECKs
  novos — provado duas vezes, pelo predicado rodado linha a linha e pelo próprio
  `ADD CONSTRAINT`, que valida a tabela toda.
- **O `down` RECUSA com regra gravada**, sem deixar a reversão pela metade: coluna,
  constraint, unique, linha em `migrations` e a regra, todos intactos.
- **Os CHECKs e a unique nos oito sentidos**: aceita ocorrência bem formada, recusa
  ocorrência que também é parcela, ocorrência `TRANSFER`, ocorrência vinculada a operação,
  competência repetida na mesma regra, os dois fins juntos, fim antes do início, valor zero
  e passo fora de 1..12 — e ACEITA a mesma competência em regras diferentes.
- **1038 testes unitários** (eram 1005 antes deste bloco, que trouxe 33), mais **37 de
  constraint** (eram 25; os 12 novos são a forma da ocorrência e a da regra), **70 de
  isolamento** (eram 63; as 4 rotas novas mais o dono) e 3 do anual frio. Sem a
  `TEST_DATABASE_URL`, a suíte reporta 1038 passando e 110 skipped.
- `migration:generate` contra o banco medido propõe **só o desvio conhecido** da FK
  `fk_transactions_operation` — entity e migration casam.

**Verificado por mutação (16 delas):** não gravar a regra derruba 1 teste; não gravar as
ocorrências derruba 2; a unique passar a filtrar `deletedAt` derruba 1; a edição alcançar
todas as competências derruba 1; alcançar as PAGAS derruba 1; ocorrência nascer PAGA
derruba 5; a exclusão levar as passadas derruba 1; não suspender em conta/categoria
arquivada derruba 3; não podar além do fim novo derruba 1; nular o vínculo na exclusão
derruba 1; buscar a regra sem `withDeleted` derruba 1; a linha sem regra sumir da lista
derruba 8; N+1 na busca da regra derruba 1; o gatilho do top-up sumir derruba 1; gravar
sempre (mesmo sem `month`) derruba 1; e `amount` aceito em série de parcelas derruba 1.

**Dois testes deste bloco nasceram VAZIOS e foram pegos por mutação** — a oitava e a nona
aparição da família que este arquivo cataloga. O primeiro: o fake devolvia a MESMA instância
guardada na "tabela", então `rule.amount = ...` já alterava a linha armazenada e apagar o
`manager.save` do service não derrubava nada — o teste que existe para provar que as DUAS
metades são gravadas passava com uma delas removida. O fake passou a devolver CÓPIA e gravar
de volta. O segundo: um teste segurava a ocorrência numa variável e conferia `paga.amount`
no fim, mas `save` troca o objeto guardado na tabela e a variável ficava apontando para o
anterior — passava com o service editando a linha PAGA. Passou a reler do banco.

### O que NÃO foi feito

- **Semanal e quinzenal**, por decisão declarada acima.
- **Regra de TRANSFERÊNCIA recorrente** (aporte programado): o CHECK a proíbe hoje, e
  aporte tem endereço próprio no ledger de investimentos.
- **A pendência do `spent` sem sinal foi FECHADA em seguida** (10/09/2026), justamente
  porque este bloco a deixava maior — ver "O `spent` do orçamento".
- **Retomada automática ao desarquivar**, recusada de propósito (ver a suspensão).
- **A rota não tem uso real ainda**: o banco está vazio desde 20/08/2026, e toda a medição
  foi feita com dado inventado num container.

## O RELÓGIO DA SUÍTE É FIXO — 15/09/2026 ao meio-dia local (10/09/2026)

`src/test-setup.ts`, ligado por `package.json > jest > setupFilesAfterEnv`.

### Por que existia o problema, e por que a hora foi esta

A suíte rodava no relógio de verdade, e **três specs congelavam por conta
própria, cada um de um jeito** — `auth`, `dashboard` e o do yield on cost.
**Três improvisações da mesma coisa é o sinal de que faltava a coisa**, e a
terceira foi escrita nesta mesma sequência de trabalho.

O risco não é teórico: é o defeito que o `aloca-web` pagou em 01/09/2026, com
quatro testes amanhecendo vermelhos sem uma linha de código ter mudado —
fixture congelada num CALENDÁRIO, não numa redação. Lá custou semanas de
vermelho lido como ruído de fundo, e **falha pré-existente é exatamente como
uma regressão de verdade passa despercebida**. Aqui ainda não tinha custado
nada, que é a razão de fazer agora.

Superfície medida: **75 arquivos citando datas de 2026**, e várias fontes lendo
`new Date()` — `isClosedMonth`, a janela do yield on cost, o mês anterior do
dashboard, a expiração de refresh token. Os que quebrariam primeiro eram os que
já congelavam; os outros não são imunes, são sortudos.

### ⚠️ A DATA TEM CRITÉRIO, e ele foi confirmado por mutação

- **Meio de mês**, para não esbarrar em virada.
- **Meio-dia local**, porque `new Date('2026-09-15')` é meia-noite UTC — que em
  UTC-3 vira 14/09, a mesma classe de defeito com outra roupa. O mutante que
  troca por meia-noite UTC derruba 1.
- **Setembro de 2026**, porque as fixtures tratam **agosto de 2026 como mês
  FECHADO**, e `isClosedMonth` decide captura de snapshot e recorte de
  apuração. O congelamento precisa preservar o que a suíte já assume, não
  redefini-lo. **Medido: o mutante que põe a data em agosto derruba 5 testes** —
  o critério não é palpite.

### Três propriedades que não devem ser desfeitas

1. **SÓ `Date` é falsificado.** ⚠️ **A razão NÃO é "senão a suíte pendura" —
   isso foi MEDIDO e é falso aqui: com `doNotFake: []` os 1005 testes passam.**
   A frase veio do `aloca-web`, onde o Angular depende mesmo de `setTimeout`, e
   foi portada sem medir. A razão real é RAIO: o congelamento precisa de `Date`
   e de mais nada, e falsificar catorze APIs para usar uma troca o
   comportamento de todo `await` da suíte por nada em troca.
2. **`advanceTimers: true`**, então o relógio PARTE do ponto e anda com o tempo
   real — e por isso a guarda afere o DIA, não o milissegundo. Travar o
   instante tornaria a guarda flocada por construção.
3. **`setupFilesAfterEnv`, com o congelamento no TOPO do módulo.** Há spec que
   calcula data no topo do próprio módulo; com o congelamento dentro de um
   hook, ele veria o relógio real e o código sob teste veria o falso. Mesma
   armadilha que o `aloca-web` documenta.

### ⚠️ CADA TESTE COMEÇA NO PONTO, e é isso que torna seguro mexer nos ponteiros

Um `beforeEach` global devolve o relógio a `RELOGIO_DA_SUITE`. Sem ele, quem
chamasse `setSystemTime` para exercitar uma virada de mês deixaria o relógio
adiantado para todos os testes seguintes do arquivo — e o conserto improvisado
para isso era `jest.useRealTimers()` num `finally`, que é PIOR: ele não devolve
o relógio, **descongela**, e dali em diante o arquivo volta ao calendário de
verdade sem nada denunciando. Era literalmente o que o `dashboard` fazia.

**Hoje só o `dashboard` mexe no relógio**, e só com `setSystemTime` — a forma
sancionada. `useFakeTimers` e `useRealTimers` não aparecem em spec nenhum fora
do setup.

### ⚠️ A GUARDA — e a primeira versão dela era VAZIA

`src/test-setup.spec.ts` existe porque o congelamento vive em CONFIGURAÇÃO:
apagar `setupFilesAfterEnv` **não deixa rastro em código nenhum** — nenhum
import quebra, nenhum tipo reclama —, e a suíte volta ao calendário real em
silêncio para amanhecer vermelha meses depois.

⚠️ **O teste de "só `Date` é falsificado" PASSAVA com os timers falsificados.**
Ele usava `jest.isMockFunction(setTimeout)`, e a medição mostrou que isso é
`false` nos DOIS casos: o `@sinonjs/fake-timers` não instala um mock do Jest,
ele TROCA a função. Teste com nome de garantia que não olhava para nada — a
forma vazia que este arquivo cataloga. O discriminador medido é a propriedade
`clock`, que o fake-timers pendura na função trocada.

**Cinco mutantes, cinco quebras:** apagar o `setupFilesAfterEnv` derruba 2;
`doNotFake: []` derruba 1 (só depois da correção acima); remover o `beforeEach`
de retorno derruba 1; a data em agosto derruba 5; meia-noite UTC derruba 1.

## Yield on cost — quanto a posição PAGOU (09/09/2026)

`yieldOnCost` em cada linha de `GET /portfolio/positions`. **Sem migration** — derivado das
operações que já existem, e `listPositions` já carregava TODAS as do par, então nenhuma
consulta nova. Conferido contra Postgres 16: `migration:generate` idêntico ao baseline, só o
desvio conhecido da FK de `operationId`.

### ⚠️ NÃO É A VARIAÇÃO POR POSIÇÃO, QUE CONTINUA RECUSADA

Quem ler a recusa do "+9,2%" vai achar que cobre este número. **Não cobre**, e os eixos são
outros:

| eixo           | variação por posição (recusada) | yield on cost            |
| -------------- | ------------------------------- | ------------------------ |
| fórmula        | `valor / custo − 1`             | `proventos / custo`      |
| numerador      | precisa de **cotação**          | dinheiro que **chegou**  |
| responde       | quanto **rendeu**               | quanto **pagou**         |
| troca de base  | sim (mercado/custo)             | não — os dois são ledger |
| provento       | **contamina** a razão           | **é** o numerador        |

Os três motivos daquela recusa eram o vazamento do provento, a porcentagem escondendo o
viés, e o denominador que muda de base. Aqui o provento MUDA DE LADO — em vez de sujar o
numerador, ele É o numerador —, e não existe valuation, então não existe troca de base. O
que sobra (denominador que cresce, JCP líquido) vira recusa e ressalva, em vez de derrubar
o número.

### A JANELA: doze meses corridos, terminando no último mês FECHADO

Ano-calendário está fora porque **não tem tamanho fixo**: em janeiro teria duas semanas e em
dezembro um ano, e o mesmo papel reportaria números incomparáveis conforme o mês em que se
olha. "Desde a compra" também não — anualizar dezoito meses ou dois é o defeito que a quinta
recusa do Dietz existe para impedir. Doze corridos é a única janela que sempre tem um ano.

Termina no último mês fechado e **não em hoje**, senão o número mudaria todo dia no meio do
mês e deixaria de casar com o regime de fechamento do resto do app. O mutante que a faz
terminar hoje derruba 3.

⚠️ **A JANELA É DE DATA-EX, e não por escolha: por disponibilidade.** `paymentDate` **NÃO É
COLUNA** — é entrada que vai para a linha de caixa (`paidAt` da transação vinculada), e um
provento registrado SEM conta vinculada não tem data de pagamento guardada em lugar nenhum.
`operationDate` é a única sempre presente. Consequência declarada: provento com ex em 28/07
e pagamento em 15/08 conta na janela de julho, e é o mesmo desencontro que
`cashMovementFields` já documenta.

### ⚠️ SEM PROVENTO LANÇADO O CAMPO É `null` — nunca zero

A decisão mais importante deste campo. `0,00%` **não é um número apagado: é uma afirmação
sobre o papel**, e falsa — o app não sabe se a empresa não pagou ou se você não lançou.
Mesma recusa da barra de limite sem limite cadastrado. O mutante que devolve 0% derruba 2.

`receivedTotal` sai sempre que o objeto existe: é fato de ledger. A TAXA é que tem recusa.

### ⚠️ O LIMIAR DA BASE DE CUSTO: o critério é escrito, o número é palpite

**O CRITÉRIO: a base de custo mudou dentro da janela a ponto de o numerador e o denominador
descreverem posições diferentes.** A fração é `custo_no_início / custo_atual` — os proventos
foram pagos sobre a posição de então, o denominador é a de agora.

**O que é provisório é o `0,8`**: comprar 25% a mais ainda deixa o número legível, dobrar a
posição não. Não calibrado com carteira real **porque não existe uma** — a mesma limitação
que `dietz.util.ts` e `benchmark.util.ts` já declaram. O teste monta os casos de
`limiar ± epsilon` e **nunca escreve `0.8`**: medido, mutante de 0,8 para 0,7 derruba **zero
testes**, que é o desenho; perder o lado do encolhimento derruba 1.

⚠️ **OS DOIS LADOS RECUSAM, e o do encolhimento é o que se esquece.** Cresceu: o denominador
é maior que a posição que recebeu os proventos, taxa subestimada. Encolheu (vendeu parte): o
denominador é MENOR, taxa superestimada. `totalCost` é o custo do que se AINDA TEM — venda o
reduz proporcionalmente —, e é isso que torna o segundo lado real.

**Corrigir em vez de recusar foi considerado e descartado:** ponderar cada provento pela base
de custo da própria data-ex (`Σ pᵢ/cᵢ`) é possível de graça, porque
`calculatePositionTimeline` já devolve `positionBefore`. Mas é soma de RAZÕES: "R$ 240,00
sobre R$ 5.000,00" alguém confere, aquilo ninguém confere. Trocaria um número recusável por
um número inconferível.

### ⚠️ ORDEM DAS DUAS RECUSAS: a idade vence a base de custo

Podem valer juntas. Vence a da IDADE porque a outra diria *"você comprou mais no meio"* a
quem só comprou uma vez — conselho sobre um problema que não é o dele. Há teste, como o do
benchmark.

### O QUE O NÚMERO NÃO RESPONDE — e sai SEMPRE, inclusive com taxa

⚠️ **O vazamento do provento é DIRETO aqui, não indireto.** No ganho do mês ele faz o número
sair menor; aqui ele É o numerador, então cada provento não lançado desconta na razão exata
dele.

⚠️ **E O JCP ENTRA LÍQUIDO**, com os 15% já retidos, porque é isso que `totalAmount` guarda
(o `proventoClause` do ganho já registrava). Consequência: **o mesmo pagamento bruto produz
yields diferentes conforme venha como dividendo ou como JCP**, sempre para baixo na parte que
for JCP — viés sistemático, não ruído. A frase nomeia **quanto do total veio de JCP, em
REAIS**, não "parte pode ser JCP": a API tem o valor na mão, e ressalva vaga não deixa
ninguém decidir nada. Mesma forma da fatia de renda fixa do benchmark.

### Medido contra Postgres 16 real (09/09/2026)

Quatro posições por HTTP, uma por ramo:

| papel  | situação                          | resultado                                    |
| ------ | --------------------------------- | -------------------------------------------- |
| TAEE11 | comprada em 2024, dividendo + JCP | **4,80%**, ressalva nomeando R$ 80,00 de JCP |
| BBAS3  | comprada há dois meses            | taxa recusada pela IDADE, recebido de pé     |
| WEGE3  | dobrou a posição dentro da janela | taxa recusada pela BASE (R$ 5.000 → R$ 11.000) |
| MGLU3  | sem provento lançado              | **`yieldOnCost: null`** — nunca 0%           |

**999 testes.** Cinco mutações: limiar 0,8→0,7 **zero quebras (o desenho)**; perder o lado do
encolhimento derruba 1; 0% no lugar de `null` derruba 2; janela terminando hoje derruba 3;
borda da janela virando exclusiva derruba 1.

⚠️ **O RELÓGIO É CONGELADO NO SPEC, e o risco maior fica declarado.** A janela deriva de
`new Date()`, então sem congelar os testes passariam em setembro e amanheceriam vermelhos em
outubro — o defeito que o front já pagou uma vez. **A suíte da API não congela o relógio
globalmente** e 75 arquivos citam datas de 2026: o congelamento aqui é local, e o problema
geral continua aberto.

## A carteira contra o CDI (09/09/2026)

`monthlyGain.gain.benchmark`, na série e no dashboard. **Sem migration** — leitura
derivada, e `migration:generate` contra o banco medido segue propondo só o desvio
conhecido da FK de `operationId`. A série do CDI já persistia em `index_rates` com
preenchimento preguiçoso; nada novo a guardar.

O número é `percent / indexPercent × 100`. As duas pontas já existiam: a de cima é o
Modified Dietz, a de baixo sai do `compoundFactor` sobre a série real do Banco Central.

### ⚠️ O `benchmark` é OBJETO NULÁVEL, e a nulagem é POR CONSTRUÇÃO

`attachBenchmark` só roda na última linha do caminho feliz de `attachPercent`, que só roda
no caminho feliz de `gainBetween`. Ganho recusado ou taxa recusada **nem chegam lá**, e o
campo sai `null` inteiro sem ninguém precisar lembrar de nulá-lo.

Isso é a regra que `percentRefusedBecause` já seguia, valendo para o TERCEIRO nível antes
de ele existir. Sem ela, a tela empilharia três explicações dizendo a mesma coisa — recusa
do ganho, recusa da taxa e recusa do benchmark. **Objeto nulável e não campos soltos** pelo
mesmo motivo: campos soltos permitiriam a combinação "valor nulo + frase nula", que não
quer dizer nada.

⚠️ Quem mover essa chamada para fora do caminho feliz precisa reintroduzir a nulagem à
mão, e não vai lembrar. O mutante que a move derruba 3 testes.

### AS DUAS RECUSAS PRÓPRIAS, e a terceira que é do mundo

1. **A renda fixa DOMINA o que seria comparado** — abaixo.
2. **A série do CDI não cobre o mês inteiro.** Meio mês de CDI contra um mês inteiro de
   carteira INFLA o resultado: o denominador fica menor do que foi. ⚠️ **Isto também é o
   que cobre o mês em ABERTO**, sem uma checagem de calendário própria — um mês que não
   terminou nunca tem CDI publicado até o fim.
3. `indexPercent` zero ou negativo (o CDI já esteve em 2% ao ano): a divisão explode a
   escala, e "41.000% do CDI" é aritmeticamente correto e não quer dizer nada.

⚠️ **A ORDEM DAS DUAS É DECISÃO, e tem teste próprio.** Elas podem valer no MESMO mês —
carteira majoritariamente em renda fixa E série do CDI ainda curta —, e só uma frase cabe.
Vence a da FATIA porque ela é ESTRUTURAL: fala do que a carteira é, não some sozinha, e
nenhuma espera resolve. A da cobertura é TRANSITÓRIA — o Banco Central publica amanhã e o
número aparece. Invertida, a tela mandaria esperar a série a quem, publicada a série,
continuaria sem comparação nenhuma. **Ordem sem teste é o que se reverte sem ninguém
notar**; o mutante que troca os dois blocos derruba 1, e há um teste de controle com a
fatia minoritária provando que a recusa da cobertura REALMENTE valeria ali — sem ele, o
primeiro passaria com a segunda apenas não existindo.

⚠️ **A cobertura é conferida POR MÊS, não pela janela.** A janela quase sempre termina
incompleta — a taxa de hoje nunca está publicada. Reprovar todos os meses por causa do
último apagaria a série inteira. Há teste, e o mutante que troca por `coverage.complete`
derruba 1.

### ⚠️ O LIMIAR DA FATIA DOMINANTE: o critério FIXA o número, e o palpite é outro

**O CRITÉRIO: a maioria do patrimônio comparado está em renda fixa** — `renda_fixa / total`
medido no ponto do FIM do mês, passando de metade.

Escrito assim, o critério fixa o valor: "maioria" é 0,5, não um número escolhido a dedo.
Isso é DIFERENTE do `MIN_EXPOSURE_RATIO`, cujo 0,25 é palpite de verdade — lá o critério
(fração do mês exposta) não dizia qual fração bastava.

**O que é provisório aqui é a ESCOLHA DE "MAIORIA" como régua.** Com 40% em renda fixa, 40%
da comparação já é consigo mesma e o número ainda sai — recusar aí negaria a comparação a
uma carteira brasileira comuníssima, e a frase que nomeia a fatia dá conta desses casos.
Onde o "dá conta" vira "não dá" não foi calibrado com carteira real **porque não existe
uma**, que é a mesma limitação já declarada em `dietz.util.ts`.

⚠️ **Por isso o teste monta os casos A PARTIR da constante (`limiar ± epsilon`), nunca
escrevendo 0,5.** Mexer no VALOR não derrubou nada — medido, mutante de 0,5 para 0,6, zero
quebras, que é o desenho. Mexer no CRITÉRIO (`>` virando `>=`) derruba 1. Um teste com
`0.5` escrito fixaria o palpite, e recalibrar derrubaria testes que não têm nada a dizer
sobre a mudança — que é como um critério vira folclore.

⚠️ **O LIMITE DA MEDIDA, DECLARADO:** a fração é de RENDA FIXA INTEIRA, não da parte
indexada ao CDI. Um prefixado a 12% a.a. não é tautológico e mesmo assim conta. A separação
existe no cadastro (`indexType`), mas **o snapshot guarda o total por CLASSE** e recompor a
fatia indexada mês a mês exigiria revalorizar a renda fixa em cada ponto — caro, e uma
segunda fonte de verdade. Erra para o lado de recusar demais, que é o lado certo, e a frase
diz **"renda fixa"**, nunca "indexada ao CDI": afirmar isso seria dizer o que não se sabe.
Há teste.

### ⚠️ O 503 DO `window()` VIRA RECUSA — o achado da sondagem, com as duas faces medidas

`CdiSeriesService.window()` **lança `ServiceUnavailableException`** quando não há série
nenhuma. É o certo no resgate de renda fixa, onde a resposta INTEIRA depende do CDI. Aqui
é um campo entre muitos, e o ganho, a taxa e o total continuam válidos.

Medido contra Postgres real com o cliente do BCB apontado para um host morto, **sem** o
`try/catch`:

| rota                         | sem a captura                                      |
| ---------------------------- | -------------------------------------------------- |
| `GET /patrimony/snapshots`   | **503** — a tela inteira cai                       |
| `GET /dashboard/summary`     | **200 com `monthlyGain: null`**                    |

⚠️ **A face do dashboard é a pior das duas, e é silenciosa.** O `getMonthlyGain` de lá já
tinha um `try/catch` defensivo que transforma qualquer falha em `null` + warn — então ele
não cai: ele **engole o bloco inteiro**. Ganho, rentabilidade e benchmark somem juntos
porque o Banco Central não respondeu, e o front renderiza o estado `absent`, que por
desenho não diz nada. Uma guarda protegendo o consumidor errado.

Com a captura, as duas rotas devolvem 200 e a comparação vem recusada com a frase. ⚠️ **A
frase é NOSSA, não a do 503**: a de lá fala de "rendimento indexado não calculado", que é o
assunto do resgate. Aqui o que não saiu é a comparação. Mutante que remove a captura derruba
3 testes.

### UMA JANELA PARA A SÉRIE TODA — e a associatividade virou garantia de outro consumidor

Uma janela por mês seriam 69 idas numa série de seis anos. É a mesma razão pela qual
`getDatedFlowsByMonth` faz uma consulta para a série inteira, e o que torna o fatiamento
equivalente a pedir mês a mês é a propriedade do `compoundFactor`:
`fator([a,c)) === fator([a,b)) × fator([b,c))`.

⚠️ **Ela agora tem DOIS consumidores.** Nasceu para o resgate (um CDB de dois anos tem que
bater com a emenda dos seus vinte e quatro meses) e hoje também sustenta esta leitura. O
docblock do teste em `compound-factor.util.spec.ts` registra isso: **quem a afrouxar achando
que é só do resgate quebra o "% do CDI" junto, e quebra em silêncio**, porque o número
continua saindo.

### O QUE A COMPARAÇÃO NÃO RESPONDE — e sai SEMPRE, inclusive com número

⚠️ **O viés do provento é PIOR numa razão que no valor absoluto, e é ENVIESADO — não
aleatório: o CDI não tem data-ex e a carteira tem.** Provento não lançado sai da carteira
sem ser contado, então o numerador encolhe e o denominador não sofre nada. O erro anda todo
para um lado só, e uma carteira de dividendos reporta sistematicamente MENOS do CDI do que
rendeu.

A fatia de renda fixa é nomeada em **REAIS**, sempre — não "parte do seu patrimônio é renda
fixa", que é ressalva vaga sobre a qual não dá para decidir nada. A API tem o valor na mão.

### O RECORTE VEM COMO TEXTO (`scopeLabel`), e hoje ele é um só

A tela NÃO escreve "sobre a carteira toda". Se escrevesse, continuaria afirmando o recorte
antigo no dia em que ele mudasse — e **o defeito seria MUDO**, porque o número segue
renderizando igual. Mesma regra do `answers`. O rótulo viaja mesmo com um recorte só,
porque campo que nasce quando é preciso nasce tarde.

**DUAS SÉRIES (carteira toda e só variável) foram consideradas e NÃO entraram.** O corte é
estruturalmente limpo — `byClass.RENDA_FIXA` é alimentado só por aplicações, e no fluxo elas
vêm de consultas separadas das operações —, então é viável. O que decidiu contra foi que
elas não consertam o problema: quem tem 90% em renda fixa ganharia um segundo número sobre
os 10% que sobram, e **nenhum dos dois responde "minha carteira bateu o CDI"**. Recorte
CONFIGURÁVEL está fora em definitivo, pelo precedente de custo/mercado: nunca existe um
número cuja base muda no meio.

### Medido contra Postgres 16 real (09/09/2026)

Container limpo, migrations rodadas, três meses a mercado e o CDI vindo do **Banco Central
de verdade** (65 dias úteis gravados pelo preenchimento preguiçoso na primeira leitura).

| mês                     | taxa      | CDI       | % do CDI   | o que aconteceu                       |
| ----------------------- | --------- | --------- | ---------- | ------------------------------------- |
| junho                   | —         | —         | `null`     | primeiro ponto: `benchmark` nulo      |
| julho                   | 1,42%     | 1,04%     | **136,54** | 23 dias úteis; a razão bate à mão     |
| agosto (76% renda fixa) | 2,71%     | —         | `null`     | recusa da fatia dominante             |
| julho, série até 15/07  | 1,42%     | —         | `null`     | recusa de cobertura, nomeando a data  |
| julho, BCB inalcançável | 1,42%     | —         | `null`     | recusa do 503, com as rotas em **200** |

O `GET /dashboard/summary` devolveu o mesmo benchmark do último ponto da série.

**970 testes.** Verificado por mutação (5 delas): limiar 0,5→0,6 **zero quebras (o
desenho)**; critério `>`→`>=` derruba 1; captura do 503 removida derruba 3; cobertura pela
janela em vez de por mês derruba 1; `attachBenchmark` fora do caminho feliz derruba 3.

## O ganho do mês na tela Início (02/09/2026)

`GET /dashboard/summary` ganhou `monthlyGain`. **Sem migration** — é leitura derivada, e
`migration:generate` contra o banco medido segue propondo só o desvio conhecido da FK de
`operationId`.

**O número NÃO é calculado no dashboard**, e é essa a garantia: `DashboardModule` só compõe
resultados prontos, e `PatrimonySnapshotService.getLatestMarketGain` chama o MESMO
`gainBetween` que a série usa. O front tinha como pedir a série inteira e pegar o último
ponto — e aí a Início passaria a reproduzir a regra de "qual é o último" enquanto as quatro
recusas continuariam vivendo só do outro lado. Medido por HTTP: o `monthlyGain` do dashboard
(240,00 em 08/2026) é dígito a dígito o do último ponto da série.

**Não reusa `findSeries`**, que carrega a série inteira: a Início precisa de UM ponto, e
numa carteira com anos de histórico seriam dezenas de meses lidos e descartados a cada
abertura da tela mais visitada.

**O mês vai JUNTO do ganho** (`LatestMarketGain.referenceMonth`). A série a mercado é
reconstruída sob demanda, então o último ponto pode não ser o mês passado — quem não
reconstruiu há três meses tem o último ponto três meses atrás. Sem o mês, a tela afirmaria
"seu mês rendeu X" sobre um mês que já passou: número certo, frase errada.

**`gain.value` nulo COM o bloco presente não é ausência de dado, é RECUSA**, e
`refusedBecause` traz a frase pronta. Bloco ausente (`monthlyGain: null`) é outra coisa: não
existe série a mercado nenhuma — estado de quem ainda não reconstruiu, e não erro. Medido as
duas: sem série, `null`; com um papel sem cotação entrando em agosto, o dashboard passou a
responder *"A composição mudou entre julho de 2026 e agosto de 2026: o mês anterior foi
apurado como MARKET e este como MISTA."*

**`doesNotAnswer` sai sempre, inclusive quando HÁ ganho** — o vazamento do provento era o
mais caro deste cálculo e o único que a carteira brasileira média sofre todo mês. Desde o
Bloco 4b o provento LANÇADO é descontado e a frase diz quantos entraram; o que ela não
para de declarar é o provento não lançado, que vaza igual. O texto varia mês a mês: a
Início renderiza como veio.

**A porcentagem CHEGOU em 09/09/2026**, e o teste pelo negativo que a barrava foi
substituído. A razão dele — "os mesmos vazamentos escondidos atrás de um número que parece
exato" — enfraqueceu quando o provento entrou no ganho, e o que ficou no lugar da recusa
geral foi a quinta recusa (tempo de exposição) mais a ressalva de sempre. Ver
"Rentabilidade do mês". `percent` e `percentRefusedBecause` saem no mesmo bloco, e a
Início mostra o número que a série mostra, do mesmo cálculo.

**Falha no ganho vira `null` + warn, nunca exceção**, na mesma política de `getTaxLastMonth`
e do `fixedIncomeCoverageWarning`: o ganho é um bloco, e derrubar a primeira tela do app
porque a decomposição falhou trocaria um defeito pequeno por um grande.

### ⚠️ "Primeiro mês da série" podia ser mentira — corrigido no caminho

`pointBefore` procurava o mês EXATAMENTE anterior, e `null` significava duas coisas
incompatíveis: não existe ponto nenhum antes deste (a frase está certa), ou existe com um
buraco no meio (a frase está errada). Com a série tendo maio e pulando junho, um recorte a
partir de julho respondia *"este é o primeiro mês da série a mercado"* com maio no banco. A
recusa continuava sendo a certa; a RAZÃO estava errada — e razão errada manda reconstruir a
coisa errada.

Agora ele devolve o ponto anterior MAIS RECENTE, então `null` volta a significar uma coisa
só e a checagem de adjacência que já existia passa a NOMEAR o mês encontrado.

**O teste que expôs isso quase mediu o próprio mock**: `findSeries` e `pointBefore` chamam o
MESMO `find`, e o que os separa é o operador do `where` (`Between` contra `LessThan`). Um
fake que devolve as mesmas linhas para os dois faz o ponto anterior "achar" o próprio mês
consultado. É a sexta aparição da família de teste vazio que este arquivo cataloga, e a
saída foi a mesma: o fake honra o operador.

### Os dois testes que faltavam, e como se soube que faltavam

`getLatestMarketGain` nasceu sem teste próprio — o dashboard o MOCKA, então nenhum teste
daquele arquivo exercita a conta. **Descoberto por mutação**: trocar `DESC` por `ASC` na
busca do último mês e zerar o fluxo passavam os dois sem derrubar nada. Com os testes
escritos, as sete mutações da rodada derrubam de 1 a 4 testes cada.

## CDI indexado — market-data, bloco A (26/08/2026)

Um CDB contratado a "115% do CDI" era cadastrado como 115% AO ANO, porque
`contractedRate` esperava taxa efetiva já resolvida. O usuário tinha que converter o
indexador na mão, e a conversão nem existe direito: 115% do CDI não é um número, é uma
função do período.

Escopo estreito de propósito: **só CDI, só série 12 do SGS, só percentual do
indexador**. IPCA, Selic, spread (`IPCA + 6%`) e CRON ficaram FORA. Cotação de ação e
cripto ficaram fora em outro nível — ver "Não fazer".

- **`rateMode` (RESOLVED | INDEXED), com coexistência PERMANENTE.** `RESOLVED` não é
  legado a migrar: é o que existia antes e é a forma certa de PREFIXADO para sempre.
  Converter uma linha antiga seria impossível sem inventar número — um CDB gravado como
  13,65% a.a. não diz se foi contratado a 110% ou a 115%, e o percentual não sai da taxa
  efetiva sem saber a série da época. **Sem backfill, e a ausência é a decisão central.**
- **`contractedRate` NÃO virou "percentual do indexador".** 115 ali significaria 115% ao
  ano numa coluna cujas linhas antigas querem dizer outra coisa; mudar o significado de
  coluna já gravada é o defeito que o `basis` do snapshot existe para não repetir. O
  percentual mora em `indexPercentage`, campo novo.
- **Base 252, dias ÚTEIS, com o calendário DERIVADO DA PRÓPRIA SÉRIE.** Dia sem
  publicação é dia sem pregão — o que evita uma tabela de feriados ANBIMA e, mais
  importante, faz o expoente usar exatamente os dias que a fonte reconheceu. O cálculo é
  `Π (1 + TDI_k × p/100)`, a convenção de mercado: o percentual incide sobre a TAXA
  DIÁRIA, linearmente, não sobre o fator nem sobre a taxa anual.
- **A PROPRIEDADE que torna isso verificável: período partido == período inteiro.**
  `fator([a,c)) = fator([a,b)) × fator([b,c))`, e o teste percorre TODOS os cortes de uma
  série de 60 dias, não um escolhido. Duas decisões existem para preservá-la: o intervalo
  é SEMIABERTO `[aplicação, resgate)` (se o dia do resgate rendesse, o dia de emenda
  renderia duas vezes) e NÃO há o truncamento por passo da B3 (truncar o acumulador
  destrói a associatividade; a divergência fica na 16ª casa do fator). Verificado que não
  é vazio: duplicar um dia derruba o teste. **Verificado também com dado REAL** (269 dias
  úteis baixados do BCB): a propriedade vale.
- **AS DUAS CONTAGENS DE DIAS NO MESMO CÁLCULO, e é onde isso quebra.** O rendimento
  acresce por dia ÚTIL; IOF e IR são tabelas por dias CORRIDOS. Um CDB de 200 dias
  corridos tem ~136 dias úteis, e usar 136 na tabela do IR mudaria a alíquota de 20% para
  22,5% sem que nenhum total anual denunciasse. `RedemptionResult` devolve as duas lado a
  lado (`daysElapsed` e `businessDays`) de propósito, e há teste que fixa as duas no mesmo
  caso.
- **A cobertura VIAJA NO PAYLOAD** (`coverage`), no padrão do `answers` do snapshot: diz
  o intervalo pedido, até onde a série alcançou, se está completa e quantos dias úteis
  entraram. **NUNCA extrapola**: dia sem taxa não recebe a do dia anterior repetida, nem
  média, nem zero. O rendimento é apurado até onde a série chega e a resposta diz até
  onde foi.
- **Série faltando inteira é 503, nunca rendimento zero.** Zero é plausível numa tela e é
  o pior desfecho possível.
- **Simular ACEITA cobertura incompleta; RESGATAR não (409).** O resgate persiste valores
  finais (`grossRedemptionValue`, `irWithheld`): gravar um número que se sabe curto o
  congela errado para sempre. Simular não grava nada, e recusar a tela todo dia em que a
  taxa de ontem ainda não saiu seria pior que declarar a lacuna.
- **`index_rates` é CACHE, não fonte da verdade, e aqui a regra do snapshot NÃO se
  aplica.** O snapshot materializa porque preço de mercado passado é IRREPRODUZÍVEL; o
  CDI de uma data está no SGS para sempre. Por isso: preenchimento preguiçoso na leitura,
  sem CRON (falha de captura não é perda — a próxima leitura busca de novo), e apagar a
  tabela inteira custa uma chamada HTTP.
- **`index_rates` NÃO tem `userId`** — primeira exceção à convenção do projeto, escrita no
  docblock da entity. O CDI não é de ninguém, e baixar a mesma série por usuário seria a
  versão cara de um erro conceitual.
- **`index_rate_coverage` existe porque "o que temos" não é dedutível das linhas.**
  Ausência de linha num dia significa duas coisas incompatíveis: sem pregão (nada a
  buscar) ou nunca buscado (buraco). A janela é sempre CONTÍGUA por construção — toda
  busca cobre a UNIÃO do que havia com o que foi pedido —, o que torna o vão impossível em
  vez de improvável. `coveredThrough` guarda o último dia PUBLICADO, não o último pedido:
  pedir até hoje e receber até anteontem não torna ontem coberto.
- **TTL de 3h na ponta.** A taxa de hoje nunca está publicada, então sem TTL toda leitura
  de dashboard bateria no BCB para descobrir o mesmo. O TTL só adia a descoberta de um dia
  novo; nunca faz o sistema inventar taxa.
- **ZERO dependência nova**: `fetch` nativo do Node 22. `package.json` e o lock não foram
  tocados, então `lock:regen`/`lock:verify` não têm gatilho — o gatilho é o lock mudar.
- **No patrimônio, série indisponível NÃO vira 503.** Nas rotas de renda fixa o rendimento
  É a resposta; na tela Início ele é um bloco, e derrubar o dashboard inteiro seria trocar
  um defeito pequeno por um grande (mesma escolha do `getTaxLastMonth`). A aplicação cai
  no PRINCIPAL — nunca em zero, nunca sumindo da soma — e o aviso sai em
  `fixedIncomeCoverageWarning` no `GET /dashboard/summary`. Patrimônio a menos em silêncio
  é o que este projeto recusa desde o Bloco 3.
- **Nenhum campo novo obrigatório em rota existente**: `rateMode` ausente cai em
  `RESOLVED`, e o `aloca-web` no ar continua cadastrando como antes.

Migration `Phase8bCdiIndexedRates1787330000000`, **aditiva**: duas tabelas novas, dois
tipos novos, duas colunas nullable e um CHECK que toda linha existente já satisfaz.
`rateMode` é TIPO NOVO (a armadilha do enum do Bloco 4a vale de novo: nada de
`ALTER TYPE ... ADD VALUE`, porque o DEFAULT e o CHECK o usam na mesma transação).
`contractedRate` deixou de ser NOT NULL na COLUNA e o invariante mudou de lugar, como o
`accountId` no Bloco 3c: quem o exige agora é o
`chk_fixed_income_rate_shape`, e só no modo em que ele faz sentido. O CHECK exige
`indexType = 'CDI'` em INDEXED — a garantia do banco acompanha o que o código sabe
apurar. O `down` RECUSA com linha INDEXED, em vez de inventar uma taxa efetiva que nunca
foi contratada.

Medido contra Postgres 16 real em 26/08/2026 (container, `DATABASE_URL` explícita
apontando para ele — nunca para o Neon): **up / down / up**, com a linha legada
sobrevivendo ao ciclo inteiro; o CHECK aceitando os dois modos válidos e recusando os
quatro inválidos (RESOLVED sem taxa, RESOLVED com percentual, INDEXED com taxa, INDEXED
com IPCA); a unique de `index_rates` recusando o dia repetido; e o `down` recusando com
aplicação INDEXED presente, sem deixar a migration meio revertida. E contra a API real do
BCB: 269 dias úteis de 08/2025 a 08/2026, fator de 1,15725792 a 100% do CDI e 1,18288280
a 115%, com o último dia publicado sendo a VÉSPERA — que é exatamente o estado que a
cobertura existe para declarar.

### ⚠️ A cobertura gravava por ler-depois-gravar — corrigido em 04/09/2026

`ensureWindow` gravava a linha de cobertura com `save(create(...))`, **enquanto as taxas
logo ao lado já iam por `upsert`**. É a MESMA forma do defeito que fazia
`GET /tax/report/annual` responder 409 na primeira chamada, e pela mesma razão: o
`findOne` do começo do método e a gravação do fim não são atômicos.

Com `index_rate_coverage` FRIA — o estado de todo banco novo e de nenhum ambiente já
usado — duas leituras simultâneas (o dashboard e a renda fixa abrindo juntos) não acham a
linha, ambas decidem inserir, e a segunda bate na PK. O Postgres recusa com `23505`, o
`UniqueViolationFilter` global traduz para **409 numa rota de LEITURA**, e da terceira
chamada em diante o defeito some porque a linha passou a existir — que é o que o faz
parecer intermitente. Latente desde que o filtro de unique existe (6g); antes dele teria
sido um 500.

A correção é a que o vizinho já usava: `upsert` com conflito em `indexType`, que é a PK.
A decisão de inserir ou atualizar passa a ser do BANCO, dentro da mesma instrução.

**A ressalva de concorrência que FICA, e ela é segura por direção:** dois processos que
buscaram janelas diferentes gravam cada um a sua união, então o último a escrever pode
registrar uma janela mais ESTREITA do que o total de linhas já presentes em
`index_rates`. O efeito é uma busca a mais na leitura seguinte, que reconstrói a janela.
O que nunca acontece é o contrário — janela mais LARGA do que o que foi baixado —, que
seria declarar cobertura inexistente e mentir no `SeriesCoverage`. Estreitar se conserta
sozinho; alargar não.

**O fake do spec perdeu `create` e `save` de propósito.** Mantê-los deixaria uma volta
silenciosa ao `save(create(...))` passar em todos os testes; faltando, a volta estoura. E
ele **CONFERE o alvo do conflito** em vez de aceitá-lo: um fake que trocasse a linha
qualquer que fosse a chave passaria igual com a chave errada — a família de teste vazio
que este arquivo já catalogou seis vezes. Verificado por mutação em 04/09/2026: voltar
para `save(create(...))` derruba 3 testes, e trocar a chave de conflito derruba os mesmos
3.

## Exclusão de cadastro com vínculo — 24/08/2026

Achado ao preparar a carga do histórico real. `DELETE /custodians/:id` e
`DELETE /assets/:id` faziam `softDelete` sem checar nada, enquanto contas e
categorias já recusavam exclusão com vínculo desde a 6i e o Bloco 3. Era a
única família de cadastro sem a guarda — e a que mais dói, porque custódia e
preço médio são calculados POR ativo e POR corretora.

- **FK RESTRICT não defende nada contra soft delete.** `operations.custodianId`,
  `operations.assetId` e `fixed_income_applications.custodianId` são RESTRICT,
  o que dava a impressão de garantia estrutural. Mas `softDelete`/`softRemove`
  é UPDATE de `deletedAt`, não DELETE: nenhuma FK dispara. O cadastro sumia
  das leituras e as operações dele seguiam no banco apontando para uma linha
  que o TypeORM não devolve mais. **Sempre que a proteção depender de FK,
  conferir se o caminho é DELETE de verdade** — este projeto quase não tem.
- **A guarda é de service, com a MESMA forma de recusa de contas e
  categorias**: 409, cadastro nomeado entre aspas, contagem por vínculo, razão
  e saída. `CustodiansService.remove` conta operações e aplicações de renda
  fixa; `AssetsService.remove` conta operações (é o único vínculo de `assets`
  hoje — renda fixa não tem ativo, e as carteiras saíram no Bloco 1). Os dois
  passaram a excluir por `softRemove(entity)`, que era a convenção da casa e
  estava furada nos dois.
- **Sem `archivedAt` para corretora nem para ativo**, ao contrário de contas e
  categorias: a mensagem manda mexer no que está dentro, e não aponta um
  arquivamento que não existe. Se um dia incomodar, é feature nova, não
  ajuste da mensagem.
- **`listPositions` carrega ativo e corretora com `withDeleted: true`**, em
  lote, em vez de chamar `getPosition` por par. `getPosition` faz `findOne` sem
  soft-deletados e lança 404: **uma única corretora apagada com operações
  derrubava a LISTA INTEIRA com 404**, não só a linha dela. **E junto o
  `GET /dashboard/summary`**, que consome estas posições — a tela Início
  inteira caía por causa de um cadastro apagado. Medido em Postgres de teste em
  24/08/2026: antes, `DELETE` respondia 200 e as duas rotas passavam a 404;
  depois, `DELETE` responde 409 e as duas seguem 200. `GET /tax/report/annual`
  sobreviveu nos dois casos, porque a apuração é montada direto das operações,
  sem passar pelo cadastro.
- **A guarda impede caso NOVO; ela não desfaz o que já foi apagado.** Por isso
  as duas correções, e não só a guarda: a operação continua no banco apontando
  para a linha soft-deletada, e posição é FATO do ledger — ela existe mesmo com
  o cadastro apagado, e sumir com a linha esconderia patrimônio. O `deletedAt`
  do ativo e da corretora viaja no payload, que é o que permite ao front
  marcar a linha como cadastro apagado em vez de exibi-la como ativa.
- **`getPosition` continua ESTRITO de propósito.** A rota é a consulta de UM
  par pedido explicitamente, e devolver registro apagado como se estivesse
  ativo seria pior que a recusa. A tolerância vive só onde o custo de recusar é
  derrubar a lista inteira por causa de uma linha.
- **Cadastro faltando de vez estoura erro nomeado**, em vez de a posição
  desaparecer da lista. É estado impossível (as FKs são RESTRICT, e nenhum hard
  delete passa com operação viva), e patrimônio não pode sumir em silêncio nem
  no caminho impossível.
- **O unique parcial em `deletedAt IS NULL` fica como está.** Depois da guarda,
  só é excluível o cadastro com ZERO vínculos, então liberar o nome não deixa
  órfão nenhum — não é o caso de contas e categorias, em que arquivar precisa
  reservar o nome para que desarquivar nunca falhe (aqui não existe
  desarquivar). Para dado JÁ apagado antes da guarda restaria a ambiguidade de
  duas linhas com o mesmo nome, uma apagada segurando as operações e outra viva
  vazia; **conferido no Neon em 24/08/2026 que não existe nenhum caso**, nem em
  `custodians` nem em `assets` (as duas tabelas estão com zero linhas). Se
  aparecer, o conserto é reviver a linha que tem operações e apagar a duplicata
  vazia — não migration.

## Exclusão de conta — `DELETE /users/me` (04/09/2026)

**SEM MIGRATION, e isso foi CONFERIDO, não deduzido**: `migration:generate` contra o
banco propõe só o desvio já conhecido (`fk_transactions_operation`). Hard delete não
precisa de coluna nenhuma, e as FKs que existem já bastam.

### A ordem é explícita porque o cascade é uma APOSTA

`DELETE FROM users` sozinho tende a falhar. Das 24 FKs do schema, as 12 que apontam para
`users` são CASCADE — mas **quatro são RESTRICT entre tabelas IRMÃS**:
`operations.assetId`, `operations.custodianId`, `budgets.categoryId` e
`fixed_income_applications.custodianId`. O Postgres apagaria `assets` e `operations` no
mesmo comando, **a ordem entre os ramos de um cascade não é especificada**, e RESTRICT é
checado IMEDIATAMENTE, não no fim do statement. Se `assets` cair primeiro, o delete
inteiro morre.

Não é "falha às vezes": é depender da ordem interna do planejador, que pode mudar de
versão sem nada no nosso código mudar. `DELETION_ORDER` (`users/account-deletion.ts`)
tira a aposta, com a razão de cada posição escrita ao lado. `SET CONSTRAINTS ALL
DEFERRED` não serviria — RESTRICT não é adiável.

`delete` por critério aqui é exceção DECLARADA à convenção da escrita pela entity, como
o `upsert` do CDI: não há hook a disparar quando as linhas vão embora com o dono, e
carregar dezenas de milhares de linhas para removê-las uma a uma seria a versão cara do
mesmo resultado. É também o que garante que **linha soft-deletada saia** — DELETE de
verdade não enxerga `deletedAt`, e uma soft-deletada que ficasse seguraria a FK e
derrubaria o delete do usuário.

### As 17 categorias semeadas: a guarda avulsa NÃO foi afrouxada

`CategoriesService.remove` recusa com 409 em três casos, `isDefault` entre eles. Ao
apagar a conta inteira elas vão junto — e a saída **não é um parâmetro `force`**.

A exclusão de conta **não passa pelo `remove` de service nenhum**. A guarda existe para
impedir que um cadastro referenciado suma **enquanto a conta continua existindo**,
deixando histórico órfão numa conta viva. Aqui não sobra conta, nem histórico, nem tela
onde o órfão apareceria: o predicado da guarda não é satisfeito — ele **deixa de ter
sujeito**.

**Um `force: true` no `remove` é que seria o afrouxamento**, e por isso foi recusado:
nasceria como forma permanente de burlar a guarda a partir de qualquer lugar, e a
proteção passaria a valer só enquanto ninguém o passasse. A mesma lógica vale para as
guardas de conta, corretora e ativo, que também não são consultadas aqui.

### Duas provas, porque cobrem falhas DIFERENTES

- **`currentPassword` prova IDENTIDADE.** Mesma razão da troca de senha: sem ela, um
  access token vazado viraria destruição permanente — e aqui não há nem o consolo de
  trocar a senha de volta.
- **`confirmation` prova INTENÇÃO**, e é o e-mail da conta DIGITADO, conferido contra a
  linha do banco. Um booleano `confirmado: true` seria a versão fraca: um front mal
  ligado o manda sem nenhuma tela de confirmação ter aparecido, e o servidor não distingue
  isso de um usuário decidido. Ninguém digita o próprio endereço por engano.

O corpo vai no DELETE (e não em query string) porque senha em URL cai em log de acesso.

### O recibo é o ÚNICO registro que sobra

Responde **200 com corpo, não 204**. O 204 é o default de um DELETE, e aqui seria a
resposta errada: sem lixeira e sem desfazer, o que a resposta não disser ninguém consegue
perguntar depois — o usuário e as linhas já não existem. O corpo traz `deletedAt`, o
`user` ecoado (id, e-mail, nome), `deleted` com a contagem **por tabela** vinda do
`affected` de cada DELETE, `totalRows`, e o par `answers`/`doesNotAnswer`.

**O `doesNotAnswer` declara o que a exclusão NÃO faz**: o token de acesso já emitido
continua valendo até expirar, porque a validação do JWT não consulta o banco. Não é falha
— os ids são sequenciais e nunca reaproveitados, então o token órfão não passa a valer
para ninguém e só encontra 404. Mas sem a frase, o app parecendo "logado" por alguns
minutos leria como exclusão que não funcionou.

### O meta-teste que lê o DISCO, e o teste vazio que ele substituiu

A primeira versão do teste de completude comparava `DELETION_ORDER` **com ela mesma** —
passaria com qualquer tabela faltando. Foi pego por mutação: tirar `budgets` da lista
derrubava 1 teste em vez de 2. É a sétima aparição da família de teste vazio que este
arquivo cataloga.

A substituição lê os `*.entity.ts` do disco, junta as que declaram `userId` e exige que
`DELETION_ORDER` seja exatamente esse conjunto — no padrão do meta-teste que lê os
controllers na suíte de isolamento. **Entity nova com `userId` que não entre na ordem
deixa linha órfã segurando a FK, e o delete estoura em PRODUÇÃO, na operação que não tem
desfazer.** Agora estoura antes.

Verificado por mutação em 04/09/2026: pôr `operations` depois de `assets` derruba 1
teste, tirar `budgets` da lista derruba 2, dispensar a confirmação de e-mail derruba 2, e
apagar o usuário antes das filhas derruba 1.

### ⚠️ A ROTA NASCEU SEM USO REAL, e quem for mexer nela precisa saber disso

**A cobertura é de TESTE, não de produção.** Os 14 testes rodam contra mock de
repositório e provam o CONTRATO — a ordem relativa das tabelas, as duas provas, o formato
do recibo. **Nenhuma linha jamais saiu do Postgres por esta rota.** Em particular, o que
os testes NÃO podem provar é justamente o que motivou a ordem explícita: que o Postgres
aceita o delete sem estourar num RESTRICT. Mock aceita qualquer ordem.

**Por que nasceu assim, e por que isso foi a escolha certa.** Havia seis usuários
descartáveis (`@aloca.test`, ids 8–13) sobrando das validações visuais do `aloca-web`, e
eles seriam o primeiro uso. Só que a rota é **self-service e protegida por senha por
desenho**: `DELETE /users/me` apaga a conta de QUEM CHAMA, e exige a senha dela. Nenhuma
credencial daqueles usuários foi registrada em lugar nenhum dos dois repositórios — o
`aloca-web/CLAUDE.md` documenta os usuários e nunca a senha.

A saída disponível era reescrever o hash de senha deles direto no banco de produção para
poder logar. **Foi RECUSADA pelo dono, e a razão é boa o bastante para ficar escrita:**
um primeiro uso forjado com credencial reescrita prova menos que nenhum. Ele exercitaria
um caminho que nunca vai acontecer de verdade (ninguém apaga a própria conta depois de
alguém reescrever a senha dela) e daria a sensação de rota validada em produção sem que
ela tivesse sido.

Os seis foram apagados **por SQL**, seguindo a MESMA ordem de `DELETION_ORDER` — o mesmo
caminho, executado à mão. Isso confirma a ordem contra o Postgres real, que é a parte que
o mock não alcança, mas **não** exercita a rota: nem as duas provas, nem a transação do
service, nem o recibo.

**O primeiro uso real acontece sozinho no próximo usuário descartável**, cuja senha quem
o criar conhece. Até lá, tratar esta rota como não exercitada em produção: é a operação
mais destrutiva da API e a única sem uma medição por HTTP contra Postgres, que é o padrão
de validação de todo o resto deste arquivo.

Estado dos usuários em 04/09/2026, depois da limpeza: ficam os três de e-mail real —
`lbarcelarc@gmail.com` (o dono), e `lucadevictor@gmail.com` e
`arthurgodoybezerra@gmail.com`, os dois pendentes de verificação antes de qualquer
decisão. **Nenhum deles é descartável, e nenhum deve ser apagado sem confirmação
explícita.**

## Cartão de crédito por fatura — Bloco 4a (24/08/2026)

Antecipado do Bloco 4. Compra no cartão não é dinheiro saindo da conta hoje: é
obrigação que vence numa fatura, e sem isso o fluxo de caixa não conseguia
representar a maior parte do gasto de quem usa cartão.

- **O cartão é uma `account` do tipo `CREDIT_CARD`, não entidade própria**, e a razão
  é estrutural: o pagamento da fatura é uma transferência banco → cartão, e o CHECK
  `chk_transactions_transfer_shape` já exige que os dois lados de uma transferência sem
  operação sejam CONTAS. Com o cartão fora de `accounts`, aquele CHECK precisaria de um
  terceiro formato (como ganhou no Bloco 3c) e o `UNION ALL` do `AccountBalanceService`
  de um terceiro braço. **Nenhuma migration tocou em `transactions`** — a ponte já
  existia.
- **A fatura é DERIVADA, e não existe tabela `invoices`.** O argumento não é "porque
  saldo também é": a fatura é função das transações mais o dia de fechamento, e
  materializar criaria um segundo estado que só está certo enquanto ninguém editar o
  passado — e editar o passado é caminho SUPORTADO aqui (`unpay` existe para isso).
- **O que derruba o argumento a favor de materializar: a atribuição é CONGELADA.** A
  regra de fechamento roda UMA VEZ, no nascimento da linha, e o resultado fica em
  `competenceDate`; a fatura agrupa por esse valor gravado, nunca recalculando de
  `closingDay`. Sem isso, mudar o dia de fechamento reescreveria em silêncio faturas já
  vistas e pagas — o único input irreproduzível, análogo ao preço de mercado que obrigou
  o snapshot a materializar. Congelando, ele deixa de existir. Mesmo mecanismo do
  `categoryNameSnapshot`. **A fronteira onde materializar volta a ser certo**: importar
  a fatura do EMISSOR, que é fato externo — e aí é conciliação, não cache.
- **A fatura é identificada pelo mês do VENCIMENTO** (fechamento 25 + vencimento 5:
  compra de 26/08 fecha em 25/09 e vence em 05/10, logo é a fatura de OUTUBRO). É o mês
  em que o dinheiro sai do banco. O custo é real e foi aceito: essa compra aparece no
  orçamento de outubro, dois meses depois. Por isso **a convenção VIAJA NO PAYLOAD**
  (`convention.identifiedBy` / `closingRule` / `isNot`), como `answers` faz no snapshot:
  a tela nunca infere qual mês é.
- **O fechamento é INCLUSIVO**: compra no dia 25 entra na fatura que fecha no dia 25. É
  decisão gravada e testada, não um operador de comparação escondido — o erro aqui move
  dinheiro de mês sem alterar nenhum total anual, e nenhum relatório denuncia.
- **Teste de PROPRIEDADE, não só caso a caso** (`invoice.util.spec.ts`): varrendo três
  anos dia a dia em dez configurações de cartão, o mês da fatura nunca anda para trás e
  nunca pula. Andar para trás significaria data em duas faturas; pular significaria
  fatura que nenhuma compra poderia alimentar. Verificado que não é vazio: com o
  fechamento exclusivo 4 testes caem, sem o clamp de dia 2 caem, e com o desempate de
  `dueDay == closingDay` invertido 3 caem.
- **A compra NASCE PAGA, com `paidAt` = data da compra.** Precedente do Bloco 3c
  ("operação é fato consumado"): no cartão o dinheiro andou na hora, do limite para o
  lojista. O que ainda não andou é o pagamento ao banco, que é o outro evento. A
  alternativa — nascer PENDING e virar PAID quando a fatura fosse paga — foi descartada
  porque quitar uma fatura passaria a ter que virar N linhas de uma vez, e meia virada
  faz dinheiro sumir: o problema que a transferência de UMA linha existe para não ter.
- **Parcelamento não mudou de mecânica.** As parcelas já nasciam com
  `addMonths(primeira competência, i)`, e competência de cartão é dia 1 de meses de
  vencimento consecutivos — ou seja, "as N próximas faturas" sai de graça. O que muda é
  de onde vem a primeira competência (da regra, não do cliente) e o status (PAGA).
  Consequência assumida: um 12x deixa as 12 parcelas pagas de cara e o saldo do cartão
  mostra os R$ 1.200 inteiros, não R$ 100 — que é o número certo, o limite foi
  comprometido inteiro hoje. A fatura de cada mês continua em R$ 100.
- **O pagamento da fatura é `TRANSFER`, no endpoint que já existia.** Lançá-lo como
  despesa contaria o mesmo gasto duas vezes (a despesa já foi registrada na compra) e
  inutilizaria o relatório por categoria em todo mês com fatura — terceira ocorrência do
  mesmo padrão, depois do par receita/despesa (3b) e do aporte como despesa (3c). **O
  vínculo com a fatura é a `competenceDate` da transferência**, sem coluna nova; é
  convenção de service e não garantia de banco, e a alternativa (`invoiceId`) só
  existiria com a tabela recusada acima.
- **Transferência a partir do cartão é recusada** (saque no crédito, pagar cartão com
  cartão): não é dinheiro andando entre contas próprias, é empréstimo com juros que o
  sistema não modela ou dívida trocando de credor.
- **A dívida do cartão fica FORA do `totalBalance`** de `GET /accounts/summary` e sai em
  `creditCardDebt`, positiva. Somá-la transformaria "quanto eu tenho agora" em
  patrimônio líquido, em silêncio. Quem tem R$ 5.000 no banco e R$ 1.200 de fatura tem
  cinco mil e deve mil e duzentos; o total misto não responde nenhuma das duas. Não há
  caso legado — nenhum cartão existia antes.
- **`PATCH /accounts/:id` avisa o que a mudança NÃO fez.** Trocar `closingDay` ou
  `dueDay` responde com `closingRuleChangeWarning`, no formato do `staleMonthsWarning`:
  diz a mudança, quantos lançamentos continuam onde estavam e que a regra vale das
  próximas compras em diante. É o ponto em que o usuário se engana, e o silêncio
  pareceria confirmação de que as faturas antigas se reorganizaram.
- **A única coisa não congelada é a DATA DE FECHAMENTO exibida** de uma fatura passada:
  ela sai pela regra atual, porque ciclo passado não é recuperável sem guardar dado por
  ciclo. O smoke test pegou isso (a fatura de setembro dizia ter fechado em 20/08 com
  uma compra de 25/08 dentro); a correção foi ler o **vencimento da própria linha**
  (`transactions.dueDate`, que é congelado) em vez de recalculá-lo, e documentar o
  `closingDate` como "regra atual". `closed` não depende só dele.

Migration `Phase8aCreditCards1787320000000`, **aditiva** (valor novo no enum, duas
colunas nullable, um CHECK que toda conta existente já satisfaz). **A armadilha do enum
está resolvida por tipo novo com troca de coluna, não por `ALTER TYPE ... ADD VALUE`**:
o Postgres não deixa usar na mesma transação um valor acrescentado a um enum existente,
o CHECK referencia `'CREDIT_CARD'` literalmente, e migration que falha derruba o
`start:render` inteiro — indisponibilidade total, não uma rota a menos. Tipo
recém-criado pode ser usado na mesma transação, então tudo fica atômico. O `down`
RECUSA se houver cartão, em vez de converter dívida em saldo de caixa em silêncio.

Validado contra Postgres 16 real em 24/08/2026: `up`, `down`, `up` de novo; o CHECK
recusando cartão sem os dias, conta de caixa com os dias e dia fora da faixa; e o fluxo
inteiro por HTTP — compra antes, NO dia e depois do fechamento, 12x caindo em 12
faturas, pagamento zerando a fatura sem mexer no caixa, estorno caindo na fatura
seguinte, e a compra pós-mudança usando a regra nova enquanto as antigas não se moveram.


### Limite do cartão — Fase 2 (02/09/2026)

Migration `Phase13CreditCardLimit1787380000000`, **aditiva**: uma coluna nullable
(`accounts.creditLimit`) e a substituição do `chk_accounts_credit_card_shape`, que toda
linha existente já satisfaz. Sem backfill — não existe limite para inventar, e chutar um
faria a barra mentir desde o primeiro dia.

**É INFORMAÇÃO, NUNCA VALIDAÇÃO**, e é a mesma razão de o limite ter ficado fora do Bloco
4a: compra no cartão é fato consumado, e regra que bloqueia fato consumado faz o app
discordar da realidade e o dono parar de lançar. Nada recusa uma compra por causa dele.

#### ⚠️ O `creditCardDebt` NÃO serve de "usado", e o erro é sempre otimista

Medido em 02/09/2026 contra Postgres real, antes de escrever qualquer código: um cartão
cadastrado hoje, com três compras anteriores, aparecia com **`creditCardDebt` de R$ 0,00 e
R$ 1.800 em três faturas abertas**. Uma barra sobre aquele número diria 0% de limite usado.
Num caso menos extremo (compra retroativa de 800, compra de hoje de 500, geladeira de 1.200
em 12x), `creditCardDebt` dava 1.700 contra 2.500 de faturas.

A causa é o corte `paidAt::date >= initialDate` do `AccountBalanceService`, que é
LEGÍTIMO em conta de caixa — o `initialBalance` é o extrato de uma data, e o que veio antes
já está embutido nele. **Em cartão essa razão não vale**: o que foi comprado antes do
cadastro continua devendo e não está embutido em lugar nenhum. Ali o corte é subtração
pura.

O número certo é `CardLimitUsage.committed`:

    committed = -initialBalance
              + Σ compras    (EXPENSE no cartão, qualquer status menos CANCELED)
              - Σ estornos   (INCOME  no cartão, qualquer status menos CANCELED)
              - Σ pagamentos (TRANSFER para o cartão, só PAID)

- **As regras de status são as da FATURA, copiadas e não "corrigidas".** Compra PENDING
  conta; pagamento PENDING não — pagamento agendado que ainda não saiu da conta não libera
  limite. A assimetria é deliberada no `CardInvoiceService` e teria que ser deliberada aqui
  também para os dois números baterem.
- **COM SINAL.** Um estorno maior que as compras do mês deixa aquela fatura em `remaining`
  negativo — crédito a favor, que libera limite de verdade. Medido: estorno de R$ 900 numa
  fatura de R$ 100 dá -800 naquele mês; somando só os positivos o cartão dá 1.600, com
  sinal dá 800. Ignorar o crédito mostraria a barra mais cheia do que está.
- **`-initialBalance` está aí porque a dívida inicial do cartão não vive em fatura
  nenhuma.** As faturas são derivadas só de transações, e o campo "dívida inicial" do
  cadastro não é uma delas. Sem o termo, quem declarasse dever R$ 2.000 ao cadastrar veria
  0% de uso.

**A propriedade que amarra as duas contas está testada, e ela é o ponto frágil do
desenho:** `committedOf` e `CardInvoiceService.getInvoice` são DUAS implementações da mesma
regra, em módulos diferentes, e nada além do teste impede que uma mude sem a outra. O teste
não repete a fórmula — ele roda o `CardInvoiceService` de verdade sobre as mesmas linhas,
mês a mês, e exige que a soma dos `remaining` seja igual ao `committed`. Reescrever a conta
ali provaria só que eu sei somar.

O `committed` entra na query que o `AccountBalanceService` já fazia (três `FILTER` a mais no
`GROUP BY` que já existia), então **não há consulta nova** — e a Início, que já carrega
`/accounts`, recebe o limite de graça.

#### Passar de 100% é ESTADO NORMAL, e a barra trava

Rotativo existe, o emissor sobe limite sem avisar, e o valor cadastrado pode estar velho.
**As três causas dão o mesmo número e o app não distingue nenhuma delas.**

- A barra **trava em 100%** (`usedPercent`), e a porcentagem crua sai ao lado
  (`usedPercentRaw`, 117% no caso medido). Barra de 130% desenha para fora do card e afirma
  precisão sobre um número que o app não tem; o tamanho do estouro continua legível em
  `available`, que fica negativo.
- O texto é **PERGUNTA, nunca diagnóstico**, na forma do `corporateEventHint`: oferece as
  três leituras e manda conferir no banco. Nunca "você estourou o limite", que afirmaria a
  mais provável como se fosse a única.
- **Comprometido negativo** (crédito a favor maior que as compras) vira barra VAZIA, não
  barra invertida: a barra mostra quanto do limite foi usado, e usar menos que nada não é
  uma quantidade que ela saiba desenhar.

#### `committed` é um PISO, e a ressalva viaja no payload

`answers`/`doesNotAnswer`, na regra da série de patrimônio. O que ele não conta, e tudo
empurra o uso **para cima**: compra ainda não lançada, juros de rotativo, IOF de fatura
atrasada, anuidade e seguro debitados pelo emissor, e compra internacional cujo valor em
real só fecha na conversão. A frase do estouro só aparece havendo estouro — ressalva que
aparece sempre deixa de ser lida.

#### Sem limite cadastrado, `limit` é `null` — e null não pode virar zero

`null` é resposta, não ausência de dado. Zero leria "limite esgotado" e barra vazia leria
"limite folgado": duas mentiras em direções opostas. O CHECK exige `> 0` quando presente,
porque **"sem limite" e "não cabe nada" precisam continuar distinguíveis**, e a recusa do
zero sai do service com a frase que explica, não de uma mensagem de formato.

`creditLimit` é **sempre editável**, ao contrário do `initialBalance`: reescrever o ponto de
partida desloca o saldo inteiro em silêncio, enquanto o limite não entra em cálculo nenhum
— ele muda no mundo, e travá-lo depois do primeiro lançamento deixaria a barra
permanentemente errada sem saída. `null` no PATCH é LIMPAR, na convenção do
`PATCH /operations/:id`.

#### Medido contra Postgres 16 (02/09/2026)

`up` / `down` / `up` com as contas sobrevivendo ao ciclo inteiro, e o CHECK nos seis
sentidos: aceita cartão com limite e cartão sem, recusa limite zero, limite negativo e
conta corrente com limite, aceita conta corrente sem. Por HTTP, com a app compilada em
`NODE_ENV=production`: o cartão das três compras saiu com **usado 2.500 contra
`creditCardDebt` de 1.700**; o cartão com dívida inicial de 2.000 mais compra de 1.500 saiu
com barra travada em 100%, cru 117%, disponível -500 e o texto das três leituras; e o cartão
sem limite saiu com `limit: null`. 851 testes unitários, mais 63 de isolamento e 17 de
constraint no mesmo banco.

**Verificado por mutação (7 delas, 7 quebras):** ignorar a dívida inicial derruba 2 testes,
somar só os positivos derruba 4, tirar a trava dos 100% derruba 2, trocar `>` por `>=` no
estouro derruba 1, devolver zero em vez de `null` sem limite derruba 1, transformar o aviso
em afirmação derruba 1, e fazê-lo aparecer sempre derruba 1.

### O `spent` do orçamento: pendência FECHADA (10/09/2026)

`BudgetsService.findForMonth` agrupava por `categoryId` somando `amount` **sem filtrar
`type`**, enquanto o `byCategory` do resumo selecionava `type = EXPENSE` por construção.
Dois números respondendo à mesma pergunta sobre a mesma categoria, no mesmo mês, na mesma
tela — e **só um declarava a lacuna**, que é pior que os dois errarem juntos: quem
confiasse no campo que declara concluiria que o outro estava certo.

**SEM MIGRATION, e foi conferido**: é filtro de consulta e guarda de service.

#### ⚠️ A SONDAGEM DESMENTIU O MECANISMO QUE ESTE ARQUIVO DESCREVIA

O registro anterior dizia que o estorno de cartão inflava o `spent` da categoria da compra.
**É falso, e foi medido em 10/09/2026 contra Postgres real**, por HTTP:

- **`POST /transactions` recusa com 400** um `INCOME` em categoria de despesa
  ("O tipo da transação não corresponde ao tipo da categoria"), e `card-purchase` também;
- **o `type` de uma categoria NÃO é editável** — `UpdateCategoryDto` não tem o campo, e o
  `forbidNonWhitelisted` global responde "property type should not exist".

As duas juntas fazem uma categoria de DESPESA **nunca** ter carregado linha de receita. O
estorno existe e é `INCOME`, mas cai numa categoria de RECEITA — ele não reduz o gasto da
categoria da compra (isso continua verdade, e a ressalva continua no payload) e **também
não o infla**. `byCategory` sofre exatamente a mesma superestimação, e sempre sofreu.

**A divergência inteira morava em outro lugar: orçamento sobre categoria de RECEITA.**
Medido: um orçamento de R$ 1.000 sobre "13º e férias" mostrava `spent` de **7.000,00** (o
salário do mês) enquanto o `byCategory` não trazia fatia nenhuma para a mesma categoria. O
Bloco 5 piorou isso de vez: um salário recorrente enche doze meses futuros daquele mesmo
`spent`.

#### As três partes da correção

1. **A soma passa a SELECIONAR `type = EXPENSE`**, na forma do `income`/`expense` do resumo
   e do `byCategory` — seleção por tipo, não exclusão de tipos, então transferência fica
   fora por CONSTRUÇÃO e não há filtro para alguém esquecer ao mexer na query.
2. **`POST /budgets` recusa categoria de receita com 400** e a razão escrita: o gasto seria
   sempre zero, porque receita não é despesa.
3. **O orçamento HERDADO nessa forma soma zero e DIZ por quê** (`unsupportedCategory`).
   Zero silencioso pareceria um orçamento folgado, que é a leitura oposta à verdade — e
   apagar a linha por conta própria seria decidir pelo dono.

Junto veio o `doesNotAnswer` em toda linha de orçamento, **com a mesma frase do
`byCategory`** — e "a mesma" é literal: ela mora em
`common/text/gasto-por-categoria.ts`, e há teste de contrato comparando os dois campos.

⚠️ **As duas cópias divergiram NA MESMA SESSÃO em que foram escritas**, e o teste pegou:
uma dizia "a fatia dela fica superestimada" e a outra "o gasto dela fica superestimado".
Duas palavras, nascidas de copiar em vez de compartilhar, num texto que chega à tela como
veio.

⚠️ **A ressalva do MÊS FUTURO NÃO entra nessa frase**, e o corte é o que importa: este
campo diz o que a SOMA deixa de fora, e vale em qualquer mês; que o mês pedido ainda não
chegou é sobre o RECORTE. Ela chegou a entrar e foi vista medindo a tela do `aloca-web` —
no mês corrente afirmava algo que não valia para aquele mês, e no futuro repetia, em nota
de rodapé, o aviso que a tela dá em destaque ao lado do seletor.

#### ⚠️ O QUE MUDA NA TELA: NADA, e isso foi medido dos dois lados

- **Orçamento em categoria de DESPESA — o caso normal — não muda um centavo.** Medido por
  HTTP antes e depois: `spent` de 1.500,00 nos dois. Ele já só continha despesa, porque
  receita nunca pôde entrar ali.
- **Orçamento em categoria de RECEITA passa de "7.000,00 gastos" para "0,00", com a frase.**
  É o único número que muda, e ele estava errado.
- **Conferido na PRODUÇÃO, em consulta somente leitura (10/09/2026): zero orçamentos e zero
  transações.** Ninguém tem orçamento, então nada muda para ninguém — a correção entra
  antes do primeiro dado real, que é o momento barato. (A mesma consulta mostrou que a
  última migration aplicada no Neon é a `Phase15`: a `Phase16` do Bloco 5 sobe no boot.)

#### A prova que o unitário não alcança

`src/budgets/budget-spent-agreement.spec.ts`, gated por `TEST_DATABASE_URL` como os de
constraint e os de isolamento, **sobe o app inteiro e bate nas DUAS ROTAS**, exigindo que
os números batam num mês montado com tudo que já divergiu ou poderia divergir: despesa
pendente, despesa cancelada, receita na mesma competência, transferência entre contas,
estorno de cartão e uma ocorrência de regra recorrente. Deu 1.620,00 dos dois lados (1.500
do aluguel + 120 da recorrente), e 120,00 dos dois lados num mês FUTURO.

```
TEST_DATABASE_URL="$TESTURL" npm run test:budget-spent
```

**Por que não podia ser unitário:** as duas somas são SQL, em módulos diferentes, e os
specs de cada lado mockam o QueryBuilder — eles provam que o service PEDE o filtro, e um
mock que devolve linhas prontas passaria igual com a query somando receita. É a mesma
distinção da suíte de isolamento.

⚠️ **E o spec sobe os MESMOS GLOBAIS do `main.ts`, com o `DecimalSerializerInterceptor`
entre eles.** Sem o interceptor ele comparava `"1620"` com `"1620"` em vez de `"1620.00"`
com `"1620.00"`: passaria, comparando dois números de um app que não é o que roda. Pego na
primeira execução.

**Verificado por mutação (4 delas):** voltar a somar tudo que não é CANCELED derruba 1
teste do banco; aceitar orçamento em categoria de receita derruba 1; o herdado zerar calado
derruba 1; e tirar o `doesNotAnswer` da linha derruba 1 no unitário.

#### O que fica de fora, declarado

- **A superestimação pelo estorno CONTINUA**, nos dois lados, e continua declarada: um
  estorno lançado como receita não reduz a categoria da compra. Fechá-la exigiria decidir
  como um `INCOME` reduziria uma categoria de despesa — o que hoje o sistema proíbe por
  tipo —, e é decisão própria.
- **`spent` de mês FUTURO traz gasto previsto** (recorrência e parcela), que é a mudança de
  contrato do Bloco 5. A frase do `doesNotAnswer` passou a dizer isso.

## Decomposição do gasto por categoria e recortes do resumo (02/09/2026)

`GET /transactions/summary` aceitava só `month` e devolvia income/expense/balance/
transfers. Ganhou **`byCategory`** e os filtros **`accountId`** e **`categoryId`**.

**SEM MIGRATION, e isso foi conferido, não assumido**: `migration:generate` contra o
banco medido propõe só o desvio já conhecido (`fk_transactions_operation`). Tudo aqui é
agregação na leitura sobre colunas que já existiam.

### O bloco carrega a própria conferência, e ela não é tautologia

Barra empilhada que não soma o total é número mentindo com aparência de rigor. `sum`,
`expenseTotal`, `difference` e `closes` saem no payload.

O que os torna uma verificação de verdade é serem **duas agregações INDEPENDENTES sobre
as mesmas linhas**: `sum` vem de um `GROUP BY categoryId`, `expenseTotal` do
`GROUP BY type, status` que já existia. Calcular os dois da mesma query faria `closes`
ser sempre true por construção — decoração. Do jeito que está, um filtro acrescentado a
uma das queries e esquecido na outra APARECE, em vez de a tela desenhar uma barra que
promete somar o total e não soma.

Duas agregações custam uma consulta a mais. Acrescentar `categoryId` ao `GROUP BY` da
query principal não era alternativa: multiplicaria as linhas de receita e de
transferência e quebraria os `FILTER` de direção de `transfersIn`/`transfersOut`.

**Nunca truncada.** Não há top-N, e a ausência é a decisão: cortar a lista é o caminho
mais fácil de fazer as partes deixarem de somar o total, que é exatamente o que este
bloco existe para garantir.

### As três formas de categoria, e por que o agrupamento é por `categoryId`

- **Renomeada**: UMA fatia, com o nome ATUAL. O agrupamento é por `categoryId`; agrupar
  pelo `categoryNameSnapshot` partiria uma categoria renomeada em duas barras, porque o
  snapshot congela o nome do dia do lançamento. Medido: renomeando Moradia para Casa, a
  fatia sai "Casa" com as linhas ainda gravadas com "Moradia".
- **Arquivada**: entra normalmente, com `archived: true`. Arquivar impede lançamento
  novo, não apaga o mês passado — e omiti-la faria as partes deixarem de somar o total.
- **Sem categoria** (`categoryId` nulo, possível pelo `ON DELETE SET NULL`): fatia
  própria com o nome CONGELADO, **uma por nome distinto**. O `GROUP BY` leva
  `CASE WHEN "categoryId" IS NULL THEN "categoryNameSnapshot" END` junto justamente para
  que duas órfãs diferentes não colapsem num "Sem categoria" que perderia qual categoria
  era cada uma. O CHECK garante snapshot em toda não-transferência, então a fatia órfã
  nunca nasce anônima.

O estado órfão é **inalcançável pela API hoje** (a guarda de 24/08 recusa excluir
categoria com lançamento, e `softDelete` nem dispara FK), mas o esquema o permite e é a
razão de o snapshot existir. Foi medido forçando o `UPDATE` no SQL — único caminho.

**Consequência de contrato: a identidade da fatia é `key`, não `categoryId`.**
`categoryId` é null em TODA fatia órfã, e pode haver mais de uma. `key` é `cat:<id>` ou
`orphan:<nome>`.

O cadastro é carregado com `withDeleted: true`, mesma lição do `listPositions`: leitura
de coleção não pode perder o nome de uma linha por causa de um cadastro apagado. E se a
categoria não aparecer nem assim — estado impossível —, o nome cai no snapshot em vez de
a fatia sair anônima.

### TRANSFER fica fora por CONSTRUÇÃO, de novo

A seleção é `type = EXPENSE`, então transferência nunca entra. Não é filtro de exclusão
que alguém possa esquecer ao mexer na query — é a mesma escolha que `income` e `expense`
já faziam. Medido: com uma transferência de 700 no mês, `transfers` mostra 700 e o
`byCategory` fecha em 3.700 sem ela.

### Os filtros valem para o resumo INTEIRO

`accountId` e `categoryId` recortam income, expense, balance, transfers e byCategory
juntos. Um total do mês inteiro acima de uma lista recortada é o defeito que eles existem
para fechar.

- **`categoryId` zera `transfers` sempre**, e não é bug: transferência não tem categoria,
  por CHECK, então nenhuma sobrevive ao recorte.
- **Em `byCategory`, o filtro de conta casa só a ORIGEM**, ao contrário do resumo geral,
  que casa origem OU destino. Despesa nunca tem conta de destino (o CHECK a proíbe), e o
  outro lado não teria o que casar.
- **`byCategory` com `categoryId` devolve UMA fatia e continua fechando.** A alternativa
  — devolver `null` — foi recusada: campo condicional obriga o front a ramificar em "por
  que isso sumiu", e quebraria a promessa de que o bloco sempre fecha com `expense.total`
  sob os mesmos filtros. O que o payload faz é DIZER que degenerou, numa frase a mais no
  `doesNotAnswer`: a fatia vale 100% do recorte e não diz nada sobre o mês. A tela não
  deve desenhar o card nesse estado.

### `byCategory` é sempre presente, e isso CONTRARIA a letra da regra do caminho caro

A regra do "Não fazer" diz que o default de um parâmetro não cai no caminho caro
(`SWAGGER_ENABLED` é o exemplo). Um `includeByCategory=true` seguiria a letra. **Foi
recusado de propósito, e o registro existe para ninguém "corrigir" isto achando que foi
descuido.**

A regra existe para o caso em que os dois caminhos estão em LIGAS diferentes de custo: o
`includeInsight` que ela nomeia disparava um LLM a cada carregamento de dashboard.
Aqui o caro é uma segunda agregação sobre linhas já indexadas por
(`userId`, `competenceDate`), mais um `find` de categorias limitado aos ids que
apareceram. Não é ordem de grandeza nenhuma.

Do outro lado há dois custos reais de tornar opcional: o card da Início precisa do bloco
em TODO carregamento, então o parâmetro seria obrigatório na prática e só daria uma forma
a mais de errar; e a conferência (`closes`) deixaria de ser garantia de toda resposta
para virar algo que só existe quando alguém pediu — um resumo sem ela é um resumo em que
a divergência volta a ser silenciosa.

**A fronteira em que isto se inverte, e aí é para mudar:** se `byCategory` passar a
exigir consulta a serviço externo, replay de ledger, ou algo que cresça com o histórico
em vez de com o mês. Nenhum é o caso hoje.

### Medido contra Postgres 16 real (02/09/2026)

Container, app compilada, `NODE_ENV=production`, por HTTP, com o processo subido de um
cwd FORA do projeto para que o `.env` (que aponta para o Neon) não fosse lido. Mês com
duas contas, transferência de 700, categoria arquivada, despesa cancelada, receita e
categoria renomeada:

| recorte | expense.total | sum | closes |
| --- | --- | --- | --- |
| mês | 3.700,00 | 3.700,00 | sim |
| accountId=1 | 3.400,00 | 3.400,00 | sim |
| accountId=2 | 300,00 | 300,00 | sim |
| categoryId=2 | 950,00 | 950,00 | sim |
| sem `month` | 3.700,00 | 3.700,00 | sim |

3.400 + 300 = 3.700. As duas formas que só o SQL alcança saíram como desenhadas: a
renomeada em fatia única com o nome novo, e as duas órfãs em fatias separadas com os
nomes congelados, `categoryId` nulo e o total ainda fechando. Os 63 testes de isolamento,
17 de constraint e 54 de fiscal passaram no mesmo banco, mais a varredura de texto de
usuário.

**Uma fatia pode sair com `total` zero e `canceled` preenchido** — categoria cujo único
lançamento do mês foi cancelado. Segmento invisível na barra; o dado fica no payload
porque escondê-lo seria a tela decidir por conta própria que aquele cancelamento não
aconteceu.

**Verificado por mutação (7 delas, 7 quebras):** omitir a categoria arquivada derruba 1
teste, colapsar as órfãs numa fatia só derruba 3, somar CANCELED no total da fatia
derruba 1, aplicar o filtro de categoria em só uma das agregações derruba 1, tirar a
seleção por `type` derruba 1, fixar `closes` em true derruba 1, e tirar o desempate da
ordenação derruba 1.

## Próximo passo

**Ajustar o `aloca-web` às contas, cadastrar a carteira REAL, e fechar as lacunas que o
frontend for encontrando.**

O Bloco 3 quebrou o front de propósito e sem alternativa: `POST /transactions` agora
exige `accountId`, e a tela de lançamento não manda. Falta a tela de contas (cadastro,
listagem com saldo, arquivamento), o seletor de conta no formulário de lançamento e o
onboarding de "crie sua primeira conta" — sem conta não se lança nada. Note a inversão
em relação ao Bloco 1, onde o front foi ajustado ANTES: lá a mudança era remoção, e dava
para tirar a chamada primeiro; aqui é campo novo obrigatório, que não existe antes de a
API existir.

O `aloca-web` (Angular) cobre autenticação, carteira de investimentos, fluxo de caixa,
renda fixa, fiscal e projeção. Foi construindo-o que apareceram as cinco pendências
da 6g.

O front foi ajustado ao Bloco 1 **antes** da API, e nessa ordem de propósito: primeiro
a tela deixa de chamar o endpoint, depois o endpoint some. Nenhuma tela ficou apontando
para rota removida.

Construir o front contra a API real já pagou por si: apareceram três defeitos que dado
sintético não pegou — `simulate-redemption` aceitando aplicação RESGATADA (corrigido em
18/08/2026), a ausência de patrimônio por carteira em `GET /wallets`, e a
impossibilidade de reatribuir a carteira de uma aplicação de renda fixa. As três foram
fechadas; as duas últimas deixaram de existir com a remoção das carteiras.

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
├── imports/         # importação de operações (CSV de negociação da B3)
├── transactions/    # fluxo de caixa, parcelas
├── recurrences/     # a REGRA do lançamento recorrente e o top-up da série
├── accounts/        # contas de caixa (onde o dinheiro está) e saldo derivado
├── budgets/         # orçamento por categoria
├── assets/          # cadastro de ativos (ticker, classe, moeda)
├── operations/      # compra/venda, eventos corporativos
├── portfolio/        # preço médio, custódia, rentabilidade
├── tax/              # apuração de IR — módulo mais delicado do projeto
├── patrimony/         # patrimônio consolidado + snapshot mensal da série
├── projection/        # juros compostos
├── dashboard/         # agregador da tela Início — ÚNICA exceção à organização por
                      domínio, explicada no docblock de dashboard.module.ts
├── market-data/       # CDI (SGS/BCB) e cotação de ação (Yahoo) — as duas tabelas
                      globais do projeto, sem userId
└── common/            # compartilhados: config/ (CORS), serialization/ (escala
                      fixa em toda resposta), database/, repositories/
```

## Convenções de código

- **O filtro por `userId` é MANUAL, não automático — e isto aqui já afirmou o
  contrário.** Até 26/08/2026 esta linha dizia que "todo repositório/query filtra
  automaticamente por `userId`, nunca confiando em filtro manual esquecível". **Era
  falso.** Existe um `TenantRepository` em `common/repositories/` que faria exatamente
  isso, e ele **não é usado por ninguém**: o filtro é `where: { id, userId }` repetido à
  mão em 23 lugares.

  A correção é a linha, não o código: uma varredura de todos os services em 26/08/2026
  não achou nenhum vazamento — as 8 consultas com `where` sem `userId` são todas
  legítimas (as três do `market-data`, que é tabela global por desenho, as quatro do
  `users`, que buscam o próprio usuário por e-mail ou id, e a do snapshot, cujo `where`
  é variável e inclui `userId`). O código isola; o que não existia era garantia
  estrutural nem prova.

  **Por que a linha errada era pior que a ausência dela:** documentação que descreve uma
  garantia inexistente faz quem lê parar de verificar. Quem acrescentasse endpoint novo
  confiando nela deixaria o `userId` de fora achando que a base cobria.

  O que vale hoje, e é o que precisa ser mantido: **toda consulta por id em service
  multiusuário leva `userId` no `where`**, e existe teste de isolamento que prova isso —
  ver "Isolamento por usuário" abaixo. Adotar o `TenantRepository` de verdade é bloco
  próprio, deliberadamente depois dos testes, para que a troca possa ser provada.
- **Id é `int` sequencial em toda tabela.** Não usar `bigint`: o driver do `pg` o
  devolve como string em JS e o id voltaria a ser texto no TypeScript. Rota de recurso
  usa `ParseIntPipe`; DTO de id usa `@IsInt()`, e **DTO de QUERY precisa de
  `@Type(() => Number)`** — o `transform: true` do ValidationPipe não converte primitivo
  sozinho.
- **Chave composta NUNCA é desmontada de volta com `split`.** Se o agrupamento precisa do
  id depois, ele viaja como VALOR ao lado da chave. Foi assim que o snapshot de
  patrimônio quase perdeu todas as posições na troca de uuid por inteiro.
- **Constraint que só existe em SQL de migration some quando o schema é recriado.** Todo
  CHECK, FK e índice precisa estar declarado na entity (`@Check`, `@ManyToOne`,
  `@Index`); o que não estiver, o `synchronize` não gera. Ao recriar schema, **diff de
  inventário contra o anterior** (`pg_indexes` + `pg_get_constraintdef`), sempre.
- Todo JWT emitido carrega `jti` único (`AuthService.issueTokenPair`). Sem ele o payload
  seria só `{ sub, email, iat, exp }`, e `iat`/`exp` têm granularidade de segundo: dois
  tokens do mesmo usuário emitidos no mesmo segundo saíam byte-idênticos, e o refresh
  batia na unique `uq_refresh_tokens_token_hash` devolvendo 500 (visto em produção em
  18/08/2026, coberto por `auth/auth.service.spec.ts`).
- Toda rota de escrita valida DTO de entrada com class-validator.
- Nenhum valor monetário como `number` puro do JS — usar `Decimal` ou inteiro em
  centavos. Erro de ponto flutuante é inaceitável em cálculo financeiro.
- Todo cálculo financeiro (preço médio, apuração de IR, resgate, projeção) precisa de
  teste unitário cobrindo os edge cases da regra de negócio correspondente.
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

**Contas de caixa e saldo**

- Transferência entre contas é `type = TRANSFER`, um registro com origem e destino.
  Nunca lançar par de receita/despesa para representar movimento entre contas próprias:
  infla receita e despesa do mês com dinheiro que não entrou nem saiu.
- Transferência não tem categoria e não entra em nenhum total de receita/despesa nem no
  gasto por categoria. Ao mexer em agregado de transações, conferir que a exclusão
  continua por construção (seleção por tipo, agrupamento por categoria) — não
  acrescentar filtro de tipo que possa ser esquecido. Vale também para o `byCategory` do
  resumo, que seleciona `type = EXPENSE`.
- Filtro de recorte no resumo (`accountId`, `categoryId`) vale para o resumo INTEIRO,
  `byCategory` incluído. Aplicá-lo a uma das duas agregações e não à outra faz o total e
  as partes serem de recortes diferentes — e é exatamente o que `closes` denuncia.
- Corrigir ou excluir lançamento PAGO é `PATCH /:id/unpay` seguido de edição/exclusão.
  Não afrouxar `assertEditable` para permitir edição direta de PAID.
- Editar operação é `PATCH /operations/:id`, e o escopo é estreito de propósito:
  quantidade, preço, taxas, data, observação e conta de caixa. Ativo, corretora e tipo
  NÃO se editam — corrigir corretora errada é excluir e registrar de novo. Toda edição
  revalida a custódia sobre a SÉRIE INTEIRA com a operação substituída, e a recusa
  nomeia a venda futura que ficaria sem lastro.
- Operação de investimento com `cashAccountId` gera UMA linha vinculada, gravada na
  MESMA transação de banco da operação. Essa linha pertence à operação: nunca alterá-la
  ou removê-la fora do `OperationsService`, e nunca deixar os dois lados em commits
  separados.
- **O TIPO da linha sai de `cashMovementKind`, nunca escrito à mão**: `TRANSFER` em
  compra e venda (o mesmo dinheiro mudando de lugar dentro do patrimônio), `INCOME` em
  dividendo e JCP (o caixa está FORA do patrimônio, então o provento atravessa a
  fronteira para dentro dele e é receita). Split, grupamento e bonificação recusam
  `cashAccountId` com 400: mudam a quantidade de cotas e não movem dinheiro.
- **Em provento, `operationDate` é a DATA-EX e `paymentDate` é quando o dinheiro entrou.**
  O ganho do mês (`netFlow`) usa a data-ex, porque é nela que o preço cai; o saldo da
  conta usa a de pagamento. As duas podem cair em meses diferentes, e isso está certo.
  Atribuir o fluxo na data de pagamento moveria o vazamento e o DOBRARIA quando as duas
  cruzam a virada do mês. `paymentDate` é recusado em compra e venda: ali a liquidação
  não é modelada.
- **Corrigir a data-ex de um provento NÃO move o crédito na conta** — o dinheiro entrou
  no dia em que entrou. É a regra OPOSTA à de compra e venda, onde mover a data da
  operação move a data em que o dinheiro andou. Trocá-las quebra um dos dois lados em
  silêncio.
- **`operations.totalAmount` em provento é o valor LÍQUIDO CREDITADO.** Os 15% retidos do
  JCP são vazamento declarado, da mesma família do IR e do IOF de um resgate de renda
  fixa. Não usar este campo como se fosse bruto, e não gravar retenção nele.
- **Provento sobre custódia zerada na data-ex é ACEITO, com pergunta** (`custodyHint`),
  nunca recusado: a data-ex pode ser anterior à venda, e o papel pode ter estado em outra
  corretora. A pergunta olha a posição NA DATA-EX, nunca a de hoje.
- Importar sem informar as taxas (`noteCosts`) deixa o preço médio ABAIXO do real, e
  preço médio errado é imposto errado. Se as notas não estiverem à mão na hora, o certo é
  não confirmar o lote — ou desfazê-lo e reimportar com elas.
- Importação de operações NUNCA movimenta caixa e NUNCA importa evento corporativo. Os
  dois avisos são obrigatórios na tela e o confirm exige que tenham sido lidos: sem
  evento corporativo o preço médio sai errado com aparência de correto.
- O valor do movimento de caixa é o financeiro efetivo (com taxas somadas na compra e
  subtraídas na venda), NUNCA a base de custo da posição. São dois números com
  significados diferentes, e confundi-los erra o saldo por pouco e para sempre.

- Saldo de conta é sempre DERIVADO na leitura, nunca coluna materializada. Feature que
  precise de saldo consulta o `AccountBalanceService`; ninguém grava saldo em lugar
  nenhum.
- Só lançamento **PAGO** entra no saldo, e pela data de **pagamento** (`paidAt`), nunca
  por competência ou vencimento. PENDING é projeção de caixa, que é outra pergunta.
- **Se um dia houver lançamento anterior ao saldo inicial** (importação de extrato
  retroativo, por exemplo), a correção NÃO é ajustar o `initialDate` nem o
  `initialBalance` da conta: é gravar um **lançamento explícito de ajuste**, com
  descrição própria, para que a diferença fique visível na lista em vez de embutida num
  campo que ninguém revisita. Diferença silenciosa em saldo é exatamente o tipo de erro
  que o resto do projeto foi construído para não cometer.
- Conta arquivada não recebe lançamento novo e não entra no saldo consolidado; conta
  com lançamento não é excluível (a saída é arquivar).

**Lançamento recorrente**

- A regra é `recurrence_rules`; as ocorrências são lançamentos comuns com `recurrenceId`.
  NUNCA reusar `parentTransactionId` para recorrência: a FK auto-referente é CASCADE e
  apagar o "pai" leva as ocorrências pagas junto (medido).
- **"Todas as futuras" tem DUAS metades — a regra e as linhas já geradas — e as duas mudam
  na MESMA transação de banco.** Mexer só nas linhas faz o valor antigo voltar sozinho
  quando o horizonte avançar; mexer só na regra deixa a tela mostrando o valor velho.
  Teste que só confere as linhas existentes não prova nada: tem que exercitar o mês ALÉM
  do horizonte.
- Ocorrência já PAGA nunca é alterada por edição em lote. Corrigir uma paga é `unpay` →
  editar → pagar, como qualquer lançamento.
- A unique `uq_transactions_recurrence_competence` NÃO filtra `deletedAt`, ao contrário de
  toda outra deste schema: a linha excluída é lápide, e sem isso o top-up ressuscita o mês
  que o dono apagou (medido nos dois sentidos).
- Toda leitura que junta a regra usa `withDeleted: true`, carregando à parte e em lote —
  regra apagada com lançamento vivo é o estado NORMAL, e um join estrito derrubaria a
  lista inteira.
- Regra em conta ou categoria arquivada SE SUSPENDE e diz por quê; nunca gera à revelia e
  nunca estoura no meio de uma leitura. Retomar é ato explícito.
- Em cartão o horizonte é curto (2 meses) porque a fatura de cada ocorrência é congelada
  no nascimento, e regra de cartão não começa depois do dia 28 — fevereiro faria duas
  cobranças caírem na mesma fatura.

**Orçamento**

- Orçamento é de GASTO: `POST /budgets` só aceita categoria de DESPESA, e o `spent` soma
  SELECIONANDO `type = EXPENSE` — a mesma forma do `byCategory` do resumo. Os dois números
  respondem à mesma pergunta sobre a mesma categoria e não podem divergir; há teste contra
  Postgres real batendo nas duas rotas.
- Ao mexer em qualquer das duas somas, mexer nas DUAS: uma sozinha reabre a divergência, e
  ela é silenciosa porque os dois números continuam saindo.
- Orçamento herdado sobre categoria de receita soma zero e DIZ por quê. Zero silencioso
  pareceria orçamento folgado.

**Cartão de crédito**

- Compra no cartão é `POST /transactions/card-purchase`, nunca `POST /transactions`: a
  competência e o vencimento saem da regra de fechamento, não do cliente. `POST
  /transactions` recusa conta `CREDIT_CARD` com 400.
- A atribuição de fatura é CONGELADA em `competenceDate` no nascimento da linha. Nenhuma
  leitura pode reaplicar a regra de fechamento sobre a data da compra — isso faria mudar
  o `closingDay` reescrever faturas passadas em silêncio.
- Pagamento de fatura é `TRANSFER` banco → cartão, nunca despesa: a despesa já foi
  registrada na compra, e lançá-la de novo conta o mesmo gasto duas vezes.
- Dívida de cartão nunca entra no `totalBalance` do consolidado. "Quanto eu tenho" e
  "quanto eu devo" são duas perguntas, e o total misto não responde nenhuma.
- Estorno é evento NOVO (`type: INCOME` no cartão), nunca edição da compra original — ele
  cai na fatura aberta na data em que aconteceu, reduzindo uma fatura POSTERIOR, que é o
  que o emissor faz.

**Renda fixa indexada**

- A taxa de um papel indexado é DERIVADA da série real do período, nunca informada nem
  congelada no cadastro. `rateMode: INDEXED` guarda o percentual do indexador; a taxa
  efetiva não é calculada e gravada, porque ela depende do período.
- `rateMode: RESOLVED` e `INDEXED` coexistem em definitivo. Não migrar linha antiga:
  taxa efetiva não devolve o percentual contratado, e converter seria inventar número.
- Rendimento indexado acresce por dia ÚTIL (base 252, calendário derivado da série);
  IOF e IR são tabelas por dias CORRIDOS. **Nunca usar uma contagem no lugar da outra** —
  o erro muda a alíquota e nenhum total anual denuncia.
- O intervalo do CDI é SEMIABERTO `[aplicação, resgate)`. O dia do resgate não rende, e é
  isso que faz dois períodos emendados somarem o período inteiro.
- **Taxa ausente NUNCA vira zero, repetição do último dia ou média.** O rendimento é
  apurado até onde a série alcança e a resposta declara a cobertura. Série faltando
  inteira é 503.
- Registrar resgate com cobertura incompleta é recusado (409): o resgate grava valores
  finais, e um número curto gravado fica errado para sempre. Simular aceita e declara.
- `index_rates` é cache reconstruível de dado público: sem `userId`, sem CRON, preenchida
  na leitura. Não tratar como fonte da verdade nem materializar rendimento em coluna.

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
- **Despesas entram UMA vez, e cada uma pelo seu lado.** As da COMPRA entram pelo
  `totalCost` do replay e chegam à apuração dentro do preço médio; as da VENDA são
  ignoradas de propósito pelo position-calculator (venda não altera o PM das
  remanescentes) e são descontadas do ganho em `extractRawSaleEvents` — o único lugar em
  que aparecem. Somá-las de novo em qualquer um dos dois lados é contagem dupla; ignorar
  as da venda faz o imposto sair MAIOR que o devido. **Corrigido em 23/08/2026**: o
  cálculo ignorava as taxas de venda, e o erro caía contra o contribuinte, em silêncio.
- **A isenção é aferida pelo valor BRUTO da alienação**, sem descontar despesas — a
  assimetria com o ganho (que é líquido) é deliberada. O limite é sobre o total das
  alienações do mês; descontar a corretagem dali aumentaria artificialmente quanto se
  pode vender isento.
- Prejuízo em uma classe de ativo (ex: cripto) não compensa lucro em outra (ex: ações).
- Compra e venda do mesmo ativo no mesmo dia é sinalizada automaticamente como day
  trade (tributação 20%) e tratada em saldo separado do swing trade (15%).

**Exclusão de cadastro**

- Cadastro referenciado por operação, aplicação, lançamento ou orçamento NÃO é
  excluível: 409 nomeando o registro e contando os vínculos. Vale para contas,
  categorias, corretoras e ativos, e a forma da resposta é a mesma nos quatro —
  não inventar uma quinta.
- **Não confiar em FK RESTRICT para proteger cadastro contra soft delete.**
  `softDelete`/`softRemove` é UPDATE de `deletedAt` e não dispara FK nenhuma.
  Quem protege é a contagem no service.
- Leitura que percorre uma coleção NUNCA pode morrer por causa de um item:
  `listPositions` carrega cadastro com `withDeleted` porque um único registro
  apagado derrubava a lista inteira e o dashboard junto. Consulta de UM
  registro pedido explicitamente segue estrita (404).

**Escrita pela entity carregada**

- Excluir ou atualizar registro é `softRemove(entity)`/`remove(entity)`/`save(entity)`,
  nunca `softDelete({id})`/`delete({id})`/`update({id})`: a escrita pela entity passa
  pela validação e pelos hooks de entidade do TypeORM, a query por critério não.
- A regra nasceu da auditoria, que dependia do evento de entity. A auditoria foi
  removida no Bloco 1 e a regra ficou, com a razão acima — não é resíduo.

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

### Migration só roda contra o banco de produção no MESMO ciclo em que o código sobe

`DATABASE_URL` aponta para o Neon de produção, então `npm run migration:run` local
aplica a mudança **em produção**. Isso é útil — é assim que se valida o SQL de verdade,
contra o Postgres real, antes de o deploy depender dele — e foi feito várias vezes sem
consequência, porque o commit ia junto no mesmo movimento.

**Em 20/08/2026 não foi**, e a produção quebrou. A `Phase7aAccounts` foi aplicada no
Neon (criando `transactions.accountId` NOT NULL com FK), o código ficou por commitar, e
`origin/main` seguiu num commit que não conhece a coluna. A API publicada continuou
inserindo transação sem `accountId`, o Postgres recusou, e **`POST /transactions`
passou a responder 500 no app no ar** — não a feature nova, que nem existia lá, mas o
lançamento de transação, que funcionava.

O sentido da janela importa: **schema à frente do código quebra o que já funcionava**,
porque o insert antigo passa a violar uma constraint nova. Código à frente do schema
quebraria só a feature nova, e o `start:render` fecha essa janela sozinho rodando a
migration no boot. Por isso a assimetria — a ordem segura é código primeiro, schema
depois, e nunca o contrário por mais de um instante.

**Regra:** validar migration contra o banco de produção só quando o commit e o push
saem no mesmo ciclo. Se a validação for exploratória, ou se o código ainda vai demorar,
usar outro banco. Aplicou e não vai commitar agora? Reverter (`migration:revert`) em vez
de deixar a janela aberta.

**A pendência do ts-node foi resolvida.** `migration:run` (dev) segue via `ts-node`
contra `src/`, mas produção usa `migration:run:prod` → `typeorm -d
dist/common/database/data-source.js`, que depende só de `typeorm`, `pg`, `dotenv` e
`reflect-metadata` — todos em `dependencies`. Validado: `npm run migration:show:prod`
lista as 20 migrations aplicadas a partir do build.

### Variáveis de ambiente (todas obrigatórias, salvo indicação)

| Variável | Para quê | Observação |
| --- | --- | --- |
| `DATABASE_URL` | Conexão com o Neon | Com `sslmode=require`. Sem ela o boot morre com erro explícito (`getOrThrow`) |
| `JWT_ACCESS_SECRET` | Assina o access token | |
| `JWT_REFRESH_SECRET` | Assina o refresh token | Precisa ser diferente do de access |
| `JWT_ACCESS_EXPIRES_IN` | Validade do access token (ex: `15m`) | **Falha só no primeiro login, não no boot** — `getOrThrow` dentro do método. Esquecer significa serviço "saudável" que dá 500 em `/auth/login` |
| `JWT_REFRESH_EXPIRES_IN` | Validade do refresh token (ex: `7d`) | Mesma armadilha da anterior |
| `CORS_ORIGIN` | Origens do front, separadas por vírgula (ex: `https://aloca.vercel.app`) | Opcional tecnicamente. **Ausente em produção = nenhuma origem cross-site aceita** (`origin: false`, com aviso no log), nunca `*`. Definir quando o `aloca-web` existir |
| `NODE_ENV` | `production` | Desliga o `logging` do TypeORM (senão cada query vai para o log do Render) e ativa o modo restrito do CORS |
| `PORT` | Injetada pelo Render | Não definir manualmente |
| `SWAGGER_ENABLED` | Expõe `/api/docs` | **Default fechado em produção.** Só a string exata `true` abre (`1`/`yes`/`TRUE` não abrem). **Não está definida no Render**: `/api/docs` responde 404 em produção |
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
- **`connectionTimeoutMillis: 10_000` no pool** (04/09/2026). O default do
  `node-postgres` é **0, que significa esperar PARA SEMPRE**: um Neon lento, hibernado ou
  inalcançável não devolvia erro nenhum — a requisição ficava pendurada, o cliente sem
  resposta e sem causa, e a conexão ocupando um slot do pool (que tem 10 por default)
  enquanto isso. Falhar em 10s com a causa é melhor que não falhar nunca.
  **10s, e não menos, porque o Neon HIBERNA no plano gratuito**: a primeira conexão depois
  da ociosidade acorda o compute, e um teto curto transformaria o despertar normal em
  erro. O número precisa caber o cold start do banco sem caber o banco fora do ar.
  Fica em `typeorm.config.ts` (a aplicação); o `data-source.ts` do CLI de migration
  seguiu sem teto de propósito — lá o pendurado acontece no `start:render`, onde o
  sintoma é o serviço não subir, que já é visível.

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

**Regra:** qualquer mexida no `package.json` — instalar, **desinstalar**, subir ou
baixar versão — pede regeneração e verificação do lock com a major do deploy:

```
npm run lock:regen    # npx npm@10 install --package-lock-only
npm run lock:verify   # npx npm@10 ci --dry-run --os=linux --cpu=x64
```

DESINSTALAR CONTA. Em 20/08/2026 o deploy quebrou com o mesmo `EUSAGE` desta seção
porque um `npm uninstall groq-sdk` (na remoção do AI Insights) regenerou o lock com o
npm 11 e ninguém rodou o `lock:regen` — a regra estava escrita de um jeito que dava a
impressão de cobrir só adição. Remover pacote também faz o npm reescrever a árvore
inteira, inclusive dependências opcionais aninhadas que nada tinham a ver com o pacote
removido. O gatilho é o lock mudar, e ele muda nos dois sentidos.

`lock:verify` reproduz exatamente o ambiente do Render e é o teste que faltava: falha
localmente em segundos, em vez de falhar no deploy. O lock gerado pelo npm 10 funciona
nas quatro combinações (npm 10 e 11, macOS e Linux) — o contrário não é verdade, e é por
isso que a geração é fixada na major mais antiga.

Alternativa durável, se um dia incomodar: usar Node 22 também no desenvolvimento, o que
elimina a divergência na raiz.

Verificado em 18/08/2026: o lock está commitado em `origin/main`, em sincronia nas
quatro combinações, e `npm ci` + `npm run build` + suíte completa passam em clone limpo
no macOS.

### Swagger em produção: FECHADO desde 19/08/2026

A dívida que ficava aqui está encerrada. `SWAGGER_ENABLED=true` esteve definida no
Render em caráter temporário, enquanto a documentação interativa era a única forma
de cadastrar dado. O gatilho previsto era "quando o `aloca-web` estiver completo";
ele chegou, a variável foi apagada do painel e o default fechado voltou a valer sem
deploy de código. `/api/docs` e `/api/docs-json` respondem 404 em produção —
conferido no dia e de novo em 20/08/2026.

Não é para reabrir sem decisão: expor a superfície da API é ato deliberado, e o
default fechado existe para que continue sendo.

Estado do schema em produção (Neon), a CONFERIR com `migration:show` antes de assumir:
**27** migrations no repositório (conferido com `ls` em 04/09/2026); a última confirmada
como aplicada aqui era `Phase7ePatrimonySnapshots1787310000000` (Bloco 3e). Conferir com
`npm run typeorm -- migration:show` antes de assumir.

## Migrar para a Vercel — desenho feito, decisão de NÃO migrar (04/09/2026)

**Nada foi implementado, e não há `vercel.json` nem `api/` no repositório.** Este bloco é
o desenho, com o custo levantado, para quando a pressão que o motivou voltar. Ler como
"o que aconteceria", não como "o que a API faz".

**A motivação era a COTA, não a performance:** o Render dá 750 horas de instância por
workspace por mês, e um mês tem 720 a 744. Manter o serviço acordado 24h consome
praticamente tudo, sem folga para um segundo serviço grátis.

**A decisão foi ficar no Render com PING EM JANELA** — o gatilho externo já previsto na
arquitetura (cron-job.org) batendo em `/health`, que já é o alvo certo por ser sem auth e
sem banco. As contas, para um mês de 31 dias:

| Janela | Horas/mês | Folga sobre 750 |
| --- | --- | --- |
| 24 h | 744 | 6 h |
| 07:00–00:00 (17 h) | 527 | 223 h |
| 08:00–23:00 (15 h) | 465 | 285 h |

Custo: **um cold start por abertura de janela — ~50 s, uma vez por dia, de manhã.** Dentro
da janela o comportamento é idêntico ao de hoje, e o `aloca-web` já tolera cold start com
estado de carregamento. Ressalva que vale fazer antes de comemorar: 223 h **não** compram
um segundo serviço sempre acordado (esse quer 744 h) — compram um segundo serviço em
janela. Se o que se quiser for 24/7 de duas coisas, a janela não resolve e migrar uma
delas é inevitável.

### Os três achados que valem por si, independentemente de migrar ou não

- **A janela do build serve o deployment ANTIGO.** Rodar a migration no `buildCommand` da
  Vercel parece o substituto natural do `start:render`, e é a pior opção: durante o build
  e até a promoção, o deployment anterior continua atendendo. Isso produz **schema à
  frente do código** — a direção exata que quebrou `POST /transactions` em produção em
  20/08 — e alarga a janela de ~0 para os minutos do build. No Render isso não acontece
  porque o free tier derruba a instância antiga antes de subir a nova: lá a janela é
  indisponibilidade, não incompatibilidade. **Plataforma com deploy sem downtime torna
  migration-no-build mais perigosa, não menos.**
- **O Neon está em `us-east-1` e o Render em `oregon` (us-west-2).** Toda consulta desta
  API atravessa o país hoje. A região default de função da Vercel é `iad1`, que é
  us-east-1: a co-locação sairia de graça, por default. Isso não foi corrigido aqui
  porque mudar a região do Render é recriar o serviço, mas **é a explicação mais provável
  para qualquer lentidão que pareça do banco e não seja.**
- **O ganho real da Vercel seria latência do BACKFILL, não cold start.** O cold start é o
  que se nota (1-3 s contra 30-60 s), mas o que muda de ordem de grandeza é outro:
  `patrimony-snapshot.service.ts` percorre os meses **sequencialmente**, `await` por mês,
  ~5-6 consultas em COST e ~7-8 em MARKET. Na medição de 29/08 foram 69 meses — **350-550
  round-trips em SÉRIE**. A ~70 ms de RTT Oregon→us-east-1 isso é ~30 s; a ~3 ms em
  `iad1`, ~2 s. O formato da carga (muitas idas e voltas pequenas em série) é o pior
  possível para latência e o melhor possível para co-locação.

### Migration: a garantia "API de pé prova migration aplicada" MORRE, e não tem substituto estrutural

`start:render` é `migration:run:prod && start:prod`, e a garantia é estrutural: o processo
não escuta a porta se a migration falhar. Na Vercel não há boot — `app.listen` some, cada
invocação é uma função, e **nada se recusa a servir por causa do schema**. As opções:

| Caminho | Ordem que produz | Veredito |
| --- | --- | --- |
| Migration no `buildCommand` | schema à frente do código | ❌ direção proibida (ver acima) |
| CLI local no mesmo ciclo do push | a que se escolher | ✅ é a disciplina já escrita em Deploy |
| Endpoint protegido que roda migration | código à frente do schema | ✅ direção segura, mas é código novo |
| Cron da Vercel | — | ❌ Hobby só permite **uma vez por dia**, ±59 min |

O substituto honesto é trocar checagem-no-boot por **checagem CONTÍNUA**: `GET /health`
compara as migrations do bundle com as da tabela `migrations` e devolve a divergência
nomeada, no padrão do `answers`/`doesNotAnswer`. Hoje a garantia vale no instante do boot
e depois é fé; assim passaria a valer a cada consulta. **É o único ponto em que a mudança
melhoraria alguma coisa.**

Ressalva para o caminho do endpoint: `migration:run` **não pega lock**, então duas
invocações concorrentes aplicam a mesma migration duas vezes. Exigiria
`pg_advisory_lock` — que **não funciona no pooler** e obrigaria a usar a URL direta.

### Caches: a premissa estava errada, e o risco real é o oposto

**`CacheRegistry` e `refreshOnWrite` NÃO existem nesta API.** Estão no `aloca-web`
(`core/cache/server-cache.ts`, `core/interceptors/refresh-on-write.interceptor.ts`): são
estado do NAVEGADOR, num serviço Angular `providedIn: 'root'`. Onde a API roda não os
afeta.

E os dois TTLs que pareciam de memória **já vivem no Postgres**:

- **cotação, 15 min** — `quote.service.ts` é só o limiar; o relógio é `asset_quotes.fetchedAt`;
- **CDI, 3h** — `TAIL_REFRESH_TTL_MS` compara contra `index_rate_coverage.fetchedAt`.

Os dois sobrevivem a restart e são compartilhados entre processos. O **único** estado de
memória entre requisições no projeto inteiro é `DecimalScaleResolver.cache`, um `Map` de
`Entidade.campo → escala` lido da metadata do TypeORM: derivado do schema, idêntico em
todo processo, incapaz de ficar velho. Zero `static`, zero `let` de escopo de módulo, zero
`Scope.REQUEST`, zero `setInterval`, zero `@Cron`, zero BullMQ/Redis no código (só na
prosa deste arquivo). E sob **fluid compute**, ligado por default, instâncias são
reaproveitadas entre invocações — até esse `Map` normalmente sobrevive.

**O que serverless pioraria é CONCORRÊNCIA, não amnésia** — e o alvo era o
`save(create(...))` da cobertura do CDI, corrigido em 04/09/2026 antes de qualquer
migração, porque vale nos dois mundos. Ver a subseção do bloco A.

### Conexões: pooler sim, driver serverless não

`typeorm.config.ts` não definia opção de pool nenhuma, então valem os defaults do
`node-postgres`: `max: 10`, `idleTimeoutMillis: 10000` e `connectionTimeoutMillis: 0`
(esperar para sempre) — este último corrigido em 04/09/2026, ver Deploy.

- **Pooler: SIM.** Custa acrescentar `-pooler` ao host. É compatível e isso foi
  verificado, não assumido: o `pg` não usa `PREPARE` de SQL, e **não há um único
  `.query()` cru fora de migrations**, nenhum `LISTEN/NOTIFY`, nenhum `SET` de sessão e
  nenhum advisory lock em runtime. O transaction mode não incomoda nada aqui.
- **Driver serverless (`@neondatabase/serverless`): NÃO.** Ele existe para runtime Edge,
  que não tem TCP. O runtime Node tem. Adotá-lo significaria trocar o driver do TypeORM:
  custo alto, ganho zero.
- **Migration pela URL DIRETA**, nunca pela pooled.

### O que mais quebraria

- **`bcrypt` é módulo nativo.** A v6 traz prebuilds (`prebuilds/linux-x64`) resolvidos por
  `node-gyp-build` em RUNTIME, e o tracer de arquivos da Vercel às vezes não segue
  resolução dinâmica de `.node`. Verificável antes de migrar; conserto é `includeFiles` ou
  trocar por `bcryptjs`. **Bundle não é problema**: ~110 MB de deps de produção contra o
  teto de 250 MB.
- **`main.ts` inteiro muda de forma.** Sai `app.listen()`, entra `app.init()` +
  `getHttpAdapter().getInstance()` exportado, com a promessa de bootstrap MEMOIZADA —
  senão cada cold start reconstrói o Nest e reabre o pool. Os dois `app.get()`
  (`DataSource` para o interceptor, `HttpAdapterHost` para o filtro) continuam valendo.
- **Limite de 4,5 MB por corpo de requisição E de resposta.** O teto de import é 2 MB,
  então passa — mas o limite deixa de ser nosso (413 com a mensagem que diz a saída) e
  passa a ser da plataforma (`FUNCTION_PAYLOAD_TOO_LARGE`, genérico).
- **`GET /health` devolve `process.uptime()`**, que viraria ~0 sempre. Não quebra nada,
  mas é justamente onde a checagem de migration acima iria morar.
- **Log de runtime dura 1 hora no Hobby** (1 dia no Pro). Este projeto depura MEDINDO
  contra o ambiente real; é perda concreta.
- **`swagger-ui-express` lê assets do disco.** Inerte enquanto `SWAGGER_ENABLED` estiver
  fechado, mas é onde falharia se voltasse.
- **Duas restrições administrativas do Hobby**: uso não-comercial pessoal apenas (este
  caso está dentro), e **não conecta a repositório de organização do GitHub**.

Não há `fs`, arquivo temporário nem sessão em memória: o multer bufferiza em memória com
teto de 2 MB e o fluxo preview/confirm é stateless por desenho. Esse lado está limpo.

### Por que NÃO migrar agora

1. **O problema que motivou tem conserto mais barato.** A cota é o sintoma; a causa é
   manter acordado 24h um serviço que ninguém usa de madrugada.
2. **A garantia da migration se perde de verdade**, e o substituto é código novo num
   projeto cuja disciplina de deploy foi construída sobre garantias estruturais, não sobre
   checagens que alguém precisa lembrar de ler.
3. **A dívida documental é grande.** Parte da seção Deploy sobrevive (a regra do lock com
   npm 10 vale igual — a Vercel com Node 22 também usa npm 10), mas a parte que sustenta o
   "por quê" da ordem código-antes-de-schema muda de mundo.

O que **NÃO** é razão contra, ao contrário do que se esperaria: cold start, caches e
backfill. Nos três a Vercel é melhor. **Custo em dinheiro seria $0** — alguns milhares de
invocações contra 1 M incluídas, e a carga é dominada por I/O, que não conta como Active
CPU.

**O gatilho para reabrir esta decisão:** um segundo serviço precisar das horas de verdade.

## Não fazer

- Não usar `number`/`float` para dinheiro.
- **Não editar uma série recorrente mexendo só nas linhas que existem.** A regra é a outra
  metade, e sem ela o valor antigo volta sozinho no mês seguinte ao horizonte — defeito
  que aparece meses depois, com a causa fora de vista. As duas na mesma transação.
- **Não pôr filtro de `deletedAt` na unique da ocorrência de recorrência.** Ela é a lápide
  que faz a exclusão de um mês grudar; com o filtro, o top-up recria o mês apagado.
- **Não materializar recorrência "para sempre".** O horizonte é finito e provisório, com o
  critério escrito ("até onde alguma tela existente consegue pedir"); e o teste deriva a
  fronteira da constante, nunca escrevendo o número.
- **Não fazer a regra gerar em conta ou categoria arquivada**, nem estourar por causa
  disso numa leitura: ela se suspende e diz o motivo.
- **Não somar receita no `spent` do orçamento**, nem aceitar orçamento em categoria de
  receita: o gasto seria sempre zero e o número discordaria do `byCategory` na mesma tela.
  A divergência entre os dois foi fechada em 10/09/2026 e tem teste contra Postgres real.
- Não introduzir LLM em caminho de número. O `ai-insights` saiu; se um dia voltar, o
  modelo recebe dados já calculados pelo backend e escreve apenas texto.
- **Não semear (nem sugerir) categoria de "Rendimentos", "Investimentos", "Dividendos"
  ou "JCP" no fluxo de caixa.** Dividendo, JCP e rendimento de renda fixa são eventos do
  LEDGER (`operations`, `fixed-income`), não fluxo de caixa. Uma categoria dessas
  convida o usuário a relançar À MÃO como receita algo que o patrimônio já contabiliza: o
  mesmo dinheiro apareceria duas vezes, o patrimônio sairia inflado e nada no sistema
  acusaria o erro. A ressalva está em `transactions/default-categories.ts`, com teste
  que falha se alguém acrescentar uma.

  **O Bloco 4b NÃO afrouxou isto, e é a diferença que precisa ficar clara**: o provento
  passou a gerar uma linha `INCOME` — mas ela nasce **sem categoria**, do
  `OperationsService`, vinculada à operação e imutável a partir de Lançamentos. O CHECK
  exige `categoryId` e `categoryNameSnapshot` nulos nessa forma, então nem por acidente
  ela cai numa categoria. O que continua proibido é o caminho MANUAL: uma categoria de
  proventos existir para alguém digitar o dividendo de novo, do outro lado.
- **Não criar tabela de faturas de cartão.** A fatura é derivada do agrupamento por
  (conta, competência), e a competência é congelada no nascimento da linha — o que
  eliminava o único input irreproduzível. Materializar só volta a fazer sentido se um dia
  a fatura do EMISSOR for importada, e aí é registro de conciliação, não cache.
- **Não materializar saldo de conta em coluna**, nem "por performance": saldo guardado
  só está certo enquanto ninguém editar o passado, e a correção passa a depender de
  alguém lembrar de rodar um recálculo.
- **Não aplicar migration no banco de produção sem subir o código no mesmo ciclo.**
  `DATABASE_URL` é o Neon de produção: schema à frente do código quebra o que já
  funcionava, e não só a feature nova — ver a seção em Deploy.
- **Não corrigir divergência de saldo mexendo em `initialBalance`/`initialDate`.** O
  caminho é um lançamento de ajuste explícito — ver "Contas de caixa e saldo".
- **Não fazer taxa ausente cair em zero, no último valor conhecido ou na média.** É a
  regra que o `SeriesCoverage` existe para tornar possível: declarar a lacuna custa um
  campo no payload, e inventar a taxa produz rendimento errado com aparência de correto.
- **Não converter aplicação `RESOLVED` para `INDEXED`**, nem em migration nem à mão: a
  taxa efetiva não devolve o percentual contratado, e o resultado seria chute com cara de
  contrato.
- **Não usar `contractedRate` para guardar percentual de indexador.** É coluna com
  significado já gravado; o campo é `indexPercentage`.
- **Não representar provento como `TRANSFER`, nem "por caber no CHECK sem migration".**
  Cabe, e foi medido que cabe — foi recusado. `TRANSFER` significa neste projeto o mesmo
  dinheiro mudando de lugar DENTRO do patrimônio, e por isso fica fora de todo total de
  receita; o caixa está fora do patrimônio, então o provento é entrada de verdade. Como
  transferência, o saldo sairia certo e o provento nunca apareceria em `income` do
  resumo do mês. A razão inteira está em "Provento como entrada de caixa".
- **Não apagar a ressalva do provento no `doesNotAnswer` do ganho.** O vazamento deixou de
  ser estrutural e virou CONDICIONAL AO LANÇAMENTO: quem não lança o provento continua com
  o ganho subestimado, do mesmo jeito e pelo mesmo valor. Apagar a frase trocaria um
  vazamento declarado por um não declarado, que é pior do que estava. Ela MUDA de texto
  conforme o mês tenha ou não provento lançado — o front renderiza como veio e nunca
  compara com constante.
- **Não interpolar `toFixed()` dentro de frase de usuário.** É o formato do CONTRATO e
  está certo no payload; dentro de frase vira "R$ 300.00" num app em português. Usar
  `dinheiroBr` (dinheiro) ou `decimalBr` (o que não é dinheiro — razão, multiplicador) de
  `common/text/pt-br.ts`. Mesma regra da data ISO, no mesmo arquivo e pela mesma razão, e
  **a varredura de `user-facing-text.spec.ts` passou a pegar** desde 08/09/2026.
- **Não pôr `userId` em `index_rates`.** O CDI não é de ninguém, e a exceção à convenção
  multi-tenant está escrita no docblock da entity.
- **Não introduzir cotação de CRIPTO sem PTAX antes.** A cotação vem em dólar e não há
  câmbio em lugar nenhum deste código; somar dólar a real no patrimônio seria o pior
  número que este app poderia produzir, e nada o denunciaria. (A cotação de AÇÃO
  brasileira existe desde o bloco B, e recusa o que não vier em BRL justamente por isso.)
- **Não deixar preço ausente virar zero, e não sumir com a linha.** A posição é fato do
  ledger: existe porque houve compra, e continua existindo com o provedor fora do ar. A
  linha sai com `marketValue: null` e a razão declarada.
- **Não apresentar total de patrimônio sem a composição junto.** Ele é sempre uma mistura
  (ações a preço, ações sem cotação a custo, renda fixa a modelo); o que não pode é a
  mistura ser silenciosa.
- **Não gravar snapshot MARKET de mês antigo A PARTIR DO PREÇO DE HOJE.** Reconstruir do
  fechamento daquele mês é o caminho certo e existe desde 29/08/2026; o que continua
  proibido é usar o preço corrente para trás — para trás ele mente, e por cima de um ponto
  reconstruído ele apaga o número melhor. O
  preço
  disponível é o de hoje: para trás ele mente, e por cima ele apaga o histórico.
- Não misturar apuração fiscal entre classes de ativo diferentes.
- Não commitar `.env`, chaves de API ou connection strings.
- **Não tornar `baseCurrency` editável.** Ela não é campo de formatação: é a moeda em
  que o ledger inteiro já está denominado, e não existe câmbio, cotação histórica nem
  conversão em lugar nenhum do código. Trocá-la não converteria nada — faria os mesmos
  números passarem a significar outra coisa, retroativamente e em silêncio, inclusive
  na apuração de IR, que é regra brasileira em reais. Multimoeda de verdade é trabalho
  de câmbio, não um campo no `PATCH /users/me` (a ressalva está em
  `users/dto/update-profile.dto.ts`).
- Não fazer o default de um parâmetro cair no caminho CARO. `SWAGGER_ENABLED` é o
  exemplo que sobrou: a omissão escolhe o lado fechado, e só a string exata `true`
  liga. (O `includeInsight` seguia a mesma regra e saiu com o `ai-insights`.) **A regra
  vale quando os dois caminhos estão em LIGAS diferentes de custo** — um LLM, um serviço
  externo, um replay que cresce com o histórico. O `byCategory` do resumo de transações
  é a exceção declarada: uma segunda agregação sobre linhas indexadas não é outra liga, e
  torná-lo opcional faria a conferência de fechamento deixar de valer para toda resposta.
  A razão inteira está em "Decomposição do gasto por categoria" — não "corrigir" aquilo
  achando que foi descuido.
- **Não trocar o denominador da rentabilidade por um mais simples.** `G/V_ini` e
  `G/(V_ini+F)` são CEGAS AO DIA — dão o mesmo número para um aporte no dia 1 e no dia 25,
  que são meses diferentes —, e a média das pontas erra até o mês sem fluxo nenhum. Está
  medido em "Rentabilidade do mês", e o teste do dia é o que impede a volta.
- **Não deixar `F` e o denominador saírem de agregações diferentes.** Os dois vêm dos
  fluxos DATADOS; duas somas independentes sobre as mesmas linhas fazem a porcentagem não
  bater com o valor ao lado dela.
- **Não decompor gasto por categoria sem devolver a conferência de que as partes somam o
  total.** Barra empilhada que não fecha é número mentindo com aparência de rigor, e um
  top-N silencioso é o jeito mais fácil de quebrar isso. Se a soma puder divergir por
  qualquer caminho, a divergência vai no payload.
- **Não citar rota, verbo HTTP ou nome de endpoint em texto que chega ao usuário.** As
  mensagens desta API são renderizadas na tela como vieram; "Rode POST /..." é instrução
  impossível para quem não tem terminal. Diga a AÇÃO ("reconstrua a série de
  patrimônio"), não o endpoint. Em `@Api*` do Swagger é o contrário: ali citar a rota é
  a informação certa. A varredura que garante isso está em
  `common/testing/user-facing-text.spec.ts`.
- **Não deixar leitura de coleção depender de `findOne` estrito por item.** Foi
  assim que uma corretora apagada derrubou a tela de posições inteira e o
  `GET /dashboard/summary` — ver "Exclusão de cadastro com vínculo".
- Não trocar `save(entity)`/`softRemove(entity)`/`remove(entity)` por `update`/`delete`
  por critério: a escrita pela entity carregada passa pela validação e pelos hooks de
  entidade do TypeORM. A escolha nasceu com a auditoria, mas não morreu com ela.
- Não formatar valor monetário no service novo (`toFixed` na borda) nem devolver
  `Decimal` cru esperando que o front formate: a escala sai do
  `DecimalSerializerInterceptor`. Objeto calculado que devolva `Decimal` precisa ser
  CLASSE com `@ResponseScale` — espalhar em objeto literal perde a declaração.
