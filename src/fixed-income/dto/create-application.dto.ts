import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsOptional,
  IsUUID,
  Matches,
} from 'class-validator';
import {
  FixedIncomeIndexType,
  FixedIncomePaperType,
} from '../entities/fixed-income-application.entity';

const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;
const RATE_REGEX = /^\d{1,3}(\.\d{1,4})?$/;

export class CreateApplicationDto {
  @ApiProperty({ example: '30c30e2f-11f2-4a2e-adb4-58846e1cca29' })
  @IsUUID()
  custodianId: string;

  @ApiPropertyOptional({
    example: '9c1f2b3a-4d5e-6789-abcd-ef0123456789',
    description:
      'Carteira (pote) da aplicação. Omitido, usa a carteira Principal do usuário.',
  })
  @IsOptional()
  @IsUUID()
  walletId?: string;

  @ApiProperty({
    enum: FixedIncomePaperType,
    example: FixedIncomePaperType.CDB,
  })
  @IsEnum(FixedIncomePaperType)
  paperType: FixedIncomePaperType;

  @ApiProperty({
    enum: FixedIncomeIndexType,
    example: FixedIncomeIndexType.PREFIXADO,
  })
  @IsEnum(FixedIncomeIndexType)
  indexType: FixedIncomeIndexType;

  @ApiProperty({
    example: '13.65',
    description:
      'Taxa efetiva anualizada já resolvida (% a.a.). Para CDI/IPCA, informe o percentual efetivo já calculado (ex: 110% do CDI ≈ 13.2), não o percentual do indexador.',
  })
  @Matches(RATE_REGEX, {
    message: 'contractedRate deve ser um percentual válido, ex: "13.65"',
  })
  contractedRate: string;

  @ApiProperty({ example: '10000.00' })
  @Matches(MONEY_REGEX, {
    message: 'principal deve ser um valor monetário válido, ex: "10000.00"',
  })
  principal: string;

  @ApiProperty({ example: '2025-01-01' })
  @IsDateString()
  applicationDate: string;
}
