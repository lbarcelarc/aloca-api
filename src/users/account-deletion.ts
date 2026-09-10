import { Account } from '../accounts/entities/account.entity';
import { Asset } from '../assets/entities/asset.entity';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { Budget } from '../budgets/entities/budget.entity';
import { Custodian } from '../custodians/entities/custodian.entity';
import { FixedIncomeApplication } from '../fixed-income/entities/fixed-income-application.entity';
import { ImportBatch } from '../imports/entities/import-batch.entity';
import { Operation } from '../operations/entities/operation.entity';
import { PatrimonySnapshot } from '../patrimony/entities/patrimony-snapshot.entity';
import { TaxMonthlyAssessment } from '../tax/entities/tax-monthly-assessment.entity';
import { Category } from '../transactions/entities/category.entity';
import { Transaction } from '../transactions/entities/transaction.entity';
import { RecurrenceRule } from '../recurrences/entities/recurrence-rule.entity';

/**
 * A ORDEM em que as tabelas do usuário são apagadas — filhos antes de pais.
 *
 * NÃO é `DELETE FROM users` confiando no cascade, e a razão é estrutural:
 * das 24 FKs do schema, QUATRO são RESTRICT entre tabelas IRMÃS —
 * `operations.assetId`, `operations.custodianId`,
 * `budgets.categoryId` e `fixed_income_applications.custodianId`. As FKs
 * para `users` são todas CASCADE, então o Postgres apagaria `assets` e
 * `operations` no mesmo comando; mas a ordem entre os ramos de um cascade
 * NÃO é especificada, e RESTRICT é checado IMEDIATAMENTE, não no fim do
 * statement. Se `assets` cair antes de `operations`, o delete inteiro morre.
 *
 * Não é "pode falhar às vezes": é uma aposta na ordem interna do
 * planejador, que pode mudar de versão para versão do Postgres sem aviso e
 * sem nada no nosso código mudando. A ordem explícita tira a aposta.
 *
 * `SET CONSTRAINTS ALL DEFERRED` não resolveria: RESTRICT não é adiável
 * (só NO ACTION declarada DEFERRABLE seria), e nenhuma destas é.
 *
 * Cada linha abaixo carrega a razão de estar onde está. Mexer nesta lista
 * sem entender a coluna "porque" é o jeito de reintroduzir o defeito.
 */
export const DELETION_ORDER = [
  // Aponta para accounts, operations e categories. Sai antes das três, e
  // antes de tudo: é a tabela mais referenciante do schema.
  { table: 'transactions', entity: Transaction },
  // RESTRICT -> categories E RESTRICT -> accounts. Sai logo depois de
  // transactions (que aponta para cá com SET NULL) e obrigatoriamente
  // ANTES de categories e accounts: RESTRICT é checado IMEDIATAMENTE, e
  // uma regra viva derrubaria o delete das duas.
  { table: 'recurrence_rules', entity: RecurrenceRule },
  // RESTRICT -> categories.
  { table: 'budgets', entity: Budget },
  // RESTRICT -> custodians.
  { table: 'fixed_income_applications', entity: FixedIncomeApplication },
  // RESTRICT -> assets e RESTRICT -> custodians. Depois de transactions,
  // que aponta para operations.
  { table: 'operations', entity: Operation },
  // Folhas: referenciam só users.
  { table: 'tax_monthly_assessments', entity: TaxMonthlyAssessment },
  { table: 'patrimony_snapshots', entity: PatrimonySnapshot },
  { table: 'refresh_tokens', entity: RefreshToken },
  // Agora os pais, já sem referência viva apontando para eles.
  { table: 'accounts', entity: Account },
  { table: 'categories', entity: Category },
  { table: 'assets', entity: Asset },
  { table: 'custodians', entity: Custodian },
  // Por último entre os filhos: assets, custodians e operations apontam
  // para cá com SET NULL, e as três já saíram.
  { table: 'import_batches', entity: ImportBatch },
] as const;

export type DeletableTable = (typeof DELETION_ORDER)[number]['table'];

/** Quantas linhas saíram de cada tabela, na ordem em que saíram. */
export type DeletionTally = Record<DeletableTable, number>;

/**
 * O RECIBO — e ele é o ÚNICO registro que sobra.
 *
 * A exclusão é imediata e sem desfazer: não há soft delete com purga
 * depois, porque a purga dependeria de um CRON externo que não existe e
 * viraria "nunca apagado" com aparência de apagado. Sem cópia e sem
 * lixeira, o que a resposta não disser ninguém mais consegue perguntar
 * depois — o usuário e as linhas todas já não existem.
 */
export interface AccountDeletionReceipt {
  deletedAt: string;
  /** Quem foi apagado, ecoado da linha que existia até este instante. */
  user: { id: number; email: string; name: string };
  deleted: DeletionTally;
  totalRows: number;
  answers: string;
  doesNotAnswer: string;
}

export const DELETION_ANSWERS =
  'O que foi apagado desta conta, tabela por tabela, e quando. É o único ' +
  'registro que sobra: a exclusão é imediata e não tem desfazer.';

/**
 * A ressalva VIAJA COM O DADO, na regra do snapshot: o token de acesso já
 * emitido continua valendo até expirar, porque a validação do JWT não
 * consulta o banco. Não é falha de segurança aqui — os ids são sequenciais
 * e nunca reaproveitados, então o token órfão não passa a valer para
 * usuário nenhum; ele só encontra 404 em toda rota. Mas quem apagou a conta
 * merece saber por que o app pode continuar "logado" por alguns minutos em
 * vez de achar que a exclusão não funcionou.
 */
export const DELETION_DOES_NOT_ANSWER =
  'Não diz que o acesso caiu na mesma hora. Os refresh tokens foram ' +
  'apagados, então não há como renovar a sessão, mas o token de acesso já ' +
  'emitido continua válido até expirar — a validação dele não consulta o ' +
  'banco. Nesse intervalo o aplicativo pode parecer conectado, e todas as ' +
  'telas respondem como se a conta não existisse, que é o que de fato ' +
  'acontece.';
