import { ApiProperty } from '@nestjs/swagger';
import { IsDateString, IsUUID, Matches } from 'class-validator';

const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;

export class UpsertBudgetDto {
  @ApiProperty({ example: '80275259-c77b-42b3-af2b-130faac80aeb' })
  @IsUUID()
  categoryId: string;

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
