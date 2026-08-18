import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Length, MaxLength } from 'class-validator';

/**
 * Ticker e classe são imutáveis após a criação — identificam o ativo nas
 * operations.
 *
 * ATENÇÃO ao mexer neste DTO: Asset ficou FORA da allow-list de auditoria
 * (`audit/entities/audit-log.entity.ts`) exatamente por causa das três
 * condições abaixo, e não porque cadastro "não importa":
 *
 * 1. `class` não é editável. Ela decide a classe fiscal (ACAO/BDR -> ACOES,
 *    CRIPTO -> CRYPTO), alimenta metas com sourceType CLASSE_ATIVO e o
 *    rebalanceamento. Se virar editável, editar um ativo passa a reescrever
 *    apuração passada em silêncio.
 * 2. `ticker` não é editável — é o que amarra o ativo às operations.
 * 3. `currency` é hoje puramente descritiva: não entra em cálculo nenhum
 *    (nenhuma conversão de câmbio no projeto).
 *
 * Se qualquer uma das três deixar de valer — expor `class`/`ticker` aqui, ou
 * passar a converter câmbio por `currency` —, Asset precisa entrar na
 * allow-list de auditoria junto com a mudança, na mesma alteração.
 */
export class UpdateAssetDto {
  @ApiPropertyOptional({ example: 'Petrobras PN (ON+PN)', maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ example: 'USD', minLength: 3, maxLength: 3 })
  @IsOptional()
  @IsString()
  @Length(3, 3)
  currency?: string;
}
