import { ArgumentsHost, Catch, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { QueryFailedError } from 'typeorm';
import { conflict } from '../http/conflict';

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
const MESSAGES: Record<string, { message: string; field: string | null }> = {
  uq_custodians_user_name: {
    message: 'Já existe uma corretora/custodiante com esse nome',
    field: 'name',
  },
  uq_categories_user_name_type: {
    message: 'Já existe uma categoria com esse nome e tipo',
    field: 'name',
  },
  uq_assets_user_ticker_class: {
    message: 'Já existe um ativo com esse ticker e classe',
    field: 'ticker',
  },
  uq_users_email: { message: 'E-mail já cadastrado', field: 'email' },
  uq_budget_user_cat_month: {
    message: 'Já existe orçamento para essa categoria nesse mês',
    // A colisão é do PAR (categoria, mês), e o mês não é escolha livre:
    // ele vem da tela que já está aberta. Sobra a categoria.
    field: 'categoryId',
  },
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
 *    código.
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
    /**
     * CONSTRAINT DESCONHECIDA CAI EM `field: null`, e isso é a resposta
     * honesta — não `semCampo(...)`, porque aqui não há motivo nomeado: o
     * filtro simplesmente NÃO SABE qual campo colidiu. Chutar um levaria o
     * erro para um input correto, que é o defeito que a convenção existe
     * para fechar.
     *
     * A união `MotivoSemCampo` não cobre este caso de propósito: ela
     * enumera decisões de PRODUTO, e isto é ausência de informação.
     */
    const conhecida = MESSAGES[constraint];
    const message =
      conhecida?.message ?? 'Já existe um registro com esses dados';
    const field = conhecida?.field ?? null;

    // Em log, sim: saber QUAL constraint estourou é o que permite decidir
    // se falta uma checagem no service ou se foi corrida entre requisições.
    this.logger.warn(
      `Unique violation traduzida em 409 (constraint: ${constraint || 'desconhecida'})`,
    );

    super.catch(conflict(message, field), host);
  }
}
