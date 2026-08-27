import { ApiProperty } from '@nestjs/swagger';
import { IsDateString, Matches, IsInt } from 'class-validator';
import { Type } from 'class-transformer';

const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;

export class UpsertBudgetDto {
  @ApiProperty({ example: 42 })
  @IsInt()
  @Type(() => Number)
  categoryId: number;

  @ApiProperty({
    example: '2026-08-01',
    description: 'Mês de referência do orçamento — normalizado para o dia 1.',
  })
  @IsDateString()
  referenceMonth: string;

  @ApiProperty({ example: '500.00' })
  @Matches(MONEY_REGEX, {
    message: 'limitAmount deve ser um valor monetário válido, ex: "500.00"',
  })
  limitAmount: string;
}
