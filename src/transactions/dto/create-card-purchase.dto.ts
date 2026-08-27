import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { TransactionType } from '../entities/category.entity';
import { ISO_DATE_REGEX } from '../../accounts/dto/create-account.dto';

const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;

/**
 * DTO e endpoint próprios (`POST /transactions/card-purchase`), pelo
 * mesmo motivo que a transferência ganhou os dela no Bloco 3b — e a
 * razão é de FORMA, não de organização.
 *
 * Os campos são incompatíveis com os de um lançamento comum: a compra no
 * cartão exige `purchaseDate` e RECUSA `competenceDate` e `dueDate`,
 * porque os dois são derivados da regra de fechamento do cartão. Num DTO
 * só, os três virariam opcionais com validação condicional, e a
 * obrigatoriedade deixaria de ser verificável pelo class-validator —
 * exatamente o que o `CreateTransferDto` documenta.
 *
 * Aceitar `competenceDate` "e ignorar" seria pior que recusar: criaria
 * dois estados capazes de discordar sobre em qual fatura a compra caiu,
 * que é o erro que o Bloco 3c eliminou ao recusar
 * `operations.sourceAccountId`.
 *
 * Efeito que decidiu o desenho, o mesmo da transferência: o
 * `CreateTransactionDto` não muda, então NENHUM campo novo obrigatório
 * aparece em endpoint que o front já chama.
 */
export class CreateCardPurchaseDto {
  @ApiProperty({
    enum: TransactionType,
    example: TransactionType.EXPENSE,
    description:
      'EXPENSE é a compra. INCOME é o ESTORNO, que é evento novo e nunca ' +
      'edição da compra original — ele cai na fatura aberta na data em que ' +
      'aconteceu, reduzindo uma fatura POSTERIOR à que foi cobrada, que é ' +
      'o que o emissor faz.',
  })
  @IsEnum(TransactionType)
  type: TransactionType;

  @ApiProperty({ example: 'Mercado', maxLength: 160 })
  @IsString()
  @MaxLength(160)
  description: string;

  @ApiProperty({ example: 42 })
  @IsInt()
  @Type(() => Number)
  categoryId: number;

  @ApiProperty({
    example: 42,
    description:
      'Conta do tipo CREDIT_CARD. Conta de caixa é recusada com 400 ' +
      'apontando POST /transactions.',
  })
  @IsInt()
  @Type(() => Number)
  accountId: number;

  @ApiProperty({
    example: '1234.56',
    description: 'Valor total da compra (ou do plano, se parcelada).',
  })
  @Matches(MONEY_REGEX, {
    message: 'amount deve ser um valor monetário válido, ex: "123.45"',
  })
  amount: string;

  @ApiProperty({
    example: '2026-08-26',
    description:
      'Data em que a compra foi feita. A fatura é DERIVADA dela pelo dia ' +
      'de fechamento do cartão, e o resultado fica congelado na linha: ' +
      'mudar o fechamento depois não reatribui esta compra.',
  })
  @Matches(ISO_DATE_REGEX, {
    message: 'purchaseDate deve estar no formato YYYY-MM-DD',
  })
  purchaseDate: string;

  @ApiPropertyOptional({
    example: 12,
    minimum: 1,
    maximum: 360,
    default: 1,
    description:
      'Cada parcela cai na fatura seguinte à anterior. As 12 nascem de uma ' +
      'vez e todas PAGAS: o limite foi comprometido inteiro hoje.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(360)
  installmentTotal?: number;

  @ApiPropertyOptional({ example: 'Compra do mês', maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
