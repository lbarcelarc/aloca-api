import { IsDateString, IsUUID, Matches } from 'class-validator';

const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;

export class UpsertBudgetDto {
  @IsUUID()
  categoryId: string;

  /** Mês de referência do orçamento — normalizado para o dia 1. */
  @IsDateString()
  referenceMonth: string;

  @Matches(MONEY_REGEX, {
    message: 'limitAmount deve ser um valor monetário válido, ex: "500.00"',
  })
  limitAmount: string;
}
