import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsISO8601,
  IsOptional,
  IsString,
  Length,
  Matches,
  ValidateIf,
} from 'class-validator';

const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;

/**
 * Trocar a fonte da meta muda o significado do progresso já registrado
 * (inclusive de uma meta atingida), então sourceType e seus campos são
 * imutáveis — mudar de fonte é criar outra meta. manualAmount é a exceção:
 * é o "aporte" de uma meta MANUAL e precisa ser atualizável.
 */
export class UpdateGoalDto {
  @ApiPropertyOptional({ example: 'Reserva de emergência (12 meses)' })
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @ApiPropertyOptional({ example: '80000.00' })
  @IsOptional()
  @Matches(MONEY_REGEX, {
    message: 'targetAmount deve ser um valor monetário válido, ex: "80000.00"',
  })
  targetAmount?: string;

  @ApiPropertyOptional({
    example: '2028-06-30',
    nullable: true,
    description: 'Enviar null remove o prazo da meta.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsISO8601()
  targetDate?: string | null;

  @ApiPropertyOptional({
    example: '15000.00',
    description: 'Só aceito quando a meta é de sourceType = MANUAL.',
  })
  @IsOptional()
  @Matches(MONEY_REGEX, {
    message: 'manualAmount deve ser um valor monetário válido, ex: "15000.00"',
  })
  manualAmount?: string;
}
