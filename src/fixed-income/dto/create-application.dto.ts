import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsOptional,
  Matches,
  IsInt,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  FixedIncomeIndexType,
  FixedIncomePaperType,
  FixedIncomeRateMode,
} from '../entities/fixed-income-application.entity';

const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;
const RATE_REGEX = /^\d{1,3}(\.\d{1,4})?$/;

/**
 * `rateMode`, `contractedRate` e `indexPercentage` são TODOS opcionais no
 * DTO, e a validação de forma vive no service (`assertRateShape`) e no
 * CHECK do banco. É escolha, não descuido.
 *
 * O class-validator valida campo a campo; a regra aqui é de PAR ("qual
 * taxa é obrigatória depende do modo"), e espremê-la em decorator
 * condicional produziria mensagens genéricas do tipo "contractedRate
 * should not be empty" — que diz que não passou e não diz o que fazer.
 *
 * O efeito que decidiu o desenho: `rateMode` ausente cai em `RESOLVED`,
 * então **nenhum campo novo virou obrigatório em rota existente** e o
 * `aloca-web` no ar continua cadastrando exatamente como antes. Mesma
 * regra do `cashAccountId` no Bloco 3c.
 */
export class CreateApplicationDto {
  @ApiProperty({ example: 42 })
  @IsInt()
  @Type(() => Number)
  custodianId: number;

  @ApiProperty({
    enum: FixedIncomePaperType,
    example: FixedIncomePaperType.CDB,
  })
  @IsEnum(FixedIncomePaperType)
  paperType: FixedIncomePaperType;

  @ApiProperty({
    enum: FixedIncomeIndexType,
    example: FixedIncomeIndexType.CDI,
  })
  @IsEnum(FixedIncomeIndexType)
  indexType: FixedIncomeIndexType;

  @ApiPropertyOptional({
    enum: FixedIncomeRateMode,
    default: FixedIncomeRateMode.RESOLVED,
    description:
      'RESOLVED (default): a taxa efetiva anualizada vem pronta em contractedRate. ' +
      'INDEXED: o contrato é um percentual do indexador (indexPercentage) e o ' +
      'rendimento sai da série real do CDI, dia útil a dia útil. Omitir mantém ' +
      'o comportamento anterior a esta feature.',
  })
  @IsOptional()
  @IsEnum(FixedIncomeRateMode)
  rateMode?: FixedIncomeRateMode;

  @ApiPropertyOptional({
    example: '13.65',
    description:
      'Taxa efetiva anualizada já resolvida (% a.a.). Obrigatória em rateMode ' +
      'RESOLVED, recusada em INDEXED.',
  })
  @IsOptional()
  @Matches(RATE_REGEX, {
    message: 'contractedRate deve ser um percentual válido, ex: "13.65"',
  })
  contractedRate?: string;

  @ApiPropertyOptional({
    example: '115',
    description:
      'Percentual do indexador contratado (115 = 115% do CDI). Obrigatório em ' +
      'rateMode INDEXED, recusado em RESOLVED. Só CDI por ora.',
  })
  @IsOptional()
  @Matches(RATE_REGEX, {
    message: 'indexPercentage deve ser um percentual válido, ex: "115"',
  })
  indexPercentage?: string;

  @ApiProperty({ example: '10000.00' })
  @Matches(MONEY_REGEX, {
    message: 'principal deve ser um valor monetário válido, ex: "10000.00"',
  })
  principal: string;

  @ApiProperty({ example: '2025-01-01' })
  @IsDateString()
  applicationDate: string;
}
