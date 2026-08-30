import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  IsInt,
} from 'class-validator';
import { Type } from 'class-transformer';

const MONEY_REGEX = /^\d{1,16}(\.\d{1,2})?$/;

/**
 * DTO próprio, e endpoint próprio (`POST /transactions/transfer`), em vez
 * de um `type: TRANSFER` no `CreateTransactionDto`.
 *
 * A razão é de forma, não de organização: as duas operações pedem campos
 * incompatíveis. Lançamento exige `categoryId` e aceita parcelamento;
 * transferência exige `toAccountId`, recusa categoria e não parcela. Num
 * DTO só, os dois viram campos opcionais com validação condicional, e a
 * obrigatoriedade deixa de ser verificável pelo class-validator.
 *
 * NÃO há `installmentTotal`, e a ausência é decisão: parcelar uma compra é
 * um compromisso único quebrado em competências; "parcelar" uma
 * transferência seria agendar N transferências independentes, que já se
 * faz criando N. Além disso o `splitInstallments` joga o resíduo de
 * arredondamento na última parcela — aceitável ao dividir uma dívida, sem
 * sentido ao mover dinheiro que precisa chegar inteiro.
 *
 * Efeito colateral que decidiu o desenho: o `CreateTransactionDto` não
 * muda, então NENHUM campo novo obrigatório aparece em endpoint que o
 * front já chama. O app em produção não quebra ao subir esta feature.
 */
export class CreateTransferDto {
  @ApiProperty({
    example: 'Reserva do mês',
    maxLength: 160,
    description:
      'Descrição do movimento. Não há categoria: transferência não é gasto.',
  })
  @IsString()
  @MaxLength(160)
  description: string;

  @ApiProperty({
    example: 42,
    description: 'Conta de ORIGEM, de onde o dinheiro sai.',
  })
  @IsInt()
  @Type(() => Number)
  fromAccountId: number;

  @ApiProperty({
    example: 42,
    description:
      'Conta de DESTINO. Precisa ser diferente da origem — transferir ' +
      'para si mesma é recusada em 400, e o banco também a proíbe.',
  })
  @IsInt()
  @Type(() => Number)
  toAccountId: number;

  @ApiProperty({ example: '500.00' })
  @Matches(MONEY_REGEX, {
    message: 'amount deve ser um valor monetário válido, ex: "123.45"',
  })
  amount: string;

  @ApiProperty({
    example: '2026-08-01',
    description: 'Mês de competência — normalizado para o dia 1.',
  })
  @IsDateString()
  competenceDate: string;

  @ApiProperty({
    example: '2026-08-10',
    description:
      'Data prevista do movimento. O dinheiro só troca de conta no saldo ' +
      'quando a transferência é marcada como paga (`PATCH /:id/pay`).',
  })
  @IsDateString()
  dueDate: string;

  /**
   * Mesma ideia do lançamento: informado, a transferência NASCE PAGA.
   *
   * Aqui o caso concreto é o pagamento de fatura. A tela mandava criar e
   * depois marcar, e a fatura só conta transferência PAGA — entre as duas
   * chamadas a fatura seguia "aberta" com o pagamento já lançado. Sem
   * parcelamento neste DTO, não há a ambiguidade que a recusa do
   * lançamento trata.
   */
  @ApiPropertyOptional({
    example: '2026-08-10T14:30:00.000Z',
    description:
      'Quando o dinheiro efetivamente andou. Informado, o lançamento NASCE ' +
      'PAGO e já entra no saldo; ausente, nasce PENDENTE e o saldo só se ' +
      'move quando ele for marcado como pago.',
  })
  @IsOptional()
  @IsDateString()
  paidAt?: string;
  @ApiPropertyOptional({ example: 'TED para a reserva', maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
