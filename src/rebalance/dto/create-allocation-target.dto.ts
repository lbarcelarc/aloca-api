import { ApiPropertyOptional, ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsUUID, Matches } from 'class-validator';
import { AssetClass } from '../../assets/entities/asset.entity';

const PERCENT_REGEX = /^\d{1,3}(\.\d{1,2})?$/;

/**
 * Exatamente um de assetId/assetClass deve ser informado — validado no
 * service (não dá pra expressar "XOR entre dois campos opcionais" de forma
 * limpa só com decorators de classe aqui).
 */
export class CreateAllocationTargetDto {
  @ApiPropertyOptional({
    example: '63ad6111-e315-4edb-8b2a-93873fa44835',
    description:
      'Meta por ativo específico. Não pode ser usado junto com assetClass.',
  })
  @IsOptional()
  @IsUUID()
  assetId?: string;

  @ApiPropertyOptional({
    enum: AssetClass,
    example: AssetClass.ACAO,
    description:
      'Meta por classe de ativo. Não pode ser usado junto com assetId.',
  })
  @IsOptional()
  @IsEnum(AssetClass)
  assetClass?: AssetClass;

  @ApiProperty({
    example: '20.00',
    description:
      'Percentual-alvo (0 < x <= 100). A soma das metas ativas do usuário não pode passar de 100.',
  })
  @Matches(PERCENT_REGEX, {
    message: 'targetPercentage deve ser um percentual válido, ex: "20.00"',
  })
  targetPercentage: string;
}
