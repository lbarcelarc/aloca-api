import {
  ArgumentsHost,
  Catch,
  ConflictException,
  Logger,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { QueryFailedError } from 'typeorm';

/** Código SQLSTATE de unique_violation no Postgres. */
const UNIQUE_VIOLATION = '23505';

/**
 * Mensagem por constraint. Existe para o 409 dizer o que colidiu, sem
 * ecoar o `detail` do Postgres — que traz os VALORES da linha
 * ("Key (userId, name)=(…, Nubank) already exists") e não tem por que
 * aparecer numa resposta HTTP.
 *
 * Constraint sem entrada aqui cai na mensagem genérica: o filtro nunca
 * depende deste mapa estar completo para transformar 500 em 409.
 */
const MESSAGES: Record<string, string> = {
  uq_allocation_target_user_asset:
    'Já existe uma meta de alocação para esse ativo',
  uq_allocation_target_user_class:
    'Já existe uma meta de alocação para essa classe de ativo',
  uq_custodians_user_name: 'Já existe uma corretora/custodiante com esse nome',
  uq_categories_user_name_type: 'Já existe uma categoria com esse nome e tipo',
  uq_assets_user_ticker_class: 'Já existe um ativo com esse ticker e classe',
  uq_wallets_user_name: 'Já existe uma carteira com esse nome',
  uq_wallets_user_default: 'O usuário já tem uma carteira Principal',
  uq_users_email: 'E-mail já cadastrado',
  uq_budget_user_cat_month: 'Já existe orçamento para essa categoria nesse mês',
  uq_pos_wallet_assignment_pair:
    'Essa posição (ativo + custodiante) já está atribuída a uma carteira',
};

/**
 * Traduz violação de unique do Postgres em 409, em vez de deixar vazar o
 * 500 genérico ("Internal server error"), que não diz nada a quem chamou.
 *
 * É REDE DE SEGURANÇA, não a checagem principal: os services que sabem o
 * que estão inserindo continuam checando antes e devolvendo mensagem
 * específica. O filtro existe por dois motivos que a checagem no service
 * não cobre:
 *
 * 1. A checagem tem janela TOCTOU — duas requisições simultâneas passam as
 *    duas pelo `findOne` e uma delas estoura no insert.
 * 2. Unique nova, criada depois disto, passa a responder 409 sem ninguém
 *    lembrar de tratá-la. Garantia estrutural em vez de disciplina de
 *    código — mesma escolha do subscriber de auditoria (6c) e do índice
 *    único de carteiras (6b).
 *
 * Só intercepta 23505. Qualquer outro QueryFailedError segue o caminho
 * normal (500), porque erro de banco desconhecido não deve virar 4xx —
 * isso esconderia defeito nosso atrás de "culpa do cliente".
 */
@Catch(QueryFailedError)
export class UniqueViolationFilter extends BaseExceptionFilter {
  private readonly logger = new Logger(UniqueViolationFilter.name);

  catch(exception: QueryFailedError, host: ArgumentsHost): void {
    const driverError = exception.driverError as
      { code?: string; constraint?: string } | undefined;

    if (driverError?.code !== UNIQUE_VIOLATION) {
      super.catch(exception, host);
      return;
    }

    const constraint = driverError.constraint ?? '';
    const message =
      MESSAGES[constraint] ?? 'Já existe um registro com esses dados';

    // Em log, sim: saber QUAL constraint estourou é o que permite decidir
    // se falta uma checagem no service ou se foi corrida entre requisições.
    this.logger.warn(
      `Unique violation traduzida em 409 (constraint: ${constraint || 'desconhecida'})`,
    );

    super.catch(new ConflictException(message), host);
  }
}
