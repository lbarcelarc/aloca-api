import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
} from 'class-validator';
import { AssetClass } from '../../assets/entities/asset.entity';
import { GoalSourceType } from '../entities/goal.entity';

const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;

/**
 * A coerência entre sourceType e o campo correspondente (sourceAssetClass /
 * sourceCustodianId / manualAmount) é validada no service — é uma regra
 * condicional entre campos, que não sai limpa só com decorators.
 */
export class CreateGoalDto {
  @ApiProperty({ example: 'Reserva de emergência' })
  @IsString()
  @Length(1, 120)
  name: string;

  @ApiProperty({
    example: '60000.00',
    description: 'Valor-alvo da meta. Deve ser maior que zero.',
  })
  @Matches(MONEY_REGEX, {
    message: 'targetAmount deve ser um valor monetário válido, ex: "60000.00"',
  })
  targetAmount: string;

  @ApiPropertyOptional({
    example: '2027-12-31',
    description:
      'Data-alvo (YYYY-MM-DD). Omitida, a meta não tem prazo e não calcula aporte mensal necessário.',
  })
  @IsOptional()
  @IsISO8601()
  targetDate?: string;

  @ApiProperty({
    enum: GoalSourceType,
    example: GoalSourceType.CLASSE_ATIVO,
    description:
      'De onde o valor acumulado é lido. PATRIMONIO_TOTAL, CLASSE_ATIVO, CUSTODIANTE e CARTEIRA leem o patrimônio real; MANUAL usa manualAmount.',
  })
  @IsEnum(GoalSourceType)
  sourceType: GoalSourceType;

  @ApiPropertyOptional({
    enum: AssetClass,
    example: AssetClass.RENDA_FIXA,
    description: 'Obrigatório e exclusivo de sourceType = CLASSE_ATIVO.',
  })
  @IsOptional()
  @IsEnum(AssetClass)
  sourceAssetClass?: AssetClass;

  @ApiPropertyOptional({
    example: '63ad6111-e315-4edb-8b2a-93873fa44835',
    description: 'Obrigatório e exclusivo de sourceType = CUSTODIANTE.',
  })
  @IsOptional()
  @IsUUID()
  sourceCustodianId?: string;

  @ApiPropertyOptional({
    example: '9c1f2b3a-4d5e-6789-abcd-ef0123456789',
    description:
      'Obrigatório e exclusivo de sourceType = CARTEIRA. É a fonte que garante saldo exclusivo: duas metas em carteiras distintas nunca contam o mesmo dinheiro.',
  })
  @IsOptional()
  @IsUUID()
  sourceWalletId?: string;

  @ApiPropertyOptional({
    example: '12000.00',
    description: 'Obrigatório e exclusivo de sourceType = MANUAL.',
  })
  @IsOptional()
  @Matches(MONEY_REGEX, {
    message: 'manualAmount deve ser um valor monetário válido, ex: "12000.00"',
  })
  manualAmount?: string;
}
