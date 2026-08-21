import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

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
    example: '0f6b1a2c-8d3e-4f50-9a1b-2c3d4e5f6a7b',
    description: 'Conta de ORIGEM, de onde o dinheiro sai.',
  })
  @IsUUID()
  fromAccountId: string;

  @ApiProperty({
    example: '7c8d9e0f-1a2b-4c3d-8e5f-6a7b8c9d0e1f',
    description:
      'Conta de DESTINO. Precisa ser diferente da origem — transferir ' +
      'para si mesma é recusada em 400, e o banco também a proíbe.',
  })
  @IsUUID()
  toAccountId: string;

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

  @ApiPropertyOptional({ example: 'TED para a reserva', maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
