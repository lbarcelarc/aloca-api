import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AssetClass } from '../../assets/entities/asset.entity';
import { GoalSourceType, GoalStatus } from '../entities/goal.entity';

export class GoalSourceDto {
  @ApiProperty({ enum: GoalSourceType })
  type: GoalSourceType;

  @ApiPropertyOptional({ enum: AssetClass, nullable: true })
  assetClass?: AssetClass | null;

  @ApiPropertyOptional({ nullable: true })
  custodianId?: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'XP' })
  custodianName?: string | null;

  @ApiPropertyOptional({ nullable: true })
  walletId?: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'Reserva de emergência' })
  walletName?: string | null;
}

export class GoalProgressDto {
  @ApiProperty({
    example: '24500.00',
    description:
      'Valor acumulado. Em meta ATINGIDA, é o snapshot congelado do momento em que foi atingida.',
  })
  currentAmount: string;

  @ApiProperty({ example: '35500.00', description: 'Nunca negativo.' })
  remainingAmount: string;

  @ApiProperty({ example: '40.83', description: 'Limitado a 100.00.' })
  percentage: string;

  @ApiProperty({
    example: 16,
    nullable: true,
    description:
      'Meses cheios até a data-alvo. null em meta sem prazo ou já atingida; 0 se o prazo venceu.',
  })
  monthsRemaining: number | null;

  @ApiProperty({
    example: '2218.75',
    nullable: true,
    description:
      'Faltante dividido pelos meses restantes, sem considerar rendimento. null em meta sem prazo ou já atingida.',
  })
  requiredMonthlyContribution: string | null;

  @ApiProperty({
    example: false,
    description: 'Data-alvo já passou e a meta não foi atingida.',
  })
  overdue: boolean;
}

export class GoalResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty({ example: 'Reserva de emergência' })
  name: string;

  @ApiProperty({ example: '60000.00' })
  targetAmount: string;

  @ApiProperty({ example: '2027-12-31', nullable: true })
  targetDate: string | null;

  @ApiProperty({ type: GoalSourceDto })
  source: GoalSourceDto;

  @ApiProperty({ enum: GoalStatus })
  status: GoalStatus;

  @ApiProperty({
    nullable: true,
    description: 'Momento em que a meta foi atingida.',
  })
  achievedAt: Date | null;

  @ApiProperty({ type: GoalProgressDto })
  progress: GoalProgressDto;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}
